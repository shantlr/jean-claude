import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import type { CodexJsonRpcProcess } from './codex/codex-json-rpc-client';

describe('restricted claude-code generation toolset', () => {
  const options: Array<Record<string, unknown>> = [];

  async function generateWith(
    input: Partial<Parameters<
      (typeof import('./provider-generation'))['claudeCodeStructuredGenerationCapability']['generate']
    >[0]> = {},
  ) {
    const { claudeCodeStructuredGenerationCapability } = await import(
      './provider-generation'
    );
    return claudeCodeStructuredGenerationCapability.generate({
      model: 'haiku',
      prompt: 'summarize',
      cwd: '/tmp',
      outputSchema: { type: 'object' },
      abortController: new AbortController(),
      ...input,
    });
  }

  beforeEach(() => {
    options.length = 0;
    vi.resetModules();
    vi.doMock('@anthropic-ai/claude-agent-sdk', () => ({
      query: (input: { options: Record<string, unknown> }) => {
        options.push(input.options);
        return (async function* () {
          yield { type: 'result', structured_output: { summary: 'ok' } };
        })();
      },
    }));
  });

  afterEach(() => {
    vi.doUnmock('@anthropic-ai/claude-agent-sdk');
    vi.resetModules();
  });

  it('limits the toolset to the allowed tools and denies subagent tools', async () => {
    const result = await generateWith({
      allowedTools: ['Read', 'Glob', 'Grep'],
    });

    expect(result.output).toEqual({ summary: 'ok' });
    expect(options[0].tools).toEqual(['Read', 'Glob', 'Grep']);
    expect(options[0].disallowedTools).toEqual(
      expect.arrayContaining(['Task', 'Agent', 'AskUserQuestion']),
    );
  });

  it('keeps the Skill tool available when a skill drives the generation', async () => {
    await generateWith({ allowedTools: ['Read'], skillName: 'my-skill' });

    expect(options[0].tools).toEqual(['Read', 'Skill']);
    expect(options[0].allowedTools).toEqual(['Read', 'Skill(my-skill)']);
  });

  it('disables every built-in tool when no tools are allowed', async () => {
    await generateWith({ allowedTools: [] });

    expect(options[0].tools).toEqual([]);
  });

  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)(
    'passes the %s effort to the SDK',
    async (thinkingEffort) => {
      await generateWith({ thinkingEffort });

      expect(options[0].effort).toBe(thinkingEffort);
    },
  );

  it('does not constrain the toolset when the caller allows everything', async () => {
    await generateWith({});

    expect(options[0].tools).toBeUndefined();
    expect(options[0].disallowedTools).toBeUndefined();
  });
});

describe('Codex generation protocol recovery', () => {
  it('continues a commit-message generation after an invalid stdout line', async () => {
    vi.resetModules();
    const {
      CodexJsonRpcClient,
      CodexJsonRpcParseError,
    } = await import('./codex/codex-json-rpc-client');

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const proc = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      kill: vi.fn(),
    }) as unknown as CodexJsonRpcProcess & {
      stdin: PassThrough;
      stdout: PassThrough;
    };
    const client = new CodexJsonRpcClient({ process: proc });
    const errors: Error[] = [];
    client.onError((error) => errors.push(error));

    vi.doMock('./codex/codex-app-server', () => ({
      getOrCreateCodexAppServer: async () => ({ client }),
    }));

    const send = (message: unknown) => {
      stdout.write(`${JSON.stringify(message)}\n`);
    };
    stdin.on('data', (chunk: Buffer) => {
      const request = JSON.parse(chunk.toString()) as {
        id: number;
        method: string;
      };
      if (request.method === 'thread/start') {
        send({ id: request.id, result: { thread: { id: 'thread-1' } } });
      } else if (request.method === 'turn/start') {
        stdout.write('and push it\n');
        send({ id: request.id, result: { turn: { id: 'turn-1' } } });
        setTimeout(() => {
          send({
            method: 'item/agentMessage/delta',
            params: {
              threadId: 'thread-1',
              turnId: 'turn-1',
              delta: '{"title":"fix: preserve generated message","body":""}',
            },
          });
          send({
            method: 'turn/completed',
            params: { threadId: 'thread-1', turnId: 'turn-1' },
          });
        }, 0);
      }
    });

    try {
      const { codexStructuredGenerationCapability } = await import(
        './provider-generation'
      );
      const result = await codexStructuredGenerationCapability.generate({
        model: 'default',
        prompt: 'generate a commit message',
        skillName: 'commit-message',
        outputSchema: { type: 'object' },
        abortController: new AbortController(),
      });

      expect(result.output).toEqual({
        title: 'fix: preserve generated message',
        body: '',
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(CodexJsonRpcParseError);
      expect(errors[0].message).toContain('(length=11)');
    } finally {
      client.dispose();
      vi.doUnmock('./codex/codex-app-server');
      vi.resetModules();
    }
  });
});
