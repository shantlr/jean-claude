import { nanoid } from 'nanoid';

import type {
  NormalizationEvent,
  NormalizedEntry,
  NormalizedResult,
  TokenUsage,
} from '@shared/normalized-message-v2';
import type {
  NormalizedQuestion,
  NormalizedQuestionOption,
  NormalizedQuestionRequest,
} from '@shared/agent-backend-types';
import type { InteractionMode } from '@shared/types';
import {
  buildAttachedFilesXml,
  JEAN_CLAUDE_ANSWER_FILES_FIELD,
} from '@shared/attached-files';
import type { PromptFilePart } from '@shared/agent-backend-types';

type UserPromptEntry = NormalizedEntry & { type: 'user-prompt' };
type AssistantEntry = NormalizedEntry & { type: 'assistant-message' };
type ToolUseEntry = NormalizedEntry & { type: 'tool-use' };
type ItemEntry =
  | UserPromptEntry
  | AssistantEntry
  | ToolUseEntry
  | NormalizedEntry;

export type { NormalizationEvent };

export type CodexNotification = {
  method: string;
  params?: Record<string, unknown>;
};

export type CodexNormalizationContext = {
  interactionMode?: InteractionMode;
  emittedSessionIds: Set<string>;
  itemEntries: Map<string, NormalizedEntry>;
  commandOutputChunks: Map<string, string[]>;
  itemText: Map<string, string>;
  /** Warning texts already surfaced in this session (Codex repeats them). */
  emittedWarnings?: Set<string>;
  model?: string;
  turnUsage?: { turnId: string; baseline: TokenUsage; total: TokenUsage };
  subagentToolIdsByThreadId: Map<string, string>;
};

export function normalizeCodexQuestionRequest({
  requestId,
  params,
}: {
  requestId: string;
  params: Record<string, unknown>;
}): NormalizedQuestionRequest | undefined {
  const questions = Array.isArray(params.questions)
    ? params.questions
        .map((question) => normalizeCodexQuestion(question))
        .filter((question): question is NormalizedQuestion => question !== undefined)
    : [];

  if (questions.length === 0) return undefined;

  return { requestId, questions };
}

export type CodexMcpElicitation = {
  request: NormalizedQuestionRequest;
  schema: Record<string, unknown>;
};

export function normalizeCodexMcpElicitation({
  requestId,
  params,
}: {
  requestId: string;
  params: Record<string, unknown>;
}): CodexMcpElicitation | undefined {
  if (params.mode !== 'form') return undefined;
  const schema = record(params.requestedSchema);
  const properties = record(schema?.properties);
  if (!schema || !properties) return undefined;

  const required = new Set(stringArray(schema.required));
  const allowsAttachments = Object.hasOwn(
    properties,
    JEAN_CLAUDE_ANSWER_FILES_FIELD,
  );
  const questions = Object.entries(properties).flatMap(([id, value]) => {
    if (allowsAttachments && id === JEAN_CLAUDE_ANSWER_FILES_FIELD) return [];
    const property = record(value);
    if (!property) return [];
    const options = elicitationOptions(property, allowsAttachments);
    const isMulti = property.type === 'array';
    return [{
      id,
      type: isMulti
        ? 'multi_choice'
        : options.length > 0
          ? 'single_choice'
          : 'text',
      question: str(property.description) ?? str(property.title) ?? id,
      header: str(property.title) ?? id,
      options,
      multiSelect: isMulti,
      required: required.has(id),
      allowFileAttachments: allowsAttachments,
      allowLeaveEmpty: allowsAttachments,
    } satisfies NormalizedQuestion];
  });

  return questions.length === 0
    ? undefined
    : {
        request: {
          requestId,
          ...(nonEmptyString(params.message)
            ? { contextReminder: nonEmptyString(params.message) }
            : {}),
          questions,
        },
        schema,
      };
}

export function codexMcpElicitationContentFromAnswers({
  schema,
  answers,
  files,
  leftEmptyQuestionKeys = [],
}: {
  schema: Record<string, unknown>;
  answers: Record<string, string>;
  files?: Record<string, PromptFilePart[]>;
  leftEmptyQuestionKeys?: string[];
}): Record<string, unknown> {
  const properties = record(schema.properties) ?? {};
  const allowsAttachments = Object.hasOwn(
    properties,
    JEAN_CLAUDE_ANSWER_FILES_FIELD,
  );
  const content: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(properties)) {
    if (allowsAttachments && id === JEAN_CLAUDE_ANSWER_FILES_FIELD) continue;
    const property = record(value);
    const answer = answers[id];
    if (!property || answer === undefined) continue;
    if (leftEmptyQuestionKeys.includes(id)) {
      if (property.type === 'array') content[id] = [];
      else if (property.type === 'string') content[id] = '';
      // Other typed schemas have no empty value; omit them instead of
      // converting a blank into a stated number or boolean answer.
      continue;
    }
    if (property.type === 'array') {
      try {
        const parsed: unknown = JSON.parse(answer);
        content[id] = Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === 'string')
          : answer.split(',').map((item) => item.trim()).filter(Boolean);
      } catch {
        content[id] = answer.split(',').map((item) => item.trim()).filter(Boolean);
      }
    } else if (property.type === 'number') {
      content[id] = Number(answer);
    } else if (property.type === 'integer') {
      content[id] = Number.parseInt(answer, 10);
    } else if (property.type === 'boolean') {
      content[id] = answer === 'true';
    } else {
      content[id] = answer;
    }
  }
  const attachedFiles = Object.entries(files ?? {})
    .filter(([, questionFiles]) => questionFiles.length > 0)
    .map(
      ([questionKey, questionFiles]) =>
        `${questionKey}:${buildAttachedFilesXml(questionFiles)}`,
    );
  if (attachedFiles.length > 0) {
    if (!allowsAttachments) {
      throw new Error('MCP elicitation schema does not support attachments');
    }
    content[JEAN_CLAUDE_ANSWER_FILES_FIELD] = attachedFiles.join('\n\n');
  }
  return content;
}

function elicitationOptions(
  property: Record<string, unknown>,
  excludeEmpty: boolean,
): NormalizedQuestionOption[] {
  const values = Array.isArray(property.enum)
    ? property.enum.filter((value): value is string =>
        typeof value === 'string' && (!excludeEmpty || value !== ''),
      )
    : [];
  const item = record(property.items);
  const itemValues = Array.isArray(item?.enum)
    ? item.enum.filter((value): value is string =>
        typeof value === 'string' && (!excludeEmpty || value !== ''),
      )
    : [];
  return (values.length > 0 ? values : itemValues).map((label) => ({
    label,
    description: '',
  }));
}

function normalizeCodexQuestion(value: unknown): NormalizedQuestion | undefined {
  const question = record(value);
  const id = str(question?.id);
  const text = str(question?.question);
  if (id === undefined || text === undefined) return undefined;

  const options = Array.isArray(question?.options)
    ? question.options
        .map((option) => normalizeCodexQuestionOption(option))
        .filter((option): option is NormalizedQuestionOption => option !== undefined)
    : [];

  return {
    id,
    question: text,
    header: str(question?.header) ?? 'Question',
    options,
    multiSelect: false,
    type: options.length > 0 ? 'single_choice' : 'text',
    allowFreeform: question?.isOther === true,
  };
}

function normalizeCodexQuestionOption(
  value: unknown,
): NormalizedQuestionOption | undefined {
  const option = record(value);
  const label = str(option?.label);
  if (label === undefined) return undefined;
  return {
    label,
    description: str(option?.description) ?? '',
  };
}

export function createCodexNormalizationContext({
  interactionMode,
}: { interactionMode?: InteractionMode } = {}): CodexNormalizationContext {
  return {
    interactionMode,
    emittedSessionIds: new Set(),
    itemEntries: new Map(),
    commandOutputChunks: new Map(),
    itemText: new Map(),
    subagentToolIdsByThreadId: new Map(),
  };
}

export function normalizeCodexNotification(
  notification: CodexNotification,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const params = notification.params ?? {};

  switch (notification.method) {
    case 'thread/started':
      return normalizeThreadStarted(params, ctx);
    case 'thread/status/changed':
      return normalizeThreadStatusChanged(params);
    case 'item/started':
      return normalizeItemStarted(params, ctx);
    case 'item/agentMessage/delta':
      return normalizeAgentMessageDelta(params, ctx);
    case 'item/commandExecution/outputDelta':
      return normalizeCommandOutputDelta(params, ctx);
    case 'item/completed':
      return normalizeItemCompleted(params, ctx);
    case 'thread/tokenUsage/updated':
      recordTurnUsage(params, ctx);
      return [];
    case 'turn/completed':
      return normalizeTurnCompleted(params, ctx);
    case 'warning':
      return normalizeWarning(params, ctx);
    default:
      return [];
  }
}

// Emitted on every Codex session while Jean-Claude enables
// `default_mode_request_user_input`; expected, so not worth showing.
const IGNORED_WARNING_PREFIXES = ['Under-development features enabled'];

// Codex reports environment problems (missing helper binaries, bad config)
// only through `warning` notifications. Without surfacing them, the user just
// sees the agent fail with no visible cause.
function normalizeWarning(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const message = str(params.message)?.trim();
  if (!message) return [];
  if (IGNORED_WARNING_PREFIXES.some((prefix) => message.startsWith(prefix))) {
    return [];
  }

  ctx.emittedWarnings ??= new Set();
  if (ctx.emittedWarnings.has(message)) return [];
  ctx.emittedWarnings.add(message);

  return [
    {
      type: 'entry',
      entry: {
        id: nanoid(),
        date: new Date().toISOString(),
        type: 'system-notice',
        level: 'warning',
        value: message,
      },
    },
  ];
}

function normalizeCommandOutputDelta(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const itemId = str(params.itemId) ?? str(params.item_id) ?? str(params.id);
  const delta = str(params.delta) ?? str(params.output) ?? str(params.text);
  if (itemId === undefined || delta === undefined) return [];

  const existingEntry = ctx.itemEntries.get(itemId);
  if (existingEntry?.type !== 'tool-use' || existingEntry.name !== 'bash') {
    return [];
  }

  const chunks = ctx.commandOutputChunks.get(itemId) ?? [];
  chunks.push(delta);
  ctx.commandOutputChunks.set(itemId, chunks);
  return [{ type: 'command-output-delta', entryId: existingEntry.id, delta }];
}

function normalizeThreadStatusChanged(
  params: Record<string, unknown>,
): NormalizationEvent[] {
  const status = record(params.status);
  if (str(status?.type) !== 'idle') return [];

  return [
    {
      type: 'complete',
      result: {
        isError: isErrorValue(status?.error) || isErrorValue(params.error),
      },
    },
  ];
}

function normalizeThreadStarted(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const thread = record(params.thread);
  const sessionId = str(thread?.id) ?? str(params.threadId) ?? str(params.id);
  if (sessionId === undefined || ctx.emittedSessionIds.has(sessionId)) {
    return [];
  }

  ctx.emittedSessionIds.add(sessionId);
  return [{ type: 'session-id', sessionId }];
}

function normalizeItemStarted(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const item = record(params.item);
  if (item === undefined) return [];

  const itemId = itemIdFromItem(item, params);
  if (itemId === undefined) return [];

  if (str(item.type) === 'subAgentActivity') {
    return normalizeSubAgentActivity({ item, itemId, params, ctx });
  }

  if (str(item.type) === 'contextCompaction') {
    const entry: NormalizedEntry = {
      id: itemId,
      date: dateFromParams(params) ?? dateFromItem(item),
      type: 'system-status',
      status: 'compacting',
    };
    ctx.itemEntries.set(itemId, entry);
    return [{ type: 'entry', entry }];
  }

  if (isAssistantMessageItem(item)) {
    const text = textFromItem(item) ?? '';
    const entry = withParentToolId(
      createAssistantEntry(itemId, item, text),
      parentToolIdFromParams(params, ctx),
    );
    ctx.itemEntries.set(itemId, entry);
    ctx.itemText.set(itemId, text);
    return [{ type: 'entry', entry }];
  }

  if (isUserMessageItem(item)) {
    const text = textFromItem(item);
    if (text === undefined) return [];

    const entry: UserPromptEntry = {
      id: itemId,
      date: dateFromItem(item),
      type: 'user-prompt',
      value: text,
    };
    const entryWithParent = withParentToolId(
      entry,
      parentToolIdFromParams(params, ctx),
    );
    ctx.itemEntries.set(itemId, entryWithParent);
    return [{ type: 'entry', entry: entryWithParent }];
  }

  const entry = addCodexPermissionMetadata(
    createToolEntry(item, itemId),
    ctx,
  );
  if (entry === undefined) return [];

  const entryWithParent = withParentToolId(
    entry,
    parentToolIdFromParams(params, ctx),
  );
  ctx.itemEntries.set(itemId, entryWithParent);
  registerSubagentThreadIds(entryWithParent, item, ctx, params);
  return [{ type: 'entry', entry: entryWithParent }];
}

function normalizeAgentMessageDelta(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const itemId = str(params.itemId) ?? str(params.item_id) ?? str(params.id);
  const delta = str(params.delta) ?? str(params.text) ?? str(params.content);
  if (itemId === undefined || delta === undefined) return [];

  const existingText = ctx.itemText.get(itemId) ?? '';
  const nextText = existingText + delta;
  const existingEntry = ctx.itemEntries.get(itemId);
  const parentToolId = parentToolIdFromParams(params, ctx);
  const entry: AssistantEntry = {
    ...(existingEntry?.type === 'assistant-message'
      ? existingEntry
      : {
          id: itemId,
          date: new Date().toISOString(),
          type: 'assistant-message' as const,
        }),
    value: nextText,
  };
  const entryWithParent = withParentToolId(entry, parentToolId);

  ctx.itemEntries.set(itemId, entryWithParent);
  ctx.itemText.set(itemId, nextText);
  return [
    {
      type:
        existingEntry?.type === 'assistant-message' ? 'entry-update' : 'entry',
      entry: entryWithParent,
    },
  ];
}

function normalizeItemCompleted(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const item = record(params.item);
  if (item === undefined) return [];

  const itemId = itemIdFromItem(item, params);
  if (itemId === undefined) return [];

  if (str(item.type) === 'subAgentActivity') {
    return normalizeSubAgentActivity({ item, itemId, params, ctx });
  }

  if (str(item.type) === 'contextCompaction') {
    const entry: NormalizedEntry = {
      id: `${itemId}-completed`,
      date: dateFromParams(params) ?? dateFromItem(item),
      type: 'system-status',
      status: null,
    };
    ctx.itemEntries.set(entry.id, entry);
    return [{ type: 'entry', entry }];
  }

  const collabUpdate = normalizeCollabAgentCompletion(item, ctx);
  if (collabUpdate.length > 0) return collabUpdate;

  if (isUserMessageItem(item)) {
    const text = textFromItem(item);
    if (text === undefined) return [];
    const existingEntry = ctx.itemEntries.get(itemId);

    const entry: UserPromptEntry = {
      id: itemId,
      date: dateFromItem(item),
      type: 'user-prompt',
      value: text,
    };
    const entryWithParent = withParentToolId(
      entry,
      parentToolIdFromParams(params, ctx),
    );
    ctx.itemEntries.set(itemId, entryWithParent);
    return [
      {
        type: existingEntry?.type === 'user-prompt' ? 'entry-update' : 'entry',
        entry: entryWithParent,
      },
    ];
  }

  if (isAssistantMessageItem(item)) {
    const text = textFromItem(item) ?? ctx.itemText.get(itemId) ?? '';
    const existingEntry = ctx.itemEntries.get(itemId);
    const parentToolId = parentToolIdFromParams(params, ctx);
    const entry: AssistantEntry = {
      ...(existingEntry?.type === 'assistant-message'
        ? existingEntry
        : createAssistantEntry(itemId, item, text)),
      value: text,
    };
    const entryWithParent = withParentToolId(entry, parentToolId);
    ctx.itemEntries.set(itemId, entryWithParent);
    ctx.itemText.set(itemId, text);
    return [
      {
        type:
          existingEntry?.type === 'assistant-message'
            ? 'entry-update'
            : 'entry',
        entry: entryWithParent,
      },
    ];
  }

  const existingEntry = ctx.itemEntries.get(itemId);
  if (existingEntry?.type === 'tool-use') {
    const entry = addToolResult(existingEntry, item);
    if (entry === undefined) return [];

    if (entry.name === 'bash') {
      const chunks = ctx.commandOutputChunks.get(itemId);
      if (chunks !== undefined) {
        ctx.commandOutputChunks.delete(itemId);
        const streamed = chunks.join('');
        const result = entry.result;
        if (result && typeof result === 'object' && 'content' in result) {
          const content = result.content;
          if (typeof content === 'string' && content.length === 0) {
            entry.result = { ...result, content: streamed };
          }
        }
      }
    }

    ctx.itemEntries.set(itemId, entry);
    return [{ type: 'entry-update', entry }];
  }

  const entry = addCodexPermissionMetadata(
    createToolEntry(item, itemId),
    ctx,
  );
  if (entry === undefined) return [];

  const entryWithResult =
    entry.type === 'tool-use' ? (addToolResult(entry, item) ?? entry) : entry;
  const entryWithParent = withParentToolId(
    entryWithResult,
    parentToolIdFromParams(params, ctx),
  );
  ctx.itemEntries.set(itemId, entryWithParent);
  registerSubagentThreadIds(entryWithParent, item, ctx, params);
  return [{ type: 'entry', entry: entryWithParent }];
}

function subtractUsage(total: TokenUsage, baseline: TokenUsage): TokenUsage {
  return {
    inputTokens: Math.max(0, total.inputTokens - baseline.inputTokens),
    outputTokens: Math.max(0, total.outputTokens - baseline.outputTokens),
    cacheReadTokens: Math.max(
      0,
      (total.cacheReadTokens ?? 0) - (baseline.cacheReadTokens ?? 0),
    ),
    cacheCreationTokens: Math.max(
      0,
      (total.cacheCreationTokens ?? 0) - (baseline.cacheCreationTokens ?? 0),
    ),
  };
}

function appServerUsage(value: unknown): TokenUsage | undefined {
  const snapshot = record(value);
  const usage = usageFromUnknown(snapshot);
  if (!usage) return undefined;

  const cacheReadTokens = num(snapshot?.cachedInputTokens) ?? 0;
  const cacheCreationTokens = num(snapshot?.cacheWriteInputTokens) ?? 0;
  return {
    ...usage,
    inputTokens: Math.max(
      0,
      usage.inputTokens - cacheReadTokens - cacheCreationTokens,
    ),
    cacheReadTokens,
    cacheCreationTokens,
  };
}

function recordTurnUsage(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): void {
  const turnId = str(params.turnId);
  const tokenUsage = record(params.tokenUsage);
  const total = appServerUsage(tokenUsage?.total);
  const last = appServerUsage(tokenUsage?.last);
  if (!turnId || !total || !last) return;

  // The first update includes the first request plus any earlier turns.
  if (ctx.turnUsage?.turnId !== turnId) {
    ctx.turnUsage = { turnId, baseline: subtractUsage(total, last), total };
  } else {
    ctx.turnUsage.total = total;
  }
}

export function getCodexTurnUsage(
  ctx: CodexNormalizationContext,
  turnId: string | null,
): TokenUsage | undefined {
  const usage = ctx.turnUsage;
  if (usage && usage.turnId === turnId) {
    return subtractUsage(usage.total, usage.baseline);
  }
  return undefined;
}

function normalizeTurnCompleted(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  const result: NormalizedResult = {
    isError: isErrorValue(params.isError) || isErrorValue(params.error),
  };
  const durationMs = num(params.durationMs) ?? num(params.duration_ms);
  const usage = usageFromUnknown(params.usage);
  const model = modelFromParams(params) ?? ctx.model;

  if (durationMs !== undefined) result.durationMs = durationMs;
  if (usage !== undefined) result.usage = usage;
  if (model !== undefined) result.model = model;

  return [{ type: 'complete', result }];
}

function createAssistantEntry(
  itemId: string,
  item: Record<string, unknown>,
  value: string,
): AssistantEntry {
  return {
    id: itemId,
    date: dateFromItem(item),
    type: 'assistant-message',
    value,
  };
}

function createToolEntry(
  item: Record<string, unknown>,
  itemId: string,
): ItemEntry | undefined {
  const type = str(item.type);
  if (
    type === undefined ||
    isUserMessageItem(item) ||
    isAssistantMessageItem(item)
  ) {
    return undefined;
  }

  if (type === 'command' || type === 'commandExecution') {
    if (isSpeculativeAgentCommandExecution(item)) return undefined;

    const files = filesFromCommandActions(item);
    if (files.length > 0) {
      const firstFile = files[0];
      return {
        id: itemId,
        date: dateFromItem(item),
        type: 'tool-use',
        toolId: itemId,
        name: 'edit',
        input: {
          filePath: firstFile.filePath,
          oldString: '',
          newString: '',
          files,
        },
      };
    }

    const readPath = singleReadPathFromCommandActions(item);
    if (readPath !== undefined) {
      return {
        id: itemId,
        date: dateFromItem(item),
        type: 'tool-use',
        toolId: itemId,
        name: 'read',
        input: { filePath: readPath },
      };
    }

    const command = str(item.command) ?? str(item.cmd) ?? str(item.text);
    if (command === undefined || command.trim() === '') return undefined;

    const description = str(item.description) ?? str(item.summary);
    return {
      id: itemId,
      date: dateFromItem(item),
      type: 'tool-use',
      toolId: itemId,
      name: 'bash',
      input: {
        command,
        ...(description === undefined ? {} : { description }),
      },
    };
  }

  if (type === 'fileChange') {
    const files = filesFromFileChangeItem(item);
    if (files.length === 0) return undefined;
    const firstFile = files[0];

    return {
      id: itemId,
      date: dateFromItem(item),
      type: 'tool-use',
      toolId: itemId,
      name: 'edit',
      input: {
        filePath: firstFile.filePath,
        oldString: '',
        newString: '',
        files,
      },
    };
  }

  if (type === 'reasoning') {
    const text = reasoningTextFromItem(item);
    if (text === undefined) return undefined;

    return {
      id: itemId,
      date: dateFromItem(item),
      type: 'thinking',
      value: text,
    };
  }

  if (type === 'collabAgentToolCall') {
    return createCollabAgentToolEntry(item, itemId);
  }

  if (type === 'webSearch') {
    const entry = createWebSearchToolEntry(item, itemId);
    if (entry !== undefined || isEmptyWebSearchPlaceholder(item)) {
      return entry;
    }
  }

  return {
    id: itemId,
    date: dateFromItem(item),
    type: 'tool-use',
    toolId: itemId,
    name: 'codex-tool',
    input: { originalType: type, item: { ...item } },
  };
}

function addCodexPermissionMetadata(
  entry: ItemEntry | undefined,
  ctx: CodexNormalizationContext,
): ItemEntry | undefined {
  if (entry?.type !== 'tool-use' || ctx.interactionMode !== 'ask') {
    return entry;
  }

  return {
    ...entry,
    permission: {
      allowedBy: 'system',
      source: 'sandbox',
    },
  };
}

/**
 * Codex reports sub-agent lifecycle as a stream of `subAgentActivity` items,
 * one item id per event (`started`, `interacted`, `completed`). They are keyed
 * by `agentThreadId`, so one card per thread — not per event.
 *
 * Activity whose `agentThreadId` is the reporting thread itself (`agentPath`
 * `/root`) is the main agent reporting on itself. It must never become a
 * sub-agent card: the thread id would then be registered in
 * `subagentToolIdsByThreadId` and every later main-thread entry would be
 * re-parented into that collapsed card, hiding the whole conversation.
 */
function normalizeSubAgentActivity({
  item,
  itemId,
  params,
  ctx,
}: {
  item: Record<string, unknown>;
  itemId: string;
  params: Record<string, unknown>;
  ctx: CodexNormalizationContext;
}): NormalizationEvent[] {
  const agentThreadId = str(item.agentThreadId);
  const reportingThreadId = str(params.threadId) ?? str(params.thread_id);
  if (agentThreadId === undefined) return [];
  if (agentThreadId === reportingThreadId) return [];
  if (isRootAgentPath(str(item.agentPath))) return [];

  const kind = str(item.kind);
  const isCompleted = kind === 'completed';
  const existingToolId = ctx.subagentToolIdsByThreadId.get(agentThreadId);
  const existing = existingToolId
    ? ctx.itemEntries.get(existingToolId)
    : undefined;

  if (existing?.type === 'tool-use' && existing.name === 'sub-agent') {
    // Already complete and nothing new to say.
    if (isCompleted === Boolean(existing.result)) return [];

    const entry: ToolUseEntry = isCompleted
      ? { ...existing, result: { output: '' } }
      : withoutResult(existing);
    ctx.itemEntries.set(entry.toolId, entry);
    return [{ type: 'entry-update', entry }];
  }

  const agentName = agentNameFromPath(str(item.agentPath));
  const entry: ToolUseEntry = {
    id: itemId,
    date: dateFromParams(params) ?? dateFromItem(item),
    type: 'tool-use',
    toolId: itemId,
    name: 'sub-agent',
    input: {
      agentType: 'Codex',
      description: agentName,
      prompt: agentName,
    },
    ...(isCompleted ? { result: { output: '' } } : {}),
  };

  ctx.itemEntries.set(itemId, entry);
  ctx.subagentToolIdsByThreadId.set(agentThreadId, itemId);
  return [{ type: 'entry', entry }];
}

function withoutResult(entry: ToolUseEntry): ToolUseEntry {
  const next = { ...entry };
  delete (next as { result?: unknown }).result;
  return next;
}

function isRootAgentPath(agentPath: string | undefined): boolean {
  const segments = agentPath
    ?.trim()
    .split(/[\\/]+/)
    .filter((segment) => segment !== '');
  return segments === undefined || segments.length <= 1;
}

function agentNameFromPath(agentPath: string | undefined): string {
  const segments = agentPath
    ?.trim()
    .split(/[\\/]+/)
    .filter((segment) => segment !== '');
  return segments?.at(-1) ?? 'Codex subagent';
}

function createCollabAgentToolEntry(
  item: Record<string, unknown>,
  itemId: string,
): ToolUseEntry | undefined {
  if (str(item.tool) !== 'spawnAgent') return undefined;

  const prompt = str(item.prompt) ?? '';
  const receiverThreadIds = stringArray(item.receiverThreadIds);
  if (prompt.trim() === '' || receiverThreadIds.length === 0) {
    return undefined;
  }

  return {
    id: itemId,
    date: dateFromItem(item),
    type: 'tool-use',
    toolId: itemId,
    name: 'sub-agent',
    input: {
      agentType: nonEmptyString(item.model) ?? 'Codex',
      description: firstLine(prompt) || 'Codex subagent',
      prompt,
    },
  };
}

function createWebSearchToolEntry(
  item: Record<string, unknown>,
  itemId: string,
): ToolUseEntry | undefined {
  const action = webSearchAction(item);

  if (action === 'search') {
    const query = str(item.query);
    if (query === undefined || query.trim() === '') return undefined;

    return {
      id: itemId,
      date: dateFromItem(item),
      type: 'tool-use',
      toolId: itemId,
      name: 'web-search',
      input: { query },
    };
  }

  if (action === 'openPage') {
    const actionRecord = record(item.action);
    const url = str(item.url) ?? str(actionRecord?.url);
    if (url === undefined || url.trim() === '') return undefined;

    return {
      id: itemId,
      date: dateFromItem(item),
      type: 'tool-use',
      toolId: itemId,
      name: 'web-fetch',
      input: {
        url,
        prompt: str(item.prompt) ?? str(item.query) ?? '',
      },
    };
  }

  return undefined;
}

function isEmptyWebSearchPlaceholder(item: Record<string, unknown>): boolean {
  const placeholderKeys = new Set([
    'id',
    'type',
    'action',
    'status',
    'timestamp',
    'createdAt',
    'created_at',
    'time',
  ]);

  return Object.entries(item).every(
    ([key, value]) =>
      placeholderKeys.has(key) || isEmptyPlaceholderValue(value),
  );
}

function isEmptyPlaceholderValue(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (record(value)?.type === 'other') return true;
  return false;
}

function webSearchAction(item: Record<string, unknown>): string | undefined {
  return str(item.action) ?? str(record(item.action)?.type);
}

function normalizeCollabAgentCompletion(
  item: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): NormalizationEvent[] {
  if (str(item.type) !== 'collabAgentToolCall') return [];

  const tool = str(item.tool);
  if (tool !== 'wait' && tool !== 'closeAgent') return [];

  const events: NormalizationEvent[] = [];
  const threadIds = stringArray(item.receiverThreadIds);
  for (const threadId of threadIds) {
    const output = collabAgentOutput(item, threadId);
    if (output === undefined) continue;

    const toolId = ctx.subagentToolIdsByThreadId.get(threadId);
    if (toolId === undefined) continue;

    const existingEntry = ctx.itemEntries.get(toolId);
    if (existingEntry?.type !== 'tool-use') continue;
    if (existingEntry.name !== 'sub-agent') continue;

    const entry: ToolUseEntry = {
      ...existingEntry,
      result: { output },
    };
    ctx.itemEntries.set(toolId, entry);
    events.push({ type: 'entry-update', entry });
  }

  return events;
}

function collabAgentOutput(
  item: Record<string, unknown>,
  threadId: string,
): string | undefined {
  const agentsStates = record(item.agentsStates);
  if (agentsStates === undefined) return undefined;

  return str(record(agentsStates[threadId])?.message);
}

function registerSubagentThreadIds(
  entry: NormalizedEntry,
  item: Record<string, unknown>,
  ctx: CodexNormalizationContext,
  params: Record<string, unknown>,
): void {
  if (entry.type !== 'tool-use' || entry.name !== 'sub-agent') return;

  const reportingThreadId = str(params.threadId) ?? str(params.thread_id);
  for (const threadId of subagentThreadIdsFromItem(item)) {
    // Never re-parent the reporting thread into one of its own sub-agent
    // cards: every later entry of that thread would be hidden inside it.
    if (threadId === reportingThreadId) continue;
    ctx.subagentToolIdsByThreadId.set(threadId, entry.toolId);
  }
}

function subagentThreadIdsFromItem(item: Record<string, unknown>): string[] {
  const receiverThreadIds = stringArray(item.receiverThreadIds);
  const agentThreadId = str(item.agentThreadId);
  return agentThreadId === undefined
    ? receiverThreadIds
    : [...receiverThreadIds, agentThreadId];
}

function parentToolIdFromParams(
  params: Record<string, unknown>,
  ctx: CodexNormalizationContext,
): string | undefined {
  const threadId = str(params.threadId) ?? str(params.thread_id);
  return threadId === undefined
    ? undefined
    : ctx.subagentToolIdsByThreadId.get(threadId);
}

function withParentToolId<T extends NormalizedEntry>(
  entry: T,
  parentToolId: string | undefined,
): T {
  return parentToolId === undefined ? entry : { ...entry, parentToolId };
}

function addToolResult(
  entry: ToolUseEntry,
  item: Record<string, unknown>,
): ToolUseEntry | undefined {
  const error = item.error;
  const result =
    str(item.result) ??
    str(item.output) ??
    str(item.aggregatedOutput) ??
    str(item.text);
  const errorText = errorTextFromUnknown(error);
  const isError =
    isErrorValue(item.isError) ||
    isErrorValue(error) ||
    isErrorExitCode(item.exitCode);
  const content = result ?? errorText;

  if (entry.name === 'bash') {
    return {
      ...entry,
      result: {
        content: content ?? bashResultContent(entry.result),
        isError,
      },
    };
  }

  if (entry.name === 'read' || entry.name === 'glob' || entry.name === 'grep') {
    if (content === undefined) return undefined;
    return { ...entry, result: content };
  }

  if (entry.name === 'edit') {
    const status = str(item.status);
    if (status === 'completed' || status === 'failed') {
      return { ...entry, result: { changes: [] } };
    }
  }

  if (entry.name === 'web-search' || entry.name === 'web-fetch') {
    if (content === undefined) return undefined;
    return {
      ...entry,
      result: { content },
    };
  }

  if (content === undefined && !isError) return undefined;

  return { ...entry, result: content ?? { isError, error } };
}

function isSpeculativeAgentCommandExecution(
  item: Record<string, unknown>,
): boolean {
  return (
    str(item.type) === 'commandExecution' &&
    str(item.source) === 'agent' &&
    str(item.status) === 'inProgress' &&
    item.processId == null
  );
}

function isUserMessageItem(item: Record<string, unknown>): boolean {
  return str(item.type) === 'userMessage' || str(item.role) === 'user';
}

function isAssistantMessageItem(item: Record<string, unknown>): boolean {
  const type = str(item.type);
  const role = str(item.role);
  return type === 'agentMessage' || role === 'assistant' || role === 'agent';
}

function itemIdFromItem(
  item: Record<string, unknown>,
  params: Record<string, unknown>,
): string | undefined {
  return (
    str(item.id) ??
    str(item.itemId) ??
    str(item.item_id) ??
    str(params.itemId) ??
    str(params.item_id)
  );
}

function textFromItem(item: Record<string, unknown>): string | undefined {
  const direct = str(item.text) ?? str(item.content) ?? str(item.message);
  if (direct !== undefined) return direct;

  const content = item.content;
  if (!Array.isArray(content)) return undefined;

  const parts = content.map(textFromContentPart).filter((part) => part !== '');

  return parts.length === 0 ? undefined : parts.join('');
}

function textFromContentPart(part: unknown): string {
  if (typeof part === 'string') return part;

  const partRecord = record(part);
  if (partRecord === undefined) return '';

  const text = str(partRecord.text);
  if (text !== undefined) return text;

  const imageMarkdown = imageMarkdownFromContentPart(partRecord);
  if (imageMarkdown !== undefined) return `\n\n${imageMarkdown}\n\n`;

  return '';
}

function imageMarkdownFromContentPart(
  part: Record<string, unknown>,
): string | undefined {
  const type = str(part.type);
  const nestedImage = record(part.image_url) ?? record(part.imageUrl);
  const url =
    str(part.url) ??
    str(part.image_url) ??
    str(part.imageUrl) ??
    str(nestedImage?.url);
  const data = str(part.data) ?? str(part.base64);
  const mimeType =
    str(part.mimeType) ?? str(part.mime_type) ?? str(part.media_type);
  const isImagePart =
    type === 'image' ||
    type === 'input_image' ||
    mimeType?.startsWith('image/') === true ||
    url?.startsWith('data:image/') === true;
  if (!isImagePart) return undefined;

  const imageUrl =
    url ?? (data && mimeType ? `data:${mimeType};base64,${data}` : undefined);
  if (imageUrl === undefined) return undefined;

  const filename = (str(part.filename) ?? str(part.name) ?? 'image').replace(
    /[[\]()\\]/g,
    '_',
  );
  return `![${filename}](${imageUrl})`;
}

function dateFromItem(item: Record<string, unknown>): string {
  return (
    str(item.timestamp) ??
    str(item.createdAt) ??
    str(item.created_at) ??
    str(item.time) ??
    new Date().toISOString()
  );
}

function dateFromParams(params: Record<string, unknown>): string | undefined {
  const ms =
    num(params.startedAtMs) ??
    num(params.started_at_ms) ??
    num(params.completedAtMs) ??
    num(params.completed_at_ms);
  return ms === undefined ? undefined : new Date(ms).toISOString();
}

function usageFromUnknown(value: unknown): TokenUsage | undefined {
  const usage = record(value);
  if (usage === undefined) return undefined;

  const inputTokens = num(usage.inputTokens) ?? num(usage.input_tokens);
  const outputTokens = num(usage.outputTokens) ?? num(usage.output_tokens);
  if (inputTokens === undefined || outputTokens === undefined) return undefined;

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens: num(usage.cacheReadTokens) ?? num(usage.cache_read_tokens),
    cacheCreationTokens:
      num(usage.cacheCreationTokens) ?? num(usage.cache_creation_tokens),
  };
}

function modelFromParams(params: Record<string, unknown>): string | undefined {
  const model =
    str(params.model) ?? str(params.modelId) ?? str(params.model_id);
  if (model !== undefined) return model;

  const nestedModel = record(params.model);
  return str(nestedModel?.id) ?? str(nestedModel?.modelId);
}

function filesFromFileChangeItem(item: Record<string, unknown>): Array<{
  filePath: string;
  type: 'add' | 'update' | 'delete';
  patch?: string;
}> {
  const changes = item.changes;
  if (!Array.isArray(changes)) return [];

  return changes.flatMap((change) => {
    const changeRecord = record(change);
    if (changeRecord === undefined) return [];

    const filePath = str(changeRecord.path) ?? str(changeRecord.filePath);
    if (filePath === undefined) return [];

    const kind = record(changeRecord.kind);
    const type = fileChangeType(str(kind?.type) ?? str(changeRecord.type));
    const patch = str(changeRecord.diff) ?? str(changeRecord.patch);

    return [
      {
        filePath,
        type,
        ...(patch === undefined ? {} : { patch }),
      },
    ];
  });
}

function singleReadPathFromCommandActions(
  item: Record<string, unknown>,
): string | undefined {
  const commandActions = item.commandActions;
  if (!Array.isArray(commandActions)) return undefined;
  if (commandActions.length !== 1) return undefined;

  const actionRecord = record(commandActions[0]);
  if (actionRecord === undefined || str(actionRecord.type) !== 'read') {
    return undefined;
  }

  return (
    str(actionRecord.path) ??
    str(actionRecord.filePath) ??
    str(actionRecord.name)
  );
}

function filesFromCommandActions(item: Record<string, unknown>): Array<{
  filePath: string;
  type: 'add' | 'update' | 'delete';
  patch?: string;
}> {
  const commandActions = item.commandActions;
  if (!Array.isArray(commandActions)) return [];

  return commandActions.flatMap((action) => {
    const actionRecord = record(action);
    if (actionRecord === undefined) return [];

    const actionType = str(actionRecord.type);
    if (!isFileWriteAction(actionType)) return [];

    const filePath =
      str(actionRecord.path) ??
      str(actionRecord.filePath) ??
      str(actionRecord.name);
    if (filePath === undefined) return [];

    const kind = record(actionRecord.kind);
    const type = fileChangeType(str(kind?.type) ?? actionType);
    const patch = str(actionRecord.diff) ?? str(actionRecord.patch);

    return [
      {
        filePath,
        type,
        ...(patch === undefined ? {} : { patch }),
      },
    ];
  });
}

function isFileWriteAction(value: string | undefined): boolean {
  return (
    value === 'edit' ||
    value === 'write' ||
    value === 'create' ||
    value === 'delete' ||
    value === 'applyPatch' ||
    value === 'apply_patch'
  );
}

function fileChangeType(
  value: string | undefined,
): 'add' | 'update' | 'delete' {
  if (value === 'add' || value === 'create') return 'add';
  if (value === 'delete' || value === 'remove') return 'delete';
  return 'update';
}

function reasoningTextFromItem(
  item: Record<string, unknown>,
): string | undefined {
  const direct = str(item.text) ?? str(item.content) ?? str(item.summary);
  if (direct !== undefined && direct.trim() !== '') return direct;

  const content = textFromArray(item.content);
  if (content !== undefined) return content;

  return textFromArray(item.summary);
}

function textFromArray(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const parts = value
    .map((part) => {
      if (typeof part === 'string') return part;
      const partRecord = record(part);
      return partRecord === undefined
        ? undefined
        : (str(partRecord.text) ?? str(partRecord.summary));
    })
    .filter((part): part is string => part !== undefined && part !== '');

  return parts.length === 0 ? undefined : parts.join('');
}

function firstLine(value: string): string {
  return value.split(/\r?\n/, 1)[0]?.trim() ?? '';
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function bashResultContent(result: unknown): string {
  const resultRecord = record(result);
  if (resultRecord === undefined)
    return typeof result === 'string' ? result : '';

  const content = str(resultRecord.content);
  return content ?? '';
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  const text = str(value);
  return text === undefined || text.trim() === '' ? undefined : text;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function isErrorValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.trim() !== '';
  return typeof value === 'object' && value !== null;
}

function isErrorExitCode(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value !== 0;
}

function errorTextFromUnknown(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value;

  const errorRecord = record(value);
  if (errorRecord === undefined) return undefined;

  return str(errorRecord.message) ?? str(errorRecord.error);
}
