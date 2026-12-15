import { execFile, spawn } from 'node:child_process';

import {
  getChildProcessEnv,
  getEnvPoolKey,
} from '../../../lib/child-process-env';
import { dbg } from '../../../lib/debug';

import { CodexJsonRpcClient } from './codex-json-rpc-client';

export interface CodexAppServerHandle {
  client: CodexJsonRpcClient;
  rootPid?: number;
  dispose(): Promise<void>;
}

const APP_VERSION = '0.0.1';

// How often a reused app-server re-checks `codex --version`. The check is a
// ~10ms exec, so this only throttles bursts (several sessions starting at once).
const CLI_VERSION_CHECK_INTERVAL_MS = 10_000;
// How often a retired (outdated) app-server is polled for remaining users.
const RETIRED_SERVER_POLL_MS = 30_000;

type CodexAppServerState = {
  promise: Promise<CodexAppServerHandle>;
  handle?: CodexAppServerHandle;
  // `codex --version` output when this server was spawned.
  cliVersion?: string;
  versionCheckedAt?: number;
  staleCheck?: Promise<boolean>;
};

// One app-server per distinct env override set. Projects with no env vars all
// share the '' entry, preserving the previous single-server behaviour.
//
// KNOWN LIMITATION: entries are only removed when their process exits, so
// editing a project env var strands the old key's server until app quit (it
// keeps running with the previous values in its environment). Acceptable for
// now because the pre-existing behaviour also leaked one server for the app's
// lifetime, but this needs refcounting or an idle reaper before env editing
// becomes common. Tracked in the follow-ups for this feature.
const serverStates = new Map<string, CodexAppServerState>();

// Servers replaced because the Codex CLI was upgraded underneath them. They
// keep serving sessions already attached to them and are disposed once idle.
const retiredServers = new Map<
  CodexAppServerHandle,
  ReturnType<typeof setInterval>
>();

export async function getOrCreateCodexAppServer(
  env?: Record<string, string>,
): Promise<CodexAppServerHandle> {
  const poolKey = getEnvPoolKey(env);
  const existing = serverStates.get(poolKey);
  if (existing && (await isCliUpgradedSince({ state: existing, env }))) {
    retireServer({ poolKey, state: existing });
  }

  let serverState = serverStates.get(poolKey);

  if (serverState === undefined) {
    let state: CodexAppServerState;
    const clearIfCurrent = () => {
      if (serverStates.get(poolKey) === state) {
        serverStates.delete(poolKey);
      }
    };

    const promise = startCodexAppServer(clearIfCurrent, env)
      .then(async ({ handle, cliVersion }) => {
        state.handle = handle;
        state.cliVersion = cliVersion;
        state.versionCheckedAt = Date.now();
        if (serverStates.get(poolKey) !== state) {
          await handle.dispose();
          throw new Error('Codex app-server startup was superseded');
        }

        return handle;
      })
      .catch((error: unknown) => {
        clearIfCurrent();
        throw error;
      });
    state = { promise };
    serverState = state;
    serverStates.set(poolKey, state);
  }

  return serverState.promise;
}

// A long-lived app-server keeps running the binary it was spawned from. When
// the CLI is upgraded (e.g. `brew upgrade codex`), the package manager deletes
// that version's directory, and the old server can no longer spawn its sibling
// helpers (`codex-code-mode-host`), so every command fails. Detect the upgrade
// by comparing `codex --version` against the version at spawn time.
async function isCliUpgradedSince({
  state,
  env,
}: {
  state: CodexAppServerState;
  env?: Record<string, string>;
}): Promise<boolean> {
  if (state.handle === undefined || state.cliVersion === undefined) {
    return false;
  }
  if (
    state.versionCheckedAt !== undefined &&
    Date.now() - state.versionCheckedAt < CLI_VERSION_CHECK_INTERVAL_MS
  ) {
    return false;
  }

  state.staleCheck ??= readCodexCliVersion(env)
    .then((currentVersion) => {
      state.versionCheckedAt = Date.now();
      return currentVersion !== state.cliVersion;
    })
    // If the CLI can't be queried right now we can't tell; keep the server
    // that is known to work rather than failing the caller.
    .catch(() => false)
    .finally(() => {
      state.staleCheck = undefined;
    });

  return state.staleCheck;
}

function retireServer({
  poolKey,
  state,
}: {
  poolKey: string;
  state: CodexAppServerState;
}): void {
  // A concurrent caller may already have retired it and started a new one.
  if (serverStates.get(poolKey) !== state || state.handle === undefined) {
    return;
  }
  serverStates.delete(poolKey);

  const handle = state.handle;
  dbg.agent(
    'Codex CLI changed since app-server pid=%s started (was %s); starting a new app-server',
    handle.rootPid,
    state.cliVersion,
  );

  const disposeIfIdle = () => {
    if (handle.client.hasActiveUsers) return false;
    const timer = retiredServers.get(handle);
    if (timer !== undefined) clearInterval(timer);
    retiredServers.delete(handle);
    dbg.agent('Disposing retired Codex app-server pid=%s', handle.rootPid);
    void handle.dispose();
    return true;
  };

  if (disposeIfIdle()) return;
  const timer = setInterval(disposeIfIdle, RETIRED_SERVER_POLL_MS);
  timer.unref?.();
  retiredServers.set(handle, timer);
}

export async function resetCodexAppServerForTest(): Promise<void> {
  const states = [...serverStates.values()];
  serverStates.clear();

  const retired = [...retiredServers.entries()];
  retiredServers.clear();
  for (const [, timer] of retired) clearInterval(timer);

  // allSettled so one failing dispose can't strand the remaining servers.
  // Only already-started servers are awaited: a startup still in flight is
  // disposed fire-and-forget, because awaiting it here would deadlock a reset
  // that happens while a caller is blocked mid-handshake.
  await Promise.allSettled([
    ...states
      .filter((state) => state.handle !== undefined)
      .map((state) => state.handle!.dispose()),
    ...retired.map(([handle]) => handle.dispose()),
  ]);

  for (const state of states) {
    if (state.handle !== undefined) continue;
    void state.promise.then((handle) => handle.dispose()).catch(() => undefined);
  }
}

async function startCodexAppServer(
  clearIfCurrent: () => void,
  env?: Record<string, string>,
): Promise<{ handle: CodexAppServerHandle; cliVersion: string }> {
  // Same env as the spawn below: a project-supplied PATH must resolve the same
  // binary here, or we report "not found" for a CLI that would have launched.
  const cliVersion = await assertCodexCliAvailable(env);

  // Codex only exposes request_user_input in Plan mode by default. Jean-Claude
  // has its own question UI and must support the same interaction in Build
  // mode, so enable the documented default-mode feature at app-server startup.
  const proc = spawn(
    'codex',
    [
      '-c',
      'features.default_mode_request_user_input=true',
      'app-server',
      '--listen',
      'stdio://',
    ],
    {
      env: getChildProcessEnv({ overrides: env }),
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const client = new CodexJsonRpcClient({ process: proc });

  const clearOnTerminal = () => clearIfCurrent();
  proc.on('exit', clearOnTerminal);
  proc.on('error', clearOnTerminal);

  proc.stderr.on('data', (chunk: Buffer) => {
    dbg.agent('Codex app-server stderr: %s', chunk.toString().trimEnd());
  });

  let disposed = false;

  const handle: CodexAppServerHandle = {
    client,
    rootPid: proc.pid,
    async dispose() {
      if (disposed) {
        return;
      }

      disposed = true;
      clearIfCurrent();
      proc.off('exit', clearOnTerminal);
      proc.off('error', clearOnTerminal);
      client.dispose();
    },
  };

  try {
    await client.request('initialize', {
      clientInfo: {
        name: 'jean_claude',
        title: 'Jean-Claude',
        version: APP_VERSION,
      },
      capabilities: { experimentalApi: true },
    });
    await client.notify('initialized', {});
  } catch (error) {
    await handle.dispose();
    throw error;
  }

  return { handle, cliVersion };
}

async function assertCodexCliAvailable(
  env?: Record<string, string>,
): Promise<string> {
  try {
    return await readCodexCliVersion(env);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'ENOENT') {
      throw new Error(
        'Codex CLI not found. Install Codex and ensure `codex` is on PATH, then sign in before running Codex tasks.',
      );
    }

    throw new Error(
      `Unable to run Codex CLI: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function readCodexCliVersion(env?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'codex',
      ['--version'],
      { env: getChildProcessEnv({ overrides: env }), timeout: 5_000 },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout).trim());
      },
    );
  });
}
