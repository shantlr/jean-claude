// Agent-related types shared between main and renderer processes

import type {
  AgentMemoryPromptCapture,
  AgentMemoryQuestionResponseDetail,
} from './agent-memory-types';
import type { InteractionMode } from './types';

// SDK message types (simplified for our use case)
// System message subtypes that should be hidden in the message stream
export const HIDDEN_SYSTEM_SUBTYPES = [
  'init',
  'hook_started',
  'hook_completed',
  'hook_response',
  'status', // Handled via compacting merge
  'compact_boundary', // Handled via compacting merge
] as const;

export type HiddenSystemSubtype = (typeof HIDDEN_SYSTEM_SUBTYPES)[number];

// Compacting metadata from compact_boundary message
export interface CompactMetadata {
  trigger: 'auto' | 'manual';
  pre_tokens: number;
}

export interface TodoItem {
  content: string;
  description?: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm: string;
}

export interface TodoToolUseResult {
  oldTodos: TodoItem[];
  newTodos: TodoItem[];
}

export interface SkillToolUseResult {
  success: boolean;
  commandName: string;
}

// Structured patch hunk from Write/Edit tool results
export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

// Result from Write/Edit tools with structured diff data
export interface WriteToolUseResult {
  type: 'update';
  filePath: string;
  content: string;
  structuredPatch: PatchHunk[];
  originalFile: string;
}

// Per-model usage statistics from SDK result messages
export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  webSearchRequests: number;
  costUSD: number;
  contextWindow: number;
}

export interface AgentMessage {
  type: 'system' | 'assistant' | 'user' | 'result';
  subtype?: string; // SDK provides various subtypes like 'init', 'hook_started', 'hook_completed', etc.
  status?: string; // For system/status messages (e.g., 'compacting')
  // For system/session_state_changed: the CLI's explicit turn state
  // ('idle' | 'running' | 'requires_action').
  state?: string;
  session_id?: string;
  parent_tool_use_id?: string | null; // Links sub-agent messages to parent Task tool_use
  message?: AssistantMessage | UserMessage;
  result?: string;
  cost_usd?: number;
  duration_ms?: number;
  duration_api_ms?: number;
  total_cost_usd?: number;
  is_error?: boolean;
  // SDK-provided fields for skill messages and todo updates
  isSynthetic?: boolean;
  tool_use_result?: SkillToolUseResult | TodoToolUseResult | WriteToolUseResult;
  // SDK-provided fields for compact_boundary messages
  compact_metadata?: CompactMetadata;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_creation?: {
      ephemeral_1h_input_tokens?: number;
      ephemeral_5m_input_tokens?: number;
    };
    server_tool_use?: {
      web_fetch_requests?: number;
      web_search_requests?: number;
    };
  };
  // SDK-provided per-model usage stats (available on result messages)
  modelUsage?: Record<string, ModelUsage>;
  // SDK-provided origin of a result message. `task-notification` results are
  // emitted when a background task notifies the agent — they are not the end
  // of the user-facing turn.
  origin?: { kind?: string };
  num_turns?: number;
}

export interface AssistantMessage {
  role: 'assistant';
  content: ContentBlock[];
  model?: string;
  stop_reason?: string;
}

export interface UserMessage {
  role: 'user';
  content: string | ContentBlock[];
}

export type ContentBlock =
  | TextBlock
  | ThinkingBlock
  | ToolUseBlock
  | ToolResultBlock;

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ThinkingBlock {
  type: 'thinking';
  thinking: string;
  signature?: string;
}

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string | ContentBlock[];
  is_error?: boolean;
}

// Permission request from agent
export interface PermissionRequest {
  requestId: string;
  taskId: string;
  toolName: string;
  input: Record<string, unknown>;
}

// Question from agent (AskUserQuestion tool)
export interface QuestionOption {
  id?: string;
  label: string;
  description: string;
  recommended?: boolean;
}

export type AgentQuestionType = 'single_choice' | 'multi_choice' | 'text';
export const DECIDE_FOR_ME = 'Decide for me';

export interface AgentQuestion {
  key: string;
  id?: string;
  type?: AgentQuestionType;
  question: string;
  header: string;
  options: QuestionOption[];
  multiSelect: boolean;
  required?: boolean;
  allowFreeform?: boolean;
  allowFileAttachments?: boolean;
  allowLeaveEmpty?: boolean;
}

export interface QuestionRequest {
  requestId: string;
  taskId: string;
  contextReminder?: string;
  questions: AgentQuestion[];
}

// Response types
export interface PermissionResponse {
  behavior: 'allow' | 'deny';
  updatedInput?: Record<string, unknown>;
  message?: string;
  /** Scope for which this allow should persist (used by backends that support it) */
  allowMode?: 'session' | 'project' | 'worktree';
  /** Override the tools to allow in the session (e.g., bare tool name for "allow all") */
  toolsToAllow?: string[];
  /** Parent directory selected from trusted choices on the permission request. */
  allowedDirectory?: string;
}

export interface QuestionResponse {
  answers: Record<string, string>;
  /** Questions the user explicitly chose to leave unanswered. */
  leftEmptyQuestionKeys?: string[];
  /** Files supplied with each answer, keyed by the stable question key. */
  files?: Record<string, Array<{ type: 'file'; filePath: string; filename: string }>>;
  wasFreeform?: boolean;
  wasFreeformByQuestion?: Record<string, boolean>;
  memoryDetails: AgentMemoryQuestionResponseDetail[];
}

export type QuestionResponseMetadata = Pick<
  QuestionResponse,
  'wasFreeform' | 'wasFreeformByQuestion' | 'leftEmptyQuestionKeys'
> & {
  questionKeys: string[];
  files?: QuestionResponse['files'];
};

/**
 * Upper bound for a text-derived question key.
 *
 * Question keys travel to the renderer and come back inside
 * `QuestionResponse.memoryDetails`, where they are validated against
 * `AGENT_MEMORY_MAX_ID_CHARS` (256). Backends that do not provide a question
 * `id` (e.g. Copilot) fall back to the question text, which is frequently
 * longer than that — the response would then be rejected as
 * `invalid-detail-shape` and the step would wait forever. Keep the base well
 * under the cap so the de-duplication suffixes below still fit.
 */
const MAX_TEXT_QUESTION_KEY_CHARS = 180;

function hashQuestionText(text: string): string {
  // FNV-1a: no node/web crypto dependency, this file is shared with the renderer.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function toQuestionKeyCandidate(question: {
  id?: string;
  question: string;
}): string {
  if (question.id) return question.id;
  const text = question.question;
  if (text.length <= MAX_TEXT_QUESTION_KEY_CHARS) return text;
  // Deterministic on both sides (main re-derives keys from the same request),
  // and the hash keeps two long questions sharing a prefix distinct.
  return `${text.slice(0, MAX_TEXT_QUESTION_KEY_CHARS)}#${hashQuestionText(text)}`;
}

export function getStableQuestionKeys(
  questions: Array<{ id?: string; question: string }>,
): string[] {
  const candidates = questions.map(toQuestionKeyCandidate);
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
  }

  const reserved = new Set(
    candidates.filter((candidate) => counts.get(candidate) === 1),
  );
  const used = new Set<string>();
  return candidates.map((candidate, index) => {
    if (counts.get(candidate) === 1) {
      used.add(candidate);
      return candidate;
    }

    let key = `${candidate}#${index + 1}`;
    while (reserved.has(key) || used.has(key)) key += '#';
    used.add(key);
    return key;
  });
}

export interface SessionAllowButton {
  label: string;
  toolsToAllow: string[];
  setModeOnAllow?: InteractionMode;
}

// Queued prompt types
export interface QueuedPrompt {
  id: string;
  content: string;
  createdAt: number;
  agentMemoryCapture?: AgentMemoryPromptCapture;
}

export function isSkillToolUseResult(
  result: SkillToolUseResult | TodoToolUseResult | WriteToolUseResult,
): result is SkillToolUseResult {
  return !!result && typeof result === 'object' && 'commandName' in result;
}

export function isTodoToolUseResult(
  result: SkillToolUseResult | TodoToolUseResult | WriteToolUseResult,
): result is TodoToolUseResult {
  return !!result && typeof result === 'object' && 'newTodos' in result;
}

export function isWriteToolUseResult(
  result: SkillToolUseResult | TodoToolUseResult | WriteToolUseResult,
): result is WriteToolUseResult {
  return (
    !!result &&
    typeof result === 'object' &&
    'type' in result &&
    result.type === 'update' &&
    'originalFile' in result
  );
}

/**
 * A background job the agent is still waiting on (background subagent,
 * `run_in_background` bash shell, Monitor). Reported live by the Claude
 * backend from `background_tasks_changed` snapshots.
 */
export interface AgentBackgroundTask {
  taskId: string;
  description?: string;
  taskType?: string;
}

// IPC channel names
export const AGENT_CHANNELS = {
  // Events (main -> renderer) — single unified channel
  EVENT: 'agent:event',
  // Invoke (renderer -> main) — unchanged
  START: 'agent:start',
  STOP: 'agent:stop',
  STOP_ALL: 'agent:stopAll',
  RESTART_SESSION: 'agent:restartSession',
  RESPOND: 'agent:respond',
  SEND_MESSAGE: 'agent:sendMessage',
  GET_MESSAGES: 'agent:getMessages',
  GET_MESSAGE_COUNT: 'agent:getMessageCount',
  QUEUE_PROMPT: 'agent:queuePrompt',
  UPDATE_QUEUED_PROMPT: 'agent:updateQueuedPrompt',
  CANCEL_QUEUED_PROMPT: 'agent:cancelQueuedPrompt',
  GET_PENDING_REQUEST: 'agent:getPendingRequest',
  GET_BACKGROUND_TASKS: 'agent:getBackgroundTasks',
  GET_MESSAGES_WITH_RAW_DATA: 'agent:getMessagesWithRawData',
  COMPACT_RAW_MESSAGES: 'agent:compactRawMessages',
  REPROCESS_NORMALIZATION: 'agent:reprocessNormalization',
} as const;
