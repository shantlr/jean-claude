import {
  ArrowLeft,
  ExternalLink,
  FolderGit2,
  GitBranch,
  ListTodo,
  RotateCw,
  Settings,
  Terminal as TerminalIcon,
} from 'lucide-react';
import { getEditorLabel, useEditorSetting } from '@/hooks/use-settings';
import {
  isMobilePreviewProjectEnabled,
  type ProjectGitLogFilter,
} from '@shared/types';
import { useCallback, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/common/ui/button';
import clsx from 'clsx';
import { useNavigate } from '@tanstack/react-router';

import {
  getRunCommandLogLineCount,
  useTaskMessagesStore,
} from '@/stores/task-messages';
import {
  isFiltered,
  useProjectCommitCount,
  useProjectGitAutoFetch,
  useProjectGitGraphPages,
  useProjectGitRefresh,
  useProjectGitStatus,
} from '@/hooks/use-project-git';
import { useProject, useProjectBranches } from '@/hooks/use-projects';
import { cleanIpcError } from '@/lib/ipc-error';
import { CommandLogsPane } from '@/features/task/ui-task-panel/command-logs-pane';
import { CommitHistory } from './commit-history';
import { CommitPanel } from './commit-panel';
import { defaultFocusedRef } from './utils-commit-refs';
import { getProjectRootRunId } from '@shared/run-command-types';
import { groupCommitRefs } from './utils-commit-refs';
import { MobileDevPane } from '@/features/task/ui-task-panel/mobile-dev-pane';
import { ProjectLogoBackground } from '@/features/project/ui-project-logo';
import { ProjectTerminal } from '@/features/project/ui-project-terminal';
import { RunButton } from '@/features/agent/ui-run-button';
import { setMobileDevPaneSelectedLogTab } from '@/stores/mobile-dev-pane';
import { SyncBar } from './sync-bar';
import { TasksRail } from './tasks-rail';
import { useCommands } from '@/common/hooks/use-commands';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useOverlaysStore } from '@/stores/overlays';
import { useProjectCommandAvailability } from '@/hooks/use-project-command-availability';
import { useSetBacklogSelectedProjectId } from '@/stores/backlog-overlay-draft';
import { useToastStore } from '@/stores/toasts';

/**
 * Turns a git remote into an `owner/repo` label.
 *
 * Handles both `https://host/owner/repo.git` and `git@host:owner/repo.git`,
 * and falls back to the raw URL rather than showing nothing for a remote shape
 * we do not recognise (a local path remote, say).
 */
function shortRemote(remoteUrl: string): string {
  const withoutSuffix = remoteUrl.replace(/\.git$/, '');
  const match = /[:/]([^/:]+\/[^/]+)$/.exec(withoutSuffix);
  return match ? match[1] : remoteUrl;
}

/** Only http(s) remotes are openable; `git@…` is not a URL a browser can take. */
function remoteHref(remoteUrl: string): string | null {
  return /^https?:\/\//.test(remoteUrl) ? remoteUrl : null;
}

/**
 * Shown instead of the commit history when there is nothing to show. Three
 * situations land here and all three are resolved by the same action, so they
 * share one card and differ only in what they explain:
 *
 *   not a repo          → `git init` plus a first commit
 *   repo, never used    → a first commit
 *   orphan branch       → a first commit *on this branch*; history lives on
 *                         other branches and is not lost
 */
function EmptyRepositoryState({
  isGitRepository,
  hasCommitsElsewhere,
  branch,
  onInitialize,
}: {
  isGitRepository: boolean;
  hasCommitsElsewhere: boolean;
  branch: string;
  onInitialize: () => Promise<void>;
}) {
  const isOrphanBranch = isGitRepository && hasCommitsElsewhere;

  const title = !isGitRepository
    ? 'Not a git repository'
    : isOrphanBranch
      ? `${branch || 'This branch'} has no commits yet`
      : 'No commits yet';

  const detail = !isGitRepository
    ? 'Git status, branches and history are unavailable for this project.'
    : isOrphanBranch
      ? 'This is an orphan branch, so it starts from an empty history. Other branches keep their commits — switch to one to see them.'
      : 'This repository has no commits, so there is no history to show and tasks cannot create worktrees yet.';

  return (
    <div className="flex min-w-0 flex-1 items-center justify-center p-5">
      <div className="border-line-soft text-ink-3 flex max-w-sm flex-col items-center gap-2 rounded-lg border px-4 py-8 text-center text-sm">
        <FolderGit2 className="text-ink-3 h-5 w-5" />
        <p className="text-ink-1">{title}</p>
        <p className="text-xs">{detail}</p>
        <Button
          className="mt-2"
          variant="primary"
          size="sm"
          icon={<GitBranch size={14} />}
          onClick={onInitialize}
        >
          {isGitRepository ? 'Create initial commit' : 'Initialize repository'}
        </Button>
        <p className="text-ink-3 text-[11px]">Adds a README.md and commits it.</p>
      </div>
    </div>
  );
}

function ProjectHeader({
  name,
  path,
  remoteUrl,
  onOpenBacklog,
  onOpenSettings,
  onOpenInEditor,
  editorLabel,
  onBack,
  runControl,
  onToggleTerminal,
  isTerminalOpen,
  onRefresh,
  isRefreshing,
  children,
}: {
  name: string;
  path: string;
  remoteUrl: string | null;
  onOpenBacklog: () => void;
  onOpenSettings: () => void;
  onOpenInEditor: () => void;
  editorLabel: string;
  onBack?: () => void;
  /** Run/stop controls for commands executed in the repository checkout. */
  runControl?: React.ReactNode;
  onToggleTerminal: () => void;
  isTerminalOpen: boolean;
  /** Omitted for non-git projects, where there is no git state to re-read. */
  onRefresh?: () => void;
  isRefreshing: boolean;
  children?: React.ReactNode;
}) {
  const href = remoteUrl ? remoteHref(remoteUrl) : null;

  return (
    <header className="border-line-soft relative shrink-0 overflow-hidden border-b px-5 pt-4 pb-3.5">
      {children}
      <div className="relative z-10 flex items-start gap-3.5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            title="Back to task (Esc)"
            className="text-ink-2 hover:bg-glass-light hover:text-ink-0 mt-0.5 inline-flex h-[34px] w-[26px] shrink-0 items-center justify-center rounded-md transition-colors"
          >
            <ArrowLeft size={15} />
          </button>
        )}
        <div className="bg-acc-soft border-acc-line text-acc-ink mt-0.5 flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] border">
          <GitBranch size={16} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-ink-0 truncate text-[19px] font-semibold tracking-[-0.02em]">
              {name}
            </h1>
            {remoteUrl &&
              (href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  title={remoteUrl}
                  className="text-ink-3 hover:text-acc-ink inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] transition-colors"
                >
                  {shortRemote(remoteUrl)}
                  <ExternalLink size={10.5} />
                </a>
              ) : (
                <span
                  title={remoteUrl}
                  className="text-ink-3 shrink-0 truncate font-mono text-[11.5px]"
                >
                  {shortRemote(remoteUrl)}
                </span>
              ))}
          </div>
          <div
            title={path}
            className="text-ink-4 truncate font-mono text-[11.5px]"
          >
            {path}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {runControl}
          <button
            type="button"
            onClick={onToggleTerminal}
            title="Toggle terminal (⌃`)"
            aria-label="Toggle terminal"
            aria-pressed={isTerminalOpen}
            className={clsx(
              'hover:bg-glass-light hover:text-ink-0 inline-flex h-[26px] w-[26px] items-center justify-center rounded-md transition-colors',
              isTerminalOpen ? 'bg-glass-light text-ink-0' : 'text-ink-2',
            )}
          >
            <TerminalIcon size={13} />
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              aria-busy={isRefreshing}
              title="Re-read git state from disk (no network)"
              aria-label="Refresh git data"
              className="text-ink-2 hover:bg-glass-light hover:text-ink-0 inline-flex h-[26px] w-[26px] items-center justify-center rounded-md transition-colors disabled:opacity-60"
            >
              <RotateCw
                size={13}
                className={isRefreshing ? 'animate-spin' : undefined}
              />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenInEditor}
            title={`Open repository in ${editorLabel} (⌘⇧E)`}
            className="border-glass-border text-ink-1 hover:border-glass-border-strong hover:bg-glass-light hover:text-ink-0 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors"
          >
            <ExternalLink size={12} />
            <span>Open in {editorLabel}</span>
          </button>
          <button
            type="button"
            onClick={onOpenBacklog}
            className="border-glass-border text-ink-1 hover:border-glass-border-strong hover:bg-glass-light hover:text-ink-0 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors"
          >
            <ListTodo size={12} />
            <span>Backlog</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Project settings"
            className="text-ink-2 hover:bg-glass-light hover:text-ink-0 inline-flex h-[26px] w-[26px] items-center justify-center rounded-md transition-colors"
          >
            <Settings size={13} />
          </button>
        </div>
      </div>
    </header>
  );
}

export function ProjectPanel({
  projectId,
  backToTaskId,
}: {
  projectId: string;
  /** Set when opened from a task, so we can offer a way back to it. */
  backToTaskId?: string;
}) {
  const navigate = useNavigate();
  const { data: editorSetting } = useEditorSetting();
  const editorLabel = editorSetting ? getEditorLabel(editorSetting) : 'Editor';
  const goBackToTask = useCallback(() => {
    if (!backToTaskId) return;
    void navigate({ to: '/all/$taskId', params: { taskId: backToTaskId } });
  }, [backToTaskId, navigate]);
  const { data: project, isLoading: isLoadingProject } = useProject(projectId);
  const openSettingsForProject = useOverlaysStore(
    (state) => state.openSettingsForProject,
  );
  const open = useOverlaysStore((state) => state.open);
  const setBacklogProjectId = useSetBacklogSelectedProjectId();

  const addToast = useToastStore((state) => state.addToast);
  const { refresh, isRefreshing } = useProjectGitRefresh(projectId);
  // Mirrors SyncBar's `run()` helper: a silent failure here would stop the
  // spinner and change nothing on screen, which reads as "the button is broken".
  const runRefresh = useCallback(() => {
    void refresh().catch((error: unknown) => {
      addToast({
        message: `Refresh failed: ${cleanIpcError(error)}`,
        type: 'error',
      });
    });
  }, [addToast, refresh]);

  // `git init` + first commit, for a project folder that is not a repo yet or
  // is one with an unborn HEAD. Worktrees cannot branch from a commit-less
  // repo, so this is what unblocks task creation for a brand new project.
  const initializeRepository = useCallback(async () => {
    try {
      await api.projects.git.init(projectId);
    } catch (error) {
      addToast({
        message: `Could not initialize repository: ${cleanIpcError(error)}`,
        type: 'error',
      });
      return;
    }
    // `refresh` also clears the new-task forms' cached worktree eligibility,
    // which this commit just flipped from false to true.
    await refresh();
  }, [addToast, projectId, refresh]);

  const { data: status } = useProjectGitStatus(projectId);
  const { data: branches } = useProjectBranches(projectId);

  const [query, setQuery] = useState('');
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  /** Explicit branch pick from the row's ref menu; see `focusedRef` below. */
  const [refOverride, setRefOverride] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  // Run commands from the repository checkout itself. The run service is keyed
  // by task id, so project-root runs borrow a synthetic id derived from the
  // project — the same one the running-commands overlay uses for favorites, so
  // a command started here shows up there (and vice versa) rather than twice.
  const runTaskId = getProjectRootRunId(projectId);
  const [logsPane, setLogsPane] = useState<'commandLogs' | 'mobileDev' | null>(
    null,
  );
  const mobileDevEnabled = isMobilePreviewProjectEnabled(
    project?.mobilePreviewConfig,
  );
  const visibleLogsPane =
    logsPane === 'mobileDev' && !mobileDevEnabled ? null : logsPane;
  const preferredLogsPane = mobileDevEnabled ? 'mobileDev' : 'commandLogs';
  const [selectedCommandId, setSelectedCommandId] = useState<string | null>(
    null,
  );
  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const runDropdownRef = useRef<{ toggle: () => void } | null>(null);
  // The run dropdown renders nothing without configured commands, so offering
  // its shortcut would be a command palette entry that silently does nothing.
  const { hasConfiguredItems } = useProjectCommandAvailability(projectId);
  // Logs outlive their configuration: RunButton keeps showing its ⌘L badge for
  // historical logs after the commands are deleted, so the shortcut has to stay
  // bound in that case too — otherwise the badge advertises a dead key.
  const hasRunCommandLogs = useTaskMessagesStore((state) => {
    const logs = state.runCommandLogs[runTaskId];
    if (!logs) return false;
    return Object.values(logs).some(
      (entry) => getRunCommandLogLineCount(entry) > 0,
    );
  });
  // ...and while the pane is open the shortcut is also the way to close it.
  const canToggleLogs =
    mobileDevEnabled ||
    hasConfiguredItems ||
    hasRunCommandLogs ||
    visibleLogsPane !== null;

  // The logs panes, the commit diff, the terminal and the tasks rail all share
  // the right column. Opening one closes the others so every action has a
  // visible effect — otherwise ⌘L behind an open commit diff would look like a
  // dead key.
  const openLogsPane = (pane: NonNullable<typeof logsPane>) => {
    setSelectedHash(null);
    setIsTerminalOpen(false);
    setLogsPane(pane);
  };
  // Clearing the commit only belongs on the opening path: closing the logs
  // reveals the tasks rail, and discarding a commit the user never saw behind
  // the pane would be a side effect with nothing to show for it.
  const toggleLogsPane = (pane: NonNullable<typeof logsPane>) => {
    if (visibleLogsPane === pane) {
      setLogsPane(null);
      return;
    }
    openLogsPane(pane);
  };

  // Unmounting the terminal only detaches the view; the shell keeps running in
  // the main process, so toggling it closed is cheap and loses nothing.
  const toggleTerminal = useCallback(() => {
    if (isTerminalOpen) {
      setIsTerminalOpen(false);
      return;
    }
    setSelectedHash(null);
    setLogsPane(null);
    setIsTerminalOpen(true);
  }, [isTerminalOpen]);

  // Every keystroke would otherwise run a fresh `git log` over the whole
  // repository; the field itself stays responsive because only the query that
  // reaches git is delayed.
  const debouncedQuery = useDebouncedValue(query, 250);

  const filter = useMemo<ProjectGitLogFilter>(
    () => ({ query: debouncedQuery, branches: selectedBranches }),
    [debouncedQuery, selectedBranches],
  );

  const { data: totalCommits, isFetching: isCountingMatches } =
    useProjectCommitCount(projectId, filter);

  const {
    data: graphPages,
    isLoading: isLoadingGraph,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useProjectGitGraphPages(projectId, filter);

  const commits = useMemo(
    () => graphPages?.pages.flat() ?? [],
    [graphPages],
  );

  // Which of the selected commit's refs the user means. A commit that is the
  // tip of several branches used to render one badge and a dead `+N`, so
  // "clicked commit" never answered "which branch". This does.
  //
  // Derived rather than reset in an effect: an override that does not belong to
  // the current selection is simply ignored, so selecting a new commit falls
  // back to its own default in the same render instead of flashing the old one.
  const selectedCommit = useMemo(
    () => commits.find((commit) => commit.hash === selectedHash),
    [commits, selectedHash],
  );
  const refGroups = useMemo(
    () => groupCommitRefs(selectedCommit?.refs ?? []),
    [selectedCommit],
  );
  const focusedRef =
    refGroups.find((group) => group.key === refOverride)?.key ??
    defaultFocusedRef(selectedCommit?.refs ?? []);
  const focusedGroup =
    refGroups.find((group) => group.key === focusedRef) ?? null;

  useCommands(
    'project-panel-history',
    [
      {
        label: 'Search Commits',
        section: 'Project',
        shortcut: 'cmd+f',
        handler: () => {
          // The logs panes bind ⌘F to their log filter on a bubbling
          // window listener, which this capture-phase dispatcher would otherwise
          // pre-empt. Declining hands the key back to whatever is focused.
          if (
            document.activeElement?.closest(
              '[data-command-logs-pane], [data-mobile-dev-pane], [data-project-terminal]',
            )
          ) {
            return false;
          }
          searchInput.current?.focus();
          searchInput.current?.select();
          return true;
        },
      },
      // Only bound while a commit is open, so Escape stays available to
      // whatever else is mounted when the diff pane is closed.
      selectedHash !== null && {
        label: 'Close Commit Diff',
        shortcut: 'escape',
        handler: () => setSelectedHash(null),
        hideInCommandPalette: true,
      },
      // Escape closes the pane rather than leaving the project entirely. The
      // three Escape bindings here are mutually exclusive by construction: only
      // one of the right column's occupants is ever on screen.
      visibleLogsPane !== null && {
        label:
          visibleLogsPane === 'mobileDev' ? 'Close Mobile Dev' : 'Close Command Logs',
        // Static label for scripts/list-shortcuts.mjs: label: 'Close Mobile Dev / Command Logs'
        shortcut: 'escape',
        handler: () => setLogsPane(null),
        hideInCommandPalette: true,
      },
      status?.isGitRepository !== false && {
        label: 'Refresh Git Data',
        section: 'Project',
        handler: runRefresh,
      },
      // Only when we came from a task and no commit diff is open, so Escape
      // still closes the diff first.
      !!project?.path && {
        label: 'Open Project in Editor',
        section: 'Project',
        shortcut: 'cmd+shift+e',
        handler: () => {
          void api.shell.openInEditor(project.path);
        },
      },
      hasConfiguredItems && {
        label: 'Run Command',
        section: 'Project',
        shortcut: 'cmd+u',
        handler: () => runDropdownRef.current?.toggle(),
      },
      canToggleLogs && {
        label: mobileDevEnabled ? 'Toggle Mobile Dev' : 'Toggle Command Logs',
        // Static label for scripts/list-shortcuts.mjs: label: 'Toggle Mobile Dev / Command Logs'
        section: 'Project',
        shortcut: 'cmd+l',
        handler: () => toggleLogsPane(preferredLogsPane),
      },
      mobileDevEnabled && {
        label: 'Toggle Command Logs',
        section: 'Project',
        handler: () => toggleLogsPane('commandLogs'),
      },
      // ⌃` is the conventional terminal toggle and is otherwise unbound in this
      // app. It must not be ⌘-based: the shell needs ⌘-keys to reach the OS
      // clipboard, and every ⌘ letter is already taken.
      {
        label: 'Toggle Terminal',
        section: 'Project',
        shortcut: 'ctrl+`',
        keywords: ['shell', 'console', 'bash', 'zsh'],
        handler: toggleTerminal,
      },
      // Escape closes the terminal rather than leaving the project. Mutually
      // exclusive with the other Escape bindings here: only one of the right
      // column's occupants is ever on screen.
      isTerminalOpen && {
        label: 'Close Terminal',
        shortcut: 'escape',
        handler: () => {
          // Escape belongs to the shell while it has focus — it is how you
          // leave insert mode in vim, dismiss a completion menu, and so on.
          // Declining hands the key back to xterm; ⌃` still closes the pane.
          if (document.activeElement?.closest('[data-project-terminal]')) {
            return false;
          }
          setIsTerminalOpen(false);
          return true;
        },
        hideInCommandPalette: true,
      },
      backToTaskId !== undefined &&
        selectedHash === null &&
        visibleLogsPane === null &&
        !isTerminalOpen && {
          label: 'Back to Task',
          section: 'Project',
          shortcut: 'escape',
          handler: goBackToTask,
        },
    ],
  );

  // Hold off until we know it is a repo, so a non-git project does not fire a
  // doomed fetch on every interval tick.
  useProjectGitAutoFetch(projectId, status?.isGitRepository !== false);

  const openBacklogForProject = () => {
    // The backlog overlay reads its project from the persisted draft store, so
    // without this it would open whichever project was last selected there.
    setBacklogProjectId(projectId);
    open('backlog');
  };

  if (isLoadingProject && !project) {
    return (
      <div className="bg-bg-0 text-ink-3 flex h-full flex-1 items-center justify-center text-sm">
        Loading project…
      </div>
    );
  }

  if (!project) {
    return (
      <div className="bg-bg-0 text-ink-3 flex h-full flex-1 items-center justify-center text-sm">
        Project not found
      </div>
    );
  }

  const isGitRepository = status?.isGitRepository ?? true;
  // Optimistic until the first status lands, so the panel does not flash the
  // "initialize this repository" card at every project with history.
  const hasCommits = status?.hasCommits ?? true;
  // True whenever any ref holds a commit, so it is also true in the ordinary
  // case; only a never-committed repo makes it false.
  const hasCommitsElsewhere = status?.hasCommitsElsewhere ?? true;

  return (
    // `min-w-0`: as a flex child the panel would otherwise be sized by its
    // min-content width (the sync bar's non-wrapping actions, the header's
    // buttons), growing wider than the viewport and getting clipped by
    // `main`'s `overflow-hidden` — the Push button was cut in half.
    <div className="bg-bg-0 flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <ProjectHeader
        name={project.name}
        path={project.path}
        remoteUrl={status?.remoteUrl ?? null}
        onOpenBacklog={openBacklogForProject}
        onOpenSettings={() => openSettingsForProject(projectId)}
        onOpenInEditor={() => {
          void api.shell.openInEditor(project.path);
        }}
        editorLabel={editorLabel}
        onBack={backToTaskId ? goBackToTask : undefined}
        runControl={
          <RunButton
            taskId={runTaskId}
            projectId={projectId}
            workingDir={project.path}
            dropdownRef={runDropdownRef}
            isLogsPaneOpen={visibleLogsPane === preferredLogsPane}
            onToggleLogs={() => toggleLogsPane(preferredLogsPane)}
            logsTarget={preferredLogsPane}
            onRunCommand={(runCommandIds) => {
              const first = runCommandIds[0];
              if (mobileDevEnabled) {
                if (first) {
                  setMobileDevPaneSelectedLogTab({
                    taskId: runTaskId,
                    commandId: first,
                  });
                }
              } else {
                setSelectedCommandId(first ?? null);
              }
              openLogsPane(preferredLogsPane);
            }}
          />
        }
        onToggleTerminal={toggleTerminal}
        isTerminalOpen={isTerminalOpen}
        onRefresh={isGitRepository ? runRefresh : undefined}
        isRefreshing={isRefreshing}
      >
        <ProjectLogoBackground project={project} showColorFallback />
      </ProjectHeader>

      {/* Hidden only for a repo with no commits anywhere: an unborn HEAD has
          nothing to push and no upstream, so Fetch/Pull/Push would produce raw
          git errors ("src refspec does not match any") directly above a card
          saying there are no commits yet.

          Deliberately keyed on `hasCommitsElsewhere` rather than `hasCommits`,
          which is weaker. The bar holds the panel's only branch selector, so
          hiding it on an orphan branch would strand the user there with no way
          back to the branch that has the history. */}
      {isGitRepository && hasCommitsElsewhere && status && (
        <SyncBar projectId={projectId} status={status} />
      )}

      <div className="flex min-h-0 flex-1">
        {isGitRepository && hasCommits ? (
          <CommitHistory
            commits={commits}
            branch={status?.branch ?? ''}
            totalCommits={totalCommits}
            isLoading={isLoadingGraph}
            isLoadingMore={isFetchingNextPage}
            hasMore={!!hasNextPage}
            onLoadMore={() => void fetchNextPage()}
            query={query}
            onQueryChange={setQuery}
            selectedBranches={selectedBranches}
            onSelectedBranchesChange={setSelectedBranches}
            branches={branches ?? []}
            matchCount={totalCommits}
            isCountingMatches={isCountingMatches && isFiltered(filter)}
            searchInputRef={searchInput}
            selectedHash={selectedHash}
            focusedRef={focusedRef}
            onFocusRef={({ hash, refKey }) => {
              // Picking a branch on a row that is not open also opens it —
              // otherwise the choice would have nowhere to show itself.
              setSelectedHash(hash);
              setRefOverride(refKey);
              setLogsPane(null);
              setIsTerminalOpen(false);
            }}
            onSelectCommit={(commit) => {
              // Clicking the open commit again closes the pane, so the rail can
              // be brought back without reaching for the Close button.
              setSelectedHash((current) =>
                current === commit.hash ? null : commit.hash,
              );
              setLogsPane(null);
              setIsTerminalOpen(false);
            }}
          />
        ) : (
          <EmptyRepositoryState
            isGitRepository={isGitRepository}
            hasCommitsElsewhere={status?.hasCommitsElsewhere ?? false}
            /* `?? false` above, not the optimistic default: while status is
               loading this card is not rendered at all, and if it ever were,
               "fresh repo" is the safer story to tell than "orphan branch". */
            branch={status?.branch ?? ''}
            onInitialize={initializeRepository}
          />
        )}

        {/* The commit history beside the right-hand column
            is `flex-1` with `flex-basis: 0`, so it carries no shrink weight —
            the wrapper keeps the pane at the width the user dragged it to
            instead of letting it absorb every shortfall. */}
        <div className="flex shrink-0">
          {selectedHash ? (
            <CommitPanel
              projectId={projectId}
              commitHash={selectedHash}
              focusedRef={
                focusedGroup && {
                  name: focusedGroup.key,
                  kind: focusedGroup.ref.kind,
                  isHead: focusedGroup.ref.isHead,
                  remotes: focusedGroup.remotes.map((remote) => remote.name),
                  otherRefCount: refGroups.length - 1,
                }
              }
              onClose={() => setSelectedHash(null)}
            />
          ) : visibleLogsPane === 'mobileDev' ? (
            <MobileDevPane
              taskId={runTaskId}
              taskName={project.name}
              projectId={projectId}
              projectPath={project.path}
              mobilePreviewConfig={project.mobilePreviewConfig}
              onClose={() => setLogsPane(null)}
            />
          ) : visibleLogsPane === 'commandLogs' ? (
            <CommandLogsPane
              taskId={runTaskId}
              projectId={projectId}
              workingDir={project.path}
              selectedCommandId={selectedCommandId}
              onSelectCommand={setSelectedCommandId}
              onClose={() => setLogsPane(null)}
            />
          ) : isTerminalOpen ? (
            <ProjectTerminal
              projectId={projectId}
              cwd={project.path}
              onClose={() => setIsTerminalOpen(false)}
            />
          ) : (
            <TasksRail projectId={projectId} />
          )}
        </div>
      </div>
    </div>
  );
}
