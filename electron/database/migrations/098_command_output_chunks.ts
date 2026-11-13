import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('agent_command_output_chunks')
    .addColumn('entryId', 'text', (col) =>
      col.notNull().references('agent_messages.id').onDelete('cascade'),
    )
    .addColumn('sequence', 'integer', (col) => col.notNull())
    .addColumn('content', 'text', (col) => col.notNull())
    .addPrimaryKeyConstraint('agent_command_output_chunks_pk', ['entryId', 'sequence'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('agent_command_output_chunks').execute();
}
