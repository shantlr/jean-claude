import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import {
  hasPromptImagePlaceholder,
  removePromptImagePlaceholderLines,
} from '@shared/prompt-image-placeholders';
import type {
  MobilePlatform,
  MobilePreviewQuality,
} from '@shared/mobile-simulator-types';

import { clearMobileDevPaneStateForTask } from './mobile-dev-pane';
import { clearReviewCommentsForTask } from './review-comments';
import { clearTaskReviewDraftsForTask } from './task-review-comment-drafts';

// Discriminated union for right pane types
export type RightPane =
  | {
      type: 'filePreview';
      filePath: string;
      lineStart?: number;
      lineEnd?: number;
    }
  | {
      type: 'toolDiffPreview';
      filePath: string;
      oldString: string;
      newString: string;
    }
  | {
      type: 'settings';
    }
  | {
      type: 'debugMessages';
      scrollToEntryId?: string;
    }
  | {
      type: 'fileExplorer';
    }
  | {
      type: 'commandLogs';
      selectedCommandId: string | null;
    }
  | {
      type: 'mobileDev';
    };

export type ReviewMode = 'changes' | 'unstaged' | 'files' | 'commits';
export type AddStepPresetType = 'new-session' | 'continue' | 'review-changes';

interface AddStepDialogDraft {
  promptTemplate: string;
  presetType: AddStepPresetType;
}

interface DiffViewState {
  selectedFilePath: string | null;
  /** Folder paths the user has manually collapsed in the diff file tree */
  collapsedFolders: Set<string>;
  reviewMode: ReviewMode;
}

interface FileExplorerState {
  selectedFilePath: string | null;
  expandedDirs: Set<string>;
  hideUnchanged: boolean;
}

type TaskViewMode = 'diff' | 'pr' | undefined;

type LegacyMobilePreviewPane = { type: 'mobilePreview' };

function isLegacyMobilePreviewPane(
  pane: unknown,
): pane is LegacyMobilePreviewPane {
  return (
    typeof pane === 'object' &&
    pane !== null &&
    'type' in pane &&
    pane.type === 'mobilePreview'
  );
}

/**
 * A draft image persisted to `<worktreePath>/.jean-claude/tmp`.
 *
 * Only the file reference is kept in the store: base64 bytes would blow up the
 * localStorage budget (this is why `new-task-draft` strips its own images). The
 * tmp dir is already in `ignoredPaths`, so these files never reach the task diff
 * or a `stageAll` commit.
 */
export interface PrDraftImageRef {
  /** Matches the `jc-image://<token>` placeholder inside the description. */
  token: string;
  filePath: string;
  filename: string;
  mimeType: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
}

interface PrDraft {
  title?: string;
  description?: string;
  images?: PrDraftImageRef[];
}

export type PrDetailTab = 'overview' | 'files' | 'commits';

interface PrViewState {
  selectedFile: string | null;
  activeTab: PrDetailTab;
  selectedCommitId: string | null;
  selectedCommitFile: string | null;
}

type MobilePreviewVisibleDeviceIdsByPlatform = Record<
  MobilePlatform,
  string[] | null
>;

type MobilePreviewSelectedDevice = {
  platform: MobilePlatform;
  deviceId: string;
};

type MobilePreviewVisibleDeviceIdsUpdate =
  | MobilePreviewVisibleDeviceIdsByPlatform
  | ((
      current: MobilePreviewVisibleDeviceIdsByPlatform,
    ) => MobilePreviewVisibleDeviceIdsByPlatform);

const defaultPrViewState: PrViewState = {
  selectedFile: null,
  activeTab: 'overview',
  selectedCommitId: null,
  selectedCommitFile: null,
};

interface TaskState {
  rightPane: RightPane | null;
  activeView: TaskViewMode;
  diffView: DiffViewState;
  fileExplorer?: FileExplorerState;
  activeStepId: string | null;
  // PR workspaces keep an overview page that stays reachable after steps exist.
  // Selecting a step clears this flag; opening the overview sets it.
  showWorkspaceOverview?: boolean;
  prDraft?: PrDraft;
}

/**
 * Drop image placeholders from an Add Step prompt about to be persisted
 * without its images, taking each marker's own line with it. Line-local, so
 * every other byte the user typed survives a reload — the same contract as the
 * new-task draft store.
 */
function stripPersistedImagePlaceholders(prompt: string): string {
  if (!prompt || !hasPromptImagePlaceholder(prompt)) return prompt;
  return removePromptImagePlaceholderLines(prompt);
}

const defaultAddStepDialogDraft: AddStepDialogDraft = {
  promptTemplate: '',
  presetType: 'new-session',
};

const defaultDiffViewState: DiffViewState = {
  selectedFilePath: null,
  collapsedFolders: new Set<string>(),
  reviewMode: 'changes',
};

const defaultFileExplorerState: FileExplorerState = {
  selectedFilePath: null,
  expandedDirs: new Set<string>(),
  hideUnchanged: false,
};

const defaultTaskState: TaskState = {
  rightPane: null,
  activeView: undefined,
  diffView: defaultDiffViewState,
  fileExplorer: defaultFileExplorerState,
  activeStepId: null,
};

// Constants for diff file tree width
const DEFAULT_DIFF_FILE_TREE_WIDTH = 224; // w-56 equivalent
const MIN_DIFF_FILE_TREE_WIDTH = 150;

// Constants for debug messages pane width (side-by-side raw vs normalized)
const DEFAULT_DEBUG_MESSAGES_PANE_WIDTH = 700;
const MIN_DEBUG_MESSAGES_PANE_WIDTH = 500;
const MAX_DEBUG_MESSAGES_PANE_WIDTH = 1400;

// Constants for file explorer tree width
const DEFAULT_FILE_EXPLORER_TREE_WIDTH = 224;
const MIN_FILE_EXPLORER_TREE_WIDTH = 150;

// Constants for file explorer pane width
const DEFAULT_FILE_EXPLORER_PANE_WIDTH = 700;
const MIN_FILE_EXPLORER_PANE_WIDTH = 400;

// Constants for run command logs pane width
const DEFAULT_COMMAND_LOGS_PANE_WIDTH = 520;
const MIN_COMMAND_LOGS_PANE_WIDTH = 320;
const MAX_COMMAND_LOGS_PANE_WIDTH = 1200;

// Constants for the lightweight mobile dev pane width
const DEFAULT_MOBILE_DEV_PANE_WIDTH = 380;
const MIN_MOBILE_DEV_PANE_WIDTH = 300;
const MAX_MOBILE_DEV_PANE_WIDTH = 900;

// Constants for the project panel's terminal pane width
const DEFAULT_PROJECT_TERMINAL_PANE_WIDTH = 520;
const MIN_PROJECT_TERMINAL_PANE_WIDTH = 320;
const MAX_PROJECT_TERMINAL_PANE_WIDTH = 1200;

// Constants for tool diff preview pane width
const DEFAULT_TOOL_DIFF_PREVIEW_PANE_WIDTH = 520;
const MIN_TOOL_DIFF_PREVIEW_PANE_WIDTH = 360;
const MAX_TOOL_DIFF_PREVIEW_PANE_WIDTH = 1400;
const DEFAULT_FILE_PREVIEW_PANE_WIDTH = 520;
const MIN_FILE_PREVIEW_PANE_WIDTH = 320;
const MAX_FILE_PREVIEW_PANE_WIDTH = 1400;

// Constants for the project panel's commit diff pane width
const DEFAULT_COMMIT_DIFF_PANE_WIDTH = 460;
const MIN_COMMIT_DIFF_PANE_WIDTH = 340;
const MAX_COMMIT_DIFF_PANE_WIDTH = 1200;

// Constants for the project panel's active tasks rail width
const DEFAULT_TASKS_RAIL_WIDTH = 340;
const MIN_TASKS_RAIL_WIDTH = 260;
const MAX_TASKS_RAIL_WIDTH = 720;

// Constants for mobile preview pane width
const DEFAULT_MOBILE_PREVIEW_PANE_WIDTH = 420;
const MIN_MOBILE_PREVIEW_PANE_WIDTH = 320;
const MAX_MOBILE_PREVIEW_PANE_WIDTH = 1400;
const LEGACY_DEFAULT_MOBILE_PREVIEW_FPS = 30;
const DEFAULT_MOBILE_PREVIEW_FPS = 60;
const MIN_MOBILE_PREVIEW_FPS = 1;
const MAX_MOBILE_PREVIEW_FPS = 60;
const DEFAULT_MOBILE_PREVIEW_QUALITY: MobilePreviewQuality = 'high';
const MOBILE_PREVIEW_QUALITY_DEFAULT_VERSION = 2;
const EMPTY_MOBILE_PREVIEW_DEVICE_IDS: string[] = [];

// Constants for work item comments pane width
const DEFAULT_WORK_ITEM_COMMENTS_PANE_WIDTH = 360;
const MIN_WORK_ITEM_COMMENTS_PANE_WIDTH = 280;
const MAX_WORK_ITEM_COMMENTS_PANE_WIDTH = 720;

// Constants for skills rail width (settings panel)
const DEFAULT_SKILLS_RAIL_WIDTH = 220;
const MIN_SKILLS_RAIL_WIDTH = 160;
const MAX_SKILLS_RAIL_WIDTH = 360;

// Constants for snippets rail width (settings panel)
const DEFAULT_SNIPPETS_RAIL_WIDTH = 280;
const MIN_SNIPPETS_RAIL_WIDTH = 180;
const MAX_SNIPPETS_RAIL_WIDTH = 400;

// Constants for sidebar width
const DEFAULT_SIDEBAR_WIDTH = 256; // w-64 equivalent
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 400;

// Discriminated union for last location
export type LastLocation =
  | { type: 'project'; projectId: string; taskId: string | null }
  | { type: 'all'; taskId: string | null }
  | { type: 'none' };

type ProjectPane = 'terminal' | 'commandLogs' | 'mobileDev' | { hash: string } | null;

interface NavigationState {
  projectPanes: Record<string, ProjectPane>;
  setProjectPane: (projectId: string, pane: ProjectPane) => void;
  // App-level: last visited location (project or All Tasks)
  lastLocation: LastLocation;

  // App-level: diff file tree width (global setting)
  diffFileTreeWidth: number;

  // App-level: sidebar width (global setting)
  sidebarWidth: number;

  // App-level: debug messages pane width (global setting)
  debugMessagesPaneWidth: number;

  // App-level: file explorer tree width (global setting)
  fileExplorerTreeWidth: number;

  // App-level: file explorer pane width (global setting)
  fileExplorerPaneWidth: number;

  // App-level: run command logs pane width (global setting)
  commandLogsPaneWidth: number;

  // App-level: lightweight mobile dev pane width (global setting)
  mobileDevPaneWidth: number;

  // App-level: project panel terminal pane width (global setting)
  projectTerminalPaneWidth: number;

  // App-level: tool diff preview pane width (global setting)
  toolDiffPreviewPaneWidth: number;

  // App-level: task file preview pane width (global setting)
  filePreviewPaneWidth: number;

  // App-level: project panel commit diff pane width (global setting)
  commitDiffPaneWidth: number;

  // App-level: project panel active tasks rail width (global setting)
  tasksRailWidth: number;

  // App-level: mobile preview pane width (global setting)
  mobilePreviewPaneWidth: number;

  // App-level: mobile preview frame rate (global setting)
  mobilePreviewFps: number;

  // App-level: mobile preview quality (global setting)
  mobilePreviewQuality: MobilePreviewQuality;
  mobilePreviewQualityDefaultVersion: number;

  // App-level: show pointer gestures over mobile preview
  mobilePreviewShowGestures: boolean;

  // App-level: mobile preview favorite devices by platform
  mobilePreviewFavoriteDeviceIdsByPlatform: Record<MobilePlatform, string[]>;

  // App-level: mobile preview visible devices by platform (global setting)
  mobilePreviewVisibleDeviceIdsByPlatform: MobilePreviewVisibleDeviceIdsByPlatform;

  // Per-task/app key: mobile preview selected device
  mobilePreviewSelectedDeviceByKey: Record<
    string,
    MobilePreviewSelectedDevice | null
  >;

  // App-level: work item comments pane width (global setting)
  workItemCommentsPaneWidth: number;

  // App-level: skills rail width in settings (global setting)
  skillsRailWidth: number;

  // App-level: snippets rail width in settings (global setting)
  snippetsRailWidth: number;

  // Per-project: last viewed task
  lastTaskByProject: Record<string, string>; // projectId -> taskId

  // Per-task: state including right pane
  taskState: Record<string, TaskState>; // taskId -> state
  addStepDrafts: Record<string, AddStepDialogDraft>; // taskId -> draft

  // Per-PR: view state (selected file, active tab)
  prState: Record<string, PrViewState>; // `${projectId}:${prId}` -> state

  // Actions
  setLastLocation: (location: LastLocation) => void;
  setDiffFileTreeWidth: (width: number) => void;
  setSidebarWidth: (width: number) => void;
  setDebugMessagesPaneWidth: (width: number) => void;
  setFileExplorerTreeWidth: (width: number) => void;
  setFileExplorerPaneWidth: (width: number) => void;
  setCommandLogsPaneWidth: (width: number) => void;
  setMobileDevPaneWidth: (width: number) => void;
  setProjectTerminalPaneWidth: (width: number) => void;
  setToolDiffPreviewPaneWidth: (width: number) => void;
  setFilePreviewPaneWidth: (width: number) => void;
  setCommitDiffPaneWidth: (width: number) => void;
  setTasksRailWidth: (width: number) => void;
  setMobilePreviewPaneWidth: (width: number) => void;
  setMobilePreviewFps: (fps: number) => void;
  setMobilePreviewQuality: (quality: MobilePreviewQuality) => void;
  setMobilePreviewShowGestures: (showGestures: boolean) => void;
  toggleMobilePreviewFavoriteDeviceId: (
    platform: MobilePlatform,
    deviceId: string,
  ) => void;
  setMobilePreviewVisibleDeviceIds: (
    update: MobilePreviewVisibleDeviceIdsUpdate,
  ) => void;
  setMobilePreviewSelectedDevice: (
    key: string,
    device: MobilePreviewSelectedDevice | null,
  ) => void;
  migrateMobilePreviewDeviceSelection: (
    key: string,
    legacyKey: string,
  ) => void;
  setWorkItemCommentsPaneWidth: (width: number) => void;
  setSkillsRailWidth: (width: number) => void;
  setSnippetsRailWidth: (width: number) => void;
  setLastTaskForProject: (projectId: string, taskId: string) => void;
  setTaskRightPane: (taskId: string, pane: RightPane | null) => void;
  setTaskViewMode: (taskId: string, mode: TaskViewMode) => void;
  setDiffViewSelectedFile: (taskId: string, filePath: string | null) => void;
  toggleDiffViewCollapsedFolder: (taskId: string, folderPath: string) => void;
  setFileExplorerSelectedFile: (
    taskId: string,
    filePath: string | null,
  ) => void;
  toggleFileExplorerExpandedDir: (taskId: string, dirPath: string) => void;
  setFileExplorerHideUnchanged: (
    taskId: string,
    hideUnchanged: boolean,
  ) => void;
  setActiveStepId: (
    taskId: string,
    stepId: string | null,
    options?: { keepWorkspaceOverview?: boolean },
  ) => void;
  setShowWorkspaceOverview: (taskId: string, show: boolean) => void;
  setPrDraft: (taskId: string, draft: Partial<PrDraft>) => void;
  clearPrDraft: (taskId: string) => void;
  setAddStepDraft: (taskId: string, draft: Partial<AddStepDialogDraft>) => void;
  clearAddStepDraft: (taskId: string) => void;
  setPrSelectedFile: (prKey: string, filePath: string | null) => void;
  setPrActiveTab: (prKey: string, tab: PrDetailTab) => void;
  setPrSelectedCommit: (prKey: string, commitId: string | null) => void;
  setPrSelectedCommitFile: (prKey: string, filePath: string | null) => void;
  clearPrNavState: (prKey: string) => void;
  reconcilePrState: (activePrKeys: Set<string>) => void;
  setReviewMode: (taskId: string, mode: ReviewMode) => void;
  clearProjectNavHistoryState: (projectId: string) => void;
  clearTaskNavHistoryState: (taskId: string) => void;
}

const useStore = create<NavigationState>()(
  persist(
    (set) => ({
      lastLocation: { type: 'none' } as LastLocation,
      diffFileTreeWidth: DEFAULT_DIFF_FILE_TREE_WIDTH,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      projectPanes: {},
      setProjectPane: (projectId, pane) => set((state) => ({
        projectPanes: { ...state.projectPanes, [projectId]: pane },
      })),
      debugMessagesPaneWidth: DEFAULT_DEBUG_MESSAGES_PANE_WIDTH,
      fileExplorerTreeWidth: DEFAULT_FILE_EXPLORER_TREE_WIDTH,
      fileExplorerPaneWidth: DEFAULT_FILE_EXPLORER_PANE_WIDTH,
      commandLogsPaneWidth: DEFAULT_COMMAND_LOGS_PANE_WIDTH,
      mobileDevPaneWidth: DEFAULT_MOBILE_DEV_PANE_WIDTH,
      projectTerminalPaneWidth: DEFAULT_PROJECT_TERMINAL_PANE_WIDTH,
      toolDiffPreviewPaneWidth: DEFAULT_TOOL_DIFF_PREVIEW_PANE_WIDTH,
      filePreviewPaneWidth: DEFAULT_FILE_PREVIEW_PANE_WIDTH,
      commitDiffPaneWidth: DEFAULT_COMMIT_DIFF_PANE_WIDTH,
      tasksRailWidth: DEFAULT_TASKS_RAIL_WIDTH,
      mobilePreviewPaneWidth: DEFAULT_MOBILE_PREVIEW_PANE_WIDTH,
      mobilePreviewFps: DEFAULT_MOBILE_PREVIEW_FPS,
      mobilePreviewQuality: DEFAULT_MOBILE_PREVIEW_QUALITY,
      mobilePreviewQualityDefaultVersion:
        MOBILE_PREVIEW_QUALITY_DEFAULT_VERSION,
      mobilePreviewShowGestures: true,
      mobilePreviewFavoriteDeviceIdsByPlatform: { ios: [], android: [] },
      mobilePreviewVisibleDeviceIdsByPlatform: { ios: null, android: null },
      mobilePreviewSelectedDeviceByKey: {},
      workItemCommentsPaneWidth: DEFAULT_WORK_ITEM_COMMENTS_PANE_WIDTH,
      skillsRailWidth: DEFAULT_SKILLS_RAIL_WIDTH,
      snippetsRailWidth: DEFAULT_SNIPPETS_RAIL_WIDTH,
      lastTaskByProject: {},
      taskState: {},
      addStepDrafts: {},
      prState: {},

      setLastLocation: (location) => set({ lastLocation: location }),

      setDiffFileTreeWidth: (width) =>
        set({ diffFileTreeWidth: Math.max(MIN_DIFF_FILE_TREE_WIDTH, width) }),

      setSidebarWidth: (width) =>
        set({
          sidebarWidth: Math.min(
            Math.max(MIN_SIDEBAR_WIDTH, width),
            MAX_SIDEBAR_WIDTH,
          ),
        }),

      setDebugMessagesPaneWidth: (width) =>
        set({
          debugMessagesPaneWidth: Math.min(
            Math.max(MIN_DEBUG_MESSAGES_PANE_WIDTH, width),
            MAX_DEBUG_MESSAGES_PANE_WIDTH,
          ),
        }),

      setFileExplorerTreeWidth: (width) =>
        set({
          fileExplorerTreeWidth: Math.max(MIN_FILE_EXPLORER_TREE_WIDTH, width),
        }),

      setFileExplorerPaneWidth: (width) =>
        set({
          fileExplorerPaneWidth: Math.max(MIN_FILE_EXPLORER_PANE_WIDTH, width),
        }),

      setCommandLogsPaneWidth: (width) =>
        set({
          commandLogsPaneWidth: Math.min(
            Math.max(MIN_COMMAND_LOGS_PANE_WIDTH, width),
            MAX_COMMAND_LOGS_PANE_WIDTH,
          ),
        }),

      setMobileDevPaneWidth: (width) =>
        set({
          mobileDevPaneWidth: Math.min(
            Math.max(MIN_MOBILE_DEV_PANE_WIDTH, width),
            MAX_MOBILE_DEV_PANE_WIDTH,
          ),
        }),

      setProjectTerminalPaneWidth: (width) =>
        set({
          projectTerminalPaneWidth: Math.min(
            Math.max(MIN_PROJECT_TERMINAL_PANE_WIDTH, width),
            MAX_PROJECT_TERMINAL_PANE_WIDTH,
          ),
        }),

      setToolDiffPreviewPaneWidth: (width) =>
        set({
          toolDiffPreviewPaneWidth: Math.min(
            Math.max(MIN_TOOL_DIFF_PREVIEW_PANE_WIDTH, width),
            MAX_TOOL_DIFF_PREVIEW_PANE_WIDTH,
          ),
        }),

      setFilePreviewPaneWidth: (width) =>
        set({
          filePreviewPaneWidth: Math.min(
            Math.max(MIN_FILE_PREVIEW_PANE_WIDTH, width),
            MAX_FILE_PREVIEW_PANE_WIDTH,
          ),
        }),

      setCommitDiffPaneWidth: (width) =>
        set({
          commitDiffPaneWidth: Math.min(
            Math.max(MIN_COMMIT_DIFF_PANE_WIDTH, width),
            MAX_COMMIT_DIFF_PANE_WIDTH,
          ),
        }),

      setTasksRailWidth: (width) =>
        set({
          tasksRailWidth: Math.min(
            Math.max(MIN_TASKS_RAIL_WIDTH, width),
            MAX_TASKS_RAIL_WIDTH,
          ),
        }),

      setMobilePreviewPaneWidth: (width) =>
        set({
          mobilePreviewPaneWidth: Math.min(
            Math.max(MIN_MOBILE_PREVIEW_PANE_WIDTH, width),
            MAX_MOBILE_PREVIEW_PANE_WIDTH,
          ),
        }),

      setMobilePreviewFps: (fps) =>
        set({
          mobilePreviewFps: Math.min(
            Math.max(MIN_MOBILE_PREVIEW_FPS, Math.round(fps)),
            MAX_MOBILE_PREVIEW_FPS,
          ),
        }),

      setMobilePreviewQuality: (quality) =>
        set({
          mobilePreviewQuality: quality,
        }),

      setMobilePreviewShowGestures: (showGestures) =>
        set({ mobilePreviewShowGestures: showGestures }),

      toggleMobilePreviewFavoriteDeviceId: (platform, deviceId) =>
        set((state) => {
          const existing =
            state.mobilePreviewFavoriteDeviceIdsByPlatform[platform] ?? [];
          const isFavorite = existing.includes(deviceId);
          return {
            mobilePreviewFavoriteDeviceIdsByPlatform: {
              ...state.mobilePreviewFavoriteDeviceIdsByPlatform,
              [platform]: isFavorite
                ? existing.filter((id) => id !== deviceId)
                : [...existing, deviceId],
            },
          };
        }),

      setMobilePreviewVisibleDeviceIds: (update) =>
        set((state) => {
          const current = state.mobilePreviewVisibleDeviceIdsByPlatform ?? {
            android: null,
            ios: null,
          };
          const next = typeof update === 'function' ? update(current) : update;
          return { mobilePreviewVisibleDeviceIdsByPlatform: next };
        }),

      setMobilePreviewSelectedDevice: (key, device) =>
        set((state) => {
          const hasCurrent = Object.hasOwn(
            state.mobilePreviewSelectedDeviceByKey,
            key,
          );
          const current = state.mobilePreviewSelectedDeviceByKey[key] ?? null;
          if (
            hasCurrent &&
            current?.platform === device?.platform &&
            current?.deviceId === device?.deviceId
          ) {
            return state;
          }
          return {
            mobilePreviewSelectedDeviceByKey: {
              ...state.mobilePreviewSelectedDeviceByKey,
              [key]: device,
            },
          };
        }),

      migrateMobilePreviewDeviceSelection: (key, legacyKey) =>
        set((state) => {
          const hasSelectedDevice = Object.hasOwn(
            state.mobilePreviewSelectedDeviceByKey,
            key,
          );
          const hasLegacySelectedDevice = Object.hasOwn(
            state.mobilePreviewSelectedDeviceByKey,
            legacyKey,
          );
          if (hasSelectedDevice || !hasLegacySelectedDevice) {
            return state;
          }
          return {
            mobilePreviewSelectedDeviceByKey: {
              ...state.mobilePreviewSelectedDeviceByKey,
              [key]: state.mobilePreviewSelectedDeviceByKey[legacyKey] ?? null,
            },
          };
        }),

      setWorkItemCommentsPaneWidth: (width) =>
        set({
          workItemCommentsPaneWidth: Math.min(
            Math.max(MIN_WORK_ITEM_COMMENTS_PANE_WIDTH, width),
            MAX_WORK_ITEM_COMMENTS_PANE_WIDTH,
          ),
        }),

      setSkillsRailWidth: (width) =>
        set({
          skillsRailWidth: Math.min(
            Math.max(MIN_SKILLS_RAIL_WIDTH, width),
            MAX_SKILLS_RAIL_WIDTH,
          ),
        }),

      setSnippetsRailWidth: (width) =>
        set({
          snippetsRailWidth: Math.min(
            Math.max(MIN_SNIPPETS_RAIL_WIDTH, width),
            MAX_SNIPPETS_RAIL_WIDTH,
          ),
        }),

      setLastTaskForProject: (projectId, taskId) =>
        set((state) => ({
          lastTaskByProject: {
            ...state.lastTaskByProject,
            [projectId]: taskId,
          },
        })),

      setTaskRightPane: (taskId, pane) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              rightPane: pane,
            },
          },
        })),

      setTaskViewMode: (taskId, mode) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              rightPane: state.taskState[taskId]?.rightPane ?? null,
              activeView: mode,
            },
          },
        })),

      setDiffViewSelectedFile: (taskId, filePath) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              diffView: {
                ...(state.taskState[taskId]?.diffView ?? defaultDiffViewState),
                selectedFilePath: filePath,
              },
            },
          },
        })),

      toggleDiffViewCollapsedFolder: (taskId, folderPath) =>
        set((state) => {
          const taskState = state.taskState[taskId] ?? defaultTaskState;
          const diffViewState = taskState.diffView ?? defaultDiffViewState;
          const nextCollapsed = new Set(diffViewState.collapsedFolders);

          if (nextCollapsed.has(folderPath)) {
            nextCollapsed.delete(folderPath);
          } else {
            nextCollapsed.add(folderPath);
          }

          return {
            taskState: {
              ...state.taskState,
              [taskId]: {
                ...defaultTaskState,
                ...taskState,
                diffView: {
                  ...diffViewState,
                  collapsedFolders: nextCollapsed,
                },
              },
            },
          };
        }),

      setFileExplorerSelectedFile: (taskId, filePath) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              fileExplorer: {
                ...(state.taskState[taskId]?.fileExplorer ??
                  defaultFileExplorerState),
                selectedFilePath: filePath,
              },
            },
          },
        })),

      toggleFileExplorerExpandedDir: (taskId, dirPath) =>
        set((state) => {
          const taskState = state.taskState[taskId] ?? defaultTaskState;
          const fileExplorerState =
            taskState.fileExplorer ?? defaultFileExplorerState;
          const nextExpandedDirs = new Set(fileExplorerState.expandedDirs);

          if (nextExpandedDirs.has(dirPath)) {
            nextExpandedDirs.delete(dirPath);
          } else {
            nextExpandedDirs.add(dirPath);
          }

          return {
            taskState: {
              ...state.taskState,
              [taskId]: {
                ...defaultTaskState,
                ...state.taskState[taskId],
                fileExplorer: {
                  ...fileExplorerState,
                  expandedDirs: nextExpandedDirs,
                },
              },
            },
          };
        }),

      setFileExplorerHideUnchanged: (taskId, hideUnchanged) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              fileExplorer: {
                ...(state.taskState[taskId]?.fileExplorer ??
                  defaultFileExplorerState),
                hideUnchanged,
              },
            },
          },
        })),

      setActiveStepId: (taskId, stepId, options) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              activeStepId: stepId,
              // Picking a step leaves the workspace overview, unless this is a
              // background repair of a dangling selection.
              showWorkspaceOverview: options?.keepWorkspaceOverview
                ? (state.taskState[taskId]?.showWorkspaceOverview ?? false)
                : false,
            },
          },
        })),

      setShowWorkspaceOverview: (taskId, show) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              showWorkspaceOverview: show,
            },
          },
        })),

      // Partial merge, not replace: the editor persists title/description on
      // every keystroke, and a replace would drop the image refs each time.
      setPrDraft: (taskId, draft) =>
        set((state) => {
          const current = state.taskState[taskId]?.prDraft ?? {};
          const merged: PrDraft = { ...current, ...draft };

          // Remove empty values so an untouched draft stays `undefined`.
          const cleaned: PrDraft = {};
          if (merged.title?.trim()) cleaned.title = merged.title;
          if (merged.description?.trim())
            cleaned.description = merged.description;
          if (merged.images && merged.images.length > 0)
            cleaned.images = merged.images;

          return {
            taskState: {
              ...state.taskState,
              [taskId]: {
                ...defaultTaskState,
                ...state.taskState[taskId],
                prDraft: Object.keys(cleaned).length > 0 ? cleaned : undefined,
              },
            },
          };
        }),

      clearPrDraft: (taskId) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              prDraft: undefined,
            },
          },
        })),

      setAddStepDraft: (taskId, draft) =>
        set((state) => ({
          addStepDrafts: {
            ...state.addStepDrafts,
            [taskId]: {
              ...defaultAddStepDialogDraft,
              ...state.addStepDrafts[taskId],
              ...draft,
            },
          },
        })),

      clearAddStepDraft: (taskId) =>
        set((state) => {
          if (!state.addStepDrafts[taskId]) return state;

          const { [taskId]: _, ...restAddStepDrafts } = state.addStepDrafts;
          return {
            addStepDrafts: restAddStepDrafts,
          };
        }),

      setReviewMode: (taskId, mode) =>
        set((state) => ({
          taskState: {
            ...state.taskState,
            [taskId]: {
              ...defaultTaskState,
              ...state.taskState[taskId],
              diffView: {
                ...(state.taskState[taskId]?.diffView ?? defaultDiffViewState),
                reviewMode: mode,
              },
            },
          },
        })),

      setPrSelectedFile: (prKey, filePath) =>
        set((state) => ({
          prState: {
            ...state.prState,
            [prKey]: {
              ...defaultPrViewState,
              ...state.prState[prKey],
              selectedFile: filePath,
            },
          },
        })),

      setPrActiveTab: (prKey, tab) =>
        set((state) => ({
          prState: {
            ...state.prState,
            [prKey]: {
              ...defaultPrViewState,
              ...state.prState[prKey],
              activeTab: tab,
            },
          },
        })),

      setPrSelectedCommit: (prKey, commitId) =>
        set((state) => ({
          prState: {
            ...state.prState,
            [prKey]: {
              ...defaultPrViewState,
              ...state.prState[prKey],
              selectedCommitId: commitId,
              selectedCommitFile: null,
            },
          },
        })),

      setPrSelectedCommitFile: (prKey, filePath) =>
        set((state) => ({
          prState: {
            ...state.prState,
            [prKey]: {
              ...defaultPrViewState,
              ...state.prState[prKey],
              selectedCommitFile: filePath,
            },
          },
        })),

      clearPrNavState: (prKey) =>
        set((state) => {
          const { [prKey]: _, ...rest } = state.prState;
          return { prState: rest };
        }),

      reconcilePrState: (activePrKeys) =>
        set((state) => {
          const staleKeys = Object.keys(state.prState).filter(
            (key) => !activePrKeys.has(key),
          );
          if (staleKeys.length === 0) return state;
          const next = { ...state.prState };
          for (const key of staleKeys) {
            delete next[key];
          }
          return { prState: next };
        }),

      clearProjectNavHistoryState: (projectId) =>
        set((state) => {
          const { [projectId]: _, ...restTasks } = state.lastTaskByProject;
          const newLastLocation =
            state.lastLocation.type === 'project' &&
            state.lastLocation.projectId === projectId
              ? ({ type: 'none' } as LastLocation)
              : state.lastLocation;
          return {
            lastTaskByProject: restTasks,
            lastLocation: newLastLocation,
          };
        }),

      clearTaskNavHistoryState: (taskId) => {
        // Clear associated review state (outside zustand set to avoid circular state)
        clearReviewCommentsForTask(taskId);
        clearTaskReviewDraftsForTask(taskId);
        clearMobileDevPaneStateForTask(taskId);

        set((state) => {
          const { [taskId]: _, ...restTaskState } = state.taskState;
          const { [taskId]: __, ...restAddStepDrafts } = state.addStepDrafts;

          // Also remove from lastTaskByProject if this task was the last viewed
          const newLastTaskByProject = { ...state.lastTaskByProject };
          for (const [projectId, storedTaskId] of Object.entries(
            newLastTaskByProject,
          )) {
            if (storedTaskId === taskId) {
              delete newLastTaskByProject[projectId];
            }
          }

          // Clear taskId from lastLocation if this was the last visited task
          let newLastLocation = state.lastLocation;
          if (state.lastLocation.type === 'project') {
            if (state.lastLocation.taskId === taskId) {
              newLastLocation = {
                type: 'project',
                projectId: state.lastLocation.projectId,
                taskId: null,
              };
            }
          }

          return {
            taskState: restTaskState,
            addStepDrafts: restAddStepDrafts,
            lastTaskByProject: newLastTaskByProject,
            lastLocation: newLastLocation,
          };
        });
      },
    }),
    {
      name: 'navigation',
      partialize: (state) => ({
        ...state,
        taskState: Object.fromEntries(
          Object.entries(state.taskState).map(([taskId, taskState]) => [
            taskId,
            {
              rightPane: taskState.rightPane,
              activeView: taskState.activeView,
              // Remember the last focused step so reopening a task restores it
              // instead of falling back to the most recent step.
              activeStepId: taskState.activeStepId,
              diffView: {
                selectedFilePath: taskState.diffView.selectedFilePath,
                // Serialize Set as array for JSON persistence
                collapsedFolders: [...taskState.diffView.collapsedFolders],
                reviewMode: taskState.diffView.reviewMode,
              },
              prDraft: taskState.prDraft,
            },
          ]),
        ),
        // Add Step images live in dialog component state and are never
        // persisted, so the placeholders that reference them must not be
        // either: a restored marker with no image tells the agent an image was
        // referenced and then sends none.
        addStepDrafts: Object.fromEntries(
          Object.entries(state.addStepDrafts).map(([taskId, draft]) => [
            taskId,
            draft
              ? {
                  ...draft,
                  promptTemplate: stripPersistedImagePlaceholders(
                    draft.promptTemplate,
                  ),
                }
              : draft,
          ]),
        ),
      }),
      merge: (persisted, current) => {
        const persistedState = persisted as Partial<NavigationState>;
        const merged = { ...current, ...persistedState };

        // Rehydrate collapsedFolders from arrays back to Sets
        if (persistedState.taskState) {
          const migratedAddStepDrafts: Record<string, AddStepDialogDraft> = {};
          merged.taskState = Object.fromEntries(
            Object.entries(persistedState.taskState).map(
              ([taskId, taskState]) => [
                taskId,
                (() => {
                  const legacyTaskState = taskState as unknown as Omit<
                    TaskState,
                    'activeView' | 'rightPane'
                  > & {
                    activeView?: TaskViewMode | 'mobile';
                    addStepDraft?: AddStepDialogDraft;
                    rightPane?: RightPane | LegacyMobilePreviewPane | null;
                  };
                  if (legacyTaskState.addStepDraft) {
                    migratedAddStepDrafts[taskId] =
                      legacyTaskState.addStepDraft;
                  }
                  const { addStepDraft: _, ...taskStateWithoutDraft } =
                    legacyTaskState;
                  const rightPane =
                    isLegacyMobilePreviewPane(
                      taskStateWithoutDraft.rightPane,
                    )
                      ? null
                      : (taskStateWithoutDraft.rightPane ?? null);
                  const activeView =
                    taskStateWithoutDraft.activeView === 'mobile' ||
                    isLegacyMobilePreviewPane(
                      taskStateWithoutDraft.rightPane,
                    )
                      ? undefined
                      : taskStateWithoutDraft.activeView;
                  return {
                    ...defaultTaskState,
                    ...taskStateWithoutDraft,
                    rightPane,
                    activeView,
                    diffView: {
                      ...defaultDiffViewState,
                      ...taskState.diffView,
                      collapsedFolders: new Set(
                        (taskState.diffView?.collapsedFolders as any) ?? [],
                      ),
                      reviewMode:
                        (taskState.diffView?.reviewMode as ReviewMode) ??
                        'changes',
                    },
                  };
                })(),
              ],
            ),
          );
          merged.addStepDrafts = {
            ...migratedAddStepDrafts,
            ...persistedState.addStepDrafts,
          };
        }

        merged.mobilePreviewFavoriteDeviceIdsByPlatform = {
          ios: [],
          android: [],
          ...persistedState.mobilePreviewFavoriteDeviceIdsByPlatform,
        };
        const legacyVisibleDeviceIdsByKey = (
          persistedState as {
            mobilePreviewVisibleDeviceIdsByKey?: Record<
              string,
              MobilePreviewVisibleDeviceIdsByPlatform
            >;
          }
        ).mobilePreviewVisibleDeviceIdsByKey;
        const persistedVisibleDeviceIds =
          persistedState.mobilePreviewVisibleDeviceIdsByPlatform ??
          // Legacy: per project/app key map -> first non-null list per platform
          Object.values(legacyVisibleDeviceIdsByKey ?? {}).reduce<
            MobilePreviewVisibleDeviceIdsByPlatform
          >(
            (acc, entry) => ({
              ios: acc.ios ?? entry?.ios ?? null,
              android: acc.android ?? entry?.android ?? null,
            }),
            { ios: null, android: null },
          );
        merged.mobilePreviewVisibleDeviceIdsByPlatform = {
          ios: persistedVisibleDeviceIds.ios ?? null,
          android: persistedVisibleDeviceIds.android ?? null,
        };
        // Drop legacy per-key map so it stops being re-persisted
        delete (merged as { mobilePreviewVisibleDeviceIdsByKey?: unknown })
          .mobilePreviewVisibleDeviceIdsByKey;
        merged.mobilePreviewSelectedDeviceByKey = {
          ...persistedState.mobilePreviewSelectedDeviceByKey,
        };
        if (
          persistedState.mobilePreviewQualityDefaultVersion !==
          MOBILE_PREVIEW_QUALITY_DEFAULT_VERSION
        ) {
          merged.mobilePreviewQuality =
            persistedState.mobilePreviewQuality === undefined ||
            persistedState.mobilePreviewQuality === 'balanced'
              ? DEFAULT_MOBILE_PREVIEW_QUALITY
              : persistedState.mobilePreviewQuality;
          merged.mobilePreviewQualityDefaultVersion =
            MOBILE_PREVIEW_QUALITY_DEFAULT_VERSION;
        }
        if (
          persistedState.mobilePreviewFps === LEGACY_DEFAULT_MOBILE_PREVIEW_FPS
        ) {
          merged.mobilePreviewFps = DEFAULT_MOBILE_PREVIEW_FPS;
        }
        return merged as NavigationState;
      },
    },
  ),
);

// Direct store access for non-React contexts (e.g., beforeLoad)
export const useNavigationStore = useStore;

// Hook for app-level last location
export function useLastLocation() {
  const lastLocation = useStore((state) => state.lastLocation);
  const setLastLocation = useStore((state) => state.setLastLocation);
  return { lastLocation, setLastLocation };
}

// Hook for current route-visible project
export function useCurrentVisibleProject() {
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const projectId = (() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] !== 'projects') {
      return 'all' as const;
    }

    const routeProjectId = segments[1];
    if (!routeProjectId || routeProjectId === 'new') {
      return 'all' as const;
    }

    return decodeURIComponent(routeProjectId);
  })();

  const moveToProject = useCallback(
    (nextProjectId: string | 'all') => {
      if (nextProjectId === projectId) {
        return;
      }

      if (nextProjectId === 'all') {
        const taskId = params.taskId;
        if (typeof taskId === 'string') {
          navigate({ to: '/all/$taskId', params: { taskId } });
          return;
        }

        const projectId = params.projectId;
        const prId = params.prId;
        if (typeof projectId === 'string' && typeof prId === 'string') {
          navigate({
            to: '/all/prs/$projectId/$prId',
            params: { projectId, prId },
          });
          return;
        }

        if (typeof projectId === 'string' && pathname.includes('/prs')) {
          navigate({
            to: '/all/prs/$projectId',
            params: { projectId },
          });
          return;
        }

        navigate({ to: '/all' });
        return;
      }

      // The per-project task list was removed; the feed list is the only
      // main view, so any project switch lands back on it.
      navigate({ to: '/all' });
    },
    [
      navigate,
      params.prId,
      params.projectId,
      params.taskId,
      pathname,
      projectId,
    ],
  );

  return { projectId, moveToProject };
}

// Hook for per-task state
export function useTaskState(taskId: string) {
  const storedTaskState = useStore((state) => {
    return state.taskState[taskId];
  });
  const taskState = useMemo(
    () => ({
      ...defaultTaskState,
      ...storedTaskState,
      rightPane:
        isLegacyMobilePreviewPane(storedTaskState?.rightPane)
          ? null
          : (storedTaskState?.rightPane ?? defaultTaskState.rightPane),
      activeView:
        (storedTaskState?.activeView as TaskViewMode | 'mobile') === 'mobile' ||
        isLegacyMobilePreviewPane(storedTaskState?.rightPane)
          ? undefined
          : (storedTaskState?.activeView ?? defaultTaskState.activeView),
      diffView: storedTaskState?.diffView ?? defaultDiffViewState,
    }),
    [storedTaskState],
  );
  const setTaskRightPaneAction = useStore((state) => state.setTaskRightPane);
  const setActiveStepIdAction = useStore((state) => state.setActiveStepId);
  const setShowWorkspaceOverviewAction = useStore(
    (state) => state.setShowWorkspaceOverview,
  );

  const setRightPane = useCallback(
    (pane: RightPane | null) => setTaskRightPaneAction(taskId, pane),
    [taskId, setTaskRightPaneAction],
  );

  const openFilePreview = useCallback(
    (filePath: string, lineStart?: number, lineEnd?: number) =>
      setTaskRightPaneAction(taskId, {
        type: 'filePreview',
        filePath,
        lineStart,
        lineEnd,
      }),
    [taskId, setTaskRightPaneAction],
  );

  const openSettings = useCallback(
    () => setTaskRightPaneAction(taskId, { type: 'settings' }),
    [taskId, setTaskRightPaneAction],
  );

  const openToolDiffPreview = useCallback(
    ({
      filePath,
      oldString,
      newString,
    }: {
      filePath: string;
      oldString: string;
      newString: string;
    }) =>
      setTaskRightPaneAction(taskId, {
        type: 'toolDiffPreview',
        filePath,
        oldString,
        newString,
      }),
    [taskId, setTaskRightPaneAction],
  );

  const openDebugMessages = useCallback(
    (scrollToEntryId?: string) =>
      setTaskRightPaneAction(taskId, {
        type: 'debugMessages',
        scrollToEntryId,
      }),
    [taskId, setTaskRightPaneAction],
  );

  const openFileExplorer = useCallback(
    () =>
      setTaskRightPaneAction(taskId, {
        type: 'fileExplorer',
      }),
    [taskId, setTaskRightPaneAction],
  );

  const openMobileDev = useCallback(
    () =>
      setTaskRightPaneAction(taskId, {
        type: 'mobileDev',
      }),
    [taskId, setTaskRightPaneAction],
  );

  const openCommandLogs = useCallback(
    (selectedCommandId: string | null = null) =>
      setTaskRightPaneAction(taskId, {
        type: 'commandLogs',
        selectedCommandId,
      }),
    [taskId, setTaskRightPaneAction],
  );

  const selectCommandLogsTab = useCallback(
    (commandId: string | null) => {
      setTaskRightPaneAction(taskId, {
        type: 'commandLogs',
        selectedCommandId: commandId,
      });
    },
    [taskId, setTaskRightPaneAction],
  );

  const closeRightPane = useCallback(
    () => setTaskRightPaneAction(taskId, null),
    [taskId, setTaskRightPaneAction],
  );
  const toggleRightPane = useCallback(() => {
    if (taskState.rightPane) {
      closeRightPane();
    } else {
      openSettings();
    }
  }, [taskState.rightPane, closeRightPane, openSettings]);

  const setActiveStepId = useCallback(
    (stepId: string | null, options?: { keepWorkspaceOverview?: boolean }) =>
      setActiveStepIdAction(taskId, stepId, options),
    [taskId, setActiveStepIdAction],
  );

  const setShowWorkspaceOverview = useCallback(
    (show: boolean) => setShowWorkspaceOverviewAction(taskId, show),
    [taskId, setShowWorkspaceOverviewAction],
  );

  return {
    taskState,
    rightPane: taskState.rightPane,
    activeStepId: taskState.activeStepId,
    showWorkspaceOverview: taskState.showWorkspaceOverview ?? false,
    setShowWorkspaceOverview,
    setRightPane,
    setActiveStepId,
    openFilePreview,
    openToolDiffPreview,
    openSettings,
    openDebugMessages,
    openFileExplorer,
    openCommandLogs,
    selectCommandLogsTab,
    openMobileDev,
    closeRightPane,
    toggleRightPane,
  };
}

export function useAddStepDialogDraft(taskId: string) {
  const draft = useStore(
    (state) => state.addStepDrafts[taskId] ?? defaultAddStepDialogDraft,
  );
  const setDraftAction = useStore((state) => state.setAddStepDraft);
  const clearDraftAction = useStore((state) => state.clearAddStepDraft);

  const setDraft = useCallback(
    (update: Partial<AddStepDialogDraft>) => setDraftAction(taskId, update),
    [taskId, setDraftAction],
  );

  const clearDraft = useCallback(
    () => clearDraftAction(taskId),
    [taskId, clearDraftAction],
  );

  return { draft, setDraft, clearDraft };
}

export function useTaskFileExplorerState(taskId: string) {
  const fileExplorerState = useStore(
    (state) =>
      state.taskState[taskId]?.fileExplorer ?? defaultFileExplorerState,
  );
  const setFileExplorerSelectedFileAction = useStore(
    (state) => state.setFileExplorerSelectedFile,
  );
  const toggleFileExplorerExpandedDirAction = useStore(
    (state) => state.toggleFileExplorerExpandedDir,
  );
  const setFileExplorerHideUnchangedAction = useStore(
    (state) => state.setFileExplorerHideUnchanged,
  );

  const selectFile = useCallback(
    (filePath: string | null) =>
      setFileExplorerSelectedFileAction(taskId, filePath),
    [taskId, setFileExplorerSelectedFileAction],
  );

  const toggleDir = useCallback(
    (dirPath: string) => toggleFileExplorerExpandedDirAction(taskId, dirPath),
    [taskId, toggleFileExplorerExpandedDirAction],
  );

  const toggleHideUnchanged = useCallback(
    () =>
      setFileExplorerHideUnchangedAction(
        taskId,
        !fileExplorerState.hideUnchanged,
      ),
    [
      taskId,
      fileExplorerState.hideUnchanged,
      setFileExplorerHideUnchangedAction,
    ],
  );

  return {
    selectedFilePath: fileExplorerState.selectedFilePath,
    expandedDirs: fileExplorerState.expandedDirs,
    hideUnchanged: fileExplorerState.hideUnchanged,
    selectFile,
    toggleDir,
    toggleHideUnchanged,
  };
}

// Hook for diff view state
export function useDiffViewState(taskId: string) {
  const taskState = useStore(
    (state) => state.taskState[taskId] ?? defaultTaskState,
  );
  const setTaskViewModeAction = useStore((state) => state.setTaskViewMode);
  const setDiffViewSelectedFileAction = useStore(
    (state) => state.setDiffViewSelectedFile,
  );
  const toggleDiffViewCollapsedFolderAction = useStore(
    (state) => state.toggleDiffViewCollapsedFolder,
  );

  const toggleDiffView = useCallback(
    () =>
      setTaskViewModeAction(
        taskId,
        taskState.activeView === 'diff' ? undefined : 'diff',
      ),
    [taskId, taskState.activeView, setTaskViewModeAction],
  );

  const openDiffView = useCallback(
    () => setTaskViewModeAction(taskId, 'diff'),
    [taskId, setTaskViewModeAction],
  );

  const closeDiffView = useCallback(
    () => setTaskViewModeAction(taskId, undefined),
    [taskId, setTaskViewModeAction],
  );

  const selectFile = useCallback(
    (filePath: string | null) =>
      setDiffViewSelectedFileAction(taskId, filePath),
    [taskId, setDiffViewSelectedFileAction],
  );

  const reviewMode = useStore(
    (state) =>
      state.taskState[taskId]?.diffView.reviewMode ??
      defaultDiffViewState.reviewMode,
  );

  const setReviewModeAction = useStore((state) => state.setReviewMode);

  const setReviewMode = useCallback(
    (mode: ReviewMode) => setReviewModeAction(taskId, mode),
    [taskId, setReviewModeAction],
  );

  const collapsedFolders = useStore(
    (state) =>
      state.taskState[taskId]?.diffView.collapsedFolders ??
      defaultDiffViewState.collapsedFolders,
  );

  const toggleCollapsedFolder = useCallback(
    (folderPath: string) =>
      toggleDiffViewCollapsedFolderAction(taskId, folderPath),
    [taskId, toggleDiffViewCollapsedFolderAction],
  );

  return {
    isOpen: taskState.activeView === 'diff',
    selectedFilePath: taskState.diffView.selectedFilePath,
    collapsedFolders,
    reviewMode,
    toggleDiffView,
    openDiffView,
    closeDiffView,
    selectFile,
    toggleCollapsedFolder,
    setReviewMode,
  };
}

// Hook for PR view state
export function usePrViewState(taskId: string) {
  const activeView = useStore(
    (state) => state.taskState[taskId]?.activeView ?? undefined,
  );
  const setTaskViewModeAction = useStore((state) => state.setTaskViewMode);

  const togglePrView = useCallback(
    () => setTaskViewModeAction(taskId, activeView === 'pr' ? undefined : 'pr'),
    [taskId, activeView, setTaskViewModeAction],
  );

  const openPrView = useCallback(
    () => setTaskViewModeAction(taskId, 'pr'),
    [taskId, setTaskViewModeAction],
  );

  const closePrView = useCallback(
    () => setTaskViewModeAction(taskId, undefined),
    [taskId, setTaskViewModeAction],
  );

  return {
    isOpen: activeView === 'pr',
    togglePrView,
    openPrView,
    closePrView,
  };
}

// Hook for PR detail persisted state (selected file + active tab)
export function usePrDetailState(projectId: string, prId: number) {
  const prKey = `${projectId}:${prId}`;

  const selectedFile = useStore(
    (state) => state.prState[prKey]?.selectedFile ?? null,
  );
  const activeTab = useStore(
    (state) => state.prState[prKey]?.activeTab ?? 'overview',
  );
  const setPrSelectedFileAction = useStore((state) => state.setPrSelectedFile);
  const setPrActiveTabAction = useStore((state) => state.setPrActiveTab);
  const clearPrNavStateAction = useStore((state) => state.clearPrNavState);

  const setSelectedFile = useCallback(
    (filePath: string | null) => setPrSelectedFileAction(prKey, filePath),
    [prKey, setPrSelectedFileAction],
  );

  const setActiveTab = useCallback(
    (tab: PrDetailTab) => setPrActiveTabAction(prKey, tab),
    [prKey, setPrActiveTabAction],
  );

  const clearState = useCallback(
    () => clearPrNavStateAction(prKey),
    [prKey, clearPrNavStateAction],
  );

  const selectedCommitId = useStore(
    (state) => state.prState[prKey]?.selectedCommitId ?? null,
  );
  const selectedCommitFile = useStore(
    (state) => state.prState[prKey]?.selectedCommitFile ?? null,
  );
  const setPrSelectedCommitAction = useStore(
    (state) => state.setPrSelectedCommit,
  );
  const setPrSelectedCommitFileAction = useStore(
    (state) => state.setPrSelectedCommitFile,
  );

  const setSelectedCommit = useCallback(
    (commitId: string | null) => setPrSelectedCommitAction(prKey, commitId),
    [prKey, setPrSelectedCommitAction],
  );

  const setSelectedCommitFile = useCallback(
    (filePath: string | null) => setPrSelectedCommitFileAction(prKey, filePath),
    [prKey, setPrSelectedCommitFileAction],
  );

  return {
    selectedFile,
    activeTab,
    selectedCommitId,
    selectedCommitFile,
    setSelectedFile,
    setActiveTab,
    setSelectedCommit,
    setSelectedCommitFile,
    clearState,
  };
}

// Hook for diff file tree width
export function useDiffFileTreeWidth() {
  const width = useStore((state) => state.diffFileTreeWidth);
  const setWidth = useStore((state) => state.setDiffFileTreeWidth);
  return { width, setWidth, minWidth: MIN_DIFF_FILE_TREE_WIDTH };
}

// Hook for sidebar width
export function useSidebarWidth() {
  const width = useStore((state) => state.sidebarWidth);
  const setWidth = useStore((state) => state.setSidebarWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_SIDEBAR_WIDTH,
    maxWidth: MAX_SIDEBAR_WIDTH,
  };
}

// Hook for debug messages pane width
export function useDebugMessagesPaneWidth() {
  const width = useStore((state) => state.debugMessagesPaneWidth);
  const setWidth = useStore((state) => state.setDebugMessagesPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_DEBUG_MESSAGES_PANE_WIDTH,
    maxWidth: MAX_DEBUG_MESSAGES_PANE_WIDTH,
  };
}

// Hook for file explorer tree width
export function useFileExplorerTreeWidth() {
  const width = useStore((state) => state.fileExplorerTreeWidth);
  const setWidth = useStore((state) => state.setFileExplorerTreeWidth);
  return { width, setWidth };
}

// Hook for file explorer pane width
export function useFileExplorerPaneWidth() {
  const width = useStore((state) => state.fileExplorerPaneWidth);
  const setWidth = useStore((state) => state.setFileExplorerPaneWidth);
  return { width, setWidth };
}

// Hook for the lightweight mobile dev pane width
export function useMobileDevPaneWidth() {
  const width = useStore((state) => state.mobileDevPaneWidth);
  const setWidth = useStore((state) => state.setMobileDevPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_MOBILE_DEV_PANE_WIDTH,
    maxWidth: MAX_MOBILE_DEV_PANE_WIDTH,
  };
}

// Hook for run command logs pane width
export function useCommandLogsPaneWidth() {
  const width = useStore((state) => state.commandLogsPaneWidth);
  const setWidth = useStore((state) => state.setCommandLogsPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_COMMAND_LOGS_PANE_WIDTH,
    maxWidth: MAX_COMMAND_LOGS_PANE_WIDTH,
  };
}

// Hook for the project panel's terminal pane width
export function useProjectTerminalPaneWidth() {
  const width = useStore((state) => state.projectTerminalPaneWidth);
  const setWidth = useStore((state) => state.setProjectTerminalPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_PROJECT_TERMINAL_PANE_WIDTH,
    maxWidth: MAX_PROJECT_TERMINAL_PANE_WIDTH,
  };
}

// Hook for PR draft state (persisted per-task, cleaned up with task)
export function usePrDraftState(taskId: string) {
  const prDraft = useStore((state) => state.taskState[taskId]?.prDraft);
  const setPrDraftAction = useStore((state) => state.setPrDraft);

  const clearPrDraftAction = useStore((state) => state.clearPrDraft);

  const setPrDraft = useCallback(
    (draft: Partial<PrDraft>) => setPrDraftAction(taskId, draft),
    [taskId, setPrDraftAction],
  );
  const clearPrDraft = useCallback(
    () => clearPrDraftAction(taskId),
    [taskId, clearPrDraftAction],
  );

  return { prDraft, setPrDraft, clearPrDraft };
}

/** True when a task has PR draft content worth surfacing in the task menu. */
export function useHasPrDraft(taskId: string): boolean {
  return useStore((state) => {
    const draft = state.taskState[taskId]?.prDraft;
    // Images count: a draft of screenshots with no prose is still real work,
    // and without this its files would be invisible to the user.
    return !!(
      draft?.title?.trim() ||
      draft?.description?.trim() ||
      draft?.images?.length
    );
  });
}

// Hook for tool diff preview pane width
export function useToolDiffPreviewPaneWidth() {
  const width = useStore((state) => state.toolDiffPreviewPaneWidth);
  const setWidth = useStore((state) => state.setToolDiffPreviewPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_TOOL_DIFF_PREVIEW_PANE_WIDTH,
    maxWidth: MAX_TOOL_DIFF_PREVIEW_PANE_WIDTH,
  };
}

// Hook for the task file preview pane width
export function useFilePreviewPaneWidth() {
  const width = useStore((state) => state.filePreviewPaneWidth);
  const setWidth = useStore((state) => state.setFilePreviewPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_FILE_PREVIEW_PANE_WIDTH,
    maxWidth: MAX_FILE_PREVIEW_PANE_WIDTH,
  };
}

// Hook for the project panel's commit diff pane width
export function useCommitDiffPaneWidth() {
  const width = useStore((state) => state.commitDiffPaneWidth);
  const setWidth = useStore((state) => state.setCommitDiffPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_COMMIT_DIFF_PANE_WIDTH,
    maxWidth: MAX_COMMIT_DIFF_PANE_WIDTH,
  };
}

// Hook for the project panel's active tasks rail width
export function useTasksRailWidth() {
  const width = useStore((state) => state.tasksRailWidth);
  const setWidth = useStore((state) => state.setTasksRailWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_TASKS_RAIL_WIDTH,
    maxWidth: MAX_TASKS_RAIL_WIDTH,
  };
}

// Hook for mobile preview pane width
export function useMobilePreviewPaneWidth() {
  const width = useStore((state) => state.mobilePreviewPaneWidth);
  const setWidth = useStore((state) => state.setMobilePreviewPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_MOBILE_PREVIEW_PANE_WIDTH,
    maxWidth: MAX_MOBILE_PREVIEW_PANE_WIDTH,
  };
}

// Hook for mobile preview frame rate
export function useMobilePreviewFps() {
  const fps = useStore((state) => state.mobilePreviewFps);
  const setFps = useStore((state) => state.setMobilePreviewFps);
  return { fps, setFps };
}

export function useMobilePreviewQuality() {
  const quality = useStore((state) => state.mobilePreviewQuality);
  const setQuality = useStore((state) => state.setMobilePreviewQuality);
  return { quality, setQuality };
}

export function useMobilePreviewShowGestures() {
  const showGestures = useStore((state) => state.mobilePreviewShowGestures);
  const setShowGestures = useStore(
    (state) => state.setMobilePreviewShowGestures,
  );
  return { showGestures, setShowGestures };
}

export function useMobilePreviewDevicePreferences(platform: MobilePlatform) {
  const favoriteDeviceIds = useStore(
    (state) =>
      state.mobilePreviewFavoriteDeviceIdsByPlatform[platform] ??
      EMPTY_MOBILE_PREVIEW_DEVICE_IDS,
  );
  const toggleFavoriteDeviceIdAction = useStore(
    (state) => state.toggleMobilePreviewFavoriteDeviceId,
  );

  const toggleFavoriteDeviceId = useCallback(
    (deviceId: string) => toggleFavoriteDeviceIdAction(platform, deviceId),
    [platform, toggleFavoriteDeviceIdAction],
  );

  return {
    favoriteDeviceIds,
    toggleFavoriteDeviceId,
  };
}

export function useMobilePreviewDeviceSelection({
  key,
  legacyKey,
}: {
  key: string;
  legacyKey?: string;
}) {
  const visibleDeviceIdsByPlatform = useStore(
    (state) => state.mobilePreviewVisibleDeviceIdsByPlatform,
  );
  const selectedDevice = useStore(
    (state) => {
      if (Object.hasOwn(state.mobilePreviewSelectedDeviceByKey, key)) {
        return state.mobilePreviewSelectedDeviceByKey[key] ?? null;
      }
      return legacyKey
        ? (state.mobilePreviewSelectedDeviceByKey[legacyKey] ?? null)
        : null;
    },
  );
  const setVisibleDeviceIdsAction = useStore(
    (state) => state.setMobilePreviewVisibleDeviceIds,
  );
  const setSelectedDeviceAction = useStore(
    (state) => state.setMobilePreviewSelectedDevice,
  );
  const migrateDeviceSelection = useStore(
    (state) => state.migrateMobilePreviewDeviceSelection,
  );

  useEffect(() => {
    if (legacyKey && legacyKey !== key) {
      migrateDeviceSelection(key, legacyKey);
    }
  }, [key, legacyKey, migrateDeviceSelection]);

  const setVisibleDeviceIdsByPlatform = setVisibleDeviceIdsAction;
  const setSelectedDevice = useCallback(
    (device: MobilePreviewSelectedDevice | null) =>
      setSelectedDeviceAction(key, device),
    [key, setSelectedDeviceAction],
  );

  return {
    selectedDevice,
    setSelectedDevice,
    setVisibleDeviceIdsByPlatform,
    visibleDeviceIdsByPlatform,
  };
}

// Hook for work item comments pane width
export function useWorkItemCommentsPaneWidth() {
  const width = useStore((state) => state.workItemCommentsPaneWidth);
  const setWidth = useStore((state) => state.setWorkItemCommentsPaneWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_WORK_ITEM_COMMENTS_PANE_WIDTH,
    maxWidth: MAX_WORK_ITEM_COMMENTS_PANE_WIDTH,
  };
}

// Hook for skills rail width (settings panel)
export function useSkillsRailWidth() {
  const width = useStore((state) => state.skillsRailWidth);
  const setWidth = useStore((state) => state.setSkillsRailWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_SKILLS_RAIL_WIDTH,
    maxWidth: MAX_SKILLS_RAIL_WIDTH,
  };
}

// Hook for snippets rail width (settings panel)
export function useSnippetsRailWidth() {
  const width = useStore((state) => state.snippetsRailWidth);
  const setWidth = useStore((state) => state.setSnippetsRailWidth);
  return {
    width,
    setWidth,
    minWidth: MIN_SNIPPETS_RAIL_WIDTH,
    maxWidth: MAX_SNIPPETS_RAIL_WIDTH,
  };
}

export function useProjectPane(projectId: string) {
  const pane = useStore((state) => state.projectPanes[projectId] ?? null);
  const updatePane = useStore((state) => state.setProjectPane);
  const setPane = useCallback((value: ProjectPane) => updatePane(projectId, value), [projectId, updatePane]);
  return { pane, setPane };
}
