import type {
  AddGitHubSourceParams,
  InstallSourceItemsParams,
  SourceView,
  UpdateSourceInstallParams,
} from '@shared/source-management-types';
import type { AgentBackendType, PromptPart } from '@shared/agent-backend-types';
import type {
  MobileBuildArtifact,
  MobileBuildStoreBuildParams,
  MobileBuildStoreDeleteParams,
  MobileBuildStoreInstallParams,
  MobileBuildStoreListParams,
  MobileBuildStoreRenameParams,
  MobileBuildStoreStoreParams,
} from '@shared/mobile-build-store';
import type {
  AgentBackgroundTask,
  AgentQuestion,
  PermissionResponse,
  QuestionResponse,
} from '@shared/agent-types';
import type {
  AgentMemoryCaptureWarning,
  AgentMemoryDashboard,
  AgentMemoryExtractionRun,
  AgentMemoryFollowUpCapture,
  AgentMemoryPromptCapture,
  AgentMemoryQueuedPromptCapture,
} from '@shared/agent-memory-types';
import type {
  AgentMigrationExecuteResult,
  AgentMigrationPreviewResult,
  ManagedAgent,
} from '@shared/agent-management-types';
import type {
  AiUsageDashboard,
  AiUsageDashboardParams,
  AiUsageTaskUsage,
} from '@shared/ai-usage-types';
import type {
  AppNotification,
  TaskNotificationTarget,
} from '@shared/notification-types';
import type {
  AppSettings,
  BranchInfo,
  DetectedProjectLogo,
  InteractionMode,
  NewProject,
  NewProjectEnvVar,
  NewProvider,
  NewTask,
  NewTaskStep,
  NewToken,
  Project,
  ProjectCommitDetail,
  ProjectCommitFileContent,
  ProjectEnvVar,
  ProjectFeatureMap,
  ProjectGitGraphRow,
  ProjectGitLogFilter,
  ProjectGitStatus,
  ProjectLogoHistoryItem,
  ProjectTodo,
  ProjectWorkingTreeFile,
  Provider,
  PrWorkspaceResolutionResult,
  Task,
  TaskStep,
  ThinkingEffort,
  Token,
  UpdateProject,
  UpdateProjectEnvVar,
  UpdateProvider,
  UpdateTask,
  UpdateTaskStep,
  UpdateToken,
} from '@shared/types';
import type {
  AzureBuildDefinitionDetail,
  AzureBuildDetail,
  AzureBuildRun,
  AzureBuildTimeline,
  AzureGitRef,
  AzureRelease,
  AzureReleaseDetail,
  GetYamlParametersIpcParams,
  QueueBuildIpcParams,
  TrackedPipeline,
  YamlPipelineParameter,
} from '@shared/pipeline-types';
import type {
  AzureDevOpsBranchDivergence,
  AzureDevOpsComment,
  AzureDevOpsCommentThread,
  AzureDevOpsCommit,
  AzureDevOpsFileChange,
  AzureDevOpsIdentity,
  AzureDevOpsPolicyEvaluation,
  AzureDevOpsPullRequest,
  AzureDevOpsPullRequestDetails,
  AzureDevOpsPullRequestTag,
} from '@shared/azure-devops-types';
import type {
  AzureFieldRefName,
  WorkItemFieldMetadata,
  WorkItemFieldValue,
} from '@shared/work-item-field-types';
import type { CacheEvent, CacheSubscriptionUpdate } from '@shared/cache-events';
import type {
  CleanupUnusedWorktreesResult,
  UnusedWorktreeScanResult,
} from '@shared/worktree-cleanup-types';
import type {
  DiscoveredMcpVariant,
  GlobalMcpDiscoveryResult,
  GlobalMcpServer,
  NewGlobalMcpServer,
  UpdateGlobalMcpServer,
} from '@shared/global-mcp-types';
import type { FeedItem, FeedNote, ProjectPriority } from '@shared/feed-types';
import type {
  GlobalPrompt,
  GlobalPromptResponse,
} from '@shared/global-prompt-types';
import type {
  LegacySkillMigrationExecuteResult,
  LegacySkillMigrationPreviewResult,
  ManagedSkill,
  RegistrySearchResult,
  RegistrySkillContent,
  Skill,
  SkillScope,
} from '@shared/skill-types';
import type {
  McpPreset,
  McpServerTemplate,
  NewMcpServerTemplate,
  NewProjectMcpOverride,
  ProjectMcpOverride,
  UnifiedMcpServer,
  UpdateMcpServerTemplate,
} from '@shared/mcp-types';
import type {
  MobileColorScheme,
  MobilePlatform,
  MobilePreviewAndroidAppRestartParams,
  MobilePreviewAndroidAppRestartResult,
  MobilePreviewAndroidAppStatus,
  MobilePreviewAndroidAppStatusParams,
  MobilePreviewAndroidCreateDeviceParams,
  MobilePreviewAndroidDeviceProfile,
  MobilePreviewAndroidInstallSystemImageParams,
  MobilePreviewAndroidSystemImage,
  MobilePreviewAndroidToolStatus,
  MobilePreviewAttachSessionParams,
  MobilePreviewBootDeviceParams,
  MobilePreviewBootDeviceResult,
  MobilePreviewCaptureScreenshotParams,
  MobilePreviewCaptureScreenshotResult,
  MobilePreviewDetachSessionParams,
  MobilePreviewDevice,
  MobilePreviewDeviceAssignment,
  MobilePreviewExpoLaunchParams,
  MobilePreviewExpoLaunchResult,
  MobilePreviewForwardPortParams,
  MobilePreviewFrameEvent,
  MobilePreviewInputEvent,
  MobilePreviewIosAppRequestParams,
  MobilePreviewIosAppRestartResult,
  MobilePreviewIosAppStatus,
  MobilePreviewIosAppStatusCancelParams,
  MobilePreviewIosAppStatusRequestParams,
  MobilePreviewIosCreateDeviceParams,
  MobilePreviewIosDeviceType,
  MobilePreviewIosRenameDeviceParams,
  MobilePreviewIosRuntime,
  MobilePreviewIosToolStatus,
  MobilePreviewListMetroPeersParams,
  MobilePreviewListSessionsParams,
  MobilePreviewNativeLogEvent,
  MobilePreviewNativeLogSession,
  MobilePreviewNativeLogSessionEvent,
  MobilePreviewNativeLogStartParams,
  MobilePreviewOpenDeeplinkParams,
  MobilePreviewOpenDevMenuParams,
  MobilePreviewReloadExpoParams,
  MobilePreviewReloadExpoResult,
  MobilePreviewSession,
  MobilePreviewSessionEvent,
  MobilePreviewSetTextSizeParams,
  MobilePreviewStartParams,
  MobilePreviewWaitForMetroClientParams,
  MobileRotationDirection,
  ReactNativeDevToolsEmbeddedBoundsParams,
  ReactNativeDevToolsEmbeddedCloseParams,
  ReactNativeDevToolsEmbeddedOpenParams,
  ReactNativeDevToolsEmbeddedReloadParams,
  ReactNativeDevToolsEmbeddedVisibilityParams,
  ReactNativeDevToolsOpenParams,
  ReactNativeDevToolsResolveParams,
  ReactNativeDevToolsResolveResult,
} from '@shared/mobile-simulator-types';
import type {
  NewProjectCommand,
  NewProjectCommandGroup,
  PackageScriptsResult,
  PortsInUseErrorData,
  ProjectCommand,
  ProjectCommandGroup,
  ProjectSuggestions,
  RunCommandConfigItem,
  RunCommandGroupAbortEvent,
  RunStatus,
  StartAdHocRunCommandParams,
  StartPrCommandParams,
  StartPrCommandResult,
  UpdateProjectCommand,
  UpdateProjectCommandGroup,
} from '@shared/run-command-types';
import type {
  NewWorkActivityEvent,
  WorkActivityEvent,
  WorkActivityWeekParams,
} from '@shared/work-activity-types';
import type {
  NormalizedEntry,
  NormalizedPermissionRequest,
} from '@shared/normalized-message-v2';
import type {
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSnapshot,
} from '@shared/terminal-types';
import type {
  TimesheetAction,
  TimesheetAdapterCapability,
  TimesheetAuthStatus,
  TimesheetAxisLookupRequest,
  TimesheetAxisLookupResult,
  TimesheetDraftParams,
  TimesheetDraftResult,
  TimesheetDryRunResult,
  TimesheetEditorModel,
  TimesheetEntryInput,
  TimesheetProviderType,
  TimesheetRowDeletion,
  TimesheetRowUpdate,
  TimesheetSaveResult,
  TimesheetSheetSummary,
  TimesheetSyncParams,
  TimesheetSyncResult,
} from '@shared/timesheet-types';
import type { UsageProviderMap, UsageSnapshot } from '@shared/usage-types';
import type {
  WorkItemSummary,
  WorkItemSummaryRequest,
} from '@shared/work-item-summary-types';
import type { AgentResourceSnapshot } from '@shared/agent-resource-types';
import type { AgentUIEvent } from '@shared/agent-ui-events';
import type { CreateWorkItemVerificationNoteParams } from '@shared/work-item-verification-note-types';
import type { DebugLogEntry } from '@shared/debug-log-types';
import type { DetectedAzureRemote } from '@shared/azure-remote-utils';
import type { FoldRange } from '@shared/fold-types';
import type { GitCloneProtocol } from '@shared/git-url-utils';
import type { UpcomingMeeting } from '@shared/calendar-types';



export type {
  AzureDevOpsPullRequest,
  AzureDevOpsPullRequestDetails,
  AzureDevOpsBranchDivergence,
  AzureDevOpsCommit,
  AzureDevOpsFileChange,
  AzureDevOpsCommentThread,
  AzureDevOpsComment,
  AzureDevOpsPolicyEvaluation,
  AzureDevOpsPullRequestTag,
};

export interface PackageJson {
  name?: string;
}

export interface WorktreeDiffFile {
  path: string;
  originalPath?: string;
  status: 'added' | 'modified' | 'deleted';
  additions: number;
  deletions: number;
}

export interface WorktreeDiffResult {
  files: WorktreeDiffFile[];
  worktreeDeleted?: boolean;
}

export interface WorktreeCommit {
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  date: string;
}

export interface WorktreeFileContent {
  oldContent: string | null;
  newContent: string | null;
  isBinary: boolean;
  oldImageDataUrl?: string | null;
  newImageDataUrl?: string | null;
  /** Raw base64 bytes of a spreadsheet file, parsed client-side. */
  oldSpreadsheetBase64?: string | null;
  newSpreadsheetBase64?: string | null;
  spreadsheetTooLarge?: boolean;
}

export interface DetectedProject {
  path: string;
  name: string;
  displayPath: string;
  sources: ('claude-code' | 'opencode' | 'codex' | 'vibe')[];
}

// Task Summary types
export interface TaskSummaryContent {
  whatIDid: string;
  keyDecisions: string;
}

export interface FileAnnotation {
  filePath: string;
  lineNumber: number;
  explanation: string;
}

export interface TaskSummary {
  id: string;
  taskId: string;
  commitHash: string;
  summary: TaskSummaryContent;
  annotations: FileAnnotation[];
  createdAt: string;
}

export interface NonExistentClaudeProject {
  path: string;
  folderName: string;
  source: 'json' | 'folder' | 'both';
}

export interface ClaudeProjectsScanResult {
  projects: NonExistentClaudeProject[];
  contentHash: string;
}

export interface ClaudeProjectsCleanupResult {
  success: boolean;
  removedCount: number;
  error?: string;
}

export type {
  CleanupUnusedWorktreesResult,
  UnusedWorktreeInfo,
  UnusedWorktreeScanResult,
} from '@shared/worktree-cleanup-types';

export interface AzureDevOpsOrganization {
  id: string;
  name: string;
  url: string;
}

export interface AzureDevOpsUser {
  id: string;
  displayName: string;
  emailAddress: string;
  identityId?: string;
}

export interface ProviderProject {
  id: string;
  name: string;
  url: string;
}

export interface ProviderRepo {
  id: string;
  name: string;
  url: string;
  projectId: string;
}

export interface ProviderDetails {
  projects: Array<{
    project: ProviderProject;
    repos: ProviderRepo[];
  }>;
}

export interface TestStep {
  action: string;
  expectedResult: string;
}

export interface AzureDevOpsWorkItem {
  id: number;
  url: string;
  fields: Record<AzureFieldRefName, WorkItemFieldValue>;
  testSteps?: TestStep[];
  parentId?: number;
  childIds?: number[];
  relatedWorkItemIds?: number[];
  linkedPrs?: Array<{ prId: number; projectId: string; repoId: string }>;
  relatedTestCaseIds?: number[];
  attachments?: Array<{ name: string; url: string }>;
  /**
   * Set when Azure rejected one or more configured extra refNames and the
   * service retried without them (design failure mode F3). Carried per item
   * rather than on the array, because structured clone drops an array's
   * non-index properties on the way through IPC.
   */
  partialFieldFailure?: AzureFieldRefName[];
}

export interface AzureDevOpsPullRequestStatus {
  key: string;
  status: 'active' | 'completed' | 'abandoned';
  url: string;
  isDraft: boolean;
  mergeStatus?: 'succeeded' | 'conflicts' | 'failure' | 'notSet';
}

export interface AzureDevOpsWorkItemState {
  name: string;
  color?: string;
  category?: string;
}

export interface AzureDevOpsBoardColumn {
  id: string;
  name: string;
  columnType?: string;
  stateMappings: Record<string, string>;
  teamId?: string;
  boardId?: string;
}

export interface WorkItemComment {
  id: number;
  workItemId: number;
  text: string;
  rawText?: string;
  format?: 'html' | 'markdown';
  attachmentBaseUrl?: string;
  createdBy: string;
  createdDate: string;
  reactions?: WorkItemCommentReaction[];
}

export type WorkItemCommentReactionType =
  | 'like'
  | 'dislike'
  | 'heart'
  | 'hooray'
  | 'smile'
  | 'confused';

export interface WorkItemCommentReaction {
  type: WorkItemCommentReactionType;
  count: number;
  isCurrentUserEngaged: boolean;
}

export interface WorkItemHistoryEntry {
  id: number;
  revisedBy: string;
  revisedDate: string;
  fields: Array<{
    name: string;
    oldValue?: string;
    newValue?: string;
  }>;
}

export interface AzureDevOpsIteration {
  id: string;
  name: string;
  path: string;
  startDate: string | null;
  finishDate: string | null;
  isCurrent: boolean;
}

export interface CloneRepositoryParams {
  orgName: string;
  projectName: string;
  repoName: string;
  targetPath: string;
}

export interface CloneRepositoryResult {
  success: boolean;
  error?: string;
}

export interface WorktreeStatus {
  hasUncommittedChanges: boolean;
  hasStagedChanges: boolean;
  hasUnstagedChanges: boolean;
  hasUnpushedCommits: boolean;
  currentBranch: string | null;
  worktreeDeleted?: boolean;
}

export interface WorktreeLocalChanges {
  staged: WorktreeDiffFile[];
  unstaged: WorktreeDiffFile[];
  worktreeDeleted?: boolean;
}

export interface MergeWorktreeResult {
  success: boolean;
  error?: string;
}

export interface QueryTableParams {
  table: string;
  search?: string;
  limit: number;
  offset: number;
}

export interface QueryTableResult {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
}

export interface DebugDatabaseSizeResult {
  bytes: number;
  reclaimableBytes: number;
  tables: { name: string; bytes: number }[];
}

export interface OldCompletedTasksCountResult {
  count: number;
}

export interface DeleteOldCompletedTasksResult {
  deletedCount: number;
}

export type TaskWithProject = Task & {
  projectName?: string;
  projectColor?: string;
  projectPriority?: ProjectPriority;
  projectLogoPath?: string | null;
  workItemId?: string | null;
  workItemUrl?: string | null;
};

export interface CompletedTasksResult {
  tasks: TaskWithProject[];
  total: number;
}

export interface DebugMessageWithRawData {
  messageIndex: number;
  rawData: unknown | null;
  rawFormat: string | null;
  backendSessionId: string | null;
  normalizedData: unknown | null;
  createdAt: string;
}

export type AgentEventCallback<T> = (event: T) => void;
export type UnsubscribeFn = () => void;

export type DesktopNotificationStatus = {
  supported: boolean;
  permission: 'default' | 'denied' | 'granted' | 'unknown';
  canOpenSettings: boolean;
};

export type CopilotDeviceCode = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete?: string;
  expiresIn: number;
  interval: number;
};

export interface Api {
  platform: typeof process.platform;
  windowState: {
    getIsFullscreen: () => Promise<boolean>;
    onFullscreenChange: (
      callback: AgentEventCallback<boolean>,
    ) => UnsubscribeFn;
  };
  cache: {
    setSubscriptions: (update: CacheSubscriptionUpdate) => Promise<void>;
    onEvent: (callback: (event: CacheEvent) => void) => UnsubscribeFn;
  };
  projects: {
    findAll: () => Promise<Project[]>;
    listEnvVars: (projectId: string) => Promise<ProjectEnvVar[]>;
    createEnvVar: (data: NewProjectEnvVar) => Promise<ProjectEnvVar>;
    updateEnvVar: (
      id: string,
      data: UpdateProjectEnvVar,
    ) => Promise<ProjectEnvVar>;
    deleteEnvVar: (id: string) => Promise<void>;
    isSecretStorageAvailable: () => Promise<boolean>;
    findById: (id: string) => Promise<Project | undefined>;
    /**
     * Effective model policy for a project: the committed
     * `.jean-claude/model-policy.json` when present (wholesale), else the
     * `modelPolicy` column, else `{ mode: 'inherit' }`.
     */
    getEffectivePolicy: (
      projectId: string,
    ) => Promise<
      import('@shared/model-profiles').EffectiveProjectModelPolicy
    >;
    /**
     * Write the project-level model policy. Separate from `update` because
     * `UpdateProject` spreads straight into Kysely and cannot carry an object
     * column; the repository serializes this one.
     */
    setModelPolicy: (
      projectId: string,
      policy: import('@shared/model-profiles').ProjectModelPolicy,
    ) => Promise<Project>;
    create: (data: NewProject) => Promise<Project>;
    update: (id: string, data: UpdateProject) => Promise<Project>;
    detectMobilePreview: (projectId: string) => Promise<Project>;
    detectAzureRemote: (
      projectPath: string,
    ) => Promise<DetectedAzureRemote | null>;
    uploadLogo: (projectId: string, sourcePath: string) => Promise<Project>;
    generateLogo: (
      projectId: string,
      customPrompt?: string,
    ) => Promise<Project>;
    listGeneratedLogos: (
      projectId: string,
    ) => Promise<ProjectLogoHistoryItem[]>;
    selectGeneratedLogo: (
      projectId: string,
      logoId: string,
    ) => Promise<Project>;
    deleteGeneratedLogo: (projectId: string, logoId: string) => Promise<void>;
    regenerateSummary: (projectId: string) => Promise<Project>;
    getFeatureMap: (projectId: string) => Promise<ProjectFeatureMap | null>;
    createFeatureMapTask: (projectId: string) => Promise<Task>;
    getFeatureMapDraftDiff: (stepId: string) => Promise<{
      path: string;
      status: 'added' | 'modified';
      oldContent: string;
      newContent: string;
    }>;
    saveFeatureMapFromTask: (stepId: string) => Promise<ProjectFeatureMap>;
    removeLogo: (projectId: string) => Promise<Project>;
    delete: (id: string) => Promise<void>;
    deleteWorktreesFolder: (projectId: string) => Promise<void>;
    reorder: (orderedIds: string[]) => Promise<Project[]>;
    getBranches: (projectId: string) => Promise<BranchInfo[]>;
    getBranchesForPath: (projectPath: string) => Promise<BranchInfo[]>;
    getCurrentBranch: (projectId: string) => Promise<string>;
    isGitRepository: (projectId: string) => Promise<boolean>;
    /** Git operations scoped to the project's main repository (not a worktree). */
    git: {
      getStatus: (projectId: string) => Promise<ProjectGitStatus>;
      getGraph: (
        projectId: string,
        limit?: number,
        /** Commits to skip before the window, for paging older history. */
        skip?: number,
        /** Resolved by git, so search covers the whole repo and not just what is loaded. */
        filter?: ProjectGitLogFilter,
      ) => Promise<ProjectGitGraphRow[]>;
      /**
       * Reachable commits, for the history pane's load progress — or matching
       * commits when a filter is passed, so the search count is honest.
       */
      getCommitCount: (
        projectId: string,
        filter?: ProjectGitLogFilter,
      ) => Promise<number>;
      /** A commit's metadata plus the files it touched. Null when unknown. */
      getCommitDetail: (
        projectId: string,
        commitHash: string,
      ) => Promise<ProjectCommitDetail | null>;
      /** Both sides of one file in a commit, for the diff viewer. */
      getCommitFileContent: (
        projectId: string,
        commitHash: string,
        filePath: string,
      ) => Promise<ProjectCommitFileContent>;
      /** Changed paths behind the status counts. Fetched lazily, not polled. */
      getWorkingTreeFiles: (
        projectId: string,
      ) => Promise<ProjectWorkingTreeFile[]>;
      /** `interactive` allows credential prompts; omit it for background refreshes. */
      fetch: (projectId: string, interactive?: boolean) => Promise<void>;
      push: (projectId: string) => Promise<void>;
      pull: (projectId: string) => Promise<void>;
      checkoutBranch: (projectId: string, branchName: string) => Promise<void>;
      /**
       * `git init` when needed, then seed a README and make the first commit.
       * Safe to call on a repo that already has commits — it is a no-op there.
       */
      init: (projectId: string) => Promise<void>;
    };
    getCommitIgnore: (projectId: string) => Promise<string>;
    updateCommitIgnore: (projectId: string, content: string) => Promise<void>;
    getDetected: () => Promise<DetectedProject[]>;
    detectLogos: (projectPath: string) => Promise<DetectedProjectLogo[]>;
    getSkills: (
      projectId: string,
      backendType?: AgentBackendType | null,
    ) => Promise<Skill[]>;
  };
  agentMemory: {
    getDashboard: (params: {
      projectId?: string;
      evidencePage?: number;
      extractionRunPage?: number;
      pageSize?: number;
    }) => Promise<AgentMemoryDashboard>;
    extractNow: (
      projectId: string,
    ) => Promise<{ processed: boolean; run: AgentMemoryExtractionRun | null }>;
    retryRun: (params: {
      projectId?: string;
      runId: string;
      scope: 'project' | 'global';
    }) => Promise<{ processed: boolean; run: AgentMemoryExtractionRun | null }>;
    onCaptureWarning: (
      callback: (warning: AgentMemoryCaptureWarning) => void,
    ) => UnsubscribeFn;
  };
  tasks: {
    focused: (taskId: string) => void;
    findAll: () => Promise<Task[]>;
    findByProjectId: (projectId: string) => Promise<Task[]>;
    findAllActive: () => Promise<TaskWithProject[]>;
    findAllCompleted: (params: {
      limit: number;
      offset: number;
    }) => Promise<CompletedTasksResult>;
    findById: (id: string) => Promise<Task | undefined>;
    create: (
      data: NewTask & {
        interactionMode?: InteractionMode | null;
        modelPreference?: string | null;
        thinkingEffort?: ThinkingEffort | null;
        agentBackend?: AgentBackendType | null;
        agentMemoryPrompt?: string;
      },
    ) => Promise<Task>;
    createWithWorktree: (
      data: NewTask & {
        useWorktree: boolean;
        useExistingBranch?: boolean;
        sourceBranch?: string | null;
        autoStart?: boolean;
        interactionMode?: InteractionMode | null;
        modelPreference?: string | null;
        thinkingEffort?: ThinkingEffort | null;
        agentBackend?: AgentBackendType | null;
        agentMemoryPrompt?: string;
      },
    ) => Promise<Task>;
    update: (id: string, data: UpdateTask) => Promise<Task>;
    updatePendingMessage: (
      id: string,
      pendingMessage: string | null,
    ) => Promise<Task>;
    setSourceBranch: (params: {
      taskId: string;
      sourceBranch: string;
    }) => Promise<Task>;
    setBranchName: (params: {
      taskId: string;
      branchName: string;
    }) => Promise<Task>;
    delete: (
      id: string,
      options?: { deleteWorktree?: boolean },
    ) => Promise<void>;
    deletePrWorkspaceTask: (params: {
      taskId: string;
    }) => Promise<PrWorkspaceResolutionResult>;
    deleteAllPrWorkspaces: (params: {
      projectId: string;
      pullRequestId: number;
    }) => Promise<PrWorkspaceResolutionResult>;
    toggleUserCompleted: (id: string) => Promise<Task>;
    complete: (
      id: string,
      options: { cleanupWorktree?: boolean },
    ) => Promise<{
      task: Task;
    }>;
    clearUserCompleted: (id: string) => Promise<Task>;
    reorder: (
      projectId: string,
      activeIds: string[],
      completedIds: string[],
    ) => Promise<Task[]>;
    worktree: {
      getDiff: (taskId: string) => Promise<WorktreeDiffResult>;
      getLocalChanges: (taskId: string) => Promise<WorktreeLocalChanges>;
      getCommits: (taskId: string) => Promise<WorktreeCommit[]>;
      getCommitDiff: (
        taskId: string,
        commitHash: string,
      ) => Promise<WorktreeDiffFile[]>;
      getCommitFileContent: (
        taskId: string,
        commitHash: string,
        filePath: string,
        status: 'added' | 'modified' | 'deleted',
      ) => Promise<WorktreeFileContent>;
      getFileContent: (
        taskId: string,
        filePath: string,
        status: 'added' | 'modified' | 'deleted',
        originalPath?: string,
      ) => Promise<WorktreeFileContent>;
      getLocalFileContent: (
        taskId: string,
        filePath: string,
        status: 'added' | 'modified' | 'deleted',
        scope: 'staged' | 'unstaged',
        originalPath?: string,
      ) => Promise<WorktreeFileContent>;
      getStatus: (taskId: string) => Promise<WorktreeStatus>;
      commit: (
        taskId: string,
        params: { message?: string; stageAll: boolean },
      ) => Promise<void>;
      generateCommitMessage: (
        taskId: string,
        params: { stageAll: boolean },
      ) => Promise<string | undefined>;
      checkMergeConflicts: (
        taskId: string,
        params: { targetBranch: string },
      ) => Promise<{ hasConflicts: boolean; error?: string }>;
      merge: (
        taskId: string,
        params: {
          targetBranch: string;
          squash?: boolean;
          commitMessage?: string;
          commitAllUnstaged?: boolean;
        },
      ) => Promise<MergeWorktreeResult>;
      getBranches: (taskId: string) => Promise<BranchInfo[]>;
      pushBranch: (
        taskId: string,
        params?: { commitUnstaged?: boolean },
      ) => Promise<void>;
      pullBranch: (taskId: string) => Promise<void>;
      delete: (
        taskId: string,
        options?: { keepBranch?: boolean },
      ) => Promise<{ editorCloseWarning?: string }>;
    };
    summary: {
      get: (taskId: string) => Promise<TaskSummary | undefined>;
      generate: (taskId: string) => Promise<TaskSummary>;
    };
    /**
     * Generate a PR title/description from the worktree diff without creating
     * a PR. Rejects when the task has no diff context or no AI slot is set.
     */
    generatePrDescription: (params: {
      taskId: string;
    }) => Promise<{ title: string; description: string }>;
    createPullRequest: (params: {
      taskId: string;
      title: string;
      description: string;
      isDraft: boolean;
      deleteWorktree?: boolean;
      commitUnstaged?: boolean;
    }) => Promise<{ id: number; url: string; editorCloseWarning?: string }>;
    createPrReviewTask: (params: {
      projectId: string;
      pullRequestId: number;
    }) => Promise<Task>;
    startPrCommand: (params: StartPrCommandParams) => Promise<StartPrCommandResult>;
  };
  steps: {
    findByTaskId: (taskId: string) => Promise<TaskStep[]>;
    findById: (stepId: string) => Promise<TaskStep | undefined>;
    create: (
      data: NewTaskStep & {
        start?: boolean;
        agentMemoryCapture?: AgentMemoryPromptCapture & {
          contextStepId?: string | null;
        };
      },
    ) => Promise<TaskStep>;
    createPrReviewChatStep: (params: {
      taskId: string;
      pullRequestId: number;
      filePath: string;
      lineStart: number;
      lineEnd?: number;
      side?: 'old' | 'new';
      selectedText: string;
      question: string;
    }) => Promise<TaskStep>;
    continuePrReviewChatStep: (params: {
      stepId: string;
      question: string;
    }) => Promise<TaskStep>;
    update: (stepId: string, data: UpdateTaskStep) => Promise<TaskStep>;
    archive: (stepId: string) => Promise<TaskStep>;

    resolvePrompt: (stepId: string) => Promise<{
      resolvedPrompt: string;
      step: TaskStep;
      warnings: string[];
    }>;
    setMode: (stepId: string, mode: InteractionMode) => Promise<TaskStep>;
    setAutoAccept: (stepId: string, enabled: boolean) => Promise<boolean>;
    getAutoAccept: (stepId: string) => Promise<boolean>;
    submitPrReview: (stepId: string) => Promise<TaskStep>;
    addSessionAllowedTool: (params: {
      stepId: string;
      toolName: string;
      input: Record<string, unknown>;
    }) => Promise<TaskStep>;
    removeSessionAllowedTool: (params: {
      stepId: string;
      toolName: string;
      pattern?: string;
    }) => Promise<TaskStep>;
    allowForProject: (params: {
      stepId: string;
      toolName: string;
      input: Record<string, unknown>;
    }) => Promise<TaskStep>;
    allowForProjectWorktrees: (params: {
      stepId: string;
      toolName: string;
      input: Record<string, unknown>;
    }) => Promise<TaskStep>;
    allowGlobally: (params: {
      stepId: string;
      toolName: string;
      input: Record<string, unknown>;
    }) => Promise<TaskStep>;
  };
  providers: {
    findAll: () => Promise<Provider[]>;
    findById: (id: string) => Promise<Provider | undefined>;
    findByTokenId: (tokenId: string) => Promise<Provider[]>;
    create: (data: NewProvider) => Promise<Provider>;
    update: (id: string, data: UpdateProvider) => Promise<Provider>;
    delete: (id: string) => Promise<void>;
    getDetails: (providerId: string) => Promise<ProviderDetails>;
  };
  tokens: {
    findAll: () => Promise<Token[]>;
    findById: (id: string) => Promise<Token | undefined>;
    findByProviderType: (providerType: string) => Promise<Token[]>;
    create: (data: NewToken) => Promise<Token>;
    update: (id: string, data: UpdateToken) => Promise<Token>;
    delete: (id: string) => Promise<void>;
  };
  azureDevOps: {
    getOrganizations: (tokenId: string) => Promise<AzureDevOpsOrganization[]>;
    validateToken: (token: string) => Promise<AzureDevOpsOrganization[]>;
    getTokenExpiration: (tokenId: string) => Promise<string | null>;
    getCurrentUser: (providerId: string) => Promise<AzureDevOpsUser>;
    queryWorkItems: (params: {
      providerId: string;
      projectId: string;
      projectName: string;
      filters: {
        states?: string[];
        workItemTypes?: string[];
        excludeWorkItemTypes?: string[];
        searchText?: string;
          iterationPath?: string;
          iterationPaths?: string[];
          assignedTo?: string;
      };
      extraFieldRefNames?: AzureFieldRefName[];
    }) => Promise<AzureDevOpsWorkItem[]>;
    queryWorkItemOwners: (params: {
      providerId: string;
      projectName: string;
    }) => Promise<Array<{ displayName: string; value: string }>>;
    getWorkItemById: (params: {
      providerId: string;
      workItemId: number;
      extraFieldRefNames?: AzureFieldRefName[];
    }) => Promise<AzureDevOpsWorkItem | null>;
    getWorkItemsByIds: (params: {
      providerId: string;
      projectName: string;
      workItemIds: number[];
      extraFieldRefNames?: AzureFieldRefName[];
    }) => Promise<AzureDevOpsWorkItem[]>;
    getWorkItemTypeFields: (params: {
      providerId: string;
      azureProjectId: string;
    }) => Promise<WorkItemFieldMetadata[]>;
    getPullRequestStatuses: (params: {
      providerId: string;
      linkedPrs: Array<{ prId: number; projectId: string; repoId: string }>;
    }) => Promise<AzureDevOpsPullRequestStatus[]>;
    getWorkItemStates: (params: {
      providerId: string;
      projectName: string;
      workItemType: string;
    }) => Promise<AzureDevOpsWorkItemState[]>;
    getBoardColumns: (params: {
      providerId: string;
      projectId: string;
      projectName: string;
    }) => Promise<AzureDevOpsBoardColumn[]>;
    updateWorkItemState: (params: {
      providerId: string;
      workItemId: number;
      state: string;
    }) => Promise<void>;
    updateWorkItemField: (params: {
      providerId: string;
      workItemId: number;
      field: string;
      value: string | number | null;
    }) => Promise<void>;
    updateWorkItemBoardColumn: (params: {
      providerId: string;
      projectId: string;
      projectName: string;
      workItemId: number;
      column: string;
      teamId: string;
      boardId: string;
    }) => Promise<void>;
    getRelatedTestCases: (params: {
      providerId: string;
      projectName: string;
      workItemId: number;
    }) => Promise<AzureDevOpsWorkItem[]>;
    getWorkItemComments: (params: {
      providerId: string;
      projectName: string;
      workItemId: number;
    }) => Promise<WorkItemComment[]>;
    getWorkItemSummary: (
      params: WorkItemSummaryRequest,
    ) => Promise<WorkItemSummary | null>;
    generateWorkItemSummary: (
      params: WorkItemSummaryRequest,
    ) => Promise<WorkItemSummary>;
    getCachedWorkItemSummaries: (params: {
      providerId: string;
      workItemIds: number[];
    }) => Promise<WorkItemSummary[]>;
    getWorkItemHistory: (params: {
      providerId: string;
      projectName: string;
      workItemId: number;
    }) => Promise<WorkItemHistoryEntry[]>;
    addWorkItemComment: (params: {
      providerId: string;
      projectName: string;
      workItemId: number;
      text: string;
    }) => Promise<WorkItemComment>;
    updateWorkItemComment: (params: {
      providerId: string;
      projectName: string;
      workItemId: number;
      commentId: number;
      text: string;
    }) => Promise<WorkItemComment>;
    setWorkItemCommentReaction: (params: {
      providerId: string;
      projectName: string;
      workItemId: number;
      commentId: number;
      reactionType: WorkItemCommentReactionType;
      engaged: boolean;
    }) => Promise<void>;
    uploadWorkItemAttachment: (params: {
      providerId: string;
      projectName: string;
      workItemId?: number;
      filename: string;
      mimeType: string;
      base64: string;
    }) => Promise<{ url: string }>;
    getIterations: (params: {
      providerId: string;
      projectName: string;
    }) => Promise<AzureDevOpsIteration[]>;
    createPullRequest: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      sourceBranch: string;
      targetBranch: string;
      title: string;
      description: string;
      isDraft: boolean;
    }) => Promise<{ id: number; url: string }>;
    cloneRepository: (
      params: CloneRepositoryParams,
    ) => Promise<CloneRepositoryResult>;
    listPullRequests: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      status?: 'active' | 'completed' | 'abandoned' | 'all';
    }) => Promise<AzureDevOpsPullRequest[]>;
    getPullRequest: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsPullRequestDetails>;
    updatePullRequestTitle: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      title: string;
    }) => Promise<AzureDevOpsPullRequestDetails>;
    updatePullRequestDescription: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      description: string;
    }) => Promise<AzureDevOpsPullRequestDetails>;
    getPullRequestTags: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsPullRequestTag[]>;
    addPullRequestTag: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      name: string;
    }) => Promise<AzureDevOpsPullRequestTag>;
    removePullRequestTag: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      name: string;
    }) => Promise<void>;
    uploadPullRequestAttachment: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      fileName: string;
      mimeType: string;
      dataBase64: string;
    }) => Promise<{ url: string }>;
    getPullRequestCommits: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsCommit[]>;
    getPullRequestChanges: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsFileChange[]>;
    getPullRequestDivergence: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      sourceRefName?: string;
      targetRefName?: string;
    }) => Promise<AzureDevOpsBranchDivergence>;
    getCommitChanges: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      commitId: string;
    }) => Promise<AzureDevOpsFileChange[]>;
    getFileContentAtCommit: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      commitId: string;
      filePath: string;
      version: 'current' | 'parent';
    }) => Promise<string>;
    getPullRequestFileContent: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      filePath: string;
      version: 'base' | 'head';
    }) => Promise<string>;
    getPullRequestThreads: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsCommentThread[]>;
    getPullRequestWorkItems: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsWorkItem[]>;
    linkWorkItemToPr: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      workItemId: number;
    }) => Promise<void>;
    unlinkWorkItemFromPr: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      workItemId: number;
    }) => Promise<void>;
    addPullRequestComment: (params: {
      localProjectId?: string;
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      content: string;
    }) => Promise<AzureDevOpsCommentThread>;
    addPullRequestFileComment: (params: {
      localProjectId?: string;
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      filePath: string;
      line: number;
      lineEnd?: number;
      selectedLines?: string;
      content: string;
    }) => Promise<AzureDevOpsCommentThread>;
    addThreadReply: (params: {
      localProjectId?: string;
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      threadId: number;
      content: string;
    }) => Promise<AzureDevOpsComment>;
    updateThreadComment: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      threadId: number;
      commentId: number;
      content: string;
    }) => Promise<AzureDevOpsComment>;
    deleteThreadComment: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      threadId: number;
      commentId: number;
    }) => Promise<void>;
    setThreadCommentLike: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      threadId: number;
      commentId: number;
      liked: boolean;
    }) => Promise<void>;
    updateThreadStatus: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      threadId: number;
      status: string;
    }) => Promise<void>;
    searchIdentities: (params: {
      providerId: string;
      query: string;
    }) => Promise<AzureDevOpsIdentity[]>;
    fetchImageAsBase64: (params: {
      providerId: string;
      imageUrl: string;
    }) => Promise<{ data: string; mimeType: string } | null>;
    downloadWorkItemAttachment: (params: {
      providerId: string;
      attachmentUrl: string;
      filename: string;
      projectPath: string;
    }) => Promise<{ filePath: string; filename: string }>;
    getPullRequestPolicyEvaluations: (params: {
      providerId: string;
      projectId: string;
      pullRequestId: number;
    }) => Promise<AzureDevOpsPolicyEvaluation[]>;
    requeuePolicyEvaluation: (params: {
      providerId: string;
      projectId: string;
      evaluationId: string;
    }) => Promise<void>;
    votePullRequest: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      reviewerId: string;
      vote: number;
    }) => Promise<void>;
    setPullRequestAutoComplete: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
      enabled: boolean;
      autoCompleteSetById?: string;
      completionOptions?: {
        mergeStrategy: string;
        deleteSourceBranch: boolean;
        transitionWorkItems: boolean;
        mergeCommitMessage?: string;
        autoCompleteIgnoreConfigIds?: number[];
      };
    }) => Promise<AzureDevOpsPullRequestDetails>;
    publishPullRequest: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<void>;
    markPullRequestDraft: (params: {
      providerId: string;
      projectId: string;
      repoId: string;
      pullRequestId: number;
    }) => Promise<void>;
  };
  git: {
    cloneFromUrl: (params: {
      url: string;
      protocol: GitCloneProtocol;
      targetPath: string;
    }) => Promise<{ success: boolean; error?: string; path?: string }>;
  };
  dialog: {
    openDirectory: () => Promise<string | null>;
    openImageFile: () => Promise<string | null>;
    openFiles: () => Promise<string[] | null>;
    openApplication: () => Promise<{ path: string; name: string } | null>;
    saveFile: (params: {
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
      content?: Uint8Array;
    }) => Promise<string | null>;
  };
  fs: {
    readPackageJson: (dirPath: string) => Promise<PackageJson | null>;
    readFile: (
      filePath: string,
      /** Read only the first `maxBytes` bytes — for previews. */
      maxBytes?: number,
    ) => Promise<{ content: string; language: string } | null>;
    getFileSize: (filePath: string) => Promise<number | null>;
    readImageAsDataUrl: (filePath: string) => Promise<string | null>;
    readSpreadsheetAsBase64: (filePath: string) => Promise<string | null>;
    getImageUrl: (filePath: string) => Promise<string | null>;
    listDirectory: (
      dirPath: string,
      projectRoot: string,
    ) => Promise<{ name: string; path: string; isDirectory: boolean }[] | null>;
    listProjectFiles: (projectRoot: string) => Promise<string[]>;
    writeAttachmentFile: (
      projectPath: string,
      filename: string,
      content: string,
      encoding?: 'utf-8' | 'base64',
    ) => Promise<string>;
    copyAttachmentFile: (
      projectPath: string,
      sourcePath: string,
    ) => Promise<{ filePath: string; filename: string }>;
    /**
     * Deletes an attachment file. Only succeeds for files inside
     * `<projectPath>/.jean-claude/tmp`; externally referenced paths are refused.
     */
    deleteAttachmentFile: (
      projectPath: string,
      filePath: string,
    ) => Promise<boolean>;
    getPathForFile: (file: File) => string | null;
  };
  settings: {
    get: <K extends keyof AppSettings>(key: K) => Promise<AppSettings[K]>;
    set: <K extends keyof AppSettings>(
      key: K,
      value: AppSettings[K],
    ) => Promise<void>;
  };
  modelProfiles: {
    /**
     * Resolves `(backend, model, thinkingEffort)` for a role using the project
     * policy, the pinned or active profile, and any step override.
     */
    resolve: (params: {
      role: import('@shared/model-profiles').ModelRole;
      projectId?: string | null;
      override?: import('@shared/model-profiles').ModelOverride | null;
    }) => Promise<import('@shared/model-profiles').ResolvedModel>;
    /**
     * Makes a profile the globally active one.
     *
     * Pass `projectId` when the pick happens inside a project (composer, new
     * step dialog): a `prefer` policy's pinned default would otherwise
     * override the choice on the next read.
     */
    activate: (
      profileId: string,
      projectId?: string | null,
    ) => Promise<import('@shared/model-profiles').ModelProfile>;
  };
  backendConfig: {
    getUserConfig: (
      backend: import('@shared/agent-backend-types').AgentBackendType,
    ) => Promise<
      import('@shared/backend-config-settings-types').BackendUserConfig
    >;
    setUserConfig: (
      backend: import('@shared/agent-backend-types').AgentBackendType,
      content: string,
    ) => Promise<
      import('@shared/backend-config-settings-types').BackendUserConfig
    >;
  };
  projectPromptPreface: {
    get: (
      projectPath: string,
    ) => Promise<
      import('@shared/prompt-preface-types').ProjectPromptPrefaceSetting
    >;
    set: (
      projectPath: string,
      value: import('@shared/prompt-preface-types').ProjectPromptPrefaceSetting,
    ) => Promise<void>;
  };
  globalPermissions: {
    get: () => Promise<import('@shared/permission-types').PermissionScope>;
    set: (
      permissions: import('@shared/permission-types').PermissionScope,
    ) => Promise<void>;
    addRule: (
      toolName: string,
      input: Record<string, unknown>,
      action?: import('@shared/permission-types').PermissionAction,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
    removeRule: (
      tool: string,
      pattern?: string,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
    editRule: (
      tool: string,
      oldPattern: string | undefined,
      newPattern: string | undefined,
      action: import('@shared/permission-types').PermissionAction,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
  };
  permissionEvents: {
    onChanged: (
      callback: (
        event: import('@shared/permission-types').PermissionsChangedEvent,
      ) => void,
    ) => () => void;
  };
  projectPermissions: {
    get: (
      projectPath: string,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
    addRule: (
      projectPath: string,
      toolName: string,
      input: Record<string, unknown>,
      action?: import('@shared/permission-types').PermissionAction,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
    removeRule: (
      projectPath: string,
      tool: string,
      pattern?: string,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
    editRule: (
      projectPath: string,
      tool: string,
      oldPattern: string | undefined,
      newPattern: string | undefined,
      action: import('@shared/permission-types').PermissionAction,
    ) => Promise<import('@shared/permission-types').PermissionScope>;
  };
  worktreeConfig: {
    getCopyEntries: (
      projectPath: string,
    ) => Promise<import('@shared/permission-types').WorktreeFileCopyEntry[]>;
    setCopyEntries: (
      projectPath: string,
      entries: import('@shared/permission-types').WorktreeFileCopyEntry[],
    ) => Promise<import('@shared/permission-types').WorktreeFileCopyEntry[]>;
  };
  shell: {
    openInEditor: (dirPath: string, folderContext?: string) => Promise<void>;
    openPath: (targetPath: string) => Promise<void>;
    openTeamsJoinUrl: (url: string) => Promise<void>;
    getAvailableEditors: () => Promise<{ id: string; available: boolean }[]>;
    getAgentCliStatus: () => Promise<
      {
        backend: AgentBackendType;
        command: string;
        installed: boolean;
        path: string | null;
      }[]
    >;
    setupGlobalGitignore: () => Promise<{ success: boolean; path: string }>;
  };
  calendar: {
    listUpcomingMeetings: () => Promise<UpcomingMeeting[]>;
    listTodayMeetings: () => Promise<UpcomingMeeting[]>;
    revealMeeting: (meeting: UpcomingMeeting) => Promise<void>;
    suppressMeetingStartPopup: (meeting: UpcomingMeeting) => Promise<void>;
    setIgnoredMeetingIds: (ids: string[]) => Promise<void>;
  };
  agent: {
    start: (stepId: string) => Promise<void>;
    stop: (stepId: string) => Promise<void>;
    stopAll: () => Promise<void>;
    restartSession: (
      stepId: string,
    ) => Promise<{ stoppedLiveProcess: boolean }>;
    respond: (
      stepId: string,
      requestId: string,
      response: PermissionResponse | QuestionResponse,
    ) => Promise<void>;
    sendMessage: (
      stepId: string,
      parts: PromptPart[],
      capture?: AgentMemoryFollowUpCapture,
    ) => Promise<void>;
    queuePrompt: (
      stepId: string,
      parts: PromptPart[],
      capture?: AgentMemoryQueuedPromptCapture,
    ) => Promise<{ promptId: string }>;
    updateQueuedPrompt: (
      stepId: string,
      promptId: string,
      content: string,
      capture?: AgentMemoryPromptCapture,
    ) => Promise<void>;
    cancelQueuedPrompt: (stepId: string, promptId: string) => Promise<void>;
    getBackendModels: (backend: AgentBackendType) => Promise<
      {
        id: string;
        label: string;
        contextWindow?: number;
        supportsThinking?: boolean;
        thinkingEfforts?: ThinkingEffort[];
      }[]
    >;
    getMessages: (stepId: string) => Promise<NormalizedEntry[]>;
    getMessageCount: (stepId: string) => Promise<number>;
    getMessagesWithRawData: (
      taskId: string,
      stepId: string,
    ) => Promise<DebugMessageWithRawData[]>;
    getResourceSnapshots: () => Promise<AgentResourceSnapshot[]>;
    getResourceHistory: () => Promise<Record<string, AgentResourceSnapshot[]>>;
    setHighFrequencyResourceSampling: (enabled: boolean) => Promise<void>;
    compactRawMessages: (taskId: string) => Promise<void>;
    reprocessNormalization: (taskId: string) => Promise<number>;
    getPendingRequest: (stepId: string) => Promise<
      | {
          type: 'permission';
          data: NormalizedPermissionRequest & { taskId: string };
        }
      | {
          type: 'question';
          data: {
            taskId: string;
            requestId: string;
            contextReminder?: string;
            questions: AgentQuestion[];
          };
        }
      | null
    >;
    /** Live background jobs for a step — used to hydrate after a reload. */
    getBackgroundTasks: (stepId: string) => Promise<AgentBackgroundTask[]>;
    onEvent: (callback: AgentEventCallback<AgentUIEvent>) => UnsubscribeFn;
  };
  mobilePreview: {
    listDevices: (platform: MobilePlatform) => Promise<MobilePreviewDevice[]>;
    listSessions: (
      params: MobilePreviewListSessionsParams,
    ) => Promise<MobilePreviewSession[]>;
    listDeviceAssignments: () => Promise<MobilePreviewDeviceAssignment[]>;
    getAndroidToolStatus: () => Promise<MobilePreviewAndroidToolStatus>;
    listAndroidDeviceProfiles: () => Promise<
      MobilePreviewAndroidDeviceProfile[]
    >;
    listAndroidSystemImages: () => Promise<MobilePreviewAndroidSystemImage[]>;
    createAndroidDevice: (
      params: MobilePreviewAndroidCreateDeviceParams,
    ) => Promise<void>;
    deleteAndroidDevice: (name: string) => Promise<void>;
    installAndroidSystemImage: (
      params: MobilePreviewAndroidInstallSystemImageParams,
    ) => Promise<void>;
    getIosToolStatus: () => Promise<MobilePreviewIosToolStatus>;
    listIosRuntimes: () => Promise<MobilePreviewIosRuntime[]>;
    listIosDeviceTypes: () => Promise<MobilePreviewIosDeviceType[]>;
    createIosDevice: (
      params: MobilePreviewIosCreateDeviceParams,
    ) => Promise<string>;
    deleteIosDevice: (deviceId: string) => Promise<void>;
    eraseIosDevice: (deviceId: string) => Promise<void>;
    renameIosDevice: (
      params: MobilePreviewIosRenameDeviceParams,
    ) => Promise<void>;
    getIosAppStatus: (
      params: MobilePreviewIosAppStatusRequestParams,
    ) => Promise<MobilePreviewIosAppStatus>;
    cancelIosAppStatus: (
      params: MobilePreviewIosAppStatusCancelParams,
    ) => Promise<boolean>;
    restartIosApp: (
      params: MobilePreviewIosAppRequestParams,
    ) => Promise<MobilePreviewIosAppRestartResult>;
    launchExpo: (
      params: MobilePreviewExpoLaunchParams,
    ) => Promise<MobilePreviewExpoLaunchResult>;
    cancelExpoLaunch: (requestId: string) => Promise<boolean>;
    start: (params: MobilePreviewStartParams) => Promise<MobilePreviewSession>;
    attachSession: (
      params: MobilePreviewAttachSessionParams,
    ) => Promise<MobilePreviewSession>;
    detachSession: (params: MobilePreviewDetachSessionParams) => Promise<void>;
    stop: (sessionId: string) => Promise<void>;
    sendInput: (
      sessionId: string,
      event: MobilePreviewInputEvent,
    ) => Promise<void>;
    openDeeplink: (params: MobilePreviewOpenDeeplinkParams) => Promise<void>;
    openDevMenu: (params: MobilePreviewOpenDevMenuParams) => Promise<void>;
    reloadExpo: (
      params: MobilePreviewReloadExpoParams,
    ) => Promise<MobilePreviewReloadExpoResult>;
    /** Resolves `false` when no new app attached before the timeout. */
    waitForMetroClient: (
      params: MobilePreviewWaitForMetroClientParams,
    ) => Promise<boolean>;
    /** Metro socket ids of the apps currently attached to the dev server. */
    listMetroPeers: (
      params: MobilePreviewListMetroPeersParams,
    ) => Promise<string[]>;
    bootDevice: (
      params: MobilePreviewBootDeviceParams,
    ) => Promise<MobilePreviewBootDeviceResult>;
    captureScreenshot: (
      params: MobilePreviewCaptureScreenshotParams,
    ) => Promise<MobilePreviewCaptureScreenshotResult>;
    forwardPort: (params: MobilePreviewForwardPortParams) => Promise<void>;
    ensureMetroReverse: (params: {
      deviceId: string;
      metroPort: number;
    }) => Promise<{ reversed: boolean; alreadyPresent: boolean }>;
    setTextSize: (params: MobilePreviewSetTextSizeParams) => Promise<void>;
    setColorScheme: (
      sessionId: string,
      scheme: MobileColorScheme,
    ) => Promise<void>;
    rotate: (
      sessionId: string,
      direction: MobileRotationDirection,
    ) => Promise<void>;
    startNativeLogs: (
      params: MobilePreviewNativeLogStartParams,
    ) => Promise<MobilePreviewNativeLogSession>;
    stopNativeLogs: (sessionId: string) => Promise<void>;
    resolveReactNativeDevTools: (
      params: ReactNativeDevToolsResolveParams,
    ) => Promise<ReactNativeDevToolsResolveResult>;
    openReactNativeDevTools: (
      params: ReactNativeDevToolsOpenParams,
    ) => Promise<void>;
    openEmbeddedReactNativeDevTools: (
      params: ReactNativeDevToolsEmbeddedOpenParams,
    ) => Promise<void>;
    setEmbeddedReactNativeDevToolsBounds: (
      params: ReactNativeDevToolsEmbeddedBoundsParams,
    ) => Promise<void>;
    setEmbeddedReactNativeDevToolsVisibility: (
      params: ReactNativeDevToolsEmbeddedVisibilityParams,
    ) => Promise<void>;
    reloadEmbeddedReactNativeDevTools: (
      params: ReactNativeDevToolsEmbeddedReloadParams,
    ) => Promise<void>;
    closeEmbeddedReactNativeDevTools: (
      params: ReactNativeDevToolsEmbeddedCloseParams,
    ) => Promise<void>;
    getAndroidAppStatus: (
      params: MobilePreviewAndroidAppStatusParams,
    ) => Promise<MobilePreviewAndroidAppStatus>;
    restartAndroidApp: (
      params: MobilePreviewAndroidAppRestartParams,
    ) => Promise<MobilePreviewAndroidAppRestartResult>;
    onNativeLogSession: (
      callback: (event: MobilePreviewNativeLogSessionEvent) => void,
    ) => UnsubscribeFn;
    onNativeLog: (
      callback: (event: MobilePreviewNativeLogEvent) => void,
    ) => UnsubscribeFn;
    onFrame: (
      callback: (event: MobilePreviewFrameEvent) => void,
    ) => UnsubscribeFn;
    onSession: (
      callback: (event: MobilePreviewSessionEvent) => void,
    ) => UnsubscribeFn;
  };
  mobileBuildStore: {
    list: (params: MobileBuildStoreListParams) => Promise<MobileBuildArtifact[]>;
    build: (params: MobileBuildStoreBuildParams) => Promise<MobileBuildArtifact>;
    store: (params: MobileBuildStoreStoreParams) => Promise<MobileBuildArtifact>;
    install: (params: MobileBuildStoreInstallParams) => Promise<void>;
    delete: (params: MobileBuildStoreDeleteParams) => Promise<void>;
    rename: (params: MobileBuildStoreRenameParams) => Promise<void>;
  };
  debug: {
    log: (params: {
      scope: string;
      message: string;
      data?: unknown;
    }) => Promise<void>;
    getTableNames: () => Promise<string[]>;
    getDatabaseSize: () => Promise<DebugDatabaseSizeResult>;
    countOldCompletedTasks: () => Promise<OldCompletedTasksCountResult>;
    deleteOldCompletedTasks: () => Promise<DeleteOldCompletedTasksResult>;
    queryTable: (params: QueryTableParams) => Promise<QueryTableResult>;
  };
  usage: {
    getAll: (providers: string[]) => Promise<UsageProviderMap>;
    getHistory: (params: {
      provider: string;
      limitKey: string;
      since: string;
      until?: string;
    }) => Promise<UsageSnapshot[]>;
    getDashboard: (params: AiUsageDashboardParams) => Promise<AiUsageDashboard>;
    getTaskUsage: (taskId: string) => Promise<AiUsageTaskUsage>;
  };
  workActivity: {
    record: (event: NewWorkActivityEvent) => Promise<WorkActivityEvent | null>;
    getRange: (params: WorkActivityWeekParams) => Promise<WorkActivityEvent[]>;
    deleteBefore: (before: string) => Promise<void>;
    deleteAll: () => Promise<void>;
  };
  timesheets: {
    listAdapters: () => Promise<TimesheetAdapterCapability[]>;
    buildDraft: (params: TimesheetDraftParams) => Promise<TimesheetDraftResult>;
    sync: (params: TimesheetSyncParams) => Promise<TimesheetSyncResult>;
    authStatus: (provider: TimesheetProviderType) => Promise<TimesheetAuthStatus>;
    login: (provider: TimesheetProviderType) => Promise<TimesheetAuthStatus>;
    logout: (provider: TimesheetProviderType) => Promise<void>;
    listSheets: (
      provider: TimesheetProviderType,
    ) => Promise<TimesheetSheetSummary[]>;
    inspectSheet: (params: {
      provider: TimesheetProviderType;
      sheetId: string;
      navigationUrl: string;
    }) => Promise<TimesheetEditorModel>;
    lookupAxisOptions: (
      params: TimesheetAxisLookupRequest & { provider: TimesheetProviderType },
    ) => Promise<TimesheetAxisLookupResult>;
    dryRun: (params: {
      provider: TimesheetProviderType;
      sheetId: string;
      entries: TimesheetEntryInput[];
      deletions?: TimesheetRowDeletion[];
      action: TimesheetAction;
    }) => Promise<TimesheetDryRunResult>;
    save: (params: {
      provider: TimesheetProviderType;
      sheetId: string;
      entries: TimesheetEntryInput[];
      deletions?: TimesheetRowDeletion[];
      updates?: TimesheetRowUpdate[];
      action: TimesheetAction;
    }) => Promise<TimesheetSaveResult>;
  };
  rateLimitSwap: {
    getStatus: () => Promise<{
      active: boolean;
      swaps: Array<{ from: string; to: string }>;
    }>;
    resolve: (backend: AgentBackendType) => Promise<{
      backend: AgentBackendType;
      model?: string;
      thinkingEffort?: ThinkingEffort;
      swapped: boolean;
      /**
       * `true` when the backend is STILL over its limit but no fallback
       * profile is available. Without this, `swapped: false` conflates
       * "quota recovered" with "nothing left to switch to".
       */
      skippedDueToRateLimit?: boolean;
    }>;
    /**
     * React to a real rate-limit event by activating the fallback profile
     * (design §4). Distinct from `resolve`, which is a side-effect-free probe
     * used by the status panel and AI-generation peek path.
     *
     * `projectId` is required for design §8: an `enforce` project whose only
     * permitted backend is limited comes back with `blocked` set and no swap.
     */
    react: (params: {
      backend: AgentBackendType;
      projectId?: string | null;
    }) => Promise<{
      backend: AgentBackendType;
      model?: string;
      thinkingEffort?: ThinkingEffort;
      swapped: boolean;
      skippedDueToRateLimit?: boolean;
      profileId?: string;
      blocked?: {
        reason: 'backend-not-allowed' | 'profile-not-allowed';
        message: string;
        allowedBackends?: AgentBackendType[];
        allowedProfileIds?: string[];
      };
    }>;
  };
  usageDisplay: {
    saveSettings: (
      value: AppSettings['usageDisplay'],
    ) => Promise<AppSettings['usageDisplay']>;
  };
  codexbar: {
    getStatus: () => Promise<{
      installed: boolean;
      version?: string;
      error?: string;
    }>;
    openInstallPage: () => Promise<void>;
  };
  copilotAuth: {
    requestDeviceCode: () => Promise<CopilotDeviceCode>;
    completeDeviceLogin: (
      deviceCode: CopilotDeviceCode,
    ) => Promise<AppSettings['usageDisplay']>;
  };
  projectCommands: {
    findByProjectId: (projectId: string) => Promise<ProjectCommand[]>;
    findAll: () => Promise<ProjectCommand[]>;
    findFavorites: () => Promise<ProjectCommand[]>;
    create: (data: NewProjectCommand) => Promise<ProjectCommand>;
    update: (id: string, data: UpdateProjectCommand) => Promise<ProjectCommand>;
    delete: (id: string) => Promise<void>;
    reorder: (projectId: string, commandIds: string[]) => Promise<void>;
  };
  projectCommandGroups: {
    findByProjectId: (projectId: string) => Promise<ProjectCommandGroup[]>;
    findAll: () => Promise<ProjectCommandGroup[]>;
    findFavorites: () => Promise<ProjectCommandGroup[]>;
    create: (data: NewProjectCommandGroup) => Promise<ProjectCommandGroup>;
    update: (
      id: string,
      data: UpdateProjectCommandGroup,
    ) => Promise<ProjectCommandGroup>;
    delete: (id: string) => Promise<void>;
    reorder: (projectId: string, groupIds: string[]) => Promise<void>;
  };
  projectRunConfig: {
    reorder: (
      projectId: string,
      items: RunCommandConfigItem[],
    ) => Promise<void>;
  };
  runCommands: {
    startCommand: (params: {
      taskId: string;
      runCommandId: string;
    }) => Promise<RunStatus | PortsInUseErrorData>;
    startAdHocCommand: (
      params: StartAdHocRunCommandParams,
    ) => Promise<RunStatus | PortsInUseErrorData>;
    /** Runs a favorite command in the project root folder (no task worktree). */
    startFavorite: (params: {
      projectId: string;
      runCommandId: string;
    }) => Promise<RunStatus | PortsInUseErrorData>;
    /** Runs a favorite group's stages in the project root folder. */
    startFavoriteGroup: (params: {
      projectId: string;
      groupId: string;
    }) => Promise<RunStatus | PortsInUseErrorData>;
    startGroup: (params: {
      taskId: string;
      runCommandIds: string[];
      /** Runs the group's configured stages instead of one parallel batch. */
      groupId?: string;
    }) => Promise<RunStatus | PortsInUseErrorData>;
    stopCommand: (params: {
      taskId: string;
      runCommandId: string;
    }) => Promise<void>;
    stopAll: () => Promise<void>;
    sendInput: (params: {
      taskId: string;
      runCommandId: string;
      input: string;
    }) => Promise<void>;
    resetLogs: (params: {
      taskId: string;
      runCommandId: string;
      generation: number;
    }) => Promise<number>;
    sendSignal: (params: {
      taskId: string;
      runCommandId: string;
      signal: 'SIGINT' | 'SIGTERM';
    }) => Promise<void>;
    getStatus: (taskId: string) => Promise<RunStatus>;
    getTaskIdsWithRunningCommands: () => Promise<string[]>;
    killPortsForCommand: (
      projectId: string,
      commandId: string,
    ) => Promise<void>;
    getPackageScripts: (projectPath: string) => Promise<PackageScriptsResult>;
    getProjectSuggestions: (projectPath: string) => Promise<ProjectSuggestions>;
    saveProjectSuggestions: (
      projectPath: string,
      suggestions: ProjectSuggestions,
    ) => Promise<ProjectSuggestions>;
    onStatusChange: (
      callback: (taskId: string, status: RunStatus) => void,
    ) => () => void;
    onLog: (
      callback: (
        taskId: string,
        runCommandId: string,
        stream: 'stdout' | 'stderr',
        text: string,
        generation: number,
      ) => void,
    ) => () => void;
    onLogsReset: (
      callback: (
        taskId: string,
        runCommandId: string,
        generation: number,
      ) => void,
    ) => () => void;
    /** Fires when a staged group run stops early (not on a user-initiated stop). */
    onGroupAborted: (
      callback: (event: RunCommandGroupAbortEvent) => void,
    ) => () => void;
  };
  terminal: {
    /**
     * Attaches to the session, spawning a shell only if there is not one
     * already. Returns the scrollback to replay into a fresh xterm.
     */
    ensure: (params: {
      sessionId: string;
      cwd: string;
      cols: number;
      rows: number;
    }) => Promise<TerminalSnapshot>;
    write: (params: { sessionId: string; data: string }) => Promise<void>;
    /** Clears replayable output and sends Ctrl+L to a running shell. */
    clear: (sessionId: string) => Promise<number>;
    resize: (params: {
      sessionId: string;
      cols: number;
      rows: number;
    }) => Promise<void>;
    /** Kills the shell. Closing the pane alone does NOT call this. */
    close: (sessionId: string) => Promise<void>;
    onData: (callback: (event: TerminalDataEvent) => void) => () => void;
    onExit: (callback: (event: TerminalExitEvent) => void) => () => void;
  };
  globalPrompt: {
    onShow: (callback: (prompt: GlobalPrompt) => void) => () => void;
    onDismiss: (callback: (promptId: string) => void) => () => void;
    respond: (response: GlobalPromptResponse) => Promise<void>;
  };
  mcpTemplates: {
    findAll: () => Promise<McpServerTemplate[]>;
    findById: (id: string) => Promise<McpServerTemplate | undefined>;
    create: (data: NewMcpServerTemplate) => Promise<McpServerTemplate>;
    update: (
      id: string,
      data: UpdateMcpServerTemplate,
    ) => Promise<McpServerTemplate>;
    delete: (id: string) => Promise<void>;
    getPresets: () => Promise<McpPreset[]>;
    getEnabledForProject: (projectId: string) => Promise<McpServerTemplate[]>;
  };
  projectMcpOverrides: {
    findByProjectId: (projectId: string) => Promise<ProjectMcpOverride[]>;
    upsert: (data: NewProjectMcpOverride) => Promise<ProjectMcpOverride>;
    delete: (projectId: string, mcpTemplateId: string) => Promise<void>;
  };
  unifiedMcp: {
    getServers: (
      projectId: string,
      projectPath: string,
    ) => Promise<UnifiedMcpServer[]>;
    activate: (
      projectPath: string,
      name: string,
      command: string,
    ) => Promise<void>;
    deactivate: (projectPath: string, name: string) => Promise<void>;
    substituteVariables: (
      commandTemplate: string,
      userVariables: Record<string, string>,
      context: {
        projectPath: string;
        projectName: string;
        branchName: string;
        mainRepoPath: string;
      },
    ) => Promise<string>;
  };
  globalMcp: {
    findAll: () => Promise<GlobalMcpServer[]>;
    findById: (id: string) => Promise<GlobalMcpServer | undefined>;
    create: (data: NewGlobalMcpServer) => Promise<GlobalMcpServer>;
    update: (
      id: string,
      data: UpdateGlobalMcpServer,
    ) => Promise<GlobalMcpServer>;
    enable: (
      id: string,
      backends: AgentBackendType[],
    ) => Promise<GlobalMcpServer>;
    disable: (
      id: string,
      backends: AgentBackendType[],
    ) => Promise<GlobalMcpServer>;
    uninstall: (id: string) => Promise<void>;
    discover: () => Promise<GlobalMcpDiscoveryResult>;
    import: (
      entry: DiscoveredMcpVariant,
      backends: AgentBackendType[],
    ) => Promise<GlobalMcpServer>;
  };
  claudeProjects: {
    findNonExistent: () => Promise<ClaudeProjectsScanResult>;
    cleanup: (params: {
      paths: string[];
      contentHash: string;
    }) => Promise<ClaudeProjectsCleanupResult>;
  };
  unusedWorktrees: {
    scan: () => Promise<UnusedWorktreeScanResult>;
    cleanup: (params: {
      paths: string[];
    }) => Promise<CleanupUnusedWorktreesResult>;
  };
  completion: {
    complete: (params: {
      prompt: string;
      suffix?: string;
      projectId?: string;
      contextBeforePrompt?: string;
    }) => Promise<string | null>;
    test: () => Promise<{ success: boolean; error?: string }>;
    saveSettings: (params: {
      enabled: boolean;
      apiKey: string;
      model: string;
      serverUrl: string;
    }) => Promise<void>;
    generateContext: (params: { projectId: string }) => Promise<string | null>;
    getDailyUsage: () => Promise<{
      date: string;
      promptTokens: number;
      completionTokens: number;
      requests: number;
      costUsd: number;
      inputCostUsd: number;
      outputCostUsd: number;
    }>;
  };
  aiGeneration: {
    saveSettings: (params: {
      openAiApiKey: string;
      openAiImageGenerationEnabled: boolean;
      openAiImageModel: string;
      openAiLogoPromptContext: string;
    }) => Promise<void>;
    saveBaseImage: (params: {
      sourcePath: string;
    }) => Promise<AppSettings['aiGeneration']>;
    listBaseImages: () => Promise<{
      mode: 'builtin' | 'custom';
      builtinId: string;
      custom: { name: string; dataUrl: string | null } | null;
      builtin: { id: string; name: string; dataUrl: string }[];
    }>;
    setBaseImageSelection: (params: {
      mode: 'builtin' | 'custom';
      builtinId?: string;
    }) => Promise<AppSettings['aiGeneration']>;
    removeBaseImage: () => Promise<AppSettings['aiGeneration']>;
  };
  projectTodos: {
    list: (projectId: string) => Promise<ProjectTodo[]>;
    count: (projectId: string) => Promise<{ count: number }>;
    create: (data: {
      projectId: string;
      content: string;
    }) => Promise<ProjectTodo>;
    update: (id: string, data: { content: string }) => Promise<ProjectTodo>;
    delete: (id: string) => Promise<void>;
    reorder: (projectId: string, orderedIds: string[]) => Promise<void>;
  };
  agentManagement: {
    getAll: () => Promise<ManagedAgent[]>;
    getContent: (
      agentPath: string,
    ) => Promise<{ name: string; description: string; content: string }>;
    create: (params: {
      enabledBackends: AgentBackendType[];
      name: string;
      description: string;
      content: string;
    }) => Promise<ManagedAgent>;
    update: (params: {
      agentPath: string;
      content: string;
    }) => Promise<ManagedAgent>;
    delete: (agentPath: string) => Promise<void>;
    disable: (
      agentPath: string,
      backendType: AgentBackendType,
    ) => Promise<void>;
    enable: (agentPath: string, backendType: AgentBackendType) => Promise<void>;
    migrationPreview: () => Promise<AgentMigrationPreviewResult>;
    migrationExecute: (params: {
      itemIds: string[];
    }) => Promise<AgentMigrationExecuteResult>;
  };
  skillManagement: {
    getForStep: (params: {
      taskId: string;
      stepId?: string;
    }) => Promise<Skill[]>;
    getAll: (
      backendType: AgentBackendType,
      projectPath?: string,
    ) => Promise<ManagedSkill[]>;
    getAllUnified: (projectPath?: string) => Promise<ManagedSkill[]>;
    getContent: (
      skillPath: string,
    ) => Promise<{ name: string; description: string; content: string }>;
    create: (params: {
      enabledBackends: AgentBackendType[];
      scope: SkillScope;
      projectPath?: string;
      name: string;
      description: string;
      content: string;
    }) => Promise<ManagedSkill>;
    update: (params: {
      skillPath: string;
      backendType: AgentBackendType;
      name?: string;
      description?: string;
      content?: string;
    }) => Promise<ManagedSkill>;
    delete: (skillPath: string, backendType: AgentBackendType) => Promise<void>;
    disable: (
      skillPath: string,
      backendType: AgentBackendType,
    ) => Promise<void>;
    enable: (skillPath: string, backendType: AgentBackendType) => Promise<void>;
    migrationPreview: () => Promise<LegacySkillMigrationPreviewResult>;
    migrationExecute: (params: {
      itemIds: string[];
    }) => Promise<LegacySkillMigrationExecuteResult>;
    registrySearch: (query: string) => Promise<RegistrySearchResult>;
    registryFetchContent: (
      source: string,
      skillId: string,
    ) => Promise<RegistrySkillContent>;
    registryInstall: (params: {
      source: string;
      skillId: string;
      enabledBackends: AgentBackendType[];
    }) => Promise<ManagedSkill>;
    createWithAgent: (params: {
      prompt: string;
      enabledBackends: AgentBackendType[];
      mode: 'create' | 'improve';
      sourceSkillPath?: string;
      interactionMode?: InteractionMode | null;
      modelPreference?: string | null;
      agentBackend?: AgentBackendType | null;
    }) => Promise<Task>;
    publishFromWorkspace: (params: {
      stepId: string;
      workspacePath: string;
      enabledBackends: AgentBackendType[];
      mode: 'create' | 'improve';
      sourceSkillPath?: string;
    }) => Promise<ManagedSkill[]>;
  };
  sourceManagement: {
    list: () => Promise<SourceView[]>;
    addGithub: (params: AddGitHubSourceParams) => Promise<SourceView>;
    refresh: (sourceId: string) => Promise<SourceView>;
    installItems: (params: InstallSourceItemsParams) => Promise<SourceView[]>;
    updateInstall: (params: UpdateSourceInstallParams) => Promise<SourceView[]>;
    remove: (sourceId: string) => Promise<void>;
  };
  prSnapshots: {
    record: (params: {
      projectId: string;
      pullRequestId: number;
      providerId: string;
      repoProjectId: string;
      repoId: string;
    }) => Promise<void>;
  };
  notifications: {
    list: () => Promise<AppNotification[]>;
    getDesktopStatus: () => Promise<DesktopNotificationStatus>;
    openSystemSettings: () => Promise<boolean>;
    markRead: (id: string | 'all') => Promise<void>;
    delete: (id: string) => Promise<void>;
    onNew: (callback: (notification: AppNotification) => void) => () => void;
    onOpenTask: (
      callback: (target: TaskNotificationTarget) => void,
    ) => () => void;
  };
  trackedPipelines: {
    list: (projectId: string) => Promise<TrackedPipeline[]>;
    listAll: () => Promise<TrackedPipeline[]>;
    toggle: (id: string, enabled: boolean) => Promise<void>;
    toggleVisible: (id: string, visible: boolean) => Promise<void>;
    reorder: (projectId: string, orderedIds: string[]) => Promise<void>;
    discover: (projectId: string) => Promise<TrackedPipeline[]>;
  };
  pipelines: {
    listRuns: (params: {
      providerId: string;
      azureProjectId: string;
      definitionId: number;
      kind: 'build' | 'release';
    }) => Promise<AzureBuildRun[] | AzureRelease[]>;
    getBuild: (params: {
      providerId: string;
      azureProjectId: string;
      buildId: number;
    }) => Promise<AzureBuildDetail>;
    getBuildTimeline: (params: {
      providerId: string;
      azureProjectId: string;
      buildId: number;
    }) => Promise<AzureBuildTimeline>;
    getBuildLog: (params: {
      providerId: string;
      azureProjectId: string;
      buildId: number;
      logId: number;
    }) => Promise<string>;
    getRelease: (params: {
      providerId: string;
      azureProjectId: string;
      releaseId: number;
    }) => Promise<AzureReleaseDetail>;
    listBranches: (params: {
      providerId: string;
      azureProjectId: string;
      repoId: string;
    }) => Promise<AzureGitRef[]>;
    getDefinitionParams: (params: {
      providerId: string;
      azureProjectId: string;
      definitionId: number;
    }) => Promise<AzureBuildDefinitionDetail>;
    getYamlParameters: (
      params: GetYamlParametersIpcParams,
    ) => Promise<YamlPipelineParameter[]>;
    queueBuild: (params: QueueBuildIpcParams) => Promise<AzureBuildRun>;
    createRelease: (params: {
      providerId: string;
      azureProjectId: string;
      definitionId: number;
      description?: string;
    }) => Promise<AzureRelease>;
    cancelBuild: (params: {
      providerId: string;
      azureProjectId: string;
      buildId: number;
    }) => Promise<void>;
  };
  feed: {
    getItems: () => Promise<FeedItem[]>;
    getTaskItems: () => Promise<FeedItem[]>;
    getPullRequestItems: () => Promise<FeedItem[]>;
    getNoteItems: () => Promise<FeedItem[]>;
    getWorkItemItems: () => Promise<FeedItem[]>;
    createNote: (params: { content: string }) => Promise<FeedNote>;
    createWorkItemVerificationNote: (
      params: CreateWorkItemVerificationNoteParams,
    ) => Promise<FeedNote>;
    updateNote: (params: {
      id: string;
      content?: string;
      completedAt?: string | null;
    }) => Promise<FeedNote>;
    deleteNote: (params: { id: string }) => Promise<void>;
  };
  app: {
    isDevMode: boolean;
    devBadgeLabel?: string;
    /**
     * False only on a genuine first run for this Chromium profile, where an
     * empty localStorage is expected rather than evidence of a failed read.
     */
    hasExistingLocalStorageBucket: boolean;
    getIsPreviewMode: () => Promise<boolean>;
    /**
     * Reports that the localStorage boot guard blocked writes. Returns the path
     * of the diagnostics log the main process appended the correlation to.
     */
    reportLocalStorageBootBlocked: () => Promise<string>;
    getReloadUpdateInfo: (params: {
      builtCommitHash: string;
    }) => Promise<ReloadUpdateInfo>;
    reloadPreview: () => Promise<void>;
    onReloadPreviewProgress: (
      callback: (progress: ReloadPreviewProgress) => void,
    ) => () => void;
  };
  system: {
    getMemoryUsage: () => Promise<{
      logicalCpuCount: number;
      totalRssBytes: number;
      mainProcess: {
        heapUsedBytes: number;
        rssBytes: number;
        cpuPercent: number;
      };
      rendererProcess: {
        rssBytes: number;
        privateBytes: number;
        cpuPercent: number;
      };
      gpuCpuPercent: number;
    }>;
  };
  debugLogs: {
    onBatch: (callback: (entries: DebugLogEntry[]) => void) => () => void;
  };
  codeFolding: {
    getFoldRanges: (content: string, language: string) => Promise<FoldRange[]>;
  };
  onRateLimitSwap: (
    callback: (data: { from: string; to: string }) => void,
  ) => UnsubscribeFn;
}

export type ReloadPreviewProgress = {
  step:
    | 'starting'
    | 'stopping-commands'
    | 'pulling'
    | 'building'
    | 'launching'
    | 'restarting';
  label: string;
  detail?: string;
};

export type ReloadUpdateInfo = {
  commitCount: number;
  latestCommitHash: string | null;
};

declare global {
  interface Window {
    api: Api;
  }
}

const hasWindowApi = typeof window !== 'undefined' && window.api;

export const api: Api = hasWindowApi
  ? window.api
  : ({
      platform: 'darwin',
      windowState: {
        getIsFullscreen: async () => false,
        onFullscreenChange: () => () => {},
      },
      cache: {
        setSubscriptions: async () => {},
        onEvent: () => () => {},
      },
      projects: {
        findAll: async () => [],
        findById: async () => undefined,
        getEffectivePolicy: async () => {
          throw new Error('API not available');
        },
        setModelPolicy: async () => {
          throw new Error('API not available');
        },
        listEnvVars: async () => [],
        createEnvVar: async () => {
          throw new Error('API not available');
        },
        updateEnvVar: async () => {
          throw new Error('API not available');
        },
        deleteEnvVar: async () => {
          throw new Error('API not available');
        },
        isSecretStorageAvailable: async () => false,
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        detectMobilePreview: async () => {
          throw new Error('API not available');
        },
        detectAzureRemote: async () => null,
        uploadLogo: async () => {
          throw new Error('API not available');
        },
        generateLogo: async () => {
          throw new Error('API not available');
        },
        listGeneratedLogos: async () => [],
        selectGeneratedLogo: async () => {
          throw new Error('API not available');
        },
        deleteGeneratedLogo: async () => {
          throw new Error('API not available');
        },
        regenerateSummary: async () => {
          throw new Error('API not available');
        },
        getFeatureMap: async () => null,
        createFeatureMapTask: async () => {
          throw new Error('API not available');
        },
        getFeatureMapDraftDiff: async () => {
          throw new Error('API not available');
        },
        saveFeatureMapFromTask: async () => {
          throw new Error('API not available');
        },
        removeLogo: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        deleteWorktreesFolder: async () => {},
        reorder: async () => [],
        getBranches: async () => [],
        getBranchesForPath: async () => [],
        getCurrentBranch: async () => '',
        isGitRepository: async () => false,
        git: {
          getStatus: async () => ({
            isGitRepository: false,
            hasCommits: false,
            hasCommitsElsewhere: false,
            branch: '',
            isDetached: false,
            upstream: null,
            ahead: null,
            behind: null,
            remoteUrl: null,
            staged: 0,
            unstaged: 0,
            untracked: 0,
            conflicted: 0,
          }),
          getGraph: async () => [],
          getCommitCount: async () => 0,
          getCommitDetail: async () => null,
          getCommitFileContent: async () => ({
            oldContent: '',
            newContent: '',
            isBinary: false,
          }),
          getWorkingTreeFiles: async () => [],
          fetch: async () => {},
          push: async () => {},
          pull: async () => {},
          checkoutBranch: async () => {},
          init: async () => {},
        },
        getCommitIgnore: async () => '',
        updateCommitIgnore: async () => {},
        getDetected: async () => [],
        detectLogos: async () => [],
        getSkills: async () => [],
      },
      agentMemory: {
        getDashboard: async () => {
          throw new Error('API not available');
        },
        extractNow: async () => {
          throw new Error('API not available');
        },
        retryRun: async () => {
          throw new Error('API not available');
        },
        onCaptureWarning: () => () => {},
      },
      tasks: {
        focused: () => {},
        findAll: async () => [],
        findByProjectId: async () => [],
        findAllActive: async () => [],
        findAllCompleted: async () => ({ tasks: [], total: 0 }),
        findById: async () => undefined,
        create: async () => {
          throw new Error('API not available');
        },
        createWithWorktree: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        updatePendingMessage: async () => {
          throw new Error('API not available');
        },
        setSourceBranch: async () => {
          throw new Error('API not available');
        },
        setBranchName: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        deletePrWorkspaceTask: async ({ taskId }) => ({
          action: 'deleted',
          taskIds: [taskId],
        }),
        deleteAllPrWorkspaces: async () => ({
          action: 'deleted',
          taskIds: [],
        }),
        toggleUserCompleted: async () => {
          throw new Error('API not available');
        },
        complete: async () => {
          throw new Error('API not available') as never;
        },
        clearUserCompleted: async () => {
          throw new Error('API not available');
        },
        reorder: async () => [],
        worktree: {
          getDiff: async () => ({ files: [] }),
          getLocalChanges: async () => ({ staged: [], unstaged: [] }),
          getCommits: async () => [],
          getCommitDiff: async () => [],
          getCommitFileContent: async () => ({
            oldContent: null,
            newContent: null,
            isBinary: false,
          }),
          getFileContent: async () => ({
            oldContent: null,
            newContent: null,
            isBinary: false,
          }),
          getLocalFileContent: async () => ({
            oldContent: null,
            newContent: null,
            isBinary: false,
          }),
          getStatus: async () => ({
            hasUncommittedChanges: false,
            hasStagedChanges: false,
            hasUnstagedChanges: false,
            hasUnpushedCommits: false,
            currentBranch: null,
          }),
          commit: async () => {},
          generateCommitMessage: async () => undefined,
          checkMergeConflicts: async () => ({ hasConflicts: false }),
          merge: async () =>
            ({
              success: false,
              error: 'API not available',
            }) as MergeWorktreeResult,
          getBranches: async () => [],
          pushBranch: async () => {},
          pullBranch: async () => {},
          delete: async () => ({}),
        },
        summary: {
          get: async () => undefined,
          generate: async () => {
            throw new Error('API not available');
          },
        },
        generatePrDescription: async () => {
          throw new Error('API not available');
        },
        createPullRequest: async () => ({ id: 0, url: '' }),
        createPrReviewTask: async () => {
          throw new Error('API not available');
        },
        startPrCommand: async () => {
          throw new Error('API not available');
        },
      },
      steps: {
        findByTaskId: async () => [],
        findById: async () => undefined,
        create: async () => {
          throw new Error('API not available');
        },
        createPrReviewChatStep: async () => {
          throw new Error('API not available');
        },
        continuePrReviewChatStep: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        archive: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        reorder: async () => [],
        resolvePrompt: async () => {
          throw new Error('API not available');
        },
        setMode: async () => {
          throw new Error('API not available');
        },
        setAutoAccept: async () => {
          throw new Error('API not available');
        },
        getAutoAccept: async () => {
          throw new Error('API not available');
        },
        submitPrReview: async () => {
          throw new Error('API not available');
        },
        addSessionAllowedTool: async () => {
          throw new Error('API not available');
        },
        removeSessionAllowedTool: async () => {
          throw new Error('API not available');
        },
        allowForProject: async () => {
          throw new Error('API not available');
        },
        allowForProjectWorktrees: async () => {
          throw new Error('API not available');
        },
        allowGlobally: async () => {
          throw new Error('API not available');
        },
      },
      providers: {
        findAll: async () => [],
        findById: async () => undefined,
        findByTokenId: async () => [],
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        getDetails: async () => {
          throw new Error('API not available');
        },
      },
      tokens: {
        findAll: async () => [],
        findById: async () => undefined,
        findByProviderType: async () => [],
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
      },
      azureDevOps: {
        getOrganizations: async () => {
          throw new Error('API not available');
        },
        validateToken: async () => {
          throw new Error('API not available');
        },
        getTokenExpiration: async () => null,
        getCurrentUser: async () => {
          throw new Error('API not available');
        },
        queryWorkItems: async () => [],
        queryWorkItemOwners: async () => [],
        getWorkItemById: async () => null,
        getWorkItemsByIds: async () => [],
        getWorkItemTypeFields: async () => [],
        getPullRequestStatuses: async () => [],
        getWorkItemStates: async () => [],
        getBoardColumns: async () => [],
        updateWorkItemState: async () => {
          throw new Error('API not available');
        },
        updateWorkItemField: async () => {
          throw new Error('API not available');
        },
        updateWorkItemBoardColumn: async () => {
          throw new Error('API not available');
        },
        getRelatedTestCases: async () => [],
        getWorkItemComments: async () => [],
        getWorkItemSummary: async () => null,
        generateWorkItemSummary: async () => {
          throw new Error('API not available');
        },
        getCachedWorkItemSummaries: async () => [],
        getWorkItemHistory: async () => [],
        addWorkItemComment: async () => {
          throw new Error('API not available');
        },
        updateWorkItemComment: async () => {
          throw new Error('API not available');
        },
        setWorkItemCommentReaction: async () => {
          throw new Error('API not available');
        },
        uploadWorkItemAttachment: async () => {
          throw new Error('API not available');
        },
        getIterations: async () => [],
        createPullRequest: async () => {
          throw new Error('API not available');
        },
        cloneRepository: async () => {
          throw new Error('API not available');
        },
        listPullRequests: async () => [],
        getPullRequest: async () => {
          throw new Error('API not available');
        },
        updatePullRequestTitle: async () => {
          throw new Error('API not available');
        },
        updatePullRequestDescription: async () => {
          throw new Error('API not available');
        },
        getPullRequestTags: async () => [],
        addPullRequestTag: async () => {
          throw new Error('API not available');
        },
        removePullRequestTag: async () => {
          throw new Error('API not available');
        },
        uploadPullRequestAttachment: async () => {
          throw new Error('API not available');
        },
        getPullRequestCommits: async () => [],
        getPullRequestChanges: async () => [],
        getPullRequestDivergence: async () => ({
          aheadCount: 0,
          behindCount: 0,
        }),
        getCommitChanges: async () => [],
        getFileContentAtCommit: async () => '',
        getPullRequestFileContent: async () => '',
        getPullRequestThreads: async () => [],
        getPullRequestWorkItems: async () => [],
        linkWorkItemToPr: async () => {},
        unlinkWorkItemFromPr: async () => {},
        addPullRequestComment: async () => {
          throw new Error('API not available');
        },
        addPullRequestFileComment: async () => {
          throw new Error('API not available');
        },
        addThreadReply: async () => {
          throw new Error('API not available');
        },
        updateThreadComment: async () => {
          throw new Error('API not available');
        },
        deleteThreadComment: async () => {
          throw new Error('API not available');
        },
        setThreadCommentLike: async () => {
          throw new Error('API not available');
        },
        updateThreadStatus: async () => {
          throw new Error('API not available');
        },
        searchIdentities: async () => [],
        fetchImageAsBase64: async () => null,
        downloadWorkItemAttachment: async () => {
          throw new Error('API not available');
        },
        getPullRequestPolicyEvaluations: async () => [],
        requeuePolicyEvaluation: async () => {},
        votePullRequest: async () => {
          throw new Error('API not available');
        },
        setPullRequestAutoComplete: async () => {
          throw new Error('API not available');
        },
        publishPullRequest: async () => {
          throw new Error('API not available');
        },
        markPullRequestDraft: async () => {
          throw new Error('API not available');
        },
      },
      git: {
        cloneFromUrl: async () => ({
          success: false,
          error: 'API not available',
        }),
      },
      dialog: {
        openDirectory: async () => null,
        openImageFile: async () => null,
        openFiles: async () => null,
        openApplication: async () => null,
        saveFile: async () => null,
      },
      fs: {
        readPackageJson: async () => null,
        readFile: async () => null,
        getFileSize: async () => null,
        readImageAsDataUrl: async () => null,
        readSpreadsheetAsBase64: async () => null,
        getImageUrl: async () => null,
        listDirectory: async () => null,
        listProjectFiles: async () => [],
        writeAttachmentFile: async () => '',
        copyAttachmentFile: async () => ({ filePath: '', filename: '' }),
        deleteAttachmentFile: async () => false,
        getPathForFile: () => null,
      },
      settings: {
        get: async () => {
          throw new Error('API not available');
        },
        set: async () => {
          throw new Error('API not available');
        },
      },
      modelProfiles: {
        resolve: async () => {
          throw new Error('API not available');
        },
        activate: async () => {
          throw new Error('API not available');
        },
      },
      backendConfig: {
        getUserConfig: async () => {
          throw new Error('API not available');
        },
        setUserConfig: async () => {
          throw new Error('API not available');
        },
      },
      projectPromptPreface: {
        get: async () => {
          throw new Error('API not available');
        },
        set: async () => {
          throw new Error('API not available');
        },
      },
      globalPermissions: {
        get: async () => ({}),
        set: async () => {},
        addRule: async () => ({}),
        removeRule: async () => ({}),
        editRule: async () => ({}),
      },
      permissionEvents: {
        onChanged: () => () => {},
      },
      projectPermissions: {
        get: async () => ({}),
        addRule: async () => ({}),
        removeRule: async () => ({}),
        editRule: async () => ({}),
      },
      worktreeConfig: {
        getCopyEntries: async () => [],
        setCopyEntries: async () => [],
      },
      shell: {
        openInEditor: async () => {},
        openPath: async () => {},
        openTeamsJoinUrl: async () => {},
        getAvailableEditors: async () => [],
        getAgentCliStatus: async () => [],
        setupGlobalGitignore: async () => ({ success: true, path: '' }),
      },
      calendar: {
        listUpcomingMeetings: async () => [],
        listTodayMeetings: async () => [],
        revealMeeting: async () => {},
        suppressMeetingStartPopup: async () => {},
        setIgnoredMeetingIds: async () => {},
      },
      agent: {
        start: async () => {
          throw new Error('API not available');
        },
        stop: async () => {
          throw new Error('API not available');
        },
        stopAll: async () => {
          throw new Error('API not available');
        },
        restartSession: async () => {
          throw new Error('API not available');
        },
        respond: async () => {
          throw new Error('API not available');
        },
        sendMessage: async () => {
          throw new Error('API not available');
        },
        queuePrompt: async () => {
          throw new Error('API not available');
        },
        updateQueuedPrompt: async () => {
          throw new Error('API not available');
        },
        cancelQueuedPrompt: async () => {
          throw new Error('API not available');
        },
        getBackendModels: async () => [],
        getMessages: async () => [],
        getMessageCount: async () => 0,
        getMessagesWithRawData: async () => [],
        getResourceSnapshots: async () => [],
        getResourceHistory: async () => ({}),
        setHighFrequencyResourceSampling: async () => {},
        compactRawMessages: async () => {},
        reprocessNormalization: async () => 0,
        getPendingRequest: async () => null,
        getBackgroundTasks: async () => [],
        onEvent: () => () => {},
      },
      mobilePreview: {
        listDevices: async () => [],
        listSessions: async () => [],
        listDeviceAssignments: async () => [],
        captureScreenshot: async () => {
          throw new Error('API not available');
        },
        getAndroidToolStatus: async () => ({
          hostArch: 'unknown',
          sdkRoot: null,
          adbPath: null,
          emulatorPath: null,
          avdmanagerPath: null,
          sdkmanagerPath: null,
          missingTools: ['adb', 'emulator', 'avdmanager', 'sdkmanager'],
        }),
        listAndroidDeviceProfiles: async () => [],
        listAndroidSystemImages: async () => [],
        createAndroidDevice: async () => {},
        deleteAndroidDevice: async () => {},
        installAndroidSystemImage: async () => {},
        getIosToolStatus: async () => ({
          xcrunPath: null,
          missingTools: ['xcrun'],
        }),
        listIosRuntimes: async () => [],
        listIosDeviceTypes: async () => [],
        createIosDevice: async () => '',
        deleteIosDevice: async () => {},
        eraseIosDevice: async () => {},
        renameIosDevice: async () => {},
        getIosAppStatus: async () => {
          throw new Error('API not available');
        },
        cancelIosAppStatus: async () => false,
        restartIosApp: async () => {
          throw new Error('API not available');
        },
        launchExpo: async () => {
          throw new Error('API not available');
        },
        cancelExpoLaunch: async () => false,
        start: async () => {
          throw new Error('API not available');
        },
        attachSession: async () => {
          throw new Error('API not available');
        },
        detachSession: async () => {},
        stop: async () => {},
        sendInput: async () => {},
        openDeeplink: async () => {},
        openDevMenu: async () => {},
        reloadExpo: async () => ({ connectedClients: -1 }),
        waitForMetroClient: async () => false,
        listMetroPeers: async () => [],
        bootDevice: async () => ({ deviceId: '' }),
        forwardPort: async () => {},
        ensureMetroReverse: async () => ({
          reversed: false,
          alreadyPresent: false,
        }),
        setTextSize: async () => {},
        setColorScheme: async () => {},
        rotate: async () => {},
        startNativeLogs: async () => {
          throw new Error('API not available');
        },
        stopNativeLogs: async () => {},
        resolveReactNativeDevTools: async (params) => ({
          metroBaseUrl: `http://localhost:${params.metroPort}`,
          frontendUrl: null,
          targets: [],
          error: 'API not available',
        }),
        openReactNativeDevTools: async () => {},
        openEmbeddedReactNativeDevTools: async () => {
          throw new Error('API not available');
        },
        setEmbeddedReactNativeDevToolsBounds: async () => {},
        setEmbeddedReactNativeDevToolsVisibility: async () => {},
        reloadEmbeddedReactNativeDevTools: async () => {},
        closeEmbeddedReactNativeDevTools: async () => {},
        getAndroidAppStatus: async () => {
          throw new Error('API not available');
        },
        restartAndroidApp: async () => {
          throw new Error('API not available');
        },
        onNativeLogSession: () => () => {},
        onNativeLog: () => () => {},
        onFrame: () => () => {},
        onSession: () => () => {},
      },
      mobileBuildStore: {
        list: async () => [],
        build: async () => {
          throw new Error('API not available');
        },
        store: async () => {
          throw new Error('API not available');
        },
        install: async () => {
          throw new Error('API not available');
        },
        delete: async () => {
          throw new Error('API not available');
        },
        rename: async () => {
          throw new Error('API not available');
        },
      },
      debug: {
        log: async () => {},
        getTableNames: async () => [],
        getDatabaseSize: async () => ({
          bytes: 0,
          reclaimableBytes: 0,
          tables: [],
        }),
        countOldCompletedTasks: async () => ({ count: 0 }),
        deleteOldCompletedTasks: async () => ({ deletedCount: 0 }),
        queryTable: async () => ({ columns: [], rows: [], total: 0 }),
      },
      usage: {
        getAll: async () => ({}),
        getHistory: async () => [],
        getDashboard: async () => ({
          totals: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            providerCostUsd: 0,
            providerApiCostUsd: 0,
            requests: 0,
            taskCount: 0,
          },
          byDay: [],
          byFeature: [],
          byModel: [],
          byProject: [],
          topTasks: [],
          unknownPricing: [],
        }),
        getTaskUsage: async () => ({
          events: [],
          totals: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            providerCostUsd: 0,
            providerApiCostUsd: 0,
            requests: 0,
            taskCount: 0,
          },
        }),
      },
      workActivity: {
        record: async () => null,
        getRange: async () => [],
        deleteBefore: async () => {},
        deleteAll: async () => {},
      },
      timesheets: {
        listAdapters: async () => [],
        buildDraft: async (params) => ({
          provider: params.provider,
          displayName: params.provider,
          entries: [],
          warnings: [],
        }),
        sync: async (params) => ({
          provider: params.provider,
          status: 'unsupported',
          externalIds: [],
          message: 'API not available',
        }),
        authStatus: async () => ({
          configured: false,
          authenticated: false,
          baseUrl: '',
        }),
        login: async () => {
          throw new Error('API not available');
        },
        logout: async () => {},
        listSheets: async () => [],
        inspectSheet: async () => {
          throw new Error('API not available');
        },
        lookupAxisOptions: async (params) => ({
          axis: params.axis,
          options: [],
          selectedId: null,
        }),
        dryRun: async () => {
          throw new Error('API not available');
        },
        save: async () => {
          throw new Error('API not available');
        },
      },
      rateLimitSwap: {
        getStatus: async () => ({ active: false, swaps: [] }),
        resolve: async (backend) => ({ backend, swapped: false }),
        react: async ({ backend }) => ({ backend, swapped: false }),
      },
      usageDisplay: {
        saveSettings: async (value) => value,
      },
      codexbar: {
        getStatus: async () => ({
          installed: false,
          error: 'API not available',
        }),
        openInstallPage: async () => {},
      },
      copilotAuth: {
        requestDeviceCode: async () => {
          throw new Error('API not available');
        },
        completeDeviceLogin: async () => {
          throw new Error('API not available');
        },
      },
      projectCommands: {
        findByProjectId: async () => [],
        findAll: async () => [],
        findFavorites: async () => [],
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        reorder: async () => {},
      },
      projectCommandGroups: {
        findByProjectId: async () => [],
        findAll: async () => [],
        findFavorites: async () => [],
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        reorder: async () => {},
      },
      projectRunConfig: {
        reorder: async () => {},
      },
      runCommands: {
        startCommand: async () => ({
          isRunning: false,
          commands: [],
        }),
        startAdHocCommand: async () => ({
          isRunning: false,
          commands: [],
        }),
        startFavorite: async () => ({
          isRunning: false,
          commands: [],
        }),
        startFavoriteGroup: async () => ({
          isRunning: false,
          commands: [],
        }),
        startGroup: async () => ({
          isRunning: false,
          commands: [],
        }),
        stopCommand: async () => {},
        stopAll: async () => {},
        sendInput: async () => {},
        resetLogs: async () => 0,
        sendSignal: async () => {},
        getStatus: async () => ({
          isRunning: false,
          commands: [],
        }),
        getTaskIdsWithRunningCommands: async () => [],
        killPortsForCommand: async () => {},
        getPackageScripts: async () => ({
          scripts: [],
          packageManager: null,
          isWorkspace: false,
          workspacePackages: [],
        }),
        getProjectSuggestions: async () => ({ runCommands: [] }),
        saveProjectSuggestions: async (_projectPath, suggestions) => suggestions,
        onStatusChange: () => () => {},
        onLog: () => () => {},
        onLogsReset: () => () => {},
        onGroupAborted: () => () => {},
      },
      terminal: {
        ensure: async ({ sessionId }) => ({
          sessionId,
          backlog: '',
          offset: 0,
          isRunning: false,
          exitCode: null,
        }),
        write: async () => {},
        clear: async () => 0,
        resize: async () => {},
        close: async () => {},
        onData: () => () => {},
        onExit: () => () => {},
      },
      globalPrompt: {
        onShow: () => () => {},
        onDismiss: () => () => {},
        respond: async () => {},
      },
      mcpTemplates: {
        findAll: async () => [],
        findById: async () => undefined,
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        getPresets: async () => [],
        getEnabledForProject: async () => [],
      },
      projectMcpOverrides: {
        findByProjectId: async () => [],
        upsert: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
      },
      unifiedMcp: {
        getServers: async () => [],
        activate: async () => {},
        deactivate: async () => {},
        substituteVariables: async (commandTemplate) => commandTemplate,
      },
      globalMcp: {
        findAll: async () => [],
        findById: async () => undefined,
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        enable: async () => {
          throw new Error('API not available');
        },
        disable: async () => {
          throw new Error('API not available');
        },
        uninstall: async () => {},
        discover: async () => ({ groups: [], errors: [] }),
        import: async () => {
          throw new Error('API not available');
        },
      },
      claudeProjects: {
        findNonExistent: async () => ({ projects: [], contentHash: '' }),
        cleanup: async () => ({
          success: false,
          removedCount: 0,
          error: 'API not available',
        }),
      },
      unusedWorktrees: {
        scan: async () => ({
          worktrees: [],
          scannedProjects: 0,
          totalWorktrees: 0,
          activeWorktrees: 0,
          errors: [],
        }),
        cleanup: async () => ({
          removed: [],
          skipped: [],
          failed: [],
          freedBytes: 0,
        }),
      },
      completion: {
        complete: async () => null,
        test: async () => ({ success: false, error: 'API not available' }),
        saveSettings: async () => {},
        generateContext: async () => null,
        getDailyUsage: async () => ({
          date: '',
          promptTokens: 0,
          completionTokens: 0,
          requests: 0,
          costUsd: 0,
          inputCostUsd: 0,
          outputCostUsd: 0,
        }),
      },
      aiGeneration: {
        saveSettings: async () => {},
        saveBaseImage: async () => ({
          openAiApiKey: '',
          openAiImageGenerationEnabled: false,
          openAiImageModel: 'gpt-image-2',
          openAiLogoPromptContext: '',
          openAiBaseImageMode: 'builtin',
          openAiBaseImageBuiltin: 'geometric-adventurers',
          openAiBaseImagePath: null,
          openAiBaseImageName: null,
        }),
        listBaseImages: async () => ({
          mode: 'builtin',
          builtinId: 'geometric-adventurers',
          custom: null,
          builtin: [],
        }),
        setBaseImageSelection: async () => ({
          openAiApiKey: '',
          openAiImageGenerationEnabled: false,
          openAiImageModel: 'gpt-image-2',
          openAiLogoPromptContext: '',
          openAiBaseImageMode: 'builtin',
          openAiBaseImageBuiltin: 'geometric-adventurers',
          openAiBaseImagePath: null,
          openAiBaseImageName: null,
        }),
        removeBaseImage: async () => ({
          openAiApiKey: '',
          openAiImageGenerationEnabled: false,
          openAiImageModel: 'gpt-image-2',
          openAiLogoPromptContext: '',
          openAiBaseImageMode: 'builtin',
          openAiBaseImageBuiltin: 'geometric-adventurers',
          openAiBaseImagePath: null,
          openAiBaseImageName: null,
        }),
      },
      projectTodos: {
        list: async () => [],
        count: async () => ({ count: 0 }),
        create: async () => {
          throw new Error('API not available');
        },
        update: async () => {
          throw new Error('API not available');
        },
        delete: async () => {},
        reorder: async () => {},
      },
      agentManagement: {
        getAll: async () => [],
        getContent: async () => ({ name: '', description: '', content: '' }),
        create: async () => ({
          name: '',
          description: '',
          agentPath: '',
          managed: true,
          enabledBackends: { 'claude-code': true },
          editable: true,
        }),
        update: async () => ({
          name: '',
          description: '',
          agentPath: '',
          managed: true,
          enabledBackends: { 'claude-code': true },
          editable: true,
        }),
        delete: async () => {},
        disable: async () => {},
        enable: async () => {},
        migrationPreview: async () => ({ items: [] }),
        migrationExecute: async () => ({ results: [] }),
      },
      skillManagement: {
        getForStep: async () => [],
        getAll: async () => [],
        getAllUnified: async () => [],
        getContent: async () => ({ name: '', description: '', content: '' }),
        create: async () => ({
          name: '',
          description: '',
          source: 'user' as const,
          skillPath: '',
          enabledBackends: { 'claude-code': true },
          editable: true,
        }),
        update: async () => ({
          name: '',
          description: '',
          source: 'user' as const,
          skillPath: '',
          enabledBackends: { 'claude-code': true },
          editable: true,
        }),
        delete: async () => {},
        disable: async () => {},
        enable: async () => {},
        migrationPreview: async () => ({ items: [] }),
        migrationExecute: async () => ({ results: [] }),
        registrySearch: async () => ({ query: '', skills: [], count: 0 }),
        registryFetchContent: async () => ({
          name: '',
          description: '',
          content: '',
        }),
        registryInstall: async () => ({
          name: '',
          description: '',
          source: 'user' as const,
          skillPath: '',
          enabledBackends: { 'claude-code': true },
          editable: true,
        }),
        createWithAgent: async () => {
          throw new Error('API not available');
        },
        publishFromWorkspace: async () => [],
      },
      sourceManagement: {
        list: async () => [],
        addGithub: async () => {
          throw new Error('API not available');
        },
        refresh: async () => {
          throw new Error('API not available');
        },
        installItems: async () => {
          throw new Error('API not available');
        },
        updateInstall: async () => {
          throw new Error('API not available');
        },
        remove: async () => {
          throw new Error('API not available');
        },
      },
      prSnapshots: {
        record: async () => {},
      },
      notifications: {
        list: async () => [],
        getDesktopStatus: async () => ({
          supported: true,
          permission: 'granted',
          canOpenSettings: true,
        }),
        openSystemSettings: async () => true,
        markRead: async () => {},
        delete: async () => {},
        onNew: () => () => {},
        onOpenTask: () => () => {},
      },
      trackedPipelines: {
        list: async () => [],
        listAll: async () => [],
        toggle: async () => {},
        toggleVisible: async () => {},
        reorder: async () => {},
        discover: async () => [],
      },
      pipelines: {
        listRuns: async () => [],
        getBuild: async () => ({}) as AzureBuildDetail,
        getBuildTimeline: async () => ({}) as AzureBuildTimeline,
        getBuildLog: async () => '',
        getRelease: async () => ({}) as AzureReleaseDetail,
        listBranches: async () => [],
        getDefinitionParams: async () => ({}) as AzureBuildDefinitionDetail,
        getYamlParameters: async () => [],
        queueBuild: async () => ({}) as AzureBuildRun,
        createRelease: async () => ({}) as AzureRelease,
        cancelBuild: async () => {},
      },
      feed: {
        getItems: async () => [],
        getTaskItems: async () => [],
        getPullRequestItems: async () => [],
        getNoteItems: async () => [],
        getWorkItemItems: async () => [],
        createNote: async () => ({
          id: '',
          content: '',
          completedAt: null,
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        }),
        createWorkItemVerificationNote: async () => ({
          id: '',
          content: '',
          completedAt: null,
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        }),
        updateNote: async () => ({
          id: '',
          content: '',
          completedAt: null,
          sortOrder: 0,
          createdAt: '',
          updatedAt: '',
        }),
        deleteNote: async () => {},
      },
      app: {
        isDevMode: false,
        devBadgeLabel: undefined,
        hasExistingLocalStorageBucket: true,
        getIsPreviewMode: async () => false,
        reportLocalStorageBootBlocked: async () => '',
        getReloadUpdateInfo: async () => ({
          commitCount: 0,
          latestCommitHash: null,
        }),
        reloadPreview: async () => {},
        onReloadPreviewProgress: () => () => {},
      },
      system: {
        getMemoryUsage: async () => ({
          logicalCpuCount: 1,
          totalRssBytes: 0,
          mainProcess: {
            heapUsedBytes: 0,
            rssBytes: 0,
            cpuPercent: 0,
          },
          rendererProcess: {
            rssBytes: 0,
            privateBytes: 0,
            cpuPercent: 0,
          },
          gpuCpuPercent: 0,
        }),
      },
      debugLogs: {
        onBatch: () => () => {},
      },
      codeFolding: {
        getFoldRanges: async () => [],
      },
      onRateLimitSwap: () => () => {},
    } as Api);
