// Shared types used by both renderer and main process
// These are plain TypeScript types without database-specific dependencies

import type { AgentBackendType, PromptImagePart } from './agent-backend-types';
import {
  DEFAULT_OPENAI_LOGO_BASE_IMAGE_ID,
  isOpenAiLogoBaseImageId,
  type OpenAiBaseImageMode,
  type OpenAiLogoBaseImageId,
} from './openai-logo-bases';
import {
  DEFAULT_PROMPT_PREFACE_SETTING,
  isPromptPrefaceSetting,
} from './prompt-preface-types';
import {
  MODEL_ROLES,
  type ModelProfile,
  type ModelProfilesSetting,
  PROJECT_MODEL_POLICY_MODES,
  type ProjectModelPolicy,
  type RoleBinding,
} from './model-profiles';
import type { PermissionScope } from './permission-types';
import type { ProjectPriority } from './feed-types';
import type { UsageProviderType } from './usage-types';
import type { WorkItemDisplayConfig } from './work-item-display-config-types';
import type { WorkItemTitleParserSetting } from './work-item-title-parser-types';

export type {
  WorkItemTitleParserRule,
  WorkItemTitleParserSetting,
} from './work-item-title-parser-types';

export type {
  WorkItemDisplayConfig,
  WorkItemDetailLayout,
  WorkItemRowConfig,
  WorkItemTabConfig,
  WorkItemTabId,
} from './work-item-display-config-types';


export type {
  EffectiveProjectModelPolicy,
  ModelOverride,
  ModelProfile,
  ModelProfilesSetting,
  ModelRole,
  ProjectModelPolicy,
  ProjectModelPolicyMode,
  ResolvedModel,
  RoleBinding,
} from './model-profiles';

export type ProviderType = 'azure-devops' | 'github' | 'gitlab';

// Token metadata - sensitive token value never exposed to renderer
export interface Token {
  id: string;
  label: string;
  providerType: ProviderType;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewToken {
  id?: string;
  label: string;
  token: string; // Plain token sent during creation, never returned
  providerType: ProviderType;
  expiresAt?: string | null;
  createdAt?: string;
  updatedAt: string;
}

export interface UpdateToken {
  label?: string;
  token?: string; // Optional: only when refreshing
  expiresAt?: string | null;
  updatedAt?: string;
}

export type ProjectType = 'local' | 'git-provider' | 'system';
export type TaskType = 'agent' | 'skill-creation' | 'feature-map' | 'pr-review';
export type PrWorkspaceState = 'active' | 'cleanup-pending' | 'kept';
export type PrWorkspaceResolutionResult = {
  action: 'deleted' | 'kept';
  taskIds: string[];
};
export type TaskStatus =
  | 'running'
  | 'waiting'
  | 'completed'
  | 'errored'
  | 'interrupted';
export type InteractionMode = 'ask' | 'auto' | 'plan';

export type MobilePreviewIntegrationMode = 'auto' | 'enabled' | 'disabled';
export type MobilePreviewProjectStack =
  | 'expo'
  | 'react-native'
  | 'ios'
  | 'android';
export type MobilePreviewDetectionConfidence = 'high' | 'medium' | 'low';

export interface MobilePreviewDetectedApp {
  path: string;
  stacks: MobilePreviewProjectStack[];
  androidProjectPath?: string | null;
  detectedAndroidPackageName?: string | null;
  detectedIosBundleId?: string | null;
  detectedAppScheme?: string | null;
  detectedDependenciesInstallCommand?: string | null;
  detectedMetroStartCommand?: string | null;
  detectedAndroidPrebuildCommand?: string | null;
  detectedIosPrebuildCommand?: string | null;
  detectedAndroidBuildCommand?: string | null;
  detectedIosBuildCommand?: string | null;
  confidence: MobilePreviewDetectionConfidence;
  reasons: string[];
}

export interface MobilePreviewProjectConfig {
  mode: MobilePreviewIntegrationMode;
  selectedAppPath: string | null;
  androidProjectPath?: string | null;
  androidPackageName?: string | null;
  detectedApps: MobilePreviewDetectedApp[];
  detectionUpdatedAt: string | null;
  packageManager?: 'pnpm' | 'npm' | 'yarn' | 'bun' | null;
  dependenciesInstallCommand?: string | null;
  metroPort?: number;
  metroStartCommand?: string | null;
  androidPrebuildCommand?: string | null;
  iosPrebuildCommand?: string | null;
  androidBuildCommand?: string | null;
  iosBuildCommand?: string | null;
  iosBundleId?: string | null;
  /** URL scheme used to deeplink into the app (dev builds use `exp+<scheme>://`). */
  appScheme?: string | null;
  mobilePreviewRecordingFolder?: string | null;
}

export const DEFAULT_MOBILE_PREVIEW_PROJECT_CONFIG: MobilePreviewProjectConfig =
  {
    mode: 'auto',
    selectedAppPath: null,
    androidProjectPath: null,
    androidPackageName: null,
    detectedApps: [],
    detectionUpdatedAt: null,
    packageManager: null,
    dependenciesInstallCommand: null,
    metroPort: 8081,
    metroStartCommand: null,
    androidPrebuildCommand: null,
    iosPrebuildCommand: null,
    androidBuildCommand: null,
    iosBuildCommand: null,
    iosBundleId: null,
    appScheme: null,
  };

export function isMobilePreviewProjectConfig(
  value: unknown,
): value is MobilePreviewProjectConfig {
  if (!value || typeof value !== 'object') return false;
  const config = value as Record<string, unknown>;
  return (
    (config.mode === 'auto' ||
      config.mode === 'enabled' ||
      config.mode === 'disabled') &&
    (typeof config.selectedAppPath === 'string' ||
      config.selectedAppPath === null) &&
    (typeof config.androidProjectPath === 'string' ||
      config.androidProjectPath === null ||
      config.androidProjectPath === undefined) &&
    (typeof config.iosBundleId === 'string' ||
      config.iosBundleId === null ||
      config.iosBundleId === undefined) &&
    Array.isArray(config.detectedApps) &&
    (typeof config.detectionUpdatedAt === 'string' ||
      config.detectionUpdatedAt === null)
  );
}

export function isMobilePreviewProjectEnabled(
  config: MobilePreviewProjectConfig | null | undefined,
) {
  if (!config) return false;
  if (config.mode === 'disabled') return false;
  if (config.mode === 'enabled') return true;
  return config.detectedApps.length > 0;
}

export interface TaskTodoItem {
  id: string;
  title: string;
  checked: boolean;
}

export interface BackendInteractionModeOption {
  value: InteractionMode;
  label: string;
  description: string;
}

const CLAUDE_CODE_INTERACTION_MODE_OPTIONS = [
  {
    value: 'ask',
    label: 'Ask',
    description: 'All tools require approval',
  },
  {
    value: 'auto',
    label: 'Auto',
    description: 'All tools auto-approved',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Planning only, no execution',
  },
] as const satisfies readonly BackendInteractionModeOption[];

const OPENCODE_INTERACTION_MODE_OPTIONS = [
  {
    value: 'auto',
    label: 'Build',
    description: 'Default coding agent with full tools',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Planning agent with restricted edits/bash',
  },
] as const satisfies readonly BackendInteractionModeOption[];

const CODEX_INTERACTION_MODE_OPTIONS = [
  {
    value: 'auto',
    label: 'Build',
    description: 'Tools run without approval',
  },
  {
    value: 'ask',
    label: 'Ask',
    description: 'Ask for approval before tools run',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Planning only, no execution',
  },
] as const satisfies readonly BackendInteractionModeOption[];

export const COPILOT_INTERACTION_MODE_OPTIONS =
  OPENCODE_INTERACTION_MODE_OPTIONS;

export const BACKEND_INTERACTION_MODE_OPTIONS: Record<
  AgentBackendType,
  readonly BackendInteractionModeOption[]
> = {
  'claude-code': CLAUDE_CODE_INTERACTION_MODE_OPTIONS,
  opencode: OPENCODE_INTERACTION_MODE_OPTIONS,
  codex: CODEX_INTERACTION_MODE_OPTIONS,
  copilot: COPILOT_INTERACTION_MODE_OPTIONS,
  vibe: CLAUDE_CODE_INTERACTION_MODE_OPTIONS,
};

const EMPTY_INTERACTION_MODE_OPTIONS: readonly BackendInteractionModeOption[] =
  [];

export function getInteractionModeOptions({
  backend,
}: {
  backend: AgentBackendType;
}): readonly BackendInteractionModeOption[] {
  return BACKEND_INTERACTION_MODE_OPTIONS[backend] ?? EMPTY_INTERACTION_MODE_OPTIONS;
}

export function isInteractionModeSupportedByBackend({
  backend,
  mode,
}: {
  backend: AgentBackendType;
  mode: InteractionMode;
}): boolean {
  return getInteractionModeOptions({ backend }).some(
    (option) => option.value === mode,
  );
}

export function getDefaultInteractionModeForBackend({
  backend,
}: {
  backend: AgentBackendType;
}): InteractionMode {
  return getInteractionModeOptions({ backend })[0]?.value ?? 'ask';
}

export function normalizeInteractionModeForBackend({
  backend,
  mode,
}: {
  backend: AgentBackendType | null;
  mode: InteractionMode;
}): InteractionMode {
  if (!backend) return mode;

  if (isInteractionModeSupportedByBackend({ backend, mode })) {
    return mode;
  }

  return getDefaultInteractionModeForBackend({ backend });
}

// 'default' means use the backend's default model.
// Other values are backend-specific model identifiers (e.g. 'sonnet', 'openai/gpt-5.1-codex').
export type ModelPreference = 'default' | (string & {});
export type ThinkingEffort =
  | 'default'
  | 'minimal'
  | 'none'
  | 'low'
  | 'medium'
  | 'high'
  | 'max'
  | 'xhigh';

export interface Provider {
  id: string;
  type: ProviderType;
  label: string;
  baseUrl: string;
  tokenId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewProvider {
  id?: string;
  type: ProviderType;
  label: string;
  baseUrl: string;
  tokenId: string;
  createdAt?: string;
  updatedAt: string;
}

export interface UpdateProvider {
  type?: ProviderType;
  label?: string;
  baseUrl?: string;
  tokenId?: string | null;
  updatedAt?: string;
}

export interface BranchInfo {
  name: string;
  lastCommitDate: string;
  isCheckedOut?: boolean;
}

/**
 * Working-tree and remote-tracking state of a project's main repository.
 * `ahead`/`behind` are null when the branch has no upstream configured.
 */
export interface ProjectGitStatus {
  isGitRepository: boolean;
  /**
   * False for a freshly `git init`-ed repo whose HEAD is still unborn. The
   * panel offers to create the first commit in that state, so it needs to tell
   * "no commits yet" apart from "not a repo at all".
   */
  hasCommits: boolean;
  /**
   * True when some ref in the repo holds a commit even though the checked-out
   * branch has none — an orphan branch. Lets the panel tell "brand new
   * project" apart from "repo with history, sitting on an orphan branch",
   * which are the same unborn HEAD but very different situations to explain.
   */
  hasCommitsElsewhere: boolean;
  branch: string;
  isDetached: boolean;
  upstream: string | null;
  ahead: number | null;
  behind: number | null;
  remoteUrl: string | null;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
}

/** Which bucket of `ProjectGitStatus`'s counts a changed path falls into. */
export type ProjectWorkingTreeFileState =
  | 'staged'
  | 'unstaged'
  | 'untracked'
  | 'conflicted';

/**
 * A single changed path in the working tree.
 *
 * A file edited both in the index and on disk is reported once per side, which
 * is what makes the totals here line up with `ProjectGitStatus`'s counts.
 */
export interface ProjectWorkingTreeFile {
  path: string;
  state: ProjectWorkingTreeFileState;
}

/**
 * A branch/tag pointing at a commit. Read from `--decorate=full`, so the kind
 * comes from git's own ref namespace rather than being guessed from the name —
 * a local branch called `team/feature` is indistinguishable from a remote one
 * by string shape alone.
 */
export interface ProjectGitRef {
  /** Display name with the `refs/heads/`-style namespace stripped. */
  name: string;
  kind: 'branch' | 'remote' | 'tag' | 'other';
  /** True when HEAD is currently on this ref. */
  isHead: boolean;
}

export interface ProjectGitCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  date: string;
  refs: ProjectGitRef[];
  subject: string;
}

/**
 * One line of `git log --graph` output. `graph` holds the raw lane characters
 * git drew for this row; `commit` is null for connector-only rows (the lines
 * git emits between commits to route merge edges).
 */
export interface ProjectGitGraphRow {
  graph: string;
  commit: ProjectGitCommit | null;
}

/**
 * History filters applied by the project panel.
 *
 * These are resolved by git rather than in the renderer: the pane only holds a
 * page of commits at a time, so filtering client-side would search a fraction
 * of the repository while reporting a match count for the whole of it.
 */
export interface ProjectGitLogFilter {
  /** Free-text query matched against commit subjects, or a commit hash prefix. */
  query?: string;
  /**
   * Branches to walk. Empty or omitted walks every ref, matching the
   * unfiltered graph.
   */
  branches?: string[];
}

/** How a commit search query was interpreted, so the UI can say which it used. */
export type ProjectGitSearchKind = 'text' | 'hash';

export interface ProjectGitSearchMeta {
  kind: ProjectGitSearchKind;
}

export type ProjectCommitFileStatus = 'added' | 'modified' | 'deleted';

export interface ProjectCommitDiffFile {
  path: string;
  status: ProjectCommitFileStatus;
  additions: number;
  deletions: number;
}

/**
 * A commit's metadata plus the files it touched.
 *
 * `additions`/`deletions` are summed from the per-file numstat so the pane's
 * header does not need a second pass over the files.
 */
export interface ProjectCommitDetail {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  authorEmail: string;
  date: string;
  subject: string;
  body: string;
  refs: ProjectGitRef[];
  files: ProjectCommitDiffFile[];
  additions: number;
  deletions: number;
  /** True when the file list was capped; the pane says so rather than lying. */
  truncated: boolean;
}

/**
 * Both sides of one file in a commit, for the diff viewer.
 *
 * Added files have an empty `oldContent` and deleted files an empty
 * `newContent`; `isBinary` short-circuits both, since rendering bytes as text
 * would produce a meaningless diff.
 */
export interface ProjectCommitFileContent {
  oldContent: string;
  newContent: string;
  isBinary: boolean;
}

export interface DetectedProjectLogo {
  path: string;
  label: string;
  source: 'web' | 'ios' | 'android' | 'asset';
}

export interface ProjectLogoHistoryItem {
  id: string;
  projectId: string;
  path: string;
  createdAt: string;
}

export interface ProjectFeatureMapItem {
  id: string;
  name: string;
  summary: string;
  key_files: string[];
  children: ProjectFeatureMapItem[];
}

export interface ProjectFeatureMap {
  features: ProjectFeatureMapItem[];
  generatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  type: ProjectType;
  providerId: string | null;
  remoteUrl: string | null;
  color: string;
  logoPath: string | null;
  logoSource: 'uploaded' | 'generated' | null;
  sortOrder: number;
  worktreesPath: string | null;
  defaultBranch: string | null;
  repoProviderId: string | null;
  repoProjectId: string | null;
  repoProjectName: string | null;
  repoId: string | null;
  repoName: string | null;
  workItemProviderId: string | null;
  workItemProjectId: string | null;
  workItemProjectName: string | null;
  workItemTitleParser: WorkItemTitleParserSetting | null;
  workItemDisplayConfig: WorkItemDisplayConfig | null;
  showWorkItemsInFeed: boolean;
  showPrsInFeed: boolean;
  autoPullSourceBranch: boolean;
  commitWithNoVerify: boolean;
  queuePrAutoComplete: boolean;
  autoAcceptOnTaskCreation: boolean;
  /**
   * @deprecated Replaced by `modelPolicy` + model profiles. The underlying
   * column was dropped in migration 093, so this is now always `undefined` at
   * runtime; the remaining readers all fall back to the global default. Drop
   * the last readers, then this field.
   */
  defaultAgentBackend?: AgentBackendType | null; // null/absent = use global default
  /**
   * @deprecated Replaced by `modelPolicy` + model profiles. The underlying
   * column was dropped in migration 093, so this is now always `undefined` at
   * runtime; the remaining readers all fall back to the global default. Drop
   * the last readers, then this field.
   */
  defaultAgentModelPreference?: ModelPreference | null;
  /** Per-project model constraint. Null/absent = `{ mode: 'inherit' }`. */
  modelPolicy?: ProjectModelPolicy | null;
  completionContext: string | null;
  summary: string | null;
  aiSkillSlots: AiSkillSlotsSetting | null;
  mobilePreviewConfig?: MobilePreviewProjectConfig;
  protectedBranches: string[];
  favoriteBranches: string[];
  prPriority: ProjectPriority;
  workItemPriority: ProjectPriority;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewProject {
  id?: string;
  name: string;
  path: string;
  type: ProjectType;
  providerId?: string | null;
  remoteUrl?: string | null;
  color: string;
  logoPath?: string | null;
  logoSource?: 'uploaded' | 'generated' | null;
  sortOrder?: number;
  defaultBranch?: string | null;
  repoProviderId?: string | null;
  repoProjectId?: string | null;
  repoProjectName?: string | null;
  repoId?: string | null;
  repoName?: string | null;
  workItemProviderId?: string | null;
  workItemProjectId?: string | null;
  workItemProjectName?: string | null;
  workItemTitleParser?: WorkItemTitleParserSetting | null;
  workItemDisplayConfig?: WorkItemDisplayConfig | null;
  showWorkItemsInFeed?: boolean;
  showPrsInFeed?: boolean;
  autoPullSourceBranch?: boolean;
  commitWithNoVerify?: boolean;
  queuePrAutoComplete?: boolean;
  autoAcceptOnTaskCreation?: boolean;
  // `modelPolicy` is deliberately absent here: it is written through the
  // dedicated `ProjectRepository.setModelPolicy` path (T3), not through the
  // generic project create/update payload, which spreads its fields straight
  // into SQLite and cannot carry an object.
  completionContext?: string | null;
  summary?: string | null;
  aiSkillSlots?: AiSkillSlotsSetting | null;
  mobilePreviewConfig?: MobilePreviewProjectConfig;
  protectedBranches?: string[];
  favoriteBranches?: string[];
  prPriority?: ProjectPriority;
  workItemPriority?: ProjectPriority;
  archivedAt?: string | null;
  createdAt?: string;
  updatedAt: string;
}

export interface UpdateProject {
  name?: string;
  path?: string;
  type?: ProjectType;
  providerId?: string | null;
  remoteUrl?: string | null;
  color?: string;
  logoPath?: string | null;
  logoSource?: 'uploaded' | 'generated' | null;
  sortOrder?: number;
  worktreesPath?: string | null;
  defaultBranch?: string | null;
  repoProviderId?: string | null;
  repoProjectId?: string | null;
  repoProjectName?: string | null;
  repoId?: string | null;
  repoName?: string | null;
  workItemProviderId?: string | null;
  workItemProjectId?: string | null;
  workItemProjectName?: string | null;
  workItemTitleParser?: WorkItemTitleParserSetting | null;
  workItemDisplayConfig?: WorkItemDisplayConfig | null;
  showWorkItemsInFeed?: boolean;
  showPrsInFeed?: boolean;
  autoPullSourceBranch?: boolean;
  commitWithNoVerify?: boolean;
  queuePrAutoComplete?: boolean;
  autoAcceptOnTaskCreation?: boolean;
  // `modelPolicy` is deliberately absent here: it is written through the
  // dedicated `ProjectRepository.setModelPolicy` path (T3), not through the
  // generic project create/update payload, which spreads its fields straight
  // into SQLite and cannot carry an object.
  completionContext?: string | null;
  summary?: string | null;
  aiSkillSlots?: AiSkillSlotsSetting | null;
  mobilePreviewConfig?: MobilePreviewProjectConfig;
  protectedBranches?: string[];
  favoriteBranches?: string[];
  prPriority?: ProjectPriority;
  workItemPriority?: ProjectPriority;
  archivedAt?: string | null;
  updatedAt?: string;
}

/**
 * A project environment variable as seen by the renderer.
 *
 * Secret values are intentionally absent: `value` is null when `isSecret` is
 * true, so a secret can be replaced or deleted from the UI but never read back.
 */
export interface ProjectEnvVar {
  id: string;
  projectId: string;
  key: string;
  value: string | null;
  isSecret: boolean;
  /**
   * True when a stored secret can no longer be decrypted (keychain reset, or
   * the database moved between machines). The variable is skipped at run time,
   * so the UI must prompt the user to re-enter its value.
   */
  decryptionFailed: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewProjectEnvVar {
  projectId: string;
  key: string;
  value: string;
  isSecret?: boolean;
  sortOrder?: number;
}

export interface UpdateProjectEnvVar {
  key?: string;
  /** Omit to keep the stored value; required when switching a var to secret. */
  value?: string;
  isSecret?: boolean;
  sortOrder?: number;
}

export interface Task {
  id: string;
  projectId: string;
  type: TaskType;
  name: string | null;
  prompt: string;
  status: TaskStatus;
  worktreePath: string | null;
  startCommitHash: string | null;
  sourceBranch: string | null;
  branchName: string | null;
  prWorkspaceState: PrWorkspaceState | null;
  hasUnread: boolean;
  userCompleted: boolean;
  workItemIds: string[] | null;
  workItemUrls: string[] | null;
  pullRequestId: string | null;
  pullRequestUrl: string | null;
  pendingMessage: string | null;
  todoItems: TaskTodoItem[];
  parentTaskId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewTask {
  id?: string;
  projectId: string;
  type?: TaskType;
  name?: string | null;
  prompt: string;
  /** Transient image attachments (not persisted in tasks table) */
  images?: PromptImagePart[];
  status?: TaskStatus;
  worktreePath?: string | null;
  startCommitHash?: string | null;
  sourceBranch?: string | null;
  branchName?: string | null;
  prWorkspaceState?: PrWorkspaceState | null;
  hasUnread?: boolean;
  userCompleted?: boolean;
  workItemIds?: string[] | null;
  workItemUrls?: string[] | null;
  updateWorkItemStatus?: boolean;
  pullRequestId?: string | null;
  pullRequestUrl?: string | null;
  pendingMessage?: string | null;
  todoItems?: TaskTodoItem[];
  parentTaskId?: string | null;
  createdAt?: string;
  updatedAt: string;
}

export interface UpdateTask {
  projectId?: string;
  name?: string | null;
  prompt?: string;
  status?: TaskStatus;
  worktreePath?: string | null;
  startCommitHash?: string | null;
  sourceBranch?: string | null;
  branchName?: string | null;
  prWorkspaceState?: PrWorkspaceState | null;
  hasUnread?: boolean;
  userCompleted?: boolean;
  workItemIds?: string[] | null;
  workItemUrls?: string[] | null;
  pullRequestId?: string | null;
  pullRequestUrl?: string | null;
  pendingMessage?: string | null;
  todoItems?: TaskTodoItem[];
  parentTaskId?: string | null;
  updatedAt?: string;
}

export type TaskStepStatus =
  | 'pending'
  | 'ready'
  | 'running'
  | 'completed'
  | 'errored'
  | 'interrupted';

export type TaskStepType =
  | 'agent'
  | 'create-pull-request'
  | 'fork'
  | 'pr-review'
  | 'review'
  | 'skill-creation'
  | 'feature-map';

/** Meta for `create-pull-request` steps — params + result after execution */
export interface CreatePullRequestStepMeta {
  title?: string;
  description?: string;
  targetBranch?: string;
  draft?: boolean;
  /** Set after the PR is created */
  pullRequestId?: string;
  pullRequestUrl?: string;
}

/** Meta for `fork` steps — tracks the origin of the fork */
export interface ForkStepMeta {
  forkedFromStepId: string;
  /** Snapshot of the session ID at the time of forking */
  forkedFromSessionId?: string;
}

/** Meta for `pr-review` steps — review comments parsed from agent output */
export interface PrReviewStepMeta {
  pullRequestId: number;
  projectId: string;
  comments: Array<{
    filePath: string;
    lineNumber: number;
    comment: string;
    enabled: boolean;
  }>;
  parseError?: string;
  submissionError?: string;
  submittedAt?: string;
  submittedCount?: number;
}

/** Meta for PR review chat steps anchored to selected diff text */
export interface PrReviewChatStepMeta {
  kind: 'pr-review-chat';
  pullRequestId: number;
  filePath: string;
  lineStart: number;
  lineEnd?: number;
  side?: 'old' | 'new';
  selectedText: string;
}

/** Config for a single reviewer in a review step */
export interface ReviewerConfig {
  id: string;
  label: string;
  focusPrompt: string;
  backend: AgentBackendType;
  model?: ModelPreference;
  thinkingEffort?: ThinkingEffort;
}

/** Meta for `review` steps — single agent session using MCP tools for parallel review */
export interface ReviewStepMeta {
  reviewers: ReviewerConfig[];
  /** Work item context injected into reviewer prompts (e.g. from PR-linked work items) */
  workItemContext?: string;
}

/** Meta for skill-creation steps — workspace and publish tracking */
export interface SkillCreationStepMeta {
  /** Whether this is a new skill or improving an existing one */
  mode: 'create' | 'improve';
  /** Absolute path to the task workspace dir */
  workspacePath: string;
  /** Absolute path to the original skill (for 'improve' mode) */
  sourceSkillPath?: string;
  /** Backends to enable when publishing */
  enabledBackends: AgentBackendType[];
  /** Whether the skill has been published from this workspace */
  published?: boolean;
}

export interface FeatureMapStepMeta {
  projectId: string;
  projectPath: string;
  tempDir: string;
  tempFilePath: string;
  savedFilePath: string;
  saved?: boolean;
  draftValidation?: FeatureMapDraftValidation;
}

export type FeatureMapDraftValidation =
  | {
      status: 'valid';
      validatedAt: string;
      featureCount: number;
    }
  | {
      status: 'invalid';
      validatedAt: string;
      error: string;
    };

export type TaskStepMeta =
  | CreatePullRequestStepMeta
  | ForkStepMeta
  | PrReviewStepMeta
  | PrReviewChatStepMeta
  | ReviewStepMeta
  | SkillCreationStepMeta
  | FeatureMapStepMeta
  | Record<string, never>;

export function isPrReviewChatStepMeta(
  meta: TaskStepMeta | null | undefined,
): meta is PrReviewChatStepMeta {
  if (!meta) return false;
  const m = meta as PrReviewChatStepMeta;
  return (
    m.kind === 'pr-review-chat' &&
    typeof m.pullRequestId === 'number' &&
    typeof m.filePath === 'string' &&
    typeof m.lineStart === 'number' &&
    (m.lineEnd === undefined || typeof m.lineEnd === 'number') &&
    (m.side === undefined || m.side === 'old' || m.side === 'new') &&
    typeof m.selectedText === 'string'
  );
}

/** Type guard for SkillCreationStepMeta */
export function isSkillCreationStepMeta(
  meta: TaskStepMeta | null | undefined,
): meta is SkillCreationStepMeta {
  if (!meta) return false;
  const m = meta as SkillCreationStepMeta;
  return (
    typeof m.workspacePath === 'string' &&
    (m.mode === 'create' || m.mode === 'improve') &&
    Array.isArray(m.enabledBackends)
  );
}

export function isFeatureMapStepMeta(
  meta: TaskStepMeta | null | undefined,
): meta is FeatureMapStepMeta {
  if (!meta) return false;
  const m = meta as FeatureMapStepMeta;
  return (
    typeof m.projectId === 'string' &&
    typeof m.projectPath === 'string' &&
    typeof m.tempDir === 'string' &&
    typeof m.tempFilePath === 'string' &&
    typeof m.savedFilePath === 'string'
  );
}

export interface TaskStep {
  id: string;
  taskId: string;
  name: string;
  type: TaskStepType;
  dependsOn: string[];
  promptTemplate: string;
  resolvedPrompt: string | null;
  status: TaskStepStatus;
  sessionId: string | null;
  interactionMode: InteractionMode | null;
  modelPreference: ModelPreference | null;
  thinkingEffort: ThinkingEffort | null;
  agentBackend: AgentBackendType | null;
  output: string | null;
  images: PromptImagePart[] | null;
  meta: TaskStepMeta;
  sessionRules: PermissionScope;
  autoStart: boolean;
  archivedAt?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewTaskStep {
  id?: string;
  taskId: string;
  name: string;
  type?: TaskStepType;
  dependsOn?: string[];
  promptTemplate: string;
  interactionMode?: InteractionMode | null;
  modelPreference?: ModelPreference | null;
  thinkingEffort?: ThinkingEffort | null;
  agentBackend?: AgentBackendType | null;
  images?: PromptImagePart[] | null;
  meta?: TaskStepMeta;
  sessionRules?: PermissionScope;
  autoStart?: boolean;
  sortOrder?: number;
}

export interface UpdateTaskStep {
  name?: string;
  type?: TaskStepType;
  dependsOn?: string[];
  promptTemplate?: string;
  resolvedPrompt?: string | null;
  status?: TaskStepStatus;
  sessionId?: string | null;
  interactionMode?: InteractionMode | null;
  modelPreference?: ModelPreference | null;
  thinkingEffort?: ThinkingEffort | null;
  agentBackend?: AgentBackendType | null;
  output?: string | null;
  images?: PromptImagePart[] | null;
  meta?: TaskStepMeta;
  sessionRules?: PermissionScope;
  autoStart?: boolean;
  archivedAt?: string | null;
  sortOrder?: number;
}

export interface ProjectTodo {
  id: string;
  projectId: string;
  content: string;
  sortOrder: number;
  createdAt: string;
}

// Editor settings
export interface PresetEditor {
  id: string;
  label: string;
  command: string;
  appName: string; // For macOS app detection
}

export const PRESET_EDITORS: PresetEditor[] = [
  {
    id: 'vscode',
    label: 'VS Code',
    command: 'code',
    appName: 'Visual Studio Code',
  },
  { id: 'cursor', label: 'Cursor', command: 'cursor', appName: 'Cursor' },
  { id: 'zed', label: 'Zed', command: 'zed', appName: 'Zed' },
  {
    id: 'webstorm',
    label: 'WebStorm',
    command: 'webstorm',
    appName: 'WebStorm',
  },
  {
    id: 'sublime',
    label: 'Sublime Text',
    command: 'subl',
    appName: 'Sublime Text',
  },
];

export type EditorSetting =
  | { type: 'preset'; id: string }
  | { type: 'command'; command: string }
  | { type: 'app'; path: string; name: string };

// Backend settings
export interface BackendsSetting {
  enabledBackends: AgentBackendType[];
}

// Completion settings (Mistral FIM autocomplete)
export interface CompletionSetting {
  enabled: boolean;
  apiKey: string; // Stored encrypted
  model: string;
  serverUrl: string; // Mistral server URL override (default: codestral.mistral.ai)
}

export interface UsageDisplaySetting {
  enabledProviders: UsageProviderType[];
  copilotToken?: string;
  useCodexBar?: boolean;
}

export interface AppearanceSetting {
  reduceMotion: boolean;
}

export type OpenCodeProcessMode = 'standalone' | 'shared';

export interface OpenCodeProcessSetting {
  mode: OpenCodeProcessMode;
}

export interface EditorAutomationSetting {
  closeWindowsOnTaskCompletion: boolean;
}

export interface RawMessageCleanupSetting {
  enabled: boolean;
  retentionHours: number;
}

export interface AgentMemorySetting {
  enabled: boolean;
  extractionIntervalMinutes: number;
  /** @deprecated Replaced by the `memory` role of the active model profile (T16 removes it). */
  extractionBackend: AgentBackendType;
  /** @deprecated Replaced by the `memory` role of the active model profile (T16 removes it). */
  extractionModel: ModelPreference;
  /** @deprecated Replaced by the `memory` role of the active model profile (T16 removes it). */
  extractionThinkingEffort: ThinkingEffort;
}

export const DEFAULT_AGENT_MEMORY_EXTRACTION_INTERVAL_MINUTES = 24 * 60;
export const AGENT_MEMORY_EXTRACTION_BACKENDS = [
  'claude-code',
  'opencode',
] as const satisfies readonly AgentBackendType[];
export const DEFAULT_AGENT_MEMORY_EXTRACTION_BACKEND: AgentBackendType =
  'claude-code';
export const DEFAULT_AGENT_MEMORY_EXTRACTION_MODEL: ModelPreference = 'haiku';
export const DEFAULT_AGENT_MEMORY_EXTRACTION_THINKING_EFFORT: ThinkingEffort =
  'default';

export type TaskNotificationEvent =
  | 'completed'
  | 'permission-required'
  | 'question'
  | 'errored';

export type TaskNotificationMode = 'disabled' | 'background' | 'always';

export interface TaskEventNotificationsSetting {
  modes: Record<TaskNotificationEvent, TaskNotificationMode>;
}

export const DEFAULT_TASK_NOTIFICATION_MODES: Record<
  TaskNotificationEvent,
  TaskNotificationMode
> = {
  completed: 'background',
  'permission-required': 'background',
  question: 'background',
  errored: 'background',
};

export interface CalendarNotificationsSetting {
  enabled: boolean;
  leadTimeMinutes: number;
  showStartWindow: boolean;
  meetingJoinTarget: import('./teams-url').TeamsMeetingJoinTarget;
}

export const DEFAULT_CALENDAR_NOTIFICATION_LEAD_TIME_MINUTES = 5;

export interface EureciaSetting {
  baseUrl: string;
  axis1Label: string;
  axis2Label: string;
  axis3Label: string;
}

export interface AiSkillSlotConfig {
  backend: AgentBackendType;
  model: string;
  thinkingEffort?: ThinkingEffort;
  skillName: string | null; // null = built-in default prompt
}

export const DEFAULT_PROJECT_FEATURE_MAP_SLOT: AiSkillSlotConfig = {
  backend: 'claude-code',
  model: 'haiku',
  thinkingEffort: 'default',
  skillName: 'project-feature-mapping',
};

export const DEFAULT_WORK_ITEM_SUMMARY_SLOT: AiSkillSlotConfig = {
  backend: 'claude-code',
  model: 'haiku',
  thinkingEffort: 'default',
  skillName: 'work-item-summary',
};

export interface AiGenerationSetting {
  openAiApiKey: string; // Stored encrypted
  openAiImageGenerationEnabled?: boolean;
  openAiImageModel?: string;
  openAiLogoPromptContext?: string;
  openAiBaseImageMode?: OpenAiBaseImageMode;
  openAiBaseImageBuiltin?: OpenAiLogoBaseImageId;
  openAiBaseImagePath?: string | null;
  openAiBaseImageName?: string | null;
}

export function isOpenAiImageModel(model: string): boolean {
  return model.trim().startsWith('gpt-image');
}

export type AiSkillSlotKey =
  | 'merge-commit-message'
  | 'commit-message'
  | 'pr-description'
  | 'task-name'
  | 'verification-note'
  | 'project-summary'
  | 'project-feature-map'
  | 'work-item-summary'
  | 'logo-generation';
export type AiSkillSlotsSetting = Partial<
  Record<AiSkillSlotKey, AiSkillSlotConfig>
>;

// Settings validation
export interface SettingDefinition<T> {
  defaultValue: T;
  validate: (value: unknown) => value is T;
}

function isEditorSetting(v: unknown): v is EditorSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  if (obj.type === 'preset') return typeof obj.id === 'string';
  if (obj.type === 'command') return typeof obj.command === 'string';
  if (obj.type === 'app')
    return typeof obj.path === 'string' && typeof obj.name === 'string';
  return false;
}

/**
 * The single registry of agent backends.
 *
 * The backend list used to be spelled out independently in the
 * `AgentBackendType` union, the settings validators below, the `settings.ts`
 * normalizers and `AVAILABLE_BACKENDS` in `ui-backend-selector`. Everything that
 * needs the *runtime* list (as opposed to the compile-time union) now derives
 * from here — `id` is checked against `AgentBackendType`, so adding a member to
 * the union without registering it is a type error.
 */
export const BACKENDS = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    description: 'Anthropic Agent SDK',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    description: 'OpenCode SDK',
  },
  {
    id: 'codex',
    label: 'Codex',
    description: 'OpenAI Codex App Server',
  },
  {
    id: 'copilot',
    label: 'Copilot',
    description: 'GitHub Copilot SDK',
  },
  {
    id: 'vibe',
    label: 'Mistral Vibe',
    description:
      'Uses vibe-acp. Install mistral-vibe from github.com/mistralai/mistral-vibe, then run vibe-acp --setup or set MISTRAL_API_KEY.',
  },
] as const satisfies readonly {
  id: AgentBackendType;
  label: string;
  description: string;
}[];

/** Every backend id, in display order. Derived from {@link BACKENDS}. */
export const AGENT_BACKEND_IDS: AgentBackendType[] = BACKENDS.map((b) => b.id);

const VALID_BACKENDS: AgentBackendType[] = AGENT_BACKEND_IDS;

/** Display label for a backend id. Falls back to the raw id if unknown. */
export function getAgentBackendLabel(backendType: AgentBackendType): string {
  return BACKENDS.find((b) => b.id === backendType)?.label ?? backendType;
}

/**
 * Backends whose skill directories Jean-Claude can manage (symlink in/out).
 * Every registered backend has a skill path config in
 * `skill-management-service`, so this is the full backend list.
 */
export const SKILL_INSTALL_BACKENDS: readonly AgentBackendType[] =
  AGENT_BACKEND_IDS;

/**
 * Backends whose *agent definitions* Jean-Claude can install. Narrower than
 * {@link SKILL_INSTALL_BACKENDS} — see `agent-management-service`.
 */
export const AGENT_INSTALL_BACKENDS: readonly AgentBackendType[] = [
  'claude-code',
  'opencode',
];

function isCompletionSetting(v: unknown): v is CompletionSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  if (typeof obj.enabled !== 'boolean') return false;
  if (typeof obj.apiKey !== 'string') return false;
  if (typeof obj.model !== 'string') return false;
  if (typeof obj.serverUrl !== 'string') return false;
  return true;
}

function isAiGenerationSetting(v: unknown): v is AiGenerationSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj.openAiApiKey === 'string' &&
    (obj.openAiImageGenerationEnabled === undefined ||
      typeof obj.openAiImageGenerationEnabled === 'boolean') &&
    (obj.openAiImageModel === undefined ||
      (typeof obj.openAiImageModel === 'string' &&
        isOpenAiImageModel(obj.openAiImageModel))) &&
    (obj.openAiLogoPromptContext === undefined ||
      typeof obj.openAiLogoPromptContext === 'string') &&
    (obj.openAiBaseImageMode === undefined ||
      obj.openAiBaseImageMode === 'builtin' ||
      obj.openAiBaseImageMode === 'custom') &&
    (obj.openAiBaseImageBuiltin === undefined ||
      isOpenAiLogoBaseImageId(obj.openAiBaseImageBuiltin)) &&
    (obj.openAiBaseImagePath === undefined ||
      obj.openAiBaseImagePath === null ||
      typeof obj.openAiBaseImagePath === 'string') &&
    (obj.openAiBaseImageName === undefined ||
      obj.openAiBaseImageName === null ||
      typeof obj.openAiBaseImageName === 'string')
  );
}

function isBackendsSetting(v: unknown): v is BackendsSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  if (!Array.isArray(obj.enabledBackends)) return false;
  if (
    !obj.enabledBackends.every((b: unknown) =>
      VALID_BACKENDS.includes(b as AgentBackendType),
    )
  )
    return false;
  return true;
}

const VALID_USAGE_PROVIDERS: UsageProviderType[] = [
  'claude-code',
  'codex',
  'gemini',
  'copilot',
  'opencode',
];

function isUsageDisplaySetting(v: unknown): v is UsageDisplaySetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  if (!Array.isArray(obj.enabledProviders)) return false;
  if (
    !obj.enabledProviders.every((b: unknown) =>
      VALID_USAGE_PROVIDERS.includes(b as UsageProviderType),
    )
  )
    return false;
  if (obj.copilotToken !== undefined && typeof obj.copilotToken !== 'string')
    return false;
  if (obj.useCodexBar !== undefined && typeof obj.useCodexBar !== 'boolean')
    return false;
  return true;
}

function isAppearanceSetting(v: unknown): v is AppearanceSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return typeof obj.reduceMotion === 'boolean';
}

function isOpenCodeProcessSetting(v: unknown): v is OpenCodeProcessSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return obj.mode === 'standalone' || obj.mode === 'shared';
}

function isEditorAutomationSetting(v: unknown): v is EditorAutomationSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return typeof obj.closeWindowsOnTaskCompletion === 'boolean';
}

function isRawMessageCleanupSetting(v: unknown): v is RawMessageCleanupSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj.enabled === 'boolean' &&
    typeof obj.retentionHours === 'number' &&
    Number.isFinite(obj.retentionHours) &&
    obj.retentionHours >= 1
  );
}

function isAgentMemorySetting(v: unknown): v is AgentMemorySetting {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const obj = v as Record<string, unknown>;
  if (
    Object.keys(obj).some(
      (key) =>
        ![
          'enabled',
          'extractionIntervalMinutes',
          'extractionBackend',
          'extractionModel',
          'extractionThinkingEffort',
        ].includes(key),
    )
  ) {
    return false;
  }
  return (
    typeof obj.enabled === 'boolean' &&
    typeof obj.extractionIntervalMinutes === 'number' &&
    Number.isFinite(obj.extractionIntervalMinutes) &&
    obj.extractionIntervalMinutes >= 15 &&
    typeof obj.extractionBackend === 'string' &&
    AGENT_MEMORY_EXTRACTION_BACKENDS.includes(
      obj.extractionBackend as (typeof AGENT_MEMORY_EXTRACTION_BACKENDS)[number],
    ) &&
    typeof obj.extractionModel === 'string' &&
    typeof obj.extractionThinkingEffort === 'string' &&
    VALID_THINKING_EFFORTS.includes(
      obj.extractionThinkingEffort as ThinkingEffort,
    )
  );
}

const VALID_THINKING_EFFORTS: ThinkingEffort[] = [
  'default',
  'minimal',
  'none',
  'low',
  'medium',
  'high',
  'max',
  'xhigh',
];

/**
 * Revision 1: a role holds its own `(backend, model, thinkingEffort)` triple, or
 * `'inherit'` / `'off'`.
 *
 * A legacy preset-id string is still accepted here on purpose: the startup
 * migration inlines those into triples, and it can only do that if the stored
 * setting survives validation first (`normalizeModelProfilesSetting` preserves
 * them for exactly that reason). Rejecting them would discard every profile of
 * a not-yet-migrated install.
 */
function isRoleBinding(value: unknown): value is RoleBinding {
  if (typeof value === 'string') return value.length > 0;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  // A role may point at a preset of its profile, or (image roles) hold an image
  // model id. Both must be recognised here: `isModelProfile` discards the WHOLE
  // `modelProfiles` setting when a single binding fails this guard.
  if ('presetId' in obj) {
    return typeof obj.presetId === 'string' && obj.presetId.length > 0;
  }
  if ('imageModel' in obj) {
    return typeof obj.imageModel === 'string' && obj.imageModel.length > 0;
  }
  return (
    typeof obj.backend === 'string' &&
    VALID_BACKENDS.includes(obj.backend as AgentBackendType) &&
    typeof obj.model === 'string' &&
    typeof obj.thinkingEffort === 'string' &&
    VALID_THINKING_EFFORTS.includes(obj.thinkingEffort as ThinkingEffort)
  );
}

export function isModelProfile(value: unknown): value is ModelProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.length === 0) return false;
  if (typeof obj.name !== 'string') return false;
  if (!obj.roles || typeof obj.roles !== 'object' || Array.isArray(obj.roles)) {
    return false;
  }
  // Unknown role keys are tolerated on purpose: a profile written by a newer
  // version must not be discarded wholesale (design §8).
  return Object.entries(obj.roles as Record<string, unknown>).every(
    ([role, binding]) =>
      !MODEL_ROLES.includes(role as (typeof MODEL_ROLES)[number]) ||
      isRoleBinding(binding),
  );
}

export function isModelProfilesSetting(
  value: unknown,
): value is ModelProfilesSetting {
  return Array.isArray(value) && value.every(isModelProfile);
}

export function isActiveModelProfileIdSetting(
  value: unknown,
): value is string | null {
  return value === null || typeof value === 'string';
}

export function isModelFallbackOrderSetting(
  value: unknown,
): value is string[] {
  return (
    Array.isArray(value) && value.every((id) => typeof id === 'string')
  );
}

/**
 * Per-project explicit profile picks, keyed by project id.
 *
 * A project-scoped pick exists so a `prefer` policy's `pinnedProfileId` can be
 * a *default* rather than an override: the pin seeds a project the user has
 * never chosen for, and this map records the moment they choose otherwise.
 * Without it the switcher could only write the global active profile, which a
 * `prefer` pin then silently discarded.
 *
 * `pinnedProfileId` records the default the pick was made *against*, so the
 * pick expires by itself as soon as the project default changes. That matters
 * because a policy can come from a committed `.jean-claude/model-policy.json`
 * that changes under a `git pull` — there is no write hook to clear it, so an
 * entry keyed only by project id would shadow the new default forever.
 */
export type ProjectModelProfileSelection = {
  /** The profile the user picked for this project. */
  profileId: string;
  /** The `prefer` pin in force when the pick was made. */
  pinnedProfileId: string;
};

export type ProjectModelProfileSelectionsSetting = Record<
  string,
  ProjectModelProfileSelection
>;

export function isProjectModelProfileSelectionsSetting(
  value: unknown,
): value is ProjectModelProfileSelectionsSetting {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return false;
    }
    const pick = entry as Record<string, unknown>;
    return (
      typeof pick.profileId === 'string' &&
      typeof pick.pinnedProfileId === 'string'
    );
  });
}

export function isProjectModelPolicySetting(
  value: unknown,
): value is ProjectModelPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.mode !== 'string' ||
    !PROJECT_MODEL_POLICY_MODES.includes(
      obj.mode as (typeof PROJECT_MODEL_POLICY_MODES)[number],
    )
  ) {
    return false;
  }
  if (obj.allowedBackends !== undefined) {
    if (
      !Array.isArray(obj.allowedBackends) ||
      !obj.allowedBackends.every((backend) =>
        VALID_BACKENDS.includes(backend as AgentBackendType),
      )
    ) {
      return false;
    }
  }
  if (obj.allowedProfileIds !== undefined) {
    if (
      !Array.isArray(obj.allowedProfileIds) ||
      !obj.allowedProfileIds.every((id) => typeof id === 'string')
    ) {
      return false;
    }
  }
  if (
    obj.pinnedProfileId !== undefined &&
    typeof obj.pinnedProfileId !== 'string'
  ) {
    return false;
  }
  return true;
}

const VALID_TASK_NOTIFICATION_EVENTS: TaskNotificationEvent[] = [
  'completed',
  'permission-required',
  'question',
  'errored',
];

const VALID_TASK_NOTIFICATION_MODES: TaskNotificationMode[] = [
  'disabled',
  'background',
  'always',
];

function isTaskEventNotificationsSetting(
  v: unknown,
): v is TaskEventNotificationsSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  if (!obj.modes || typeof obj.modes !== 'object') return false;
  const modes = obj.modes as Record<string, unknown>;
  return VALID_TASK_NOTIFICATION_EVENTS.every((event) =>
    VALID_TASK_NOTIFICATION_MODES.includes(
      modes[event] as TaskNotificationMode,
    ),
  );
}

function isCalendarNotificationsSetting(
  v: unknown,
): v is CalendarNotificationsSetting {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj.enabled === 'boolean' &&
    typeof obj.showStartWindow === 'boolean' &&
    (obj.meetingJoinTarget === 'web' || obj.meetingJoinTarget === 'app') &&
    typeof obj.leadTimeMinutes === 'number' &&
    Number.isInteger(obj.leadTimeMinutes) &&
    obj.leadTimeMinutes >= 1 &&
    obj.leadTimeMinutes <= 60
  );
}

function isEureciaSetting(v: unknown): v is EureciaSetting {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const obj = v as Record<string, unknown>;
  if (
    Object.keys(obj).length !== 4 ||
    ![
      'baseUrl',
      'axis1Label',
      'axis2Label',
      'axis3Label',
    ].every((key) => key in obj)
  ) {
    return false;
  }

  const labels = [
    obj.axis1Label,
    obj.axis2Label,
    obj.axis3Label,
  ];
  if (
    !labels.every(
      (label) =>
        typeof label === 'string' &&
        label === label.trim() &&
        label.length > 0 &&
        label.length <= 100 &&
        !Array.from(label).some((character) => {
          const code = character.charCodeAt(0);
          return code <= 31 || code === 127;
        }),
    )
  ) {
    return false;
  }

  if (typeof obj.baseUrl !== 'string') return false;
  if (obj.baseUrl !== obj.baseUrl.trim()) return false;
  try {
    const url = new URL(obj.baseUrl);
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      (obj.baseUrl === url.origin || obj.baseUrl === `${url.origin}/`)
    );
  } catch {
    return false;
  }
}

const VALID_SLOT_KEYS: AiSkillSlotKey[] = [
  'merge-commit-message',
  'commit-message',
  'pr-description',
  'task-name',
  'verification-note',
  'project-summary',
  'project-feature-map',
  'work-item-summary',
  'logo-generation',
];

/** Note: returns true for `{}` (empty object) — this is intentional as it represents "no slots configured". */
export function isAiSkillSlotsSetting(v: unknown): v is AiSkillSlotsSetting {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const obj = v as Record<string, unknown>;
  return Object.entries(obj).every(([key, slot]) => {
    if (!VALID_SLOT_KEYS.includes(key as AiSkillSlotKey)) return false;
    if (!slot || typeof slot !== 'object') return false;
    const s = slot as Record<string, unknown>;
    if (typeof s.backend !== 'string') return false;
    if (!VALID_BACKENDS.includes(s.backend as AgentBackendType)) return false;
    if (typeof s.model !== 'string') return false;
    if (
      s.thinkingEffort !== undefined &&
      !VALID_THINKING_EFFORTS.includes(s.thinkingEffort as ThinkingEffort)
    )
      return false;
    if (s.skillName !== null && typeof s.skillName !== 'string') return false;
    return true;
  });
}

// Prompt Snippets
export type PromptSnippetContext = {
  newTask: boolean;
  newTaskStep: boolean;
};

export type PromptSnippetAutocomplete = {
  enabled: boolean;
  slugs: string[];
};

export type PromptSnippet = {
  id: string;
  name: string;
  description: string;
  template: string;
  enabled: boolean;
  contexts: PromptSnippetContext;
  autocomplete: PromptSnippetAutocomplete;
};

export type PromptSnippetsSetting = PromptSnippet[];

export function migratePromptSnippet(
  raw: Record<string, unknown>,
): PromptSnippet {
  // If already has 'contexts' field, assume new format
  if (raw.contexts && typeof raw.contexts === 'object') {
    return raw as unknown as PromptSnippet;
  }
  // Migrate from old format
  return {
    id: (raw.id as string) ?? crypto.randomUUID(),
    name: (raw.name as string) ?? '',
    description: (raw.description as string) ?? '',
    template: (raw.template as string) ?? '',
    enabled: (raw.enabled as boolean) ?? true,
    contexts: { newTask: true, newTaskStep: true },
    autocomplete: {
      enabled: true,
      slugs: raw.trigger ? [raw.trigger as string] : [],
    },
  };
}

function isPromptSnippetsSetting(
  value: unknown,
): value is PromptSnippetsSetting {
  if (!Array.isArray(value)) return false;
  return value.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.id === 'string' &&
      typeof item.name === 'string' &&
      typeof item.description === 'string' &&
      typeof item.template === 'string' &&
      typeof item.enabled === 'boolean' &&
      typeof item.contexts === 'object' &&
      item.contexts !== null &&
      typeof item.contexts.newTask === 'boolean' &&
      typeof item.contexts.newTaskStep === 'boolean' &&
      typeof item.autocomplete === 'object' &&
      item.autocomplete !== null &&
      typeof item.autocomplete.enabled === 'boolean' &&
      Array.isArray(item.autocomplete.slugs),
  );
}

export type WorkActivitySetting = { enabled: boolean };

function isWorkActivitySetting(value: unknown): value is WorkActivitySetting {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as Record<string, unknown>).enabled === 'boolean'
  );
}

/**
 * A glob whose matching files are treated as already reviewed in diff views,
 * plus a color so they stay identifiable in the file tree. Rules are never
 * baked into stored review state — they are applied when the tree is read, so
 * editing a rule immediately re-derives which files count as reviewed.
 */
export interface AutoReviewRule {
  id: string;
  /** Picomatch glob, matched against the diff-relative file path. */
  pattern: string;
  /** Hex swatch used to tint matching rows. */
  color: string;
  enabled: boolean;
  /** Optional human name shown in settings and as the row tooltip. */
  label?: string;
}

export interface AutoReviewSetting {
  rules: AutoReviewRule[];
}

function isAutoReviewRule(value: unknown): value is AutoReviewRule {
  if (!value || typeof value !== 'object') return false;
  const rule = value as Record<string, unknown>;
  return (
    typeof rule.id === 'string' &&
    typeof rule.pattern === 'string' &&
    typeof rule.color === 'string' &&
    typeof rule.enabled === 'boolean' &&
    (rule.label === undefined || typeof rule.label === 'string')
  );
}

export function isAutoReviewSetting(value: unknown): value is AutoReviewSetting {
  return (
    !!value &&
    typeof value === 'object' &&
    Array.isArray((value as Record<string, unknown>).rules) &&
    ((value as AutoReviewSetting).rules as unknown[]).every(isAutoReviewRule)
  );
}

export const SETTINGS_DEFINITIONS = {
  autoReview: {
    defaultValue: { rules: [] } as AutoReviewSetting,
    validate: isAutoReviewSetting,
  },
  mobilePreviewRecordingFolder: {
    defaultValue: null as string | null,
    validate: (value: unknown): value is string | null =>
      value === null || typeof value === 'string',
  },
  editor: {
    defaultValue: { type: 'preset', id: 'vscode' } as EditorSetting,
    validate: isEditorSetting,
  },
  backends: {
    defaultValue: {
      enabledBackends: [],
    } as BackendsSetting,
    validate: isBackendsSetting,
  },
  completion: {
    defaultValue: {
      enabled: false,
      apiKey: '',
      model: 'codestral-latest',
      serverUrl: '',
    } as CompletionSetting,
    validate: isCompletionSetting,
  },
  usageDisplay: {
    defaultValue: {
      enabledProviders: [],
      copilotToken: '',
      useCodexBar: false,
    } as UsageDisplaySetting,
    validate: isUsageDisplaySetting,
  },
  appearance: {
    defaultValue: {
      reduceMotion: true,
    } as AppearanceSetting,
    validate: isAppearanceSetting,
  },
  opencodeProcess: {
    defaultValue: {
      mode: 'standalone',
    } as OpenCodeProcessSetting,
    validate: isOpenCodeProcessSetting,
  },
  editorAutomation: {
    defaultValue: {
      closeWindowsOnTaskCompletion: false,
    } as EditorAutomationSetting,
    validate: isEditorAutomationSetting,
  },
  rawMessageCleanup: {
    defaultValue: {
      enabled: true,
      retentionHours: 24,
    } as RawMessageCleanupSetting,
    validate: isRawMessageCleanupSetting,
  },
  agentMemory: {
    defaultValue: {
      enabled: false,
      extractionIntervalMinutes:
        DEFAULT_AGENT_MEMORY_EXTRACTION_INTERVAL_MINUTES,
      extractionBackend: DEFAULT_AGENT_MEMORY_EXTRACTION_BACKEND,
      extractionModel: DEFAULT_AGENT_MEMORY_EXTRACTION_MODEL,
      extractionThinkingEffort:
        DEFAULT_AGENT_MEMORY_EXTRACTION_THINKING_EFFORT,
    } as AgentMemorySetting,
    validate: isAgentMemorySetting,
  },
  /** Global profile definitions. Populated by the settings migration (T2). */
  modelProfiles: {
    defaultValue: [] as ModelProfilesSetting,
    validate: isModelProfilesSetting,
  },
  /** Id of the globally active profile, or null when none is set. */
  activeModelProfileId: {
    defaultValue: null as string | null,
    validate: isActiveModelProfileIdSetting,
  },
  /**
   * Project id -> explicitly picked profile id. Beats a `prefer` policy's
   * `pinnedProfileId`, which is only a default (see the type's doc comment).
   */
  projectModelProfileSelections: {
    defaultValue: {} as ProjectModelProfileSelectionsSetting,
    validate: isProjectModelProfileSelectionsSetting,
  },
  /** Ordered profile ids used for rate-limit fallback. Replaces `rateLimitSwap`. */
  modelFallbackOrder: {
    defaultValue: [] as string[],
    validate: isModelFallbackOrderSetting,
  },
  taskEventNotifications: {
    defaultValue: {
      modes: DEFAULT_TASK_NOTIFICATION_MODES,
    } as TaskEventNotificationsSetting,
    validate: isTaskEventNotificationsSetting,
  },
  calendarNotifications: {
    defaultValue: {
      enabled: false,
      leadTimeMinutes: DEFAULT_CALENDAR_NOTIFICATION_LEAD_TIME_MINUTES,
      showStartWindow: false,
      meetingJoinTarget: 'web',
    } as CalendarNotificationsSetting,
    validate: isCalendarNotificationsSetting,
  },
  eurecia: {
    defaultValue: {
      baseUrl: 'https://plateforme.eurecia.com',
      axis1Label: 'Project',
      axis2Label: 'Activity',
      axis3Label: 'Role',
    } as EureciaSetting,
    validate: isEureciaSetting,
  },
  aiSkillSlots: {
    defaultValue: {
      'project-feature-map': DEFAULT_PROJECT_FEATURE_MAP_SLOT,
      'work-item-summary': DEFAULT_WORK_ITEM_SUMMARY_SLOT,
    } as AiSkillSlotsSetting,
    validate: isAiSkillSlotsSetting,
  },
  aiGeneration: {
    defaultValue: {
      openAiApiKey: '',
      openAiImageGenerationEnabled: false,
      openAiImageModel: 'gpt-image-2',
      openAiLogoPromptContext: '',
      openAiBaseImageMode: 'builtin',
      openAiBaseImageBuiltin: DEFAULT_OPENAI_LOGO_BASE_IMAGE_ID,
      openAiBaseImagePath: null,
      openAiBaseImageName: null,
    } as AiGenerationSetting,
    validate: isAiGenerationSetting,
  },
  promptSnippets: {
    defaultValue: [] as PromptSnippetsSetting,
    validate: isPromptSnippetsSetting,
  },
  promptPreface: {
    defaultValue: DEFAULT_PROMPT_PREFACE_SETTING,
    validate: isPromptPrefaceSetting,
  },
  workActivity: {
    defaultValue: { enabled: true } as WorkActivitySetting,
    validate: isWorkActivitySetting,
  },
} satisfies Record<string, SettingDefinition<unknown>>;

export type {
  PromptPrefaceEntry,
  PromptPrefaceFrequency,
  PromptPrefacePlacement,
  PromptPrefaceSetting,
  PromptPrefaceTarget,
  ProjectPromptPrefaceSetting,
} from './prompt-preface-types';
export { normalizePromptPrefaceSetting } from './prompt-preface-types';

export type AppSettings = {
  [K in keyof typeof SETTINGS_DEFINITIONS]: (typeof SETTINGS_DEFINITIONS)[K]['defaultValue'];
};
