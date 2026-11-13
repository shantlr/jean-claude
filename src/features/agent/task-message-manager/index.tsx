import type { QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { invalidateTaskStatusResources } from '@/cache/status-invalidations';
import { api } from '@/lib/api';
import { parseMobileBuildCommandId } from '@shared/mobile-build-command';
import type { NormalizedEntry } from '@shared/normalized-message-v2';
import type { RunStatus } from '@shared/run-command-types';
import type { TaskStatus } from '@shared/types';
import { useTaskMessagesStore } from '@/stores/task-messages';

import { invalidateTaskFeed } from './feed-invalidations';

const MESSAGE_UPDATE_FLUSH_MS = 300;

function invalidateWorktreeChanges(queryClient: QueryClient, taskId: string) {
  queryClient.invalidateQueries({ queryKey: ['worktree-diff', taskId] });
  queryClient.invalidateQueries({
    queryKey: ['worktree-file-content', taskId],
  });
  queryClient.invalidateQueries({ queryKey: ['worktree-status', taskId] });
  queryClient.invalidateQueries({
    queryKey: ['worktree-local-changes', taskId],
  });
  queryClient.invalidateQueries({
    queryKey: ['worktree-local-file-content', taskId],
  });
}

function isTurnBoundary(status: TaskStatus): boolean {
  return (
    status === 'completed' || status === 'errored' || status === 'interrupted'
  );
}

function invalidateWorktreeDiffIfNeeded(
  queryClient: QueryClient,
  taskId: string,
  entry: NormalizedEntry,
) {
  if (
    entry.type === 'tool-use' &&
    (entry.name === 'write' || entry.name === 'edit') &&
    entry.result
  ) {
    invalidateWorktreeChanges(queryClient, taskId);
  }
}

function clearsTaskPendingRequest(status: TaskStatus): boolean {
  return (
    status === 'running' ||
    status === 'completed' ||
    status === 'errored' ||
    status === 'interrupted'
  );
}

export function TaskMessageManager() {
  const queryClient = useQueryClient();
  const applyEntryBatch = useTaskMessagesStore((s) => s.applyEntryBatch);
  const appendCommandOutput = useTaskMessagesStore((s) => s.appendCommandOutput);
  const updateToolResult = useTaskMessagesStore((s) => s.updateToolResult);
  const setStatus = useTaskMessagesStore((s) => s.setStatus);
  const setPermission = useTaskMessagesStore((s) => s.setPermission);
  const setQuestion = useTaskMessagesStore((s) => s.setQuestion);
  const setQueuedPrompts = useTaskMessagesStore((s) => s.setQueuedPrompts);
  const setBackgroundTasks = useTaskMessagesStore((s) => s.setBackgroundTasks);
  const isLoaded = useTaskMessagesStore((s) => s.isLoaded);
  const setPendingRequestForTask = useTaskMessagesStore(
    (s) => s.setPendingRequestForTask,
  );
  const clearPendingRequestForTask = useTaskMessagesStore(
    (s) => s.clearPendingRequestForTask,
  );
  const appendRunCommandLogBatch = useTaskMessagesStore(
    (s) => s.appendRunCommandLogBatch,
  );
  const applyRunCommandLogsReset = useTaskMessagesStore(
    (s) => s.applyRunCommandLogsReset,
  );
  const setRunCommandRunning = useTaskMessagesStore(
    (s) => s.setRunCommandRunning,
  );
  const setMobileBuildStatus = useTaskMessagesStore(
    (s) => s.setMobileBuildStatus,
  );
  const setRunCommandStatusesHydrated = useTaskMessagesStore(
    (s) => s.setRunCommandStatusesHydrated,
  );

  useEffect(() => {
    const pendingEntryUpdates: Array<{
      stepId: string;
      entry: NormalizedEntry;
      mode: 'append' | 'upsert';
    }> = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushPendingEntryUpdates = (stepId?: string) => {
      if (pendingEntryUpdates.length === 0) return;

      if (stepId) {
        const matchingUpdates = pendingEntryUpdates.filter(
          (update) => update.stepId === stepId,
        );
        if (matchingUpdates.length === 0) return;

        const remainingUpdates = pendingEntryUpdates.filter(
          (update) => update.stepId !== stepId,
        );
        pendingEntryUpdates.length = 0;
        pendingEntryUpdates.push(...remainingUpdates);
        applyEntryBatch(matchingUpdates);
        return;
      }

      const updates = pendingEntryUpdates.splice(0);
      applyEntryBatch(updates);
    };

    const scheduleEntryUpdateFlush = () => {
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flushPendingEntryUpdates();
      }, MESSAGE_UPDATE_FLUSH_MS);
    };

    const queueEntryUpdate = (
      stepId: string,
      entry: NormalizedEntry,
      mode: 'append' | 'upsert',
    ) => {
      pendingEntryUpdates.push({ stepId, entry, mode });
      scheduleEntryUpdateFlush();
    };

    const unsub = api.agent.onEvent((event) => {
      const { taskId, stepId } = event;

      switch (event.type) {
        case 'entry':
          if (isLoaded(stepId)) {
            queueEntryUpdate(stepId, event.entry, 'append');
            invalidateWorktreeDiffIfNeeded(queryClient, taskId, event.entry);
          }
          break;
        case 'entry-update':
          if (isLoaded(stepId)) {
            queueEntryUpdate(stepId, event.entry, 'upsert');
            invalidateWorktreeDiffIfNeeded(queryClient, taskId, event.entry);
          }
          break;
        case 'command-output-delta':
          flushPendingEntryUpdates(stepId);
          appendCommandOutput(stepId, event.entryId, event.delta, event.offset);
          break;
        case 'tool-result':
          flushPendingEntryUpdates(stepId);
          if (isLoaded(stepId)) {
            updateToolResult(
              stepId,
              event.toolId,
              event.result,
              event.isError,
              event.durationMs,
            );
          }
          break;
        case 'status':
          flushPendingEntryUpdates(stepId);
          setStatus(stepId, event.status, event.error, taskId);
          invalidateTaskStatusResources(taskId, stepId);
          // Clear pending requests when agent resumes or reaches terminal state.
          if (clearsTaskPendingRequest(event.status)) {
            clearPendingRequestForTask({ taskId, stepId });
          }
          // Turn boundary: refresh changes regardless of which tools ran.
          // Agents can edit files via bash (sed/python), not just write/edit.
          if (isTurnBoundary(event.status)) {
            invalidateWorktreeChanges(queryClient, taskId);
          }
          // Also invalidate task queries so task-level status updates
          queryClient.invalidateQueries({ queryKey: ['tasks', taskId] });
          queryClient.invalidateQueries({ queryKey: ['tasks'] });
          queryClient.invalidateQueries({ queryKey: ['steps', { taskId }] });
          queryClient.invalidateQueries({ queryKey: ['steps', stepId] });
          // Invalidate feed so status changes appear instantly
          invalidateTaskFeed(queryClient);
          break;
        case 'permission':
          flushPendingEntryUpdates(stepId);
          if (isLoaded(stepId)) {
            setPermission(stepId, event);
            setQuestion(stepId, null);
          }
          // Always track at task level so the feed can refine attention
          // even when the step isn't loaded (task panel never opened).
          setPendingRequestForTask({
            taskId,
            stepId,
            request: { type: 'permission', permission: event },
          });
          // Invalidate feed so attention changes to needs-permission
          invalidateTaskFeed(queryClient);
          break;
        case 'permission-resolved': {
          // Main resolved the request itself (auto-accept). Only clear if the
          // banner still shows that exact request, so a newer one survives.
          const state = useTaskMessagesStore.getState();
          if (
            state.steps[stepId]?.pendingPermission?.requestId ===
            event.requestId
          ) {
            setPermission(stepId, null);
          }
          if (
            state.pendingRequestsByTaskId[taskId]?.permission?.requestId ===
            event.requestId
          ) {
            clearPendingRequestForTask({ taskId, stepId });
          }
          invalidateTaskFeed(queryClient);
          break;
        }
        case 'question':
          flushPendingEntryUpdates(stepId);
          if (event.questions.length === 0) {
            if (isLoaded(stepId)) {
              setQuestion(stepId, null);
            }
            clearPendingRequestForTask({ taskId, stepId });
            invalidateTaskFeed(queryClient);
            break;
          }
          if (isLoaded(stepId)) {
            setQuestion(stepId, event);
            setPermission(stepId, null);
          }
          // Always track at task level so the feed can refine attention
          // even when the step isn't loaded (task panel never opened).
          setPendingRequestForTask({
            taskId,
            stepId,
            request: { type: 'question', question: event },
          });
          // Invalidate feed so attention changes to has-question
          invalidateTaskFeed(queryClient);
          break;
        case 'name-updated':
          queryClient.invalidateQueries({ queryKey: ['tasks'] });
          queryClient.invalidateQueries({ queryKey: ['tasks', taskId] });
          break;
        case 'queue-update':
          flushPendingEntryUpdates(stepId);
          if (isLoaded(stepId)) {
            setQueuedPrompts(stepId, event.queuedPrompts);
          }
          break;
        case 'background-tasks':
          // Tracked outside the step cache, so it applies even when the
          // step's messages haven't been loaded yet.
          setBackgroundTasks(stepId, event.tasks);
          break;
      }
    });

    return () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
      }
      flushPendingEntryUpdates();
      unsub();
    };
  }, [
    queryClient,
    applyEntryBatch,
    appendCommandOutput,
    updateToolResult,
    setStatus,
    setPermission,
    setQuestion,
    setQueuedPrompts,
    setBackgroundTasks,
    isLoaded,
    setPendingRequestForTask,
    clearPendingRequestForTask,
  ]);

  useEffect(() => {
    const unsub = api.runCommands.onLog(
      (taskId, runCommandId, stream, text, generation) => {
        appendRunCommandLogBatch(
          taskId,
          runCommandId,
          stream,
          text,
          generation,
        );
      },
    );

    return unsub;
  }, [appendRunCommandLogBatch]);

  useEffect(() => {
    const unsub = api.runCommands.onLogsReset(
      (taskId, runCommandId, generation) => {
        applyRunCommandLogsReset(taskId, runCommandId, generation);
      },
    );

    return unsub;
  }, [applyRunCommandLogsReset]);

  // Subscribe to run command status changes AND initialize runCommandRunning
  // from the main process. Both live in the same effect so the listener is
  // guaranteed to be active before the initialization fetch resolves,
  // eliminating the race where a command stops between fetch and subscribe.
  useEffect(() => {
    let cancelled = false;
    const eventVersionByTaskId = new Map<string, number>();
    setRunCommandStatusesHydrated(false);
    const applyRunCommandStatus = (taskId: string, status: RunStatus) => {
      setRunCommandRunning(taskId, status.isRunning ? status : false);
      for (const command of status.commands) {
        if (!parseMobileBuildCommandId(command.id)) continue;
        const buildStatus =
          command.status === 'running'
            ? 'running'
            : command.status === 'errored'
              ? 'errored'
              : 'succeeded';
        setMobileBuildStatus(taskId, command.id, buildStatus);
      }
    };
    const unsub = api.runCommands.onStatusChange((taskId, status) => {
      eventVersionByTaskId.set(
        taskId,
        (eventVersionByTaskId.get(taskId) ?? 0) + 1,
      );
      applyRunCommandStatus(taskId, status);
    });

    // Fetch after subscribing so we never miss events that fire between
    // the IPC round-trip and listener registration.
    api.runCommands
      .getTaskIdsWithRunningCommands()
      .then(async (taskIds) => {
        await Promise.all(
          taskIds.map(async (taskId) => {
            const eventVersion = eventVersionByTaskId.get(taskId) ?? 0;
            try {
              const status = await api.runCommands.getStatus(taskId);
              if (
                cancelled ||
                (eventVersionByTaskId.get(taskId) ?? 0) !== eventVersion
              ) {
                return;
              }
              applyRunCommandStatus(taskId, status);
            } catch {
              // One failed task snapshot must not block remaining hydration.
            }
          }),
        );
      })
      .catch(() => {
        // Ignore — can happen during app shutdown
      })
      .finally(() => {
        if (!cancelled) setRunCommandStatusesHydrated(true);
      });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [
    setMobileBuildStatus,
    setRunCommandRunning,
    setRunCommandStatusesHydrated,
  ]);

  return null;
}
