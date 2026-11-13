# Command output chunks — Design
Date: 2026-11-13

## Problem
Before this change, Codex command deltas rebuilt a growing string, sent that entire string through IPC, and periodically rewrote the complete SQLite message. The 2026-11-12 capture established the write burst as a freeze cause; a 1 second persistence interval reduces its frequency but leaves the growth pattern.

## Users & success criteria
Keep complete saved command output and update the running UI about once per second. A streamed byte should normally be appended once, rather than copied through each layer for every later byte. Terminal history reads must contain the complete result.

## Codebase findings
| Finding | Evidence |
| --- | --- |
| Normalizer emits a full bash entry per output delta. | `electron/services/agent-backends/codex/normalize-codex-message-v2.ts` |
| AgentService sends each entry update over Electron IPC. | `electron/services/agent-service.ts` |
| Renderer queues all snapshots before a 300 ms batch. | `src/features/agent/task-message-manager/index.tsx` |
| Existing history callers consume `NormalizedEntry[]`. | `electron/database/repositories/agent-messages.ts` |

## Decisions
| Decision | Chosen | Why | Rejected alternative |
| --- | --- | --- | --- |
| Live UI | Batch deltas about once per second | User prefers final result but still wants periodic output. | Final-only UI hides long-running progress. |
| Storage | Append output chunks in SQLite, keyed by entry | Linear writes and cascade cleanup with task deletion. | Full JSON rewrites repeat growing work. |
| History compatibility | Assemble chunks for existing readers | Avoid changing all history callers in one migration. | A new paginated history API has much larger scope. |
| Old entries | Keep legacy inline results readable | No backfill or startup pause. | Rewriting history requires a large migration. |

## Architecture
```text
Codex output delta ─► normalizer delta event ─► AgentService
                                                  ├─► pending UI text ─► IPC delta each ~1 s
                                                  └─► pending DB text ─► chunk row each ~1 s
Codex completion ─► flush both ─► finalize entry metadata ─► terminal status
history read ─► message row + ordered chunks ─► NormalizedEntry result
```

## Data model and interfaces
`agent_command_output_chunks(entryId TEXT REFERENCES agent_messages(id) ON DELETE CASCADE, sequence INTEGER, content TEXT NOT NULL, PRIMARY KEY(entryId, sequence))`. A command with chunk rows has its `result.content` stored in those rows; the message row retains result metadata and an empty content string. Legacy rows with no chunks retain inline content. Normalization event: `{ type: 'command-output-delta', entryId: string, delta: string }`. UI event has the same fields. Repository operations append batches, reconcile final output, and hydrate message reads. New events are emitted only for Codex bash commands.

## Data flow and failures
The initial bash entry is persisted normally. Deltas are buffered by entry ID; the storage buffer appends ordered chunks once per second, and the UI buffer emits only new text once per second. Completion flushes both buffers before publishing final status. Final output from Codex is reconciled once against streamed chunks; a differing final value becomes authoritative. Interruption drains buffers, leaving partial output readable. Failed writes are logged and the final update retries reconciliation. A process crash may lose at most the unflushed interval; a stall can extend it. Legacy full-result rows remain readable.

## Security and rollout
No new external dependency or permission. SQLite parameters remain bound. One migration adds the chunk table. Existing task history stays compatible. Roll back code only with care because new rows depend on chunk hydration.

## Test strategy
Test delta normalization and final output, ordered chunk append/hydration, terminal flush, interrupted partial output, and legacy inline history. Run repository test, lint fix, TypeScript check, and lint.

## Open risks
History hydration still assembles a large string once per task open. If that becomes a measured bottleneck, add paginated log reads later. Raw Codex notifications have their own persistence path and remain unchanged here.
