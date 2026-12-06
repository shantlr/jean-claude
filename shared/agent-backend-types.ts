// Common types for the agent backend abstraction layer.
// All agent backends (Claude Code, OpenCode, etc.) normalize to these types.
// The rest of the app (IPC, database, UI) only sees these types.

import type {
  AgentBackgroundTask,
  QuestionResponseMetadata,
} from './agent-types';
import type {
  InteractionMode,
  ThinkingEffort,
} from './types';
import type {
  PermissionScope,
  ResolvedPermissionRule,
} from './permission-types';
import type { NormalizationEvent } from './normalized-message-v2';



// Re-export shared types that live in normalized-message-v2
export type {
  CostInfo,
  TokenUsage,
  NormalizedResult,
  NormalizedPermissionRequest,
  NormalizationEvent,
} from './normalized-message-v2';

// --- Backend identification ---

export type AgentBackendType =
  | 'claude-code'
  | 'opencode'
  | 'codex'
  | 'copilot'
  | 'vibe';

// --- Prompt content parts ---

export type PromptTextPart = {
  type: 'text';
  text: string;
};

export type PromptImagePart = {
  type: 'image';
  /** base64-encoded image data (no data URI prefix) */
  data: string;
  /** MIME type, e.g. "image/webp", "image/jpeg" */
  mimeType: string;
  /** Optional original filename */
  filename?: string;
  /** Original byte size when known */
  sizeBytes?: number;
  /** Image width after any client-side resizing */
  width?: number;
  /** Image height after any client-side resizing */
  height?: number;
  /** AVIF-compressed base64 for storage (set by UI before IPC) */
  storageData?: string;
  /** MIME type of the storage version */
  storageMimeType?: string;
  /**
   * Ties this image to a `jc-image://<token>` placeholder in the prompt text,
   * recording where in the prompt it was pasted. See
   * `shared/prompt-image-placeholders.ts`.
   */
  placeholderToken?: string;
};

export type PromptFilePart = {
  type: 'file';
  /** Absolute path where the file was written */
  filePath: string;
  /** Original filename for display */
  filename: string;
};

export type PromptPart = PromptTextPart | PromptImagePart | PromptFilePart;

// --- Backend interface ---

export interface AgentBackendConfig {
  type: AgentBackendType;
  cwd: string;
  interactionMode: InteractionMode;
  model?: string;
  thinkingEffort?: ThinkingEffort;
  sessionId?: string; // for session resumption
  /** Session-allowed tools persisted from prior runs (PermissionScope format) */
  persistedSessionRules?: PermissionScope;
  /** Backend-agnostic permission rules for runtime evaluation */
  permissionRules?: ResolvedPermissionRule[];
  /** Runtime MCP server configurations (stdio-based) passed directly to the agent SDK */
  mcpServers?: Record<
    string,
    {
      command: string;
      args?: string[];
      env?: Record<string, string>;
      tools?: Record<string, { approval_mode?: 'auto' | 'prompt' | 'approve' }>;
    }
  >;
  /**
   * Project-scoped environment variables (secrets already decrypted) layered
   * over the inherited process environment for the agent process.
   */
  env?: Record<string, string>;
}

export interface AgentSession {
  sessionId: string;
  events: AsyncIterable<AgentEvent>;
  rootPid?: number;
}

/**
 * Permission response from the UI back to the backend.
 * Maps to SDK-specific permission formats in each adapter.
 */
export interface NormalizedPermissionResponse {
  behavior: 'allow' | 'deny';
  updatedInput?: Record<string, unknown>;
  message?: string;
  // Allow-mode scope for permission persistence
  allowMode?: 'session' | 'project' | 'worktree';
  toolsToAllow?: string[];
  setModeOnAllow?: InteractionMode;
  allowedDirectory?: string;
}

/**
 * Per-task context passed to the backend constructor.
 *
 * A new backend instance is created for each task. The agent service provides
 * the state the backend needs for raw message persistence:
 *
 * - `taskId` — identifies the task this backend instance serves.
 * - `sessionStartIndex` — normalized message index offset so resumed sessions
 *    continue numbering where they left off.
 * - `rawSessionStartIndex` — raw message index offset when it differs from
 *    normalized messages (for backends that persist non-entry events).
 * - `persistRaw` — callback to store each raw SDK message in the database;
 *    returns the stored row ID (used as `rawMessageId` in AgentEvent).
 */
export interface AgentTaskContext {
  taskId: string;
  sessionStartIndex: number;
  rawSessionStartIndex?: number;
  persistRaw: (params: {
    messageIndex: number;
    backendSessionId: string | null;
    rawData: unknown;
  }) => Promise<string>;
  updateRaw?: (params: { rowId: string; rawData: unknown }) => Promise<void>;
}

export interface AgentBackend {
  start(config: AgentBackendConfig, parts: PromptPart[]): Promise<AgentSession>;
  stop(sessionId: string): Promise<void>;
  cancelBackgroundWork?(sessionId: string): Promise<void>;
  respondToPermission(
    sessionId: string,
    requestId: string,
    response: NormalizedPermissionResponse,
  ): Promise<void>;
  respondToQuestion(
    sessionId: string,
    requestId: string,
    answer: Record<string, string>,
    metadata: QuestionResponseMetadata,
  ): Promise<void>;
  setMode(sessionId: string, mode: InteractionMode): Promise<void>;
  getSessionAllowedTools?(sessionId: string): string[];
  /**
   * Replace the resolved permission-rule snapshot used for runtime evaluation.
   *
   * Safe to call mid-run: it only swaps the array consulted by the next
   * permission evaluation. Optional so backends without runtime permission
   * evaluation keep type-checking.
   */
  updatePermissionRules?(params: {
    sessionId: string;
    rules: ResolvedPermissionRule[];
  }): void;
  /**
   * Push an extra user message into a run whose streaming input is still open,
   * continuing the same run rather than starting a new one.
   *
   * Resolves `false` when the input stream has already closed, which tells the
   * caller to fall back to stop-then-restart. Optional: only backends that feed
   * the agent from a live input stream can support it.
   */
  sendUserMessage?(sessionId: string, parts: PromptPart[]): Promise<boolean>;
  dispose(): Promise<void>;
}

// --- Normalized events emitted by backends ---
//
// AgentEvent extends NormalizationEvent:
// - Replaces 'entry' variant to add rawMessageId
// - Adds backend-only variants: 'question', 'mode-change'

export type AgentEvent =
  | Exclude<NormalizationEvent, { type: 'entry' | 'result-update' }>
  | (Extract<NormalizationEvent, { type: 'entry' }> & {
      rawMessageId: string | null;
    })
  | (Extract<NormalizationEvent, { type: 'result-update' }> & {
      turnId?: string;
    })
  | { type: 'question'; request: NormalizedQuestionRequest }
  | { type: 'mode-change'; mode: InteractionMode }
  /**
   * Live snapshot of background jobs the agent is still waiting on.
   * REPLACE semantics: the array is the complete current set (empty = none).
   */
  | { type: 'background-tasks'; tasks: AgentBackgroundTask[] };

// --- Question types (backend-only, not produced by normalizers) ---

export interface NormalizedQuestionOption {
  id?: string;
  label: string;
  description: string;
  recommended?: boolean;
}

export type NormalizedQuestionType = 'single_choice' | 'multi_choice' | 'text';

export interface NormalizedQuestion {
  id?: string;
  type?: NormalizedQuestionType;
  question: string;
  header: string;
  options: NormalizedQuestionOption[];
  multiSelect: boolean;
  required?: boolean;
  allowFreeform?: boolean;
  /** False when a typed backend schema cannot carry file references. */
  allowFileAttachments?: boolean;
  /** False when the source form cannot represent an explicit blank value. */
  allowLeaveEmpty?: boolean;
}

export interface NormalizedQuestionRequest {
  requestId: string;
  contextReminder?: string;
  questions: NormalizedQuestion[];
}
