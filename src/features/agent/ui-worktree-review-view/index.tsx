import { FileX, FolderX, Loader2, RefreshCw } from 'lucide-react';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';


import {
  api,
  type FileAnnotation,
  type WorktreeCommit,
  type WorktreeDiffFile,
} from '@/lib/api';
import type { DiffFile, DiffFileStatus } from '@/features/common/ui-file-diff';
import {
  diffFileSignature,
  useDiffReview,
  useDiffTabs,
} from '@/stores/diff-review';
import {
  DiffFileTree,
  DiffReviewBar,
  DiffTabStrip,
  FileDiffContent,
  normalizeWorktreeStatus,
  ReviewProgress,
} from '@/features/common/ui-file-diff';
import { isImagePath, isSvgPath } from '@shared/image-types';
import { type ReviewMode, useDiffFileTreeWidth } from '@/stores/navigation';
import {
  type ReviewPresetId,
  useReviewCommentsByCommitFile,
  useReviewCommentsByFile,
  useReviewCommentsForCommitFile,
  useReviewCommentsForFile,
  useReviewCommentsStore,
} from '@/stores/review-comments';
import {
  useTaskReviewDraftCountByFile,
  useTaskReviewFileDrafts,
} from '@/stores/task-review-comment-drafts';
import {
  useWorktreeCommitDiff,
  useWorktreeCommitFileContent,
  useWorktreeCommits,
  useWorktreeDiff,
  useWorktreeFileContent,
  useWorktreeLocalChanges,
  useWorktreeLocalFileContent,
} from '@/hooks/use-worktree-diff';
import { commitIgnoreMatchPaths } from '@shared/commit-ignore';
import { getFilesWithAnnotations } from '@/features/agent/ui-diff-annotation';
import type { PromptImagePart } from '@shared/agent-backend-types';
import { DiffSplitContext } from '@/features/agent/ui-diff-view/use-divider-resize';
import { Separator } from '@/common/ui/separator';
import { SummaryPanel } from '@/features/agent/ui-summary-panel';
import { TaskTodoDropdown } from '@/features/task/ui-task-todo-dropdown';
import { useBackgroundJobsStore } from '@/stores/background-jobs';
import { useCommands } from '@/common/hooks/use-commands';
import { useCommitIgnore } from '@/hooks/use-commit-ignore';
import { useHorizontalResize } from '@/hooks/use-horizontal-resize';
import { useSpreadsheetFile } from '@/hooks/use-spreadsheet-file';
import { useTaskSummary } from '@/hooks/use-task-summary';
import { WorktreeActions } from '@/features/agent/ui-worktree-actions';



import { ReviewCommitsPanel } from './review-commits-panel';
import { ReviewFilesTree } from './review-files-tree';
import { ReviewModeTabs } from './review-mode-tabs';

const HEADER_HEIGHT_CLS = `h-[40px] shrink-0`;

/** Stable empty set so a not-yet-loaded ignore file can't churn renders. */
const EMPTY_PATH_SET: ReadonlySet<string> = new Set<string>();

export function WorktreeReviewView(props: React.ComponentProps<typeof WorktreeReviewContent>) {
  const split = useState(0.5);
  return (
    <DiffSplitContext.Provider value={split}>
      <WorktreeReviewContent {...props} />
    </DiffSplitContext.Provider>
  );
}

function WorktreeReviewContent({
  taskId,
  projectId,
  selectedFilePath,
  onSelectFile,
  branchName,
  sourceBranch,
  defaultBranch,
  protectedBranches,
  taskName,
  hasRepoLink,
  pullRequestUrl,
  onMergeStarted,
  onOpenPrView,
  bottomPadding = 0,
  collapsedFolders,
  onToggleFolder,
  reviewMode,
  onReviewModeChange,
  fileExplorerRootPath,
  fileExplorerSelectedFile,
  onFileExplorerSelectFile,
  fileExplorerExpandedDirs,
  onFileExplorerToggleDir,
  fileExplorerHideUnchanged,
  onFileExplorerToggleHideUnchanged: _onFileExplorerToggleHideUnchanged,
  showWorktreeActions = true,
  gitReviewEnabled = true,
}: {
  taskId: string;
  projectId: string;
  selectedFilePath: string | null;
  onSelectFile: (path: string | null) => void;
  branchName: string;
  sourceBranch: string | null;
  defaultBranch: string | null;
  protectedBranches: string[];
  taskName: string | null;
  hasRepoLink: boolean;
  pullRequestUrl: string | null;
  onMergeStarted: () => void;
  onOpenPrView: () => void;
  bottomPadding?: number;
  /** Set of collapsed folder paths in the diff file tree */
  collapsedFolders?: Set<string>;
  /** Callback when a folder is toggled in the diff file tree */
  onToggleFolder?: (path: string) => void;
  reviewMode: ReviewMode;
  onReviewModeChange: (mode: ReviewMode) => void;
  fileExplorerRootPath: string | null;
  fileExplorerSelectedFile: string | null;
  onFileExplorerSelectFile: (path: string) => void;
  fileExplorerExpandedDirs: Set<string>;
  onFileExplorerToggleDir: (path: string) => void;
  fileExplorerHideUnchanged: boolean;
  onFileExplorerToggleHideUnchanged: () => void;
  showWorktreeActions?: boolean;
  gitReviewEnabled?: boolean;
}) {
  const effectiveReviewMode = gitReviewEnabled ? reviewMode : 'files';
  const { data, isLoading, error, refresh } = useWorktreeDiff(
    taskId,
    gitReviewEnabled,
  );
  const { data: summary, isLoading: isSummaryLoading } = useTaskSummary(taskId);
  const { data: commits, isLoading: isCommitsLoading } = useWorktreeCommits(
    taskId,
    gitReviewEnabled,
  );
  const { data: localChanges, isLoading: isLocalChangesLoading, refetch: refetchLocalChanges } =
    useWorktreeLocalChanges(taskId, gitReviewEnabled && effectiveReviewMode === 'unstaged');
  const [localSelection, setLocalSelection] = useState<{
    scope: 'staged' | 'unstaged';
    path: string;
  } | null>(null);

  // Commit selection state
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(
    null,
  );
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(
    null,
  );
  const { data: commitDiffFiles } = useWorktreeCommitDiff(
    taskId,
    selectedCommitHash,
  );

  const handleSelectCommit = useCallback((hash: string | null) => {
    setSelectedCommitHash(hash);
    setSelectedCommitFile(null); // reset file when commit changes
  }, []);

  // Convert commit diff files to DiffFile format for DiffFileTree
  const commitDiffFilesForTree: DiffFile[] = useMemo(() => {
    return (commitDiffFiles ?? []).map((f) => ({
      path: f.path,
      status: normalizeWorktreeStatus(f.status),
    }));
  }, [commitDiffFiles]);

  const queryClient = useQueryClient();
  const addRunningJob = useBackgroundJobsStore((state) => state.addRunningJob);
  const markJobSucceeded = useBackgroundJobsStore(
    (state) => state.markJobSucceeded,
  );
  const markJobFailed = useBackgroundJobsStore((state) => state.markJobFailed);
  const isSummaryJobRunning = useBackgroundJobsStore((state) =>
    state.jobs.some(
      (job) =>
        job.status === 'running' &&
        job.type === 'summary-generation' &&
        job.taskId === taskId,
    ),
  );
  const {
    width: fileTreeWidth,
    setWidth: setFileTreeWidth,
    minWidth,
  } = useDiffFileTreeWidth();
  const { containerRef, isDragging, handleMouseDown } = useHorizontalResize({
    initialWidth: fileTreeWidth,
    minWidth,
    maxWidthFraction: 0.5,
    onWidthChange: setFileTreeWidth,
  });

  // Get annotations from summary (memoized to avoid recreating array on each render)
  const annotations: FileAnnotation[] = useMemo(() => {
    return summary?.annotations ?? [];
  }, [summary?.annotations]);

  // Review comments state
  const commentCountByFile = useReviewCommentsByFile(taskId);
  const draftCountByFile = useTaskReviewDraftCountByFile({ taskId });
  const commitCommentCountByFile = useReviewCommentsByCommitFile({
    taskId,
    commitHash: selectedCommitHash,
  });
  const commitDraftCountByFile = useTaskReviewDraftCountByFile({
    taskId,
    commitHash: selectedCommitHash,
  });
  const addComment = useReviewCommentsStore((s) => s.addComment);
  const removeComment = useReviewCommentsStore((s) => s.removeComment);
  const updateComment = useReviewCommentsStore((s) => s.updateComment);
  const resolveComment = useReviewCommentsStore((s) => s.resolveComment);

  const handleAddReviewComment = useCallback(
    (params: {
      filePath: string;
      lineStart: number;
      lineEnd?: number;
      selectedText?: string;
      body: string;
      presets: ReviewPresetId[];
      images?: PromptImagePart[];
      commitHash?: string;
    }) => {
      addComment(taskId, {
        commentKind: 'diff',
        anchor: {
          filePath: params.filePath,
          lineStart: params.lineStart,
          lineEnd: params.lineEnd,
          selectedText: params.selectedText,
        },
        commitHash: params.commitHash,
        body: params.body,
        images: params.images,
        presets: params.presets,
        status: 'open',
        resolved: false,
      });
    },
    [taskId, addComment],
  );

  const handleDeleteReviewComment = useCallback(
    (commentId: string) => {
      removeComment(taskId, commentId);
    },
    [taskId, removeComment],
  );

  const handleEditReviewComment = useCallback(
    (commentId: string, newBody: string, newImages: PromptImagePart[]) => {
      updateComment(taskId, commentId, {
        body: newBody,
        images: newImages.length > 0 ? newImages : undefined,
      });
    },
    [taskId, updateComment],
  );

  const handleResolveReviewComment = useCallback(
    (commentId: string) => {
      resolveComment(taskId, commentId);
    },
    [taskId, resolveComment],
  );

  // Handle summary generation
  const handleGenerateSummary = useCallback(() => {
    if (!gitReviewEnabled || isSummaryJobRunning) {
      return;
    }

    const jobId = addRunningJob({
      type: 'summary-generation',
      title: 'Generating git diff summary',
      taskId,
      details: {
        taskName,
      },
    });

    void api.tasks.summary
      .generate(taskId)
      .then((generatedSummary) => {
        queryClient.setQueryData(
          ['task-summary', generatedSummary.taskId],
          generatedSummary,
        );
        queryClient.invalidateQueries({
          queryKey: ['task-summary', generatedSummary.taskId],
        });
        markJobSucceeded(jobId, { taskId: generatedSummary.taskId });
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : 'Failed to generate summary';
        markJobFailed(jobId, message);
      });
  }, [
    gitReviewEnabled,
    isSummaryJobRunning,
    addRunningJob,
    taskId,
    taskName,
    queryClient,
    markJobSucceeded,
    markJobFailed,
  ]);

  // Keyboard shortcut for generating summary (cmd+shift+s)
  useCommands(
    'worktree-diff-view-summary',
    gitReviewEnabled
      ? [
          {
            label: 'Generate Summary',
            shortcut: 'cmd+shift+s',
            handler: () => {
              if (!summary && !isSummaryJobRunning) {
                handleGenerateSummary();
              }
            },
          },
        ]
      : [],
  );

  // Keyboard shortcut for opening submit review overlay (cmd+enter)
  const selectedFile =
    selectedFilePath && data?.files
      ? (data.files.find((f) => f.path === selectedFilePath) ?? null)
      : null;

  // Convert worktree files to unified DiffFile format for the tree
  const diffFiles: DiffFile[] = useMemo(() => {
    return (data?.files ?? []).map((f) => ({
      path: f.path,
      status: normalizeWorktreeStatus(f.status),
      additions: f.additions,
      deletions: f.deletions,
      // Carried so renames can show their source and so commit-ignore matching
      // sees both ends of the rename, like the main process does.
      ...(f.originalPath ? { originalPath: f.originalPath } : {}),
    }));
  }, [data]);

  // Content of the file under review. Shares the query cache with the diff
  // pane below, so this is a cache read rather than a second fetch.
  const selectedFileContent = useWorktreeFileContent(
    gitReviewEnabled ? taskId : null,
    selectedFilePath,
    selectedFile?.status ?? null,
    selectedFile?.originalPath,
  ).data;

  /**
   * Fingerprint of each file's current diff. Compared against the fingerprint
   * stored when the file was marked reviewed, so files that changed afterwards
   * surface as "changed since reviewed" instead of silently staying green.
   * The open file also gets a content hash, which catches same-size edits.
   */
  const diffSignatures = useMemo(() => {
    const map = new Map<string, string>();
    for (const file of diffFiles) {
      map.set(
        file.path,
        diffFileSignature({
          ...file,
          content:
            file.path === selectedFilePath
              ? selectedFileContent?.newContent
              : undefined,
        }),
      );
    }
    return map;
  }, [diffFiles, selectedFilePath, selectedFileContent?.newContent]);
  // ── per-file review state + open tabs ──
  const {
    reviewed,
    stale,
    treatment,
    autoReviewedBy,
    setReviewed,
    cycleTreatment,
  } = useDiffReview(taskId, diffSignatures);
  const {
    tabs,
    groups,
    setTabs,
    setGroups,
    openTab,
    closeTabs,
    pruneToPaths,
  } = useDiffTabs(taskId);
  const [tabSelection, setTabSelection] = useState<string[]>([]);

  const diffPaths = useMemo(() => diffFiles.map((f) => f.path), [diffFiles]);

  // Commit-ignored files stay listed in the review tree but dimmed — they are
  // still part of the diff, they just never get staged.
  const {
    isReady: commitIgnoreReady,
    isIgnored: isCommitIgnored,
    canUnignore: canUnignoreCommit,
    setIgnored: setCommitIgnored,
  } = useCommitIgnore(projectId);

  /**
   * A rename is ignored when either end matches, so both ends have to be
   * offered to the matcher and removed when un-ignoring — same rule the main
   * process applies to `R` entries in `git status`.
   */
  const commitIgnoreMatchPathsByFile = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const file of diffFiles) {
      map.set(
        file.path,
        commitIgnoreMatchPaths({
          path: file.path,
          originalPath: file.originalPath,
        }),
      );
    }
    return map;
  }, [diffFiles]);

  const ignoredDiffPaths = useMemo(() => {
    if (!commitIgnoreReady) return EMPTY_PATH_SET;
    return new Set(
      diffPaths.filter((path) =>
        (commitIgnoreMatchPathsByFile.get(path) ?? [path]).some(isCommitIgnored),
      ),
    );
  }, [
    commitIgnoreReady,
    diffPaths,
    commitIgnoreMatchPathsByFile,
    isCommitIgnored,
  ]);

  // Ignored by a glob that removing their own literal line would not undo.
  const patternIgnoredDiffPaths = useMemo(
    () =>
      new Set(
        [...ignoredDiffPaths].filter(
          (path) =>
            !canUnignoreCommit(commitIgnoreMatchPathsByFile.get(path) ?? [path]),
        ),
      ),
    [ignoredDiffPaths, commitIgnoreMatchPathsByFile, canUnignoreCommit],
  );

  const handleToggleCommitIgnored = useCallback(
    (paths: string[], ignored: boolean) => {
      if (ignored) {
        // Only the current path is written — the rename source is a historical
        // detail the user did not ask to pin a rule to.
        setCommitIgnored(paths, true);
        return;
      }
      setCommitIgnored(
        paths.flatMap((path) => commitIgnoreMatchPathsByFile.get(path) ?? [path]),
        false,
      );
    },
    [setCommitIgnored, commitIgnoreMatchPathsByFile],
  );
  const reviewedCount = useMemo(
    () =>
      diffPaths.filter((path) => reviewed.has(path) && !stale.has(path)).length,
    [diffPaths, reviewed, stale],
  );
  const staleCount = useMemo(
    () => diffPaths.filter((path) => stale.has(path)).length,
    [diffPaths, stale],
  );
  const allReviewed =
    diffPaths.length > 0 && reviewedCount === diffPaths.length;
  const activeIndex = selectedFilePath
    ? diffPaths.indexOf(selectedFilePath)
    : -1;

  /**
   * Opening a file keeps an existing multi-selection that already contains it
   * (⇧-click in the tab strip selects a range *and* opens the clicked tab).
   */
  const handleSelectDiffFile = useCallback(
    (path: string) => {
      openTab(path);
      setTabSelection((previous) =>
        previous.length > 1 && previous.includes(path) ? previous : [path],
      );
      onSelectFile(path);
    },
    [openTab, onSelectFile],
  );

  const goToFileAt = useCallback(
    (index: number) => {
      const path = diffPaths[Math.max(0, Math.min(diffPaths.length - 1, index))];
      if (path) handleSelectDiffFile(path);
    },
    [diffPaths, handleSelectDiffFile],
  );

  const nextUnreviewedPath = useMemo(() => {
    if (activeIndex < 0) return null;
    return (
      diffPaths
        .slice(activeIndex + 1)
        .find((path) => !reviewed.has(path) || stale.has(path)) ??
      diffPaths.find(
        (path) =>
          (!reviewed.has(path) || stale.has(path)) &&
          path !== selectedFilePath,
      ) ??
      null
    );
  }, [diffPaths, activeIndex, reviewed, stale, selectedFilePath]);

  const toggleActiveReviewed = useCallback(() => {
    if (!selectedFilePath) return;
    // A stale file re-stamps its signature instead of toggling back off.
    const isStale = stale.has(selectedFilePath);
    const wasReviewed = reviewed.has(selectedFilePath) && !isStale;
    setReviewed([selectedFilePath], !wasReviewed);
    // Marking a file reviewed moves on to the next one that still needs it.
    if (!wasReviewed && nextUnreviewedPath) {
      handleSelectDiffFile(nextUnreviewedPath);
    }
  }, [
    selectedFilePath,
    reviewed,
    stale,
    setReviewed,
    nextUnreviewedPath,
    handleSelectDiffFile,
  ]);

  const handleCloseTabs = useCallback(
    (paths: string[]) => {
      closeTabs(paths);
      setTabSelection((previous) =>
        previous.filter((path) => !paths.includes(path)),
      );
      if (selectedFilePath && paths.includes(selectedFilePath)) {
        // Fall back to the neighbouring tab, like an editor would.
        const closedAt = tabs.indexOf(selectedFilePath);
        const remaining = tabs.filter((path) => !paths.includes(path));
        const neighbour =
          remaining
            .slice()
            .reverse()
            .find((path) => tabs.indexOf(path) < closedAt) ??
          remaining.find((path) => tabs.indexOf(path) > closedAt) ??
          null;
        onSelectFile(neighbour);
      }
    },
    [closeTabs, selectedFilePath, tabs, onSelectFile],
  );

  // keep the selected file present in the tab strip
  useEffect(() => {
    if (selectedFilePath) openTab(selectedFilePath);
  }, [selectedFilePath, openTab]);

  // Drop tabs/groups for files that are no longer part of the diff.
  useEffect(() => {
    if (diffPaths.length === 0) return;
    pruneToPaths(new Set(diffPaths));
  }, [diffPaths, pruneToPaths]);

  // Keyboard shortcuts for stepping through files and marking them reviewed
  useCommands(
    'worktree-diff-view-review',
    gitReviewEnabled && effectiveReviewMode === 'changes'
      ? [
          {
            label: 'Next file',
            shortcut: 'j',
            ignoreIfInput: true,
            handler: () => goToFileAt(activeIndex + 1),
          },
          {
            label: 'Previous file',
            shortcut: 'k',
            ignoreIfInput: true,
            handler: () => goToFileAt(activeIndex - 1),
          },
          {
            label: 'Mark file reviewed',
            shortcut: 'v',
            ignoreIfInput: true,
            handler: toggleActiveReviewed,
          },
        ]
      : [],
  );

  const localFiles = useMemo(
    () => ({
      staged: (localChanges?.staged ?? []).map((file) => ({
        ...file,
        status: normalizeWorktreeStatus(file.status),
      })),
      unstaged: (localChanges?.unstaged ?? []).map((file) => ({
        ...file,
        status: normalizeWorktreeStatus(file.status),
      })),
    }),
    [localChanges],
  );
  const selectedLocalFile = localSelection
    ? (localChanges?.[localSelection.scope].find(
        (file) => file.path === localSelection.path,
      ) ?? null)
    : null;

  // Build set of files that have annotations for the tree indicator
  const filesWithAnnotations = useMemo(() => {
    return getFilesWithAnnotations(annotations);
  }, [annotations]);

  // Build diffFilesMap for the files mode (Map of absolute path -> diff info)
  const diffFilesMap = useMemo(() => {
    const map = new Map<
      string,
      { status: DiffFileStatus; additions: number; deletions: number }
    >();
    if (fileExplorerRootPath && data?.files) {
      for (const f of data.files) {
        const absPath = fileExplorerRootPath + '/' + f.path;
        map.set(absPath, {
          status: normalizeWorktreeStatus(f.status),
          additions: f.additions,
          deletions: f.deletions,
        });
      }
    }
    return map;
  }, [fileExplorerRootPath, data]);

  const fileExplorerCommentCountByFile = useMemo(() => {
    const map = new Map<string, number>();
    if (!fileExplorerRootPath) return map;

    for (const [filePath, count] of Object.entries(commentCountByFile)) {
      map.set(fileExplorerRootPath + '/' + filePath, count);
    }

    return map;
  }, [fileExplorerRootPath, commentCountByFile]);

  const fileExplorerDraftCountByFile = useMemo(() => {
    const map = new Map<string, number>();
    if (!fileExplorerRootPath) return map;

    for (const [filePath, count] of Object.entries(draftCountByFile)) {
      map.set(fileExplorerRootPath + '/' + filePath, count);
    }

    return map;
  }, [fileExplorerRootPath, draftCountByFile]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-ink-3 h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
        <p className="text-status-fail">Failed to load diff</p>
        <button
          onClick={refresh}
          className="bg-glass-medium text-ink-1 hover:bg-bg-3 flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  if (data?.worktreeDeleted) {
    return (
      <div className="text-ink-3 flex h-full flex-col items-center justify-center gap-2">
        <FolderX className="h-8 w-8" />
        <p>Worktree has been deleted</p>
        <p className="text-ink-4 text-xs">
          The diff view is no longer available
        </p>
      </div>
    );
  }

  const files = data?.files ?? [];

  if (files.length === 0 && effectiveReviewMode === 'changes') {
    return (
      <div className="text-ink-3 flex h-full flex-col items-center justify-center gap-3">
        <FileX className="h-8 w-8" />
        <p>No changes yet</p>
        <button
          onClick={refresh}
          className="bg-glass-medium text-ink-1 hover:bg-bg-3 flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>
    );
  }

  if (isLocalChangesLoading && effectiveReviewMode === 'unstaged') {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-ink-3 h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={clsx('flex h-full', isDragging && 'select-none')}
    >
      {/* File tree sidebar */}
      <div
        className="panel-edge-shadow-r relative flex shrink-0 flex-col"
        style={{ width: fileTreeWidth }}
      >
        <div
          className={clsx(
            'flex min-w-0 items-center justify-between gap-1 px-1 py-1',
            HEADER_HEIGHT_CLS,
          )}
        >
          <ReviewModeTabs
            activeMode={effectiveReviewMode}
            onModeChange={onReviewModeChange}
            changedFilesCount={files.length}
            localChangesCount={localFiles.staged.length + localFiles.unstaged.length}
            commitsCount={commits?.length}
            showGitModes={gitReviewEnabled}
          />
          <div className="flex shrink-0 items-center gap-0.5">
            <TaskTodoDropdown taskId={taskId} />
            {gitReviewEnabled && (
              <button
                onClick={() => {
                  refresh();
                  void refetchLocalChanges();
                }}
                className="text-ink-3 hover:bg-glass-medium hover:text-ink-1 rounded p-1 transition-colors"
                title="Refresh"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <Separator />
        <div
          className={clsx(
            'flex min-h-0 flex-1 flex-col',
            effectiveReviewMode === 'changes'
              ? 'overflow-hidden'
              : 'overflow-y-auto',
          )}
          style={
            bottomPadding > 0 ? { paddingBottom: bottomPadding } : undefined
          }
        >
          {effectiveReviewMode === 'changes' && (
            <>
              <ReviewProgress
                reviewedCount={reviewedCount}
                staleCount={staleCount}
                totalCount={diffPaths.length}
                treatment={treatment}
                onCycleTreatment={cycleTreatment}
              />
              <div className="min-h-0 flex-1 overflow-y-auto">
                <DiffFileTree
                  files={diffFiles}
                  selectedPath={selectedFilePath}
                  onSelectFile={handleSelectDiffFile}
                  filesWithAnnotations={filesWithAnnotations}
                  commentCountByFile={commentCountByFile}
                  draftCountByFile={draftCountByFile}
                  collapsedFolders={collapsedFolders}
                  onToggleFolder={onToggleFolder}
                  reviewedPaths={reviewed}
                  stalePaths={stale}
                  onToggleReviewed={setReviewed}
                  reviewedTreatment={treatment}
                  autoReviewedBy={autoReviewedBy}
                  ignoredPaths={ignoredDiffPaths}
                  patternIgnoredPaths={patternIgnoredDiffPaths}
                  onToggleIgnored={handleToggleCommitIgnored}
                  stickyFolders
                />
              </div>
              {gitReviewEnabled && (
                <div className="max-h-full min-h-0 shrink-0 overflow-y-auto">
                  <WorktreeActions
                    taskId={taskId}
                    projectId={projectId}
                    branchName={branchName}
                    sourceBranch={sourceBranch}
                    defaultBranch={defaultBranch}
                    protectedBranches={protectedBranches}
                    hasRepoLink={hasRepoLink}
                    pullRequestUrl={pullRequestUrl}
                    onMergeStarted={onMergeStarted}
                    onOpenPrView={onOpenPrView}
                    showBranchActions={showWorktreeActions}
                  />
                </div>
              )}
            </>
          )}
          {effectiveReviewMode === 'unstaged' && (
            <LocalChangesSidebar
              staged={localFiles.staged}
              unstaged={localFiles.unstaged}
              selected={localSelection}
              onSelect={setLocalSelection}
              collapsedFolders={collapsedFolders}
              onToggleFolder={onToggleFolder}
            />
          )}
          {effectiveReviewMode === 'files' && fileExplorerRootPath && (
            <ReviewFilesTree
              rootPath={fileExplorerRootPath}
              selectedFilePath={fileExplorerSelectedFile}
              onSelectFile={onFileExplorerSelectFile}
              expandedDirs={fileExplorerExpandedDirs}
              onToggleDir={onFileExplorerToggleDir}
              diffFiles={diffFilesMap}
              hideUnchanged={fileExplorerHideUnchanged}
              commentCountsByFile={fileExplorerCommentCountByFile}
              draftCountsByFile={fileExplorerDraftCountByFile}
            />
          )}
          {effectiveReviewMode === 'commits' && (
            <CommitsSidebarSplit
              commits={commits ?? []}
              isCommitsLoading={isCommitsLoading}
              selectedCommitHash={selectedCommitHash}
              onSelectCommit={handleSelectCommit}
              commitDiffFiles={commitDiffFilesForTree}
              selectedCommitFile={selectedCommitFile}
              onSelectCommitFile={setSelectedCommitFile}
              commitDiffFilesCount={commitDiffFiles?.length ?? 0}
              commentCountByFile={commitCommentCountByFile}
              draftCountByFile={commitDraftCountByFile}
            />
          )}
        </div>
        {/* Resize handle */}
        <div
          onMouseDown={handleMouseDown}
          className={clsx(
            'hover:bg-acc/50 absolute top-0 right-0 h-full w-1 cursor-col-resize transition-colors',
            isDragging && 'bg-acc/50',
          )}
        />
      </div>

      {/* Diff content */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {effectiveReviewMode === 'changes' && (
          <>
            {/* Summary panel at top */}
            <SummaryPanel
              summary={summary?.summary ?? null}
              isLoading={isSummaryJobRunning || isSummaryLoading}
              onGenerate={handleGenerateSummary}
            />

            <DiffTabStrip
              tabs={tabs}
              files={diffFiles}
              activePath={selectedFilePath}
              reviewedPaths={reviewed}
              stalePaths={stale}
              groups={groups}
              selection={tabSelection}
              onSelect={handleSelectDiffFile}
              onClose={handleCloseTabs}
              onSetTabs={setTabs}
              onSetGroups={setGroups}
              onSetSelection={setTabSelection}
              onToggleReviewed={setReviewed}
            />

            {/* File diff content */}
            <div
              className="min-h-0 flex-1 overflow-auto"
              style={
                bottomPadding > 0 && !selectedFile
                  ? { paddingBottom: bottomPadding }
                  : undefined
              }
            >
              {selectedFile ? (
                <WorktreeFileDiffContent
                  file={selectedFile}
                  taskId={taskId}
                  headerClassName={HEADER_HEIGHT_CLS}
                  annotations={annotations}
                  onAddReviewComment={handleAddReviewComment}
                  onDeleteReviewComment={handleDeleteReviewComment}
                  onEditReviewComment={handleEditReviewComment}
                  onResolveReviewComment={handleResolveReviewComment}
                />
              ) : (
                <div className="text-ink-3 flex h-full items-center justify-center">
                  <p>Select a file to view changes</p>
                </div>
              )}
            </div>

            {selectedFilePath && activeIndex >= 0 && (
              <div
                style={
                  bottomPadding > 0
                    ? { marginBottom: bottomPadding }
                    : undefined
                }
              >
                <DiffReviewBar
                  index={activeIndex}
                  total={diffPaths.length}
                  isReviewed={reviewed.has(selectedFilePath)}
                  isStale={stale.has(selectedFilePath)}
                  nextFileName={
                    nextUnreviewedPath
                      ? (nextUnreviewedPath.split('/').pop() ?? null)
                      : null
                  }
                  allReviewed={allReviewed}
                  onPrev={() => goToFileAt(activeIndex - 1)}
                  onNext={() => goToFileAt(activeIndex + 1)}
                  onToggleReviewed={toggleActiveReviewed}
                />
              </div>
            )}
          </>
        )}
        {effectiveReviewMode === 'unstaged' && (
          <div className="flex-1 overflow-auto">
            {selectedLocalFile && localSelection ? (
              <LocalFileDiffContent
                taskId={taskId}
                file={selectedLocalFile}
                scope={localSelection.scope}
              />
            ) : (
              <div className="text-ink-3 flex h-full flex-col items-center justify-center gap-2">
                <FileX className="h-8 w-8" />
                <p>
                  {localFiles.staged.length + localFiles.unstaged.length === 0
                    ? 'No staged or unstaged changes'
                    : 'Select a file to view changes'}
                </p>
                <button
                  onClick={() => void refetchLocalChanges()}
                  className="bg-glass-medium text-ink-1 hover:bg-bg-3 flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
                >
                  <RefreshCw className="h-4 w-4" />
                  Refresh
                </button>
              </div>
            )}
          </div>
        )}
        {effectiveReviewMode === 'files' && (
          <div
            className="flex-1 overflow-auto"
            style={
              bottomPadding > 0 ? { paddingBottom: bottomPadding } : undefined
            }
          >
            {fileExplorerSelectedFile && fileExplorerRootPath ? (
              <ReviewFileContentPane
                taskId={taskId}
                filePath={fileExplorerSelectedFile}
                rootPath={fileExplorerRootPath}
                diffFilesMap={diffFilesMap}
                annotations={annotations}
                onAddReviewComment={handleAddReviewComment}
                onDeleteReviewComment={handleDeleteReviewComment}
                onEditReviewComment={handleEditReviewComment}
                onResolveReviewComment={handleResolveReviewComment}
              />
            ) : (
              <div className="text-ink-3 flex h-full items-center justify-center">
                <p>Select a file to view</p>
              </div>
            )}
          </div>
        )}
        {effectiveReviewMode === 'commits' && (
          <div
            className="flex-1 overflow-auto"
            style={
              bottomPadding > 0 ? { paddingBottom: bottomPadding } : undefined
            }
          >
            {selectedCommitHash && selectedCommitFile ? (
              <CommitFileDiffContent
                taskId={taskId}
                commitHash={selectedCommitHash}
                filePath={selectedCommitFile}
                status={
                  commitDiffFiles?.find((f) => f.path === selectedCommitFile)
                    ?.status ?? 'modified'
                }
                onAddReviewComment={handleAddReviewComment}
                onDeleteReviewComment={handleDeleteReviewComment}
                onEditReviewComment={handleEditReviewComment}
                onResolveReviewComment={handleResolveReviewComment}
              />
            ) : selectedCommitHash ? (
              <div className="text-ink-3 flex h-full items-center justify-center">
                <p>Select a file to view changes</p>
              </div>
            ) : (
              <div className="text-ink-3 flex h-full items-center justify-center text-sm">
                <p>Select a commit to view its changes</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function LocalChangesSidebar({
  staged,
  unstaged,
  selected,
  onSelect,
  collapsedFolders,
  onToggleFolder,
}: {
  staged: DiffFile[];
  unstaged: DiffFile[];
  selected: { scope: 'staged' | 'unstaged'; path: string } | null;
  onSelect: (selection: { scope: 'staged' | 'unstaged'; path: string }) => void;
  collapsedFolders?: Set<string>;
  onToggleFolder?: (path: string) => void;
}) {
  const renderSection = (label: string, scope: 'staged' | 'unstaged', files: DiffFile[]) => (
    <section>
      <div className="text-ink-3 border-glass-border bg-bg-1 border-y px-3 py-1.5 font-mono text-[10px] font-semibold tracking-wide uppercase">
        {label} <span className="text-ink-4">{files.length}</span>
      </div>
      {files.length > 0 ? (
        <DiffFileTree
          files={files}
          selectedPath={selected?.scope === scope ? selected.path : null}
          onSelectFile={(path) => onSelect({ scope, path })}
          collapsedFolders={collapsedFolders}
          onToggleFolder={onToggleFolder}
        />
      ) : (
        <div className="text-ink-4 px-3 py-2 text-xs">No {label.toLowerCase()} changes</div>
      )}
    </section>
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {renderSection('Staged', 'staged', staged)}
      {renderSection('Unstaged', 'unstaged', unstaged)}
    </div>
  );
}

function LocalFileDiffContent({
  taskId,
  file,
  scope,
}: {
  taskId: string;
  file: WorktreeDiffFile;
  scope: 'staged' | 'unstaged';
}) {
  const { data, isLoading, error } = useWorktreeLocalFileContent(
    taskId,
    file.path,
    file.status,
    scope,
    file.originalPath,
  );

  if (error) {
    return (
      <div className="text-ink-3 flex h-full items-center justify-center">
        <p className="text-status-fail">Failed to load file content</p>
      </div>
    );
  }

  return (
    <FileDiffContent
      file={{
        path: file.path,
        status: normalizeWorktreeStatus(file.status),
        originalPath: file.originalPath,
      }}
      oldContent={data?.oldContent ?? ''}
      newContent={data?.newContent ?? ''}
      isLoading={isLoading}
      isBinary={data?.isBinary}
      oldImageDataUrl={data?.oldImageDataUrl}
      newImageDataUrl={data?.newImageDataUrl}
      oldSpreadsheetBase64={data?.oldSpreadsheetBase64}
      newSpreadsheetBase64={data?.newSpreadsheetBase64}
      spreadsheetTooLarge={data?.spreadsheetTooLarge}
      headerClassName={HEADER_HEIGHT_CLS}
    />
  );
}

function WorktreeFileDiffContent({
  file,
  headerClassName,
  taskId,
  annotations,
  onAddReviewComment,
  onDeleteReviewComment,
  onEditReviewComment,
  onResolveReviewComment,
}: {
  file: WorktreeDiffFile;
  headerClassName?: string;
  taskId: string;
  annotations?: FileAnnotation[];
  onAddReviewComment?: (params: {
    filePath: string;
    lineStart: number;
    lineEnd?: number;
    selectedText?: string;
    body: string;
    presets: ReviewPresetId[];
    images?: PromptImagePart[];
    commitHash?: string;
  }) => void;
  onDeleteReviewComment?: (commentId: string) => void;
  onEditReviewComment?: (
    commentId: string,
    newBody: string,
    newImages: PromptImagePart[],
  ) => void;
  onResolveReviewComment?: (commentId: string) => void;
}) {
  const { data, isLoading, error } = useWorktreeFileContent(
    taskId,
    file.path,
    file.status,
    file.originalPath,
  );

  // Get review comments for this specific file
  const fileReviewComments = useReviewCommentsForFile(taskId, file.path);
  const { setDraft, clearDraft, getBody, defaultCommentFormLineRanges } =
    useTaskReviewFileDrafts({ taskId, filePath: file.path });

  const handleReviewDraftBodyChange = useCallback(
    (body: string, lineStart: number, lineEnd?: number) => {
      if (body.trim()) {
        setDraft({ body, lineStart, lineEnd });
      } else {
        clearDraft(lineStart, lineEnd);
      }
    },
    [setDraft, clearDraft],
  );

  if (error) {
    return (
      <div className="text-ink-3 flex h-full flex-col items-center justify-center gap-2">
        <p className="text-status-fail">Failed to load file content</p>
        <p className="text-xs">{file.path}</p>
      </div>
    );
  }

  // Convert to unified DiffFile type
  const diffFile: DiffFile = {
    path: file.path,
    status: normalizeWorktreeStatus(file.status),
  };

  return (
    <FileDiffContent
      key={file.path}
      file={diffFile}
      oldContent={data?.oldContent ?? ''}
      newContent={data?.newContent ?? ''}
      isLoading={isLoading}
      isBinary={data?.isBinary}
      oldImageDataUrl={data?.oldImageDataUrl}
      newImageDataUrl={data?.newImageDataUrl}
      oldSpreadsheetBase64={data?.oldSpreadsheetBase64}
      newSpreadsheetBase64={data?.newSpreadsheetBase64}
      spreadsheetTooLarge={data?.spreadsheetTooLarge}
      headerClassName={headerClassName}
      annotations={annotations}
      reviewComments={fileReviewComments}
      onAddReviewComment={onAddReviewComment}
      onDeleteReviewComment={onDeleteReviewComment}
      onEditReviewComment={onEditReviewComment}
      onResolveReviewComment={onResolveReviewComment}
      defaultCommentFormLineRanges={defaultCommentFormLineRanges}
      onCommentFormClose={(range) =>
        clearDraft(
          range.start,
          range.end !== range.start ? range.end : undefined,
        )
      }
      shouldKeepCommentFormRangeOnOpen={(range) =>
        Boolean(
          getBody(
            range.start,
            range.end !== range.start ? range.end : undefined,
          ).trim(),
        )
      }
      getReviewCommentDraftBody={getBody}
      onReviewCommentDraftBodyChange={handleReviewDraftBodyChange}
    />
  );
}

function ReviewFileContentPane({
  taskId,
  filePath,
  rootPath,
  diffFilesMap,
  annotations,
  onAddReviewComment,
  onDeleteReviewComment,
  onEditReviewComment,
  onResolveReviewComment,
}: {
  taskId: string;
  filePath: string;
  rootPath: string;
  diffFilesMap: Map<
    string,
    { status: DiffFileStatus; additions: number; deletions: number }
  >;
  annotations?: FileAnnotation[];
  onAddReviewComment?: (params: {
    filePath: string;
    lineStart: number;
    lineEnd?: number;
    selectedText?: string;
    body: string;
    presets: ReviewPresetId[];
    images?: PromptImagePart[];
    commitHash?: string;
  }) => void;
  onDeleteReviewComment?: (commentId: string) => void;
  onEditReviewComment?: (
    commentId: string,
    newBody: string,
    newImages: PromptImagePart[],
  ) => void;
  onResolveReviewComment?: (commentId: string) => void;
}) {
  const diffInfo = diffFilesMap.get(filePath);
  const relativePath = filePath.startsWith(rootPath + '/')
    ? filePath.slice(rootPath.length + 1)
    : filePath;

  if (diffInfo) {
    // Changed file — show diff
    const worktreeStatus: 'added' | 'modified' | 'deleted' =
      diffInfo.status === 'added'
        ? 'added'
        : diffInfo.status === 'deleted'
          ? 'deleted'
          : 'modified';
    return (
      <WorktreeFileDiffContent
        file={{
          path: relativePath,
          status: worktreeStatus,
          additions: diffInfo.additions,
          deletions: diffInfo.deletions,
        }}
        taskId={taskId}
        annotations={annotations}
        onAddReviewComment={onAddReviewComment}
        onDeleteReviewComment={onDeleteReviewComment}
        onEditReviewComment={onEditReviewComment}
        onResolveReviewComment={onResolveReviewComment}
      />
    );
  }

  // Unchanged file — show plain content
  return (
    <PlainFileViewer
      taskId={taskId}
      filePath={filePath}
      relativePath={relativePath}
      onAddReviewComment={onAddReviewComment}
      onDeleteReviewComment={onDeleteReviewComment}
      onEditReviewComment={onEditReviewComment}
      onResolveReviewComment={onResolveReviewComment}
    />
  );
}

function PlainFileViewer({
  taskId,
  filePath,
  relativePath,
  onAddReviewComment,
  onDeleteReviewComment,
  onEditReviewComment,
  onResolveReviewComment,
}: {
  taskId: string;
  filePath: string;
  relativePath: string;
  onAddReviewComment?: (params: {
    filePath: string;
    lineStart: number;
    lineEnd?: number;
    selectedText?: string;
    body: string;
    presets: ReviewPresetId[];
    images?: PromptImagePart[];
  }) => void;
  onDeleteReviewComment?: (commentId: string) => void;
  onEditReviewComment?: (
    commentId: string,
    newBody: string,
    newImages: PromptImagePart[],
  ) => void;
  onResolveReviewComment?: (commentId: string) => void;
}) {
  const isRasterImage = isImagePath(filePath) && !isSvgPath(filePath);
  const spreadsheet = useSpreadsheetFile(filePath);
  const { data, isLoading } = useQuery({
    queryKey: ['file-content', filePath],
    queryFn: () => api.fs.readFile(filePath),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    enabled: !isRasterImage && !spreadsheet.isSpreadsheet,
  });
  const { data: imageDataUrl, isLoading: isImageLoading } = useQuery({
    queryKey: ['image-content', filePath],
    queryFn: () => api.fs.readImageAsDataUrl(filePath),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    enabled: isRasterImage,
  });
  const fileReviewComments = useReviewCommentsForFile(taskId, relativePath);
  const { setDraft, clearDraft, getBody, defaultCommentFormLineRanges } =
    useTaskReviewFileDrafts({ taskId, filePath: relativePath });

  const handleReviewDraftBodyChange = useCallback(
    (body: string, lineStart: number, lineEnd?: number) => {
      if (body.trim()) {
        setDraft({ body, lineStart, lineEnd });
      } else {
        clearDraft(lineStart, lineEnd);
      }
    },
    [setDraft, clearDraft],
  );

  if (isLoading || isImageLoading || spreadsheet.isLoading) {
    return (
      <div className="text-ink-3 flex h-full items-center justify-center text-sm">
        Loading...
      </div>
    );
  }

  if (spreadsheet.isSpreadsheet) {
    return (
      <FileDiffContent
        key={relativePath}
        file={{ path: relativePath, status: 'unchanged' }}
        oldContent=""
        newContent=""
        isBinary
        newSpreadsheetBase64={spreadsheet.base64}
      />
    );
  }

  if (isRasterImage) {
    if (!imageDataUrl) {
      return (
        <div className="text-ink-3 flex h-full items-center justify-center text-sm">
          Unable to read image
        </div>
      );
    }

    return (
      <FileDiffContent
        key={relativePath}
        file={{ path: relativePath, status: 'unchanged' }}
        oldContent=""
        newContent=""
        isBinary
        newImageDataUrl={imageDataUrl}
        reviewComments={fileReviewComments}
        onAddReviewComment={onAddReviewComment}
        onDeleteReviewComment={onDeleteReviewComment}
        onEditReviewComment={onEditReviewComment}
        onResolveReviewComment={onResolveReviewComment}
        defaultCommentFormLineRanges={defaultCommentFormLineRanges}
        onCommentFormClose={(range) =>
          clearDraft(
            range.start,
            range.end !== range.start ? range.end : undefined,
          )
        }
        shouldKeepCommentFormRangeOnOpen={(range) =>
          Boolean(
            getBody(
              range.start,
              range.end !== range.start ? range.end : undefined,
            ).trim(),
          )
        }
        getReviewCommentDraftBody={getBody}
        onReviewCommentDraftBodyChange={handleReviewDraftBodyChange}
      />
    );
  }

  if (!data) {
    return (
      <div className="text-ink-3 flex h-full items-center justify-center text-sm">
        Unable to read file
      </div>
    );
  }

  return (
    <FileDiffContent
      key={relativePath}
      file={{ path: relativePath, status: 'unchanged' }}
      oldContent={data.content}
      newContent={data.content}
      reviewComments={fileReviewComments}
      onAddReviewComment={onAddReviewComment}
      onDeleteReviewComment={onDeleteReviewComment}
      onEditReviewComment={onEditReviewComment}
      onResolveReviewComment={onResolveReviewComment}
      defaultCommentFormLineRanges={defaultCommentFormLineRanges}
      onCommentFormClose={(range) =>
        clearDraft(
          range.start,
          range.end !== range.start ? range.end : undefined,
        )
      }
      shouldKeepCommentFormRangeOnOpen={(range) =>
        Boolean(
          getBody(
            range.start,
            range.end !== range.start ? range.end : undefined,
          ).trim(),
        )
      }
      getReviewCommentDraftBody={getBody}
      onReviewCommentDraftBodyChange={handleReviewDraftBodyChange}
    />
  );
}

function CommitFileDiffContent({
  taskId,
  commitHash,
  filePath,
  status,
  onAddReviewComment,
  onDeleteReviewComment,
  onEditReviewComment,
  onResolveReviewComment,
}: {
  taskId: string;
  commitHash: string;
  filePath: string;
  status: 'added' | 'modified' | 'deleted';
  onAddReviewComment?: (params: {
    filePath: string;
    lineStart: number;
    lineEnd?: number;
    selectedText?: string;
    body: string;
    presets: ReviewPresetId[];
    images?: PromptImagePart[];
    commitHash?: string;
  }) => void;
  onDeleteReviewComment?: (commentId: string) => void;
  onEditReviewComment?: (
    commentId: string,
    newBody: string,
    newImages: PromptImagePart[],
  ) => void;
  onResolveReviewComment?: (commentId: string) => void;
}) {
  const { data, isLoading, error } = useWorktreeCommitFileContent(
    taskId,
    commitHash,
    filePath,
    status,
  );
  const fileReviewComments = useReviewCommentsForCommitFile({
    taskId,
    commitHash,
    filePath,
  });
  const { setDraft, clearDraft, getBody, defaultCommentFormLineRanges } =
    useTaskReviewFileDrafts({ taskId, filePath, commitHash });
  const handleReviewDraftBodyChange = useCallback(
    (body: string, lineStart: number, lineEnd?: number) => {
      if (body.trim()) {
        setDraft({ body, lineStart, lineEnd });
      } else {
        clearDraft(lineStart, lineEnd);
      }
    },
    [setDraft, clearDraft],
  );
  const handleAddCommitReviewComment = useCallback(
    (params: {
      filePath: string;
      lineStart: number;
      lineEnd?: number;
      selectedText?: string;
      body: string;
      presets: ReviewPresetId[];
      images?: PromptImagePart[];
    }) => {
      onAddReviewComment?.({ ...params, commitHash });
    },
    [commitHash, onAddReviewComment],
  );

  if (error) {
    return (
      <div className="text-ink-3 flex h-full flex-col items-center justify-center gap-2">
        <p className="text-status-fail">Failed to load file content</p>
        <p className="text-xs">{filePath}</p>
      </div>
    );
  }

  const diffFile: DiffFile = {
    path: filePath,
    status: normalizeWorktreeStatus(status),
  };

  return (
    <FileDiffContent
      key={`${commitHash}:${filePath}`}
      file={diffFile}
      oldContent={data?.oldContent ?? ''}
      newContent={data?.newContent ?? ''}
      isLoading={isLoading}
      isBinary={data?.isBinary}
      oldImageDataUrl={data?.oldImageDataUrl}
      newImageDataUrl={data?.newImageDataUrl}
      oldSpreadsheetBase64={data?.oldSpreadsheetBase64}
      newSpreadsheetBase64={data?.newSpreadsheetBase64}
      spreadsheetTooLarge={data?.spreadsheetTooLarge}
      reviewComments={fileReviewComments}
      onAddReviewComment={handleAddCommitReviewComment}
      onDeleteReviewComment={onDeleteReviewComment}
      onEditReviewComment={onEditReviewComment}
      onResolveReviewComment={onResolveReviewComment}
      defaultCommentFormLineRanges={defaultCommentFormLineRanges}
      onCommentFormClose={(range) =>
        clearDraft(
          range.start,
          range.end !== range.start ? range.end : undefined,
        )
      }
      shouldKeepCommentFormRangeOnOpen={(range) =>
        Boolean(
          getBody(
            range.start,
            range.end !== range.start ? range.end : undefined,
          ).trim(),
        )
      }
      getReviewCommentDraftBody={getBody}
      onReviewCommentDraftBodyChange={handleReviewDraftBodyChange}
    />
  );
}

const DEFAULT_COMMITS_HEIGHT_FRACTION = 0.5;
const MIN_PANEL_HEIGHT = 80;

function CommitsSidebarSplit({
  commits,
  isCommitsLoading,
  selectedCommitHash,
  onSelectCommit,
  commitDiffFiles,
  selectedCommitFile,
  onSelectCommitFile,
  commitDiffFilesCount,
  commentCountByFile,
  draftCountByFile,
}: {
  commits: WorktreeCommit[];
  isCommitsLoading: boolean;
  selectedCommitHash: string | null;
  onSelectCommit: (hash: string | null) => void;
  commitDiffFiles: DiffFile[];
  selectedCommitFile: string | null;
  onSelectCommitFile: (path: string | null) => void;
  commitDiffFilesCount: number;
  commentCountByFile?: Record<string, number>;
  draftCountByFile?: Record<string, number>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [commitsPanelHeight, setCommitsPanelHeight] = useState<number | null>(
    null,
  );
  const [isResizing, setIsResizing] = useState(false);
  const hasFiles = selectedCommitHash && commitDiffFilesCount > 0;

  // Initialize height from container on first render with files
  useEffect(() => {
    if (hasFiles && commitsPanelHeight === null && containerRef.current) {
      setCommitsPanelHeight(
        containerRef.current.clientHeight * DEFAULT_COMMITS_HEIGHT_FRACTION,
      );
    }
  }, [hasFiles, commitsPanelHeight]);

  const handleResizeStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
      setIsResizing(true);
      const startY = e.clientY;
      const startHeight = commitsPanelHeight ?? 200;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const container = containerRef.current;
        if (!container) return;
        const delta = moveEvent.clientY - startY;
        const containerHeight = container.clientHeight;
        const newHeight = Math.max(
          MIN_PANEL_HEIGHT,
          Math.min(
            containerHeight - MIN_PANEL_HEIGHT - 4, // 4px for resize handle
            startHeight + delta,
          ),
        );
        setCommitsPanelHeight(newHeight);
      };

      const handleMouseUp = () => {
        setIsResizing(false);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  return (
    <div
      ref={containerRef}
      className={clsx(
        'flex min-h-0 flex-1 flex-col',
        isResizing && 'select-none',
      )}
    >
      {/* Commits list */}
      <div
        className="shrink-0 overflow-y-auto"
        style={
          hasFiles && commitsPanelHeight != null
            ? { height: commitsPanelHeight }
            : { flex: 1 }
        }
      >
        <ReviewCommitsPanel
          commits={commits}
          isLoading={isCommitsLoading}
          selectedCommitHash={selectedCommitHash}
          onSelectCommit={onSelectCommit}
        />
      </div>

      {/* Resize handle + file list */}
      {hasFiles && (
        <>
          {/* Vertical resize handle */}
          <div
            onMouseDown={handleResizeStart}
            className={clsx(
              'hover:bg-acc/50 h-1 shrink-0 cursor-row-resize transition-colors',
              isResizing && 'bg-acc/50',
            )}
          />

          {/* Changed files header + tree */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="text-ink-2 shrink-0 px-3 py-1.5 text-[10px] font-medium tracking-wider uppercase">
              Changed Files ({commitDiffFilesCount})
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <DiffFileTree
                files={commitDiffFiles}
                selectedPath={selectedCommitFile}
                onSelectFile={onSelectCommitFile}
                commentCountByFile={commentCountByFile}
                draftCountByFile={draftCountByFile}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
