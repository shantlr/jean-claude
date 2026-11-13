import type {
  AssistantMessage as OcAssistantMessage,
  Event as OcEvent,
  Message as OcMessage,
  Part as OcPart,
} from '@opencode-ai/sdk/v2';

import type { AgentMessage } from '@shared/agent-types';
import { CURRENT_NORMALIZATION_VERSION } from '@shared/normalized-message-v2';
import type { NormalizedEntry } from '@shared/normalized-message-v2';

import {
  type CopilotNormalizationContext,
  normalizeCopilotEventV2,
} from '../../services/agent-backends/copilot/normalize-copilot-message-v2';
import {
  createCodexNormalizationContext,
  normalizeCodexNotification,
} from '../../services/agent-backends/codex/normalize-codex-message-v2';
import {
  type NormalizationContext,
  normalizeClaudeMessageV2,
} from '../../services/agent-backends/claude/normalize-claude-message-v2';
import {
  normalizeOpenCodeV2,
  type OpenCodeNormalizationContext,
  type OpenCodeRawInput,
} from '../../services/agent-backends/opencode/normalize-opencode-message-v2';

import {
  db,
} from '../index';
import {
  decodeRawMessageData,
} from './raw-message-data';
import {
  replayOpenCodeContextUpdate,
} from '../../services/agent-backends/opencode/opencode-context-replay';

export function formatNormalizedDataForRawId(
  rows: string[] | undefined,
): string | null {
  if (!rows || rows.length === 0) return null;
  if (rows.length === 1) return rows[0];
  return JSON.stringify(rows.map((row) => JSON.parse(row)));
}

async function hydrateCommandOutput(entries: NormalizedEntry[]): Promise<NormalizedEntry[]> {
  const ids = entries
    .filter((entry) => entry.type === 'tool-use' && entry.name === 'bash')
    .map((entry) => entry.id);
  if (ids.length === 0) return entries;

  const chunksById = new Map<string, string[]>();
  for (let start = 0; start < ids.length; start += 500) {
    const rows = await db
      .selectFrom('agent_command_output_chunks')
      .select(['entryId', 'content'])
      .where('entryId', 'in', ids.slice(start, start + 500))
      .orderBy('entryId')
      .orderBy('sequence')
      .execute();
    for (const row of rows) {
      const chunks = chunksById.get(row.entryId) ?? [];
      chunks.push(row.content);
      chunksById.set(row.entryId, chunks);
    }
  }

  return entries.map((entry) => {
    if (entry.type !== 'tool-use' || entry.name !== 'bash') return entry;
    const chunks = chunksById.get(entry.id);
    if (!chunks) return entry;
    const result = entry.result as { content?: string; isError?: boolean } | undefined;
    return {
      ...entry,
      result: { ...result, content: chunks.join('') },
    };
  });
}

export const AgentMessageRepository = {
  /**
   * Find all normalized entries for a task.
   * Each row is one entry — no deduplication needed.
   */
  findByTaskId: async (taskId: string): Promise<NormalizedEntry[]> => {
    const rows = await db
      .selectFrom('agent_messages')
      .select(['agent_messages.data'])
      .where('agent_messages.taskId', '=', taskId)
      .orderBy('agent_messages.messageIndex', 'asc')
      .execute();

    const entries = rows
      .filter((row) => row.data)
      .map((row) => JSON.parse(row.data) as NormalizedEntry);
    return hydrateCommandOutput(entries);
  },

  /**
   * Find normalized entries for a step, oldest first, and report whether the
   * limit clipped anything.
   *
   * `limit` keeps the newest N entries (still returned in ascending order).
   * Entry payloads average ~6 KB and a long step can hold thousands, so any
   * caller that only needs the tail should pass one rather than pulling the
   * whole conversation across IPC.
   *
   * `truncated` is derived from the raw row count, not the returned entries:
   * rows with empty `data` are dropped afterwards, so an entry count below the
   * limit does not mean nothing was clipped.
   *
   * Caveat for callers: clipping drops the *oldest* entries, which can leave a
   * `tool-result` whose originating `tool-use` is gone. Only pass a limit where
   * that is acceptable, or where the limit is a ceiling that should never be
   * reached in practice.
   */
  findByStepIdWithTruncation: async (
    stepId: string,
    { limit }: { limit?: number } = {},
  ): Promise<{ entries: NormalizedEntry[]; truncated: boolean }> => {
    // `limit: 0` would silently return nothing; treat any non-positive limit as
    // "unlimited" rather than as a request for an empty conversation.
    const bounded = limit !== undefined && limit > 0 ? limit : undefined;

    const rows = await db
      .selectFrom('agent_messages')
      .select(['agent_messages.data'])
      .where('agent_messages.stepId', '=', stepId)
      // Descending when bounded so the LIMIT keeps the newest entries; the
      // result is reversed below to restore chronological order. Index keys
      // carry the rowid as an implicit tiebreak, so reversing a DESC scan is
      // an exact inverse of the ASC scan even when messageIndex ties.
      .orderBy(
        'agent_messages.messageIndex',
        bounded === undefined ? 'asc' : 'desc',
      )
      .$if(bounded !== undefined, (qb) => qb.limit(bounded as number))
      .execute();

    const ordered = bounded === undefined ? rows : rows.reverse();

    return {
      entries: await hydrateCommandOutput(
        ordered
          .filter((row) => row.data)
          .map((row) => JSON.parse(row.data) as NormalizedEntry),
      ),
      truncated: bounded !== undefined && rows.length === bounded,
    };
  },

  /**
   * Find all normalized entries for a step, oldest first.
   * Each row is one entry — no deduplication needed.
   */
  findByStepId: async (stepId: string): Promise<NormalizedEntry[]> => {
    const { entries } =
      await AgentMessageRepository.findByStepIdWithTruncation(stepId);
    return entries;
  },

  findLatestResultByStepId: async (stepId: string): Promise<string | null> => {
    const row = await db
      .selectFrom('agent_messages')
      .select(['agent_messages.data'])
      .where('agent_messages.stepId', '=', stepId)
      .where('agent_messages.type', '=', 'result')
      .orderBy('agent_messages.messageIndex', 'desc')
      // executeTakeFirst does not add a LIMIT, so without this every result row
      // for the step is loaded just to read the newest one.
      .limit(1)
      .executeTakeFirst();
    if (!row?.data) return null;

    try {
      const entry = JSON.parse(row.data) as NormalizedEntry;
      return entry.type === 'result' && typeof entry.value === 'string'
        ? entry.value
        : null;
    } catch {
      return null;
    }
  },

  /**
   * Get the count of normalized entries for a step.
   */
  getMessageCountByStepId: async (stepId: string): Promise<number> => {
    const result = await db
      .selectFrom('agent_messages')
      .select((eb) => eb.fn.count<number>('id').as('count'))
      .where('stepId', '=', stepId)
      .executeTakeFirst();
    return result?.count ?? 0;
  },

  /**
   * Create a normalized entry row, optionally linked to a raw message.
   */
  create: async ({
    taskId,
    stepId,
    messageIndex,
    entry,
    rawMessageId,
  }: {
    taskId: string;
    stepId?: string | null;
    messageIndex: number;
    entry: NormalizedEntry;
    rawMessageId?: string | null;
  }) => {
    return db
      .insertInto('agent_messages')
      .values({
        id: entry.id,
        taskId,
        stepId: stepId ?? null,
        messageIndex,
        type: entry.type,
        toolId: entry.type === 'tool-use' ? entry.toolId : null,
        parentToolId: entry.parentToolId ?? null,
        data: JSON.stringify(entry),
        model: entry.model ?? null,
        isSynthetic: entry.isSynthetic ? 1 : null,
        date: entry.date,
        normalizedVersion: CURRENT_NORMALIZATION_VERSION,
        rawMessageId: rawMessageId ?? null,
      })
      .onConflict((oc) =>
        oc.column('id').doUpdateSet({
          data: JSON.stringify(entry),
          type: entry.type,
          toolId: entry.type === 'tool-use' ? entry.toolId : null,
          messageIndex,
          rawMessageId: rawMessageId ?? null,
        }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
  },

  /**
   * Update an existing entry by its id (row PK = entry id).
   * Used for streaming updates where the same logical entry is emitted multiple
   * times with progressively more content.
   *
   * Returns the number of rows updated (0 or 1).
   */
  updateEntry: async ({
    taskId,
    entry,
  }: {
    taskId: string;
    entry: NormalizedEntry;
  }): Promise<number> => {
    const result = await db
      .updateTable('agent_messages')
      .set({
        data: JSON.stringify(entry),
        type: entry.type,
        toolId: entry.type === 'tool-use' ? entry.toolId : null,
      })
      .where('id', '=', entry.id)
      .where('taskId', '=', taskId)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  },

  /** Append one buffered output batch without rewriting the growing message. */
  appendCommandOutput: async ({
    entryId,
    content,
  }: {
    entryId: string;
    content: string;
  }): Promise<void> => {
    if (content.length === 0) return;
    await db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('agent_command_output_chunks')
        .select((eb) => eb.fn.max<number>('sequence').as('latest'))
        .where('entryId', '=', entryId)
        .executeTakeFirst();
      await trx
        .insertInto('agent_command_output_chunks')
        .values({
          entryId,
          sequence: Number(row?.latest ?? -1) + 1,
          content,
        })
        .execute();
    });
  },

  /** Reconcile Codex's final result, then keep the message row small. */
  finalizeCommandOutput: async ({
    taskId,
    entry,
  }: {
    taskId: string;
    entry: NormalizedEntry;
  }): Promise<NormalizedEntry> => {
    if (entry.type !== 'tool-use' || entry.name !== 'bash') {
      throw new Error('Expected a bash entry');
    }
    const result = entry.result as { content?: string; isError?: boolean } | undefined;
    return db.transaction().execute(async (trx) => {
      const rows = await trx
        .selectFrom('agent_command_output_chunks')
        .select(['content'])
        .where('entryId', '=', entry.id)
        .orderBy('sequence')
        .execute();
      let saved = rows.map((row) => row.content).join('');
      const finalContent = result?.content ?? '';
      if (finalContent.length > saved.length && finalContent.startsWith(saved)) {
        const suffix = finalContent.slice(saved.length);
        await trx
          .insertInto('agent_command_output_chunks')
          .values({ entryId: entry.id, sequence: rows.length, content: suffix })
          .execute();
        saved = finalContent;
      } else if (finalContent.length > 0 && finalContent !== saved) {
        await trx
          .deleteFrom('agent_command_output_chunks')
          .where('entryId', '=', entry.id)
          .execute();
        await trx
          .insertInto('agent_command_output_chunks')
          .values({ entryId: entry.id, sequence: 0, content: finalContent })
          .execute();
        saved = finalContent;
      }

      const compact = {
        ...entry,
        result: { ...result, content: '' },
      };
      await trx
        .updateTable('agent_messages')
        .set({ data: JSON.stringify(compact), type: entry.type, toolId: entry.toolId })
        .where('id', '=', entry.id)
        .where('taskId', '=', taskId)
        .executeTakeFirst();
      return { ...entry, result: { ...result, content: saved } };
    });
  },

  /**
   * Patch a tool-use entry's result by matching its toolId column.
   * Used when the tool result arrives as a separate event.
   *
   * Returns the number of rows updated (0 or 1).
   */
  updateToolResult: async ({
    taskId,
    toolId,
    result,
    isError: _isError,
    durationMs: _durationMs,
  }: {
    taskId: string;
    toolId: string;
    result?: string;
    isError: boolean;
    durationMs?: number;
  }): Promise<number> => {
    // Read current row, patch it, write back
    const row = await db
      .selectFrom('agent_messages')
      .select(['data'])
      .where('taskId', '=', taskId)
      .where('toolId', '=', toolId)
      .executeTakeFirst();

    if (!row?.data) return 0;

    const entry = JSON.parse(row.data) as NormalizedEntry;
    if (entry.type !== 'tool-use') return 0;

    // Patch the result onto the tool-use entry.
    // MCP results should be objects — wrap plain text in { content } to stay
    // consistent with the primary entry-update path in the normalizer.
    const patchedResult =
      entry.name === 'mcp' && typeof result === 'string'
        ? ((tryParseJson(result) as Record<string, unknown> | null) ?? {
            content: result,
          })
        : result;
    const patched = { ...entry, result: patchedResult } as NormalizedEntry;

    const updateResult = await db
      .updateTable('agent_messages')
      .set({ data: JSON.stringify(patched) })
      .where('taskId', '=', taskId)
      .where('toolId', '=', toolId)
      .executeTakeFirst();

    return Number(updateResult.numUpdatedRows);
  },

  deleteByTaskId: async (taskId: string) => {
    return db
      .deleteFrom('agent_messages')
      .where('taskId', '=', taskId)
      .execute();
  },

  /**
   * Find all messages with raw data for a task (optionally scoped to a step),
   * joining agent_messages with raw_messages.
   * Returns every raw message (even those with no normalized counterpart) alongside
   * any normalized message linked via rawMessageId, plus synthetic normalized messages
   * that have no raw counterpart. Used by the debug comparison view.
   */
  findWithRawDataByTaskId: async ({
    taskId,
    stepId,
  }: {
    taskId: string;
    stepId?: string;
  }): Promise<
    {
      messageIndex: number;
      rawData: string | null;
      rawFormat: string | null;
      backendSessionId: string | null;
      normalizedData: string | null;
      createdAt: string;
    }[]
  > => {
    // Fetch all raw messages for the task
    const rawQuery = db
      .selectFrom('raw_messages')
      .select([
        'raw_messages.id as rawId',
        'raw_messages.messageIndex',
        'raw_messages.rawData',
        'raw_messages.rawDataBlob',
        'raw_messages.rawDataEncoding',
        'raw_messages.rawFormat',
        'raw_messages.backendSessionId',
        'raw_messages.createdAt',
      ])
      .where('raw_messages.taskId', '=', taskId)
      .orderBy('raw_messages.messageIndex', 'asc');
    const rawRows = await (
      stepId ? rawQuery.where('raw_messages.stepId', '=', stepId) : rawQuery
    ).execute();

    // Fetch all agent_messages (normalized) that link to raw messages
    const normalizedQuery = db
      .selectFrom('agent_messages')
      .select([
        'agent_messages.messageIndex',
        'agent_messages.data',
        'agent_messages.rawMessageId',
      ])
      .where('agent_messages.taskId', '=', taskId)
      .orderBy('agent_messages.messageIndex', 'asc');
    const normalizedRows = await (
      stepId
        ? normalizedQuery.where('agent_messages.stepId', '=', stepId)
        : normalizedQuery
    ).execute();
    const hydrated = await hydrateCommandOutput(
      normalizedRows
        .filter((row) => row.data)
        .map((row) => JSON.parse(row.data) as NormalizedEntry),
    );
    const hydratedDataById = new Map(
      hydrated.map((entry) => [entry.id, JSON.stringify(entry)]),
    );

    // Index normalized messages by rawMessageId for O(1) lookups. One raw SDK
    // event can normalize into multiple timeline entries.
    const normalizedByRawId = new Map<string, string[]>();
    const syntheticNormalized: {
      messageIndex: number;
      normalizedData: string | null;
    }[] = [];

    for (const row of normalizedRows) {
      const normalizedData = row.data
        ? (hydratedDataById.get((JSON.parse(row.data) as NormalizedEntry).id) ?? row.data)
        : null;
      if (row.rawMessageId) {
        if (normalizedData) {
          const entries = normalizedByRawId.get(row.rawMessageId) ?? [];
          entries.push(normalizedData);
          normalizedByRawId.set(row.rawMessageId, entries);
        }
      } else if (normalizedData) {
        // Synthetic message (no raw counterpart)
        syntheticNormalized.push({
          messageIndex: row.messageIndex,
          normalizedData,
        });
      }
    }

    // Build pairs: raw messages with their corresponding normalized data
    const pairs: {
      messageIndex: number;
      rawData: string | null;
      rawFormat: string | null;
      backendSessionId: string | null;
      normalizedData: string | null;
      createdAt: string;
    }[] = [];

    for (const raw of rawRows) {
      pairs.push({
        messageIndex: raw.messageIndex,
        rawData: await decodeRawMessageData(raw),
        rawFormat: raw.rawFormat,
        backendSessionId: raw.backendSessionId,
        normalizedData: formatNormalizedDataForRawId(
          normalizedByRawId.get(raw.rawId),
        ),
        createdAt: raw.createdAt,
      });
    }

    // Add synthetic normalized messages that have no raw counterpart
    for (const syn of syntheticNormalized) {
      pairs.push({
        messageIndex: syn.messageIndex,
        rawData: null,
        rawFormat: null,
        backendSessionId: null,
        normalizedData: syn.normalizedData,
        createdAt: '', // No raw timestamp for synthetic messages
      });
    }

    // Sort by messageIndex
    pairs.sort((a, b) => a.messageIndex - b.messageIndex);

    return pairs;
  },

  getMessageCount: async (taskId: string): Promise<number> => {
    const result = await db
      .selectFrom('agent_messages')
      .select((eb) => eb.fn.count<number>('id').as('count'))
      .where('taskId', '=', taskId)
      .executeTakeFirst();

    return result?.count ?? 0;
  },

  /**
   * Re-normalize all messages for a task from raw data.
   *
   * Reads all raw_messages, runs each through the normalizer to produce
   * flat entries, patches tool-result events onto matching tool-use entries,
   * preserves synthetic entries (rawMessageId = null), then deletes all
   * existing agent_messages and re-inserts the rebuilt set.
   */
  reprocessNormalization: async (taskId: string): Promise<number> => {
    const rawRows = await db
      .selectFrom('raw_messages')
      .select([
        'id',
        'messageIndex',
        'rawData',
        'rawDataBlob',
        'rawDataEncoding',
        'rawFormat',
        'stepId',
      ])
      .where('taskId', '=', taskId)
      .orderBy('messageIndex', 'asc')
      .execute();

    // Preserve synthetic entries (no rawMessageId)
    const syntheticRows = await db
      .selectFrom('agent_messages')
      .selectAll()
      .where('taskId', '=', taskId)
      .where('rawMessageId', 'is', null)
      .orderBy('messageIndex', 'asc')
      .execute();

    const entries: Array<{
      originalIndex: number;
      rawMessageId: string | null;
      stepId: string | null;
      entry: NormalizedEntry;
    }> = [];

    // Map toolId -> entry index for tool-result patching
    const toolIdToEntryIndex = new Map<string, number>();
    const codexCommandDeltas = new Map<string, string[]>();

    // Determine which format(s) are present
    const formats = new Set(rawRows.map((r) => r.rawFormat));

    if (formats.has('claude-code')) {
      // NOTE: no `permissionRules` here (same for the vibe branch below) — the
      // repository layer has no project/worktree context to resolve them from,
      // so reprocessed tool uses fall back to "allowed by agent" attribution.
      const claudeCtx: NormalizationContext = {
        sessionIdEmitted: false,
        pendingToolUses: new Map(),
      };

      for (const raw of rawRows) {
        const rawData = await decodeRawMessageData(raw);
        if (!rawData || raw.rawFormat !== 'claude-code') continue;
        const rawMsg = JSON.parse(rawData) as AgentMessage;
        const events = normalizeClaudeMessageV2(rawMsg, claudeCtx);

        for (const event of events) {
          if (event.type === 'session-id') {
            claudeCtx.sessionIdEmitted = true;
          }
          if (event.type === 'entry') {
            const idx = entries.length;
            entries.push({
              originalIndex: raw.messageIndex,
              rawMessageId: raw.id,
              stepId: raw.stepId,
              entry: event.entry,
            });
            if (event.entry.type === 'tool-use') {
              toolIdToEntryIndex.set(event.entry.toolId, idx);
            }
          }
          // entry-update: normalizer matched a tool result to its pending
          // tool-use and produced a properly typed result via addResultToToolUse
          if (event.type === 'entry-update') {
            const idx = entries.findIndex((e) => e.entry.id === event.entry.id);
            if (idx !== -1) {
              entries[idx].entry = event.entry;
            }
          }
          // Fallback: tool-result with string content (resumed sessions where
          // the pending tool-use wasn't tracked in ctx)
          if (event.type === 'tool-result') {
            const idx = toolIdToEntryIndex.get(event.toolId);
            if (idx !== undefined) {
              const existing = entries[idx].entry;
              if (existing.type === 'tool-use') {
                entries[idx].entry = {
                  ...existing,
                  result: event.result,
                } as NormalizedEntry;
              }
            }
          }
        }
      }
    }

    if (formats.has('opencode')) {
      const ocCtx: OpenCodeNormalizationContext = {
        emittedEntryIds: new Set(),
        rawMessages: new Map(),
        rawParts: new Map(),
        sessionStartTime: 0,
        totalCost: 0,
      };

      for (const raw of rawRows) {
        const rawData = await decodeRawMessageData(raw);
        if (!rawData || raw.rawFormat !== 'opencode') continue;
        const parsed = JSON.parse(rawData);

        // Determine if this is an SSE event, child-session history row, or a prompt-result.
        let input: OpenCodeRawInput;
        if (parsed.type === 'child-session.message' && parsed.message) {
          const message = parsed.message as {
            info: OcMessage;
            parts: OcPart[];
          };
          ocCtx.rawMessages.set(message.info.id, message.info);
          ocCtx.rawParts.set(message.info.id, message.parts);
          if (message.info.role === 'assistant') {
            ocCtx.totalCost += (message.info as OcAssistantMessage).cost ?? 0;
          }
          input = {
            kind: 'event',
            event: {
              type: 'message.updated',
              properties: { info: message.info },
            } as OcEvent,
          };
        } else if (parsed.type && typeof parsed.type === 'string') {
          // SSE event — replay context updates before normalizing
          const event = parsed as OcEvent;
          replayOpenCodeContextUpdate(event, ocCtx);
          input = { kind: 'event', event };
        } else if (parsed.info && parsed.parts) {
          // Prompt result — update context then normalize
          const info = parsed.info as OcMessage;
          const parts = parsed.parts as OcPart[];
          ocCtx.rawMessages.set(info.id, info);
          ocCtx.rawParts.set(info.id, parts);
          if (info.role === 'assistant') {
            ocCtx.totalCost += (info as OcAssistantMessage).cost ?? 0;
          }
          input = {
            kind: 'prompt-result',
            info: info as OcAssistantMessage,
            parts,
          };
        } else {
          continue;
        }

        const events = normalizeOpenCodeV2(input, ocCtx);

        for (const event of events) {
          if (event.type === 'entry') {
            ocCtx.emittedEntryIds.add(event.entry.id);
            const idx = entries.length;
            entries.push({
              originalIndex: raw.messageIndex,
              rawMessageId: raw.id,
              stepId: raw.stepId,
              entry: event.entry,
            });
            if (event.entry.type === 'tool-use') {
              toolIdToEntryIndex.set(event.entry.toolId, idx);
            }
          }
          if (event.type === 'entry-update') {
            const idx = entries.findIndex((e) => e.entry.id === event.entry.id);
            if (idx !== -1) {
              entries[idx].entry = event.entry;
            }
          }
          if (event.type === 'tool-result') {
            const idx = toolIdToEntryIndex.get(event.toolId);
            if (idx !== undefined) {
              const existing = entries[idx].entry;
              if (existing.type === 'tool-use') {
                entries[idx].entry = {
                  ...existing,
                  result: event.result,
                } as NormalizedEntry;
              }
            }
          }
        }
      }
    }

    if (formats.has('codex')) {
      const codexCtx = createCodexNormalizationContext();

      for (const raw of rawRows) {
        const rawData = await decodeRawMessageData(raw);
        if (!rawData || raw.rawFormat !== 'codex') continue;
        const parsed = JSON.parse(rawData) as {
          method?: unknown;
          params?: unknown;
        };
        if (typeof parsed.method !== 'string') continue;

        const events = normalizeCodexNotification(
          {
            method: parsed.method,
            params: record(parsed.params),
          },
          codexCtx,
        );

        for (const event of events) {
          if (event.type === 'command-output-delta') {
            const chunks = codexCommandDeltas.get(event.entryId) ?? [];
            chunks.push(event.delta);
            codexCommandDeltas.set(event.entryId, chunks);
          }
          if (event.type === 'entry') {
            const idx = entries.length;
            entries.push({
              originalIndex: raw.messageIndex,
              rawMessageId: raw.id,
              stepId: raw.stepId,
              entry: event.entry,
            });
            if (event.entry.type === 'tool-use') {
              toolIdToEntryIndex.set(event.entry.toolId, idx);
            }
          }
          if (event.type === 'entry-update') {
            const idx = entries.findIndex((e) => e.entry.id === event.entry.id);
            if (idx !== -1) {
              entries[idx].entry = event.entry;
            }
          }
          if (event.type === 'tool-result') {
            const idx = toolIdToEntryIndex.get(event.toolId);
            if (idx !== undefined) {
              const existing = entries[idx].entry;
              if (existing.type === 'tool-use') {
                entries[idx].entry = {
                  ...existing,
                  result: event.result,
                } as NormalizedEntry;
              }
            }
          }
        }
      }
    }

    if (formats.has('copilot')) {
      const copilotCtx: CopilotNormalizationContext = {};

      for (const raw of rawRows) {
        const rawData = await decodeRawMessageData(raw);
        if (!rawData || raw.rawFormat !== 'copilot') continue;
        const events = normalizeCopilotEventV2(JSON.parse(rawData), copilotCtx);

        for (const event of events) {
          if (event.type === 'entry') {
            const idx = entries.length;
            entries.push({
              originalIndex: raw.messageIndex,
              rawMessageId: raw.id,
              stepId: raw.stepId,
              entry: event.entry,
            });
            if (event.entry.type === 'tool-use') {
              toolIdToEntryIndex.set(event.entry.toolId, idx);
            }
          }
          if (event.type === 'entry-update') {
            const idx = entries.findIndex((e) => e.entry.id === event.entry.id);
            if (idx !== -1) {
              entries[idx].entry = event.entry;
            }
          }
          if (event.type === 'tool-result') {
            const idx = toolIdToEntryIndex.get(event.toolId);
            if (idx !== undefined) {
              const existing = entries[idx].entry;
              if (existing.type === 'tool-use') {
                entries[idx].entry = {
                  ...existing,
                  result: event.result,
                } as NormalizedEntry;
              }
            }
          }
        }
      }
    }

    // Add synthetic entries back (preserve stepId from original rows)
    for (const syn of syntheticRows) {
      if (!syn.data) continue;
      entries.push({
        originalIndex: syn.messageIndex,
        rawMessageId: null,
        stepId: syn.stepId,
        entry: JSON.parse(syn.data) as NormalizedEntry,
      });
    }

    entries.sort((a, b) => a.originalIndex - b.originalIndex);

    // Rebuild atomically so a failed replay cannot erase saved history.
    await db.transaction().execute(async (trx) => {
      await trx.deleteFrom('agent_messages').where('taskId', '=', taskId).execute();

      for (let i = 0; i < entries.length; i++) {
        const { entry, rawMessageId, stepId } = entries[i];
        const deltas = codexCommandDeltas.get(entry.id);
        const isStreamedBash = entry.type === 'tool-use' && entry.name === 'bash' && deltas;
        const result = isStreamedBash
          ? entry.result as { content?: string; isError?: boolean } | undefined
          : undefined;
        const output = isStreamedBash
          ? result?.content || deltas.join('')
          : '';
        const savedEntry: NormalizedEntry = isStreamedBash
          ? { ...entry, result: { ...result, content: '' } }
          : entry;
        await trx
          .insertInto('agent_messages')
          .values({
            id: entry.id,
            taskId,
            stepId: stepId ?? null,
            messageIndex: i,
            type: entry.type,
            toolId: entry.type === 'tool-use' ? entry.toolId : null,
            parentToolId: entry.parentToolId ?? null,
            data: JSON.stringify(savedEntry),
            model: entry.model ?? null,
            isSynthetic: entry.isSynthetic ? 1 : null,
            date: entry.date,
            normalizedVersion: CURRENT_NORMALIZATION_VERSION,
            rawMessageId,
          })
          .execute();
        if (output) {
          await trx.insertInto('agent_command_output_chunks').values({
            entryId: entry.id,
            sequence: 0,
            content: output,
          }).execute();
        }
      }
    });

    return entries.length;
  },
};

function tryParseJson(content: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    // not JSON
  }
  return null;
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}
