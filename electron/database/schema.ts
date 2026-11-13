import type { Buffer } from 'node:buffer';

import { Generated, Insertable, Selectable, Updateable } from 'kysely';

import type {
  AiUsageFeature,
  AiUsagePricingStatus,
} from '@shared/ai-usage-types';
import type {
  ProjectType,
  ProviderType,
  PrWorkspaceState,
  TaskStatus,
} from '@shared/types';
import type { MobilePlatform } from '@shared/mobile-simulator-types';

// Re-export shared types for convenience
export type {
  Provider,
  NewProvider,
  UpdateProvider,
  Token,
  NewToken,
  UpdateToken,
  Project,
  NewProject,
  UpdateProject,
  Task,
  NewTask,
  UpdateTask,
  TaskStep,
  NewTaskStep,
  UpdateTaskStep,
  TaskStepStatus,
  ProviderType,
  ProjectType,
  TaskStatus,
} from '@shared/types';

// Database table types with Kysely's Generated for auto-generated columns
export interface Database {
  tokens: TokenTable;
  providers: ProviderTable;
  projects: ProjectTable;
  tasks: TaskTable;
  agent_messages: AgentMessageTable;
  agent_command_output_chunks: AgentCommandOutputChunkTable;
  raw_messages: RawMessageTable;
  task_steps: TaskStepTable;
  settings: SettingsTable;
  project_commands: ProjectCommandTable;
  project_command_groups: ProjectCommandGroupTable;
  mcp_templates: McpTemplateTable;
  project_mcp_overrides: ProjectMcpOverrideTable;
  global_mcp_servers: GlobalMcpServerTable;
  task_summaries: TaskSummaryTable;
  project_todos: ProjectTodoTable;
  completion_usage: CompletionUsageTable;
  feed_notes: FeedNoteTable;
  pr_view_snapshots: PrViewSnapshotTable;
  notifications: NotificationTable;
  tracked_pipelines: TrackedPipelineTable;
  usage_snapshots: UsageSnapshotTable;
  ai_usage_events: AiUsageEventTable;
  ai_usage_task_totals: AiUsageTaskTotalTable;
  ai_usage_daily_totals: AiUsageDailyTotalTable;
  work_activity_events: WorkActivityEventTable;
  work_item_summaries: WorkItemSummaryTable;
  mobile_preview_device_usage: MobilePreviewDeviceUsageTable;
  mobile_build_artifacts: MobileBuildArtifactTable;
  project_env_vars: ProjectEnvVarTable;
}

/**
 * Per-project environment variables injected into every agent backend process.
 *
 * Exactly one of `value` / `valueEncrypted` is set: plain vars keep `value` so
 * the UI can display and edit them, secrets keep `valueEncrypted` (safeStorage,
 * base64) and are never returned to the renderer.
 */
export interface ProjectEnvVarTable {
  id: string;
  projectId: string;
  key: string;
  value: string | null;
  valueEncrypted: string | null;
  isSecret: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface TokenTable {
  id: Generated<string>;
  label: string;
  tokenEncrypted: string;
  providerType: ProviderType;
  expiresAt: string | null;
  createdAt: Generated<string>;
  updatedAt: string;
}

export interface ProviderTable {
  id: Generated<string>;
  type: ProviderType;
  label: string;
  baseUrl: string;
  tokenId: string | null;
  createdAt: Generated<string>;
  updatedAt: string;
}

export interface ProjectTable {
  id: Generated<string>;
  name: string;
  path: string;
  type: ProjectType;
  providerId: string | null;
  remoteUrl: string | null;
  color: string;
  logoPath: string | null;
  logoSource: string | null;
  sortOrder: number;
  worktreesPath: string | null;
  defaultBranch: string | null;
  // Repo link (for PR creation)
  repoProviderId: string | null;
  repoProjectId: string | null;
  repoProjectName: string | null;
  repoId: string | null;
  repoName: string | null;
  // Work items link (for task creation from work items)
  workItemProviderId: string | null;
  workItemProjectId: string | null;
  workItemProjectName: string | null;
  workItemTitleParser: string | null; // JSON text
  workItemDisplayConfig: string | null; // JSON text
  // Agent backend (null = use global default)
  /**
   * @deprecated Replaced by `modelPolicy` + model profiles. Still present
   * because `ipc/handlers.ts`, `step-service.ts`, `pr-review-agent-service.ts`
   * and the project settings UI still read/write it; the column is dropped
   * together with those consumers (T16).
   */
  defaultAgentBackend: string | null;
  /** @deprecated See `defaultAgentBackend`. */
  defaultAgentModelPreference: string | null;
  // Model policy (JSON text of ProjectModelPolicy; null = { mode: 'inherit' })
  modelPolicy: string | null;
  completionContext: string | null;
  summary: string | null;
  aiSkillSlots: string | null; // JSON text
  mobilePreviewConfig: string | null; // JSON text
  protectedBranches: string | null; // JSON array of branch names
  favoriteBranches: string | null; // JSON array of branch names
  prPriority: string;
  workItemPriority: string;
  showWorkItemsInFeed: number; // SQLite boolean: 1 = show (default), 0 = hide
  showPrsInFeed: number; // SQLite boolean: 1 = show (default), 0 = hide
  autoPullSourceBranch: number; // SQLite boolean: 1 = pull before creating worktree, 0 = skip
  commitWithNoVerify: number; // SQLite boolean: 1 = pass --no-verify to git commit, 0 = run hooks
  queuePrAutoComplete: number; // SQLite boolean: 1 = serialize PR auto-complete one at a time, 0 = set immediately
  autoAcceptOnTaskCreation: number; // SQLite boolean: 1 = new tasks start in auto (accept edits) mode, 0 = ask
  archivedAt: string | null;
  createdAt: Generated<string>;
  updatedAt: string;
}

export interface TaskTable {
  id: Generated<string>;
  projectId: string;
  type: Generated<string>; // TaskType: 'agent' (default) | 'skill-creation' | 'feature-map' | 'pr-review'
  name: string | null;
  prompt: string;
  status: TaskStatus;
  worktreePath: string | null;
  startCommitHash: string | null;
  sourceBranch: string | null;
  branchName: string | null;
  cleanupWorktreePath: Generated<string | null>;
  cleanupBranchName: Generated<string | null>;
  prWorkspaceState: Generated<PrWorkspaceState | null>;
  prWorkspacePendingAt: Generated<string | null>;
  hasUnread: number; // SQLite boolean: 0 = read, 1 = unread
  userCompleted: number; // SQLite stores booleans as 0/1
  sortOrder: number;
  // Provider integration tracking (JSON arrays)
  workItemIds: string | null; // JSON array: ["123", "456"]
  workItemUrls: string | null; // JSON array: ["url1", "url2"]
  pullRequestId: string | null;
  pullRequestUrl: string | null;
  pendingMessage: string | null;
  todoItems: string | null; // JSON array of task todo items
  parentTaskId: string | null;
  createdAt: Generated<string>;
  updatedAt: string;
}

export interface AgentMessageTable {
  id: Generated<string>;
  taskId: string;
  stepId: string | null;
  messageIndex: number;
  type: string;
  toolId: string | null;
  parentToolId: string | null;
  data: string; // JSON stringified NormalizedEntry
  model: string | null;
  isSynthetic: number | null;
  date: string;
  normalizedVersion: number;
  rawMessageId: string | null;
  createdAt: Generated<string>;
}

export interface AgentCommandOutputChunkTable {
  entryId: string;
  sequence: number;
  content: string;
}

export interface RawMessageTable {
  id: Generated<string>;
  taskId: string;
  stepId: string | null;
  messageIndex: number;
  backendSessionId: string | null; // SDK session ID for traceability
  rawData: string; // Legacy/plain SDK message JSON. Empty when compressed.
  rawDataBlob: Buffer | null; // Compressed SDK message JSON.
  rawDataEncoding: string | null; // Compression encoding for rawDataBlob.
  rawFormat: string; // Which SDK produced the raw data ('claude-code' | 'opencode')
  createdAt: Generated<string>;
}

export interface TaskStepTable {
  id: Generated<string>;
  taskId: string;
  name: string;
  type: string; // TaskStepType, default 'agent'
  dependsOn: string; // JSON array of step IDs
  promptTemplate: string;
  resolvedPrompt: string | null;
  status: string; // TaskStepStatus
  sessionId: string | null;
  interactionMode: string | null;
  modelPreference: string | null;
  thinkingEffort: string | null;
  agentBackend: string | null;
  output: string | null;
  images: string | null; // JSON stringified PromptImagePart[]
  meta: string | null; // JSON, shape depends on type
  sessionRules: string | null; // JSON PermissionScope object
  autoStart: number; // 0 or 1 (boolean stored as integer)
  archivedAt: string | null;
  sortOrder: number;
  createdAt: Generated<string>;
  updatedAt: string;
}

export type TaskStepRow = Selectable<TaskStepTable>;
export type NewTaskStepRow = Insertable<TaskStepTable>;
export type UpdateTaskStepRow = Updateable<TaskStepTable>;

// Kysely-specific types for database operations
export type TokenRow = Selectable<TokenTable>;
export type NewTokenRow = Insertable<TokenTable>;
export type UpdateTokenRow = Updateable<TokenTable>;

export type ProviderRow = Selectable<ProviderTable>;
export type NewProviderRow = Insertable<ProviderTable>;
export type UpdateProviderRow = Updateable<ProviderTable>;

export type ProjectRow = Selectable<ProjectTable>;
export type NewProjectRow = Insertable<ProjectTable>;
export type UpdateProjectRow = Updateable<ProjectTable>;

export type TaskRow = Selectable<TaskTable>;
export type NewTaskRow = Insertable<TaskTable>;
export type UpdateTaskRow = Updateable<TaskTable>;

export type AgentMessageRow = Selectable<AgentMessageTable>;
export type NewAgentMessageRow = Insertable<AgentMessageTable>;

export type RawMessageRow = Selectable<RawMessageTable>;
export type NewRawMessageRow = Insertable<RawMessageTable>;

export interface SettingsTable {
  key: string;
  value: string;
  updatedAt: string;
}

export type SettingsRow = Selectable<SettingsTable>;
export type NewSettingsRow = Insertable<SettingsTable>;
export type UpdateSettingsRow = Updateable<SettingsTable>;

export interface ProjectCommandTable {
  id: Generated<string>;
  projectId: string;
  name: string | null;
  command: string;
  ports: string; // JSON array stored as text
  portConflictStrategy: string;
  portOverrideProvider: string;
  portOverrideEnvVar: string | null;
  portOverrideArgs: string | null;
  envVars: string; // JSON array stored as text
  confirmBeforeRun: Generated<number>; // 0 or 1
  confirmMessage: string | null;
  isFavorite: Generated<number>; // 0 or 1
  isHidden: Generated<number>; // 0 or 1
  sortOrder: Generated<number>;
  createdAt: Generated<string>;
}

export type ProjectEnvVarRow = Selectable<ProjectEnvVarTable>;
export type NewProjectEnvVarRow = Insertable<ProjectEnvVarTable>;
export type UpdateProjectEnvVarRow = Updateable<ProjectEnvVarTable>;

export type ProjectCommandRow = Selectable<ProjectCommandTable>;
export type NewProjectCommandRow = Insertable<ProjectCommandTable>;
export type UpdateProjectCommandRow = Updateable<ProjectCommandTable>;

export interface ProjectCommandGroupTable {
  id: Generated<string>;
  projectId: string;
  name: string;
  /** JSON ProjectCommandGroupStage[] — source of truth for order + membership. */
  stages: Generated<string>;
  /** JSON string array — flattened membership derived from `stages` on write. */
  commandIds: string;
  /** Pinned to the running commands overlay's Favorites section. */
  isFavorite: Generated<number>;
  sortOrder: Generated<number>;
  createdAt: Generated<string>;
}

export type ProjectCommandGroupRow = Selectable<ProjectCommandGroupTable>;
export type NewProjectCommandGroupRow = Insertable<ProjectCommandGroupTable>;
export type UpdateProjectCommandGroupRow = Updateable<ProjectCommandGroupTable>;

export interface McpTemplateTable {
  id: Generated<string>;
  name: string;
  commandTemplate: string;
  variables: string; // JSON
  installOnCreateWorktree: number; // boolean as 0/1
  presetId: string | null;
  createdAt: Generated<string>;
  updatedAt: string;
}

export interface ProjectMcpOverrideTable {
  projectId: string;
  mcpTemplateId: string;
  enabled: number; // boolean as 0/1
}

export type McpTemplateRow = Selectable<McpTemplateTable>;
export type NewMcpTemplateRow = Insertable<McpTemplateTable>;
export type UpdateMcpTemplateRow = Updateable<McpTemplateTable>;

export type ProjectMcpOverrideRow = Selectable<ProjectMcpOverrideTable>;
export type NewProjectMcpOverrideRow = Insertable<ProjectMcpOverrideTable>;

export interface GlobalMcpServerTable {
  id: Generated<string>;
  name: string;
  normalizedName: string;
  transportType: string;
  command: string | null;
  args: string; // JSON array
  env: string; // JSON object
  envManaged: number;
  url: string | null;
  enabledBackends: string; // JSON array of AgentBackendType
  backendStates: string; // JSON map of backend ownership and native entries
  createdAt: Generated<string>;
  updatedAt: string;
}

export type GlobalMcpServerRow = Selectable<GlobalMcpServerTable>;
export type NewGlobalMcpServerRow = Insertable<GlobalMcpServerTable>;
export type UpdateGlobalMcpServerRow = Updateable<GlobalMcpServerTable>;

export interface TaskSummaryTable {
  id: Generated<string>;
  taskId: string;
  commitHash: string;
  summary: string; // JSON containing "What I Did" and "Key Decisions"
  annotations: string; // JSON containing file/line annotations
  createdAt: Generated<string>;
}

export type TaskSummaryRow = Selectable<TaskSummaryTable>;
export type NewTaskSummaryRow = Insertable<TaskSummaryTable>;
export type UpdateTaskSummaryRow = Updateable<TaskSummaryTable>;

export interface ProjectTodoTable {
  id: Generated<string>;
  projectId: string;
  content: string;
  sortOrder: number;
  createdAt: Generated<string>;
}

export type ProjectTodoRow = Selectable<ProjectTodoTable>;
export type NewProjectTodoRow = Insertable<ProjectTodoTable>;
export type UpdateProjectTodoRow = Updateable<ProjectTodoTable>;

export interface CompletionUsageTable {
  date: string;
  promptTokens: number;
  completionTokens: number;
  requests: number;
}

export type CompletionUsageRow = Selectable<CompletionUsageTable>;

export interface FeedNoteTable {
  id: Generated<string>;
  content: string;
  completedAt: string | null;
  sortOrder: number;
  createdAt: Generated<string>;
  updatedAt: string;
}

export type FeedNoteRow = Selectable<FeedNoteTable>;
export type NewFeedNoteRow = Insertable<FeedNoteTable>;
export type UpdateFeedNoteRow = Updateable<FeedNoteTable>;

export interface PrViewSnapshotTable {
  id: Generated<string>;
  projectId: string;
  pullRequestId: string;
  lastViewedAt: string;
  lastCommitDate: string | null;
  lastThreadActivityDate: string | null;
  activeThreadCount: number;
}

export type PrViewSnapshotRow = Selectable<PrViewSnapshotTable>;

export interface NotificationTable {
  id: Generated<string>;
  projectId: string | null;
  type: string;
  title: string;
  body: string;
  sourceUrl: string | null;
  read: number;
  meta: string | null;
  createdAt: Generated<string>;
}

export type NotificationRow = Selectable<NotificationTable>;
export type NewNotificationRow = Insertable<NotificationTable>;
export type UpdateNotificationRow = Updateable<NotificationTable>;

export interface TrackedPipelineTable {
  id: Generated<string>;
  projectId: string;
  azurePipelineId: number;
  kind: string;
  name: string;
  sortOrder: number;
  enabled: number;
  visible: Generated<number>;
  lastCheckedRunId: number | null;
  createdAt: Generated<string>;
}

export type TrackedPipelineRow = Selectable<TrackedPipelineTable>;
export type NewTrackedPipelineRow = Insertable<TrackedPipelineTable>;
export type UpdateTrackedPipelineRow = Updateable<TrackedPipelineTable>;

export interface UsageSnapshotTable {
  id: Generated<string>;
  provider: string;
  limitKey: string;
  utilization: number;
  resetsAt: string;
  recordedAt: string;
}

export type UsageSnapshotRow = Selectable<UsageSnapshotTable>;
export type NewUsageSnapshotRow = Insertable<UsageSnapshotTable>;

export interface AiUsageEventTable {
  id: Generated<string>;
  createdAt: string;
  sourceId: string | null;
  feature: AiUsageFeature;
  projectId: string | null;
  taskId: string | null;
  stepId: string | null;
  taskName: string | null;
  projectName: string | null;
  backend: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  providerCostUsd: number | null;
  providerApiCostUsd: number | null;
  pricingStatus: AiUsagePricingStatus;
  pricingVersion: string;
}

export type AiUsageEventRow = Selectable<AiUsageEventTable>;
export type NewAiUsageEventRow = Insertable<AiUsageEventTable>;

export interface AiUsageTaskTotalTable {
  taskId: string;
  projectId: string;
  taskName: string | null;
  projectName: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  providerCostUsd: number;
  providerApiCostUsd: number;
  requests: number;
  updatedAt: string;
}

export type AiUsageTaskTotalRow = Selectable<AiUsageTaskTotalTable>;
export type NewAiUsageTaskTotalRow = Insertable<AiUsageTaskTotalTable>;

export interface AiUsageDailyTotalTable {
  date: string;
  feature: AiUsageFeature;
  backend: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  providerCostUsd: number;
  providerApiCostUsd: number;
  requests: number;
  updatedAt: string;
}

export type AiUsageDailyTotalRow = Selectable<AiUsageDailyTotalTable>;
export type NewAiUsageDailyTotalRow = Insertable<AiUsageDailyTotalTable>;

export interface WorkActivityEventTable {
  id: Generated<string>;
  occurredAt: string;
  type: string;
  projectId: string | null;
  projectName: string | null;
  providerId: string | null;
  azureOrgId: string | null;
  azureProjectId: string | null;
  repoId: string | null;
  taskId: string | null;
  taskTitle: string | null;
  stepId: string | null;
  promptSnippet: string | null;
  promptLength: number | null;
  workItemIdsJson: string;
  workItemsJson: string;
  pullRequestJson: string | null;
  metadataJson: string;
}

export type WorkActivityEventRow = Selectable<WorkActivityEventTable>;
export type NewWorkActivityEventRow = Insertable<WorkActivityEventTable>;

export interface WorkItemSummaryTable {
  id: Generated<string>;
  providerId: string;
  workItemId: number;
  content: string;
  sourceHash: string;
  sourceChangedDate: string | null;
  sourceLatestCommentId: number | null;
  sourceCommentCount: number;
  generatedAt: string;
  updatedAt: string;
}

export type WorkItemSummaryRow = Selectable<WorkItemSummaryTable>;
export type NewWorkItemSummaryRow = Insertable<WorkItemSummaryTable>;
export type UpdateWorkItemSummaryRow = Updateable<WorkItemSummaryTable>;

/**
 * Remembers which task last ran a mobile preview on a given device, so the
 * device rail can show a task association even when nothing is streaming.
 * `deviceKey` is `${platform}:${deviceId}` — one row per device.
 */
export interface MobilePreviewDeviceUsageTable {
  deviceKey: string;
  platform: MobilePlatform;
  deviceId: string;
  taskId: string;
  lastUsedAt: string;
}

export type MobilePreviewDeviceUsageRow =
  Selectable<MobilePreviewDeviceUsageTable>;
export type NewMobilePreviewDeviceUsageRow =
  Insertable<MobilePreviewDeviceUsageTable>;
export type UpdateMobilePreviewDeviceUsageRow =
  Updateable<MobilePreviewDeviceUsageTable>;

export interface MobileBuildArtifactTable {
  id: string;
  name: string | null;
  repositoryPath: string | null;
  platform: string;
  packageId: string;
  appPath: string;
  fingerprint: string;
  buildCommand: string;
  artifactKind: string;
  artifactPath: string;
  sizeBytes: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export type MobileBuildArtifactRow = Selectable<MobileBuildArtifactTable>;
export type NewMobileBuildArtifactRow = Insertable<MobileBuildArtifactTable>;
