import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AgentBackendConfig,
  AgentTaskContext,
} from '@shared/agent-backend-types';

const mocks = vi.hoisted(() => ({
  getOrCreateCodexAppServer: vi.fn(),
}));

vi.mock('./codex-app-server', () => ({
  getOrCreateCodexAppServer: mocks.getOrCreateCodexAppServer,
}));

import { CodexBackend } from './codex-backend';

describe('CodexBackend', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('starts a new thread when config.sessionId is missing', async () => {
    const { backend, client } = createBackend();

    await backend.start(createConfig(), [
      { type: 'text', text: 'Hello Codex' },
    ]);

    expect(client.request).toHaveBeenCalledWith('thread/start', {
      cwd: '/tmp/project',
      model: undefined,
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      config: {
        sandbox_workspace_write: {
          network_access: true,
          writable_roots: expectedPackageManagerCacheRoots(),
        },
      },
      serviceName: 'jean_claude',
    });
  });

  it('turns a command approval server request into a permission event', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Run the tests' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    emitRequest({
      id: 42,
      method: 'item/commandExecution/requestApproval',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'item-1',
        command: 'pnpm test',
        cwd: '/tmp/project',
        reason: 'Run the test suite',
      },
    });

    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'permission-request',
        request: {
          requestId: '42',
          toolName: 'bash',
          input: { command: 'pnpm test' },
          description: 'Run the test suite',
        },
      },
    });

    await backend.respondToPermission(session.sessionId, '42', {
      behavior: 'allow',
      allowMode: 'session',
    });
    expect(client.respond).toHaveBeenCalledWith(42, {
      decision: 'acceptForSession',
    });
  });

  it('surfaces approval requests from a spawned sub-agent thread', async () => {
    const { backend, client, emitRequest } = createBackend();
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method, params) => {
      if (method === 'thread/list') {
        return { data: [{ id: 'child-thread', status: { type: 'active' } }] };
      }
      return request(method, params);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Delegate the checks' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    // Sub-agent requests carry the child's own thread and turn ids.
    emitRequest({
      id: 77,
      method: 'item/commandExecution/requestApproval',
      params: {
        threadId: 'child-thread',
        turnId: 'child-turn',
        itemId: 'item-1',
        command: 'node check.mjs',
        cwd: '/tmp/project',
      },
    });

    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'permission-request',
        request: { requestId: '77', toolName: 'bash' },
      },
    });
    await backend.respondToPermission(session.sessionId, '77', {
      behavior: 'allow',
    });
    expect(client.respond).toHaveBeenCalledWith(77, { decision: 'accept' });
  });

  it('routes a sub-agent approval that arrives before Codex lists the child', async () => {
    vi.useFakeTimers();
    const { backend, client, emitRequest } = createBackend();
    let lookups = 0;
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method, params) => {
      if (method === 'thread/list') {
        lookups++;
        return { data: lookups > 1 ? [{ id: 'child-thread' }] : [] };
      }
      return request(method, params);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Delegate' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    emitRequest({
      id: 79,
      method: 'item/commandExecution/requestApproval',
      params: {
        threadId: 'child-thread',
        turnId: 'child-turn',
        itemId: 'item-1',
        command: 'node check.mjs',
      },
    });
    await vi.advanceTimersByTimeAsync(500);

    await expect(nextEvent).resolves.toMatchObject({
      value: { type: 'permission-request', request: { requestId: '79' } },
    });
    expect(lookups).toBe(2);
  });

  it('ignores requests from threads it did not spawn and remembers the answer', async () => {
    vi.useFakeTimers();
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig(), [{ type: 'text', text: 'Hello' }]);
    const foreignRequest = (id: number) =>
      emitRequest({
        id,
        method: 'item/commandExecution/requestApproval',
        params: {
          threadId: 'someone-elses-thread',
          turnId: 'other-turn',
          itemId: 'item-1',
          command: 'pnpm test',
        },
      });
    const threadListCalls = () =>
      client.request.mock.calls.filter(([method]) => method === 'thread/list')
        .length;

    foreignRequest(78);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(threadListCalls()).toBe(3);

    foreignRequest(80);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(threadListCalls()).toBe(3);
    expect(client.respond).not.toHaveBeenCalled();
    expect(client.respondError).not.toHaveBeenCalled();
  });

  it('turns a Codex user-input request into a question event and responds with answer arrays', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me a question' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    emitRequest({
      id: 'question-1',
      method: 'item/tool/requestUserInput',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'item-question-1',
        questions: [
          {
            id: 'choice',
            header: 'Choice',
            question: 'Which option?',
            isOther: false,
            isSecret: false,
            options: [{ label: 'A', description: 'First option' }],
          },
        ],
        isBlocking: true,
        autoResolutionMs: null,
      },
    });

    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'question',
        request: {
          requestId: 'question-1',
          questions: [{ id: 'choice', question: 'Which option?' }],
        },
      },
    });

    await backend.respondToQuestion(
      session.sessionId,
      'question-1',
      { choice: 'A' },
      { questionKeys: ['choice'] },
    );
    expect(client.respond).toHaveBeenCalledWith('question-1', {
      answers: { choice: { answers: ['A'] } },
    });
  });

  it('routes MCP elicitation requests through the question UI', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask through MCP elicitation' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    emitRequest({
      id: 'elicitation-1',
      method: 'mcpServer/elicitation/request',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        mode: 'form',
        message: 'Choose an environment',
        requestedSchema: {
          type: 'object',
          properties: {
            environment: {
              type: 'string',
              title: 'Environment',
              enum: ['staging', 'production'],
            },
          },
          required: ['environment'],
        },
      },
    });

    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'question',
        request: {
          requestId: 'elicitation-1',
          contextReminder: 'Choose an environment',
          questions: [{ id: 'environment', type: 'single_choice' }],
        },
      },
    });

    await backend.respondToQuestion(
      session.sessionId,
      'elicitation-1',
      { environment: 'production' },
      { questionKeys: ['environment'] },
    );
    expect(client.request).toHaveBeenCalledWith('thread/increment_elicitation', {
      threadId: 'thread-1',
    });
    expect(client.request).toHaveBeenCalledWith('thread/decrement_elicitation', {
      threadId: 'thread-1',
    });
    expect(client.respond).toHaveBeenCalledWith('elicitation-1', {
      action: 'accept',
      content: { environment: 'production' },
    });
  });

  it('returns Jean-Claude answer files in a separate elicitation field', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask through Jean-Claude MCP' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    emitRequest({
      id: 'elicitation-files',
      method: 'mcpServer/elicitation/request',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        mode: 'form',
        // Mirrors what `buildAskQuestionElicitationSchema` sends: no root key
        // beyond type/properties/required, because codex-cli cancels a form
        // elicitation whose root schema carries anything else.
        requestedSchema: {
          type: 'object',
          properties: {
            target: { type: 'string', enum: ['staging', 'production'] },
            __jean_claude_answer_files: { type: 'string' },
          },
          required: ['target'],
        },
      },
    });
    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'question',
        request: {
          questions: [
            { id: 'target', allowFileAttachments: true },
          ],
        },
      },
    });

    await backend.respondToQuestion(
      session.sessionId,
      'elicitation-files',
      { target: 'production' },
      {
        questionKeys: ['target'],
        files: {
          target: [
            { type: 'file', filename: 'plan.txt', filePath: '/tmp/plan.txt' },
          ],
        },
      },
    );
    expect(client.respond).toHaveBeenCalledWith('elicitation-files', {
      action: 'accept',
      content: {
        target: 'production',
        __jean_claude_answer_files: expect.stringContaining(
          'path="/tmp/plan.txt"',
        ),
      },
    });
  });

  // The payload below is the verified codex-cli 0.155.0 shape: `_meta` carries
  // `tool_description`/`tool_params`/`persist` but NO `tool_name`, and
  // `requestedSchema.properties` is empty. The tool name is only available from
  // the `item/started` notification that precedes it.
  const MCP_APPROVAL_PARAMS = {
    threadId: 'thread-1',
    turnId: 'turn-1',
    serverName: 'jean-claude-mcp',
    mode: 'form',
    message: 'Allow the jean-claude-mcp MCP server to run tool "ask_question"?',
    requestedSchema: { type: 'object', properties: {} },
    _meta: {
      codex_approval_kind: 'mcp_tool_call',
      persist: ['session', 'always'],
      tool_description: 'Ask the user one or more questions.',
      tool_params: { questions: [] },
    },
  };

  // The approval is parked in `pendingApprovals` only after the
  // `thread/increment_elicitation` round trip, so let microtasks settle before
  // acting as the UI would. (In production the UI cannot respond earlier: it
  // only learns of the request from the event pushed after that.)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  const MCP_TOOL_CALL_STARTED = {
    method: 'item/started',
    params: {
      threadId: 'thread-1',
      turnId: 'turn-1',
      item: {
        id: 'exec-1',
        type: 'mcpToolCall',
        server: 'jean-claude-mcp',
        tool: 'ask_question',
        status: 'inProgress',
      },
    },
  };

  it('names the tool from item/started, since the approval payload omits it', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });

    let permissionEvent: unknown;
    for (let i = 0; i < 6; i += 1) {
      const next = await events.next();
      const value = next.value as { type?: string } | undefined;
      if (value?.type === 'permission-request') {
        permissionEvent = value;
        break;
      }
    }
    expect(permissionEvent).toMatchObject({
      type: 'permission-request',
      request: {
        requestId: 'approval-1',
        // Not the bare `mcp__jean-claude-mcp` fallback: the user must be able
        // to see which tool they are approving.
        toolName: 'mcp__jean-claude-mcp__ask_question',
        input: { questions: [] },
      },
    });

    // The Codex-side elicitation timeout is paused while the human decides.
    expect(client.request).toHaveBeenCalledWith('thread/increment_elicitation', {
      threadId: 'thread-1',
    });

    await backend.respondToPermission(session.sessionId, 'approval-1', {
      behavior: 'allow',
    });
    expect(client.respond).toHaveBeenCalledWith('approval-1', {
      action: 'accept',
      content: {},
    });
    expect(client.request).toHaveBeenCalledWith('thread/decrement_elicitation', {
      threadId: 'thread-1',
    });
  });

  it('falls back to the server name when no tool name is known', async () => {
    const { backend, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    // No preceding item/started, so the tool name is genuinely unavailable.
    emitRequest({ id: 'approval-nameless', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });

    await expect(nextEvent).resolves.toMatchObject({
      value: { request: { toolName: 'mcp__jean-claude-mcp' } },
    });
  });

  it('cancels a pending MCP tool-call approval with an elicitation result', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-stop', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });

    await backend.stop(session.sessionId);

    // `{decision:'cancel'}` carries no `action` and would leave Codex's MCP
    // tool call unresolved.
    expect(client.respond).toHaveBeenCalledWith('approval-stop', {
      action: 'cancel',
    });
    expect(client.respond).not.toHaveBeenCalledWith('approval-stop', {
      decision: 'cancel',
    });
  });

  it('offers a session-allow button naming only the identified tool', async () => {
    const { backend, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });

    let permissionEvent: { request?: unknown } | undefined;
    for (let i = 0; i < 6; i += 1) {
      const next = await events.next();
      const value = next.value as { type?: string } | undefined;
      if (value?.type === 'permission-request') {
        permissionEvent = value as { request?: unknown };
        break;
      }
    }
    expect(permissionEvent?.request).toMatchObject({
      sessionAllowButton: {
        label: 'Allow ask_question for Session',
        toolsToAllow: ['mcp__jean-claude-mcp__ask_question'],
      },
    });
  });

  it('honours "allow for session" so the same MCP tool stops re-prompting', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    await backend.respondToPermission(session.sessionId, 'approval-1', {
      behavior: 'allow',
      allowMode: 'session',
    });
    client.respond.mockClear();

    // A second call to the same tool must be accepted without a new prompt.
    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-2', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    expect(client.respond).toHaveBeenCalledWith('approval-2', {
      action: 'accept',
      content: {},
    });
    await expect(
      backend.respondToPermission(session.sessionId, 'approval-2', { behavior: 'allow' }),
    ).rejects.toThrow('No pending Codex approval');
  });

  it('does not remember a plain allow-once', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();
    await backend.respondToPermission(session.sessionId, 'approval-1', {
      behavior: 'allow',
    });
    client.respond.mockClear();

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-2', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    // Still pending: no auto-accept was sent.
    expect(client.respond).not.toHaveBeenCalled();
  });

  it('never remembers a grant for an unidentified tool', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    // No item/started, so the tool is unnamed; a session grant here would
    // otherwise widen to the whole MCP server.
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();
    await backend.respondToPermission(session.sessionId, 'approval-1', {
      behavior: 'allow',
      allowMode: 'session',
    });
    client.respond.mockClear();

    emitRequest({ id: 'approval-2', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();
    expect(client.respond).not.toHaveBeenCalled();
  });

  const allowRule = (action: 'allow' | 'deny') => [
    {
      tool: 'mcp__jean-claude-mcp__ask_question',
      pattern: '*',
      action,
    },
  ];

  it('accepts without prompting when a persisted rule allows the tool', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    await backend.start(
      createConfig({ permissionRules: allowRule('allow') }),
      [{ type: 'text', text: 'Ask me something' }],
    );

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    expect(client.respond).toHaveBeenCalledWith('approval-1', {
      action: 'accept',
      content: {},
    });
    // No prompt was raised, so no elicitation pause was needed either.
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/increment_elicitation',
      expect.anything(),
    );
  });

  it('declines when a persisted rule denies the tool', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    await backend.start(
      createConfig({ permissionRules: allowRule('deny') }),
      [{ type: 'text', text: 'Ask me something' }],
    );

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    expect(client.respond).toHaveBeenCalledWith('approval-1', {
      action: 'decline',
    });
  });

  it('applies a rule added mid-run to the live session', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);

    backend.updatePermissionRules({
      sessionId: session.sessionId,
      rules: allowRule('allow'),
    });

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    expect(client.respond).toHaveBeenCalledWith('approval-1', {
      action: 'accept',
      content: {},
    });
  });

  it('keeps step-scoped rules across a mid-run refresh', async () => {
    const { backend, client, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(
      createConfig({
        persistedSessionRules: {
          'mcp__jean-claude-mcp__ask_question': 'allow',
        } as AgentBackendConfig['persistedSessionRules'],
      }),
      [{ type: 'text', text: 'Ask me something' }],
    );

    // A refresh carrying unrelated project rules must not drop the step rule.
    backend.updatePermissionRules({
      sessionId: session.sessionId,
      rules: [{ tool: 'bash', pattern: 'ls *', action: 'allow' }],
    });

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();

    expect(client.respond).toHaveBeenCalledWith('approval-1', {
      action: 'accept',
      content: {},
    });
  });

  it('reports session grants so they can be persisted into the step', async () => {
    const { backend, emitRequest, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Ask me something' },
    ]);
    expect(backend.getSessionAllowedTools(session.sessionId)).toEqual([]);

    emitNotification(MCP_TOOL_CALL_STARTED);
    emitRequest({ id: 'approval-1', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });
    await settle();
    await backend.respondToPermission(session.sessionId, 'approval-1', {
      behavior: 'allow',
      allowMode: 'project',
    });

    // Canonical permission-key form, which is what the step store expects.
    expect(backend.getSessionAllowedTools(session.sessionId)).toEqual([
      'mcp__jean-claude-mcp__ask_question',
    ]);
  });

  it('declines an unknown approval kind instead of blind-accepting it', async () => {
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig(), [{ type: 'text', text: 'Hello' }]);

    emitRequest({
      id: 'approval-future',
      method: 'mcpServer/elicitation/request',
      params: {
        ...MCP_APPROVAL_PARAMS,
        _meta: { codex_approval_kind: 'some_future_kind' },
      },
    });

    // Falls through to the elicitation-question path, which declines shapes it
    // cannot render rather than accepting with empty content.
    expect(client.respond).toHaveBeenCalledWith('approval-future', {
      action: 'decline',
    });
  });

  it('auto-approves MCP tool calls in auto mode without prompting', async () => {
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig({ interactionMode: 'auto' }), [
      { type: 'text', text: 'Just do it' },
    ]);

    emitRequest({ id: 'approval-auto', method: 'mcpServer/elicitation/request', params: MCP_APPROVAL_PARAMS });

    expect(client.respond).toHaveBeenCalledWith('approval-auto', {
      action: 'accept',
      content: {},
    });
  });

  it('auto-approves command approvals in auto mode without prompting', async () => {
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig({ interactionMode: 'auto' }), [
      { type: 'text', text: 'Run the tests' },
    ]);

    emitRequest({
      id: 'cmd-auto',
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1' },
    });

    expect(client.respond).toHaveBeenCalledWith('cmd-auto', {
      decision: 'acceptForSession',
    });
  });

  it('asks Codex for an approver even in auto mode', async () => {
    const { backend, client } = createBackend();
    await backend.start(createConfig({ interactionMode: 'auto' }), [
      { type: 'text', text: 'Just do it' },
    ]);

    // `never` would make Codex hard-deny every MCP tool call.
    expect(client.request).toHaveBeenCalledWith(
      'thread/start',
      expect.objectContaining({ approvalPolicy: 'on-request' }),
    );
  });

  it('declines unsupported MCP elicitation modes', async () => {
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig(), [{ type: 'text', text: 'Sign in' }]);

    emitRequest({
      id: 'elicitation-url',
      method: 'mcpServer/elicitation/request',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        mode: 'url',
        message: 'Sign in',
        url: 'https://example.test',
      },
    });

    expect(client.respond).toHaveBeenCalledWith('elicitation-url', {
      action: 'decline',
    });
  });

  it('turns a Codex permission-profile request into a permission event', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Request access' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();
    const nextEvent = events.next();

    emitRequest({
      id: 43,
      method: 'item/permissions/requestApproval',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'item-permissions-1',
        environmentId: null,
        startedAtMs: 1,
        cwd: '/tmp/project',
        reason: 'Need network access',
        permissions: { network: { enabled: true }, fileSystem: null },
      },
    });

    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'permission-request',
        request: {
          requestId: '43',
          toolName: 'permissions',
          description: 'Need network access',
        },
      },
    });

    await backend.respondToPermission(session.sessionId, '43', {
      behavior: 'allow',
      allowMode: 'session',
    });
    expect(client.respond).toHaveBeenCalledWith(43, {
      permissions: { network: { enabled: true }, fileSystem: null },
      scope: 'session',
    });
  });

  it('steers an active Codex turn through the follow-up prompt capability', async () => {
    const { backend, client, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Start working' },
    ]);
    const events = session.events[Symbol.asyncIterator]();
    await events.next();

    await expect(
      backend.sendUserMessage!(session.sessionId, [
        { type: 'text', text: 'Focus on the failing tests first.' },
      ]),
    ).resolves.toBe(true);
    expect(client.request).toHaveBeenCalledWith('turn/steer', {
      threadId: 'thread-1',
      input: [{ type: 'text', text: 'Focus on the failing tests first.' }],
      expectedTurnId: 'turn-1',
    });

    const nextEvent = events.next();
    emitNotification({
      method: 'item/started',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'steered-item-1',
          type: 'userMessage',
          content: [
            { type: 'text', text: 'Focus on the failing tests first.' },
          ],
        },
      },
    });
    await expect(nextEvent).resolves.toMatchObject({
      value: {
        type: 'entry',
        entry: expect.objectContaining({
          type: 'user-prompt',
          value: 'Focus on the failing tests first.',
        }),
      },
    });
  });

  it('responds with a protocol error for unsupported server requests', async () => {
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig(), [{ type: 'text', text: 'Hello' }]);

    emitRequest({
      id: 'request-1',
      method: 'item/tool/call',
      params: { threadId: 'thread-1', turnId: 'turn-1' },
    });

    expect(client.respondError).toHaveBeenCalledWith(
      'request-1',
      -32601,
      'Unsupported Codex server request: item/tool/call',
    );
  });

  it('rejects permission-profile requests without a valid profile', async () => {
    const { backend, client, emitRequest } = createBackend();
    await backend.start(createConfig(), [{ type: 'text', text: 'Request access' }]);

    emitRequest({
      id: 'permissions-invalid',
      method: 'item/permissions/requestApproval',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'item-1',
      },
    });

    expect(client.respondError).toHaveBeenCalledWith(
      'permissions-invalid',
      -32602,
      'Invalid parameters for item/permissions/requestApproval',
    );
  });

  it('cancels pending permission profiles with their protocol response shape', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Request access' },
    ]);

    emitRequest({
      id: 'permissions-cleanup',
      method: 'item/permissions/requestApproval',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'item-1',
        permissions: { network: { enabled: true } },
      },
    });

    await backend.stop(session.sessionId);

    expect(client.respond).toHaveBeenCalledWith('permissions-cleanup', {
      permissions: {},
      scope: 'turn',
    });
    expect(client.respond).not.toHaveBeenCalledWith('permissions-cleanup', {
      decision: 'cancel',
    });
  });

  it('cancels pending MCP elicitations during cleanup', async () => {
    const { backend, client, emitRequest } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Choose an environment' },
    ]);

    emitRequest({
      id: 'elicitation-cleanup',
      method: 'mcpServer/elicitation/request',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        mode: 'form',
        requestedSchema: {
          type: 'object',
          properties: { environment: { type: 'string' } },
        },
      },
    });

    await backend.stop(session.sessionId);

    expect(client.request).toHaveBeenCalledWith('thread/increment_elicitation', {
      threadId: 'thread-1',
    });
    expect(client.request).toHaveBeenCalledWith('thread/decrement_elicitation', {
      threadId: 'thread-1',
    });
    expect(client.respond).toHaveBeenCalledWith('elicitation-cleanup', {
      action: 'cancel',
    });
  });

  it('resumes existing thread when config.sessionId is present', async () => {
    const { backend, client } = createBackend();

    await backend.start(createConfig({ sessionId: 'thread-existing' }), [
      { type: 'text', text: 'Continue' },
    ]);

    expect(client.request).toHaveBeenCalledWith('thread/resume', {
      threadId: 'thread-existing',
      cwd: '/tmp/project',
      model: undefined,
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      config: {
        sandbox_workspace_write: {
          network_access: true,
          writable_roots: expectedPackageManagerCacheRoots(),
        },
      },
    });
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/start',
      expect.anything(),
    );
  });

  it('passes runtime MCP config into the Codex thread config', async () => {
    const { backend, client } = createBackend();

    await backend.start(
      createConfig({
        mcpServers: {
          'jean-claude-mcp': {
            command: 'node',
            args: ['jean-claude-mcp-server.js'],
            env: {
              JC_MCP_BRIDGE_URL: 'http://127.0.0.1:4567',
              JC_MCP_AUTH_TOKEN: 'token-1',
              JC_MCP_STEP_ID: 'step-1',
              JC_MCP_REGISTRATION_ID: 'registration-1',
            },
            tools: {
              ask_question: { approval_mode: 'auto' },
            },
          },
        },
      }),
      [{ type: 'text', text: 'Hello Codex' }],
    );

    expect(mocks.getOrCreateCodexAppServer).toHaveBeenCalledWith(undefined);
    expect(client.request).toHaveBeenCalledWith('thread/start', {
      cwd: '/tmp/project',
      model: undefined,
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      config: {
        sandbox_workspace_write: {
          network_access: true,
          writable_roots: expectedPackageManagerCacheRoots(),
        },
        mcp_servers: {
          'jean-claude-mcp': {
            command: 'node',
            args: ['jean-claude-mcp-server.js'],
            env: {
              JC_MCP_BRIDGE_URL: 'http://127.0.0.1:4567',
              JC_MCP_AUTH_TOKEN: 'token-1',
              JC_MCP_STEP_ID: 'step-1',
              JC_MCP_REGISTRATION_ID: 'registration-1',
            },
            tools: {
              ask_question: { approval_mode: 'auto' },
            },
          },
        },
      },
      serviceName: 'jean_claude',
    });
  });

  it('passes runtime MCP config when resuming threads', async () => {
    const { backend, client } = createBackend();

    await backend.start(
      createConfig({
        sessionId: 'thread-existing',
        mcpServers: {
          'jean-claude-mcp': {
            command: 'node',
            args: ['jean-claude-mcp-server.js'],
            env: {
              JC_MCP_BRIDGE_URL: 'http://127.0.0.1:4567',
              JC_MCP_AUTH_TOKEN: 'token-1',
              JC_MCP_STEP_ID: 'step-1',
              JC_MCP_REGISTRATION_ID: 'registration-1',
            },
          },
        },
      }),
      [{ type: 'text', text: 'Continue' }],
    );

    expect(mocks.getOrCreateCodexAppServer).toHaveBeenCalledWith(undefined);
    expect(client.request).toHaveBeenCalledWith('thread/resume', {
      threadId: 'thread-existing',
      cwd: '/tmp/project',
      model: undefined,
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      config: {
        sandbox_workspace_write: {
          network_access: true,
          writable_roots: expectedPackageManagerCacheRoots(),
        },
        mcp_servers: {
          'jean-claude-mcp': {
            command: 'node',
            args: ['jean-claude-mcp-server.js'],
            env: {
              JC_MCP_BRIDGE_URL: 'http://127.0.0.1:4567',
              JC_MCP_AUTH_TOKEN: 'token-1',
              JC_MCP_STEP_ID: 'step-1',
              JC_MCP_REGISTRATION_ID: 'registration-1',
            },
          },
        },
      },
    });
  });

  it('allows Codex to write linked worktree git metadata', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-codex-git-'));
    try {
      const worktreePath = path.join(root, 'worktree');
      const gitDir = path.join(root, 'repo.git', 'worktrees', 'task-1');
      const commonDir = path.join(root, 'repo.git');
      fs.mkdirSync(worktreePath, { recursive: true });
      fs.mkdirSync(gitDir, { recursive: true });
      fs.writeFileSync(path.join(worktreePath, '.git'), `gitdir: ${gitDir}\n`);
      fs.writeFileSync(path.join(gitDir, 'commondir'), '../..\n');

      const { backend, client } = createBackend();
      await backend.start(createConfig({ cwd: worktreePath }), [
        { type: 'text', text: 'Commit changes' },
      ]);

      expect(client.request).toHaveBeenCalledWith('thread/start', {
        cwd: worktreePath,
        model: undefined,
        approvalPolicy: 'on-request',
        sandbox: 'workspace-write',
        config: {
          sandbox_workspace_write: {
            network_access: true,
            writable_roots: [
              ...expectedPackageManagerCacheRoots(),
              gitDir,
              commonDir,
            ],
          },
        },
        serviceName: 'jean_claude',
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('makes granted external directories writable in the sandbox', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-codex-external-'));
    try {
      const projectGrant = fs.realpathSync.native(root);
      const sessionDirectory = path.join(projectGrant, 'session');
      fs.mkdirSync(sessionDirectory);
      const sessionGrant = fs.realpathSync.native(sessionDirectory);
      const revokedDirectory = path.join(projectGrant, 'revoked');
      fs.mkdirSync(revokedDirectory);
      const revokedGrant = fs.realpathSync.native(revokedDirectory);

      const { backend, client } = createBackend();
      await backend.start(
        createConfig({
          permissionRules: [
            {
              tool: 'external_directory',
              pattern: `${projectGrant}/**`,
              action: 'allow',
            },
            // Revoked by the later rule, so it must not reach the sandbox.
            {
              tool: 'external_directory',
              pattern: `${revokedGrant}/**`,
              action: 'allow',
            },
            {
              tool: 'external_directory',
              pattern: `${revokedGrant}/**`,
              action: 'ask',
            },
          ],
          persistedSessionRules: {
            external_directory: { [`${sessionGrant}/**`]: 'allow' },
          },
        }),
        [{ type: 'text', text: 'Write outside the project' }],
      );

      expect(client.request).toHaveBeenCalledWith(
        'thread/start',
        expect.objectContaining({
          config: {
            sandbox_workspace_write: {
              network_access: true,
              writable_roots: [
                ...expectedPackageManagerCacheRoots(),
                projectGrant,
                sessionGrant,
              ],
            },
          },
        }),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('starts a turn with prompt input', async () => {
    const { backend, client } = createBackend();

    await backend.start(createConfig({ model: 'gpt-5' }), [
      { type: 'text', text: 'Read this' },
      { type: 'image', data: 'base64-data', mimeType: 'image/png' },
      { type: 'file', filePath: '/tmp/file.txt', filename: 'file.txt' },
    ]);

    expect(client.request).toHaveBeenCalledWith('turn/start', {
      threadId: 'thread-1',
      input: [
        { type: 'text', text: 'Read this' },
        { type: 'image', url: 'data:image/png;base64,base64-data' },
        { type: 'text', text: 'Attached file: /tmp/file.txt' },
      ],
      model: 'gpt-5',
      collaborationMode: {
        mode: 'default',
        settings: {
          model: 'gpt-5',
          reasoning_effort: null,
          developer_instructions: null,
        },
      },
    });
  });

  it('passes native Plan mode to the next Codex turn', async () => {
    const { backend, client } = createBackend();

    await backend.start(createConfig({ model: 'gpt-5', interactionMode: 'plan' }), [
      { type: 'text', text: 'Make a plan' },
    ]);

    expect(client.request).toHaveBeenCalledWith('turn/start', {
      threadId: 'thread-1',
      input: [{ type: 'text', text: 'Make a plan' }],
      model: 'gpt-5',
      collaborationMode: {
        mode: 'plan',
        settings: {
          model: 'gpt-5',
          reasoning_effort: null,
          developer_instructions: null,
        },
      },
    });
  });

  it('uses the first discovered model when the default marker is absent', async () => {
    const { backend, client } = createBackend({
      modelListResult: { data: [{ id: 'gpt-5.6-codex' }] },
    });

    await backend.start(createConfig(), [{ type: 'text', text: 'Hello' }]);

    expect(client.request).toHaveBeenCalledWith('turn/start',
      expect.objectContaining({
        collaborationMode: expect.objectContaining({
          settings: expect.objectContaining({ model: 'gpt-5.6-codex' }),
        }),
      }),
    );
  });

  it('exposes the Codex app-server root PID for resource tracking', async () => {
    const { backend } = createBackend({ rootPid: 4321 });

    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Track resources' },
    ]);

    expect(session.rootPid).toBe(4321);
  });

  it('yields entry events with persisted raw row ids', async () => {
    const { backend, emitNotification, persistRaw } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'session-id', sessionId: 'thread-1' },
    });
    const next = iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'item-1', type: 'message', role: 'user', text: 'Hello' },
      },
    });

    await expect(next).resolves.toEqual({
      done: false,
      value: {
        type: 'entry',
        entry: expect.objectContaining({
          id: 'item-1',
          type: 'user-prompt',
          value: 'Hello',
        }),
        rawMessageId: 'raw-1',
      },
    });
    expect(persistRaw).toHaveBeenCalledWith({
      messageIndex: 7,
      backendSessionId: 'thread-1',
      rawData: {
        method: 'item/completed',
        params: {
          threadId: 'thread-1',
          item: { id: 'item-1', type: 'message', role: 'user', text: 'Hello' },
        },
      },
    });
  });

  it('merges repeated Codex delta raw rows by item', async () => {
    const updateRaw = vi.fn<NonNullable<AgentTaskContext['updateRaw']>>(
      async () => undefined,
    );
    const { backend, emitNotification, persistRaw } = createBackend({
      updateRaw,
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/agentMessage/delta',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'msg-1',
        delta: 'Hel',
      },
    });
    emitNotification({
      method: 'item/agentMessage/delta',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'msg-1',
        delta: 'lo',
      },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'entry', entry: { id: 'msg-1', value: 'Hel' } },
    });
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'entry-update', entry: { id: 'msg-1', value: 'Hello' } },
    });
    expect(persistRaw).toHaveBeenCalledTimes(1);
    expect(updateRaw).not.toHaveBeenCalled();

    await backend.stop(session.sessionId);

    expect(updateRaw).toHaveBeenCalledWith({
      rowId: 'raw-1',
      rawData: {
        method: 'item/agentMessage/delta',
        params: {
          threadId: 'thread-1',
          turnId: 'turn-1',
          itemId: 'msg-1',
          delta: 'Hello',
        },
      },
    });
  });

  it('ignores notifications for a different thread', async () => {
    const { backend, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    const next = iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-other',
        item: { id: 'wrong', type: 'message', role: 'user', text: 'Wrong' },
      },
    });
    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-other',
        item: {
          id: 'wrong-turn',
          type: 'message',
          role: 'user',
          text: 'Wrong',
        },
      },
    });
    await Promise.resolve();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'right', type: 'message', role: 'user', text: 'Right' },
      },
    });

    expect(await next).toMatchObject({
      done: false,
      value: { type: 'entry', entry: { id: 'right' } },
    });
  });

  it('accepts item notifications for registered Codex sub-agent child threads', async () => {
    const { backend, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Review with subagent' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'call-spawn',
          type: 'collabAgentToolCall',
          tool: 'spawnAgent',
          status: 'completed',
          receiverThreadIds: ['thread-child'],
          prompt: 'Review diff',
          model: '',
        },
      },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'entry',
        entry: {
          id: 'call-spawn',
          type: 'tool-use',
          name: 'sub-agent',
        },
      },
    });

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-child',
        turnId: 'turn-child',
        item: {
          id: 'child-message',
          type: 'agentMessage',
          text: 'Child finding',
        },
      },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'entry',
        entry: {
          id: 'child-message',
          type: 'assistant-message',
          value: 'Child finding',
          parentToolId: 'call-spawn',
        },
      },
    });
  });

  it('ignores other-thread started notifications using top-level params id', async () => {
    const { backend, emitNotification, persistRaw } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    const next = iterator.next();

    emitNotification({
      method: 'thread/started',
      params: { id: 'thread-other' },
    });
    await Promise.resolve();
    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'item-1', type: 'message', role: 'user', text: 'Accepted' },
      },
    });

    await expect(next).resolves.toMatchObject({
      value: { type: 'entry', entry: { id: 'item-1' } },
    });
    expect(persistRaw).toHaveBeenCalledTimes(1);
  });

  it('processes notifications in order when first persistRaw resolves later', async () => {
    let resolveFirst!: (value: string) => void;
    const firstPersist = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });
    const { backend, emitNotification } = createBackend({
      persistRaw: vi
        .fn<AgentTaskContext['persistRaw']>()
        .mockReturnValueOnce(firstPersist)
        .mockResolvedValueOnce('raw-2'),
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    const first = iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'item-1', type: 'message', role: 'user', text: 'First' },
      },
    });
    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'item-2', type: 'message', role: 'user', text: 'Second' },
      },
    });
    await Promise.resolve();

    resolveFirst('raw-1');

    await expect(first).resolves.toMatchObject({
      value: { type: 'entry', entry: { id: 'item-1' }, rawMessageId: 'raw-1' },
    });
    const second = iterator.next();
    await expect(second).resolves.toMatchObject({
      value: { type: 'entry', entry: { id: 'item-2' }, rawMessageId: 'raw-2' },
    });
  });

  it('emits entry before closing for queued turn completion', async () => {
    const { backend, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: { id: 'item-1', type: 'message', role: 'user', text: 'First' },
      },
    });
    emitNotification({
      method: 'turn/completed',
      params: { threadId: 'thread-1', turnId: 'turn-1' },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      done: false,
      value: { type: 'entry', entry: { id: 'item-1' } },
    });
    await expect(iterator.next()).resolves.toMatchObject({
      done: false,
      value: { type: 'complete' },
    });
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
  });

  it('ignores unscoped notifications', async () => {
    const { backend, emitNotification, persistRaw } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    const next = iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        item: { id: 'item-1', type: 'message', role: 'user', text: 'Ignored' },
      },
    });
    await Promise.resolve();
    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'item-2', type: 'message', role: 'user', text: 'Accepted' },
      },
    });

    await expect(next).resolves.toMatchObject({
      value: { type: 'entry', entry: { id: 'item-2' } },
    });
    expect(persistRaw).toHaveBeenCalledTimes(1);
  });

  it('ignores warnings without a thread scope', async () => {
    const { backend, emitNotification, persistRaw } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    const next = iterator.next();

    emitNotification({
      method: 'warning',
      params: { message: 'Some other task warning' },
    });
    await Promise.resolve();
    emitNotification({
      method: 'warning',
      params: { threadId: 'thread-1', message: 'Code Mode is unavailable' },
    });

    await expect(next).resolves.toMatchObject({
      value: {
        type: 'entry',
        entry: { type: 'system-notice', value: 'Code Mode is unavailable' },
      },
    });
    expect(persistRaw).toHaveBeenCalledTimes(1);
  });

  it('surfaces warnings from registered sub-agent child threads', async () => {
    const { backend, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Review with subagent' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'call-spawn',
          type: 'collabAgentToolCall',
          tool: 'spawnAgent',
          status: 'completed',
          receiverThreadIds: ['thread-child'],
          prompt: 'Review diff',
          model: '',
        },
      },
    });
    await iterator.next();

    emitNotification({
      method: 'warning',
      params: { threadId: 'thread-child', message: 'Child host missing' },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'entry',
        entry: { type: 'system-notice', value: 'Child host missing' },
      },
    });
  });

  it('releases a completed thread once it is idle and has no background terminal', async () => {
    vi.useFakeTimers();
    const { backend, client, emitNotification, unsubscribe } = createBackend();
    const session = await backend.start(
      createConfig({ model: 'gpt-5.3-codex' }),
      [{ type: 'text', text: 'Hello' }],
    );
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'turn/completed',
      params: { threadId: 'thread-1', turnId: 'turn-1' },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'complete',
        result: { model: 'gpt-5.3-codex' },
      },
    });
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
    expect(unsubscribe).toHaveBeenCalledOnce();
    await expect(backend.stop(session.sessionId)).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/unsubscribe',
      expect.anything(),
    );
    await vi.advanceTimersByTimeAsync(1);
    expect(client.request).toHaveBeenCalledWith('thread/unsubscribe', {
      threadId: 'thread-1',
    });
  });

  it('keeps the session running until its background terminal exits', async () => {
    vi.useFakeTimers();
    const { backend, client, emitNotification, unsubscribe } = createBackend();
    let running = true;
    let childLookupFailed = false;
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method) => {
      if (method === 'thread/backgroundTerminals/list' && running) {
        return { data: [{ processId: 'process-1', command: 'pnpm test' }] };
      }
      if (method === 'thread/list' && !childLookupFailed) {
        childLookupFailed = true;
        throw new Error('Temporary child lookup failure');
      }
      return request(method);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Run the tests' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'thread/status/changed',
      params: { threadId: 'thread-1', status: { type: 'idle' } },
    });

    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'background-tasks',
        tasks: [{ taskId: 'thread-1:process-1', description: 'pnpm test' }],
      },
    });
    emitNotification({
      method: 'turn/completed',
      params: { threadId: 'thread-1', turnId: 'turn-1', durationMs: 42 },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(unsubscribe).not.toHaveBeenCalled();

    running = false;
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'background-tasks', tasks: [] },
    });
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'complete', result: { durationMs: 42 } },
    });
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
  });

  it('starts a follow-up on the same thread while a background terminal is running', async () => {
    const { backend, client, emitNotification } = createBackend();
    let starts = 0;
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method) => {
      if (method === 'turn/start') return { turn: { id: `turn-${++starts}` } };
      if (method === 'thread/backgroundTerminals/list') {
        return { data: [{ processId: 'process-1', command: 'pnpm test' }] };
      }
      return request(method);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Start the tests' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    emitNotification({
      method: 'turn/completed',
      params: { threadId: 'thread-1', turnId: 'turn-1', durationMs: 42 },
    });
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'background-tasks' },
    });

    await expect(
      backend.sendUserMessage(session.sessionId, [
        { type: 'text', text: 'Check the output' },
      ]),
    ).resolves.toBe(true);

    expect(client.request).toHaveBeenLastCalledWith(
      'turn/start',
      expect.objectContaining({ threadId: 'thread-1' }),
    );
    expect(starts).toBe(2);
    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'result-update',
        turnId: 'turn-1',
        result: { durationMs: 42 },
      },
    });
    expect(client.request).not.toHaveBeenCalledWith(
      'turn/interrupt',
      expect.anything(),
    );
    await backend.stop(session.sessionId);
  });

  it('terminates tracked terminals and active subagents on explicit background cancellation', async () => {
    const { backend, client, emitNotification } = createBackend();
    let terminalRunning = true;
    let subagentRunning = true;
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method, params) => {
      if (method === 'thread/list' && subagentRunning) {
        return { data: [{ id: 'subagent-1', status: { type: 'active' } }] };
      }
      if (
        method === 'thread/backgroundTerminals/list' &&
        (params as { threadId: string }).threadId === 'thread-1' &&
        terminalRunning
      ) {
        return { data: [{ processId: 'process-1' }] };
      }
      if (method === 'thread/read') {
        return { thread: { turns: [{ id: 'child-turn-1', status: 'inProgress' }] } };
      }
      if (method === 'thread/backgroundTerminals/terminate') terminalRunning = false;
      if (method === 'turn/interrupt') subagentRunning = false;
      return request(method);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Start background work' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    emitNotification({
      method: 'turn/completed',
      params: { threadId: 'thread-1', turnId: 'turn-1' },
    });
    await expect(iterator.next()).resolves.toMatchObject({
      value: {
        type: 'background-tasks',
        tasks: [{ taskId: 'thread-1:process-1' }, { taskId: 'subagent-1' }],
      },
    });

    await backend.cancelBackgroundWork(session.sessionId);
    expect(client.request).toHaveBeenCalledWith(
      'thread/backgroundTerminals/terminate',
      { threadId: 'thread-1', processId: 'process-1' },
    );
    expect(client.request).toHaveBeenCalledWith('turn/interrupt', {
      threadId: 'subagent-1',
      turnId: 'child-turn-1',
    });
    await backend.stop(session.sessionId);
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'background-tasks', tasks: [] },
    });
  });

  it('retries an idle release after a transient unsubscribe failure', async () => {
    vi.useFakeTimers();
    const { backend, client } = createBackend();
    let releases = 0;
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method) => {
      if (method === 'thread/unsubscribe' && ++releases === 1) {
        throw new Error('Codex request timed out');
      }
      return request(method);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    await backend.stop(session.sessionId);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(releases).toBe(1);
    await vi.advanceTimersByTimeAsync(119_999);
    expect(releases).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(releases).toBe(2);
  });

  it('rechecks active threads, background terminals, and subagents before releasing a thread', async () => {
    vi.useFakeTimers();
    const { backend, client } = createBackend();
    let active = true;
    let hasTerminal = true;
    let hasActiveSubagent = true;
    const request = client.request.getMockImplementation()!;
    client.request.mockImplementation(async (method) => {
      if (method === 'thread/read') {
        return { thread: { status: { type: active ? 'active' : 'idle' } } };
      }
      if (method === 'thread/backgroundTerminals/list' && hasTerminal) {
        return { data: [{ processId: 'process-1' }] };
      }
      if (method === 'thread/list' && hasActiveSubagent) {
        return { data: [{ id: 'subagent-1', status: { type: 'active' } }] };
      }
      return request(method);
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Start a dev server' },
    ]);
    await backend.stop(session.sessionId);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/backgroundTerminals/list',
      expect.anything(),
    );
    active = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/unsubscribe',
      expect.anything(),
    );
    hasTerminal = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/unsubscribe',
      expect.anything(),
    );
    hasActiveSubagent = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.request).toHaveBeenCalledWith('thread/unsubscribe', {
      threadId: 'thread-1',
    });
  });

  it('holds the app-server until a scheduled thread release finishes', async () => {
    vi.useFakeTimers();
    const { backend, client } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    await backend.stop(session.sessionId);

    expect(client.hold).toHaveBeenCalledWith('thread-release:thread-1');
    expect(client.unhold).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.request).toHaveBeenCalledWith('thread/unsubscribe', {
      threadId: 'thread-1',
    });
    expect(client.unhold).toHaveBeenCalledWith('thread-release:thread-1');
  });

  it('drops the release hold when the thread is resumed', async () => {
    vi.useFakeTimers();
    const { backend, client } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    await backend.stop(session.sessionId);

    await backend.start(createConfig({ sessionId: 'thread-1' }), [
      { type: 'text', text: 'Follow up' },
    ]);
    expect(client.unhold).toHaveBeenCalledWith('thread-release:thread-1');
  });

  it('cancels a scheduled release when resuming the thread', async () => {
    vi.useFakeTimers();
    const { backend, client } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    await backend.stop(session.sessionId);

    await backend.start(createConfig({ sessionId: 'thread-1' }), [
      { type: 'text', text: 'Follow up' },
    ]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.request).not.toHaveBeenCalledWith(
      'thread/unsubscribe',
      expect.anything(),
    );
  });

  it.each(['turn/completed', 'thread/status/changed'])(
    'reports per-turn Codex usage when completing via %s',
    async (method) => {
      const { backend, emitNotification, unsubscribe } = createBackend({
        modelListResult: { data: [{ id: 'gpt-6.2-sol', isDefault: true }] },
      });
      const session = await backend.start(createConfig(), [
        { type: 'text', text: 'Hello' },
      ]);
      const iterator = session.events[Symbol.asyncIterator]();
      await iterator.next();

      for (const [total, last] of [
        [[140, 110, 0, 7], [40, 30, 0, 2]],
        [[200, 150, 10, 10], [60, 40, 10, 3]],
      ]) {
        const snapshot = ([
          inputTokens,
          cachedInputTokens,
          cacheWriteInputTokens,
          outputTokens,
        ]: number[]) => ({
          inputTokens,
          cachedInputTokens,
          cacheWriteInputTokens,
          outputTokens,
        });
        emitNotification({
          method: 'thread/tokenUsage/updated',
          params: {
            threadId: 'thread-1',
            turnId: 'turn-1',
            tokenUsage: { total: snapshot(total), last: snapshot(last) },
          },
        });
      }
      emitNotification({
        method,
        params: {
          threadId: 'thread-1',
          ...(method === 'turn/completed'
            ? { turn: { id: 'turn-1' } }
            : { status: { type: 'idle' } }),
        },
      });

      await expect(iterator.next()).resolves.toMatchObject({
        value: {
          type: 'complete',
          result: {
            isError: false,
            model: 'gpt-6.2-sol',
            usage: {
              inputTokens: 20,
              outputTokens: 5,
              cacheReadTokens: 70,
              cacheCreationTokens: 10,
            },
          },
        },
      });
      await expect(iterator.next()).resolves.toMatchObject({ done: true });
      expect(unsubscribe).toHaveBeenCalledOnce();
    },
  );

  it('ignores unscoped thread idle notifications', async () => {
    const { backend, emitNotification } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'thread/status/changed',
      params: { status: { type: 'idle' } },
    });
    await Promise.resolve();

    await backend.stop(session.sessionId);
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
  });

  it('includes a usage update received while idle completion flushes output', async () => {
    vi.useFakeTimers();
    let resolveUsage!: (id: string) => void;
    const usagePersisted = new Promise<string>((resolve) => {
      resolveUsage = resolve;
    });
    let resolveDelta!: () => void;
    const deltaFlushed = new Promise<void>((resolve) => {
      resolveDelta = resolve;
    });
    const updateRaw = vi.fn(() => deltaFlushed);
    const { backend, emitNotification, unsubscribe } = createBackend({
      updateRaw,
      persistRaw: async ({ rawData }) =>
        (rawData as { method?: string }).method === 'thread/tokenUsage/updated'
          ? usagePersisted
          : 'raw-id',
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: { id: 'msg-1', type: 'message', role: 'assistant' },
      },
    });
    await iterator.next();
    for (const delta of ['Hello', ' world']) {
      emitNotification({
        method: 'item/agentMessage/delta',
        params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'msg-1', delta },
      });
      await iterator.next();
    }

    const complete = iterator.next();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updateRaw).toHaveBeenCalled();
    const usage = { inputTokens: 10, outputTokens: 5 };
    emitNotification({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        tokenUsage: { total: usage, last: usage },
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    resolveDelta();
    await vi.advanceTimersByTimeAsync(0);
    expect(unsubscribe).not.toHaveBeenCalled();

    resolveUsage('raw-usage');
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(complete).resolves.toMatchObject({
      value: { type: 'complete', result: { isError: false, usage } },
    });
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('does not complete after idle timeout while Codex reports the thread active', async () => {
    vi.useFakeTimers();
    const { backend, emitNotification, unsubscribe } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'thread-1',
        status: { type: 'active', activeFlags: [] },
      },
    });
    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'user-1',
          type: 'userMessage',
          content: [{ type: 'text', text: 'Hello' }],
        },
      },
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(unsubscribe).not.toHaveBeenCalled();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: { id: 'msg-1', type: 'agentMessage', text: 'Done' },
      },
    });
    emitNotification({
      method: 'thread/status/changed',
      params: { threadId: 'thread-1', status: { type: 'idle' } },
    });

    const types: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const next = await iterator.next();
      if (next.done) break;
      types.push(next.value.type);
      if (next.value.type === 'complete') break;
    }
    expect(types.at(-1)).toBe('complete');
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('still completes once the active thread goes silent for the stall timeout', async () => {
    vi.useFakeTimers();
    const { backend, emitNotification, unsubscribe } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'thread-1',
        status: { type: 'active', activeFlags: [] },
      },
    });
    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: { id: 'cmd-1', type: 'commandExecution', command: 'true' },
      },
    });
    await iterator.next();

    const complete = iterator.next();
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    await expect(complete).resolves.toMatchObject({
      value: { type: 'complete', result: { isError: false } },
    });
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('reports an error when the Codex app-server dies mid-turn', async () => {
    vi.useFakeTimers();
    const { backend, emitError, emitNotification, unsubscribe } =
      createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'thread-1',
        status: { type: 'active', activeFlags: [] },
      },
    });

    const next = iterator.next();
    emitError(new Error('Codex process exited with code 1'));
    await expect(next).resolves.toMatchObject({
      value: {
        type: 'error',
        error: 'Codex stopped responding: Codex process exited with code 1',
      },
    });
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('does not complete while an MCP elicitation is pending', async () => {
    vi.useFakeTimers();
    const { backend, client, emitNotification, emitRequest, unsubscribe } =
      createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Wait for an answer' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: { id: 'msg-1', type: 'message', role: 'assistant' },
      },
    });
    await iterator.next();

    const question = iterator.next();
    emitRequest({
      id: 'elicitation-waiting',
      method: 'mcpServer/elicitation/request',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        mode: 'form',
        requestedSchema: {
          type: 'object',
          properties: { answer: { type: 'string' } },
        },
      },
    });
    await expect(question).resolves.toMatchObject({
      value: { type: 'question', request: { requestId: 'elicitation-waiting' } },
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(unsubscribe).not.toHaveBeenCalled();

    await backend.stop(session.sessionId);
    expect(client.respond).toHaveBeenCalledWith('elicitation-waiting', {
      action: 'cancel',
    });
    vi.useRealTimers();
  });

  it('closes after idle delta flush fails without retrying cleanup flush', async () => {
    vi.useFakeTimers();
    const updateRaw = vi.fn<NonNullable<AgentTaskContext['updateRaw']>>(
      async () => {
        throw new Error('database unavailable');
      },
    );
    const { backend, emitNotification, unsubscribe } = createBackend({
      updateRaw,
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: { id: 'msg-1', type: 'message', role: 'assistant' },
      },
    });
    await iterator.next();
    emitNotification({
      method: 'item/agentMessage/delta',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'msg-1',
        delta: 'Hello',
      },
    });
    await iterator.next();
    emitNotification({
      method: 'item/agentMessage/delta',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'msg-1',
        delta: ' world',
      },
    });
    await iterator.next();

    const error = iterator.next();
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(error).resolves.toMatchObject({
      value: {
        type: 'error',
        error: 'Failed to flush Codex raw deltas: database unavailable',
      },
    });
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
    expect(updateRaw).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('does not wait on speculative Codex agent command executions', async () => {
    vi.useFakeTimers();
    const { backend, emitNotification, unsubscribe } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();

    emitNotification({
      method: 'item/started',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'cmd-speculative',
          type: 'commandExecution',
          command: 'pnpm install',
          processId: null,
          source: 'agent',
          status: 'inProgress',
        },
      },
    });

    emitNotification({
      method: 'item/started',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'cmd-real',
          type: 'commandExecution',
          command: 'pnpm install',
          processId: '123',
          source: 'unifiedExecStartup',
          status: 'inProgress',
        },
      },
    });
    await iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        item: {
          id: 'cmd-real',
          type: 'commandExecution',
          command: 'pnpm install',
          processId: '123',
          source: 'unifiedExecStartup',
          status: 'failed',
          exitCode: 1,
        },
      },
    });
    await iterator.next();

    const complete = iterator.next();
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(complete).resolves.toMatchObject({
      value: { type: 'complete', result: { isError: false } },
    });
    await expect(iterator.next()).resolves.toMatchObject({ done: true });
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('emits error when raw persistence fails', async () => {
    const { backend, emitNotification, unsubscribe } = createBackend({
      persistRaw: vi.fn<AgentTaskContext['persistRaw']>(async () => {
        throw new Error('database unavailable');
      }),
    });
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);
    const iterator = session.events[Symbol.asyncIterator]();
    await iterator.next();
    const next = iterator.next();

    emitNotification({
      method: 'item/completed',
      params: {
        threadId: 'thread-1',
        item: { id: 'item-1', type: 'message', role: 'user', text: 'Hello' },
      },
    });

    await expect(next).resolves.toEqual({
      done: false,
      value: {
        type: 'error',
        error: 'Failed to persist Codex raw notification: database unavailable',
      },
    });
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('emits session id from thread start response', async () => {
    const { backend } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Hello' },
    ]);

    await expect(
      session.events[Symbol.asyncIterator]().next(),
    ).resolves.toEqual({
      done: false,
      value: { type: 'session-id', sessionId: 'thread-1' },
    });
  });

  it('emits resumed config session id when resume response lacks id', async () => {
    const { backend } = createBackend({ threadResult: {} });
    const session = await backend.start(
      createConfig({ sessionId: 'thread-existing' }),
      [{ type: 'text', text: 'Continue' }],
    );

    await expect(
      session.events[Symbol.asyncIterator]().next(),
    ).resolves.toEqual({
      done: false,
      value: { type: 'session-id', sessionId: 'thread-existing' },
    });
  });

  it('fails startup and cleans up when turn start response lacks id', async () => {
    const { backend, unsubscribe } = createBackend({ turnResult: {} });

    await expect(
      backend.start(createConfig(), [{ type: 'text', text: 'Hello' }]),
    ).rejects.toThrow('Codex turn/start did not return a turn id');
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('interrupts the active turn on stop', async () => {
    const { backend, client } = createBackend();
    const session = await backend.start(createConfig(), [
      { type: 'text', text: 'Stop later' },
    ]);

    await backend.stop(session.sessionId);

    expect(client.request).toHaveBeenCalledWith('turn/interrupt', {
      threadId: 'thread-1',
      turnId: 'turn-1',
    });
  });

  it('interrupts active turns on dispose without disposing shared process', async () => {
    const { backend, unsubscribe, serverDispose, client } = createBackend();
    await backend.start(createConfig(), [{ type: 'text', text: 'Hello' }]);

    await backend.dispose();

    expect(client.request).toHaveBeenCalledWith('turn/interrupt', {
      threadId: 'thread-1',
      turnId: 'turn-1',
    });
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(serverDispose).not.toHaveBeenCalled();
  });
});

function expectedPackageManagerCacheRoots(): string[] {
  const home = os.homedir();
  return [
    path.join(home, 'Library/pnpm'),
    path.join(home, 'Library/Caches/pnpm'),
    path.join(home, '.local/share/pnpm'),
    path.join(home, '.pnpm-store'),
    path.join(home, '.cache/pnpm'),
    path.join(home, '.npm'),
    path.join(home, '.cache/node-gyp'),
    path.join(home, 'Library/Caches/Yarn'),
    path.join(home, '.cache/yarn'),
    path.join(home, '.yarn/berry/cache'),
    path.join(home, 'Library/Caches/electron'),
    path.join(home, '.cache/electron'),
    path.join(home, 'Library/Caches/electron-builder'),
    path.join(home, '.cache/electron-builder'),
    path.join(home, 'Library/Caches/Cypress'),
    path.join(home, '.cache/Cypress'),
    path.join(home, 'Library/Caches/ms-playwright'),
    path.join(home, '.cache/ms-playwright'),
    path.join(home, 'Library/Caches/puppeteer'),
    path.join(home, '.cache/puppeteer'),
    path.join(home, '.cache/vite'),
    path.join(home, '.cache/turbo'),
    path.join(home, '.turbo'),
    path.join(home, '.cache/esbuild'),
    path.join(home, '.cache/swc'),
    path.join(home, '.cache/parcel'),
    path.join(home, 'Library/Caches/nx'),
    path.join(home, '.cache/nx'),
    path.join(home, '.gradle/caches'),
    path.join(home, 'Library/Caches/Homebrew'),
    path.join(home, '.cargo/registry'),
    path.join(home, '.cargo/git'),
    path.join(home, 'go/pkg/mod'),
    path.join(home, '.m2/repository'),
    path.join(home, '.ivy2/cache'),
  ];
}

function createBackend(
  options: {
    persistRaw?: AgentTaskContext['persistRaw'];
    threadResult?: unknown;
    turnResult?: unknown;
    modelListResult?: unknown;
    updateRaw?: AgentTaskContext['updateRaw'];
    rootPid?: number;
  } = {},
) {
  let notificationListener:
    | ((message: { method: string; params?: unknown }) => void)
    | null = null;
  let requestListener:
    | ((message: { id: number | string; method: string; params?: unknown }) => void)
    | null = null;
  let errorListener: ((error: Error) => void) | null = null;
  const unsubscribe = vi.fn();
  const unsubscribeRequest = vi.fn();
  const unsubscribeError = vi.fn();
  const request = vi.fn(async (method: string, _params?: unknown) => {
    if (method === 'thread/start' || method === 'thread/resume') {
      return (
        options.threadResult ?? { thread: { id: 'thread-1' }, id: 'thread-1' }
      );
    }
    if (method === 'turn/start') {
      return options.turnResult ?? { turn: { id: 'turn-1' }, id: 'turn-1' };
    }
    if (method === 'model/list') {
      return options.modelListResult ?? {};
    }
    if (method === 'thread/read') {
      return { thread: { status: { type: 'idle' } } };
    }
    if (method === 'thread/backgroundTerminals/list' || method === 'thread/list') {
      return { data: [] };
    }
    return {};
  });
  const client = {
    request,
    respond: vi.fn(async () => undefined),
    respondError: vi.fn(async () => undefined),
    hold: vi.fn(),
    unhold: vi.fn(),
    onNotification: vi.fn((listener) => {
      notificationListener = listener;
      return unsubscribe;
    }),
    onRequest: vi.fn((listener) => {
      requestListener = listener;
      return unsubscribeRequest;
    }),
    onError: vi.fn((listener) => {
      errorListener = listener;
      return unsubscribeError;
    }),
  };
  const serverDispose = vi.fn(async () => undefined);
  mocks.getOrCreateCodexAppServer.mockResolvedValue({
    client,
    rootPid: options.rootPid,
    dispose: serverDispose,
  });
  const persistRaw =
    options.persistRaw ??
    vi.fn<AgentTaskContext['persistRaw']>(async ({ messageIndex }) =>
      messageIndex === 7 ? 'raw-1' : `raw-${messageIndex - 6}`,
    );
  const backend = new CodexBackend({
    taskId: 'task-1',
    sessionStartIndex: 7,
    persistRaw,
    updateRaw: options.updateRaw,
  });

  return {
    backend,
    client,
    emitNotification: (message: { method: string; params?: unknown }) => {
      notificationListener?.(message);
    },
    emitRequest: (message: {
      id: number | string;
      method: string;
      params?: unknown;
    }) => {
      requestListener?.(message);
    },
    emitError: (error: Error) => {
      errorListener?.(error);
    },
    persistRaw,
    serverDispose,
    unsubscribe,
    unsubscribeError,
    unsubscribeRequest,
  };
}

function createConfig(
  overrides: Partial<AgentBackendConfig> = {},
): AgentBackendConfig {
  return {
    type: 'codex',
    cwd: '/tmp/project',
    interactionMode: 'ask',
    model: 'default',
    ...overrides,
  };
}
