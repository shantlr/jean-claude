import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';

import picomatch from 'picomatch';
import writeFileAtomic from 'write-file-atomic';

import {
  analyzeScriptEditCommand,
  SCRIPT_EDIT_TOOL,
} from '@shared/script-edit-detect';
import {
  DEFAULT_PROJECT_PROMPT_PREFACE_SETTING,
  isProjectPromptPrefaceSetting,
  normalizeProjectPromptPrefaceSetting,
} from '@shared/prompt-preface-types';
import {
  parseCompoundCommand,
  stripRedirections,
  stripRedirectionsWithNested,
  validateSubpathArgs,
} from '@shared/shell-parse';

import {
  containsDigitRegex,
  matchPermissionPattern,
} from '../../shared/permission-pattern';
import type {
  JeanClaudeSettings,
  PermissionAction,
  PermissionEvalDetails,
  PermissionEvalResult,
  PermissionScope,
  PermissionSubCommandEval,
  ResolvedPermissionRule,
  ToolPermissionConfig,
  WorktreePermissionScope,
} from '../../shared/permission-types';
import { dbg } from '../lib/debug';
import { isEnoent } from '../lib/fs';

import { emitPermissionsChanged } from './permission-event-service';

// Re-export types for convenience
export type { JeanClaudeSettings, PermissionAction, PermissionEvalResult };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SETTINGS_FILENAME = 'settings.local.json';
const SETTINGS_DIR = '.jean-claude';

function createDefaultSettings(): JeanClaudeSettings {
  return {
    version: 1,
    permissions: {
      project: {},
    },
  };
}

function normalizeSettingsShape(
  parsed: JeanClaudeSettings,
): JeanClaudeSettings {
  return {
    version: 1,
    permissions: {
      project: parsed.permissions.project ?? {},
      ...(parsed.permissions.worktrees
        ? { worktrees: parsed.permissions.worktrees }
        : {}),
    },
    ...(parsed.worktree ? { worktree: parsed.worktree } : {}),
    ...(parsed.promptPreface && typeof parsed.promptPreface === 'object'
      ? { promptPreface: parsed.promptPreface }
      : {}),
  };
}

function parseLegacyPermissionEntry(
  entry: string,
): { tool: string; pattern: string | null } | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('Bash(') && trimmed.endsWith(')')) {
    const command = trimmed.slice(5, -1).trim();
    return command ? { tool: 'bash', pattern: command } : null;
  }

  const toolMap: Record<string, string> = {
    Read: 'read',
    Edit: 'edit',
    Write: 'write',
    Glob: 'glob',
    Grep: 'grep',
    WebFetch: 'webfetch',
    WebSearch: 'websearch',
    Task: 'task',
    TodoWrite: 'todowrite',
    Skill: 'skill',
  };

  return {
    tool: toolMap[trimmed] ?? trimmed.toLowerCase(),
    pattern: null,
  };
}

type LegacyClaudeSettings = {
  permissions?: {
    allow?: string[];
    deny?: string[];
  };
};

function normalizeClaudeWebFetchRule(rule: string): string {
  return rule.replace(/^webfetch(?=\(domain:[^()]+\)$)/i, 'WebFetch');
}

export async function repairClaudeLocalWebFetchRules(rootDir: string): Promise<void> {
  const filePath = getSettingsLocalPath(rootDir);
  await withProjectWriteLock(rootDir, async () => {
    try {
      const settings = JSON.parse(await fs.readFile(filePath, 'utf8')) as {
        permissions?: Partial<Record<'allow' | 'ask' | 'deny', unknown>>;
      } | null;
      let repaired = 0;
      for (const action of ['allow', 'ask', 'deny'] as const) {
        const entries = settings?.permissions?.[action];
        if (!Array.isArray(entries)) continue;
        for (const [index, entry] of entries.entries()) {
          if (typeof entry !== 'string') continue;
          const normalized = normalizeClaudeWebFetchRule(entry);
          if (normalized === entry) continue;
          entries[index] = normalized;
          repaired++;
        }
      }
      if (repaired === 0) return;
      await writeFileAtomic(filePath, JSON.stringify(settings, null, 2) + '\n');
      dbg.agentPermission('Repaired %d WebFetch rule(s) in %s', repaired, filePath);
    } catch (error) {
      if (!isEnoent(error)) {
        dbg.agentPermission('Could not repair WebFetch rules in %s: %s', filePath, (error as Error).name);
      }
    }
  });
}

function legacyArraysToScope(allow: string[], deny: string[]): PermissionScope {
  const scope: PermissionScope = {};

  const applyAction = (entry: string, action: PermissionAction): void => {
    const normalized = parseLegacyPermissionEntry(entry);
    if (!normalized) return;
    if (isUnrestrictedBashPattern(normalized.tool, normalized.pattern ?? '*')) return;

    if (!normalized.pattern) {
      scope[normalized.tool] = action;
      return;
    }

    const existing = scope[normalized.tool];
    if (typeof existing === 'object' && existing !== null) {
      scope[normalized.tool] = {
        ...existing,
        [normalized.pattern]: action,
      };
      return;
    }

    if (typeof existing === 'string') {
      scope[normalized.tool] = {
        '*': existing,
        [normalized.pattern]: action,
      };
      return;
    }

    scope[normalized.tool] = { [normalized.pattern]: action };
  };

  for (const entry of allow) applyAction(entry, 'allow');
  for (const entry of deny) applyAction(entry, 'deny');

  return scope;
}

async function readLegacySettings(
  rootDir: string,
): Promise<JeanClaudeSettings | null> {
  const readLegacyFile = async (
    filePath: string,
  ): Promise<LegacyClaudeSettings | null> => {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(content) as LegacyClaudeSettings;
    } catch {
      return null;
    }
  };

  const [legacyProject, legacyWorktrees] = await Promise.all([
    readLegacyFile(getSettingsLocalPath(rootDir)),
    readLegacyFile(getWorktreeSettingsPath(rootDir)),
  ]);

  if (!legacyProject && !legacyWorktrees) {
    return null;
  }

  const projectScope = legacyArraysToScope(
    legacyProject?.permissions?.allow ?? [],
    legacyProject?.permissions?.deny ?? [],
  );
  const worktreeScope = legacyArraysToScope(
    legacyWorktrees?.permissions?.allow ?? [],
    legacyWorktrees?.permissions?.deny ?? [],
  );

  const settings: JeanClaudeSettings = {
    version: 1,
    permissions: {
      project: projectScope,
      ...(Object.keys(worktreeScope).length > 0
        ? { worktrees: { extends: 'project', ...worktreeScope } }
        : {}),
    },
  };

  return settings;
}

// ---------------------------------------------------------------------------
// File I/O
// ---------------------------------------------------------------------------

/**
 * Gets the path to `.jean-claude/settings.local.json` for a given root directory.
 */
export function getSettingsPath(rootDir: string): string {
  return path.join(rootDir, SETTINGS_DIR, SETTINGS_FILENAME);
}

/**
 * Last successfully parsed settings per project root. Survives a transient
 * read/parse failure so `readSettings` can fall back to it instead of
 * returning empty defaults.
 *
 * Falling back to `createDefaultSettings()` is only correct when the file
 * genuinely does not exist. For any other error the real permissions are
 * *unknown*, and empty defaults are the worst possible guess:
 * `refreshPermissionRules` pushes the resolved snapshot into every live agent
 * session, so a single failed read drops every previously-allowed tool to
 * `ask`/deny at once — for the rest of the run.
 */
const lastKnownGoodSettings = new Map<string, JeanClaudeSettings>();

/**
 * Reads the `.jean-claude/settings.local.json` file.
 * Returns default settings if the file doesn't exist; on a transient
 * read/parse failure, falls back to the last known good settings.
 */
export async function readSettings(
  rootDir: string,
): Promise<JeanClaudeSettings> {
  let content: string;
  try {
    content = await fs.readFile(getSettingsPath(rootDir), 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      const cached = lastKnownGoodSettings.get(rootDir);
      dbg.agentPermission(
        'Failed reading settings for %s (%O) — %s',
        rootDir,
        error,
        cached ? 'reusing last known good' : 'no cached settings, falling back',
      );
      if (cached) return structuredClone(cached);
    }
    return (await readLegacySettings(rootDir)) ?? createDefaultSettings();
  }

  try {
    const parsed = JSON.parse(content) as JeanClaudeSettings;
    if (parsed.version !== 1 || !parsed.permissions) {
      throw new Error('Invalid .jean-claude settings format');
    }
    const normalized = normalizeSettingsShape(parsed);
    lastKnownGoodSettings.set(rootDir, normalized);
    return structuredClone(normalized);
  } catch (error) {
    const cached = lastKnownGoodSettings.get(rootDir);
    dbg.agentPermission(
      'Failed parsing settings for %s (%O) — %s',
      rootDir,
      error,
      cached ? 'reusing last known good' : 'no cached settings, falling back',
    );
    if (cached) return structuredClone(cached);
    return (await readLegacySettings(rootDir)) ?? createDefaultSettings();
  }
}

/**
 * Writes the `.jean-claude/settings.local.json` file.
 * Creates the `.jean-claude` directory if needed.
 * Uses atomic writes to prevent data corruption on crash.
 */
export async function writeSettings(
  rootDir: string,
  settings: JeanClaudeSettings,
): Promise<void> {
  const filePath = getSettingsPath(rootDir);
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  await writeFileAtomic(filePath, JSON.stringify(settings, null, 2) + '\n', {
    encoding: 'utf-8',
  });
  // Advance the fallback with the write. Leaving it on the pre-write settings
  // would make a failed read immediately after a *revocation* serve the rule
  // the user just removed — wider than both disk and the old behaviour.
  lastKnownGoodSettings.set(rootDir, normalizeSettingsShape(settings));
}

/**
 * Default permissions seeded when a project is added for the first time.
 * Safe, read/edit-oriented tools are allowed; everything else falls back to ask.
 */
const SELF_CONFIG_GUARD: Record<string, PermissionAction> = {
  // Rules are last-match-wins, so these must come after the `*` entry.
  // Prevents the agent from silently widening its own permissions or hooks.
  '**/.jean-claude/**': 'ask',
  '**/.claude/**': 'ask',
};

const DEFAULT_PROJECT_PERMISSIONS: PermissionScope = {
  edit: { '*': 'allow', ...SELF_CONFIG_GUARD },
  write: { '*': 'allow', ...SELF_CONFIG_GUARD },
  grep: 'allow',
  glob: 'allow',
  read: 'allow',
};

/**
 * Seeds `.jean-claude/settings.local.json` with default permissions.
 * No-op if a settings file (or legacy settings) already exists.
 */
export async function seedDefaultProjectPermissions(
  rootDir: string,
): Promise<void> {
  if (!rootDir) {
    dbg.agentPermission('seedDefaultProjectPermissions: empty rootDir');
    return;
  }

  const seeded = await withProjectWriteLock(rootDir, async () => {
    try {
      await fs.access(getSettingsPath(rootDir));
      return false; // already configured
    } catch {
      // no settings file yet
    }

    // Conservative: any parseable legacy `.claude` settings means the project
    // was already configured elsewhere, so don't overwrite it.
    if (await readLegacySettings(rootDir)) return false;

    await writeSettings(rootDir, {
      version: 1,
      permissions: { project: { ...DEFAULT_PROJECT_PERMISSIONS } },
    });
    return true;
  });

  if (seeded) {
    emitPermissionsChanged({ scope: 'project', projectPath: rootDir });
  }
}

export async function readProjectPromptPreface(
  rootDir: string,
): Promise<import('@shared/prompt-preface-types').ProjectPromptPrefaceSetting> {
  const settings = await readSettings(rootDir);
  if (!settings.promptPreface) return DEFAULT_PROJECT_PROMPT_PREFACE_SETTING;
  return (
    normalizeProjectPromptPrefaceSetting({
      value: settings.promptPreface,
    }) ?? DEFAULT_PROJECT_PROMPT_PREFACE_SETTING
  );
}

export async function migrateProjectPromptPreface(
  rootDir: string,
): Promise<boolean> {
  return withProjectWriteLock(rootDir, async () => {
    const settings = await readSettings(rootDir);
    if (!settings.promptPreface) return false;
    if (isProjectPromptPrefaceSetting(settings.promptPreface)) return false;

    const normalized = normalizeProjectPromptPrefaceSetting({
      value: settings.promptPreface,
    });
    if (!normalized) return false;

    settings.promptPreface = normalized;
    await writeSettings(rootDir, settings);
    return true;
  });
}

export async function writeProjectPromptPreface(
  rootDir: string,
  promptPreface: import('@shared/prompt-preface-types').ProjectPromptPrefaceSetting,
): Promise<void> {
  if (!isProjectPromptPrefaceSetting(promptPreface)) {
    throw new Error('Invalid project prompt preface setting');
  }

  await withProjectWriteLock(rootDir, async () => {
    const settings = await readSettings(rootDir);
    settings.promptPreface = promptPreface;
    await writeSettings(rootDir, settings);
  });
}

// ---------------------------------------------------------------------------
// Rule Resolution (scope merging)
// ---------------------------------------------------------------------------

/**
 * Flatten a permission scope into an ordered list of rules.
 * Rules are emitted in object-key order (insertion order in JSON).
 *
 * For scalar configs like `"read": "allow"`, the pattern is `"*"`.
 * For pattern maps like `"bash": { "git *": "allow", "*": "ask" }`,
 * each entry becomes a separate rule.
 */
export function flattenScope(
  scope: PermissionScope | WorktreePermissionScope,
): ResolvedPermissionRule[] {
  const rules: ResolvedPermissionRule[] = [];
  for (const [tool, config] of Object.entries(scope)) {
    if (tool === 'extends') continue; // skip meta key
    if (typeof config === 'string') {
      // Scalar: "read": "allow"
      rules.push({ tool, pattern: '*', action: config as PermissionAction });
    } else if (typeof config === 'object' && config !== null) {
      // Pattern map: "bash": { "git *": "allow", "*": "ask" }
      for (const [pattern, action] of Object.entries(
        config as Record<string, PermissionAction>,
      )) {
        rules.push({ tool, pattern, action });
      }
    }
  }
  return rules;
}

/**
 * Resolve effective rules for a given context.
 *
 * If `isWorktree` is true and the worktrees scope has `extends: "project"`,
 * project rules come first, then worktree rules are appended.
 * Last-match-wins semantics: later rules override earlier ones for the same
 * tool+pattern combination during evaluation.
 *
 * If `isWorktree` is false, only project rules are used.
 */
export function resolveRules(
  settings: JeanClaudeSettings,
  isWorktree: boolean,
  globalRules?: ResolvedPermissionRule[],
  workingDir?: string,
): ResolvedPermissionRule[] {
  const projectRules = flattenScope(settings.permissions.project);
  const baseRules = [...(globalRules ?? []), ...projectRules];

  if (!isWorktree || !settings.permissions.worktrees) {
    return workingDir
      ? expandSubpathPlaceholders(baseRules, workingDir)
      : baseRules;
  }

  const worktreeScope = settings.permissions.worktrees;
  const worktreeRules = flattenScope(worktreeScope);

  if (worktreeScope.extends === 'project') {
    // Append worktree rules after base rules (last-match-wins)
    const merged = [...baseRules, ...worktreeRules];
    return workingDir ? expandSubpathPlaceholders(merged, workingDir) : merged;
  }

  // No extends — worktree rules only (but still include global)
  const noExtend = [...(globalRules ?? []), ...worktreeRules];
  return workingDir
    ? expandSubpathPlaceholders(noExtend, workingDir)
    : noExtend;
}

/**
 * Expand `{subpath}` placeholders in bash permission patterns.
 *
 * When a bash rule pattern contains `{subpath}`, it is replaced with
 * a glob pattern matching the command prefix + any args (`prefix *`),
 * and the rule is tagged with `subpathRoot` for smart path validation
 * during matching.
 */
function expandSubpathPlaceholders(
  rules: ResolvedPermissionRule[],
  workingDir: string,
): ResolvedPermissionRule[] {
  return rules.map((rule) => {
    // The script-edit toggle needs the working dir to verify that every file
    // the snippet touches stays inside it.
    if (rule.tool === SCRIPT_EDIT_TOOL) {
      return { ...rule, subpathRoot: workingDir };
    }
    if (rule.tool !== 'bash' || !rule.pattern.includes('{subpath}')) {
      return rule;
    }
    const prefix = rule.pattern.replaceAll('{subpath}', '').trim();
    return {
      ...rule,
      pattern: prefix ? `${prefix} *` : '*',
      subpathRoot: workingDir,
    };
  });
}

// ---------------------------------------------------------------------------
// Permission Evaluation
// ---------------------------------------------------------------------------

/**
 * Match a bash command against a glob-like pattern.
 *
 * Unlike file-path matching, `*` matches ANY character (including `/` and
 * newlines) so that patterns like `pnpm *` match commands whose arguments
 * contain paths (e.g. `pnpm install /path/to/pkg`), and `cat*` still matches a
 * command whose heredoc body spans several lines.
 */
function matchBashPattern(pattern: string, value: string): boolean {
  let regexStr = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '\\' && i + 1 < pattern.length) {
      regexStr += `\\${pattern[++i]}`;
    } else if (char === '*') {
      regexStr += '.*';
    } else if (char === '?') {
      regexStr += '.';
    } else {
      regexStr += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  // `s` so `*` spans newlines; the lookahead anchors the end exactly, since a
  // bare `$` would also match just before a trailing newline.
  return new RegExp(`^${regexStr}(?![\\s\\S])`, 's').test(value);
}

/**
 * True when `pattern` contains a `*` or `?` wildcard that is not the final
 * character, as Claude Code would see it. Claude only supports a trailing
 * wildcard (e.g. `git add:*`); an embedded one silently widens the rule to
 * whatever sits at that position.
 *
 * Escapes are deliberately stripped first rather than honoured. `\*` is a
 * Jean-Claude convention (see `escapeExactBashPattern`) meaning "literal
 * asterisk", but Claude's `Bash(...)` matcher has no escape syntax — it sees a
 * bare `*` and widens the rule anyway. Judging the unescaped form keeps this
 * aligned with what Claude actually does.
 */
function hasNonTrailingWildcard(pattern: string): boolean {
  const unescaped = pattern.replace(/\\(.)/g, '$1');
  const firstWildcard = unescaped.search(/[*?]/);
  return firstWildcard !== -1 && firstWildcard !== unescaped.length - 1;
}

function escapeExactBashPattern(value: string): string {
  return value.replace(/[\\*?]/g, '\\$&');
}

/**
 * Picomatch options shared across all file-path matching calls.
 *
 * `dot: true` ensures patterns like `src/**` match dot-prefixed paths
 * (e.g. `src/.env`, `src/.config/foo`).  Without this, picomatch's
 * default (`dot: false`) silently skips dot-segments, causing rules
 * that look correct to never match.
 */
const PICOMATCH_OPTIONS: picomatch.PicomatchOptions = { dot: true };

/**
 * Match a value against a glob pattern.
 *
 * For bash commands, uses a regex-based matcher where `*` matches any
 * character (including `/`).  For everything else (file paths, URLs,
 * queries), uses picomatch with `dot: true`.
 */
function matchPattern(pattern: string, value: string, isBash = false): boolean {
  if (pattern === '*') return true;
  if (containsDigitRegex(pattern)) {
    return matchPermissionPattern(pattern, value, isBash);
  }
  if (isBash) return matchBashPattern(pattern, value);
  return picomatch.isMatch(value, pattern, PICOMATCH_OPTIONS);
}

/**
 * Evaluate a tool request against resolved permission rules.
 *
 * For bash commands, parses compound operators (&&, ||, ;, |) and evaluates
 * each sub-command independently. All sub-commands must be allowed for the
 * compound command to be allowed. If any sub-command is denied, the whole
 * command is denied. If any sub-command requires asking, the result is ask.
 *
 * @param rules - Ordered list of resolved rules (last match wins)
 * @param toolKey - The tool key (e.g., "bash", "read", "edit", "webfetch")
 * @param matchValue - The value to match against patterns
 *
 * @returns The action of the last matching rule, or `'ask'` if no rule matches.
 */
export function evaluatePermission(
  rules: ResolvedPermissionRule[],
  toolKey: string,
  matchValue: string,
  rawCommand?: string,
): PermissionEvalResult {
  return evaluatePermissionWithMatch(rules, toolKey, matchValue, rawCommand)
    .action;
}

/**
 * @param rawCommand - The unstripped bash command. Required for the
 *   script-edit auto-allow path, which must see the heredoc body that
 *   `normalizeToolRequest` sanitizes out of `matchValue`.
 */
export function evaluatePermissionWithMatch(
  rules: ResolvedPermissionRule[],
  toolKey: string,
  matchValue: string,
  rawCommand?: string,
): PermissionEvalDetails {
  const details = evaluateBasePermission(rules, toolKey, matchValue);

  if (toolKey === 'bash' && details.action === 'ask' && rawCommand) {
    const autoAllowed = evaluateScriptEdit(rules, rawCommand);
    if (autoAllowed) return autoAllowed;
  }

  return details;
}

function evaluateBasePermission(
  rules: ResolvedPermissionRule[],
  toolKey: string,
  matchValue: string,
): PermissionEvalDetails {
  // For bash commands, parse compound operators and evaluate each sub-command
  if (toolKey === 'bash' && matchValue) {
    const subCommands = parseCompoundCommand(matchValue);
    if (subCommands.length > 1) {
      return evaluateCompoundPermission(rules, subCommands);
    }

    // A single sub-command may only span lines because it carries a heredoc
    // body. Anything else means the split failed to separate the lines, and
    // `*` matches across newlines — so a wildcard rule would allow the whole
    // blob, hiding whatever the split missed. Fail closed instead.
    if (matchValue.includes('\n') && !subCommands[0]?.includes('<<')) {
      const details = evaluateSinglePermission(rules, toolKey, matchValue);
      return details.action === 'allow'
        ? { ...details, action: 'ask', matchedRule: undefined }
        : details;
    }
  }

  return evaluateSinglePermission(rules, toolKey, matchValue);
}

/**
 * Real path of `target`, resolving symlinks. For a path that does not exist
 * yet (a file the script is about to create), resolve the deepest existing
 * ancestor and re-append the missing tail, so a symlinked parent directory
 * still gets caught.
 *
 * `realpath` is injectable so the containment rules can be tested without a
 * real filesystem.
 */
export function realpathOrSelf(
  target: string,
  realpath: (value: string) => string = fsSync.realpathSync,
): string {
  let current = path.resolve(target);
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(realpath(current), ...tail);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Resolve `target` against `root`, following symlinks.
 *
 * Returns the paths the caller must use for rule matching, or `null` when the
 * target escapes the root. Both paths are returned because a symlink can stay
 * inside the root while pointing at a guarded file (`link -> .jean-claude/...`)
 * — matching rules against the lexical path alone would miss that, so callers
 * must check BOTH.
 */
export function resolveWithinRoot({
  root,
  target,
  realpath = fsSync.realpathSync,
}: {
  root: string;
  target: string;
  realpath?: (value: string) => string;
}): { lexical: string; real: string } | null {
  const lexical = path.resolve(root, target);
  if (path.relative(root, lexical).startsWith('..')) return null;

  const realRoot = realpathOrSelf(root, realpath);
  const real = realpathOrSelf(lexical, realpath);
  const relative = path.relative(realRoot, real);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;

  return { lexical, real };
}

/** True when `target` stays inside `root`, lexically and after symlinks. */
export function isContainedInRoot(params: {
  root: string;
  target: string;
  realpath?: (value: string) => string;
}): boolean {
  return resolveWithinRoot(params) !== null;
}

/**
 * Decide whether a bash command that would otherwise prompt can be
 * auto-allowed because it is a safe, fully-static script edit.
 *
 * NOTE: this is a permission-time check; the script runs slightly later, so a
 * path that is swapped for a symlink in between is a genuine (small) TOCTOU
 * window — the same one every path-based permission rule already has.
 */
function evaluateScriptEdit(
  rules: ResolvedPermissionRule[],
  command: string,
): PermissionEvalDetails | null {
  // Last match wins, like every other rule. The toggle is scope-wide, so a
  // narrowing pattern is meaningless and must not be read as a grant.
  let toggle: ResolvedPermissionRule | undefined;
  for (const rule of rules) {
    if (rule.tool === SCRIPT_EDIT_TOOL && rule.pattern === '*') toggle = rule;
  }
  if (!toggle || toggle.action === 'ask') return null;

  const analysis = analyzeScriptEditCommand(command);
  if (!analysis.ok) {
    dbg.agentPermission(`script edit not auto-allowed: ${analysis.reason}`);
    return null;
  }

  // Deny is scoped to script edits, so it must be decided only once the
  // command is known to be one — otherwise it would swallow every bash
  // command that happens to need a prompt.
  if (toggle.action === 'deny') {
    return { action: 'deny', matchedRule: toggle };
  }

  const root = toggle.subpathRoot;
  if (!root) return null;

  const check = (targets: string[], tools: ('read' | 'edit' | 'write')[]): boolean =>
    targets.every((target) => {
      const resolved = resolveWithinRoot({ root, target });
      if (!resolved) {
        dbg.agentPermission(`script edit escapes working dir: ${target}`);
        return false;
      }
      // The file must be one this agent could have touched with the real
      // tools, so guards like `**/.jean-claude/**` still apply. A snippet
      // write can both modify and create, so it must satisfy `edit` AND
      // `write` — a guard the user put on only one of them still binds.
      //
      // Both the written path and its symlink target are matched: `ln -s
      // .jean-claude/settings.local.json link` stays inside the root, so
      // matching only the lexical path would walk straight through the guard.
      const candidates = new Set([resolved.lexical, resolved.real]);
      return tools.every((tool) =>
        [...candidates].every((candidate) => {
          const nested = evaluateSinglePermission(rules, tool, candidate);
          if (nested.action !== 'allow') {
            dbg.agentPermission(
              `script edit blocked by ${tool} rules: ${candidate}`,
            );
            return false;
          }
          return true;
        }),
      );
    });

  if (!check(analysis.reads, ['read'])) return null;
  if (!check(analysis.writes, ['edit', 'write'])) return null;

  return { action: 'allow', matchedRule: toggle };
}

function evaluateSinglePermission(
  rules: ResolvedPermissionRule[],
  toolKey: string,
  matchValue: string,
): PermissionEvalDetails {
  // Strip redirections from bash commands so patterns like "pnpm lint*"
  // match "pnpm lint --fix 2>&1" the same as "pnpm lint --fix"
  const normalized =
    toolKey === 'bash' ? stripRedirections(matchValue) : matchValue;
  const isBash = toolKey === 'bash';
  let result: PermissionEvalResult = 'ask';
  let matchedRule: ResolvedPermissionRule | undefined;

  for (const rule of rules) {
    if (rule.tool !== toolKey && rule.tool !== '*') continue;

    if (rule.subpathRoot && isBash) {
      // Subpath rule: first-pass glob on command name, then validate all path args
      if (
        matchPattern(rule.pattern, normalized, true) &&
        validateSubpathArgs(normalized, rule.subpathRoot)
      ) {
        result = rule.action;
        matchedRule = rule;
      }
    } else if (matchPattern(rule.pattern, normalized, isBash)) {
      result = rule.action;
      matchedRule = rule;
    }
  }

  return { action: result, matchedRule };
}

function evaluateCompoundPermission(
  rules: ResolvedPermissionRule[],
  subCommands: string[],
): PermissionEvalDetails {
  let combined: PermissionEvalResult = 'allow';
  let matchedRule: ResolvedPermissionRule | undefined;
  let denied: PermissionEvalDetails | undefined;
  const breakdown: PermissionSubCommandEval[] = [];

  // Every subcommand is evaluated even after a deny so `subCommands` is always
  // a complete breakdown — the UI renders it as the full command.
  for (const subCommand of subCommands) {
    const result = evaluateSinglePermission(rules, 'bash', subCommand);
    breakdown.push({
      command: subCommand,
      action: result.action,
      matchedRule: result.matchedRule,
    });
    if (result.action === 'deny') {
      denied ??= result;
      continue;
    }
    if (result.action === 'ask') {
      // Prefer the rule responsible for the final outcome: the first
      // subcommand that forced `ask`. An allow rule from another subcommand
      // must not be reported as the reason for the prompt.
      if (combined !== 'ask') matchedRule = result.matchedRule;
      combined = 'ask';
    } else if (combined !== 'ask') {
      matchedRule ??= result.matchedRule;
    }
  }

  if (denied) return { ...denied, subCommands: breakdown };
  return { action: combined, matchedRule, subCommands: breakdown };
}

// ---------------------------------------------------------------------------
// Adding Permissions (from "Allow for Project" / "Allow for Worktrees" buttons)
// ---------------------------------------------------------------------------

/**
 * Returns true if a permission string represents bare "bash" without a
 * specific command. Bare bash must never be allowed.
 */
export function isUnrestrictedBashPattern(tool: string, pattern: string): boolean {
  return (
    tool.toLowerCase() === 'bash' && pattern.replaceAll(/[*?]/g, '').trim() === ''
  );
}

/**
 * Build a tool key and match value from a tool name and input.
 *
 * This normalizes tool names from different backends to our canonical keys:
 * - Claude uses PascalCase: "Bash", "Edit", "Write", "Read", "WebFetch"
 * - OpenCode uses lowercase: "bash", "edit", "write", "read", "webfetch"
 *
 * Returns { tool, matchValue } where:
 * - tool is the lowercase canonical key
 * - matchValue is the primary value to match against patterns
 */
export function normalizeToolRequest(
  toolName: string,
  input: Record<string, unknown>,
): { tool: string; matchValue: string } {
  const tool = toolName.toLowerCase();

  switch (tool) {
    case 'bash':
      return {
        tool: 'bash',
        // Commands nested in heredoc bodies and substitution redirect targets
        // are appended to the stripped text so they stay visible to
        // `parseCompoundCommand` and cannot ride along on an allow rule.
        matchValue:
          input.__permissionExact === true
            ? escapeExactBashPattern(
                stripRedirectionsWithNested(String(input.command ?? '')),
              )
            : stripRedirectionsWithNested(String(input.command ?? '')),
      };
    case 'read':
      return {
        tool: 'read',
        matchValue: String(input.filePath ?? input.file_path ?? ''),
      };
    case 'edit':
      return {
        tool: 'edit',
        matchValue: String(input.filePath ?? input.file_path ?? ''),
      };
    case 'write':
      return {
        tool: 'write',
        matchValue: String(input.filePath ?? input.file_path ?? ''),
      };
    case 'glob':
      return {
        tool: 'glob',
        matchValue: String(input.pattern ?? ''),
      };
    case 'grep':
      return {
        tool: 'grep',
        matchValue: String(input.pattern ?? ''),
      };
    case 'webfetch':
    case 'web_fetch':
      return { tool: 'webfetch', matchValue: String(input.url ?? '') };
    case 'websearch':
    case 'web_search':
      return { tool: 'websearch', matchValue: String(input.query ?? '') };
    case 'task':
      return { tool: 'task', matchValue: '' };
    case 'todowrite':
    case 'todo_write':
      return { tool: 'todowrite', matchValue: '' };
    case 'skill':
      return { tool: 'skill', matchValue: String(input.name ?? '') };
    case 'external_directory':
      return {
        tool: 'external_directory',
        matchValue: String(
          (Array.isArray(input.permissionPatterns)
            ? input.permissionPatterns[0]
            : undefined) ??
            input.parentDir ??
            input.filepath ??
            '',
        ),
      };
    default:
      return { tool, matchValue: '' };
  }
}

export function buildToolPermissionConfig({
  existing,
  matchValue,
  action = 'allow',
}: {
  existing: ToolPermissionConfig | undefined;
  matchValue: string;
  action?: PermissionAction;
}): ToolPermissionConfig {
  if (!matchValue) {
    return action;
  }

  if (existing === action) {
    return existing;
  }

  if (typeof existing === 'object' && existing !== null) {
    return {
      ...existing,
      [matchValue]: action,
    };
  }

  if (typeof existing === 'string') {
    return {
      '*': existing,
      [matchValue]: action,
    };
  }

  return { [matchValue]: action };
}

/**
 * Add a permission rule to the project scope.
 * Writes to `.jean-claude/settings.local.json`.
 *
 * Security: refuses to add bare bash (no command pattern).
 */
export async function addProjectPermission(
  projectPath: string,
  toolName: string,
  input: Record<string, unknown>,
): Promise<void> {
  const { tool, matchValue } = normalizeToolRequest(toolName, input);

  if (isUnrestrictedBashPattern(tool, matchValue)) {
    dbg.agentPermission(
      'Refusing to allow bare "bash" — a specific command pattern is required',
    );
    return;
  }

  const settings = await readSettings(projectPath);
  settings.permissions.project[tool] = buildToolPermissionConfig({
    existing: settings.permissions.project[tool],
    matchValue,
  });

  await writeSettings(projectPath, settings);
  emitPermissionsChanged({ scope: 'project', projectPath });
}

/**
 * Add a permission rule to the worktrees scope.
 * Writes to `.jean-claude/settings.local.json`.
 *
 * Security: refuses to add bare bash (no command pattern).
 */
export function addWorktreePermission(
  projectPath: string,
  toolName: string,
  input: Record<string, unknown>,
): Promise<boolean>;
export function addWorktreePermission<T>(
  projectPath: string,
  toolName: string,
  input: Record<string, unknown>,
  afterPersisted: () => Promise<T>,
): Promise<T | false>;
export async function addWorktreePermission<T>(
  projectPath: string,
  toolName: string,
  input: Record<string, unknown>,
  afterPersisted?: () => Promise<T>,
): Promise<boolean | T> {
  const { tool, matchValue } = normalizeToolRequest(toolName, input);

  if (isUnrestrictedBashPattern(tool, matchValue)) {
    dbg.agentPermission(
      'Refusing to allow bare "bash" — a specific command pattern is required',
    );
    return false;
  }

  return withProjectWriteLock(projectPath, async () => {
    const settings = await readSettings(projectPath);
    const hadWorktreeScope = settings.permissions.worktrees !== undefined;
    if (!settings.permissions.worktrees) {
      settings.permissions.worktrees = { extends: 'project' };
    }

    const previous = settings.permissions.worktrees[tool];
    settings.permissions.worktrees[tool] = buildToolPermissionConfig({
      existing:
        previous === 'project' || previous === undefined
          ? undefined
          : (previous as ToolPermissionConfig),
      matchValue,
    });

    await writeSettings(projectPath, settings);
    emitPermissionsChanged({ scope: 'worktree', projectPath });
    try {
      return afterPersisted ? await afterPersisted() : true;
    } catch (error) {
      const current = await readSettings(projectPath);
      const worktrees = current.permissions.worktrees;
      if (worktrees) {
        if (previous === undefined) delete worktrees[tool];
        else worktrees[tool] = previous;
        if (!hadWorktreeScope && Object.keys(worktrees).every((key) => key === 'extends')) {
          delete current.permissions.worktrees;
        }
        await writeSettings(projectPath, current);
        emitPermissionsChanged({ scope: 'worktree', projectPath });
      }
      throw error;
    }
  });
}

// ---------------------------------------------------------------------------
// Project Permission CRUD (UI-driven, analogous to global-permissions-service)
// ---------------------------------------------------------------------------

/**
 * Per-project write lock map to prevent TOCTOU races on read-modify-write.
 * Keyed by project path so different projects can be modified concurrently.
 */
const projectWriteLocks = new Map<string, Promise<void>>();

async function withProjectWriteLock<T>(
  projectPath: string,
  fn: () => Promise<T>,
): Promise<T> {
  let resolve: () => void;
  const next = new Promise<void>((r) => {
    resolve = r;
  });
  const previous = projectWriteLocks.get(projectPath) ?? Promise.resolve();
  projectWriteLocks.set(projectPath, next);

  await previous;
  try {
    return await fn();
  } finally {
    resolve!();
    // Clean up if this is the last queued operation
    if (projectWriteLocks.get(projectPath) === next) {
      projectWriteLocks.delete(projectPath);
    }
  }
}

/**
 * Read the project-level permission scope from `.jean-claude/settings.local.json`.
 * Returns only the `project` scope (not worktrees).
 */
export async function readProjectPermissions(
  projectPath: string,
): Promise<PermissionScope> {
  const settings = await readSettings(projectPath);
  return settings.permissions.project;
}

/**
 * Write the project-level permission scope to `.jean-claude/settings.local.json`.
 * Preserves the worktrees scope if it exists.
 */
async function writeProjectPermissions(
  projectPath: string,
  projectScope: PermissionScope,
): Promise<void> {
  const settings = await readSettings(projectPath);
  settings.permissions.project = projectScope;
  await writeSettings(projectPath, settings);
  // Single choke point for the UI-driven project CRUD paths (add/remove/edit
  // rule, plus their rollbacks) — every one of them writes through here.
  emitPermissionsChanged({ scope: 'project', projectPath });
}

/**
 * Add a permission rule to the project scope (via UI).
 *
 * @returns `true` if added, `false` if rejected (bare bash).
 */
type AddProjectPermissionRuleParams = {
  projectPath: string;
  toolName: string;
  input: Record<string, unknown>;
  action?: PermissionAction;
};

export function addProjectPermissionRule(
  params: AddProjectPermissionRuleParams,
): Promise<boolean>;
export function addProjectPermissionRule<T>(
  params: AddProjectPermissionRuleParams & {
    afterPersisted: () => Promise<T>;
  },
): Promise<T | false>;
export async function addProjectPermissionRule<T>({
  projectPath,
  toolName,
  input,
  action = 'allow',
  afterPersisted,
}: AddProjectPermissionRuleParams & {
  afterPersisted?: () => Promise<T>;
}): Promise<boolean | T> {
  const { tool, matchValue } = normalizeToolRequest(toolName, input);

  if (isUnrestrictedBashPattern(tool, matchValue) && action === 'allow') {
    dbg.agentPermission(
      'Refusing to allow bare "bash" at project level — a specific command pattern is required',
    );
    return false;
  }

  return withProjectWriteLock(projectPath, async () => {
    const permissions = await readProjectPermissions(projectPath);
    const previous = permissions[tool];
    permissions[tool] = buildToolPermissionConfig({
      existing: previous,
      matchValue,
      action,
    });

    await writeProjectPermissions(projectPath, permissions);
    try {
      return afterPersisted ? await afterPersisted() : true;
    } catch (error) {
      const current = await readProjectPermissions(projectPath);
      if (previous === undefined) delete current[tool];
      else current[tool] = previous;
      await writeProjectPermissions(projectPath, current);
      throw error;
    }
  });
}

/**
 * Remove a permission rule from the project scope.
 */
export async function removeProjectPermissionRule({
  projectPath,
  tool,
  pattern,
}: {
  projectPath: string;
  tool: string;
  pattern?: string;
}): Promise<void> {
  return withProjectWriteLock(projectPath, async () => {
    const permissions = await readProjectPermissions(projectPath);

    if (!pattern) {
      delete permissions[tool];
    } else {
      const existing = permissions[tool];
      if (typeof existing === 'object' && existing !== null) {
        const config = { ...existing } as Record<string, PermissionAction>;
        delete config[pattern];
        const remaining = Object.keys(config);
        if (remaining.length === 0) {
          delete permissions[tool];
        } else if (remaining.length === 1 && remaining[0] === '*') {
          permissions[tool] = config['*'] as ToolPermissionConfig;
        } else {
          permissions[tool] = config;
        }
      } else if (pattern === '*') {
        delete permissions[tool];
      }
    }

    await writeProjectPermissions(projectPath, permissions);
  });
}

/**
 * Atomically edit a project permission rule (remove old, add new in one write).
 */
export async function editProjectPermissionRule({
  projectPath,
  tool,
  oldPattern,
  newPattern,
  action,
}: {
  projectPath: string;
  tool: string;
  oldPattern: string | undefined;
  newPattern: string | undefined;
  action: PermissionAction;
}): Promise<void> {
  const newMatchValue = newPattern?.trim() || '';

  if (isUnrestrictedBashPattern(tool, newMatchValue) && action === 'allow') {
    throw new Error(
      'Bare "bash" without a command pattern is not allowed at project level',
    );
  }

  return withProjectWriteLock(projectPath, async () => {
    const permissions = await readProjectPermissions(projectPath);

    // 1. Remove old entry
    const patternChanged = oldPattern !== newPattern;
    if (patternChanged && oldPattern !== undefined) {
      const existing = permissions[tool];
      if (typeof existing === 'object' && existing !== null) {
        const config = { ...existing } as Record<string, PermissionAction>;
        delete config[oldPattern];
        const remaining = Object.keys(config);
        if (remaining.length === 0) {
          delete permissions[tool];
        } else if (remaining.length === 1 && remaining[0] === '*') {
          permissions[tool] = config['*'] as ToolPermissionConfig;
        } else {
          permissions[tool] = config;
        }
      } else if (oldPattern === '*') {
        delete permissions[tool];
      }
    }

    // 2. Add new entry
    permissions[tool] = buildToolPermissionConfig({
      existing: permissions[tool],
      matchValue: newMatchValue,
      action,
    });

    await writeProjectPermissions(projectPath, permissions);
  });
}

// ---------------------------------------------------------------------------
// Backend Compilation
// ---------------------------------------------------------------------------

/**
 * Compile resolved rules to Claude Code's permission format.
 *
 * Claude uses `{ permissions: { allow: string[], deny: string[] } }` where:
 * - Allow strings: tool name ("Edit") or "Bash(exact command)"
 * - Deny strings: same format
 *
 * Only rules with action `allow` or `deny` are compiled. Pattern rules for
 * bash become exact `Bash(pattern)` entries. Pattern rules for other tools
 * become bare tool name entries (Claude doesn't support pattern-based file
 * permissions).
 *
 * Note: This produces a "best effort" compilation. Claude's permission model
 * is simpler (exact match only), so some patterns may not translate perfectly.
 */
export function compileForClaude(rules: ResolvedPermissionRule[]): {
  allow: string[];
  deny: string[];
} {
  const allow: string[] = [];
  const deny: string[] = [];

  // Claude tool name mapping (lowercase → PascalCase)
  const toolNameMap: Record<string, string> = {
    bash: 'Bash',
    read: 'Read',
    edit: 'Edit',
    write: 'Write',
    glob: 'Glob',
    grep: 'Grep',
    webfetch: 'WebFetch',
    websearch: 'WebSearch',
    task: 'Task',
    todowrite: 'TodoWrite',
    skill: 'Skill',
  };

  for (const rule of rules) {
    if (containsDigitRegex(rule.pattern)) continue;
    if (rule.tool === '*') continue; // Claude doesn't support wildcard tool
    // Pseudo-tool: evaluated by our runtime, meaningless to the backend.
    if (rule.tool === SCRIPT_EDIT_TOOL) continue;
    if (rule.subpathRoot) continue; // Subpath rules handled by runtime evaluator
    // Claude treats `*` in `Bash(...)` as "match any text here". A wildcard
    // that is not the final character therefore also matches options injected
    // at that position and approves them without a prompt, which Claude warns
    // about on startup.
    //
    // Only `allow` rules are dropped. Skipping an allow entry can only ever
    // narrow access: in `ask`/`plan` the request falls through to our own
    // evaluator via `canUseTool`, and in `auto` it was auto-approved anyway.
    // Deny entries must still be emitted — under `auto` the SDK maps to
    // `bypassPermissions`, which never invokes `canUseTool` and honours only
    // the settings-file deny list, so dropping a deny would remove the last
    // gate on exactly the dangerous patterns users write wildcards for.
    if (
      rule.tool === 'bash' &&
      rule.action === 'allow' &&
      hasNonTrailingWildcard(rule.pattern)
    ) {
      continue;
    }
    // Legacy imports store the entire WebFetch domain rule as a lowercase key.
    const claudeName =
      toolNameMap[rule.tool] ??
      normalizeClaudeWebFetchRule(rule.tool);

    if (rule.tool === 'bash' && rule.pattern !== '*') {
      // Bash with specific pattern → Bash(pattern)
      const entry = `Bash(${rule.pattern})`;
      if (rule.action === 'allow' && !allow.includes(entry)) {
        allow.push(entry);
      } else if (rule.action === 'deny' && !deny.includes(entry)) {
        deny.push(entry);
      }
    } else if (rule.pattern === '*') {
      // Scalar rule → bare tool name
      if (rule.action === 'allow' && !allow.includes(claudeName)) {
        allow.push(claudeName);
      } else if (rule.action === 'deny' && !deny.includes(claudeName)) {
        deny.push(claudeName);
      }
    }
    // Non-bash pattern rules (e.g., file path patterns) are not supported
    // by Claude's permission model — they're silently skipped.
  }

  return { allow, deny };
}

/**
 * Compile resolved rules to OpenCode's `PermissionRuleset` format.
 *
 * OpenCode uses `Array<{ permission: string, pattern: string,
 * action: "allow" | "deny" | "ask" }>`.
 * This maps directly to our internal rule format.
 */
export function compileForOpenCode(
  rules: ResolvedPermissionRule[],
): Array<{ permission: string; pattern: string; action: PermissionAction }> {
  return [
    // OpenCode defaults to permissive allow-all unless a permission baseline is
    // provided. Keep Jean-Claude's default as ask, then let explicit rules win.
    { permission: '*', pattern: '*', action: 'ask' as const },
    ...rules
      .filter((rule) => !containsDigitRegex(rule.pattern))
      // External paths are canonicalized and evaluated by the adapter for each
      // request so replacing a directory with a symlink cannot reuse a grant.
      .filter((rule) => rule.tool !== 'external_directory')
      // Pseudo-tool: evaluated by our runtime, meaningless to the backend.
      .filter((rule) => rule.tool !== SCRIPT_EDIT_TOOL)
      .map((rule) => ({
        permission: rule.tool,
        pattern: rule.pattern,
        action: rule.action,
      })),
    // External paths require adapter-side canonicalization even when a
    // wildcard rule would otherwise allow every permission.
    { permission: 'external_directory', pattern: '*', action: 'ask' as const },
  ];
}

// ---------------------------------------------------------------------------
// Worktree Settings Compilation
// ---------------------------------------------------------------------------

/**
 * Build backend-specific settings files for a new worktree.
 *
 * Reads `.jean-claude/settings.local.json` from the source project,
 * resolves effective rules for worktree context, and writes:
 * - `.claude/settings.local.json` with Claude-compatible permissions
 * - (OpenCode permissions are passed at session creation, not via files)
 *
 * @param sourcePath - The project root (source repo)
 * @param destPath - The worktree root
 */
export async function buildWorktreeSettings(
  sourcePath: string,
  destPath: string,
): Promise<void> {
  const globalPermissions = await import('./global-permissions-service');
  const globalRules = await globalPermissions.resolveGlobalRules();

  const settings = await readSettings(sourcePath);
  const rules = resolveRules(settings, true, globalRules, destPath);

  // Write Claude-compatible settings to worktree
  const claudePerms = compileForClaude(rules);
  if (claudePerms.allow.length > 0 || claudePerms.deny.length > 0) {
    const claudeSettingsPath = path.join(
      destPath,
      '.claude',
      'settings.local.json',
    );
    const claudeDir = path.dirname(claudeSettingsPath);
    await fs.mkdir(claudeDir, { recursive: true });
    await fs.writeFile(
      claudeSettingsPath,
      JSON.stringify({ permissions: claudePerms }, null, 2) + '\n',
      'utf-8',
    );
  }
}

// ---------------------------------------------------------------------------
// Effective Permission Evaluation (runtime)
// ---------------------------------------------------------------------------

/**
 * Load settings and evaluate a tool request.
 * This is the main entry point for runtime permission checking.
 *
 * @param projectPath - The project root (for reading settings)
 * @param isWorktree - Whether the task is running in a worktree
 * @param toolName - The tool name (backend-specific casing)
 * @param input - The tool input
 *
 * @returns The permission action: 'allow', 'deny', or 'ask'
 */
export async function evaluateToolPermission({
  projectPath,
  isWorktree,
  toolName,
  input,
  workingDir,
}: {
  projectPath: string;
  isWorktree: boolean;
  toolName: string;
  input: Record<string, unknown>;
  workingDir?: string;
}): Promise<PermissionEvalResult> {
  const globalPermissions = await import('./global-permissions-service');
  const globalRules = await globalPermissions.resolveGlobalRules();

  const settings = await readSettings(projectPath);
  const rules = resolveRules(settings, isWorktree, globalRules, workingDir);
  const { tool, matchValue } = normalizeToolRequest(toolName, input);
  return evaluatePermission(
    rules,
    tool,
    matchValue,
    tool === 'bash' ? String(input.command ?? '') : undefined,
  );
}

// ---------------------------------------------------------------------------
// Legacy Compatibility (to be removed when migration is complete)
// ---------------------------------------------------------------------------

/**
 * Gets the legacy path to .claude/settings.local.json for a given root directory.
 * @deprecated Use getSettingsPath() instead.
 */
export function getSettingsLocalPath(rootDir: string): string {
  return path.join(rootDir, '.claude', 'settings.local.json');
}

/**
 * Gets the legacy path to .claude/settings.local.worktrees.json for a given root directory.
 * @deprecated Use getSettingsPath() instead.
 */
export function getWorktreeSettingsPath(rootDir: string): string {
  return path.join(rootDir, '.claude', 'settings.local.worktrees.json');
}
