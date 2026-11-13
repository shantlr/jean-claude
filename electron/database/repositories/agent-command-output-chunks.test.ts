import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Kysely, SqliteDialect } from 'kysely';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { up } from '../migrations/098_command_output_chunks';
import type { Database } from '../schema';

const dbState = vi.hoisted(() => ({ db: null as Kysely<Database> | null }));
vi.mock('../index', () => ({ get db() { return dbState.db; } }));

import { AgentMessageRepository } from './agent-messages';

let client: DatabaseSync;
let db: Kysely<Database>;

beforeEach(async () => {
  client = new DatabaseSync(':memory:');
  client.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE agent_messages (
      id TEXT PRIMARY KEY, taskId TEXT NOT NULL, stepId TEXT,
      messageIndex INTEGER NOT NULL, type TEXT NOT NULL, toolId TEXT,
      data TEXT NOT NULL
    );
  `);
  const database = {
    prepare(statement: string) {
      const prepared = client.prepare(statement);
      return {
        reader: prepared.columns().length > 0,
        all: (parameters: readonly unknown[]) =>
          prepared.all(...(parameters as SQLInputValue[])),
        run: (parameters: readonly unknown[]) =>
          prepared.run(...(parameters as SQLInputValue[])),
        iterate: (parameters: readonly unknown[]) =>
          prepared.iterate(...(parameters as SQLInputValue[])),
      };
    },
    close: () => client.close(),
  };
  db = new Kysely<Database>({ dialect: new SqliteDialect({ database: database as never }) });
  dbState.db = db;
  await up(db as unknown as Kysely<unknown>);
});

afterEach(async () => {
  await db.destroy();
  dbState.db = null;
});

describe('Codex command output chunks', () => {
  it('appends chunks, reconciles the final result, and hydrates history', async () => {
    const base = {
      id: 'command-1', date: '2026-11-13T00:00:00.000Z',
      type: 'tool-use' as const, name: 'bash' as const,
      toolId: 'command-1', input: { command: 'test' },
    };
    client.prepare('INSERT INTO agent_messages VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(base.id, 'task-1', 'step-1', 0, base.type, base.toolId, JSON.stringify(base));

    await AgentMessageRepository.appendCommandOutput({ entryId: base.id, content: 'one' });
    await AgentMessageRepository.appendCommandOutput({ entryId: base.id, content: ' two' });
    expect(await AgentMessageRepository.findByStepId('step-1')).toEqual([
      { ...base, result: { content: 'one two' } },
    ]);

    const finalized = await AgentMessageRepository.finalizeCommandOutput({
      taskId: 'task-1', entry: { ...base, result: { content: 'one two final', isError: false } },
    });
    expect(finalized).toMatchObject({ result: { content: 'one two final' } });
    expect(await AgentMessageRepository.findByStepId('step-1')).toEqual([finalized]);
    const stored = client.prepare('SELECT data FROM agent_messages WHERE id = ?').get(base.id) as { data: string };
    expect(JSON.parse(stored.data).result.content).toBe('');

    client.prepare('DELETE FROM agent_messages WHERE id = ?').run(base.id);
    const chunks = client.prepare('SELECT count(*) AS count FROM agent_command_output_chunks').get() as { count: number };
    expect(chunks.count).toBe(0);
  });

  it('keeps legacy inline command results readable', async () => {
    const entry = {
      id: 'legacy', date: '2026-11-12T00:00:00.000Z', type: 'tool-use',
      name: 'bash', toolId: 'legacy', input: { command: 'echo hi' },
      result: { content: 'hi', isError: false },
    };
    client.prepare('INSERT INTO agent_messages VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(entry.id, 'task-1', 'step-1', 0, entry.type, entry.toolId, JSON.stringify(entry));
    expect(await AgentMessageRepository.findByStepId('step-1')).toEqual([entry]);
  });

  it('keeps interrupted output when raw Codex messages are reprocessed', async () => {
    client.exec(`
      ALTER TABLE agent_messages ADD COLUMN parentToolId TEXT;
      ALTER TABLE agent_messages ADD COLUMN model TEXT;
      ALTER TABLE agent_messages ADD COLUMN isSynthetic INTEGER;
      ALTER TABLE agent_messages ADD COLUMN date TEXT;
      ALTER TABLE agent_messages ADD COLUMN normalizedVersion INTEGER;
      ALTER TABLE agent_messages ADD COLUMN rawMessageId TEXT;
      CREATE TABLE raw_messages (
        id TEXT PRIMARY KEY, taskId TEXT NOT NULL, stepId TEXT,
        messageIndex INTEGER NOT NULL, rawData TEXT, rawDataBlob BLOB,
        rawDataEncoding TEXT, rawFormat TEXT NOT NULL
      );
    `);
    const started = JSON.stringify({
      method: 'item/started',
      params: { item: { id: 'command-1', type: 'commandExecution', command: 'test' } },
    });
    const delta = JSON.stringify({
      method: 'item/commandExecution/outputDelta',
      params: { itemId: 'command-1', delta: 'partial output' },
    });
    const insertRaw = client.prepare(`
      INSERT INTO raw_messages (id, taskId, stepId, messageIndex, rawData, rawFormat)
      VALUES (?, 'task-1', 'step-1', ?, ?, 'codex')
    `);
    insertRaw.run('raw-1', 0, started);
    insertRaw.run('raw-2', 1, delta);
    const initial = {
      id: 'command-1', date: '2026-11-13T00:00:00.000Z',
      type: 'tool-use', name: 'bash', toolId: 'command-1',
      input: { command: 'test' },
    };
    client.prepare(`
      INSERT INTO agent_messages
        (id, taskId, stepId, messageIndex, type, toolId, data, rawMessageId)
      VALUES (?, 'task-1', 'step-1', 0, 'tool-use', ?, ?, 'raw-1')
    `).run(initial.id, initial.toolId, JSON.stringify(initial));
    await AgentMessageRepository.appendCommandOutput({
      entryId: initial.id, content: 'partial output',
    });

    await AgentMessageRepository.reprocessNormalization('task-1');

    expect(await AgentMessageRepository.findByStepId('step-1')).toMatchObject([
      { id: 'command-1', result: { content: 'partial output' } },
    ]);
  });
});
