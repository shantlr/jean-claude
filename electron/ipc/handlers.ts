import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { exec, spawn } from 'child_process';
import { promisify } from 'util';

import { deleteAttachmentFile } from './attachment-file-deletion';
import {
  beginPerformanceSpan,
  logPerformanceEvent,
} from '../lib/performance-log';
import { resolveSourceBranchStartPoint } from './pull-source-branch';


import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  session,
  shell,
} from 'electron';

import type {
  AddGitHubSourceParams,
  InstallSourceItemsParams,
  UpdateSourceInstallParams,
} from '@shared/source-management-types';
import {
  AGENT_CHANNELS,
  PermissionResponse,
  QuestionResponse,
} from '@shared/agent-types';
import type { AgentBackendType, PromptPart } from '@shared/agent-backend-types';
import type {
  AgentMemoryFollowUpCapture,
  AgentMemoryPromptCapture,
  AgentMemoryQueuedPromptCapture,
} from '@shared/agent-memory-types';
import {
  type AiGenerationSetting,
  type AppSettings,
  type EditorSetting,
  type FeatureMapStepMeta,
  type InteractionMode,
  isAiSkillSlotsSetting,
  isFeatureMapStepMeta,
  isOpenAiImageModel,
  isSkillCreationStepMeta,
  type NewTaskStep,
  type NewToken,
  PRESET_EDITORS,
  type Project,
  type ProjectGitLogFilter,
  SETTINGS_DEFINITIONS,
  type SkillCreationStepMeta,
  type Task,
  type ThinkingEffort,
  type UpdateTaskStep,
  type UpdateToken,
  type UsageDisplaySetting,
} from '@shared/types';
import type {
  CacheSubscription,
  CacheSubscriptionUpdate,
} from '@shared/cache-events';
import type {
  GetYamlParametersIpcParams,
  QueueBuildIpcParams,
} from '@shared/pipeline-types';
import {
  isSpreadsheetPath,
  MAX_SPREADSHEET_BYTES,
} from '@shared/spreadsheet-types';
import type {
  MobileColorScheme,
  MobilePlatform,
  MobilePreviewAndroidAppRestartParams,
  MobilePreviewAndroidAppStatusParams,
  MobilePreviewAndroidCreateDeviceParams,
  MobilePreviewAndroidInstallSystemImageParams,
  MobilePreviewAttachSessionParams,
  MobilePreviewBootDeviceParams,
  MobilePreviewCaptureScreenshotParams,
  MobilePreviewDetachSessionParams,
  MobilePreviewExpoLaunchParams,
  MobilePreviewForwardPortParams,
  MobilePreviewInputEvent,
  MobilePreviewIosAppRequestParams,
  MobilePreviewIosAppStatusCancelParams,
  MobilePreviewIosAppStatusRequestParams,
  MobilePreviewIosCreateDeviceParams,
  MobilePreviewIosRenameDeviceParams,
  MobilePreviewListMetroPeersParams,
  MobilePreviewListSessionsParams,
  MobilePreviewNativeLogStartParams,
  MobilePreviewOpenDeeplinkParams,
  MobilePreviewOpenDevMenuParams,
  MobilePreviewReloadExpoParams,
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
} from '@shared/mobile-simulator-types';
import type {
  ModelOverride,
  ModelProfile,
  ModelRole,
  ProjectModelPolicy,
} from '@shared/model-profiles';
import type {
  NewMcpServerTemplate,
  NewProjectMcpOverride,
  UpdateMcpServerTemplate,
} from '@shared/mcp-types';

// Separated group: this module needs both value and type imports, which cannot
// be ordered alphabetically alongside the type-only blocks above.
import {
  getProjectRootRunId,
  type NewProjectCommand,
  type NewProjectCommandGroup,
  parseProjectRootRunId,
  type ProjectSuggestions,
  RUN_COMMAND_GROUP_ABORT_CHANNEL,
  type RunCommandConfigItem,
  type StartAdHocRunCommandParams,
  type UpdateProjectCommand,
  type UpdateProjectCommandGroup,
} from '@shared/run-command-types';
import {
  TERMINAL_DATA_CHANNEL,
  TERMINAL_EXIT_CHANNEL,
} from '@shared/terminal-types';

import type {
  NewWorkActivityEvent,
  WorkActivityWeekParams,
} from '@shared/work-activity-types';
import type { CreateWorkItemVerificationNoteParams } from '@shared/work-item-verification-note-types';
import { getImageMimeType } from '@shared/image-types';
import type { GlobalPromptResponse } from '@shared/global-prompt-types';
import { isDefaultAppFile } from '@shared/default-app-extensions';
import { isValidTeamsJoinUrl } from '@shared/teams-url';
import { parseAzureRemoteUrl } from '@shared/azure-remote-utils';
import type { TimesheetProviderType } from '@shared/timesheet-types';
import type { UsageProviderType } from '@shared/usage-types';



import * as backendModelsService from '../services/backend-models-service';
import * as reactNativeDevToolsService from '../services/mobile-preview-react-native-devtools-service';
import {
  activateMcpServer,
  deactivateMcpServer,
  getEnabledTemplatesForProject,
  getUnifiedMcpServers,
  MCP_PRESETS,
  substituteVariables,
} from '../services/mcp-template-service';
import {
  addPullRequestCommentWithAgentMemory,
  addPullRequestFileCommentWithAgentMemory,
  addThreadReplyWithAgentMemory,
} from '../services/pr-agent-memory-capture-service';
import {
  captureCreatedStepPromptBoundary,
  captureCreatedTaskPromptBoundary,
} from './agent-memory-capture-boundaries';
import {
  createGlobalMcpServer,
  disableGlobalMcpServer,
  discoverUnmanagedMcpEntries,
  enableGlobalMcpServer,
  getAllGlobalMcpServers,
  getGlobalMcpServer,
  importMcpEntry,
  uninstallGlobalMcpServer,
  updateGlobalMcpServer,
} from '../services/global-mcp-service';
import type {
  DiscoveredMcpVariant,
  NewGlobalMcpServer,
  UpdateGlobalMcpServer,
} from '@shared/global-mcp-types';
import { agentMemoryDashboardService } from '../services/agent-memory-dashboard-service';

import {
  activateWorkItem,
  addPullRequestFileComment,
  addPullRequestTag,
  cancelBuild,
  cloneRepository,
  type CloneRepositoryParams,
  createRelease as createAzureRelease,
  createPullRequest,
  deleteThreadComment,
  getBoardColumns,
  getBuild,
  getBuildDefinitionDetail,
  getBuildLog,
  getBuildTimeline,
  getCommitChanges,
  getCurrentUser,
  getFileContentAtCommit,
  getIterations,
  getOrganizationsByTokenId,
  getProviderDetails,
  getPullRequest,
  getPullRequestChanges,
  getPullRequestCommits,
  getPullRequestDivergence,
  getPullRequestFileContent,
  getPullRequestPolicyEvaluations,
  getPullRequestTags,
  getPullRequestThreads,
  getPullRequestWorkItems,
  getRelease,
  getTokenExpiration,
  getYamlPipelineParameters,
  linkWorkItemToPr,
  listBranches,
  listBuilds,
  listPullRequests,
  listReleases,
  markPullRequestDraft,
  publishPullRequest,
  queryWorkItemOwners,
  queryWorkItems,
  queueBuild,
  removePullRequestTag,
  requeuePolicyEvaluation,
  searchIdentities,
  setPullRequestAutoComplete,
  setThreadCommentLike,
  unlinkWorkItemFromPr,
  updatePullRequestDescription,
  updatePullRequestTitle,
  updateThreadComment,
  updateThreadStatus,
  uploadPullRequestAttachment,
  validateTokenAndGetOrganizations,
  votePullRequest,
} from '../services/azure-devops-service';
import {
  addGitHubSource,
  installSourceItems,
  listSources,
  refreshSource,
  removeSource,
  updateSourceInstall,
} from '../services/source-management-service';
import {
  addGlobalPermission,
  editGlobalPermission,
  readGlobalPermissions,
  removeGlobalPermission,
  validatePermissionScope,
  writeGlobalPermissions,
} from '../services/global-permissions-service';
import {
  addProjectPermissionRule,
  editProjectPermissionRule,
  readProjectPermissions,
  readProjectPromptPreface,
  readSettings,
  removeProjectPermissionRule,
  seedDefaultProjectPermissions,
  writeProjectPromptPreface,
  writeSettings,
} from '../services/permission-settings-service';
import {
  AiUsageRepository,
  DebugRepository,
  ProjectEnvVarRepository,
  ProjectRepository,
  ProjectTodoRepository,
  ProviderRepository,
  SettingsRepository,
  TaskRepository,
  TaskSummaryRepository,
  TokenRepository,
} from '../database/repositories';
import {
  assertValidSourceSkillPath,
  assertValidWorkspacePath,
  cleanupSkillWorkspace,
  getOrCreateSystemProject,
  getSkillWorkspacePath,
} from '../services/system-project-service';
import {
  buildProjectFeatureMapPrompt,
  cleanupFeatureMapTempDir,
  copyExistingProjectFeatureMapToTemp,
  FEATURE_MAP_GIT_PATH,
  getExistingProjectFeatureMapPath,
  getFeatureMapTempPaths,
  getProjectFeatureMap,
  getProjectFeatureMapDraftDiff,
  saveProjectFeatureMapFromTemp,
  validateProjectFeatureMapDraft,
} from '../services/project-feature-map-generation-service';
import {
  buildPromptActivityText,
  buildTaskCreationActivityText,
  textPrompt,
} from '../services/prompt-utils';
import {
  checkMergeConflicts,
  cleanupMissingWorktree,
  cleanupWorktree,
  commitWorktreeChanges,
  createWorktree,
  deleteProjectWorktreesFolder,
  getCurrentBranch,
  getCurrentCommitHash,
  getProjectBranches,
  getProjectCommitIgnore,
  getWorktreeCommitDiff,
  getWorktreeCommitFileContent,
  getWorktreeCommits,
  getWorktreeDiff,
  getWorktreeFileContent,
  getWorktreeLocalChanges,
  getWorktreeLocalFileContent,
  getWorktreeStatus,
  getWorktreeUnifiedDiff,
  isGitRepository,
  mergeWorktree,
  pullBranch,
  pushBranch,
  renameWorktreeBranch,
  resolveSourceBranchMergeBase,
  runGitWithSshPrompt,
  updateProjectCommitIgnore,
} from '../services/worktree-service';
import {
  checkoutProjectBranch,
  fetchProjectRemotes,
  getProjectCommitCount,
  getProjectCommitDetail,
  getProjectCommitFileContent,
  getProjectGitGraph,
  getProjectGitStatus,
  getProjectWorkingTreeFiles,
  initProjectRepository,
  pullProject,
  pushProject,
} from '../services/project-git-service';
import {
  cleanupProjectLogoPath,
  cleanupProjectLogos,
  deleteGeneratedProjectLogo,
  generateProjectLogo,
  listGeneratedProjectLogos,
  removeProjectLogo,
  selectGeneratedProjectLogo,
  uploadProjectLogo,
} from '../services/project-logo-service';
import {
  cleanupTaskForDeletion,
  cleanupTaskWorktree,
  completeTaskWithWorktreeCleanup,
  ensureTaskCommandsStopped,
  shouldUsePrReviewWorkspaceCleanup,
} from '../services/task-worktree-cleanup-service';
import {
  cleanupUnusedWorktrees,
  scanUnusedWorktrees,
} from '../services/unused-worktree-service';
import {
  complete as completeText,
  getDailyUsage as getCompletionDailyUsage,
  resetClient as resetCompletionClient,
  testCompletion,
} from '../services/completion-service';
import {
  type CopilotDeviceCode,
  CopilotDeviceFlowService,
} from '../services/copilot-device-flow-service';
import {
  createAgent,
  deleteAgent,
  disableAgent,
  enableAgent,
  executeLegacyAgentMigration,
  getAgentContent,
  getAllManagedAgents,
  previewLegacyAgentMigration,
  updateAgent,
} from '../services/agent-management-service';
import {
  createFeedNote,
  deleteFeedNote,
  getFeedItems,
  getNoteFeedItems,
  getPrFeedItems,
  getTaskFeedItems,
  getWorkItemFeedItems,
  invalidatePrCache,
  invalidateWorkItemCache,
  updateFeedNote,
} from '../services/feed-service';
// eslint-disable-next-line sort-imports
import {
  continuePrReviewChatStep,
  createPrReviewChatStep,
} from '../services/pr-review-agent-service';
// eslint-disable-next-line sort-imports
import {
  cleanPrReviewWorkspace,
  cleanPrReviewWorkspaceUnlocked,
  createOrGetPrReviewTask,
  fetchPrReviewSourceBranch,
  reconcilePrWorkspaceState,
  runCommandWithPrReviewLifecycle,
  runTaskDestructiveWithPrReviewLifecycle,
  startAgentWithPrReviewLifecycle,
  startPrCommand,
} from '../services/pr-review-task-service';
import {
  createSendMessageForStep,
  RENDERER_SEND_MESSAGE_OPTIONS,
} from './send-message-for-step';
import {
  createSkill,
  deleteSkill,
  disableSkill,
  enableSkill,
  executeLegacySkillMigration,
  getAllManagedSkills,
  getAllManagedSkillsUnified,
  getSkillContent,
  previewLegacySkillMigration,
  updateSkill,
} from '../services/skill-management-service';
import {
  deleteAllPrWorkspaces,
  deletePrWorkspaceTask,
  routeTaskDeletion,
} from '../services/pr-workspace-deletion-service';
import {
  emitCacheEvent,
  emitStepUpsert,
  emitTaskDelete,
  emitTaskPatch,
  emitTaskUpsert,
  setCacheSubscriptions,
} from '../services/cache-event-service';
import {
  fetchRegistrySkillContent,
  installFromRegistry,
  searchRegistry,
} from '../services/skill-registry-service';
import { detectMobilePreviewProjectConfig } from '../services/mobile-preview-project-detector';
import { logPrImageEventSync } from '../lib/pr-image-log';
import { mobilePreviewAndroidAppService } from '../services/mobile-preview-android-app-service';
import { mobilePreviewNativeLogService } from '../services/mobile-preview-native-log-service';

import {
  assertProjectPathUnchanged,
  omitProjectPath,
} from '../services/project-update-validation';
import {
  generateCommitMessageForTask,
  generateMergeMessageForTask,
} from '../services/commit-message-generation-service';
import {
  getLocalStorageDiagnosticsLogPath,
  recordBootGuardBlocked,
} from '../lib/localstorage-diagnostics';
import {
  type GitCloneProtocol,
  parseGitUrl,
  toCloneUrl,
} from '@shared/git-url-utils';
import {
  listOpenAiBaseImageOptions,
  removeOpenAiBaseImage,
  saveOpenAiBaseImage,
  setOpenAiBaseImageSelection,
} from '../services/ai-generation-settings-service';
import {
  NewProject,
  NewProvider,
  NewTask,
  UpdateProject,
  UpdateProvider,
  UpdateTask,
} from '../database/schema';
import type {
  NewProjectEnvVar,
  UpdateProjectEnvVar,
} from '@shared/types';
import {
  readBackendUserConfig,
  writeBackendUserConfig,
} from '../services/backend-config-settings-service';
import { agentResourceMonitorService } from '../services/agent-resource-monitor-service';
import { agentResourceSamplingLeaseService } from '../services/agent-resource-sampling-lease-service';
import { agentService } from '../services/agent-service';
import { agentUsageService } from '../services/agent-usage-service';
import { closeEditorWindowsForTaskWorktree } from '../services/editor-automation-service';
import { dbg } from '../lib/debug';
import { deleteProjectRetainingMemory } from '../services/project-deletion-service';
import { detectProjectLogos } from '../services/project-logo-detection-service';
import { detectProjects } from '../services/project-detection-service';
import { encodeLocalImageUrl } from '../services/local-image-protocol-service';
import { ensureAndroidMetroReverse } from '../services/mobile-preview-android-adapter';
import { eureciaSessionService } from '../services/eurecia-session-service';
import { exitCurrentPreviewAfterReload } from '../services/reload-preview-service';
import { fetchImageAsBase64 } from '../services/azure-image-proxy-service';
import { downloadWorkItemAttachment } from '../services/work-item-attachment-download-service';
import { generatePrDescriptionForTask } from '../services/pr-description-generation-service';
import { generateSummary } from '../services/summary-generation-service';
import { generateTaskName } from '../services/name-generation-service';
import { generateWorkItemVerificationNote } from '../services/work-item-verification-note-service';
import { getNonInteractiveGitEnv } from '../lib/git-non-interactive-env';
import { handlePromptResponse } from '../services/global-prompt-service';
import { McpTemplateRepository } from '../database/repositories/mcp-templates';
import { mobilePreviewExpoLaunchService } from '../services/mobile-preview-expo-launch-service';
import { mobilePreviewIosAppService } from '../services/mobile-preview-ios-app-service';
import { mobilePreviewService } from '../services/mobile-preview-service';
import { mobileBuildStoreService } from '../services/mobile-build-store-service';
import { NotificationRepository } from '../database/repositories/notifications';
import { notificationService } from '../services/notification-service';
import { orchestrateReloadedPreview } from '../services/reload-preview-service';
import { pathExists } from '../lib/fs';
import type { PermissionScope } from '../../shared/permission-types';
import { pipelineTrackingService } from '../services/pipeline-tracking-service';
import { ProjectCommandGroupRepository } from '../database/repositories/project-command-groups';
import { ProjectCommandRepository } from '../database/repositories/project-commands';
import { projectFileIndexService } from '../services/project-file-index-service';
import { ProjectMcpOverrideRepository } from '../database/repositories/project-mcp-overrides';
import { ProjectRunConfigRepository } from '../database/repositories/project-run-config';
import { regenerateProjectSummary } from '../services/project-summary-generation-service';
import { resolveAiSkillSlot } from '../services/ai-skill-slot-resolver';
import { resolveMobileRunWorktree } from '../services/mobile-preview-path-resolver';
import { runCommandService } from '../services/run-command-service';
import { runReloadPreviewCommand } from '../services/reload-preview-service';
import { setAppSetting } from './set-app-setting';
import { stepPermissionService } from '../services/step-permission-service';
import { StepService } from '../services/step-service';
import { stopReloadPreviewActivities } from '../services/reload-preview-service';
import { systemCalendarService } from '../services/system-calendar-service';
import { taskRuntimeCleanupService } from '../services/task-runtime-cleanup-service';
import { TaskStepRepository } from '../database/repositories/task-steps';
import { terminalService } from '../services/terminal-service';
import { timesheetService } from '../services/timesheet-service';
import { TrackedPipelineRepository } from '../database/repositories/tracked-pipelines';
import { UsageSnapshotRepository } from '../database/repositories/usage-snapshots';
import { workActivityService } from '../services/work-activity-service';



import {
  prepareUsageDisplaySettingForSave,
  redactUsageDisplaySetting,
} from './usage-display-settings';
import {
  registerStartPrCommandHandler,
  resetRunCommandLogs,
  resolveRunCommandStart,
} from './start-pr-command';
import {
  sanitizeRendererTaskCreate,
  validateRendererStepArchive,
  validateRendererStepCreate,
  validateRendererStepModeChange,
  validateRendererStepUpdate,
  validateRendererTaskUpdate,
} from './task-update-validation';
import {
  validateAxisLookupRequest,
  validateDraftParams,
  validateDryRunRequest,
  validateSaveRequest,
  validateSheetRequest,
  validateSyncParams,
  validateTimesheetProvider,
} from './timesheet-validation';
import {
  validateTaskBranchRename,
  validateTaskSourceBranchChange,
} from './task-source-branch-validation';
import { cloneFromUrl } from '../services/git-clone-service';
import { getModelProfileService } from '../services/model-profile-service';
import { registerPrWorkspaceIpcHandlers } from './pr-workspace-ipc';

/**
 * Read at most `maxBytes` from the head of a file. For previews, where the
 * caller discards everything past a few hundred characters anyway and the file
 * may be an arbitrarily large attachment.
 */
async function readFileHead(
  filePath: string,
  maxBytes: number,
): Promise<string> {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    // A multi-byte character straddling the cut decodes to U+FFFD; harmless in
    // a preview and cheaper than re-reading to find a safe boundary.
    return buffer.subarray(0, bytesRead).toString('utf-8');
  } finally {
    await handle.close();
  }
}

function redactAiGenerationSetting(
  setting: AiGenerationSetting,
): AiGenerationSetting {
  return {
    ...setting,
    openAiApiKey: setting.openAiApiKey ? 'stored' : '',
  };
}

const execAsync = promisify(exec);

function resetRunCommandLogsAndBroadcast(params: {
  taskId: string;
  runCommandId: string;
  generation: number;
}): number {
  return resetRunCommandLogs({
    params,
    resetLogs: (resetParams) => runCommandService.resetLogs(resetParams),
    broadcast: (taskId, runCommandId, generation) => {
      BrowserWindow.getAllWindows().forEach((win) => {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(
            'project:commands:run:logsReset',
            taskId,
            runCommandId,
            generation,
          );
        }
      });
    },
  });
}

/**
 * Budget for the source-branch fetch/pull during task creation. Long enough to
 * survive a credential dialog, short enough that a dead remote does not hold
 * task creation for the full push timeout.
 */
const SOURCE_BRANCH_FETCH_TIMEOUT_MS = 6 * 60 * 1000;

async function pullSourceBranch({
  repoPath,
  sourceBranch,
}: {
  repoPath: string;
  sourceBranch: string;
}): Promise<string> {
  return resolveSourceBranchStartPoint({
    repoPath,
    sourceBranch,
    // `fetch` and `pull` are the only steps that talk to the remote, so they
    // are the only ones that can hit a passphrase prompt. Routing them through
    // the askpass path keeps task creation working for users whose key is not
    // in ssh-agent; the local ref lookups stay on the fast non-interactive
    // runner. Neither network call's stdout is used, hence the empty string.
    runGit: async (args, cwd) => {
      const subcommand = args[0];
      if (subcommand === 'fetch' || subcommand === 'pull') {
        await runGitWithSshPrompt({
          args,
          cwd,
          label: `git ${subcommand}`,
          // Mid-flow: task creation continues straight after this.
          offerKeyUnlock: false,
          // Task creation should fail fast on a stalled network rather than
          // sit for the full push-sized budget with no cancel affordance.
          timeoutMs: SOURCE_BRANCH_FETCH_TIMEOUT_MS,
        });
        return '';
      }
      return runGit(args, cwd);
    },
    debug: (message, ...args) => dbg.ipc(message, ...args),
  });
}

const VALID_BACKENDS = new Set<string>([
  'claude-code',
  'opencode',
  'codex',
  'copilot',
  'vibe',
]);
const VALID_SKILL_BACKENDS = new Set<string>([
  'claude-code',
  'opencode',
  'codex',
  'copilot',
  'vibe',
]);

async function cleanupFeatureMapTempDirsForTask(taskId: string): Promise<void> {
  const steps = await TaskStepRepository.findByTaskId(taskId);
  await Promise.all(
    steps
      .filter(
        (step) =>
          step.type === 'feature-map' && isFeatureMapStepMeta(step.meta),
      )
      .map((step) => {
        const meta = step.meta as FeatureMapStepMeta;
        return cleanupFeatureMapTempDir(meta.tempDir).catch((err) => {
          dbg.ipc(
            'Failed to cleanup feature map temp dir %s: %O',
            meta.tempDir,
            err,
          );
        });
      }),
  );
}

async function ensureFeatureMapFileInDiff(
  task: Task,
  diffRootPath: string,
  diff: Awaited<ReturnType<typeof getWorktreeDiff>>,
) {
  if (task.type !== 'feature-map') return diff;
  if (diff.files.some((file) => file.path === FEATURE_MAP_GIT_PATH)) {
    return diff;
  }

  try {
    await fs.access(path.join(diffRootPath, FEATURE_MAP_GIT_PATH));
  } catch {
    return diff;
  }

  return {
    ...diff,
    files: [
      ...diff.files,
      {
        path: FEATURE_MAP_GIT_PATH,
        status: 'added' as const,
        additions: 0,
        deletions: 0,
      },
    ],
  };
}

async function createTaskAndEmit(
  data: Parameters<typeof TaskRepository.create>[0],
) {
  const project = await ProjectRepository.findById(data.projectId);
  if (!project) {
    throw new Error('Project not found');
  }
  if (project.archivedAt) {
    throw new Error('Cannot create tasks for archived projects');
  }

  const task = await TaskRepository.create(data);
  emitTaskUpsert(task);
  return task;
}

async function updateTaskAndEmit(
  taskId: string,
  data: Parameters<typeof TaskRepository.update>[1],
) {
  const previousTask = data.projectId
    ? await TaskRepository.findById(taskId)
    : null;
  const task = await TaskRepository.update(taskId, data);
  emitTaskUpsert(task, previousTask?.projectId);
  return task;
}

async function ensureGenericStepCanBeCreated(data: NewTaskStep) {
  const task = await TaskRepository.findById(data.taskId);
  if (!task) throw new Error(`Task ${data.taskId} not found`);
  validateRendererStepCreate(task, data);
  return task;
}

async function ensureGenericStepCanBeUpdated(
  stepId: string,
  data: UpdateTaskStep,
) {
  const step = await TaskStepRepository.findById(stepId);
  if (!step) throw new Error(`Step ${stepId} not found`);
  const task = await TaskRepository.findById(step.taskId);
  if (!task) throw new Error(`Task ${step.taskId} not found`);
  validateRendererStepUpdate(step, data);
}

function validateStepPermissionParams(params: unknown): {
  stepId: string;
  toolName: string;
  input: Record<string, unknown>;
} {
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    throw new Error('Invalid step permission payload');
  }
  const { stepId, toolName, input } = params as Record<string, unknown>;
  if (typeof stepId !== 'string' || !stepId.trim()) {
    throw new Error('Invalid stepId: must be a non-empty string');
  }
  if (typeof toolName !== 'string' || !toolName.trim()) {
    throw new Error('Invalid toolName: must be a non-empty string');
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Invalid input: must be a plain object');
  }
  return { stepId, toolName, input: input as Record<string, unknown> };
}

function validateRemoveStepPermissionParams(params: unknown): {
  stepId: string;
  toolName: string;
  pattern?: string;
} {
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    throw new Error('Invalid step permission payload');
  }
  const { stepId, toolName, pattern } = params as Record<string, unknown>;
  if (typeof stepId !== 'string' || !stepId.trim()) {
    throw new Error('Invalid stepId: must be a non-empty string');
  }
  if (typeof toolName !== 'string' || !toolName.trim()) {
    throw new Error('Invalid toolName: must be a non-empty string');
  }
  if (pattern !== undefined && typeof pattern !== 'string') {
    throw new Error('Invalid pattern: must be a string if provided');
  }
  return {
    stepId,
    toolName,
    ...(pattern === undefined ? {} : { pattern }),
  };
}

async function deleteTaskAndEmit(
  task: Task,
  stepIds?: string[],
) {
  await taskRuntimeCleanupService.runProvisionalTransition(
    task.id,
    async () => {
      await TaskRepository.delete(task.id);
      return true;
    },
    (deleted) => deleted,
  );
  emitTaskDelete({ taskId: task.id, projectId: task.projectId, stepIds });
}

function startAgentForStep(stepId: string): Promise<void> {
  return startAgentWithPrReviewLifecycle(
    stepId,
    (authoritativeStepId) => agentService.start(authoritativeStepId),
    {
      findStepById: TaskStepRepository.findById,
      findTaskById: TaskRepository.findById,
    },
  );
}

const sendMessageForStep = createSendMessageForStep({
  beginSendMessage: (stepId, parts, capture) =>
    agentService.beginSendMessage(stepId, parts, capture),
  findStepById: TaskStepRepository.findById,
  findTaskById: TaskRepository.findById,
});

async function updateStepAndEmit(
  stepId: string,
  data: Parameters<typeof TaskStepRepository.update>[1],
) {
  const step = await TaskStepRepository.update(stepId, data);
  emitStepUpsert(step);
  return step;
}

async function runGit(
  args: string[],
  cwd: string,
  options: { timeoutMs?: number } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    let isSettled = false;
    const child = spawn('git', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      // This helper has no way to answer a credential prompt, so make git and
      // ssh fail immediately instead of blocking until the timeout fires.
      env: { ...process.env, ...getNonInteractiveGitEnv() },
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timeout = setTimeout(() => {
      if (isSettled) return;
      isSettled = true;
      child.kill('SIGTERM');
      reject(new Error(`git ${args.join(' ')} timed out`));
    }, options.timeoutMs ?? 15000);

    child.stdout?.on('data', (data: Buffer) => stdout.push(data));
    child.stderr?.on('data', (data: Buffer) => stderr.push(data));
    child.on('error', (error) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timeout);
      if (code === 0) {
        resolve(Buffer.concat(stdout).toString('utf8').trim());
        return;
      }

      reject(
        new Error(
          Buffer.concat(stderr).toString('utf8').trim() ||
            `git ${args.join(' ')} failed with exit code ${code}`,
        ),
      );
    });
  });
}

async function getCommitDate(commitHash: string, cwd: string): Promise<number> {
  const timestamp = await runGit(
    ['show', '-s', '--format=%ct', commitHash],
    cwd,
  );
  return Number(timestamp) || 0;
}

function assertValidSkillCreationInput(data: {
  mode: string;
  enabledBackends: string[];
  sourceSkillPath?: string;
}) {
  if (data.mode !== 'create' && data.mode !== 'improve') {
    throw new Error('mode must be "create" or "improve"');
  }
  if (
    !Array.isArray(data.enabledBackends) ||
    data.enabledBackends.length === 0
  ) {
    throw new Error('enabledBackends must be a non-empty array');
  }
  for (const b of data.enabledBackends) {
    if (!VALID_SKILL_BACKENDS.has(b)) {
      throw new Error(`Invalid backend type: ${b}`);
    }
  }
  if (data.mode === 'improve' && !data.sourceSkillPath) {
    throw new Error('sourceSkillPath is required for improve mode');
  }
}

function assertPlainObject(
  value: unknown,
  name: string,
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function assertNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

function assertOptionalBoolean(
  value: unknown,
  name: string,
): boolean | undefined {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new Error(`${name} must be a boolean`);
  }
  return value;
}

function assertValidBackendArray(
  value: unknown,
  name: string,
): AgentBackendType[] {
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be an array`);
  }
  for (const backend of value) {
    if (typeof backend !== 'string' || !VALID_SKILL_BACKENDS.has(backend)) {
      throw new Error(`Invalid backend type: ${String(backend)}`);
    }
  }
  return value as AgentBackendType[];
}

function isBackendConfigType(value: unknown): value is AgentBackendType {
  return typeof value === 'string' && VALID_BACKENDS.has(value);
}

function validateAddGitHubSourceParams(value: unknown): AddGitHubSourceParams {
  const params = assertPlainObject(value, 'params');
  return { url: assertNonEmptyString(params.url, 'url') };
}

function validateInstallSourceItemsParams(
  value: unknown,
): InstallSourceItemsParams {
  const params = assertPlainObject(value, 'params');
  if (!Array.isArray(params.items)) {
    throw new Error('items must be an array');
  }
  return {
    items: params.items.map((item, index) => {
      const itemParams = assertPlainObject(item, `items[${index}]`);
      return {
        sourceId: assertNonEmptyString(
          itemParams.sourceId,
          `items[${index}].sourceId`,
        ),
        sourceItemId: assertNonEmptyString(
          itemParams.sourceItemId,
          `items[${index}].sourceItemId`,
        ),
        targetName: assertNonEmptyString(
          itemParams.targetName,
          `items[${index}].targetName`,
        ),
        enabledBackends: assertValidBackendArray(
          itemParams.enabledBackends,
          `items[${index}].enabledBackends`,
        ),
      };
    }),
  };
}

function validateUpdateSourceInstallParams(
  value: unknown,
): UpdateSourceInstallParams {
  const params = assertPlainObject(value, 'params');
  return {
    sourceId: assertNonEmptyString(params.sourceId, 'sourceId'),
    installId: assertNonEmptyString(params.installId, 'installId'),
    overwriteLocalChanges: assertOptionalBoolean(
      params.overwriteLocalChanges,
      'overwriteLocalChanges',
    ),
  };
}

function buildSkillCreationPrompt({
  userPrompt,
  mode,
  workspacePath,
}: {
  userPrompt: string;
  mode: 'create' | 'improve';
  workspacePath: string;
}): string {
  if (mode === 'improve') {
    return [
      `Improve an existing skill based on the following request:`,
      ``,
      `<user-request>`,
      userPrompt,
      `</user-request>`,
      ``,
      `The current skill files have been copied to: ${workspacePath}`,
      `Edit the SKILL.md (and any companion files) in that directory.`,
      ``,
      `The SKILL.md must retain valid YAML frontmatter with \`name\` and \`description\` fields.`,
      `Use the skill-creator skill for best practices.`,
    ].join('\n');
  }

  return [
    `Create a new skill based on the following description:`,
    ``,
    `<user-request>`,
    userPrompt,
    `</user-request>`,
    ``,
    `Write the skill to: ${workspacePath}/<skill-name>/SKILL.md`,
    ``,
    `The SKILL.md must have YAML frontmatter:`,
    `---`,
    `name: <skill-name>`,
    `description: <one-line description>`,
    `---`,
    ``,
    `<markdown body with instructions>`,
    ``,
    `Use the skill-creator skill for best practices.`,
  ].join('\n');
}

async function activateAssociatedWorkItems(params: {
  projectId: string;
  workItemIds: string[] | null | undefined;
  updateWorkItemStatus?: boolean;
}) {
  if (params.updateWorkItemStatus === false || !params.workItemIds?.length) {
    return;
  }

  const project = await ProjectRepository.findById(params.projectId);
  if (!project?.workItemProviderId) {
    return;
  }

  dbg.ipc('Activating %d work items', params.workItemIds.length);
  for (const workItemId of params.workItemIds) {
    activateWorkItem({
      providerId: project.workItemProviderId,
      workItemId: parseInt(workItemId, 10),
    }).catch((err) => {
      dbg.ipc('Failed to activate work item %s: %O', workItemId, err);
    });
  }
}

const MAX_FILE_ATTACHMENT_SIZE = 50 * 1024 * 1024;
const PREVIEW_RELOAD_GIT_PULL_TIMEOUT_MS = 2 * 60 * 1000;
const PREVIEW_RELOAD_INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const PREVIEW_RELOAD_BUILD_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_CACHE_SUBSCRIPTIONS = 500;
const MAX_CACHE_SUBSCRIPTION_KEY_LENGTH = 300;

type CacheSubscriptionUpdateInput =
  | {
      revision?: number;
      subscriptions?: Array<Partial<CacheSubscription> | null | undefined>;
    }
  | null
  | undefined;

// Renderer owns cache subscriptions, but main still validates the IPC payload
// before storing it because this list is scanned for every cache event.
function toCacheSubscriptionUpdate(
  value: CacheSubscriptionUpdateInput,
): CacheSubscriptionUpdate {
  if (!value || typeof value !== 'object') {
    return { revision: 0, subscriptions: [] };
  }

  const revision =
    typeof value.revision === 'number' &&
    Number.isSafeInteger(value.revision) &&
    value.revision >= 0
      ? value.revision
      : 0;

  // [qac-debug] temporary: prove/disprove that the renderer's subscription list
  // is being truncated (which would silently drop project:* cache events).
  if (
    Array.isArray(value.subscriptions) &&
    value.subscriptions.length > MAX_CACHE_SUBSCRIPTIONS
  ) {
    const dropped = value.subscriptions.slice(MAX_CACHE_SUBSCRIPTIONS);
    console.warn(
      '[qac] cache subscriptions truncated: total=%d dropped=%d droppedProjectKeys=%o',
      value.subscriptions.length,
      dropped.length,
      dropped
        .map((subscription) => subscription?.resourceKey)
        .filter((key) => typeof key === 'string' && key.startsWith('project')),
    );
  }

  const subscriptions = Array.isArray(value.subscriptions)
    ? value.subscriptions
        .slice(0, MAX_CACHE_SUBSCRIPTIONS)
        .flatMap((subscription): CacheSubscription[] => {
          if (!subscription || typeof subscription !== 'object') {
            return [];
          }

          if (
            typeof subscription.resourceKey !== 'string' ||
            subscription.resourceKey.length === 0 ||
            subscription.resourceKey.length > MAX_CACHE_SUBSCRIPTION_KEY_LENGTH
          ) {
            return [];
          }

          return [
            {
              resourceKey: subscription.resourceKey,
              includeChildren: subscription.includeChildren === true,
            },
          ];
        })
    : [];

  return {
    revision,
    subscriptions,
  };
}

function emitProjectUpsert(project: unknown) {
  emitCacheEvent({ type: 'project.upsert', project: project as Project });
}

/**
 * The effective project policy is cached per project inside the model profile
 * service, so every write path that can change it (project create/update and
 * the dedicated policy write) has to drop the entry. Without this an `enforce`
 * change would only take effect after a restart.
 */
function invalidateProjectPolicy(projectId: string) {
  getModelProfileService().invalidateProjectPolicyCache({ projectId });
}

/** Tells every renderer that the globally active model profile changed. */
function broadcastActiveModelProfile(profile: ModelProfile) {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('modelProfiles:activated', { profile });
  }
}

/**
 * Backend to use for a project when nothing more specific (a step row, an AI
 * skill slot) says otherwise. Replaces the old `project.defaultAgentBackend`
 * column: the `agent` role of the pinned or active profile is now the single
 * source of truth.
 */
async function resolveProjectAgentBackend(
  projectId: string | null | undefined,
): Promise<AgentBackendType> {
  const resolved = await getModelProfileService().resolveForRole({
    role: 'agent',
    projectId: projectId ?? null,
  });
  return resolved.backend;
}

function emitProjectPatch(projectId: string, patch: Partial<Project>) {
  emitCacheEvent({ type: 'project.patch', projectId, patch });
}

function toProjectLogoSource(logoSource: string | null): Project['logoSource'] {
  return logoSource === 'uploaded' || logoSource === 'generated'
    ? logoSource
    : null;
}

function emitProjectLogoPatch(project: {
  id: string;
  logoPath: string | null;
  logoSource: string | null;
  updatedAt: string;
}) {
  emitProjectPatch(project.id, {
    logoPath: project.logoPath,
    logoSource: toProjectLogoSource(project.logoSource),
    updatedAt: project.updatedAt,
  });
}

function validateWorkItemSummaryRequest(params: unknown) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('Invalid work item summary request');
  }
  const request = params as Record<string, unknown>;
  for (const field of ['projectId', 'providerId', 'projectName'] as const) {
    if (typeof request[field] !== 'string' || !request[field].trim()) {
      throw new Error(`${field} must be a non-empty string`);
    }
  }
  if (
    typeof request.workItemId !== 'number' ||
    !Number.isInteger(request.workItemId) ||
    request.workItemId <= 0
  ) {
    throw new Error('workItemId must be a positive integer');
  }
  return {
    projectId: request.projectId as string,
    providerId: request.providerId as string,
    projectName: request.projectName as string,
    workItemId: request.workItemId,
  };
}

export function registerIpcHandlers() {
  dbg.ipc('Registering IPC handlers');

  // Track every handler as an in-flight span so a main-loop stall is logged
  // with the channels that were running at the time (see `describeActiveSpans`).
  // Wrapping `handle` once covers every channel registered below, including the
  // ones delegated to `register*IpcHandlers` helpers that receive `ipcMain`.
  // Diagnostics only: the handler's arguments, result and rejection are passed
  // through untouched, and `debug:log` is skipped to avoid recursion with the
  // renderer's own performance reporting.
  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = ((
    channel: string,
    listener: (...args: never[]) => unknown,
  ) =>
    registerHandler(channel, (async (...args: never[]) => {
      if (channel === 'debug:log') return listener(...args);
      const endSpan = beginPerformanceSpan(`ipc:${channel}`);
      try {
        return await listener(...args);
      } finally {
        endSpan();
      }
    }) as never)) as typeof ipcMain.handle;

  let previewReloadInProgress = false;

  registerPrWorkspaceIpcHandlers({
    ipcMain,
    getPullRequest,
    findProjects: ProjectRepository.findAll,
    reconcilePrWorkspaceState,
    createPrReviewTask: async ({ projectId, pullRequestId }) => {
      dbg.ipc(
        'tasks:createPrReviewTask projectId=%s prId=%d',
        projectId,
        pullRequestId,
      );
      const { task } = await createOrGetPrReviewTask(
        { projectId, pullRequestId },
        {
          findActivePrReviewTask: TaskRepository.findActivePrReviewTask,
          findProjectById: ProjectRepository.findById,
          getPullRequest,
          fetchSourceBranch: fetchPrReviewSourceBranch,
          resolveMergeBase: ({ worktreePath, sourceBranch }) =>
            resolveSourceBranchMergeBase(worktreePath, sourceBranch),
          createWorktree,
          cleanupWorktree,
          getPullRequestWorkItems,
          createTask: TaskRepository.create,
          updateTask: TaskRepository.update,
          setPrWorkspaceState: TaskRepository.setPrWorkspaceState,
          emitTaskUpsert,
        },
      );
      return task;
    },
    deletePrWorkspaceTask,
    deleteAllPrWorkspaces,
  });

  ipcMain.handle(
    'cache:setSubscriptions',
    (event, update: CacheSubscriptionUpdateInput) => {
      setCacheSubscriptions(event.sender, toCacheSubscriptionUpdate(update));
    },
  );

  ipcMain.handle('windowState:getIsFullscreen', (event) => {
    const currentWindow = BrowserWindow.fromWebContents(event.sender);
    return currentWindow?.isFullScreen() ?? false;
  });

  // Task focus (fire-and-forget from renderer)
  ipcMain.on('tasks:focused', (_, taskId: string) => {
    notificationService.closeForTask(taskId);
    agentService.setFocusedTask(taskId);
    void TaskRepository.setHasUnread(taskId, false)
      .then((task) => {
        if (task) {
          emitTaskPatch({
            taskId,
            projectId: task.projectId,
            patch: { hasUnread: false, updatedAt: task.updatedAt },
            invalidateFeed: false,
          });
        }
      })
      .catch((err) => {
        dbg.ipc('Failed to clear hasUnread for task %s: %O', taskId, err);
      });
  });

  // Projects
  ipcMain.handle('projects:findAll', () => ProjectRepository.findAll());
  ipcMain.handle('projects:findById', (_, id: string) =>
    ProjectRepository.findById(id),
  );
  ipcMain.handle('projects:create', async (_, data: NewProject) => {
    dbg.ipc('projects:create %o', { name: data.name, path: data.path });
    const mobilePreviewConfig =
      data.mobilePreviewConfig ??
      (await detectMobilePreviewProjectConfig(data.path).catch((error) => {
        dbg.ipc('projects:create mobile preview detection failed: %O', error);
        return undefined;
      }));
    const project = await ProjectRepository.create({
      ...data,
      ...(mobilePreviewConfig && { mobilePreviewConfig }),
    });
    invalidateProjectPolicy(project.id);
    emitProjectUpsert(project);
    await seedDefaultProjectPermissions(project.path).catch((error) => {
      dbg.ipc('projects:create default permissions seeding failed: %O', error);
    });
    return project;
  });
  ipcMain.handle('projects:detectAzureRemote', async (_, projectPath: string) => {
    if (!projectPath) return null;
    try {
      const remoteUrl = await runGit(
        ['remote', 'get-url', 'origin'],
        projectPath,
        { timeoutMs: 5000 },
      );
      return parseAzureRemoteUrl(remoteUrl);
    } catch {
      return null;
    }
  });
  ipcMain.handle(
    'projects:detectMobilePreview',
    async (_, projectId: string) => {
      dbg.ipc('projects:detectMobilePreview %s', projectId);
      const project = await ProjectRepository.findById(projectId);
      if (!project) throw new Error(`Project not found: ${projectId}`);
      const mobilePreviewConfig = await detectMobilePreviewProjectConfig(
        project.path,
        project.mobilePreviewConfig,
      );
      const result = await ProjectRepository.update(projectId, {
        mobilePreviewConfig,
      });
      emitProjectUpsert(result);
      return result;
    },
  );
  // Project environment variables. Values of secret vars never cross this
  // boundary: the repository strips them on read, and writes are one-way.
  ipcMain.handle('projects:listEnvVars', async (_, projectId: string) => {
    dbg.ipc('projects:listEnvVars %s', projectId);
    return ProjectEnvVarRepository.findByProjectId(projectId);
  });

  ipcMain.handle('projects:createEnvVar', async (_, data: NewProjectEnvVar) => {
    dbg.ipc('projects:createEnvVar %s %s', data.projectId, data.key);
    return ProjectEnvVarRepository.create(data);
  });

  ipcMain.handle(
    'projects:updateEnvVar',
    async (_, id: string, data: UpdateProjectEnvVar) => {
      dbg.ipc('projects:updateEnvVar %s %s', id, data.key ?? '(key unchanged)');
      return ProjectEnvVarRepository.update(id, data);
    },
  );

  ipcMain.handle('projects:deleteEnvVar', async (_, id: string) => {
    dbg.ipc('projects:deleteEnvVar %s', id);
    return ProjectEnvVarRepository.delete(id);
  });

  ipcMain.handle('projects:isSecretStorageAvailable', async () => {
    const { encryptionService } = await import(
      '../services/encryption-service'
    );
    return encryptionService.isEncryptionAvailable();
  });

  ipcMain.handle(
    'projects:update',
    async (_, id: string, data: UpdateProject) => {
      dbg.ipc('projects:update %s %o', id, data);
      if (data.path !== undefined) {
        const currentProject = await ProjectRepository.findById(id);
        if (!currentProject) throw new Error(`Project not found: ${id}`);
        await assertProjectPathUnchanged({
          currentPath: currentProject.path,
          suppliedPath: data.path,
        });
      }
      const result = await ProjectRepository.update(id, omitProjectPath(data));
      if (
        data.archivedAt !== undefined ||
        data.showWorkItemsInFeed !== undefined ||
        data.workItemProviderId !== undefined ||
        data.workItemProjectId !== undefined ||
        data.workItemProjectName !== undefined
      ) {
        invalidateWorkItemCache();
      }
      if (
        data.archivedAt !== undefined ||
        data.showPrsInFeed !== undefined ||
        data.repoProviderId !== undefined ||
        data.repoProjectId !== undefined ||
        data.repoId !== undefined
      ) {
        invalidatePrCache();
      }
      // The project row feeds the effective policy (and the repo path it is
      // read from), so any update can invalidate it.
      invalidateProjectPolicy(id);
      emitProjectUpsert(result);
      return result;
    },
  );
  ipcMain.handle(
    'projects:getEffectivePolicy',
    async (_, projectId: string) =>
      getModelProfileService().getEffectivePolicy({ projectId }),
  );
  ipcMain.handle(
    'projects:setModelPolicy',
    async (_, projectId: string, policy: ProjectModelPolicy) => {
      dbg.ipc('projects:setModelPolicy %s %s', projectId, policy?.mode);
      const result = await ProjectRepository.setModelPolicy(projectId, policy);
      invalidateProjectPolicy(projectId);
      // A per-project profile pick only means "not the current default". Once
      // the default itself changes, keeping the pick would silently shadow the
      // newly chosen one.
      await getModelProfileService().clearProjectProfilePick({ projectId });
      emitProjectUpsert(result);
      return result;
    },
  );
  ipcMain.handle(
    'projects:uploadLogo',
    async (_, projectId: string, sourcePath: string) => {
      dbg.ipc('projects:uploadLogo %s', projectId);
      const result = await uploadProjectLogo({ projectId, sourcePath });
      emitProjectLogoPatch(result);
      return result;
    },
  );
  ipcMain.handle(
    'projects:generateLogo',
    async (_, projectId: string, customPrompt?: string) => {
      dbg.ipc('projects:generateLogo %s', projectId);
      const result = await generateProjectLogo({ projectId, customPrompt });
      invalidatePrCache();
      invalidateWorkItemCache();
      emitProjectPatch(result.id, {
        logoPath: result.logoPath,
        logoSource: toProjectLogoSource(result.logoSource),
        summary: result.summary,
        updatedAt: result.updatedAt,
      });
      return result;
    },
  );
  ipcMain.handle('projects:listGeneratedLogos', (_, projectId: string) => {
    dbg.ipc('projects:listGeneratedLogos %s', projectId);
    return listGeneratedProjectLogos(projectId);
  });
  ipcMain.handle(
    'projects:selectGeneratedLogo',
    async (_, projectId: string, logoId: string) => {
      dbg.ipc('projects:selectGeneratedLogo %s %s', projectId, logoId);
      const result = await selectGeneratedProjectLogo({ projectId, logoId });
      emitProjectLogoPatch(result);
      return result;
    },
  );
  ipcMain.handle(
    'projects:deleteGeneratedLogo',
    async (_, projectId: string, logoId: string) => {
      dbg.ipc('projects:deleteGeneratedLogo %s %s', projectId, logoId);
      const result = await deleteGeneratedProjectLogo({ projectId, logoId });
      if (result) {
        emitProjectLogoPatch(result);
      }
    },
  );
  ipcMain.handle('projects:regenerateSummary', async (_, projectId: string) => {
    dbg.ipc('projects:regenerateSummary %s', projectId);
    const project = await regenerateProjectSummary(projectId);
    emitProjectPatch(project.id, {
      summary: project.summary,
      updatedAt: project.updatedAt,
    });
    return project;
  });
  ipcMain.handle('projects:getFeatureMap', async (_, projectId: string) => {
    dbg.ipc('projects:getFeatureMap %s', projectId);
    const project = await ProjectRepository.findById(projectId);
    if (!project) throw new Error('Project not found');
    return getProjectFeatureMap(project.path);
  });
  ipcMain.handle(
    'projects:createFeatureMapTask',
    async (_, projectId: string) => {
      dbg.ipc('projects:createFeatureMapTask %s', projectId);
      const project = await ProjectRepository.findById(projectId);
      if (!project) throw new Error('Project not found');

      const task = await createTaskAndEmit({
        projectId,
        type: 'feature-map',
        name: 'Map project features',
        prompt: 'Map project features',
        startCommitHash: await getCurrentCommitHash(project.path),
        updatedAt: new Date().toISOString(),
      });

      let createdTempDir: string | null = null;
      try {
        const paths = getFeatureMapTempPaths({
          projectPath: project.path,
          taskId: task.id,
        });
        createdTempDir = paths.tempDir;
        await fs.mkdir(paths.tempDir, { recursive: true });
        const slotConfig = await resolveAiSkillSlot(
          'project-feature-map',
          project.aiSkillSlots,
        );
        const existingFeatureMapPath = await getExistingProjectFeatureMapPath(
          project.path,
        );
        const existingFeatureMapCopyPath =
          await copyExistingProjectFeatureMapToTemp({
            existingFeatureMapPath,
            tempDir: paths.tempDir,
          });
        const prompt = buildProjectFeatureMapPrompt({
          project,
          tempFilePath: paths.tempFilePath,
          existingFeatureMapPath: existingFeatureMapCopyPath,
          skillName: slotConfig?.skillName,
        });
        const meta: FeatureMapStepMeta = {
          projectId,
          projectPath: project.path,
          tempDir: paths.tempDir,
          tempFilePath: paths.tempFilePath,
          savedFilePath: paths.savedFilePath,
        };

        const step = await StepService.create({
          taskId: task.id,
          name: 'Draft feature map',
          type: 'feature-map',
          promptTemplate: prompt,
          interactionMode: 'auto',
          modelPreference: slotConfig?.model ?? 'default',
          thinkingEffort: slotConfig?.thinkingEffort ?? null,
          agentBackend:
            slotConfig?.backend ??
            (await resolveProjectAgentBackend(project.id)),
          meta,
        });

        startAgentForStep(step.id).catch((err) => {
          dbg.ipc(
            'Error auto-starting feature map agent for step %s: %O',
            step.id,
            err,
          );
        });

        return task;
      } catch (err) {
        await cleanupFeatureMapTempDirsForTask(task.id);
        if (createdTempDir) {
          await cleanupFeatureMapTempDir(createdTempDir).catch(() => {});
        }
        await deleteTaskAndEmit(task).catch(() => {});
        throw err;
      }
    },
  );
  ipcMain.handle(
    'projects:saveFeatureMapFromTask',
    async (_, stepId: string) => {
      dbg.ipc('projects:saveFeatureMapFromTask %s', stepId);
      const step = await TaskStepRepository.findById(stepId);
      if (!step || step.type !== 'feature-map') {
        throw new Error('Invalid stepId: must reference a feature-map step');
      }
      if (!isFeatureMapStepMeta(step.meta)) {
        throw new Error(
          'Invalid step: missing or malformed feature-map metadata',
        );
      }
      const meta = step.meta;

      const project = await ProjectRepository.findById(meta.projectId);
      if (!project || project.path !== meta.projectPath) {
        throw new Error('Feature map project metadata is stale');
      }

      const validation = await validateProjectFeatureMapDraft({
        tempFilePath: meta.tempFilePath,
      });
      if (validation.status === 'invalid') {
        await updateStepAndEmit(stepId, {
          meta: { ...meta, draftValidation: validation },
        });
        throw new Error(`Feature map not ready: ${validation.error}`);
      }

      const featureMap = await saveProjectFeatureMapFromTemp({
        tempFilePath: meta.tempFilePath,
        savedFilePath: meta.savedFilePath,
      });
      await updateStepAndEmit(stepId, {
        meta: { ...meta, draftValidation: validation, saved: true },
      });
      await cleanupFeatureMapTempDir(meta.tempDir).catch((err) => {
        dbg.ipc(
          'Failed to cleanup feature map temp dir %s after save: %O',
          meta.tempDir,
          err,
        );
      });
      const updatedTask = await taskRuntimeCleanupService.runProvisionalTransition(
        step.taskId,
        () => TaskRepository.markUserCompleted(step.taskId),
        (task) => task.userCompleted,
      );
      emitTaskUpsert(updatedTask);
      return featureMap;
    },
  );
  ipcMain.handle(
    'projects:getFeatureMapDraftDiff',
    async (_, stepId: string) => {
      dbg.ipc('projects:getFeatureMapDraftDiff %s', stepId);
      const step = await TaskStepRepository.findById(stepId);
      if (!step || step.type !== 'feature-map') {
        throw new Error('Invalid stepId: must reference a feature-map step');
      }
      if (!isFeatureMapStepMeta(step.meta)) {
        throw new Error(
          'Invalid step: missing or malformed feature-map metadata',
        );
      }
      const meta = step.meta;

      const project = await ProjectRepository.findById(meta.projectId);
      if (!project || project.path !== meta.projectPath) {
        throw new Error('Feature map project metadata is stale');
      }

      return getProjectFeatureMapDraftDiff({
        projectPath: project.path,
        tempFilePath: meta.tempFilePath,
      });
    },
  );
  ipcMain.handle('projects:detectLogos', (_, projectPath: string) => {
    dbg.ipc('projects:detectLogos %s', projectPath);
    return detectProjectLogos(projectPath);
  });
  ipcMain.handle('projects:removeLogo', async (_, projectId: string) => {
    dbg.ipc('projects:removeLogo %s', projectId);
    const result = await removeProjectLogo(projectId);
    emitProjectLogoPatch(result);
    return result;
  });
  ipcMain.handle('projects:delete', async (_, id: string) => {
    dbg.ipc('projects:delete %s', id);
    // Favorites run outside any task, so task cleanup never reaches them.
    await runCommandService.stopCommandsForTask(getProjectRootRunId(id));
    const project = await ProjectRepository.findById(id);
    const result = await deleteProjectRetainingMemory(id);
    if (project) {
      await cleanupProjectLogos(id);
      await cleanupProjectLogoPath(project.logoPath);
    }
    emitCacheEvent({ type: 'project.delete', projectId: id });
    return result;
  });
  ipcMain.handle(
    'projects:deleteWorktreesFolder',
    async (_, projectId: string) => {
      dbg.ipc('projects:deleteWorktreesFolder %s', projectId);
      await deleteProjectWorktreesFolder(projectId);
      const project = await ProjectRepository.findById(projectId);
      if (project) {
        emitProjectUpsert(project);
      }
    },
  );
  ipcMain.handle('projects:reorder', async (_, orderedIds: string[]) => {
    const projects = await ProjectRepository.reorder(orderedIds);
    for (const project of projects) {
      emitProjectUpsert(project);
    }
    emitCacheEvent({
      type: 'resource.invalidate',
      resourceKey: 'projects',
      reason: 'projects reordered',
    });
    return projects;
  });
  ipcMain.handle('projects:getBranches', async (_, projectId: string) => {
    const project = await ProjectRepository.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }
    return getProjectBranches(project.path);
  });
  ipcMain.handle(
    'projects:getBranchesForPath',
    async (_, projectPath: string) => {
      return getProjectBranches(projectPath);
    },
  );
  ipcMain.handle('projects:getCurrentBranch', async (_, projectId: string) => {
    const project = await ProjectRepository.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }
    return getCurrentBranch(project.path);
  });
  ipcMain.handle('projects:isGitRepository', async (_, projectId: string) => {
    const project = await ProjectRepository.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }
    return isGitRepository(project.path);
  });
  /**
   * Resolves a project's repository path, so the git handlers below never act
   * on a path supplied by the renderer.
   */
  const requireProjectPath = async (projectId: string): Promise<string> => {
    const project = await ProjectRepository.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }
    return project.path;
  };

  ipcMain.handle('projects:git:getStatus', async (_, projectId: string) => {
    return getProjectGitStatus(await requireProjectPath(projectId));
  });
  ipcMain.handle(
    'projects:git:getGraph',
    async (
      _,
      projectId: string,
      limit?: number,
      skip?: number,
      filter?: ProjectGitLogFilter,
    ) => {
      return getProjectGitGraph({
        repoPath: await requireProjectPath(projectId),
        limit,
        skip,
        query: filter?.query,
        branches: filter?.branches,
      });
    },
  );
  ipcMain.handle(
    'projects:git:getCommitCount',
    async (_, projectId: string, filter?: ProjectGitLogFilter) => {
      return getProjectCommitCount({
        repoPath: await requireProjectPath(projectId),
        query: filter?.query,
        branches: filter?.branches,
      });
    },
  );
  ipcMain.handle(
    'projects:git:getCommitDetail',
    async (_, projectId: string, commitHash: string) => {
      return getProjectCommitDetail({
        repoPath: await requireProjectPath(projectId),
        commitHash,
      });
    },
  );
  ipcMain.handle(
    'projects:git:getCommitFileContent',
    async (_, projectId: string, commitHash: string, filePath: string) => {
      return getProjectCommitFileContent({
        repoPath: await requireProjectPath(projectId),
        commitHash,
        filePath,
      });
    },
  );
  ipcMain.handle(
    'projects:git:getWorkingTreeFiles',
    async (_, projectId: string) => {
      return getProjectWorkingTreeFiles(await requireProjectPath(projectId));
    },
  );
  ipcMain.handle(
    'projects:git:fetch',
    async (_, projectId: string, interactive?: boolean) => {
      return fetchProjectRemotes(await requireProjectPath(projectId), {
        interactive,
      });
    },
  );
  ipcMain.handle('projects:git:init', async (_, projectId: string) => {
    return initProjectRepository(await requireProjectPath(projectId));
  });
  ipcMain.handle('projects:git:push', async (_, projectId: string) => {
    return pushProject(await requireProjectPath(projectId));
  });
  ipcMain.handle('projects:git:pull', async (_, projectId: string) => {
    return pullProject(await requireProjectPath(projectId));
  });
  ipcMain.handle(
    'projects:git:checkoutBranch',
    async (_, projectId: string, branchName: string) => {
      return checkoutProjectBranch({
        repoPath: await requireProjectPath(projectId),
        branchName,
      });
    },
  );

  ipcMain.handle('projects:getCommitIgnore', async (_, projectId: string) => {
    const project = await ProjectRepository.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }
    return getProjectCommitIgnore(project.path);
  });
  ipcMain.handle(
    'projects:updateCommitIgnore',
    async (_, projectId: string, content: string) => {
      const project = await ProjectRepository.findById(projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      await updateProjectCommitIgnore({ projectPath: project.path, content });
    },
  );
  ipcMain.handle(
    'projects:getSkills',
    async (
      _,
      projectId: string,
      backendTypeOverride?: AgentBackendType | null,
    ) => {
    const project = await ProjectRepository.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }
    // The caller (e.g. the new-task overlay) may have a backend selected that
    // differs from the project's `agent` role, so prefer its explicit choice.
    const backendType =
      backendTypeOverride && VALID_SKILL_BACKENDS.has(backendTypeOverride)
        ? backendTypeOverride
        : await resolveProjectAgentBackend(project.id);
    dbg.ipc(
      'projects:getSkills for project: %s, path: %s, backend: %s',
      projectId,
      project.path,
      backendType,
    );
    const managed = await getAllManagedSkills({
      backendType,
      projectPath: project.path,
    });
    return managed
      .filter((s) => s.enabledBackends[backendType] === true)
      .map(({ name, description, source, pluginName, skillPath }) => ({
        name,
        description,
        source,
        pluginName,
        skillPath,
      }));
    },
  );

  ipcMain.handle(
    'agentMemory:getDashboard',
    async (
      _,
      params: {
        projectId?: string;
        evidencePage?: number;
        extractionRunPage?: number;
        pageSize?: number;
      },
    ) => agentMemoryDashboardService.getDashboard(params),
  );
  ipcMain.handle(
    'agentMemory:extractNow',
    async (_, projectId: string) => agentMemoryDashboardService.extractNow(projectId),
  );
  ipcMain.handle(
    'agentMemory:retryRun',
    async (
      _,
      params: {
        projectId?: string;
        runId: string;
        scope: 'project' | 'global';
      },
    ) => agentMemoryDashboardService.retryRun(params),
  );

  // Tasks
  ipcMain.handle('tasks:findAll', () => TaskRepository.findAll());
  ipcMain.handle('tasks:findByProjectId', (_, projectId: string) =>
    TaskRepository.findByProjectId(projectId),
  );
  ipcMain.handle('tasks:findAllActive', () => TaskRepository.findAllActive());
  ipcMain.handle(
    'tasks:findAllCompleted',
    (_, params: { limit: number; offset: number }) =>
      TaskRepository.findAllCompleted(params),
  );
  ipcMain.handle('tasks:findById', (_, id: string) =>
    TaskRepository.findById(id),
  );
  ipcMain.handle(
    'tasks:create',
    async (
      _,
      data: NewTask & {
        interactionMode?: InteractionMode | null;
        modelPreference?: string | null;
        thinkingEffort?: ThinkingEffort | null;
        agentBackend?: AgentBackendType | null;
        agentMemoryPrompt?: string;
        agentMemoryReviews?: unknown;
      },
    ) => {
      const {
        interactionMode,
        modelPreference,
        thinkingEffort,
        agentBackend,
        images,
        updateWorkItemStatus,
        agentMemoryPrompt,
        agentMemoryReviews: _agentMemoryReviews,
        ...rendererTaskData
      } = data;
      const taskData = sanitizeRendererTaskCreate(rendererTaskData);
      const taskPromptOccurredAt = new Date().toISOString();
      const project = await ProjectRepository.findById(taskData.projectId);
      if (!project) {
        throw new Error(`Project ${taskData.projectId} not found`);
      }

      let startCommitHash: string | null = null;
      if (await isGitRepository(project.path)) {
        startCommitHash = await getCurrentCommitHash(project.path);
      }

      const task = await createTaskAndEmit({
        ...taskData,
        startCommitHash,
      });

      // Auto-create a single step for the task
      const step = await StepService.create({
        taskId: task.id,
        name: 'Step 1',
        promptTemplate: data.prompt,
        interactionMode: interactionMode ?? null,
        modelPreference: modelPreference ?? null,
        thinkingEffort: thinkingEffort ?? null,
        agentBackend: agentBackend ?? null,
        images: images ?? null,
      });
      captureCreatedTaskPromptBoundary({
        task,
        stepId: step.id,
        originalUserText: agentMemoryPrompt,
        submittedPrompt: step.promptTemplate,
        createdAt: taskPromptOccurredAt,
      });
      void workActivityService.recordTaskPrompt({
        stepId: step.id,
        prompt: buildTaskCreationActivityText({
          prompt: taskData.prompt,
          images,
        }),
        occurredAt: taskPromptOccurredAt,
      });

      // Optionally activate associated work items in Azure DevOps.
      await activateAssociatedWorkItems({
        projectId: data.projectId,
        workItemIds: task.workItemIds,
        updateWorkItemStatus,
      });

      return task;
    },
  );
  ipcMain.handle(
    'tasks:createWithWorktree',
    async (
      event,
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
        agentMemoryReviews?: unknown;
      },
    ) => {
      const {
        useWorktree,
        useExistingBranch,
        sourceBranch,
        autoStart,
        images,
        interactionMode,
        modelPreference,
        thinkingEffort,
        agentBackend,
        updateWorkItemStatus,
        agentMemoryPrompt,
        agentMemoryReviews: _agentMemoryReviews,
        ...rendererTaskData
      } = data;
      const taskData = sanitizeRendererTaskCreate(rendererTaskData);
      const taskPromptOccurredAt = new Date().toISOString();
      dbg.ipc(
        'tasks:createWithWorktree useWorktree=%s, useExistingBranch=%s, sourceBranch=%s, autoStart=%s',
        useWorktree,
        useExistingBranch,
        sourceBranch,
        autoStart,
      );

      let task;

      if (!useWorktree) {
        // No worktree requested, diff against the main repo from task creation.
        dbg.ipc('Creating task without worktree');
        const project = await ProjectRepository.findById(taskData.projectId);
        if (!project) {
          throw new Error(`Project ${taskData.projectId} not found`);
        }

        let startCommitHash: string | null = null;
        if (await isGitRepository(project.path)) {
          startCommitHash = await getCurrentCommitHash(project.path);
        }

        task = await createTaskAndEmit({
          ...taskData,
          startCommitHash,
        });
      } else {
        // Get the project to access its path and name
        const project = await ProjectRepository.findById(taskData.projectId);
        if (!project) {
          throw new Error(`Project ${taskData.projectId} not found`);
        }

        // Generate task name first (if not already provided)
        // This allows the worktree directory to use the same name
        let taskName = taskData.name;
        if (!taskName) {
          dbg.ipc('Generating task name from prompt');
          taskName = await generateTaskName(
            taskData.prompt,
            project.aiSkillSlots,
            {
              feature: 'task-name',
              projectId: taskData.projectId,
              taskId: null,
              stepId: null,
              taskName: taskData.name ?? null,
              projectName: project.name,
            },
          );
          dbg.ipc('Generated task name: %s', taskName);
          // taskName may still be null if generation fails - that's ok
        }

        // Create the worktree using the generated task name
        // Use provided sourceBranch, fall back to project defaultBranch, or undefined for current HEAD
        const effectiveSourceBranch = sourceBranch ?? project.defaultBranch;
        let worktreeStartPoint = effectiveSourceBranch ?? undefined;
        if (
          !useExistingBranch &&
          project.autoPullSourceBranch &&
          effectiveSourceBranch
        ) {
          dbg.ipc(
            'Pulling source branch before worktree: %s',
            effectiveSourceBranch,
          );
          worktreeStartPoint = await pullSourceBranch({
            repoPath: project.path,
            sourceBranch: effectiveSourceBranch,
          });
        }
        dbg.ipc(
          'Creating worktree from branch: %s',
          effectiveSourceBranch ?? 'HEAD',
        );
        const {
          worktreePath,
          startCommitHash,
          branchName,
          sourceBranch: actualSourceBranch,
        } = await createWorktree(
          project.path,
          project.id,
          project.name,
          taskData.prompt,
          taskName ?? undefined,
          effectiveSourceBranch ?? undefined,
          worktreeStartPoint,
          useExistingBranch,
        );

        dbg.ipc('Worktree created: %s, branch: %s', worktreePath, branchName);

        // Relocate attached files from project .jean-claude/tmp/ to worktree .jean-claude/tmp/
        const attachedFileRegex =
          /<file\s+name="([^"]+)"\s+path="([^"]+)"\s*\/>/g;
        if (attachedFileRegex.test(taskData.prompt)) {
          const wtTmpDir = path.join(worktreePath, '.jean-claude', 'tmp');
          await fs.mkdir(wtTmpDir, { recursive: true });

          // Reset regex lastIndex after test()
          attachedFileRegex.lastIndex = 0;
          const projectTmpDir = path.join(project.path, '.jean-claude', 'tmp');
          const relocations: Array<{
            oldPath: string;
            newPath: string;
          }> = [];
          let match;
          while ((match = attachedFileRegex.exec(taskData.prompt)) !== null) {
            const oldFilePath = match[2];
            const relativeToProjectTmp = path.relative(
              projectTmpDir,
              oldFilePath,
            );
            const isProjectTempAttachment =
              relativeToProjectTmp !== '' &&
              !relativeToProjectTmp.startsWith('..') &&
              !path.isAbsolute(relativeToProjectTmp);
            if (!isProjectTempAttachment) continue;

            const basename = path.basename(oldFilePath);
            const newFilePath = path.join(wtTmpDir, basename);
            try {
              const stats = await fs.stat(oldFilePath);
              if (stats.size > MAX_FILE_ATTACHMENT_SIZE) continue;

              await fs.copyFile(oldFilePath, newFilePath);
              relocations.push({
                oldPath: oldFilePath,
                newPath: newFilePath,
              });
            } catch (err) {
              dbg.ipc('Failed to relocate attachment %s: %O', oldFilePath, err);
            }
          }
          for (const { oldPath, newPath } of relocations) {
            // Replace only within path="..." attributes to avoid unintended matches
            taskData.prompt = taskData.prompt.replaceAll(
              `path="${oldPath}"`,
              `path="${newPath}"`,
            );
          }
        }

        // Create the task with worktree info and generated name
        task = await createTaskAndEmit({
          ...taskData,
          name: taskName,
          worktreePath,
          startCommitHash,
          branchName,
          sourceBranch: actualSourceBranch,
        });
      }

      // Auto-create a single step for the task
      const step = await StepService.create({
        taskId: task.id,
        name: 'Step 1',
        promptTemplate: taskData.prompt,
        interactionMode: interactionMode ?? null,
        modelPreference: modelPreference ?? null,
        thinkingEffort: thinkingEffort ?? null,
        agentBackend: agentBackend ?? null,
        images: images ?? null,
      });
      captureCreatedTaskPromptBoundary({
        task,
        stepId: step.id,
        originalUserText: agentMemoryPrompt,
        submittedPrompt: step.promptTemplate,
        createdAt: taskPromptOccurredAt,
      });
      void workActivityService.recordTaskPrompt({
        stepId: step.id,
        prompt: buildTaskCreationActivityText({
          prompt: taskData.prompt,
          images,
        }),
        occurredAt: taskPromptOccurredAt,
      });

      // Optionally activate associated work items in Azure DevOps.
      await activateAssociatedWorkItems({
        projectId: taskData.projectId,
        workItemIds: task.workItemIds,
        updateWorkItemStatus,
      });

      // Auto-start the agent if requested
      if (autoStart && task) {
        dbg.ipc('Auto-starting agent for step %s (task %s)', step.id, task.id);
        const window = BrowserWindow.fromWebContents(event.sender);
        if (window) {
          agentService.setMainWindow(window);
        }
        // Attach pending images so they're included in the first prompt
        if (images?.length) {
          agentService.setPendingImages(task.id, images);
        }
        // Start agent in background (don't await to return task immediately)
        startAgentForStep(step.id).catch((err) => {
          dbg.ipc('Error auto-starting agent for step %s: %O', step.id, err);
        });
      }

      return task;
    },
  );
  registerStartPrCommandHandler({
    ipcMain,
    startPrCommand,
    deps: {
      findActivePrReviewTask: TaskRepository.findActivePrReviewTask,
      findProjectById: ProjectRepository.findById,
      getPullRequest,
      fetchSourceBranch: fetchPrReviewSourceBranch,
      resolveMergeBase: ({ worktreePath, sourceBranch }) =>
        resolveSourceBranchMergeBase(worktreePath, sourceBranch),
      createWorktree,
      cleanupWorktree,
      getPullRequestWorkItems,
      createTask: TaskRepository.create,
      updateTask: TaskRepository.update,
      setPrWorkspaceState: TaskRepository.setPrWorkspaceState,
      emitTaskUpsert,
      findCommandById: ProjectCommandRepository.findById,
      findCommandGroupById: ProjectCommandGroupRepository.findById,
      resetLogs: (taskId, runCommandIds) => {
        runCommandIds.forEach((runCommandId) => {
          resetRunCommandLogsAndBroadcast({
            taskId,
            runCommandId,
            generation: 0,
          });
        });
      },
      startCommand: (startParams, options) =>
        runCommandService.startCommand(startParams, options),
      startGroup: (startParams, options) =>
        runCommandService.startGroup(startParams, options),
    },
  });
  ipcMain.handle('tasks:update', async (_, id: string, data: UpdateTask) => {
    const task = await TaskRepository.findById(id);
    if (task) validateRendererTaskUpdate(task, data);

    if (data.status === undefined && data.userCompleted === undefined) {
      return updateTaskAndEmit(id, data);
    }

    return task
      ? runTaskDestructiveWithPrReviewLifecycle(
          task,
          () => updateTaskAndEmit(id, data),
          { findTaskById: TaskRepository.findById },
        )
      : updateTaskAndEmit(id, data);
  });
  ipcMain.handle(
    'tasks:setSourceBranch',
    async (_, params: { taskId: string; sourceBranch: string }) => {
      const { taskId, sourceBranch } = params;
      const task = await TaskRepository.findById(taskId);
      if (!task) throw new Error(`Task ${taskId} not found`);
      const project = await ProjectRepository.findById(task.projectId);
      if (!project) throw new Error(`Project ${task.projectId} not found`);
      const branches = await getProjectBranches(project.path);
      validateTaskSourceBranchChange({ task, sourceBranch, branches });

      const worktreePath = task.worktreePath ?? '';
      const mergeBase = await resolveSourceBranchMergeBase(
        worktreePath,
        sourceBranch,
      );
      if (!mergeBase) {
        throw new Error(
          `No common ancestor between this task and ${sourceBranch}`,
        );
      }
      return updateTaskAndEmit(taskId, { sourceBranch });
    },
  );
  ipcMain.handle(
    'tasks:setBranchName',
    async (_, params: { taskId: string; branchName: string }) => {
      const { taskId } = params;
      const branchName = params.branchName.trim();
      const task = await TaskRepository.findById(taskId);
      if (!task) throw new Error(`Task ${taskId} not found`);
      const project = await ProjectRepository.findById(task.projectId);
      if (!project) throw new Error(`Project ${task.projectId} not found`);
      const branches = await getProjectBranches(project.path);
      validateTaskBranchRename({ task, newBranch: branchName, branches });
      const worktreePath = task.worktreePath;
      if (!worktreePath) throw new Error('Only worktree tasks have a branch');

      const { previousBranch } = await renameWorktreeBranch({
        worktreePath,
        newBranch: branchName,
      });
      try {
        return await updateTaskAndEmit(taskId, { branchName });
      } catch (error) {
        // Keep git and the database in agreement: a stale branchName breaks
        // every later push/merge/cleanup path.
        await renameWorktreeBranch({
          worktreePath,
          newBranch: previousBranch,
        }).catch(() => undefined);
        throw error;
      }
    },
  );
  ipcMain.handle(
    'tasks:updatePendingMessage',
    (_, id: string, pendingMessage: string | null) =>
      TaskRepository.updatePendingMessage(id, pendingMessage).then((task) => {
        emitTaskUpsert(task);
        return task;
      }),
  );
  ipcMain.handle(
    'tasks:delete',
    async (
      _,
      id: string,
      options?: {
        deleteWorktree?: boolean;
      },
    ) => {
      const deleteOperation = async (task: Task | undefined) => {
        if (task?.worktreePath) {
          const project = await ProjectRepository.findById(task.projectId);
          if (project) {
            await cleanupTaskForDeletion(
              {
                task,
                projectPath: project.path,
                force: options?.deleteWorktree ?? false,
              },
              {
                stopCommandsForTask: (taskId) =>
                  runCommandService.stopCommandsForTask(taskId),
                closeEditorWindowsForTaskWorktree,
                pathExists,
                cleanupWorktree,
                cleanupMissingWorktree,
                getVerifiedCleanupIdentity:
                  TaskRepository.getVerifiedCleanupIdentity,
                markCleanupIdentityVerified:
                  TaskRepository.markCleanupIdentityVerified,
              },
            );
            dbg.ipc('Deleted worktree for task %s', id);
          } else {
            await ensureTaskCommandsStopped(id, (taskId) =>
              runCommandService.stopCommandsForTask(taskId),
            );
          }
        } else {
          await ensureTaskCommandsStopped(id, (taskId) =>
            runCommandService.stopCommandsForTask(taskId),
          );
        }
        dbg.ipc('Stopped commands for task %s', id);

        // Clean up task-scoped temporary workspaces (in parallel)
        const steps = await TaskStepRepository.findByTaskId(id);
        await Promise.all(
          steps
            .filter(
              (step) =>
                (step.type === 'skill-creation' &&
                  isSkillCreationStepMeta(step.meta)) ||
                (step.type === 'feature-map' && isFeatureMapStepMeta(step.meta)),
            )
            .map((step) => {
              const cleanup =
                step.type === 'feature-map' && isFeatureMapStepMeta(step.meta)
                  ? cleanupFeatureMapTempDir(step.meta.tempDir)
                  : cleanupSkillWorkspace(
                      (step.meta as SkillCreationStepMeta).workspacePath,
                    );
              return cleanup.catch((err) => {
                dbg.ipc(
                  'Failed to cleanup temp workspace for step %s: %O',
                  step.id,
                  err,
                );
              });
            }),
        );

        if (task) {
          await deleteTaskAndEmit(
            task,
            steps.map((step) => step.id),
          );
        } else {
          await TaskRepository.delete(id);
        }
        dbg.ipc('Deleted task %s', id);
          };

      return routeTaskDeletion(
        { taskId: id },
        {
          findTaskById: TaskRepository.findById,
          deletePrWorkspaceTask,
          deleteGenericTask: (task) =>
            task
              ? runTaskDestructiveWithPrReviewLifecycle(task, deleteOperation, {
                  findTaskById: TaskRepository.findById,
                })
              : deleteOperation(undefined),
        },
      );
    },
  );
  ipcMain.handle(
    'steps:setMode',
    async (_, stepId: string, mode: InteractionMode) => {
      const step = await TaskStepRepository.findById(stepId);
      if (step) validateRendererStepModeChange(step);
      await agentService.setMode(stepId, mode);
      return TaskStepRepository.findById(stepId);
    },
  );
  ipcMain.handle(
    'steps:setAutoAccept',
    async (_, stepId: string, enabled: boolean) => {
      const step = await TaskStepRepository.findById(stepId);
      if (step) validateRendererStepModeChange(step);
      await agentService.setAutoAccept(stepId, enabled);
      return agentService.isAutoAcceptEnabled(stepId);
    },
  );
  ipcMain.handle('steps:getAutoAccept', async (_, stepId: string) => {
    return agentService.isAutoAcceptEnabled(stepId);
  });
  ipcMain.handle('steps:submitPrReview', async (_, stepId: string) => {
    dbg.ipc('steps:submitPrReview stepId=%s', stepId);

    const step = await TaskStepRepository.findById(stepId);
    if (!step) throw new Error(`Step not found: ${stepId}`);
    if (step.type !== 'pr-review')
      throw new Error('Step is not a pr-review type');

    const meta = step.meta as import('@shared/types').PrReviewStepMeta;
    const enabledComments = meta.comments.filter((c) => c.enabled);

    if (enabledComments.length > 0) {
      const project = await ProjectRepository.findById(meta.projectId);
      if (
        !project?.repoProviderId ||
        !project?.repoProjectId ||
        !project?.repoId
      ) {
        throw new Error('Project has no linked repository');
      }

      const results = await Promise.allSettled(
        enabledComments.map((comment) =>
          addPullRequestFileComment({
            providerId: project.repoProviderId!,
            projectId: project.repoProjectId!,
            repoId: project.repoId!,
            pullRequestId: meta.pullRequestId,
            filePath: comment.filePath,
            line: comment.lineNumber,
            content: comment.comment,
          }),
        ),
      );

      const failedCommentSet = new Set<(typeof enabledComments)[number]>();
      for (const [index, result] of results.entries()) {
        if (result.status === 'rejected') {
          failedCommentSet.add(enabledComments[index]);
        }
      }

      const failed = failedCommentSet.size;
      if (failed > 0) {
        dbg.ipc(
          '%d of %d comments failed to post',
          failed,
          enabledComments.length,
        );

        const updatedMeta: import('@shared/types').PrReviewStepMeta = {
          ...meta,
          comments: meta.comments.map((comment) => ({
            ...comment,
            enabled: failedCommentSet.has(comment),
          })),
          submittedAt: new Date().toISOString(),
          submittedCount: enabledComments.length - failed,
          submissionError: `${failed} of ${enabledComments.length} comments failed to post. You can retry the remaining comments.`,
        };

        const updatedStep = await updateStepAndEmit(stepId, {
          status: 'ready',
          meta: updatedMeta,
        });

        await StepService.syncTaskStatus(step.taskId);
        return updatedStep;
      }

      const updatedMeta: import('@shared/types').PrReviewStepMeta = {
        ...meta,
        submittedAt: new Date().toISOString(),
        submittedCount: enabledComments.length - failed,
        submissionError: undefined,
      };
      await updateStepAndEmit(stepId, {
        status: 'completed',
        meta: updatedMeta,
      });
    } else {
      const updatedMeta: import('@shared/types').PrReviewStepMeta = {
        ...meta,
        submittedAt: new Date().toISOString(),
        submittedCount: 0,
        submissionError: undefined,
      };
      await updateStepAndEmit(stepId, {
        status: 'completed',
        meta: updatedMeta,
      });
    }

    await StepService.syncTaskStatus(step.taskId);
    return TaskStepRepository.findById(stepId);
  });
  ipcMain.handle('tasks:toggleUserCompleted', async (_, id: string) => {
    const initialTask = await TaskRepository.findById(id);
    const toggleOperation = async (taskBefore: Task | undefined) => {
      const isCompleting = taskBefore && !taskBefore.userCompleted;

      if (isCompleting) {
        await ensureTaskCommandsStopped(id, (taskId) =>
          runCommandService.stopCommandsForTask(taskId),
        );
        await closeEditorWindowsForTaskWorktree(taskBefore);
      }

      const updatedTask = await TaskRepository.toggleUserCompleted(id);
      emitTaskUpsert(updatedTask);

      if (isCompleting) {
        await cleanupFeatureMapTempDirsForTask(id);
        await agentService.compactRawMessages(id);
      }

      return updatedTask;
    };

    return initialTask
      ? runTaskDestructiveWithPrReviewLifecycle(
          initialTask,
          toggleOperation,
          { findTaskById: TaskRepository.findById },
        )
      : toggleOperation(undefined);
  });
  ipcMain.handle(
    'tasks:complete',
    async (_, id: string, options: { cleanupWorktree?: boolean }) => {
      const initialTask = await TaskRepository.findById(id);
      if (!initialTask) throw new Error('Task not found');

      return runTaskDestructiveWithPrReviewLifecycle(
        initialTask,
        (task) =>
          completeTaskWithWorktreeCleanup(
            { task, cleanupWorktree: options.cleanupWorktree ?? false },
            {
              stopCommandsForTask: (taskId) =>
                runCommandService.stopCommandsForTask(taskId),
              closeEditorWindowsForTaskWorktree,
              cleanupPrReviewWorkspace: (prReviewTask) =>
                cleanPrReviewWorkspaceUnlocked(prReviewTask, {
                  findTaskById: TaskRepository.findById,
                  findProjectById: ProjectRepository.findById,
                  stopCommandsForTask: (taskId) =>
                    runCommandService.stopCommandsForTask(taskId),
                  closeEditorWindowsForTaskWorktree,
                  pathExists,
                  cleanupWorktree,
                  cleanupMissingWorktree,
                  getVerifiedCleanupIdentity:
                    TaskRepository.getVerifiedCleanupIdentity,
                  markCleanupIdentityVerified:
                    TaskRepository.markCleanupIdentityVerified,
                  clearCleanupIdentity: TaskRepository.clearCleanupIdentity,
                  clearWorktreeMetadata: (taskId) =>
                    TaskRepository.update(taskId, {
                      worktreePath: null,
                      branchName: null,
                      startCommitHash: null,
                      sourceBranch: null,
                    }),
                  emitTaskUpsert,
                }),
              cleanupTaskWorktree: async (cleanupTask) => {
                const project = await ProjectRepository.findById(
                  cleanupTask.projectId,
                );
                if (!project || !cleanupTask.worktreePath) {
                  throw new Error('Task worktree project not found');
                }
                await cleanupTaskWorktree(
                  {
                    task: {
                      ...cleanupTask,
                      worktreePath: cleanupTask.worktreePath,
                    },
                    projectPath: project.path,
                    keepBranch: false,
                  },
                  {
                    stopCommandsForTask: (taskId) =>
                      runCommandService.stopCommandsForTask(taskId),
                    pathExists,
                    closeEditorWindowsForTaskWorktree,
                    cleanupWorktree,
                    cleanupMissingWorktree,
                    getVerifiedCleanupIdentity:
                      TaskRepository.getVerifiedCleanupIdentity,
                    markCleanupIdentityVerified:
                      TaskRepository.markCleanupIdentityVerified,
                    clearCleanupIdentity: TaskRepository.clearCleanupIdentity,
                    clearWorktreeMetadata: (taskId) =>
                      updateTaskAndEmit(taskId, {
                        worktreePath: null,
                        branchName: null,
                        startCommitHash: null,
                        sourceBranch: null,
                      }),
                  },
                );
                const updatedTask = await TaskRepository.findById(
                  cleanupTask.id,
                );
                if (!updatedTask) throw new Error('Task not found after cleanup');
                return { task: updatedTask };
              },
              markUserCompleted: TaskRepository.markUserCompleted,
              clearWorktreeMetadata: (taskId) =>
                updateTaskAndEmit(taskId, {
                  worktreePath: null,
                  branchName: null,
                  startCommitHash: null,
                  sourceBranch: null,
                }),
              cleanupFeatureMapTempDirs: cleanupFeatureMapTempDirsForTask,
              compactRawMessages: (taskId) =>
                agentService.compactRawMessages(taskId),
              emitTaskUpsert,
            },
          ),
        { findTaskById: TaskRepository.findById },
      );
    },
  );
  ipcMain.handle('tasks:clearUserCompleted', async (_, id: string) => {
    const initialTask = await TaskRepository.findById(id);
    const clearOperation = () =>
      TaskRepository.clearUserCompleted(id).then((task) => {
        emitTaskUpsert(task);
        return task;
      });
    return initialTask
      ? runTaskDestructiveWithPrReviewLifecycle(
          initialTask,
          clearOperation,
          { findTaskById: TaskRepository.findById },
        )
      : clearOperation();
  });
  ipcMain.handle(
    'tasks:reorder',
    async (
      _,
      projectId: string,
      activeIds: string[],
      completedIds: string[],
    ) => {
      const tasks = await TaskRepository.reorder(
        projectId,
        activeIds,
        completedIds,
      );
      for (const task of tasks) {
        emitTaskUpsert(task);
      }
      return tasks;
    },
  );
  ipcMain.handle(
    'steps:addSessionAllowedTool',
    (_, payload: unknown) =>
      stepPermissionService.addSessionAllowedTool(
        validateStepPermissionParams(payload),
      ),
  );
  ipcMain.handle(
    'steps:removeSessionAllowedTool',
    (_, payload: unknown) =>
      stepPermissionService.removeSessionAllowedTool(
        validateRemoveStepPermissionParams(payload),
      ),
  );
  ipcMain.handle(
    'steps:allowForProject',
    (_, payload: unknown) =>
      stepPermissionService.allowForProject(
        validateStepPermissionParams(payload),
      ),
  );
  ipcMain.handle(
    'steps:allowForProjectWorktrees',
    (_, payload: unknown) =>
      stepPermissionService.allowForProjectWorktrees(
        validateStepPermissionParams(payload),
      ),
  );

  // Global permissions
  ipcMain.handle('globalPermissions:get', async () => {
    return readGlobalPermissions();
  });

  ipcMain.handle(
    'globalPermissions:set',
    async (_, permissions: PermissionScope) => {
      // Validate at the IPC boundary (TypeScript types are erased at runtime)
      validatePermissionScope(permissions);
      await writeGlobalPermissions(permissions);
    },
  );

  ipcMain.handle(
    'globalPermissions:addRule',
    async (
      _,
      toolName: string,
      input: Record<string, unknown>,
      action?: import('@shared/permission-types').PermissionAction,
    ) => {
      if (typeof toolName !== 'string' || !toolName.trim()) {
        throw new Error('Invalid toolName: must be a non-empty string');
      }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new Error('Invalid input: must be a plain object');
      }
      if (
        action !== undefined &&
        action !== 'allow' &&
        action !== 'ask' &&
        action !== 'deny'
      ) {
        throw new Error(
          'Invalid action: must be one of "allow", "ask", or "deny"',
        );
      }
      const added = await addGlobalPermission({ toolName, input, action });
      if (!added) {
        throw new Error(
          'Bare "bash" without a command pattern is not allowed globally',
        );
      }
      return readGlobalPermissions();
    },
  );

  ipcMain.handle(
    'globalPermissions:removeRule',
    async (_, tool: string, pattern?: string) => {
      if (typeof tool !== 'string' || !tool.trim()) {
        throw new Error('Invalid tool: must be a non-empty string');
      }
      if (pattern !== undefined && typeof pattern !== 'string') {
        throw new Error('Invalid pattern: must be a string if provided');
      }
      await removeGlobalPermission({ tool, pattern });
      return readGlobalPermissions();
    },
  );

  ipcMain.handle(
    'globalPermissions:editRule',
    async (
      _,
      tool: string,
      oldPattern: string | undefined,
      newPattern: string | undefined,
      action: import('@shared/permission-types').PermissionAction,
    ) => {
      if (typeof tool !== 'string' || !tool.trim()) {
        throw new Error('Invalid tool: must be a non-empty string');
      }
      if (action !== 'allow' && action !== 'ask' && action !== 'deny') {
        throw new Error(
          'Invalid action: must be one of "allow", "ask", or "deny"',
        );
      }
      await editGlobalPermission({ tool, oldPattern, newPattern, action });
      return readGlobalPermissions();
    },
  );

  // Project permissions
  ipcMain.handle('projectPermissions:get', async (_, projectPath: string) => {
    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      throw new Error('Invalid projectPath: must be a non-empty string');
    }
    return readProjectPermissions(projectPath);
  });

  ipcMain.handle(
    'projectPermissions:addRule',
    async (
      _,
      projectPath: string,
      toolName: string,
      input: Record<string, unknown>,
      action?: import('@shared/permission-types').PermissionAction,
    ) => {
      if (typeof projectPath !== 'string' || !projectPath.trim()) {
        throw new Error('Invalid projectPath: must be a non-empty string');
      }
      if (typeof toolName !== 'string' || !toolName.trim()) {
        throw new Error('Invalid toolName: must be a non-empty string');
      }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new Error('Invalid input: must be a plain object');
      }
      if (
        action !== undefined &&
        action !== 'allow' &&
        action !== 'ask' &&
        action !== 'deny'
      ) {
        throw new Error(
          'Invalid action: must be one of "allow", "ask", or "deny"',
        );
      }
      const added = await addProjectPermissionRule({
        projectPath,
        toolName,
        input,
        action,
      });
      if (!added) {
        throw new Error('Bare "bash" without a command pattern is not allowed');
      }
      return readProjectPermissions(projectPath);
    },
  );

  ipcMain.handle(
    'projectPermissions:removeRule',
    async (_, projectPath: string, tool: string, pattern?: string) => {
      if (typeof projectPath !== 'string' || !projectPath.trim()) {
        throw new Error('Invalid projectPath: must be a non-empty string');
      }
      if (typeof tool !== 'string' || !tool.trim()) {
        throw new Error('Invalid tool: must be a non-empty string');
      }
      if (pattern !== undefined && typeof pattern !== 'string') {
        throw new Error('Invalid pattern: must be a string if provided');
      }
      await removeProjectPermissionRule({ projectPath, tool, pattern });
      return readProjectPermissions(projectPath);
    },
  );

  ipcMain.handle(
    'projectPermissions:editRule',
    async (
      _,
      projectPath: string,
      tool: string,
      oldPattern: string | undefined,
      newPattern: string | undefined,
      action: import('@shared/permission-types').PermissionAction,
    ) => {
      if (typeof projectPath !== 'string' || !projectPath.trim()) {
        throw new Error('Invalid projectPath: must be a non-empty string');
      }
      if (typeof tool !== 'string' || !tool.trim()) {
        throw new Error('Invalid tool: must be a non-empty string');
      }
      if (action !== 'allow' && action !== 'ask' && action !== 'deny') {
        throw new Error(
          'Invalid action: must be one of "allow", "ask", or "deny"',
        );
      }
      await editProjectPermissionRule({
        projectPath,
        tool,
        oldPattern,
        newPattern,
        action,
      });
      return readProjectPermissions(projectPath);
    },
  );

  // Worktree config (file copy settings)
  ipcMain.handle('worktreeConfig:get', async (_, projectPath: string) => {
    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      throw new Error('Invalid projectPath: must be a non-empty string');
    }
    const settings = await readSettings(projectPath);
    return settings.worktree?.create?.copy ?? [];
  });

  ipcMain.handle(
    'worktreeConfig:setCopyEntries',
    async (
      _,
      projectPath: string,
      entries: import('@shared/permission-types').WorktreeFileCopyEntry[],
    ) => {
      if (typeof projectPath !== 'string' || !projectPath.trim()) {
        throw new Error('Invalid projectPath: must be a non-empty string');
      }
      if (!Array.isArray(entries)) {
        throw new Error('Invalid entries: must be an array');
      }
      const settings = await readSettings(projectPath);
      settings.worktree = {
        ...settings.worktree,
        create: {
          ...settings.worktree?.create,
          copy: entries.length > 0 ? entries : undefined,
        },
      };
      await writeSettings(projectPath, settings);
      return settings.worktree?.create?.copy ?? [];
    },
  );

  ipcMain.handle(
    'steps:allowGlobally',
    (_, payload: unknown) =>
      stepPermissionService.allowGlobally(
        validateStepPermissionParams(payload),
      ),
  );

  // Task worktree operations - resolve paths internally from taskId
  ipcMain.handle('tasks:worktree:getDiff', async (_, taskId: string) => {
    const task = await TaskRepository.findById(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    const project = task.worktreePath
      ? null
      : await ProjectRepository.findById(task.projectId);
    const diffRootPath = task.worktreePath ?? project?.path;
    if (!diffRootPath) {
      throw new Error(`Task ${taskId} does not have a diff root`);
    }

    const startCommitHash =
      task.startCommitHash ?? (await getCurrentCommitHash(diffRootPath));
    const diff = await getWorktreeDiff(
      diffRootPath,
      startCommitHash,
      task.worktreePath ? task.sourceBranch : null,
    );
    return ensureFeatureMapFileInDiff(task, diffRootPath, diff);
  });

  ipcMain.handle('tasks:worktree:getCommits', async (_, taskId: string) => {
    const task = await TaskRepository.findById(taskId);
    if (!task?.worktreePath || !task?.startCommitHash) {
      return [];
    }
    return getWorktreeCommits(task.worktreePath, task.startCommitHash);
  });

  ipcMain.handle('tasks:worktree:getLocalChanges', async (_, taskId: string) => {
    const task = await TaskRepository.findById(taskId);
    if (!task) throw new Error(`Task ${taskId} not found`);
    const project = task.worktreePath
      ? null
      : await ProjectRepository.findById(task.projectId);
    const rootPath = task.worktreePath ?? project?.path;
    if (!rootPath) throw new Error(`Task ${taskId} does not have a diff root`);
    return getWorktreeLocalChanges(rootPath);
  });

  ipcMain.handle(
    'tasks:worktree:getLocalFileContent',
    async (
      _,
      taskId: string,
      filePath: string,
      status: 'added' | 'modified' | 'deleted',
      scope: 'staged' | 'unstaged',
      originalPath?: string,
    ) => {
      const task = await TaskRepository.findById(taskId);
      if (!task) throw new Error(`Task ${taskId} not found`);
      const project = task.worktreePath
        ? null
        : await ProjectRepository.findById(task.projectId);
      const rootPath = task.worktreePath ?? project?.path;
      if (!rootPath) throw new Error(`Task ${taskId} does not have a diff root`);
      return getWorktreeLocalFileContent(
        rootPath,
        filePath,
        status,
        scope,
        originalPath,
      );
    },
  );

  ipcMain.handle(
    'tasks:worktree:getCommitDiff',
    async (_, taskId: string, commitHash: string) => {
      const task = await TaskRepository.findById(taskId);
      if (!task?.worktreePath) {
        return [];
      }
      return getWorktreeCommitDiff(task.worktreePath, commitHash);
    },
  );

  ipcMain.handle(
    'tasks:worktree:getCommitFileContent',
    async (
      _,
      taskId: string,
      commitHash: string,
      filePath: string,
      status: 'added' | 'modified' | 'deleted',
    ) => {
      const task = await TaskRepository.findById(taskId);
      if (!task?.worktreePath) {
        throw new Error(`Task ${taskId} does not have a worktree`);
      }
      return getWorktreeCommitFileContent(
        task.worktreePath,
        commitHash,
        filePath,
        status,
      );
    },
  );

  ipcMain.handle(
    'tasks:worktree:getFileContent',
    async (
      _,
      taskId: string,
      filePath: string,
      status: 'added' | 'modified' | 'deleted',
      originalPath?: string,
    ) => {
      const task = await TaskRepository.findById(taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }

      const project = task.worktreePath
        ? null
        : await ProjectRepository.findById(task.projectId);
      const diffRootPath = task.worktreePath ?? project?.path;
      if (!diffRootPath) {
        throw new Error(`Task ${taskId} does not have a diff root`);
      }

      const startCommitHash =
        task.startCommitHash ?? (await getCurrentCommitHash(diffRootPath));
      return getWorktreeFileContent(
        diffRootPath,
        startCommitHash,
        filePath,
        status,
        task.worktreePath ? task.sourceBranch : null,
        originalPath,
      );
    },
  );

  ipcMain.handle('tasks:worktree:getStatus', async (_, taskId: string) => {
    const task = await TaskRepository.findById(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    const project = task.worktreePath
      ? null
      : await ProjectRepository.findById(task.projectId);
    const gitRootPath = task.worktreePath ?? project?.path;
    if (!gitRootPath) {
      throw new Error(`Task ${taskId} does not have a git root`);
    }
    return getWorktreeStatus(gitRootPath);
  });

  ipcMain.handle(
    'tasks:worktree:commit',
    async (
      _,
      taskId: string,
      params: { message?: string; stageAll: boolean },
    ) => {
      const task = await TaskRepository.findById(taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }

      const project = await ProjectRepository.findById(task.projectId);
      if (!project) {
        throw new Error(`Project ${task.projectId} not found`);
      }

      const gitRootPath = task.worktreePath ?? project.path;
      const currentBranch = await getCurrentBranch(gitRootPath);
      if (
        project.protectedBranches?.some(
          (branch) => branch.toLowerCase() === currentBranch.toLowerCase(),
        )
      ) {
        throw new Error(
          `Branch "${currentBranch}" is protected. Direct commits are not allowed.`,
        );
      }

      let { message } = params;

      // Auto-generate commit message if not provided
      if (!message) {
        const generated = await generateCommitMessageForTask(
          task,
          project,
          params.stageAll,
        );
        if (!generated) {
          throw new Error(
            'Failed to generate commit message. Please commit manually.',
          );
        }
        message = generated;
      }

      return commitWorktreeChanges({
        worktreePath: gitRootPath,
        projectPath: project.path,
        message,
        stageAll: params.stageAll,
        noVerify: project.commitWithNoVerify,
      });
    },
  );

  ipcMain.handle(
    'tasks:worktree:generateCommitMessage',
    async (_, taskId: string, params: { stageAll: boolean }) => {
      const task = await TaskRepository.findById(taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      const project = await ProjectRepository.findById(task.projectId);
      if (!project) {
        throw new Error(`Project ${task.projectId} not found`);
      }
      return generateCommitMessageForTask(task, project, params.stageAll);
    },
  );

  ipcMain.handle(
    'tasks:worktree:checkMergeConflicts',
    async (_, taskId: string, params: { targetBranch: string }) => {
      const task = await TaskRepository.findById(taskId);
      if (!task?.worktreePath) {
        throw new Error(`Task ${taskId} does not have a worktree`);
      }
      const project = await ProjectRepository.findById(task.projectId);
      if (!project) {
        throw new Error(`Project ${task.projectId} not found`);
      }
      // Block conflict checks against protected branches
      if (
        project.protectedBranches?.some(
          (b) => b.toLowerCase() === params.targetBranch.toLowerCase(),
        )
      ) {
        return {
          hasConflicts: false,
          error: `Branch "${params.targetBranch}" is protected. Direct merges into this branch are not allowed.`,
        };
      }

      return checkMergeConflicts({
        worktreePath: task.worktreePath,
        projectPath: project.path,
        targetBranch: params.targetBranch,
      });
    },
  );

  ipcMain.handle(
    'tasks:worktree:merge',
    async (
      _,
      taskId: string,
      params: {
        targetBranch: string;
        squash?: boolean;
        commitMessage?: string;
        commitAllUnstaged?: boolean;
      },
    ) => {
      const initialTask = await TaskRepository.findById(taskId);
      if (!initialTask?.worktreePath) {
        throw new Error(`Task ${taskId} does not have a worktree`);
      }

      return runTaskDestructiveWithPrReviewLifecycle(
        initialTask,
        async (task) => {
          if (!task.worktreePath) {
            throw new Error(`Task ${taskId} does not have a worktree`);
          }

          const project = await ProjectRepository.findById(task.projectId);
          if (!project) {
            throw new Error(`Project ${task.projectId} not found`);
          }

          // Block merges into protected branches (case-insensitive for macOS HFS+)
          if (
            project.protectedBranches?.some(
              (b) => b.toLowerCase() === params.targetBranch.toLowerCase(),
            )
          ) {
            return {
              success: false,
              error: `Branch "${params.targetBranch}" is protected. Direct merges into this branch are not allowed.`,
            };
          }

          // Auto-generate commit message if squash merge with no user-provided message
          let commitMessage = params.commitMessage;
          if (params.squash && !commitMessage?.trim()) {
            commitMessage = await generateMergeMessageForTask(
              task,
              project,
              params.targetBranch,
            );
          }

          await ensureTaskCommandsStopped(taskId, (id) =>
            runCommandService.stopCommandsForTask(id),
          );

          if (params.commitAllUnstaged) {
            const status = await getWorktreeStatus(task.worktreePath);
            if (status.hasUnstagedChanges) {
              await commitWorktreeChanges({
                worktreePath: task.worktreePath,
                projectPath: project.path,
                message: 'chore: commit unstaged changes before merge',
                stageAll: true,
                noVerify: project.commitWithNoVerify,
              });
            }
          }

          const result = await mergeWorktree({
            worktreePath: task.worktreePath,
            projectPath: project.path,
            targetBranch: params.targetBranch,
            squash: params.squash,
            commitMessage,
            noVerify: project.commitWithNoVerify,
          });

          // On successful merge, clear worktree fields and mark the task as
          // completed atomically. Doing this here (rather than from the
          // renderer) avoids a race where toggleUserCompleted sees stale
          // worktree fields, detects the directory as missing, and
          // incorrectly prompts the user for orphan cleanup.
          if (result.success) {
            await closeEditorWindowsForTaskWorktree(task);
            await updateTaskAndEmit(taskId, {
              worktreePath: null,
              branchName: null,
              startCommitHash: null,
              sourceBranch: null,
            });
            const updatedTask = await TaskRepository.toggleUserCompleted(taskId);
            emitTaskUpsert(updatedTask);
            if (task.parentTaskId) {
              await updateTaskAndEmit(task.parentTaskId, {
                updatedAt: new Date().toISOString(),
              });
            }
          }

          return result;
        },
        { findTaskById: TaskRepository.findById },
      );
    },
  );

  ipcMain.handle('tasks:worktree:getBranches', async (_, taskId: string) => {
    const task = await TaskRepository.findById(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    const project = await ProjectRepository.findById(task.projectId);
    if (!project) {
      throw new Error(`Project ${task.projectId} not found`);
    }
    return getProjectBranches(project.path);
  });

  // Steps
  ipcMain.handle('steps:findByTaskId', (_, taskId: string) =>
    StepService.findByTaskId(taskId),
  );
  ipcMain.handle('steps:findById', (_, stepId: string) =>
    StepService.findById(stepId),
  );
  ipcMain.handle(
    'steps:create',
    async (
      event,
      data: NewTaskStep & {
        start?: boolean;
        agentMemoryCapture?: AgentMemoryPromptCapture & {
          contextStepId?: string | null;
        };
      },
    ) => {
      const { start, agentMemoryCapture, ...stepData } = data;
      const task = await ensureGenericStepCanBeCreated(stepData);
      const stepPromptOccurredAt = new Date().toISOString();

      // If auto-start is requested but step has dependencies, defer the start
      const hasDeps = (stepData.dependsOn?.length ?? 0) > 0;
      if (start && hasDeps) {
        stepData.autoStart = true;
      }

      let step = await StepService.create(stepData);
      captureCreatedStepPromptBoundary({
        task,
        stepId: step.id,
        capture: agentMemoryCapture,
        submittedPrompt: stepData.promptTemplate,
        createdAt: stepPromptOccurredAt,
      });
      void workActivityService.recordTaskPrompt({
        stepId: step.id,
        prompt: buildTaskCreationActivityText({
          prompt: stepData.promptTemplate,
          images: stepData.images,
        }),
        occurredAt: stepPromptOccurredAt,
      });

      const shouldStartNow = start && (!hasDeps || step.status === 'ready');
      if (shouldStartNow) {
        // Return the step as running immediately so renderer caches do not keep
        // a stale "ready" state while the async start pipeline boots.
        step = await StepService.update(step.id, { status: 'running' });
        dbg.ipc('Auto-starting step %s (task %s)', step.id, step.taskId);
        const window = BrowserWindow.fromWebContents(event.sender);
        if (window) {
          agentService.setMainWindow(window);
        }
        if (step.images?.length) {
          agentService.setPendingImages(step.taskId, step.images);
        }
        startAgentForStep(step.id).catch((err) => {
          dbg.ipc('Error auto-starting step %s: %O', step.id, err);
          StepService.errorStep(step.id).catch((stepErr) => {
            dbg.ipc(
              'Error marking failed auto-start step %s: %O',
              step.id,
              stepErr,
            );
          });
        });
      }

      return step;
    },
  );
  ipcMain.handle(
    'steps:createPrReviewChatStep',
    async (
      event,
      params: Parameters<typeof createPrReviewChatStep>[0],
    ) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      if (window) {
        agentService.setMainWindow(window);
      }

      return createPrReviewChatStep(params, {
        findTaskById: TaskRepository.findById,
        findProjectById: ProjectRepository.findById,
        getPullRequest,
        resolvePrReviewModel: ({ projectId }) =>
          getModelProfileService().resolveForRole({
            role: 'pr-review',
            projectId,
          }),
        createStep: StepService.create,
        startAgent: startAgentForStep,
        onStartError: (step, error) => {
          dbg.ipc('Error starting PR review chat step %s: %O', step.id, error);
          StepService.errorStep(step.id).catch((stepErr) => {
            dbg.ipc(
              'Error marking failed PR review chat step %s: %O',
              step.id,
              stepErr,
            );
          });
        },
      });
    },
  );
  ipcMain.handle(
    'steps:continuePrReviewChatStep',
    async (
      event,
      params: Parameters<typeof continuePrReviewChatStep>[0],
    ) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      if (window) {
        agentService.setMainWindow(window);
      }

      return continuePrReviewChatStep(params, {
        findStepById: TaskStepRepository.findById,
        findTaskById: TaskRepository.findById,
        markStepRunning: async (stepId) => {
          const step = await StepService.update(stepId, { status: 'running' });
          await StepService.syncTaskStatus(step.taskId);
          return step;
        },
        continueAgent: async (stepId, prompt) => {
          void workActivityService.recordTaskPrompt({
            stepId,
            prompt,
            occurredAt: new Date().toISOString(),
          });
          await sendMessageForStep(stepId, textPrompt(prompt));
        },
        onContinueError: (step, error) => {
          dbg.ipc('Error continuing PR review chat step %s: %O', step.id, error);
          StepService.errorStep(step.id).catch((stepErr) => {
            dbg.ipc(
              'Error marking failed PR review chat step %s: %O',
              step.id,
              stepErr,
            );
          });
        },
      });
    },
  );
  ipcMain.handle('steps:update', async (_, stepId: string, data: UpdateTaskStep) => {
    await ensureGenericStepCanBeUpdated(stepId, data);
    return StepService.update(stepId, data);
  });

  ipcMain.handle('steps:archive', async (_, stepId: string) => {
    const step = await StepService.findById(stepId);
    if (!step) throw new Error(`Step not found: ${stepId}`);
    validateRendererStepArchive(step);
    return StepService.archive(stepId, {
      beforePersist:
        step.status === 'running'
          ? () => agentService.stop(stepId)
          : async () => {},
    });
  });

  ipcMain.handle('steps:resolvePrompt', (_, stepId: string) =>
    StepService.resolveAndValidate(stepId),
  );

  // Providers
  ipcMain.handle('providers:findAll', () => ProviderRepository.findAll());
  ipcMain.handle('providers:findById', (_, id: string) =>
    ProviderRepository.findById(id),
  );
  ipcMain.handle('providers:findByTokenId', (_, tokenId: string) =>
    ProviderRepository.findByTokenId(tokenId),
  );
  ipcMain.handle('providers:create', (_, data: NewProvider) =>
    ProviderRepository.create(data),
  );
  ipcMain.handle('providers:update', (_, id: string, data: UpdateProvider) =>
    ProviderRepository.update(id, data),
  );
  ipcMain.handle('providers:delete', (_, id: string) =>
    ProviderRepository.delete(id),
  );

  // Provider details (fetches projects/repos for a provider)
  ipcMain.handle('providers:getDetails', (_, providerId: string) =>
    getProviderDetails(providerId),
  );

  // Tokens
  ipcMain.handle('tokens:findAll', () => TokenRepository.findAll());
  ipcMain.handle('tokens:findById', (_, id: string) =>
    TokenRepository.findById(id),
  );
  ipcMain.handle('tokens:findByProviderType', (_, providerType: string) =>
    TokenRepository.findByProviderType(providerType),
  );
  ipcMain.handle('tokens:create', (_, data: NewToken) =>
    TokenRepository.create(data),
  );
  ipcMain.handle('tokens:update', (_, id: string, data: UpdateToken) =>
    TokenRepository.update(id, data),
  );
  ipcMain.handle('tokens:delete', (_, id: string) =>
    TokenRepository.delete(id),
  );

  // Azure DevOps
  ipcMain.handle('azureDevOps:getOrganizations', (_, tokenId: string) =>
    getOrganizationsByTokenId(tokenId),
  );
  ipcMain.handle('azureDevOps:validateToken', (_, token: string) =>
    validateTokenAndGetOrganizations(token),
  );
  ipcMain.handle('azureDevOps:getTokenExpiration', (_, tokenId: string) =>
    getTokenExpiration(tokenId),
  );
  ipcMain.handle('azureDevOps:getCurrentUser', (_, providerId: string) =>
    getCurrentUser(providerId),
  );
  ipcMain.handle(
    'azureDevOps:queryWorkItems',
    (
      _,
      params: {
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
        extraFieldRefNames?: string[];
      },
    ) => queryWorkItems(params),
  );

  ipcMain.handle(
    'azureDevOps:getWorkItemTypeFields',
    async (
      _event,
      params: { providerId: string; azureProjectId: string },
    ) => {
      const { getWorkItemTypeFields } =
        await import('../services/azure-devops-service');
      return getWorkItemTypeFields(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:queryWorkItemOwners',
    (
      _,
      params: {
        providerId: string;
        projectName: string;
      },
    ) => queryWorkItemOwners(params),
  );

  ipcMain.handle(
    'azureDevOps:getWorkItemById',
    async (
      _event,
      params: {
        providerId: string;
        workItemId: number;
        extraFieldRefNames?: string[];
      },
    ) => {
      const { getWorkItemById } =
        await import('../services/azure-devops-service');
      return getWorkItemById(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:getWorkItemsByIds',
    async (
      _event,
      params: {
        providerId: string;
        projectName: string;
        workItemIds: number[];
        extraFieldRefNames?: string[];
      },
    ) => {
      const { getWorkItemsByIds } =
        await import('../services/azure-devops-service');
      return getWorkItemsByIds(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestStatuses',
    async (
      _event,
      params: {
        providerId: string;
        linkedPrs: Array<{ prId: number; projectId: string; repoId: string }>;
      },
    ) => {
      const { getPullRequestStatuses } =
        await import('../services/azure-devops-service');
      const statuses = await getPullRequestStatuses(params);
      return Array.from(statuses.entries()).map(([key, status]) => ({
        key,
        ...status,
      }));
    },
  );

  ipcMain.handle(
    'azureDevOps:updateWorkItemState',
    async (
      _event,
      params: { providerId: string; workItemId: number; state: string },
    ) => {
      const { updateWorkItemState } =
        await import('../services/azure-devops-service');
      return updateWorkItemState(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:getWorkItemStates',
    async (
      _event,
      params: { providerId: string; projectName: string; workItemType: string },
    ) => {
      const { getWorkItemStates } =
        await import('../services/azure-devops-service');
      return getWorkItemStates(params);
    },
  );
  ipcMain.handle(
    'azureDevOps:updateWorkItemField',
    async (
      _event,
      params: {
        providerId: string;
        workItemId: number;
        field: string;
        value: string | number | null;
      },
    ) => {
      const { updateWorkItemField } =
        await import('../services/azure-devops-service');
      return updateWorkItemField(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:getBoardColumns',
    (
      _,
      params: { providerId: string; projectId: string; projectName: string },
    ) => getBoardColumns(params),
  );

  ipcMain.handle(
    'azureDevOps:updateWorkItemBoardColumn',
    async (
      _event,
      params: {
        providerId: string;
        projectId: string;
        projectName: string;
        workItemId: number;
        column: string;
        teamId: string;
        boardId: string;
      },
    ) => {
      const { updateWorkItemBoardColumn } =
        await import('../services/azure-devops-service');
      return updateWorkItemBoardColumn(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:getRelatedTestCases',
    async (
      _event,
      params: { providerId: string; projectName: string; workItemId: number },
    ) => {
      const { getRelatedTestCases } =
        await import('../services/azure-devops-service');
      return getRelatedTestCases(params);
    },
  );

  console.log('[IPC] Registering azureDevOps:getWorkItemComments handler');
  ipcMain.handle(
    'azureDevOps:getWorkItemComments',
    async (
      _event,
      params: { providerId: string; projectName: string; workItemId: number },
    ) => {
      console.log('[IPC] getWorkItemComments called', params);
      const { getWorkItemComments } =
        await import('../services/azure-devops-service');
      return getWorkItemComments(params);
    },
  );

  ipcMain.handle('azureDevOps:getWorkItemSummary', async (_event, params) => {
    const request = validateWorkItemSummaryRequest(params);
    const { getWorkItemSummary } =
      await import('../services/work-item-summary-generation-service');
    return getWorkItemSummary(request);
  });

  ipcMain.handle(
    'azureDevOps:generateWorkItemSummary',
    async (_event, params) => {
      const request = validateWorkItemSummaryRequest(params);
      const { generateWorkItemSummary } =
        await import('../services/work-item-summary-generation-service');
      return generateWorkItemSummary(request);
    },
  );

  ipcMain.handle(
    'azureDevOps:getCachedWorkItemSummaries',
    async (_event, params: unknown) => {
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        throw new Error('Invalid cached work item summaries request');
      }
      const input = params as Record<string, unknown>;
      if (typeof input.providerId !== 'string' || !input.providerId.trim()) {
        throw new Error('providerId must be a non-empty string');
      }
      if (!Array.isArray(input.workItemIds)) {
        throw new Error('workItemIds must be an array');
      }
      const workItemIds = [...new Set(input.workItemIds)];
      if (
        workItemIds.some(
          (id) => typeof id !== 'number' || !Number.isInteger(id) || id <= 0,
        )
      ) {
        throw new Error('workItemIds must contain positive integers');
      }
      const { getCachedWorkItemSummaries } =
        await import('../services/work-item-summary-generation-service');
      return getCachedWorkItemSummaries({
        providerId: input.providerId,
        workItemIds: workItemIds as number[],
      });
    },
  );

  ipcMain.handle(
    'azureDevOps:getWorkItemHistory',
    async (
      _event,
      params: { providerId: string; projectName: string; workItemId: number },
    ) => {
      const { getWorkItemHistory } =
        await import('../services/azure-devops-service');
      return getWorkItemHistory(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:addWorkItemComment',
    async (
      _event,
      params: {
        providerId: string;
        projectName: string;
        workItemId: number;
        text: string;
      },
    ) => {
      const { addWorkItemComment } =
        await import('../services/azure-devops-service');
      return addWorkItemComment(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:updateWorkItemComment',
    async (_event, params: { providerId: string; projectName: string; workItemId: number; commentId: number; text: string }) => {
      const { updateWorkItemComment } = await import('../services/azure-devops-service');
      return updateWorkItemComment(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:setWorkItemCommentReaction',
    async (_event, params) => {
      const { setWorkItemCommentReaction } = await import('../services/azure-devops-service');
      return setWorkItemCommentReaction(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:uploadWorkItemAttachment',
    async (_event, params: { providerId: string; projectName: string; filename: string; mimeType: string; base64: string }) => {
      const { uploadWorkItemAttachment } = await import('../services/azure-devops-service');
      return uploadWorkItemAttachment(params);
    },
  );

  ipcMain.handle(
    'azureDevOps:getIterations',
    (
      _,
      params: {
        providerId: string;
        projectName: string;
      },
    ) => getIterations(params),
  );

  ipcMain.handle(
    'azureDevOps:createPullRequest',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        sourceBranch: string;
        targetBranch: string;
        title: string;
        description: string;
        isDraft: boolean;
      },
    ) => createPullRequest(params),
  );

  ipcMain.handle(
    'azureDevOps:cloneRepository',
    (_, params: CloneRepositoryParams) => cloneRepository(params),
  );

  // Azure DevOps Pull Requests
  ipcMain.handle(
    'azureDevOps:listPullRequests',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        status?: 'active' | 'completed' | 'abandoned' | 'all';
      },
    ) => listPullRequests(params),
  );

  ipcMain.handle(
    'azureDevOps:updatePullRequestTitle',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        title: string;
      },
    ) => updatePullRequestTitle(params),
  );

  ipcMain.handle(
    'azureDevOps:updatePullRequestDescription',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        description: string;
      },
    ) => updatePullRequestDescription(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestTags',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => getPullRequestTags(params),
  );

  ipcMain.handle(
    'azureDevOps:addPullRequestTag',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        name: string;
      },
    ) => addPullRequestTag(params),
  );

  ipcMain.handle(
    'azureDevOps:removePullRequestTag',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        name: string;
      },
    ) => removePullRequestTag(params),
  );

  ipcMain.handle(
    'azureDevOps:uploadPullRequestAttachment',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        fileName: string;
        mimeType: string;
        dataBase64: string;
      },
    ) => uploadPullRequestAttachment(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestCommits',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => getPullRequestCommits(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestDivergence',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        sourceRefName?: string;
        targetRefName?: string;
      },
    ) => getPullRequestDivergence(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestChanges',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => getPullRequestChanges(params),
  );

  ipcMain.handle(
    'azureDevOps:getCommitChanges',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        commitId: string;
      },
    ) => getCommitChanges(params),
  );

  ipcMain.handle(
    'azureDevOps:getFileContentAtCommit',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        commitId: string;
        filePath: string;
        version: 'current' | 'parent';
      },
    ) => getFileContentAtCommit(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestFileContent',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        filePath: string;
        version: 'base' | 'head';
      },
    ) => getPullRequestFileContent(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestThreads',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => getPullRequestThreads(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestWorkItems',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => getPullRequestWorkItems(params),
  );

  ipcMain.handle(
    'azureDevOps:linkWorkItemToPr',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        workItemId: number;
      },
    ) => linkWorkItemToPr(params),
  );

  ipcMain.handle(
    'azureDevOps:unlinkWorkItemFromPr',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        workItemId: number;
      },
    ) => unlinkWorkItemFromPr(params),
  );

  ipcMain.handle(
    'azureDevOps:addPullRequestComment',
    async (
      _,
      params: {
        localProjectId?: string;
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        content: string;
      },
    ) => {
      const result = await addPullRequestCommentWithAgentMemory(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:addPullRequestFileComment',
    async (
      _,
      params: {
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
      },
    ) => {
      const result = await addPullRequestFileCommentWithAgentMemory(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:addThreadReply',
    async (
      _,
      params: {
        localProjectId?: string;
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        threadId: number;
        content: string;
      },
    ) => {
      const result = await addThreadReplyWithAgentMemory(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:updateThreadComment',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        threadId: number;
        commentId: number;
        content: string;
      },
    ) => {
      const result = await updateThreadComment(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:deleteThreadComment',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        threadId: number;
        commentId: number;
      },
    ) => {
      const result = await deleteThreadComment(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:setThreadCommentLike',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        threadId: number;
        commentId: number;
        liked: boolean;
      },
    ) => {
      const result = await setThreadCommentLike(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:updateThreadStatus',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        threadId: number;
        status: string;
      },
    ) => {
      const result = await updateThreadStatus(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:searchIdentities',
    (_, params: { providerId: string; query: string }) =>
      searchIdentities(params),
  );

  ipcMain.handle(
    'azureDevOps:getPullRequestPolicyEvaluations',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        pullRequestId: number;
      },
    ) => getPullRequestPolicyEvaluations(params),
  );

  ipcMain.handle(
    'azureDevOps:requeuePolicyEvaluation',
    (
      _,
      params: {
        providerId: string;
        projectId: string;
        evaluationId: string;
      },
    ) => requeuePolicyEvaluation(params),
  );

  ipcMain.handle(
    'azureDevOps:votePullRequest',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
        reviewerId: string;
        vote: number;
      },
    ) => {
      const result = await votePullRequest(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:setPullRequestAutoComplete',
    async (
      _,
      params: {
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
      },
    ) => {
      const result = await setPullRequestAutoComplete(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:publishPullRequest',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => {
      const result = await publishPullRequest(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:markPullRequestDraft',
    async (
      _,
      params: {
        providerId: string;
        projectId: string;
        repoId: string;
        pullRequestId: number;
      },
    ) => {
      const result = await markPullRequestDraft(params);
      invalidatePrCache();
      return result;
    },
  );

  ipcMain.handle(
    'azureDevOps:fetchImageAsBase64',
    (
      _,
      params: {
        providerId: string;
        imageUrl: string;
      },
    ) => fetchImageAsBase64(params),
  );

  ipcMain.handle(
    'azureDevOps:downloadWorkItemAttachment',
    (_, params: Parameters<typeof downloadWorkItemAttachment>[0]) =>
      downloadWorkItemAttachment(params),
  );

  ipcMain.handle(
    'tasks:worktree:pushBranch',
    async (_, taskId: string, params?: { commitUnstaged?: boolean }) => {
      const task = await TaskRepository.findById(taskId);
      if (!task?.worktreePath || !task?.branchName) {
        throw new Error(
          `Task ${taskId} does not have a worktree with a branch`,
        );
      }

      const project = await ProjectRepository.findById(task.projectId);
      if (!project) {
        throw new Error(`Project ${task.projectId} not found`);
      }

      let committedBeforePush = false;

      if (params?.commitUnstaged) {
        const status = await getWorktreeStatus(task.worktreePath);
        if (status.hasUncommittedChanges) {
          await commitWorktreeChanges({
            worktreePath: task.worktreePath,
            projectPath: project.path,
            message: 'chore: commit unstaged changes before push',
            stageAll: true,
            noVerify: project.commitWithNoVerify,
          });
          committedBeforePush = true;
        }
      }

      try {
        return await pushBranch({
          worktreePath: task.worktreePath,
          branchName: task.branchName,
        });
      } catch (error) {
        if (committedBeforePush) {
          const message =
            error instanceof Error ? error.message : 'Push failed';
          throw new Error(
            `Changes were committed locally, but push failed: ${message}`,
          );
        }

        throw error;
      }
    },
  );

  ipcMain.handle('tasks:worktree:pullBranch', async (_, taskId: string) => {
    const task = await TaskRepository.findById(taskId);
    if (!task?.worktreePath || !task?.branchName) {
      throw new Error(`Task ${taskId} does not have a worktree with a branch`);
    }

    return await pullBranch({
      worktreePath: task.worktreePath,
      branchName: task.branchName,
    });
  });

  ipcMain.handle(
    'tasks:worktree:delete',
    async (_, taskId: string, options?: { keepBranch?: boolean }) => {
      const task = await TaskRepository.findById(taskId);
      if (task && shouldUsePrReviewWorkspaceCleanup(task)) {
        return cleanPrReviewWorkspace({
          projectId: task.projectId,
          pullRequestId: task.pullRequestId,
          taskId,
        });
      }
      const worktreePath = task?.worktreePath;
      if (!task || !worktreePath) return {};

      const project = await ProjectRepository.findById(task.projectId);
      if (!project) return {};

      const shouldKeepBranch = options?.keepBranch ?? false;
      return cleanupTaskWorktree(
        {
          task: { ...task, worktreePath },
          projectPath: project.path,
          keepBranch: shouldKeepBranch,
        },
        {
          stopCommandsForTask: (id) =>
            runCommandService.stopCommandsForTask(id),
          pathExists,
          closeEditorWindowsForTaskWorktree,
          cleanupWorktree,
          cleanupMissingWorktree,
          getVerifiedCleanupIdentity:
            TaskRepository.getVerifiedCleanupIdentity,
          markCleanupIdentityVerified:
            TaskRepository.markCleanupIdentityVerified,
          clearCleanupIdentity: TaskRepository.clearCleanupIdentity,
          clearWorktreeMetadata: (id) =>
            updateTaskAndEmit(id, {
              worktreePath: null,
              branchName: null,
              startCommitHash: null,
              sourceBranch: null,
            }),
        },
      );
    },
  );

  // Standalone PR description generation, so a draft can be previewed and
  // edited long before the PR exists. `tasks:createPullRequest` runs the same
  // generator, but only when the submitted title/description are blank.
  ipcMain.handle(
    'tasks:generatePrDescription',
    async (_, params: { taskId: string }) => {
      const task = await TaskRepository.findById(params.taskId);
      if (!task?.worktreePath || !task?.startCommitHash) {
        throw new Error(
          'This task has no worktree diff to generate a description from.',
        );
      }

      const project = await ProjectRepository.findById(task.projectId);
      if (!project) throw new Error(`Project ${task.projectId} not found`);

      const generated = await generatePrDescriptionForTask(task, project);
      if (!generated) {
        throw new Error(
          'No AI skill is configured for PR descriptions. Set one in Settings > AI skill slots.',
        );
      }
      return generated;
    },
  );

  ipcMain.handle(
    'tasks:createPullRequest',
    async (
      _,
      params: {
        taskId: string;
        title: string;
        description: string;
        isDraft: boolean;
        deleteWorktree?: boolean;
        commitUnstaged?: boolean;
      },
    ) => {
      const task = await TaskRepository.findById(params.taskId);
      if (!task?.worktreePath || !task?.branchName) {
        throw new Error(
          `Task ${params.taskId} does not have a worktree with a branch`,
        );
      }

      const project = await ProjectRepository.findById(task.projectId);
      if (
        !project?.repoProviderId ||
        !project?.repoProjectId ||
        !project?.repoId
      ) {
        throw new Error(
          `Project ${task.projectId} is not linked to a repository`,
        );
      }

      // Step 1: Check for uncommitted changes. Commit them after any AI
      // generation so AI failures abort without creating local commits.
      const status = await getWorktreeStatus(task.worktreePath);
      if (status.hasUncommittedChanges && !params.commitUnstaged) {
        throw new Error(
          'You have uncommitted changes. Please commit your changes before creating a pull request.',
        );
      }

      // Step 2: Generate title/description with AI if not provided. Do this
      // before pushing so AI failures abort PR creation without side effects.
      let { title, description } = params;
      if (!title.trim() || !description.trim()) {
        const generated = await generatePrDescriptionForTask(task, project);
        if (generated) {
          if (!title.trim()) title = generated.title;
          if (!description.trim()) description = generated.description;
        }
        // If still empty after generation attempt, use a fallback title
        if (!title.trim()) {
          title = task.name ?? task.branchName ?? 'Pull Request';
        }
      }

      if (status.hasUncommittedChanges) {
        await commitWorktreeChanges({
          worktreePath: task.worktreePath,
          projectPath: project.path,
          message: 'chore: commit unstaged changes before PR creation',
          stageAll: true,
          noVerify: project.commitWithNoVerify,
        });
      }

      // Step 3: Push branch to remote
      await pushBranch({
        worktreePath: task.worktreePath,
        branchName: task.branchName,
        // Steps 4-6 follow immediately; a "remember this key?" dialog would
        // surface after the UI has already navigated to the new PR.
        offerKeyUnlock: false,
      });

      // Step 4: Create PR via Azure DevOps
      const targetBranch = task.sourceBranch ?? project.defaultBranch ?? 'main';

      // Only associate work items if they belong to the same project as the repo.
      // Work items from a different project/org cannot be linked to PRs.
      const canAssociateWorkItems =
        project.workItemProviderId === project.repoProviderId &&
        project.workItemProjectId === project.repoProjectId;

      const pr = await createPullRequest({
        providerId: project.repoProviderId,
        projectId: project.repoProjectId,
        repoId: project.repoId,
        sourceBranch: task.branchName,
        targetBranch,
        title,
        description,
        isDraft: params.isDraft,
        workItemIds: canAssociateWorkItems
          ? (task.workItemIds ?? undefined)
          : undefined,
      });

      // Step 5: Save PR info to task
      await updateTaskAndEmit(params.taskId, {
        pullRequestId: String(pr.id),
        pullRequestUrl: pr.url,
      });

      // Step 6: Optionally delete worktree (keep branch)
      let editorCloseWarning: string | undefined;
      if (params.deleteWorktree) {
        editorCloseWarning = await closeEditorWindowsForTaskWorktree(task);
        await cleanupWorktree({
          worktreePath: task.worktreePath,
          projectPath: project.path,
          branchCleanup: 'keep',
          force: true,
        });
        await updateTaskAndEmit(params.taskId, { worktreePath: null });
      }

      return { id: pr.id, url: pr.url, editorCloseWarning };
    },
  );

  // Git clone from an arbitrary URL
  ipcMain.handle(
    'git:cloneFromUrl',
    async (
      _,
      params: { url: string; protocol: GitCloneProtocol; targetPath: string },
    ): Promise<{ success: boolean; error?: string; path?: string }> => {
      const { url, protocol, targetPath } = params;

      const parsed = parseGitUrl(url);
      if (!parsed) {
        return { success: false, error: 'Could not parse that git URL.' };
      }

      // Logged from the parsed parts, never the raw input: a pasted
      // `https://x-access-token:<token>@host/...` would otherwise put the
      // credential into the debug stream that is broadcast to the renderer.
      dbg.ipc(
        'git:cloneFromUrl %s/%s (%s) -> %s',
        parsed.host,
        parsed.repoPath,
        protocol,
        targetPath,
      );

      const result = await cloneFromUrl({
        cloneUrl: toCloneUrl(parsed, protocol),
        targetPath,
        protocol,
      });

      return result.success
        ? { success: true, path: targetPath }
        : { success: false, error: result.error };
    },
  );

  // Dialog
  ipcMain.handle('dialog:openDirectory', async (event) => {
    dbg.ipc('dialog:openDirectory called');
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openDirectory'],
    });
    dbg.ipc('dialog:openDirectory result: %o', result);
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('dialog:saveFile', async (event, params: {
    defaultPath?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
    content?: Uint8Array;
  }) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showSaveDialog(window!, params ?? {});
    if (result.canceled || !result.filePath) return null;
    if (params?.content) {
      await fs.writeFile(result.filePath, Buffer.from(params.content));
    }
    return result.filePath;
  });

  ipcMain.handle('dialog:openImageFile', async (event) => {
    dbg.ipc('dialog:openImageFile called');
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile'],
      filters: [
        {
          name: 'Images',
          extensions: [
            'png',
            'jpg',
            'jpeg',
            'gif',
            'webp',
            'avif',
            'svg',
            'ico',
            'bmp',
          ],
        },
      ],
    });
    dbg.ipc('dialog:openImageFile result: %o', result);
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('dialog:openFiles', async (event) => {
    dbg.ipc('dialog:openFiles called');
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile', 'multiSelections'],
    });
    dbg.ipc('dialog:openFiles result: %o', result);
    return result.canceled ? null : result.filePaths;
  });

  // Projects: get detected projects from all known CLI sources
  ipcMain.handle('projects:getDetected', async () => {
    const existingProjects = await ProjectRepository.findAll();
    const existingPaths = new Set(existingProjects.map((p) => p.path));
    return detectProjects(existingPaths);
  });

  // Filesystem
  ipcMain.handle('fs:readPackageJson', async (_, dirPath: string) => {
    try {
      const pkgPath = path.join(dirPath, 'package.json');
      const content = await fs.readFile(pkgPath, 'utf-8');
      const pkg = JSON.parse(content);
      return { name: pkg.name };
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'fs:readFile',
    async (_, filePath: string, maxBytes?: number) => {
      try {
        // A bounded read exists for callers that only want a head (attachment
        // previews): slurping a multi-hundred-MB attachment as one UTF-8 string
        // stalls the main process and clones the whole thing to the renderer.
        const content =
          typeof maxBytes === 'number' && maxBytes > 0
            ? await readFileHead(filePath, maxBytes)
            : await fs.readFile(filePath, 'utf-8');
        const ext = path.extname(filePath).slice(1);
        const languageMap: Record<string, string> = {
          ts: 'typescript',
          tsx: 'tsx',
          js: 'javascript',
          jsx: 'jsx',
          py: 'python',
          rb: 'ruby',
          go: 'go',
          rs: 'rust',
          java: 'java',
          kt: 'kotlin',
          swift: 'swift',
          c: 'c',
          cpp: 'cpp',
          h: 'c',
          hpp: 'cpp',
          cs: 'csharp',
          php: 'php',
          html: 'html',
          css: 'css',
          scss: 'scss',
          less: 'less',
          json: 'json',
          yaml: 'yaml',
          yml: 'yaml',
          xml: 'xml',
          md: 'markdown',
          sql: 'sql',
          sh: 'bash',
          bash: 'bash',
          zsh: 'bash',
          toml: 'toml',
          ini: 'ini',
          dockerfile: 'dockerfile',
        };
        return { content, language: languageMap[ext] || 'text' };
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle('fs:getFileSize', async (_, filePath: string) => {
    try {
      const stat = await fs.stat(filePath);
      return stat.isFile() ? stat.size : null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('fs:readImageAsDataUrl', async (_, filePath: string) => {
    try {
      const mimeType = getImageMimeType(filePath);
      if (!mimeType) return null;
      const buffer = await fs.readFile(filePath);
      const base64 = buffer.toString('base64');
      return `data:${mimeType};base64,${base64}`;
    } catch {
      return null;
    }
  });

  ipcMain.handle('fs:readSpreadsheetAsBase64', async (_, filePath: string) => {
    try {
      if (!isSpreadsheetPath(filePath)) return null;
      const stat = await fs.stat(filePath);
      if (!stat.isFile() || stat.size > MAX_SPREADSHEET_BYTES) return null;
      const buffer = await fs.readFile(filePath);
      return buffer.toString('base64');
    } catch {
      return null;
    }
  });

  ipcMain.handle('fs:getImageUrl', async (_, filePath: string) => {
    try {
      const imageUrl = encodeLocalImageUrl(filePath);
      if (!imageUrl) return null;

      const stat = await fs.stat(filePath);
      return stat.isFile() ? imageUrl : null;
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'fs:listDirectory',
    async (_, dirPath: string, projectRoot: string) => {
      try {
        return await projectFileIndexService.listDirectory({
          projectRoot,
          dirPath,
        });
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle('fs:listProjectFiles', async (_, projectRoot: string) => {
    try {
      return await projectFileIndexService.listProjectFiles({ projectRoot });
    } catch {
      return [];
    }
  });

  ipcMain.handle(
    'fs:writeAttachmentFile',
    async (
      _,
      projectPath: string,
      filename: string,
      content: string,
      encoding?: 'utf-8' | 'base64',
    ) => {
      const tmpDir = path.join(projectPath, '.jean-claude', 'tmp');
      await fs.mkdir(tmpDir, { recursive: true });
      const hash = crypto.randomUUID().slice(0, 8);
      const safeName = `${hash}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const filePath = path.join(tmpDir, safeName);
      if (encoding === 'base64') {
        await fs.writeFile(filePath, Buffer.from(content, 'base64'));
      } else {
        await fs.writeFile(filePath, content, 'utf-8');
      }
      return filePath;
    },
  );

  // Deletes an attachment file, but ONLY when it lives inside the managed
  // `<projectPath>/.jean-claude/tmp` directory. Attachments can also reference
  // a user's original file path (see processAttachmentFile's oversized-file
  // branch), and those must never be removed.
  ipcMain.handle(
    'fs:deleteAttachmentFile',
    async (_, projectPath: string, filePath: string) => {
      const deleted = await deleteAttachmentFile({ projectPath, filePath });
      if (!deleted) {
        dbg.ipc('fs:deleteAttachmentFile refused or failed: %s', filePath);
      }
      return deleted;
    },
  );

  ipcMain.handle(
    'fs:copyAttachmentFile',
    async (_, projectPath: string, sourcePath: string) => {
      const tmpDir = path.join(projectPath, '.jean-claude', 'tmp');
      await fs.mkdir(tmpDir, { recursive: true });
      const originalFilename = path.basename(sourcePath);
      const hash = crypto.randomUUID().slice(0, 8);
      const safeName = `${hash}-${originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const filePath = path.join(tmpDir, safeName);
      await fs.copyFile(sourcePath, filePath);
      return { filePath, filename: originalFilename };
    },
  );

  // Agent
  ipcMain.handle(AGENT_CHANNELS.START, (event, stepId: string) => {
    dbg.ipc('agent:start %s', stepId);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window) {
      agentService.setMainWindow(window);
    }
    startAgentForStep(stepId).catch((err) => {
      dbg.ipc('Error starting step %s: %O', stepId, err);
    });
    return;
  });

  ipcMain.handle(AGENT_CHANNELS.STOP, (_, stepId: string) => {
    dbg.ipc('agent:stop %s', stepId);
    return agentService.stop(stepId);
  });

  ipcMain.handle(AGENT_CHANNELS.RESTART_SESSION, (_, stepId: string) => {
    dbg.ipc('agent:restartSession %s', stepId);
    return agentService.restartSession(stepId);
  });

  ipcMain.handle(AGENT_CHANNELS.STOP_ALL, () => {
    dbg.ipc('agent:stopAll');
    return agentService.stopAll({ reason: 'user' });
  });

  ipcMain.handle(
    AGENT_CHANNELS.RESPOND,
    (
      _,
      stepId: string,
      requestId: string,
      response: PermissionResponse | QuestionResponse,
    ) => {
      dbg.ipc('agent:respond step=%s, request=%s', stepId, requestId);
      return agentService.respond(stepId, requestId, response);
    },
  );

  ipcMain.handle(
    AGENT_CHANNELS.SEND_MESSAGE,
    (
      _,
      stepId: string,
      parts: PromptPart[],
      capture?: AgentMemoryFollowUpCapture,
    ) => {
      dbg.ipc('agent:sendMessage %s (parts: %d)', stepId, parts.length);
      void workActivityService.recordTaskPrompt({
        stepId,
        prompt: buildPromptActivityText(parts),
        occurredAt: new Date().toISOString(),
      });
      return sendMessageForStep(
        stepId,
        parts,
        capture,
        RENDERER_SEND_MESSAGE_OPTIONS,
      );
    },
  );

  ipcMain.handle(
    AGENT_CHANNELS.QUEUE_PROMPT,
    (
      _,
      stepId: string,
      parts: PromptPart[],
      capture?: AgentMemoryQueuedPromptCapture,
    ) => {
      dbg.ipc('agent:queuePrompt %s', stepId);
      void workActivityService.recordTaskPrompt({
        stepId,
        prompt: buildPromptActivityText(parts),
        occurredAt: new Date().toISOString(),
      });
      return agentService.queuePrompt(stepId, parts, capture);
    },
  );

  ipcMain.handle(
    AGENT_CHANNELS.UPDATE_QUEUED_PROMPT,
    (
      _,
      stepId: string,
      promptId: string,
      content: string,
      capture?: AgentMemoryPromptCapture,
    ) => {
      dbg.ipc('agent:updateQueuedPrompt step=%s, prompt=%s', stepId, promptId);
      return agentService.updateQueuedPrompt(
        stepId,
        promptId,
        content,
        capture,
      );
    },
  );

  ipcMain.handle(
    AGENT_CHANNELS.CANCEL_QUEUED_PROMPT,
    (_, stepId: string, promptId: string) => {
      dbg.ipc('agent:cancelQueuedPrompt step=%s, prompt=%s', stepId, promptId);
      return agentService.cancelQueuedPrompt(stepId, promptId);
    },
  );

  ipcMain.handle(AGENT_CHANNELS.GET_MESSAGES, (_, stepId: string) => {
    return agentService.getMessages(stepId);
  });

  ipcMain.handle(AGENT_CHANNELS.GET_MESSAGE_COUNT, (_, stepId: string) => {
    return agentService.getMessageCount(stepId);
  });

  ipcMain.handle(AGENT_CHANNELS.GET_PENDING_REQUEST, (_, stepId: string) => {
    return agentService.getPendingRequest(stepId);
  });

  ipcMain.handle(AGENT_CHANNELS.GET_BACKGROUND_TASKS, (_, stepId: string) => {
    return agentService.getBackgroundTasks(stepId);
  });

  ipcMain.handle(
    AGENT_CHANNELS.GET_MESSAGES_WITH_RAW_DATA,
    async (_, taskId: string, stepId: string) => {
      return await agentService.getMessagesWithRawData(taskId, stepId);
    },
  );

  ipcMain.handle(
    AGENT_CHANNELS.COMPACT_RAW_MESSAGES,
    async (_, taskId: string) => {
      dbg.ipc('agent:compactRawMessages %s', taskId);
      await agentService.compactRawMessages(taskId);
      dbg.ipc('agent:compactRawMessages completed for %s', taskId);
    },
  );

  ipcMain.handle(
    AGENT_CHANNELS.REPROCESS_NORMALIZATION,
    async (_, taskId: string) => {
      dbg.ipc('agent:reprocessNormalization %s', taskId);
      await agentService.reprocessNormalization(taskId);
      dbg.ipc('agent:reprocessNormalization completed for %s', taskId);
    },
  );

  // Model profiles (design §2/§3)
  ipcMain.handle(
    'modelProfiles:resolve',
    async (
      _,
      params: {
        role: ModelRole;
        projectId?: string | null;
        override?: ModelOverride | null;
      },
    ) =>
      getModelProfileService().resolveForRole({
        role: params.role,
        projectId: params.projectId ?? null,
        override: params.override ?? null,
      }),
  );
  ipcMain.handle(
    'modelProfiles:activate',
    async (_, profileId: string, projectId?: string | null) => {
      dbg.ipc('modelProfiles:activate %s (project %s)', profileId, projectId);
      // Throws on an unknown profile; the broadcast only happens once the
      // switch is persisted, so renderers never show a profile that is not
      // active.
      const profile = await getModelProfileService().activateProfile({
        profileId,
        projectId: projectId ?? null,
      });
      broadcastActiveModelProfile(profile);
      return profile;
    },
  );

  // Settings
  ipcMain.handle(
    'settings:get',
    async <K extends keyof AppSettings>(_: unknown, key: K) => {
      const value = await SettingsRepository.get(key);
      if (key === 'aiGeneration') {
        return redactAiGenerationSetting(value as AiGenerationSetting);
      }
      if (key === 'usageDisplay') {
        return redactUsageDisplaySetting(value as UsageDisplaySetting);
      }
      return value;
    },
  );
  ipcMain.handle(
    'settings:set',
    async <K extends keyof AppSettings>(
      _: unknown,
      key: K,
      value: AppSettings[K],
    ) => {
      if (key === 'aiGeneration') {
        throw new Error('Use aiGeneration:saveSettings for OpenAI settings');
      }
      if (key === 'usageDisplay') {
        throw new Error(
          'Use usageDisplay:saveSettings for usage display settings',
        );
      }
      // Validate BEFORE acting on the payload: cancelling in-flight extraction
      // is a side effect that must not be triggered by a value the repository
      // will go on to reject.
      if (key === 'agentMemory' && !SETTINGS_DEFINITIONS.agentMemory.validate(value)) {
        throw new Error('Invalid agentMemory settings');
      }
      // Every persistence path goes through setAppSetting so a Eurecia change
      // always invalidates the browser session, whichever branch runs.
      const persist = () =>
        setAppSetting({
          key,
          value,
          persist: (settingKey, settingValue) =>
            SettingsRepository.set(settingKey, settingValue),
          invalidateEureciaSession: () =>
            eureciaSessionService.invalidateForSettingChange(),
        });
      if (
        key === 'agentMemory' &&
        !(value as AppSettings['agentMemory']).enabled
      ) {
        const [scheduler, extraction] = await Promise.all([
          import('../services/agent-memory-scheduler-service'),
          import('../services/agent-memory-extraction-service'),
        ]);
        await Promise.all([
          scheduler.agentMemorySchedulerService.cancelCurrent(),
          extraction.suspendAndCancelAgentMemoryExtractions(),
        ]);
        try {
          await persist();
        } catch (error) {
          extraction.resumeAgentMemoryExtractions();
          throw error;
        }
        return;
      }
      await persist();
      if (
        key === 'agentMemory' &&
        (value as AppSettings['agentMemory']).enabled
      ) {
        const extraction = await import(
          '../services/agent-memory-extraction-service'
        );
        extraction.resumeAgentMemoryExtractions();
      }
    },
  );

  ipcMain.handle(
    'usageDisplay:saveSettings',
    async (_: unknown, params: UsageDisplaySetting) => {
      const existing = await SettingsRepository.get('usageDisplay');
      const { encryptionService } =
        await import('../services/encryption-service');
      await SettingsRepository.set(
        'usageDisplay',
        prepareUsageDisplaySettingForSave({
          params,
          existing,
          encrypt: (value) => encryptionService.encrypt(value),
        }),
      );
      agentUsageService.invalidate();
      return redactUsageDisplaySetting(
        await SettingsRepository.get('usageDisplay'),
      );
    },
  );
  ipcMain.handle('copilotAuth:requestDeviceCode', async () => {
    const flow = new CopilotDeviceFlowService();
    const deviceCode = await flow.requestDeviceCode();
    await shell.openExternal(
      deviceCode.verificationUriComplete ?? deviceCode.verificationUri,
    );
    return deviceCode;
  });
  ipcMain.handle(
    'copilotAuth:completeDeviceLogin',
    async (_: unknown, deviceCode: CopilotDeviceCode) => {
      const flow = new CopilotDeviceFlowService();
      const token = await flow.pollForToken(deviceCode);
      const existing = await SettingsRepository.get('usageDisplay');
      const { encryptionService } =
        await import('../services/encryption-service');
      await SettingsRepository.set('usageDisplay', {
        ...existing,
        copilotToken: encryptionService.encrypt(token),
      });
      agentUsageService.invalidate('copilot');
      return redactUsageDisplaySetting(
        await SettingsRepository.get('usageDisplay'),
      );
    },
  );
  ipcMain.handle('codexbar:getStatus', async () => {
    const { getCodexBarStatus } = await import('../services/codexbar-service');
    return getCodexBarStatus();
  });
  ipcMain.handle('codexbar:openInstallPage', async () => {
    const { openCodexBarInstallPage } = await import(
      '../services/codexbar-service'
    );
    await openCodexBarInstallPage();
  });
  ipcMain.handle(
    'backendConfig:getUserConfig',
    (_: unknown, backend: unknown) => {
      if (!isBackendConfigType(backend)) {
        throw new Error('Invalid backend');
      }
      return readBackendUserConfig(backend);
    },
  );
  ipcMain.handle(
    'backendConfig:setUserConfig',
    (_: unknown, backend: unknown, content: unknown) => {
      if (!isBackendConfigType(backend)) {
        throw new Error('Invalid backend');
      }
      if (typeof content !== 'string') {
        throw new Error('Invalid config content');
      }
      return writeBackendUserConfig({ backend, content });
    },
  );
  ipcMain.handle('projectPromptPreface:get', async (_, projectPath: string) =>
    readProjectPromptPreface(projectPath),
  );
  ipcMain.handle(
    'projectPromptPreface:set',
    async (
      _,
      projectPath: string,
      value: import('@shared/prompt-preface-types').ProjectPromptPrefaceSetting,
    ) => writeProjectPromptPreface(projectPath, value),
  );

  // Shell
  ipcMain.handle('shell:getAvailableEditors', async () => {
    const results = await Promise.all(
      PRESET_EDITORS.map(async (editor) => ({
        id: editor.id,
        available: await isEditorAvailable(editor),
      })),
    );
    return results;
  });

  ipcMain.handle('shell:getAgentCliStatus', async () => {
    const cliCommands: Array<{ backend: AgentBackendType; command: string }> = [
      { backend: 'claude-code', command: 'claude' },
      { backend: 'opencode', command: 'opencode' },
      { backend: 'codex', command: 'codex' },
      { backend: 'vibe', command: 'vibe-acp' },
    ];

    return Promise.all(
      cliCommands.map(async ({ backend, command }) => {
        try {
          const { stdout } = await execAsync(`which ${command}`);
          return {
            backend,
            command,
            installed: true,
            path: stdout.trim() || null,
          };
        } catch {
          return { backend, command, installed: false, path: null };
        }
      }),
    );
  });

  ipcMain.handle('shell:openTeamsJoinUrl', async (_, url: string) => {
    if (!isValidTeamsJoinUrl(url)) {
      throw new Error('Invalid Teams meeting URL');
    }
    try {
      await shell.openExternal(url);
    } catch (error) {
      // The Teams desktop app may not be installed, in which case there is no
      // handler registered for msteams://. Fall back to the web URL so the
      // user can still join the meeting.
      if (!url.startsWith('msteams://')) throw error;
      await shell.openExternal(`https://${url.slice('msteams://'.length)}`);
    }
  });

  ipcMain.handle('calendar:listUpcomingMeetings', async () => {
    if (process.platform !== 'darwin') {
      return [];
    }
    return systemCalendarService.listUpcomingMeetings();
  });

  ipcMain.handle('calendar:listTodayMeetings', async () => {
    if (process.platform !== 'darwin') {
      return [];
    }
    return systemCalendarService.listTodayMeetings();
  });

  ipcMain.handle('calendar:revealMeeting', async (_, meeting) => {
    if (process.platform !== 'darwin') {
      return;
    }
    await systemCalendarService.revealMeeting(meeting);
  });

  ipcMain.handle('calendar:suppressMeetingStartPopup', async (_, meeting) => {
    systemCalendarService.suppressMeetingStartPopup(meeting);
  });

  ipcMain.handle('calendar:setIgnoredMeetingIds', async (_, ids: string[]) => {
    systemCalendarService.setIgnoredMeetingIds(ids);
  });

  ipcMain.handle(
    'shell:openInEditor',
    async (_, rawPath: string, folderContext?: string) => {
      // spawn() runs without a shell, so `~` must be expanded here.
      const dirPath = rawPath.startsWith('~/')
        ? path.join(os.homedir(), rawPath.slice(2))
        : rawPath;

      if (!(await pathExists(dirPath))) {
        throw new Error(
          `Path does not exist: ${dirPath}. The worktree may have been deleted.`,
        );
      }
      const setting = await SettingsRepository.get('editor');
      openInEditor(dirPath, setting, folderContext);
    },
  );

  // Opens a file with the OS default application.
  // Cross-platform: macOS `open`, Windows `start`, Linux `xdg-open`.
  ipcMain.handle('shell:openPath', async (_, rawPath: string) => {
    const targetPath = rawPath.startsWith('~/')
      ? path.join(os.homedir(), rawPath.slice(2))
      : rawPath;

    // Paths come from untrusted command/agent log output, and openPath would
    // happily execute a .app/.exe/.command. Only allow known-inert file types.
    if (!isDefaultAppFile(targetPath)) {
      throw new Error(`Cannot open this file type: ${targetPath}`);
    }

    if (!(await pathExists(targetPath))) {
      throw new Error(`Path does not exist: ${targetPath}`);
    }

    const error = await shell.openPath(targetPath);
    if (error) {
      throw new Error(error);
    }
  });

  ipcMain.handle('shell:setupGlobalGitignore', async () => {
    const START_MARKER = '# >>> jean-claude (managed automatically)';
    const END_MARKER = '# <<< jean-claude';

    const ENTRIES = [
      '**/.jean-claude/settings.local.json',
      '**/.jean-claude/ignore',
      '**/.jean-claude/tmp/',
    ];

    // Respect user's core.excludesFile if set
    let excludesFile: string;
    try {
      const { stdout } = await execAsync(
        'git config --global core.excludesFile',
      );
      excludesFile = stdout.trim();
      // Expand ~ if present
      if (excludesFile.startsWith('~')) {
        excludesFile = path.join(os.homedir(), excludesFile.slice(1));
      }
    } catch {
      excludesFile = path.join(os.homedir(), '.config', 'git', 'ignore');
    }

    // Ensure parent directory exists
    await fs.mkdir(path.dirname(excludesFile), { recursive: true });

    // Read existing content
    let existing = '';
    try {
      existing = await fs.readFile(excludesFile, 'utf-8');
    } catch {
      // File doesn't exist yet, that's fine
    }

    const block = [START_MARKER, ...ENTRIES, END_MARKER].join('\n');

    if (existing.includes(START_MARKER) && existing.includes(END_MARKER)) {
      // Replace existing managed block
      const regex = new RegExp(
        `${START_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      );
      const updated = existing.replace(regex, block);
      await fs.writeFile(excludesFile, updated, 'utf-8');
    } else {
      // Append new block
      const separator =
        existing.length > 0 && !existing.endsWith('\n') ? '\n\n' : '\n';
      await fs.writeFile(
        excludesFile,
        existing + (existing.length > 0 ? separator : '') + block + '\n',
        'utf-8',
      );
    }

    return { success: true, path: excludesFile };
  });

  // Dialog: open application (macOS)
  ipcMain.handle('dialog:openApplication', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile'],
      filters: [{ name: 'Applications', extensions: ['app'] }],
      defaultPath: '/Applications',
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const appPath = result.filePaths[0];
    const appName = path.basename(appPath, '.app');
    return { path: appPath, name: appName };
  });

  // Usage
  ipcMain.handle('agent:usage:getAll', async (_, providers: string[]) => {
    if (process.env.JC_DISABLE_NATIVE_USAGE_TRACKING) {
      const usageSettings = await SettingsRepository.get('usageDisplay');
      if (!usageSettings.useCodexBar) return {};
    }
    return agentUsageService.getUsage(providers as UsageProviderType[]);
  });

  ipcMain.handle(
    'agent:usage:getHistory',
    (
      _,
      params: {
        provider: string;
        limitKey: string;
        since: string;
        until?: string;
      },
    ) => {
      return UsageSnapshotRepository.getHistory(params);
    },
  );

  // Rate limit swap status
  ipcMain.handle('rate-limit-swap:status', async () => {
    const { rateLimitSwapService } =
      await import('../services/rate-limit-swap-service');
    const { SettingsRepository } =
      await import('../database/repositories/settings');
    // The chain is gone: the fallback is an ordered list of profile ids.
    const fallbackOrder = await getModelProfileService().getFallbackOrder();
    if (!fallbackOrder.length) return { active: false, swaps: [] };

    const backends = await SettingsRepository.get('backends');
    const enabledBackends = backends?.enabledBackends ?? ['claude-code'];

    const swaps: Array<{ from: string; to: string }> = [];
    for (const backend of enabledBackends) {
      const result = await rateLimitSwapService.resolveBackend(backend, {
        notify: false,
      });
      if (result.swapped && result.skippedDueToRateLimit) {
        swaps.push({
          from: backend,
          to: `${result.backend}${result.model ? ` (${result.model})` : ''}`,
        });
      }
    }
    return { active: swaps.length > 0, swaps };
  });

  ipcMain.handle(
    'agent:usage:getDashboard',
    (_, params: { since: string; until?: string; projectIds?: string[] }) => {
      return AiUsageRepository.getDashboard(params);
    },
  );

  ipcMain.handle('agent:usage:getTaskUsage', (_, taskId: string) => {
    return AiUsageRepository.getTaskUsage(taskId);
  });

  ipcMain.handle('workActivity:record', (_, event: NewWorkActivityEvent) => {
    return workActivityService.record(event);
  });

  ipcMain.handle(
    'workActivity:getRange',
    (_, params: WorkActivityWeekParams) => {
      return workActivityService.getRange(params);
    },
  );

  ipcMain.handle('workActivity:deleteBefore', (_, before: string) => {
    return workActivityService.deleteBefore(before);
  });

  ipcMain.handle('workActivity:deleteAll', () => {
    return workActivityService.deleteAll();
  });

  ipcMain.handle('timesheets:listAdapters', () => {
    return timesheetService.listAdapters();
  });

  ipcMain.handle(
    'timesheets:buildDraft',
    (_, params: unknown) => {
      return timesheetService.buildDraft(validateDraftParams(params));
    },
  );

  ipcMain.handle('timesheets:sync', (_, params: unknown) => {
    return timesheetService.sync(validateSyncParams(params));
  });

  ipcMain.handle('timesheets:authStatus', (_, provider: TimesheetProviderType) => {
    validateTimesheetProvider(provider);
    return eureciaSessionService.authStatus();
  });

  ipcMain.handle('timesheets:login', (_, provider: TimesheetProviderType) => {
    validateTimesheetProvider(provider);
    return eureciaSessionService.login();
  });

  ipcMain.handle('timesheets:logout', (_, provider: TimesheetProviderType) => {
    validateTimesheetProvider(provider);
    return eureciaSessionService.logout();
  });

  ipcMain.handle('timesheets:listSheets', (_, provider: TimesheetProviderType) => {
    validateTimesheetProvider(provider);
    return eureciaSessionService.listSheets();
  });

  ipcMain.handle('timesheets:inspectSheet', (_, value: unknown) => {
    const { provider: _provider, ...params } = validateSheetRequest(value);
    return eureciaSessionService.inspectSheet(params);
  });

  ipcMain.handle('timesheets:lookupAxisOptions', (_, value: unknown) => {
    const { request } = validateAxisLookupRequest(value);
    return eureciaSessionService.lookupAxisOptions(request);
  });

  ipcMain.handle('timesheets:dryRun', (_, value: unknown) => {
    const { provider: _provider, ...params } = validateDryRunRequest(value);
    return eureciaSessionService.dryRun(params);
  });

  ipcMain.handle('timesheets:save', (_, value: unknown) => {
    const { provider: _provider, ...params } = validateSaveRequest(value);
    return eureciaSessionService.save(params);
  });

  ipcMain.handle('agent:resources:getSnapshots', () => {
    return agentResourceMonitorService.getSnapshots();
  });

  ipcMain.handle('agent:resources:getHistory', () => {
    return agentResourceMonitorService.getHistory();
  });

  ipcMain.handle(
    'agent:resources:setHighFrequencySampling',
    (event, enabled: boolean) => {
      agentResourceSamplingLeaseService.setSampling(event.sender, enabled);
    },
  );

  ipcMain.handle(
    'rate-limit-swap:resolve',
    async (_, backend: AgentBackendType) => {
      const { rateLimitSwapService } =
        await import('../services/rate-limit-swap-service');
      return rateLimitSwapService.resolveBackend(backend, { notify: false });
    },
  );

  /**
   * React to a REAL rate-limit event by activating the fallback profile.
   *
   * Deliberately a separate channel from `rate-limit-swap:resolve`: that one is
   * a probe (`rate-limit-swap:status` loops it over every enabled backend, and
   * `ai-generation-service` uses it to peek), and activating the fallback as a
   * side effect of a probe would silently flip the user's active profile. Only
   * this channel passes `activate: true`.
   *
   * `projectId` is required for the design §8 rule: a project in `enforce` mode
   * whose permitted backend is limited must be blocked, not silently swapped to
   * a forbidden backend. The full `SwapResult` (including `blocked`) is
   * returned so the renderer can surface that error.
   */
  ipcMain.handle(
    'rate-limit-swap:react',
    async (
      _,
      params: { backend: AgentBackendType; projectId?: string | null },
    ) => {
      const { rateLimitSwapService } =
        await import('../services/rate-limit-swap-service');
      return rateLimitSwapService.resolveBackend(params.backend, {
        notify: true,
        activate: true,
        projectId: params.projectId ?? null,
      });
    },
  );
  // Backend models
  ipcMain.handle('agent:getBackendModels', (_, backend: string) =>
    backendModelsService.getBackendModels(backend as AgentBackendType),
  );

  // Debug
  // Renderer-forwarded debug logs. Everything arriving here is untrusted: the
  // TypeScript annotation describes intent, not what actually crosses IPC.
  // Clamp lengths (entries are broadcast to every window and retained in the
  // renderer log store) and never let a bad payload reject the caller.
  ipcMain.handle(
    'debug:log',
    (_, params: { scope: string; message: string; data?: unknown }) => {
      const clamp = (value: unknown, max: number) =>
        String(value ?? '').slice(0, max);
      let data = '';
      if (params?.data !== undefined) {
        try {
          data = JSON.stringify(params.data)?.slice(0, 2000) ?? '';
        } catch {
          // Circular or non-serializable payload; the scope/message still help.
          data = '[unserializable]';
        }
      }
      // Format-string placeholders keep renderer input out of the format
      // directive itself, so a `%j` in the message stays literal text.
      const scope = clamp(params?.scope, 64);
      const message = clamp(params?.message, 200);
      dbg.renderer('%s %s %s', scope, message, data);
      if (scope === 'performance') {
        void logPerformanceEvent({ source: 'renderer', message });
      }
      // PR image uploads are reported long after the fact, so mirror just that
      // scope to a file the user can hand back.
      if (scope === '[pr-create]') {
        logPrImageEventSync({
          source: 'renderer',
          message,
          data: params?.data,
        });
      }
    },
  );
  ipcMain.handle('debug:getTableNames', () => DebugRepository.getTableNames());
  ipcMain.handle('debug:getDatabaseSize', () =>
    DebugRepository.getDatabaseSize(),
  );
  ipcMain.handle('debug:countOldCompletedTasks', () =>
    DebugRepository.countOldCompletedTasks(),
  );
  ipcMain.handle('debug:deleteOldCompletedTasks', () =>
    DebugRepository.deleteOldCompletedTasks(),
  );
  ipcMain.handle(
    'debug:queryTable',
    (
      _,
      params: {
        table: string;
        search?: string;
        limit: number;
        offset: number;
      },
    ) => DebugRepository.queryTable(params),
  );

  // Project Commands
  ipcMain.handle('project:commands:findByProjectId', (_, projectId: string) =>
    ProjectCommandRepository.findByProjectId(projectId),
  );
  ipcMain.handle('project:commands:findAll', () =>
    ProjectCommandRepository.findAll(),
  );
  ipcMain.handle('project:commands:findFavorites', () =>
    ProjectCommandRepository.findFavorites(),
  );
  ipcMain.handle('project:commands:create', (_, data: NewProjectCommand) =>
    ProjectCommandRepository.create(data),
  );
  ipcMain.handle(
    'project:commands:update',
    (_, { id, data }: { id: string; data: UpdateProjectCommand }) =>
      ProjectCommandRepository.update(id, data),
  );
  ipcMain.handle('project:commands:delete', async (_, id: string) => {
    // A project-root run of this command has no task lifecycle to clean it up.
    const command = await ProjectCommandRepository.findById(id);
    if (command) {
      await runCommandService.stopCommand({
        taskId: getProjectRootRunId(command.projectId),
        runCommandId: id,
      });
    }
    return ProjectCommandRepository.delete(id);
  });
  ipcMain.handle(
    'project:commands:reorder',
    (
      _,
      { projectId, commandIds }: { projectId: string; commandIds: string[] },
    ) => ProjectCommandRepository.reorder(projectId, commandIds),
  );
  ipcMain.handle(
    'project:commandGroups:findByProjectId',
    (_, projectId: string) =>
      ProjectCommandGroupRepository.findByProjectId(projectId),
  );
  ipcMain.handle('project:commandGroups:findAll', () =>
    ProjectCommandGroupRepository.findAll(),
  );
  ipcMain.handle('project:commandGroups:findFavorites', () =>
    ProjectCommandGroupRepository.findFavorites(),
  );
  ipcMain.handle(
    'project:commandGroups:create',
    (_, data: NewProjectCommandGroup) =>
      ProjectCommandGroupRepository.create(data),
  );
  ipcMain.handle(
    'project:commandGroups:update',
    (_, { id, data }: { id: string; data: UpdateProjectCommandGroup }) =>
      ProjectCommandGroupRepository.update(id, data),
  );
  ipcMain.handle('project:commandGroups:delete', (_, id: string) =>
    ProjectCommandGroupRepository.delete(id),
  );
  ipcMain.handle(
    'project:commandGroups:reorder',
    (_, { projectId, groupIds }: { projectId: string; groupIds: string[] }) =>
      ProjectCommandGroupRepository.reorder(projectId, groupIds),
  );
  ipcMain.handle(
    'project:runConfig:reorder',
    (
      _,
      {
        projectId,
        items,
      }: { projectId: string; items: RunCommandConfigItem[] },
    ) => ProjectRunConfigRepository.reorder(projectId, items),
  );

  // Run Commands
  ipcMain.handle(
    'project:commands:run:startCommand',
    async (
      _,
      params: {
        taskId: string;
        runCommandId: string;
      },
    ) => {
      const resolved = await resolveRunCommandStart(params, {
        findTaskById: TaskRepository.findById,
        findProjectById: ProjectRepository.findById,
        findCommandById: ProjectCommandRepository.findById,
      });
      return (
      runCommandWithPrReviewLifecycle(
        resolved,
        (resolvedParams) => runCommandService.startCommand(resolvedParams),
        { findTaskById: TaskRepository.findById },
      )
      );
    },
  );
  // Favorites run in the project root folder, outside of any task worktree.
  ipcMain.handle(
    'project:commands:run:startFavorite',
    async (_, params: { projectId: string; runCommandId: string }) => {
      const project = await ProjectRepository.findById(params.projectId);
      if (!project) throw new Error(`Project ${params.projectId} not found`);
      const command = await ProjectCommandRepository.findById(
        params.runCommandId,
      );
      if (!command || command.projectId !== params.projectId) {
        throw new Error(
          `Command ${params.runCommandId} not found for project ${params.projectId}`,
        );
      }
      return runCommandService.startCommand({
        taskId: getProjectRootRunId(params.projectId),
        projectId: params.projectId,
        workingDir: project.path,
        runCommandId: params.runCommandId,
      });
    },
  );
  // Same project-root semantics as startFavorite, but for a whole group: the
  // stage plan is read from the database, never trusted from the renderer.
  ipcMain.handle(
    'project:commands:run:startFavoriteGroup',
    async (_, params: { projectId: string; groupId: string }) => {
      const project = await ProjectRepository.findById(params.projectId);
      if (!project) throw new Error(`Project ${params.projectId} not found`);
      const group = await ProjectCommandGroupRepository.findById(
        params.groupId,
      );
      if (!group || group.projectId !== params.projectId) {
        throw new Error(
          `Command group ${params.groupId} not found for project ${params.projectId}`,
        );
      }
      return runCommandService.startGroup({
        taskId: getProjectRootRunId(params.projectId),
        projectId: params.projectId,
        workingDir: project.path,
        runCommandIds: group.commandIds,
        stages: group.stages,
      });
    },
  );
  ipcMain.handle(
    'project:commands:run:startAdHocCommand',
    (_, params: StartAdHocRunCommandParams) =>
      runCommandService.startAdHocCommand(params),
  );
  ipcMain.handle(
    'project:commands:run:startGroup',
    async (
      _,
      params: {
        taskId: string;
        runCommandIds: string[];
        /**
         * When set, the execution plan is re-read from the database rather than
         * trusted from the renderer. Absent for ad-hoc multi-command runs,
         * which fall back to a single all-at-once stage.
         */
        groupId?: string;
      },
    ) => {
      const resolved = await resolveRunCommandStart(params, {
        findTaskById: TaskRepository.findById,
        findProjectById: ProjectRepository.findById,
        findCommandById: ProjectCommandRepository.findById,
      });

      const group = params.groupId
        ? await ProjectCommandGroupRepository.findById(params.groupId)
        : undefined;
      // A groupId that resolves to nothing means the renderer's command list is
      // suspect too, so fail rather than silently running them all at once.
      if (params.groupId && (!group || group.projectId !== resolved.projectId)) {
        throw new Error(
          `Command group ${params.groupId} not found for project ${resolved.projectId}`,
        );
      }

      return runCommandWithPrReviewLifecycle(
        resolved,
        (resolvedParams) =>
          runCommandService.startGroup({
            ...resolvedParams,
            // Membership comes from the same row as the stages. Taking the ids
            // from the renderer instead lets a stale query cache silently drop
            // stage entries the user just added.
            ...(group ? { runCommandIds: group.commandIds } : {}),
            stages: group?.stages,
          }),
        { findTaskById: TaskRepository.findById },
      );
    },
  );
  ipcMain.handle(
    'project:commands:run:stopCommand',
    (_, params: { taskId: string; runCommandId: string }) =>
      runCommandService.stopCommand(params),
  );
  ipcMain.handle('project:commands:run:stopAll', () =>
    runCommandService.stopAllCommands(),
  );
  ipcMain.handle(
    'project:commands:run:sendInput',
    (_, params: { taskId: string; runCommandId: string; input: string }) =>
      runCommandService.sendInput(params),
  );
  ipcMain.handle(
    'project:commands:run:resetLogs',
    (
      _,
      params: { taskId: string; runCommandId: string; generation: number },
    ) => resetRunCommandLogsAndBroadcast(params),
  );
  ipcMain.handle(
    'project:commands:run:sendSignal',
    (
      _,
      params: {
        taskId: string;
        runCommandId: string;
        signal: 'SIGINT' | 'SIGTERM';
      },
    ) => runCommandService.sendSignal(params),
  );
  ipcMain.handle('project:commands:run:getStatus', (_, taskId: string) =>
    runCommandService.getRunStatus(taskId),
  );
  ipcMain.handle('project:commands:run:getTaskIdsWithRunningCommands', () =>
    runCommandService.getTaskIdsWithRunningCommands(),
  );
  ipcMain.handle(
    'project:commands:run:killPortsForCommand',
    (_, { projectId, commandId }: { projectId: string; commandId: string }) =>
      runCommandService.killPortsForCommand(projectId, commandId),
  );
  ipcMain.handle(
    'project:commands:run:getPackageScripts',
    (_, projectPath: string) =>
      runCommandService.getPackageScripts(projectPath),
  );
  ipcMain.handle(
    'project:commands:run:getProjectSuggestions',
    (_, projectPath: string) =>
      runCommandService.getProjectSuggestions(projectPath),
  );
  ipcMain.handle(
    'project:commands:run:saveProjectSuggestions',
    (
      _,
      params: { projectPath: string; suggestions: ProjectSuggestions },
    ) => runCommandService.saveProjectSuggestions(params),
  );

  // Mobile Preview
  ipcMain.handle('mobilePreview:listDevices', (_, platform: MobilePlatform) =>
    mobilePreviewService.listDevices(platform),
  );
  ipcMain.handle('mobileBuildStore:list', (_, params) => mobileBuildStoreService.list(params));
  ipcMain.handle('mobileBuildStore:build', (_, params) => mobileBuildStoreService.build(params));
  ipcMain.handle('mobileBuildStore:store', (_, params) => mobileBuildStoreService.store(params));
  ipcMain.handle('mobileBuildStore:install', (_, params) => mobileBuildStoreService.install(params));
  ipcMain.handle('mobileBuildStore:delete', (_, params) => mobileBuildStoreService.delete(params));
  ipcMain.handle('mobileBuildStore:rename', (_, params) => mobileBuildStoreService.rename(params));
  ipcMain.handle(
    'mobilePreview:listSessions',
    (_, params: MobilePreviewListSessionsParams) =>
      mobilePreviewService.listSessions(params),
  );
  ipcMain.handle('mobilePreview:listDeviceAssignments', () =>
    mobilePreviewService.listDeviceAssignments(),
  );
  ipcMain.handle('mobilePreview:getAndroidToolStatus', () =>
    mobilePreviewService.getAndroidToolStatus(),
  );
  ipcMain.handle('mobilePreview:listAndroidDeviceProfiles', () =>
    mobilePreviewService.listAndroidDeviceProfiles(),
  );
  ipcMain.handle('mobilePreview:listAndroidSystemImages', () =>
    mobilePreviewService.listAndroidSystemImages(),
  );
  ipcMain.handle(
    'mobilePreview:createAndroidDevice',
    (_, params: MobilePreviewAndroidCreateDeviceParams) =>
      mobilePreviewService.createAndroidDevice(params),
  );
  ipcMain.handle('mobilePreview:deleteAndroidDevice', (_, name: string) =>
    mobilePreviewService.deleteAndroidDevice(name),
  );
  ipcMain.handle(
    'mobilePreview:installAndroidSystemImage',
    (_, params: MobilePreviewAndroidInstallSystemImageParams) =>
      mobilePreviewService.installAndroidSystemImage(params),
  );
  ipcMain.handle('mobilePreview:getIosToolStatus', () =>
    mobilePreviewService.getIosToolStatus(),
  );
  ipcMain.handle('mobilePreview:listIosRuntimes', () =>
    mobilePreviewService.listIosRuntimes(),
  );
  ipcMain.handle('mobilePreview:listIosDeviceTypes', () =>
    mobilePreviewService.listIosDeviceTypes(),
  );
  ipcMain.handle(
    'mobilePreview:createIosDevice',
    (_, params: MobilePreviewIosCreateDeviceParams) =>
      mobilePreviewService.createIosDevice(params),
  );
  ipcMain.handle('mobilePreview:deleteIosDevice', (_, deviceId: string) =>
    mobilePreviewService.deleteIosDevice(deviceId),
  );
  ipcMain.handle('mobilePreview:eraseIosDevice', (_, deviceId: string) =>
    mobilePreviewService.eraseIosDevice(deviceId),
  );
  ipcMain.handle(
    'mobilePreview:renameIosDevice',
    (_, params: MobilePreviewIosRenameDeviceParams) =>
      mobilePreviewService.renameIosDevice(params),
  );
  ipcMain.handle(
    'mobilePreview:getIosAppStatus',
    (_, params: MobilePreviewIosAppStatusRequestParams) =>
      mobilePreviewIosAppService.getIosAppStatus(params),
  );
  ipcMain.handle(
    'mobilePreview:cancelIosAppStatus',
    (_, params: MobilePreviewIosAppStatusCancelParams) =>
      mobilePreviewIosAppService.cancelIosAppStatus(params),
  );
  ipcMain.handle(
    'mobilePreview:restartIosApp',
    (_, params: MobilePreviewIosAppRequestParams) =>
      mobilePreviewIosAppService.restartIosApp(params),
  );
  ipcMain.handle(
    'mobilePreview:launchExpo',
    (_, params: MobilePreviewExpoLaunchParams) =>
      mobilePreviewExpoLaunchService.launch(params),
  );
  ipcMain.handle('mobilePreview:cancelExpoLaunch', (_, requestId: string) =>
    mobilePreviewExpoLaunchService.cancel(requestId),
  );
  ipcMain.handle(
    'mobilePreview:start',
    (event, params: MobilePreviewStartParams) =>
      mobilePreviewService.start(params, event.sender),
  );
  ipcMain.handle(
    'mobilePreview:attachSession',
    (event, params: MobilePreviewAttachSessionParams) =>
      mobilePreviewService.attachSession(params, event.sender),
  );
  ipcMain.handle(
    'mobilePreview:detachSession',
    (event, params: MobilePreviewDetachSessionParams) =>
      mobilePreviewService.detachSession(params, event.sender),
  );
  ipcMain.handle('mobilePreview:stop', (_, sessionId: string) =>
    mobilePreviewService.stop(sessionId),
  );
  ipcMain.handle(
    'mobilePreview:sendInput',
    (_, sessionId: string, input: MobilePreviewInputEvent) =>
      mobilePreviewService.sendInput(sessionId, input),
  );
  ipcMain.handle(
    'mobilePreview:reloadExpo',
    (_, params: MobilePreviewReloadExpoParams) =>
      mobilePreviewService.reloadExpo(params),
  );
  ipcMain.handle(
    'mobilePreview:waitForMetroClient',
    (_, params: MobilePreviewWaitForMetroClientParams) =>
      mobilePreviewService.waitForMetroClient(params),
  );
  ipcMain.handle(
    'mobilePreview:listMetroPeers',
    (_, params: MobilePreviewListMetroPeersParams) =>
      mobilePreviewService.listMetroPeers(params),
  );
  ipcMain.handle(
    'mobilePreview:bootDevice',
    (_, params: MobilePreviewBootDeviceParams) =>
      mobilePreviewService.bootDevice(params),
  );
  ipcMain.handle(
    'mobilePreview:captureScreenshot',
    (_, params: MobilePreviewCaptureScreenshotParams) =>
      mobilePreviewService.captureScreenshot(params),
  );
  ipcMain.handle(
    'mobilePreview:openDevMenu',
    (_, params: MobilePreviewOpenDevMenuParams) =>
      mobilePreviewService.openDevMenu(params),
  );
  ipcMain.handle(
    'mobilePreview:openDeeplink',
    (_, params: MobilePreviewOpenDeeplinkParams) =>
      mobilePreviewService.openDeeplink(params),
  );
  ipcMain.handle(
    'mobilePreview:forwardPort',
    (_, params: MobilePreviewForwardPortParams) =>
      mobilePreviewService.forwardPort(params),
  );
  ipcMain.handle(
    'mobilePreview:ensureMetroReverse',
    (_, params: { deviceId: string; metroPort: number }) =>
      ensureAndroidMetroReverse(params),
  );
  ipcMain.handle(
    'mobilePreview:setTextSize',
    (_, params: MobilePreviewSetTextSizeParams) =>
      mobilePreviewService.setTextSize(params),
  );
  ipcMain.handle(
    'mobilePreview:setColorScheme',
    (_, sessionId: string, scheme: MobileColorScheme) =>
      mobilePreviewService.setColorScheme(sessionId, scheme),
  );
  ipcMain.handle(
    'mobilePreview:rotate',
    (_, sessionId: string, direction: MobileRotationDirection) =>
      mobilePreviewService.rotate(sessionId, direction),
  );
  ipcMain.handle(
    'mobilePreview:startNativeLogs',
    (_, params: MobilePreviewNativeLogStartParams) =>
      mobilePreviewNativeLogService.start(params),
  );
  ipcMain.handle('mobilePreview:stopNativeLogs', (_, sessionId: string) =>
    mobilePreviewNativeLogService.stop(sessionId),
  );
  ipcMain.handle(
    'mobilePreview:getAndroidAppStatus',
    async (_, params: MobilePreviewAndroidAppStatusParams) => {
      const project = await ProjectRepository.findById(params.projectId);
      if (!project) throw new Error('Project not found');
      const worktreePath = await resolveMobileRunWorktree({
        projectId: project.id,
        taskId: params.taskId,
        findTaskById: TaskRepository.findById,
      });
      return mobilePreviewAndroidAppService.getAndroidAppStatus({
        projectPath: worktreePath ?? project.path,
        androidProjectPath: params.androidProjectPath,
        deviceId: params.deviceId,
      });
    },
  );
  ipcMain.handle(
    'mobilePreview:restartAndroidApp',
    async (_, params: MobilePreviewAndroidAppRestartParams) => {
      const project = await ProjectRepository.findById(params.projectId);
      if (!project) throw new Error('Project not found');
      const worktreePath = await resolveMobileRunWorktree({
        projectId: project.id,
        taskId: params.taskId,
        findTaskById: TaskRepository.findById,
      });
      return mobilePreviewAndroidAppService.restartAndroidApp({
        projectPath: worktreePath ?? project.path,
        androidProjectPath: params.androidProjectPath,
        deviceId: params.deviceId,
      });
    },
  );
  ipcMain.handle(
    'mobilePreview:resolveReactNativeDevTools',
    (_, params: ReactNativeDevToolsResolveParams) =>
      reactNativeDevToolsService.resolveReactNativeDevTools(params),
  );
  ipcMain.handle(
    'mobilePreview:openReactNativeDevTools',
    (_, params: ReactNativeDevToolsOpenParams) =>
      reactNativeDevToolsService.openReactNativeDevTools(params),
  );
  ipcMain.handle(
    'mobilePreview:openEmbeddedReactNativeDevTools',
    (event, params: ReactNativeDevToolsEmbeddedOpenParams) =>
      reactNativeDevToolsService.openEmbeddedReactNativeDevTools(
        event.sender,
        params,
      ),
  );
  ipcMain.handle(
    'mobilePreview:setEmbeddedReactNativeDevToolsBounds',
    (event, params: ReactNativeDevToolsEmbeddedBoundsParams) =>
      reactNativeDevToolsService.setEmbeddedReactNativeDevToolsBounds(
        event.sender,
        params,
      ),
  );
  ipcMain.handle(
    'mobilePreview:setEmbeddedReactNativeDevToolsVisibility',
    (event, params: ReactNativeDevToolsEmbeddedVisibilityParams) =>
      reactNativeDevToolsService.setEmbeddedReactNativeDevToolsVisibility(
        event.sender,
        params,
      ),
  );
  ipcMain.handle(
    'mobilePreview:reloadEmbeddedReactNativeDevTools',
    (event, params: ReactNativeDevToolsEmbeddedReloadParams) =>
      reactNativeDevToolsService.reloadEmbeddedReactNativeDevTools(
        event.sender,
        params,
      ),
  );
  ipcMain.handle(
    'mobilePreview:closeEmbeddedReactNativeDevTools',
    (event, params: ReactNativeDevToolsEmbeddedCloseParams) =>
      reactNativeDevToolsService.closeEmbeddedReactNativeDevTools(
        event.sender,
        params,
      ),
  );
  ipcMain.on('mobilePreview:embeddedReactNativeDevToolsBringToFront', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    window?.focus();
  });

  mobilePreviewNativeLogService.onSession((event) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('mobilePreview:nativeLogSession', event);
      }
    });
  });
  mobilePreviewNativeLogService.onLog((event) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('mobilePreview:nativeLog', event);
      }
    });
  });

  const previousRunCommandStatuses = new Map<string, Map<string, string>>();

  // Subscribe to run command status changes and forward to renderer
  runCommandService.onStatusChange((taskId, status) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(
          'project:commands:run:statusChange',
          taskId,
          status,
        );
      }
    });

    const previousByCommand =
      previousRunCommandStatuses.get(taskId) ?? new Map<string, string>();
    const nextByCommand = new Map<string, string>();

    for (const commandStatus of status.commands) {
      nextByCommand.set(commandStatus.id, commandStatus.status);

      const previousStatus = previousByCommand.get(commandStatus.id);
      const hasExited =
        previousStatus === 'running' &&
        (commandStatus.status === 'stopped' ||
          commandStatus.status === 'errored');

      if (!hasExited) {
        continue;
      }

      const isAnyWindowFocused = BrowserWindow.getAllWindows().some(
        (win) => !win.isDestroyed() && win.isFocused(),
      );
      if (isAnyWindowFocused) {
        continue;
      }

      const rootProjectId = parseProjectRootRunId(taskId);
      void (
        rootProjectId
          ? ProjectRepository.findById(rootProjectId).then((project) => ({
              label: `${project?.name ?? 'Project'} (project root)`,
            }))
          : TaskRepository.findById(taskId).then((task) => ({
              label: `Task "${task?.name || 'Unknown'}"`,
            }))
      ).then(({ label }) => {
        const mainWindow = BrowserWindow.getAllWindows()[0] ?? null;
        notificationService.notify({
          id: `${taskId}:run-command:${commandStatus.id}`,
          title:
            commandStatus.status === 'stopped'
              ? 'Run Command Finished'
              : 'Run Command Failed',
          body: `${label}: ${commandStatus.command}`,
          onClick: () => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
          },
        });
      });
    }

    if (nextByCommand.size === 0) {
      previousRunCommandStatuses.delete(taskId);
    } else {
      previousRunCommandStatuses.set(taskId, nextByCommand);
    }
  });

  runCommandService.onGroupAbort((event) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(RUN_COMMAND_GROUP_ABORT_CHANNEL, event);
      }
    });
  });

  runCommandService.onLog((taskId, runCommandId, stream, text, generation) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(
          'project:commands:run:log',
          taskId,
          runCommandId,
          stream,
          text,
          generation,
        );
      }
    });
  });

  // Interactive terminal (project panel)
  ipcMain.handle(
    'project:terminal:ensure',
    (
      _,
      params: { sessionId: string; cwd: string; cols: number; rows: number },
    ) => {
      dbg.ipc('project:terminal:ensure %s', params.sessionId);
      return terminalService.ensureSession(params);
    },
  );

  ipcMain.handle(
    'project:terminal:write',
    (_, params: { sessionId: string; data: string }) => {
      terminalService.write(params);
    },
  );

  ipcMain.handle('project:terminal:clear', (_, sessionId: string) => {
    return terminalService.clear(sessionId);
  });

  ipcMain.handle(
    'project:terminal:resize',
    (_, params: { sessionId: string; cols: number; rows: number }) => {
      terminalService.resize(params);
    },
  );

  ipcMain.handle('project:terminal:close', (_, sessionId: string) => {
    dbg.ipc('project:terminal:close %s', sessionId);
    terminalService.close(sessionId);
  });

  terminalService.onData((event) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(TERMINAL_DATA_CHANNEL, event);
      }
    });
  });

  terminalService.onExit((event) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(TERMINAL_EXIT_CHANNEL, event);
      }
    });
  });

  // Global Prompt
  ipcMain.handle('globalPrompt:respond', (_, response: GlobalPromptResponse) =>
    handlePromptResponse(response),
  );

  // Task Summaries
  ipcMain.handle('tasks:summary:get', async (_, taskId: string) => {
    dbg.ipc('tasks:summary:get %s', taskId);
    return TaskSummaryRepository.findByTaskId(taskId);
  });

  ipcMain.handle('tasks:summary:generate', async (_, taskId: string) => {
    dbg.ipc('tasks:summary:generate %s', taskId);

    // Get the task to access diff root info.
    const task = await TaskRepository.findById(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    const project = task.worktreePath
      ? null
      : await ProjectRepository.findById(task.projectId);
    const diffRootPath = task.worktreePath ?? project?.path;
    if (!diffRootPath) {
      throw new Error(`Task ${taskId} does not have a diff root`);
    }

    const startCommitHash =
      task.startCommitHash ?? (await getCurrentCommitHash(diffRootPath));
    const sourceBranch = task.worktreePath ? task.sourceBranch : null;

    // Get current commit hash in the diff root.
    const currentCommitHash = await getCurrentCommitHash(diffRootPath);

    // Check if we already have a summary for this commit
    const existingSummary = await TaskSummaryRepository.findByTaskAndCommit(
      taskId,
      currentCommitHash,
    );
    if (existingSummary) {
      dbg.ipc('Found existing summary for commit %s', currentCommitHash);
      return existingSummary;
    }

    // Get the worktree diff (file list and status)
    const diff = await getWorktreeDiff(
      diffRootPath,
      startCommitHash,
      sourceBranch,
    );
    dbg.ipc('Got diff with %d files', diff.files.length);

    // Get the unified diff content for AI analysis
    const unifiedDiff = await getWorktreeUnifiedDiff(
      diffRootPath,
      startCommitHash,
      sourceBranch,
    );
    dbg.ipc('Got unified diff, length: %d', unifiedDiff.length);

    // Build file list with diff content for the summary generator
    const filesWithDiff = diff.files.map((f) => ({
      path: f.path,
      status: f.status,
      // Extract the relevant portion of the unified diff for this file
      // The unified diff format starts file sections with "diff --git a/path b/path"
      diff: extractFileDiff(unifiedDiff, f.path),
    }));

    // Generate the summary using Claude
    const generated = await generateSummary(filesWithDiff, task.prompt);
    dbg.ipc(
      'Generated summary with %d annotations',
      generated.annotations.length,
    );

    // Store and return the summary
    const summary = await TaskSummaryRepository.create({
      taskId,
      commitHash: currentCommitHash,
      summary: generated.summary,
      annotations: generated.annotations,
    });

    dbg.ipc('Created new summary for task %s', taskId);
    return summary;
  });

  // MCP Templates
  ipcMain.handle('mcpTemplates:findAll', () => McpTemplateRepository.findAll());
  ipcMain.handle('mcpTemplates:findById', (_, id: string) =>
    McpTemplateRepository.findById(id),
  );
  ipcMain.handle('mcpTemplates:create', (_, data: NewMcpServerTemplate) =>
    McpTemplateRepository.create(data),
  );
  ipcMain.handle(
    'mcpTemplates:update',
    (_, id: string, data: UpdateMcpServerTemplate) =>
      McpTemplateRepository.update(id, data),
  );
  ipcMain.handle('mcpTemplates:delete', (_, id: string) =>
    McpTemplateRepository.delete(id),
  );
  ipcMain.handle('mcpTemplates:getPresets', () => MCP_PRESETS);
  ipcMain.handle('mcpTemplates:getEnabledForProject', (_, projectId: string) =>
    getEnabledTemplatesForProject(projectId),
  );

  // Project MCP Overrides
  ipcMain.handle(
    'projectMcpOverrides:findByProjectId',
    (_, projectId: string) => {
      dbg.ipc('projectMcpOverrides:findByProjectId %s', projectId);
      return ProjectMcpOverrideRepository.findByProjectId(projectId);
    },
  );
  ipcMain.handle(
    'projectMcpOverrides:upsert',
    async (_, data: NewProjectMcpOverride) => {
      dbg.ipc('projectMcpOverrides:upsert %o', data);
      const result = await ProjectMcpOverrideRepository.upsert(data);
      dbg.ipc('projectMcpOverrides:upsert result %o', result);
      return result;
    },
  );
  ipcMain.handle(
    'projectMcpOverrides:delete',
    async (_, projectId: string, mcpTemplateId: string) => {
      dbg.ipc(
        'projectMcpOverrides:delete projectId=%s, mcpTemplateId=%s',
        projectId,
        mcpTemplateId,
      );
      await ProjectMcpOverrideRepository.delete(projectId, mcpTemplateId);
      dbg.ipc('projectMcpOverrides:delete completed');
    },
  );

  // Unified MCP servers
  ipcMain.handle(
    'unifiedMcp:getServers',
    async (_, projectId: string, projectPath: string) => {
      dbg.ipc(
        'unifiedMcp:getServers projectId=%s, projectPath=%s',
        projectId,
        projectPath,
      );
      const result = await getUnifiedMcpServers(projectId, projectPath);
      dbg.ipc('unifiedMcp:getServers result count=%d', result.length);
      return result;
    },
  );

  ipcMain.handle(
    'unifiedMcp:activate',
    async (_, projectPath: string, name: string, command: string) => {
      dbg.ipc('unifiedMcp:activate path=%s, name=%s', projectPath, name);
      await activateMcpServer(projectPath, name, command);
      dbg.ipc('unifiedMcp:activate completed');
    },
  );

  ipcMain.handle(
    'unifiedMcp:deactivate',
    async (_, projectPath: string, name: string) => {
      dbg.ipc('unifiedMcp:deactivate path=%s, name=%s', projectPath, name);
      await deactivateMcpServer(projectPath, name);
      dbg.ipc('unifiedMcp:deactivate completed');
    },
  );

  ipcMain.handle(
    'unifiedMcp:substituteVariables',
    async (
      _,
      commandTemplate: string,
      userVariables: Record<string, string>,
      context: {
        projectPath: string;
        projectName: string;
        branchName: string;
        mainRepoPath: string;
      },
    ) => {
      dbg.ipc('unifiedMcp:substituteVariables template=%s', commandTemplate);
      return substituteVariables(commandTemplate, userVariables, context);
    },
  );

  // Global MCP Lifecycle
  ipcMain.handle('globalMcp:findAll', () => getAllGlobalMcpServers());
  ipcMain.handle('globalMcp:findById', (_, id: string) =>
    getGlobalMcpServer(id),
  );
  ipcMain.handle('globalMcp:create', (_, data: NewGlobalMcpServer) =>
    createGlobalMcpServer(data),
  );
  ipcMain.handle(
    'globalMcp:update',
    (_, id: string, data: UpdateGlobalMcpServer) =>
      updateGlobalMcpServer(id, data),
  );
  ipcMain.handle(
    'globalMcp:enable',
    (_, id: string, backends: AgentBackendType[]) =>
      enableGlobalMcpServer(id, backends),
  );
  ipcMain.handle(
    'globalMcp:disable',
    (_, id: string, backends: AgentBackendType[]) =>
      disableGlobalMcpServer(id, backends),
  );
  ipcMain.handle('globalMcp:uninstall', (_, id: string) =>
    uninstallGlobalMcpServer(id),
  );
  ipcMain.handle('globalMcp:discover', () => discoverUnmanagedMcpEntries());
  ipcMain.handle(
    'globalMcp:import',
    (_, entry: DiscoveredMcpVariant, backends: AgentBackendType[]) =>
      importMcpEntry(entry, backends),
  );

  // Claude Projects Cleanup
  ipcMain.handle('claudeProjects:findNonExistent', async () => {
    dbg.ipc('claudeProjects:findNonExistent');
    const claudeJsonPath = path.join(os.homedir(), '.claude.json');
    const claudeProjectsDir = path.join(os.homedir(), '.claude', 'projects');

    const nonExistentProjects: Array<{
      path: string;
      folderName: string;
      source: 'json' | 'folder' | 'both';
    }> = [];

    // Track which paths we've seen
    const pathsFromJson = new Set<string>();
    const pathsFromFolders = new Set<string>();

    // 1. Read ~/.claude.json
    let claudeJsonContent = '';
    try {
      claudeJsonContent = await fs.readFile(claudeJsonPath, 'utf-8');
      const claudeJson = JSON.parse(claudeJsonContent) as {
        projects?: Record<string, unknown>;
      };

      if (claudeJson.projects) {
        for (const projectPath of Object.keys(claudeJson.projects)) {
          const exists = await pathExists(projectPath);
          if (!exists) {
            pathsFromJson.add(projectPath);
          }
        }
      }
    } catch (error) {
      dbg.ipc('Error reading ~/.claude.json: %O', error);
      // File doesn't exist or can't be parsed - that's ok
    }

    // 2. Read ~/.claude/projects/ folders
    try {
      const folders = await fs.readdir(claudeProjectsDir);
      for (const folderName of folders) {
        // Decode folder name back to path
        // Folder names are like: -Users-plin--idling
        // Which decodes to: /Users/plin/.idling
        const decodedPath = folderName
          .replace(/^-/, '/') // Leading - becomes /
          .replace(/--/g, '/.') // -- becomes /.
          .replace(/-/g, '/'); // Single - becomes /

        const exists = await pathExists(decodedPath);
        if (!exists) {
          pathsFromFolders.add(decodedPath);
        }
      }
    } catch (error) {
      dbg.ipc('Error reading ~/.claude/projects/: %O', error);
      // Directory doesn't exist - that's ok
    }

    // 3. Combine results
    const allPaths = new Set([...pathsFromJson, ...pathsFromFolders]);
    for (const projectPath of allPaths) {
      const inJson = pathsFromJson.has(projectPath);
      const inFolder = pathsFromFolders.has(projectPath);
      const source = inJson && inFolder ? 'both' : inJson ? 'json' : 'folder';

      // Encode path to folder name for deletion
      const folderName = projectPath
        .replace(/^\//g, '-') // Leading / becomes -
        .replace(/\/\./g, '--') // /. becomes --
        .replace(/\//g, '-'); // / becomes -

      nonExistentProjects.push({ path: projectPath, folderName, source });
    }

    // Sort by path for consistent display
    nonExistentProjects.sort((a, b) => a.path.localeCompare(b.path));

    // Compute content hash for safety check
    const contentHash = crypto
      .createHash('md5')
      .update(claudeJsonContent)
      .digest('hex');

    dbg.ipc(
      'claudeProjects:findNonExistent found %d projects',
      nonExistentProjects.length,
    );
    return { projects: nonExistentProjects, contentHash };
  });

  ipcMain.handle(
    'claudeProjects:cleanup',
    async (
      _,
      params: {
        paths: string[];
        contentHash: string;
      },
    ) => {
      dbg.ipc('claudeProjects:cleanup paths=%o', params.paths);
      const claudeJsonPath = path.join(os.homedir(), '.claude.json');
      const claudeProjectsDir = path.join(os.homedir(), '.claude', 'projects');

      let removedCount = 0;

      // 1. Re-read and verify ~/.claude.json hasn't changed
      let claudeJsonContent = '';
      let claudeJson: { projects?: Record<string, unknown> } = {};
      try {
        claudeJsonContent = await fs.readFile(claudeJsonPath, 'utf-8');
        const currentHash = crypto
          .createHash('md5')
          .update(claudeJsonContent)
          .digest('hex');

        if (currentHash !== params.contentHash) {
          return {
            success: false,
            removedCount: 0,
            error:
              'The claude.json file was modified since scanning. Please scan again.',
          };
        }

        claudeJson = JSON.parse(claudeJsonContent);
      } catch (error) {
        dbg.ipc('Error reading ~/.claude.json: %O', error);
        // If file doesn't exist, we can still clean up folders
      }

      // 2. Remove from ~/.claude.json
      if (claudeJson.projects) {
        for (const projectPath of params.paths) {
          if (projectPath in claudeJson.projects) {
            delete claudeJson.projects[projectPath];
            removedCount++;
          }
        }

        // Write back
        try {
          await fs.writeFile(
            claudeJsonPath,
            JSON.stringify(claudeJson, null, 2),
            'utf-8',
          );
        } catch (error) {
          dbg.ipc('Error writing ~/.claude.json: %O', error);
          return {
            success: false,
            removedCount,
            error: 'Failed to write claude.json',
          };
        }
      }

      // 3. Remove folders from ~/.claude/projects/
      for (const projectPath of params.paths) {
        const folderName = projectPath
          .replace(/^\//g, '-')
          .replace(/\/\./g, '--')
          .replace(/\//g, '-');

        const folderPath = path.join(claudeProjectsDir, folderName);
        try {
          await fs.rm(folderPath, { recursive: true, force: true });
          dbg.ipc('Removed folder: %s', folderPath);
        } catch (error) {
          dbg.ipc('Error removing folder %s: %O', folderPath, error);
          // Continue with other folders
        }
      }

      dbg.ipc('claudeProjects:cleanup removed %d projects', removedCount);
      return { success: true, removedCount };
    },
  );

  // Unused worktrees maintenance
  ipcMain.handle('unusedWorktrees:scan', async () => {
    dbg.ipc('unusedWorktrees:scan');
    const result = await scanUnusedWorktrees();
    dbg.ipc(
      'unusedWorktrees:scan found %d unused of %d worktrees',
      result.worktrees.length,
      result.totalWorktrees,
    );
    return result;
  });

  ipcMain.handle(
    'unusedWorktrees:cleanup',
    async (_, params: { paths: string[] }) => {
      dbg.ipc('unusedWorktrees:cleanup paths=%o', params.paths);
      const { updatedTasks, ...result } = await cleanupUnusedWorktrees(
        params.paths,
      );
      // Cleanup clears worktreePath/branchName on completed tasks; without an
      // emit the renderer keeps serving a task row pointing at a deleted
      // directory until the app restarts.
      for (const task of updatedTasks) emitTaskUpsert(task);
      dbg.ipc(
        'unusedWorktrees:cleanup removed=%d failed=%d skipped=%d',
        result.removed.length,
        result.failed.length,
        result.skipped.length,
      );
      return result;
    },
  );

  // Completion
  ipcMain.handle(
    'completion:complete',
    (
      _,
      params: {
        prompt: string;
        suffix?: string;
        projectId?: string;
        contextBeforePrompt?: string;
      },
    ) => {
      dbg.ipc('completion:complete (prompt length: %d)', params.prompt.length);
      return completeText(params);
    },
  );
  // Validates the current completion settings by making a real FIM request.
  // Called after saving settings to verify the API key and model work.
  // Returns { success, error? } with user-friendly messages for common HTTP errors (401, 403, 429).
  ipcMain.handle('completion:test', async () => {
    dbg.ipc('completion:test');
    const result = await testCompletion();
    dbg.ipc('completion:test result: %o', result);
    return result;
  });
  ipcMain.handle(
    'completion:saveSettings',
    async (
      _,
      params: {
        enabled: boolean;
        apiKey: string;
        model: string;
        serverUrl: string;
      },
    ) => {
      dbg.ipc(
        'completion:saveSettings enabled=%s model=%s serverUrl=%s hasNewApiKey=%s',
        params.enabled,
        params.model,
        params.serverUrl || '(default)',
        !!params.apiKey,
      );

      let encryptedApiKey: string;
      if (params.apiKey) {
        // New key provided — encrypt it
        const { encryptionService } =
          await import('../services/encryption-service');
        encryptedApiKey = encryptionService.encrypt(params.apiKey);
      } else {
        // No new key — preserve existing
        const existing = await SettingsRepository.get('completion');
        encryptedApiKey = existing.apiKey;
      }

      await SettingsRepository.set('completion', {
        enabled: params.enabled,
        apiKey: encryptedApiKey,
        model: params.model,
        serverUrl: params.serverUrl,
      });

      // Invalidate cached SDK client so next request uses new settings
      resetCompletionClient();
    },
  );
  ipcMain.handle(
    'completion:generateContext',
    async (_, params: { projectId: string }) => {
      dbg.ipc('completion:generateContext projectId=%s', params.projectId);
      const { generateCompletionContext } =
        await import('../services/completion-context-generation-service');
      return generateCompletionContext(params);
    },
  );

  ipcMain.handle('completion:getDailyUsage', async () => {
    dbg.ipc('completion:getDailyUsage');
    return getCompletionDailyUsage();
  });

  ipcMain.handle(
    'aiGeneration:saveSettings',
    async (
      _,
      params: {
        openAiApiKey: string;
        openAiImageGenerationEnabled: boolean;
        openAiImageModel: string;
        openAiLogoPromptContext: string;
      },
    ) => {
      dbg.ipc(
        'aiGeneration:saveSettings hasNewOpenAiKey=%s imageModel=%s',
        !!params.openAiApiKey,
        params.openAiImageModel,
      );

      const existing = await SettingsRepository.get('aiGeneration');
      let encryptedOpenAiApiKey: string;
      if (params.openAiApiKey) {
        const { encryptionService } =
          await import('../services/encryption-service');
        encryptedOpenAiApiKey = encryptionService.encrypt(params.openAiApiKey);
      } else {
        encryptedOpenAiApiKey = existing.openAiApiKey;
      }

      const openAiImageModel = params.openAiImageModel.trim() || 'gpt-image-2';
      if (!isOpenAiImageModel(openAiImageModel)) {
        throw new Error('OpenAI image model must be a GPT-image model');
      }

      await SettingsRepository.set('aiGeneration', {
        ...existing,
        openAiApiKey: encryptedOpenAiApiKey,
        openAiImageGenerationEnabled: params.openAiImageGenerationEnabled,
        openAiImageModel,
        openAiLogoPromptContext: params.openAiLogoPromptContext,
      });
    },
  );

  ipcMain.handle(
    'aiGeneration:saveBaseImage',
    async (_, params: { sourcePath: string }) => {
      dbg.ipc('aiGeneration:saveBaseImage %s', params.sourcePath);
      return redactAiGenerationSetting(
        await saveOpenAiBaseImage(params.sourcePath),
      );
    },
  );

  ipcMain.handle('aiGeneration:listBaseImages', async () => {
    dbg.ipc('aiGeneration:listBaseImages');
    return listOpenAiBaseImageOptions();
  });

  ipcMain.handle(
    'aiGeneration:setBaseImageSelection',
    async (_, params: { mode: 'builtin' | 'custom'; builtinId?: string }) => {
      dbg.ipc('aiGeneration:setBaseImageSelection %o', params);
      return redactAiGenerationSetting(
        await setOpenAiBaseImageSelection(params),
      );
    },
  );

  ipcMain.handle('aiGeneration:removeBaseImage', async () => {
    dbg.ipc('aiGeneration:removeBaseImage');
    return redactAiGenerationSetting(await removeOpenAiBaseImage());
  });

  // Project Todos
  ipcMain.handle('project-todos:list', (_, projectId: string) =>
    ProjectTodoRepository.findByProjectId(projectId),
  );

  ipcMain.handle('project-todos:count', (_, projectId: string) =>
    ProjectTodoRepository.countByProjectId(projectId),
  );

  ipcMain.handle(
    'project-todos:create',
    (_, data: { projectId: string; content: string }) => {
      dbg.ipc('project-todos:create %o', data);
      return ProjectTodoRepository.create(data);
    },
  );

  ipcMain.handle(
    'project-todos:update',
    (_, id: string, data: { content: string }) => {
      dbg.ipc('project-todos:update %s %o', id, data);
      return ProjectTodoRepository.update(id, data);
    },
  );

  ipcMain.handle('project-todos:delete', (_, id: string) => {
    dbg.ipc('project-todos:delete %s', id);
    return ProjectTodoRepository.delete(id);
  });

  ipcMain.handle(
    'project-todos:reorder',
    (_, projectId: string, orderedIds: string[]) => {
      dbg.ipc('project-todos:reorder %s %o', projectId, orderedIds);
      return ProjectTodoRepository.reorder(projectId, orderedIds);
    },
  );

  // Agent Management

  ipcMain.handle('agents:getAll', async () => {
    dbg.ipc('agents:getAll');
    return getAllManagedAgents();
  });

  ipcMain.handle('agents:getContent', async (_, agentPath: string) => {
    dbg.ipc('agents:getContent path=%s', agentPath);
    return getAgentContent({ agentPath });
  });

  ipcMain.handle(
    'agents:create',
    async (
      _,
      params: {
        enabledBackends: AgentBackendType[];
        name: string;
        description: string;
        content: string;
      },
    ) => {
      dbg.ipc('agents:create name=%s', params.name);
      return createAgent(params);
    },
  );

  ipcMain.handle(
    'agents:update',
    async (_, params: { agentPath: string; content: string }) => {
      dbg.ipc('agents:update path=%s', params.agentPath);
      return updateAgent(params);
    },
  );

  ipcMain.handle('agents:delete', async (_, agentPath: string) => {
    dbg.ipc('agents:delete path=%s', agentPath);
    return deleteAgent({ agentPath });
  });

  ipcMain.handle(
    'agents:disable',
    async (_, agentPath: string, backendType: AgentBackendType) => {
      dbg.ipc('agents:disable path=%s backend=%s', agentPath, backendType);
      return disableAgent({ agentPath, backendType });
    },
  );

  ipcMain.handle(
    'agents:enable',
    async (_, agentPath: string, backendType: AgentBackendType) => {
      dbg.ipc('agents:enable path=%s backend=%s', agentPath, backendType);
      return enableAgent({ agentPath, backendType });
    },
  );

  ipcMain.handle('agents:migrationPreview', async () => {
    dbg.ipc('agents:migrationPreview');
    return previewLegacyAgentMigration();
  });

  ipcMain.handle(
    'agents:migrationExecute',
    async (_, params: { itemIds: string[] }) => {
      dbg.ipc('agents:migrationExecute count=%d', params.itemIds.length);
      return executeLegacyAgentMigration({ itemIds: params.itemIds });
    },
  );

  // Skill Management

  // Step-aware skill resolution: look up backend + project path from task/step
  ipcMain.handle(
    'skills:getForStep',
    async (_, params: { taskId: string; stepId?: string }) => {
      dbg.ipc('skills:getForStep %o', params);

      const { taskId, stepId } = params;

      const task = await TaskRepository.findById(taskId);
      if (!task) return [];

      const project = await ProjectRepository.findById(task.projectId);

      // Resolve backend from the step, falling back to the `agent` role of the
      // project's pinned or active model profile.
      // Only trust step backend when the step belongs to this task.
      let stepBackend: AgentBackendType | undefined;
      if (stepId) {
        const step = await TaskStepRepository.findById(stepId);
        if (step?.taskId === taskId && step.agentBackend) {
          stepBackend = step.agentBackend;
        }
      }

      const backendType: AgentBackendType =
        stepBackend ?? (await resolveProjectAgentBackend(task.projectId));

      // Resolve project path (prefer worktree path, fall back to project path)
      const projectPath = task.worktreePath ?? project?.path;

      const allSkills = await getAllManagedSkills({ backendType, projectPath });
      return allSkills
        .filter((s) => s.enabledBackends[backendType] === true)
        .map(({ name, description, source, pluginName, skillPath }) => ({
          name,
          description,
          source,
          pluginName,
          skillPath,
        }));
    },
  );

  ipcMain.handle(
    'skills:getAll',
    async (_, backendType: AgentBackendType, projectPath?: string) => {
      dbg.ipc('skills:getAll backend=%s project=%s', backendType, projectPath);
      return getAllManagedSkills({ backendType, projectPath });
    },
  );

  ipcMain.handle('skills:getAllUnified', async (_, projectPath?: string) => {
    dbg.ipc('skills:getAllUnified project=%s', projectPath);
    return getAllManagedSkillsUnified({ projectPath });
  });

  ipcMain.handle('skills:getContent', async (_, skillPath: string) => {
    dbg.ipc('skills:getContent path=%s', skillPath);
    return getSkillContent({ skillPath });
  });

  ipcMain.handle(
    'skills:create',
    async (
      _,
      params: {
        enabledBackends: AgentBackendType[];
        scope: 'user' | 'project';
        projectPath?: string;
        name: string;
        description: string;
        content: string;
      },
    ) => {
      dbg.ipc('skills:create name=%s scope=%s', params.name, params.scope);
      return createSkill(params);
    },
  );

  ipcMain.handle(
    'skills:update',
    async (
      _,
      params: {
        skillPath: string;
        backendType: AgentBackendType;
        name?: string;
        description?: string;
        content?: string;
      },
    ) => {
      dbg.ipc(
        'skills:update path=%s backend=%s',
        params.skillPath,
        params.backendType,
      );
      return updateSkill(params);
    },
  );

  ipcMain.handle(
    'skills:delete',
    async (_, skillPath: string, backendType: AgentBackendType) => {
      dbg.ipc('skills:delete path=%s backend=%s', skillPath, backendType);
      return deleteSkill({ skillPath, backendType });
    },
  );

  ipcMain.handle(
    'skills:disable',
    async (_, skillPath: string, backendType: AgentBackendType) => {
      dbg.ipc('skills:disable path=%s backend=%s', skillPath, backendType);
      return disableSkill({ skillPath, backendType });
    },
  );

  ipcMain.handle(
    'skills:enable',
    async (_, skillPath: string, backendType: AgentBackendType) => {
      dbg.ipc('skills:enable path=%s backend=%s', skillPath, backendType);
      return enableSkill({ skillPath, backendType });
    },
  );

  ipcMain.handle('skills:migrationPreview', async () => {
    dbg.ipc('skills:migrationPreview');
    return previewLegacySkillMigration();
  });

  ipcMain.handle(
    'skills:migrationExecute',
    async (_, params: { itemIds: string[] }) => {
      dbg.ipc('skills:migrationExecute count=%d', params.itemIds.length);
      return executeLegacySkillMigration({ itemIds: params.itemIds });
    },
  );

  // --- Skills registry (skills.sh) ---

  ipcMain.handle('skills:registrySearch', async (_, query: string) => {
    dbg.ipc('skills:registrySearch query=%s', query);
    return searchRegistry({ query });
  });

  ipcMain.handle(
    'skills:registryFetchContent',
    async (_, source: string, skillId: string) => {
      dbg.ipc(
        'skills:registryFetchContent source=%s skillId=%s',
        source,
        skillId,
      );
      return fetchRegistrySkillContent({ source, skillId });
    },
  );

  ipcMain.handle(
    'skills:registryInstall',
    async (
      _,
      params: {
        source: string;
        skillId: string;
        enabledBackends: AgentBackendType[];
      },
    ) => {
      dbg.ipc(
        'skills:registryInstall source=%s skill=%s',
        params.source,
        params.skillId,
      );
      return installFromRegistry(params);
    },
  );

  ipcMain.handle(
    'skills:createWithAgent',
    async (
      _event,
      data: {
        prompt: string;
        enabledBackends: AgentBackendType[];
        mode: 'create' | 'improve';
        sourceSkillPath?: string;
        interactionMode?: InteractionMode | null;
        modelPreference?: string | null;
        agentBackend?: AgentBackendType | null;
      },
    ) => {
      const submittedAt = new Date().toISOString();
      // Runtime validation
      if (!data.prompt || typeof data.prompt !== 'string') {
        throw new Error('prompt is required');
      }
      assertValidSkillCreationInput(data);

      // Validate sourceSkillPath is under a known skill directory (symlink-safe)
      if (data.mode === 'improve' && data.sourceSkillPath) {
        await assertValidSourceSkillPath(data.sourceSkillPath);
      }

      const systemProject = await getOrCreateSystemProject();

      // Generate a task name
      const taskName = await generateTaskName(data.prompt, null, {
        feature: 'task-name',
        projectId: systemProject.id,
        taskId: null,
        stepId: null,
        projectName: systemProject.name,
      });

      // Create task in system project
      const task = await createTaskAndEmit({
        projectId: systemProject.id,
        type: 'skill-creation',
        name: taskName,
        prompt: data.prompt,
        updatedAt: new Date().toISOString(),
      });

      let workspacePath: string | undefined;

      try {
        // Create workspace
        workspacePath = await getSkillWorkspacePath(task.id);

        // For improve mode, copy existing skill into workspace
        if (data.mode === 'improve' && data.sourceSkillPath) {
          await fs.cp(data.sourceSkillPath, workspacePath, { recursive: true });
        }

        // Build the agent prompt
        const agentPrompt = buildSkillCreationPrompt({
          userPrompt: data.prompt,
          mode: data.mode,
          workspacePath,
        });

        // Create step with skill-creation meta
        const meta: SkillCreationStepMeta = {
          mode: data.mode,
          workspacePath,
          sourceSkillPath: data.sourceSkillPath,
          enabledBackends: data.enabledBackends,
        };

        const step = await StepService.create({
          taskId: task.id,
          name: 'Step 1',
          type: 'skill-creation',
          promptTemplate: agentPrompt,
          interactionMode: data.interactionMode ?? 'plan',
          modelPreference: data.modelPreference ?? null,
          agentBackend: data.agentBackend ?? 'claude-code',
          meta,
        });
        void workActivityService.recordTaskPrompt({
          stepId: step.id,
          prompt: buildTaskCreationActivityText({ prompt: data.prompt }),
          occurredAt: submittedAt,
        });

        // Auto-start
        startAgentForStep(step.id).catch((err) => {
          dbg.ipc(
            'Error auto-starting skill creation agent for step %s: %O',
            step.id,
            err,
          );
        });

        return task;
      } catch (err) {
        // Clean up on partial failure
        if (workspacePath) {
          await cleanupSkillWorkspace(workspacePath).catch(() => {});
        }
        await deleteTaskAndEmit(task).catch(() => {});
        throw err;
      }
    },
  );

  ipcMain.handle(
    'skills:publishFromWorkspace',
    async (
      _event,
      data: {
        stepId: string;
        workspacePath: string;
        enabledBackends: AgentBackendType[];
        mode: 'create' | 'improve';
        sourceSkillPath?: string;
      },
    ) => {
      // Runtime validation
      if (!data.stepId || typeof data.stepId !== 'string') {
        throw new Error('stepId is required');
      }
      if (!data.workspacePath || typeof data.workspacePath !== 'string') {
        throw new Error('workspacePath is required');
      }
      assertValidSkillCreationInput(data);

      // Validate workspace path is under the expected directory (symlink-safe)
      await assertValidWorkspacePath(data.workspacePath);

      // Validate sourceSkillPath is under a known skill directory (symlink-safe)
      if (data.mode === 'improve' && data.sourceSkillPath) {
        await assertValidSourceSkillPath(data.sourceSkillPath);
      }

      // Verify step ownership: step must exist, be a skill-creation step,
      // and its stored workspacePath must match the provided one
      const step = await TaskStepRepository.findById(data.stepId);
      if (!step || step.type !== 'skill-creation') {
        throw new Error('Invalid stepId: must reference a skill-creation step');
      }
      if (!isSkillCreationStepMeta(step.meta)) {
        throw new Error(
          'Invalid step: missing or malformed skill-creation metadata',
        );
      }
      if (step.meta.workspacePath !== data.workspacePath) {
        throw new Error('workspacePath does not match the step metadata');
      }

      // Idempotency: if already published, return early
      if (step.meta.published) {
        dbg.ipc('Step %s already published, skipping', data.stepId);
        return [];
      }

      const entries = await fs.readdir(data.workspacePath, {
        withFileTypes: true,
      });

      // Collect skill directories: only subdirectories containing a SKILL.md
      const skillPaths: string[] = [];

      // Check if SKILL.md exists directly in workspace (improve mode)
      const hasDirectSkillMd = entries.some(
        (e) => e.name === 'SKILL.md' && !e.isDirectory(),
      );
      if (hasDirectSkillMd) {
        skillPaths.push(data.workspacePath);
      }

      // Check subdirectories for SKILL.md (in parallel)
      const subDirChecks = entries
        .filter(
          (entry) =>
            entry.isDirectory() &&
            !entry.name.startsWith('.') &&
            entry.name !== 'node_modules',
        )
        .map(async (entry) => {
          const subDir = path.join(data.workspacePath, entry.name);
          const hasSkillMd = await fs
            .access(path.join(subDir, 'SKILL.md'))
            .then(() => true)
            .catch(() => false);
          return hasSkillMd ? subDir : null;
        });
      const subDirResults = await Promise.all(subDirChecks);
      for (const subDir of subDirResults) {
        if (subDir) skillPaths.push(subDir);
      }

      if (skillPaths.length === 0) {
        throw new Error(
          'No skill found in workspace. The agent may not have created a SKILL.md file.',
        );
      }

      const results = [];

      try {
        for (const skillDir of skillPaths) {
          const content = await getSkillContent({ skillPath: skillDir });

          if (data.mode === 'improve' && data.sourceSkillPath) {
            // Update existing skill in-place (use first enabled backend for context)
            const updated = await updateSkill({
              skillPath: data.sourceSkillPath,
              backendType: data.enabledBackends[0],
              name: content.name,
              description: content.description,
              content: content.content,
            });
            results.push(updated);
          } else {
            // Create new skill
            const created = await createSkill({
              enabledBackends: data.enabledBackends,
              scope: 'user',
              name: content.name,
              description: content.description,
              content: content.content,
            });
            results.push(created);
          }
        }

        // Mark step as published and completed
        await updateStepAndEmit(data.stepId, {
          status: 'completed',
          meta: {
            ...step.meta,
            published: true,
          },
        });

        // Mark the task as completed
        const completedTask =
          await taskRuntimeCleanupService.runProvisionalTransition(
            step.taskId,
            () =>
              TaskRepository.update(step.taskId, {
                status: 'completed',
                updatedAt: new Date().toISOString(),
              }),
            (task) => task.status === 'completed',
          );
        emitTaskUpsert(completedTask);
        // Cleanup workspace after successful publish
        await cleanupSkillWorkspace(data.workspacePath).catch((err) => {
          dbg.ipc(
            'Failed to cleanup skill workspace %s after publish: %O',
            data.workspacePath,
            err,
          );
        });
      } catch (err) {
        // On failure, preserve the workspace so the user can retry or recover
        dbg.ipc(
          'Publish failed for workspace %s, preserving for recovery: %O',
          data.workspacePath,
          err,
        );
        throw err;
      }

      return results;
    },
  );

  // Source Management

  ipcMain.handle('sources:list', async () => {
    dbg.ipc('sources:list');
    return listSources();
  });

  ipcMain.handle('sources:addGithub', async (_, payload: unknown) => {
    const params = validateAddGitHubSourceParams(payload);
    dbg.ipc('sources:addGithub url=%s', params.url);
    return addGitHubSource(params);
  });

  ipcMain.handle('sources:refresh', async (_, payload: unknown) => {
    const sourceId = assertNonEmptyString(payload, 'sourceId');
    dbg.ipc('sources:refresh sourceId=%s', sourceId);
    return refreshSource({ sourceId });
  });

  ipcMain.handle('sources:installItems', async (_, payload: unknown) => {
    const params = validateInstallSourceItemsParams(payload);
    dbg.ipc('sources:installItems count=%d', params.items.length);
    return installSourceItems(params);
  });

  ipcMain.handle('sources:updateInstall', async (_, payload: unknown) => {
    const params = validateUpdateSourceInstallParams(payload);
    dbg.ipc(
      'sources:updateInstall sourceId=%s installId=%s',
      params.sourceId,
      params.installId,
    );
    return updateSourceInstall(params);
  });

  ipcMain.handle('sources:remove', async (_, payload: unknown) => {
    const sourceId = assertNonEmptyString(payload, 'sourceId');
    dbg.ipc('sources:remove sourceId=%s', sourceId);
    return removeSource(sourceId);
  });

  // Feed
  ipcMain.handle('feed:getItems', async () => {
    return getFeedItems();
  });

  ipcMain.handle('feed:getTaskItems', async () => {
    return getTaskFeedItems();
  });

  ipcMain.handle('feed:getPullRequestItems', async () => {
    return getPrFeedItems();
  });

  ipcMain.handle('feed:getNoteItems', async () => {
    return getNoteFeedItems();
  });

  ipcMain.handle('feed:getWorkItemItems', async () => {
    return getWorkItemFeedItems();
  });

  ipcMain.handle(
    'feed:createNote',
    async (_event, params: { content: string }) => {
      const content = validateFeedNoteContent(params.content);
      return createFeedNote({ content });
    },
  );

  ipcMain.handle(
    'feed:createWorkItemVerificationNote',
    async (_event, params: CreateWorkItemVerificationNoteParams) => {
      const validatedParams =
        validateCreateWorkItemVerificationNoteParams(params);
      const content = await generateWorkItemVerificationNote(validatedParams);
      if (!content) {
        throw new Error('Failed to generate verification note');
      }

      return createFeedNote({ content: validateFeedNoteContent(content) });
    },
  );

  ipcMain.handle(
    'feed:updateNote',
    async (
      _event,
      params: {
        id: string;
        content?: string;
        completedAt?: string | null;
      },
    ) => {
      const id = validateFeedNoteId(params.id);
      const content =
        params.content === undefined
          ? undefined
          : validateFeedNoteBlockNoteContent(params.content);
      const completedAt = validateFeedNoteCompletedAt(params.completedAt);
      return updateFeedNote({ id, content, completedAt });
    },
  );

  ipcMain.handle('feed:deleteNote', async (_event, params: { id: string }) => {
    const id = validateFeedNoteId(params.id);
    return deleteFeedNote({ id });
  });

  ipcMain.handle(
    'pr-snapshots:record',
    async (
      _event,
      params: {
        projectId: string;
        pullRequestId: number;
        providerId: string;
        repoProjectId: string;
        repoId: string;
      },
    ) => {
      const { getPullRequestActivityMetadata } =
        await import('../services/azure-devops-service');
      const { PrViewSnapshotRepository } =
        await import('../database/repositories/pr-view-snapshots');

      const metadata = await getPullRequestActivityMetadata({
        providerId: params.providerId,
        projectId: params.repoProjectId,
        repoId: params.repoId,
        pullRequestId: params.pullRequestId,
      });

      await PrViewSnapshotRepository.upsert({
        projectId: params.projectId,
        pullRequestId: String(params.pullRequestId),
        lastCommitDate: metadata.lastCommitDate,
        lastThreadActivityDate: metadata.lastThreadActivityDate,
        activeThreadCount: metadata.activeThreadCount,
      });
    },
  );

  // ─── Notifications ────────────────────────────────────────────────

  ipcMain.handle('notifications:list', async () => {
    const rows = await NotificationRepository.findAll();
    return rows.map((row) => ({
      ...row,
      read: row.read === 1,
      meta: safeJsonParse(row.meta),
    }));
  });

  ipcMain.handle('notifications:getDesktopStatus', async () => ({
    supported: Notification.isSupported(),
    canOpenSettings:
      process.platform === 'darwin' || process.platform === 'win32',
  }));

  ipcMain.handle('notifications:openSystemSettings', async () => {
    if (process.platform === 'darwin') {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.notifications',
      );
      return true;
    }

    if (process.platform === 'win32') {
      await shell.openExternal('ms-settings:notifications');
      return true;
    }

    return false;
  });

  ipcMain.handle('notifications:markRead', async (_, id: string | 'all') => {
    if (id === 'all') {
      await NotificationRepository.markAllAsRead();
    } else {
      await NotificationRepository.markAsRead(id);
    }
  });

  ipcMain.handle('notifications:delete', async (_, id: string) => {
    await NotificationRepository.deleteById(id);
  });

  // ─── Tracked Pipelines ────────────────────────────────────────────

  ipcMain.handle('tracked-pipelines:list', async (_, projectId: string) => {
    const rows = await TrackedPipelineRepository.findByProject(projectId);
    return rows.map((row) => ({
      ...row,
      enabled: row.enabled === 1,
      visible: row.visible === 1,
    }));
  });

  ipcMain.handle('tracked-pipelines:listAll', async () => {
    const rows = await TrackedPipelineRepository.findAll();
    return rows.map((row) => ({
      ...row,
      enabled: row.enabled === 1,
      visible: row.visible === 1,
    }));
  });

  ipcMain.handle(
    'tracked-pipelines:toggle',
    async (_, id: string, enabled: boolean) => {
      await TrackedPipelineRepository.toggleEnabled(id, enabled);
    },
  );

  ipcMain.handle(
    'tracked-pipelines:toggleVisible',
    async (_, id: string, visible: boolean) => {
      await TrackedPipelineRepository.toggleVisible(id, visible);
    },
  );

  ipcMain.handle(
    'tracked-pipelines:reorder',
    async (_, projectId: string, orderedIds: string[]) => {
      await TrackedPipelineRepository.reorder(projectId, orderedIds);
    },
  );

  ipcMain.handle('tracked-pipelines:discover', async (_, projectId: string) => {
    const rows = await pipelineTrackingService.discoverPipelines(projectId);
    return rows.map((row) => ({
      ...row,
      enabled: row.enabled === 1,
      visible: row.visible === 1,
    }));
  });

  // ─── App ─────────────────────────────────────────────────────────

  ipcMain.handle('app:getIsPreviewMode', () => {
    return !!process.env.JC_PREVIEW;
  });

  // The renderer's localStorage boot guard has blocked writes. Only the main
  // process can say whether the previous instance was still alive — record the
  // correlation while it is still true.
  ipcMain.handle('app:reportLocalStorageBootBlocked', () => {
    recordBootGuardBlocked();
    return getLocalStorageDiagnosticsLogPath();
  });

  ipcMain.handle(
    'app:getReloadUpdateInfo',
    async (_event, params: { builtCommitHash?: string }) => {
      const projectRoot = app.getAppPath();
      const builtCommitHash = params.builtCommitHash?.trim();
      if (!builtCommitHash) {
        return { commitCount: 0, latestCommitHash: null };
      }

      await runGit(['fetch', '--quiet'], projectRoot, {
        timeoutMs: 10000,
      }).catch((error) => {
        dbg.ipc('app:getReloadUpdateInfo git fetch failed: %s', error.message);
      });

      const builtCommit = await runGit(
        ['rev-parse', '--verify', `${builtCommitHash}^{commit}`],
        projectRoot,
      );
      const localCommit = await runGit(['rev-parse', 'HEAD'], projectRoot);
      const upstreamCommit = await runGit(
        ['rev-parse', '--verify', '@{upstream}^{commit}'],
        projectRoot,
      ).catch(() => null);
      const availableCommits = upstreamCommit
        ? [localCommit, upstreamCommit]
        : [localCommit];

      const latestCommit = (
        await Promise.all(
          availableCommits.map(async (commit) => ({
            commit,
            date: await getCommitDate(commit, projectRoot),
          })),
        )
      ).sort((a, b) => b.date - a.date)[0].commit;

      const countText = await runGit(
        ['rev-list', '--count', `^${builtCommit}`, ...availableCommits],
        projectRoot,
      );

      return {
        commitCount: Number(countText) || 0,
        latestCommitHash: latestCommit.slice(0, 7),
      };
    },
  );

  ipcMain.handle('app:reloadPreview', async (event) => {
    if (previewReloadInProgress) {
      return;
    }

    previewReloadInProgress = true;
    const projectRoot = app.getAppPath();
    const sendReloadProgress = (progress: {
      step:
        | 'stopping-commands'
        | 'pulling'
        | 'building'
        | 'launching'
        | 'restarting';
      label: string;
      detail?: string;
    }) => {
      event.sender.send('app:reloadPreviewProgress', progress);
    };

    try {
      dbg.ipc(
        'app:reloadPreview — stopping active agents and running commands',
      );
      sendReloadProgress({
        step: 'stopping-commands',
        label: 'Stopping agents and commands',
        detail: 'Waiting for active sessions and project commands to stop',
      });
      await stopReloadPreviewActivities({
        stopAgents: (options) => agentService.stopAll(options),
        stopCommands: () => runCommandService.stopAllCommands(),
      });
      dbg.ipc('app:reloadPreview — active agents and commands stopped');

      dbg.ipc('app:reloadPreview — running git pull in %s', projectRoot);
      sendReloadProgress({
        step: 'pulling',
        label: 'Pulling latest changes',
        detail: 'git pull',
      });

      await runReloadPreviewCommand({
        command: 'git',
        args: ['pull'],
        cwd: projectRoot,
        label: 'Git pull',
        timeoutMs: PREVIEW_RELOAD_GIT_PULL_TIMEOUT_MS,
        onStdout: (data) => {
          dbg.ipc(
            'app:reloadPreview git pull stdout: %s',
            data.toString().trim(),
          );
        },
        onStderr: (data) => {
          dbg.ipc(
            'app:reloadPreview git pull stderr: %s',
            data.toString().trim(),
          );
        },
      });

      dbg.ipc('app:reloadPreview — running pnpm install in %s', projectRoot);
      sendReloadProgress({
        step: 'building',
        label: 'Installing and building',
        detail: 'pnpm install',
      });

      await runReloadPreviewCommand({
        command: 'pnpm',
        args: ['install'],
        cwd: projectRoot,
        label: 'pnpm install',
        timeoutMs: PREVIEW_RELOAD_INSTALL_TIMEOUT_MS,
        envOverrides: { CI: 'true' },
        onStdout: (data) => {
          dbg.ipc(
            'app:reloadPreview pnpm install stdout: %s',
            data.toString().trim(),
          );
        },
        onStderr: (data) => {
          dbg.ipc(
            'app:reloadPreview pnpm install stderr: %s',
            data.toString().trim(),
          );
        },
      });

      dbg.ipc('app:reloadPreview — running pnpm build in %s', projectRoot);
      sendReloadProgress({
        step: 'building',
        label: 'Installing and building',
        detail: 'pnpm build',
      });

      await runReloadPreviewCommand({
        command: 'pnpm',
        args: ['build'],
        cwd: projectRoot,
        label: 'pnpm build',
        timeoutMs: PREVIEW_RELOAD_BUILD_TIMEOUT_MS,
        onStdout: (data) => {
          dbg.ipc(
            'app:reloadPreview pnpm build stdout: %s',
            data.toString().trim(),
          );
        },
        onStderr: (data) => {
          dbg.ipc(
            'app:reloadPreview pnpm build stderr: %s',
            data.toString().trim(),
          );
        },
      });

      dbg.ipc(
        'app:reloadPreview — launching pnpm preview:skip-build in %s',
        projectRoot,
      );
      sendReloadProgress({
        step: 'launching',
        label: 'Launching preview',
        detail: 'pnpm preview:skip-build',
      });
      await orchestrateReloadedPreview({
        cwd: projectRoot,
        timeoutMs: 30_000,
        releaseSingleInstanceLock: () => app.releaseSingleInstanceLock(),
        reacquireSingleInstanceLock: () => app.requestSingleInstanceLock(),
        // Commit buffered localStorage (every persisted zustand store) before
        // the replacement boots and reads it. Best-effort: see the ordering
        // note on orchestrateReloadedPreview.
        flushStorage: () => session.defaultSession.flushStorageData(),
        onFlushError: (error) => {
          dbg.ipc(
            'app:reloadPreview — failed to flush storage before handoff: %s',
            error instanceof Error ? error.message : String(error),
          );
        },
        exitCurrentApp: () => {
          exitCurrentPreviewAfterReload({
            notifyRestarting: () => {
              sendReloadProgress({
                step: 'restarting',
                label: 'Restarting app',
                detail: 'New preview is ready',
              });
            },
            onNotificationError: (error) => {
              dbg.ipc(
                'app:reloadPreview — failed to send restarting progress: %s',
                error instanceof Error ? error.message : String(error),
              );
            },
            exitCurrentApp: () => app.exit(0),
          });
        },
      });
    } catch (error) {
      previewReloadInProgress = false;
      throw error;
    }
  });

  // ─── System ───────────────────────────────────────────────────────

  ipcMain.handle('system:getMemoryUsage', async (event) => {
    const mainMem = process.memoryUsage();
    const metrics = app.getAppMetrics();
    const mainMetric = metrics.find((metric) => metric.pid === process.pid);
    const rendererPid = event.sender.getOSProcessId();
    const rendererMetric = metrics.find((metric) => metric.pid === rendererPid);
    const rendererRssBytes =
      (rendererMetric?.memory?.workingSetSize ?? 0) * 1024;
    const rendererPrivateBytes =
      (rendererMetric?.memory?.privateBytes ?? 0) * 1024;
    const gpuMetric = metrics.find((metric) => metric.type === 'GPU');

    return {
      logicalCpuCount: os.cpus().length,
      totalRssBytes: mainMem.rss + rendererRssBytes,
      gpuCpuPercent: gpuMetric?.cpu?.percentCPUUsage ?? 0,
      mainProcess: {
        heapUsedBytes: mainMem.heapUsed,
        rssBytes: mainMem.rss,
        cpuPercent: mainMetric?.cpu?.percentCPUUsage ?? 0,
      },
      rendererProcess: {
        rssBytes: rendererRssBytes,
        privateBytes: rendererPrivateBytes,
        cpuPercent: rendererMetric?.cpu?.percentCPUUsage ?? 0,
      },
    };
  });

  // --- Pipeline detail & trigger handlers ---

  /** Validate that a string param is a non-empty string safe for URL path interpolation. */
  function assertStringId(
    value: unknown,
    name: string,
  ): asserts value is string {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`${name} must be a non-empty string`);
    }
    // Reject path traversal characters
    if (/[/\\]/.test(value)) {
      throw new Error(`${name} contains invalid characters`);
    }
  }

  /** Validate that a numeric param is a finite positive integer. */
  function assertPositiveInt(
    value: unknown,
    name: string,
  ): asserts value is number {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      !Number.isInteger(value)
    ) {
      throw new Error(`${name} must be a positive integer`);
    }
  }

  ipcMain.handle(
    'pipelines:listRuns',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        definitionId: number;
        kind: 'build' | 'release';
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.definitionId, 'definitionId');
      if (params.kind === 'build') {
        return listBuilds({
          providerId: params.providerId,
          projectId: params.azureProjectId,
          definitionId: params.definitionId,
        });
      }
      return listReleases({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        definitionId: params.definitionId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:getBuild',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        buildId: number;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.buildId, 'buildId');
      return getBuild({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        buildId: params.buildId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:getBuildTimeline',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        buildId: number;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.buildId, 'buildId');
      return getBuildTimeline({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        buildId: params.buildId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:getBuildLog',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        buildId: number;
        logId: number;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.buildId, 'buildId');
      assertPositiveInt(params.logId, 'logId');
      return getBuildLog({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        buildId: params.buildId,
        logId: params.logId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:getRelease',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        releaseId: number;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.releaseId, 'releaseId');
      return getRelease({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        releaseId: params.releaseId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:listBranches',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        repoId: string;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertStringId(params.repoId, 'repoId');
      return listBranches({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        repoId: params.repoId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:getDefinitionParams',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        definitionId: number;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.definitionId, 'definitionId');
      return getBuildDefinitionDetail({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        definitionId: params.definitionId,
      });
    },
  );

  ipcMain.handle(
    'pipelines:getYamlParameters',
    async (_, params: GetYamlParametersIpcParams) => {
      const { providerId, azureProjectId, repoId, yamlFilename, branch } =
        params;
      for (const [key, val] of Object.entries({
        providerId,
        azureProjectId,
        repoId,
        yamlFilename,
        branch,
      })) {
        if (!val || typeof val !== 'string') {
          throw new Error(`pipelines:getYamlParameters: ${key} is required`);
        }
      }
      return getYamlPipelineParameters({
        providerId,
        projectId: azureProjectId,
        repoId,
        yamlFilename,
        branch,
      });
    },
  );

  ipcMain.handle(
    'pipelines:queueBuild',
    async (_, params: QueueBuildIpcParams) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.definitionId, 'definitionId');
      if (
        typeof params.sourceBranch !== 'string' ||
        params.sourceBranch.length === 0
      ) {
        throw new Error('sourceBranch must be a non-empty string');
      }
      // Validate templateParameters keys/values to prevent injection
      if (params.templateParameters) {
        for (const [key, val] of Object.entries(params.templateParameters)) {
          if (typeof key !== 'string' || typeof val !== 'string') {
            throw new Error(
              'templateParameters must be Record<string, string>',
            );
          }
          if (!/^[\w\-.]+$/.test(key)) {
            throw new Error(
              `templateParameters key "${key}" contains invalid characters`,
            );
          }
        }
      }
      if (params.parameters) {
        for (const [key, val] of Object.entries(params.parameters)) {
          if (typeof key !== 'string' || typeof val !== 'string') {
            throw new Error('parameters must be Record<string, string>');
          }
        }
      }
      return queueBuild({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        definitionId: params.definitionId,
        sourceBranch: params.sourceBranch,
        parameters: params.parameters,
        templateParameters: params.templateParameters,
      });
    },
  );

  ipcMain.handle(
    'pipelines:createRelease',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        definitionId: number;
        description?: string;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.definitionId, 'definitionId');
      return createAzureRelease({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        definitionId: params.definitionId,
        description: params.description,
      });
    },
  );

  ipcMain.handle(
    'pipelines:cancelBuild',
    async (
      _,
      params: {
        providerId: string;
        azureProjectId: string;
        buildId: number;
      },
    ) => {
      assertStringId(params.providerId, 'providerId');
      assertStringId(params.azureProjectId, 'azureProjectId');
      assertPositiveInt(params.buildId, 'buildId');
      return cancelBuild({
        providerId: params.providerId,
        projectId: params.azureProjectId,
        buildId: params.buildId,
      });
    },
  );

  // Code folding (tree-sitter)
  ipcMain.handle(
    'codeFolding:getFoldRanges',
    async (_, content: string, language: string) => {
      const { computeFoldRanges } =
        await import('../services/tree-sitter-fold-service');
      return computeFoldRanges(content, language);
    },
  );
}

function safeJsonParse(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function validateFeedNoteId(id: string): string {
  if (typeof id !== 'string') {
    throw new Error('Invalid note id');
  }

  const trimmed = id.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    throw new Error('Invalid note id');
  }

  return trimmed;
}

function validateCreateWorkItemVerificationNoteParams(
  params: CreateWorkItemVerificationNoteParams,
): CreateWorkItemVerificationNoteParams {
  if (!params || typeof params !== 'object') {
    throw new Error('Invalid verification note params');
  }

  if (params.backend !== 'claude-code' && params.backend !== 'opencode') {
    throw new Error('Invalid agent backend');
  }

  if (typeof params.model !== 'string' || params.model.trim().length === 0) {
    throw new Error('Invalid model');
  }

  if (!Array.isArray(params.workItems) || params.workItems.length === 0) {
    throw new Error('At least one work item is required');
  }

  if (params.workItems.length > 20) {
    throw new Error('Too many work items selected');
  }

  return {
    backend: params.backend,
    model: params.model.trim(),
    projectAiSkillSlots: isAiSkillSlotsSetting(params.projectAiSkillSlots)
      ? params.projectAiSkillSlots
      : null,
    workItems: params.workItems.map((workItem) => ({
      id: Number(workItem.id),
      title: String(workItem.title ?? '').slice(0, 500),
      workItemType: String(workItem.workItemType ?? '').slice(0, 100),
      state: String(workItem.state ?? '').slice(0, 100),
      description: workItem.description?.slice(0, 8000),
      reproSteps: workItem.reproSteps?.slice(0, 8000),
    })),
    testCasesByWorkItem: Object.fromEntries(
      Object.entries(params.testCasesByWorkItem ?? {}).map(
        ([workItemId, testCases]) => [
          Number(workItemId),
          (Array.isArray(testCases) ? testCases : [])
            .slice(0, 20)
            .map((tc) => ({
              id: Number(tc.id),
              title: String(tc.title ?? '').slice(0, 500),
              steps: (tc.steps ?? []).slice(0, 30).map((step) => ({
                action: String(step.action ?? '').slice(0, 4000),
                expectedResult: String(step.expectedResult ?? '').slice(
                  0,
                  4000,
                ),
              })),
            })),
        ],
      ),
    ),
  };
}

function validateFeedNoteContent(content: string): string {
  if (typeof content !== 'string') {
    throw new Error('Invalid note content');
  }

  const trimmed = content.trim();
  if (trimmed.length === 0) {
    throw new Error('Note content cannot be empty');
  }

  if (trimmed.length > 4000) {
    throw new Error('Note content is too long');
  }

  return trimmed;
}

function validateFeedNoteBlockNoteContent(content: string): string {
  if (typeof content !== 'string') {
    throw new Error('Invalid note content');
  }

  if (content.length > 100_000) {
    throw new Error('Note content is too long');
  }

  const parsed = JSON.parse(content) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid note content');
  }

  return content;
}

function validateFeedNoteCompletedAt(
  completedAt: string | null | undefined,
): string | null | undefined {
  if (completedAt === undefined || completedAt === null) {
    return completedAt;
  }

  if (typeof completedAt !== 'string') {
    throw new Error('Invalid completedAt value');
  }

  const parsed = Date.parse(completedAt);
  if (Number.isNaN(parsed)) {
    throw new Error('Invalid completedAt value');
  }

  return new Date(parsed).toISOString();
}

// Helper: check if an editor is available
async function isEditorAvailable(
  editor: (typeof PRESET_EDITORS)[number],
): Promise<boolean> {
  try {
    await execAsync(`which ${editor.command}`);
    return true;
  } catch {
    // Fallback: check if app exists (macOS)
    const appPath = `/Applications/${editor.appName}.app`;
    return pathExists(appPath);
  }
}

// Helper: open directory/file in editor
// When folderContext is provided, it hints the editor to open the file
// in the window that has that folder open (e.g. worktree folder).
function openInEditor(
  dirPath: string,
  setting: EditorSetting,
  folderContext?: string,
): void {
  // Build args: when a folder context is provided and differs from the target,
  // pass the folder first so the editor targets the correct workspace window.
  const buildArgs = (targetPath: string): string[] => {
    if (folderContext && folderContext !== targetPath) {
      return [folderContext, targetPath];
    }
    return [targetPath];
  };

  if (setting.type === 'preset') {
    const editor = PRESET_EDITORS.find((e) => e.id === setting.id);
    if (editor) {
      spawn(editor.command, buildArgs(dirPath), {
        detached: true,
        stdio: 'ignore',
      }).unref();
    }
  } else if (setting.type === 'command') {
    spawn(setting.command, buildArgs(dirPath), {
      detached: true,
      stdio: 'ignore',
    }).unref();
  } else if (setting.type === 'app') {
    // macOS: open -a "App.app" /path [file]
    spawn('open', ['-a', setting.path, ...buildArgs(dirPath)], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  }
}

/**
 * Extracts the diff section for a specific file from a unified diff output.
 * Returns undefined if the file's diff section is not found.
 */
function extractFileDiff(
  unifiedDiff: string,
  filePath: string,
): string | undefined {
  // The unified diff format starts each file section with:
  // "diff --git a/path/to/file b/path/to/file"
  const fileMarker = `diff --git a/${filePath} b/${filePath}`;
  const startIndex = unifiedDiff.indexOf(fileMarker);

  if (startIndex === -1) {
    return undefined;
  }

  // Find the end of this file's diff section (start of next file or end of string)
  const nextFileIndex = unifiedDiff.indexOf('\ndiff --git ', startIndex + 1);
  const endIndex = nextFileIndex === -1 ? unifiedDiff.length : nextFileIndex;

  return unifiedDiff.slice(startIndex, endIndex).trim();
}
