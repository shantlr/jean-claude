import type {
  AgentBackgroundTask,
  AgentQuestion,
  QueuedPrompt,
} from './agent-types';
import type {
  NormalizedEntry,
  NormalizedPermissionRequest,
} from './normalized-message-v2';
import type { AgentResourceSnapshot } from './agent-resource-types';
import type { TaskStatus } from './types';



export type AgentUIEventPayload =
  | { type: 'entry'; entry: NormalizedEntry }
  | { type: 'entry-update'; entry: NormalizedEntry }
  | { type: 'command-output-delta'; entryId: string; delta: string; offset: number }
  | {
      type: 'tool-result';
      toolId: string;
      result?: string;
      isError: boolean;
      durationMs?: number;
    }
  | { type: 'status'; status: TaskStatus; error?: string }
  | ({ type: 'permission' } & NormalizedPermissionRequest)
  /**
   * A permission request was resolved without the renderer asking for it
   * (e.g. per-session auto-accept). The renderer clears the matching banner.
   */
  | { type: 'permission-resolved'; requestId: string }
  | {
      type: 'question';
      requestId: string;
      contextReminder?: string;
      questions: AgentQuestion[];
    }
  | { type: 'name-updated'; name: string }
  | { type: 'resource-snapshot'; snapshot: AgentResourceSnapshot }
  | { type: 'queue-update'; queuedPrompts: QueuedPrompt[] }
  /** Live set of background jobs still running for this step (REPLACE). */
  | { type: 'background-tasks'; tasks: AgentBackgroundTask[] };

export type AgentUIEvent = {
  taskId: string;
  stepId: string;
} & AgentUIEventPayload;
