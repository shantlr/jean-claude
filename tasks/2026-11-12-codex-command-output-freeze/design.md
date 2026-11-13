# Codex command output freeze — Design
Date: 2026-11-12

This describes the first coalescing fix. The chunked output design in `../2026-11-13-command-output-chunks/design.md` supersedes its persistence path.

## Problem

At 09:30–09:34 Paris time, an `oes-v2` Codex step streamed a 1.07 MB `yarn test` bash result. Every output delta rebuilt the accumulated result and caused `AgentMessageRepository.updateEntry` to synchronously rewrite the full JSON value. The main process spent nearly a full CPU core on this work; UI requests waited up to 68 seconds. The user confirmed this was the perceived freeze.

## Users & success criteria

Agent users retain immediate live command output and the complete saved result. A high-volume command must not persist the whole accumulated output for every delta. Terminal status and history reads must see the final result.

## Codebase findings

| Finding | Evidence |
| --- | --- |
| Codex emits a full accumulated bash entry for each output delta. | `electron/services/agent-backends/codex/normalize-codex-message-v2.ts` |
| AgentService persists each entry update before forwarding it to the renderer. | `electron/services/agent-service.ts` |
| Codex item completion emits a final entry update. | `electron/services/agent-backends/codex/normalize-codex-message-v2.ts` |
| Raw Codex deltas are already coalesced separately. | `electron/services/agent-backends/codex/codex-backend.ts` |

## Decisions

| Decision | Chosen | Why | Rejected alternative |
| --- | --- | --- | --- |
| Saved output | Keep full output | User delegated the choice; complete history is existing behavior. | Truncation loses information. |
| Live output | Forward every UI event immediately | Existing live behavior remains useful. | Delaying UI events is unnecessary for the confirmed SQLite bottleneck. |
| Persistence scope | Codex bash entry updates | Matches the captured failure with limited impact. | Buffering all entry types expands the risk. |
| Flush interval | 1 second coalescing (revised 2026-11-13) | Bounds writes to about one per second per active command. | Saving every delta caused the freeze; saving only at completion loses more output on a crash. |

## In scope

Coalesce persistence of Codex bash `entry-update` events by entry ID. Flush pending entries before terminal handling and when the stream ends, including interruption. Preserve write order and log persistence failures.

## Out of scope

Feed enrichment, database retention, mobile preview polling, and renderer event coalescing.

## Architecture and interfaces

```text
Codex output delta ──► normalize full bash entry ──► AgentService
                                                  ├──► renderer immediately
                                                  └──► pending latest entry by ID
                                                        └──► SQLite at 1 second / terminal flush
```

`CoalescedEntryUpdates.schedule(entry: NormalizedEntry): void` replaces the pending value for an entry. `flush(): Promise<void>` persists pending entries after prior writes. `drain(): Promise<void>` flushes and waits for all writes at stream cleanup. The writer receives `persist(entry): Promise<void>` and `onError(error): void` callbacks. `AgentService.runBackend` owns one writer per run and flushes it before `complete` or `error` handling.

## Data flow and failures

The first update schedules a timer. Subsequent updates for the same ID replace the pending snapshot. At 1 second, the latest snapshot is written. Later batches serialize behind any in-flight batch so an older snapshot cannot overwrite a newer one. On `complete` or `error`, pending output is flushed before status changes; `finally` drains even after interruption. A failed write is logged and does not prevent later batches or UI events. A process crash can lose output since the last completed write; that interval may exceed 1 second if the event loop stalls or a write is slow. The live UI remains current until the crash.

## Data model, security, rollout

No schema, IPC contract, migration, permission, or external dependency changes. The existing message row and update method remain authoritative. The fix applies to new sessions on the next app build and can be reverted as one localized change.

## Test strategy

Unit test coalescing, timer flush, latest-wins behavior, serialized writes, terminal drain, and recovery after a write failure. Run the repository test, lint, and TypeScript checks. Verify a high-volume Codex command manually after installing the build by checking that main-loop delays and repeated slow `agent_messages` updates no longer appear.

## Open risks

Forwarding full UI events for every output delta may become a separate bottleneck at much larger output sizes; the captured renderer did not show this signal. Raw delta handling remains separate and should be revisited only if a new capture implicates it.
