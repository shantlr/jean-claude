import {
  AlertTriangle,
  ArrowDownNarrowWide,
  ArrowUpFromLine,
  Bot,
  Bug,
  CheckCircle2,
  CircleDotDashed,
  CircleHelp,
  ClipboardList,
  GitMerge,
  GitPullRequest,
  Hand,
  ListTodo,
  Loader2,
  MessageSquare,
  MinusCircle,
  Pin,
  PinOff,
  ShieldAlert,
  ShieldQuestion,
  Sparkles,
  StickyNote,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import type React from 'react';
import { useNavigate } from '@tanstack/react-router';



import {
  bgJobLabel,
  useRunningBackgroundJobsForTask,
} from '@/stores/background-jobs';
import {
  Dropdown,
  DropdownDivider,
  DropdownInfo,
  DropdownItem,
} from '@/common/ui/dropdown';
import type { FeedItem, FeedItemAttention } from '@shared/feed-types';
import type { WorkItemStatusChipMatch } from '@shared/work-item-status-chip-types';
import {
  getPrStateColor,
  getPrStatusLabel,
  resolvePrStatus,
} from '@/lib/feed-pr-state';
import {
  useCachedPullRequest,
  usePullRequest,
  usePullRequestPolicyEvaluations,
} from '@/hooks/use-pull-requests';
import { useCompleteTask, useTask } from '@/hooks/use-tasks';
import type { AzureDevOpsPolicyEvaluation } from '@shared/azure-devops-types';
import { CompleteTaskDialog } from '@/features/task/ui-task-panel/complete-task-dialog';
import { FeedItemDeviceBadge } from './feed-item-device-badge';
import { formatRelativeTime } from '@/lib/time';
import { getRunCommandDisplayName } from '@shared/run-command-types';
import { getTaskWorkItemUrlsById } from '@shared/task-work-item-links';
import type { MobilePreviewDeviceAssignment } from '@shared/mobile-simulator-types';
import { PrAutoComplete } from '@/features/pull-request/ui-pr-auto-complete';
import { ProjectLogoBackground } from '@/features/project/ui-project-logo';
import { useFeedStore } from '@/stores/feed';
import { useNavigationStore } from '@/stores/navigation';
import { useNewTaskDraftStore } from '@/stores/new-task-draft';
import { useOpenReviewCommentCount } from '@/stores/review-comments';
import { useOverlaysStore } from '@/stores/overlays';
import { usePrCompletionQueueEntry } from '@/stores/pr-completion-queue';
import { useTaskMessagesStore } from '@/stores/task-messages';
import { useWorkItemModalStore } from '@/stores/work-item-modal';
import { WorkItemChip } from '@/common/ui/work-item-chip';



import { useFeedItemProject } from './use-feed-item-project';

// ─── Status color mapping ────────────────────────────────────────
function statusColor(attention: FeedItemAttention): string {
  switch (attention) {
    case 'running':
    case 'interrupted':
      return 'var(--color-status-run)';
    case 'needs-permission':
      return 'var(--color-status-run)';
    case 'has-question':
      return 'var(--color-status-azure)';
    case 'completed':
      return 'var(--color-status-done)';
    case 'errored':
      return 'var(--color-status-fail)';
    case 'review-requested':
    case 'pr-comments':
    case 'pr-approved-by-me':
      return 'var(--color-status-pr)';
    case 'assigned-work-item':
      return 'var(--color-status-azure)';
    case 'waiting':
    case 'note':
    default:
      return 'var(--color-ink-4)';
  }
}

function FeedProjectLabel({ item }: { item: FeedItem }) {
  const project = useFeedItemProject(item);

  return (
    <span className="min-w-0">
      <span className="text-ink-3 text-[11px]">{project.name}</span>
    </span>
  );
}

const STATUS_CHIP_CLASSES: Record<WorkItemStatusChipMatch['tone'], string> = {
  warning: 'border-status-run/30 bg-status-run/10 text-status-run',
  danger: 'border-status-fail/30 bg-status-fail/10 text-status-fail',
  info: 'border-status-azure/30 bg-status-azure/10 text-status-azure',
  success: 'border-status-done/30 bg-status-done/10 text-status-done',
  neutral: 'border-glass-border bg-glass-medium text-ink-2',
};

function WorkItemStatusChips({
  matches,
}: {
  matches?: WorkItemStatusChipMatch[];
}) {
  if (!matches?.length) return null;
  return (
    <>
      {matches.map((match) => {
        const ids = match.workItemIds.map((id) => `#${id}`).join(', ');
        return (
          <span
            key={match.ruleId}
            aria-label={match.label}
            title={`${match.label} · matching work items: ${ids}`}
            className={clsx(
              'mt-px shrink-0 rounded border px-1 py-0.5 text-[10px] font-medium leading-none',
              STATUS_CHIP_CLASSES[match.tone],
            )}
          >
            {match.label}
          </span>
        );
      })}
    </>
  );
}

function FeedProjectBackgroundLogo({ item }: { item: FeedItem }) {
  const project = useFeedItemProject(item);

  return (
    <ProjectLogoBackground
      project={{
        name: project.name,
        color: project.color,
        logoPath: project.logoPath,
      }}
      showColorFallback
      fixedHeight
    />
  );
}

// ─── Rail constants ──────────────────────────────────────────────
const RAIL_W = 32; // rail column width in px
const NODE_X = 16; // center X of main node
const FEED_RAIL_COLOR = 'var(--color-ink-4)';
const PR_REVIEW_TASK_COLOR = 'oklch(0.74 0.19 295)';

function isModifiedClick(e: React.MouseEvent): boolean {
  return e.metaKey || e.ctrlKey;
}

function openExternalUrl(url: string | undefined): boolean {
  if (!url) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

// ─── Graph Node (circle or attention icon) ──────────────────────
function GraphNode({
  attention,
  color = FEED_RAIL_COLOR,
  isSubtask,
}: {
  attention: FeedItemAttention;
  color?: string;
  isSubtask?: boolean;
}) {
  const attentionColor = statusColor(attention);
  const needsPermission = attention === 'needs-permission';
  const hasQuestion = attention === 'has-question';
  const isInterrupted = attention === 'interrupted';
  const needsAttention = needsPermission || hasQuestion;

  // For attention states, render icon instead of circle
  if (needsAttention) {
    const iconSize = isSubtask ? 12 : 14;
    const left = isSubtask
      ? RAIL_W - 9 - iconSize / 2 + 4
      : NODE_X - iconSize / 2;
    return (
      <div
        className={clsx(
          needsPermission
            ? 'feed-node-pulse-permission'
            : 'feed-node-pulse-question',
        )}
        style={{
          position: 'absolute',
          left,
          top: 14 - 1,
          width: iconSize,
          height: iconSize,
          zIndex: 2,
          color: attentionColor,
          borderRadius: 3,
        }}
      >
        {needsPermission ? (
          <ShieldAlert style={{ width: iconSize, height: iconSize }} />
        ) : (
          <CircleHelp style={{ width: iconSize, height: iconSize }} />
        )}
      </div>
    );
  }

  if (isInterrupted) {
    const iconSize = isSubtask ? 12 : 14;
    const left = isSubtask
      ? RAIL_W - 9 - iconSize / 2 + 4
      : NODE_X - iconSize / 2;
    return (
      <div
        className="text-status-run"
        style={{
          position: 'absolute',
          left,
          top: 14 - 1,
          width: iconSize,
          height: iconSize,
          zIndex: 2,
        }}
        title="Interrupted"
      >
        <CircleDotDashed style={{ width: iconSize, height: iconSize }} />
      </div>
    );
  }

  const size = isSubtask ? 8 : 11;
  const left = isSubtask ? RAIL_W - 9 : NODE_X - 5;

  return (
    <div
      style={{
        position: 'absolute',
        left,
        top: isSubtask ? 14 : 14,
        width: size,
        height: size,
        borderRadius: '50%',
        background: 'var(--color-bg-0)',
        border: `2px solid ${color}`,
        zIndex: 2,
      }}
    />
  );
}

// ─── PR Diamond (merge node) ─────────────────────────────────────
function PrDiamond({ color }: { color: string }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: NODE_X - 5,
        top: '50%',
        marginTop: -5,
        width: 10,
        height: 10,
        transform: 'rotate(45deg)',
        background: color,
        border: '1px solid var(--color-bg-0)',
        zIndex: 2,
      }}
    />
  );
}

// ─── Complete Task Button (isolated to avoid hooks in every card) ─
function CompleteTaskButton({ taskId }: { taskId: string }) {
  const completeTask = useCompleteTask();
  const { data: taskData } = useTask(taskId);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const handleConfirm = useCallback(
    ({ cleanupWorktree }: { cleanupWorktree: boolean }) => {
      setIsDialogOpen(false);
      completeTask.mutate({ id: taskId, cleanupWorktree });
    },
    [taskId, completeTask],
  );

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsDialogOpen(true);
        }}
        className="text-status-done hover:bg-status-done/15 ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors"
      >
        <CheckCircle2 className="h-3 w-3" />
        Complete
      </button>
      <CompleteTaskDialog
        isOpen={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
        onConfirm={handleConfirm}
        hasWorktree={!!taskData?.worktreePath}
        isPending={completeTask.isPending}
      />
    </>
  );
}

function RailPrAutoCompleteButton({
  projectId,
  prId,
  canSet,
}: {
  projectId: string;
  prId: number;
  canSet: boolean;
}) {
  const { data: pr, isLoading } = usePullRequest(projectId, prId);
  const isQueued = !!usePrCompletionQueueEntry(projectId, prId);

  if (isLoading) {
    return (
      <span className="text-ink-3 ml-auto flex items-center gap-1 px-1.5 py-0.5 text-[10px]">
        <Loader2 className="h-3 w-3 animate-spin" />
        Loading
      </span>
    );
  }

  if (!pr || pr.status !== 'active' || pr.isDraft) {
    return null;
  }

  // A queued PR must stay visible even when it can no longer be armed (e.g. a
  // conflict cleared `canSet`), or it would sit in the queue with no chip and
  // no way to remove it from the feed.
  if (!pr.autoCompleteSetBy && !canSet && !isQueued) {
    return null;
  }

  return <PrAutoComplete pr={pr} projectId={projectId} variant="compact" />;
}

/**
 * Bucket build-policy evaluations for the compact PR rail indicator.
 *
 * Azure marks a stale evaluation with `context.isExpired` while leaving
 * `status: 'queued'` and the previous run's `buildId` in place, so the
 * `queued && buildId` running heuristic must be checked *after* expiry or
 * stale CI spins forever. Failures are classified first so a rejected check
 * stays red once it also expires, matching the PR checks panel summary.
 */
export function countRailCiStatuses(
  evaluations: AzureDevOpsPolicyEvaluation[],
) {
  return evaluations.reduce(
    (counts, evaluation) => {
      if (!evaluation.configuration.settings.buildDefinitionId) {
        return counts;
      }

      if (evaluation.status === 'rejected' || evaluation.status === 'broken') {
        counts.failed += 1;
      } else if (evaluation.context?.isExpired) {
        counts.expired += 1;
      } else if (
        evaluation.status === 'running' ||
        (evaluation.status === 'queued' && !!evaluation.context?.buildId)
      ) {
        counts.running += 1;
      } else if (evaluation.status === 'queued') {
        counts.pending += 1;
      }

      return counts;
    },
    { running: 0, pending: 0, failed: 0, expired: 0 },
  );
}

function RailPrCiStatus({
  projectId,
  prId,
}: {
  projectId: string;
  prId: number;
}) {
  const { data: pr } = usePullRequest(projectId, prId);
  const isAutoCompleteSet = !!pr?.autoCompleteSetBy;
  const [shouldPollCi, setShouldPollCi] = useState(false);
  const { data: evaluations = [] } = usePullRequestPolicyEvaluations(
    projectId,
    prId,
    {
      enabled: isAutoCompleteSet,
      refetchInterval: isAutoCompleteSet && shouldPollCi ? 10_000 : false,
    },
  );

  const ciCounts = countRailCiStatuses(evaluations);

  useEffect(() => {
    startTransition(() => setShouldPollCi(ciCounts.running > 0));
  }, [ciCounts.running]);

  if (!isAutoCompleteSet) {
    return null;
  }

  if (
    ciCounts.running === 0 &&
    ciCounts.pending === 0 &&
    ciCounts.failed === 0 &&
    ciCounts.expired === 0
  ) {
    return null;
  }

  return (
    <span className="flex items-center gap-1">
      {ciCounts.running > 0 && (
        <span
          className="flex items-center gap-0.5 text-blue-400"
          title={`${ciCounts.running} running`}
        >
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          <span className="text-[9.5px]">{ciCounts.running}</span>
        </span>
      )}
      {ciCounts.pending > 0 && (
        <span
          className="flex items-center gap-0.5 text-yellow-400"
          title={`${ciCounts.pending} pending`}
        >
          <MinusCircle className="h-2.5 w-2.5" />
          <span className="text-[9.5px]">{ciCounts.pending}</span>
        </span>
      )}
      {ciCounts.failed > 0 && (
        <span
          className="text-status-fail flex items-center gap-0.5"
          title={`${ciCounts.failed} failed`}
        >
          <XCircle className="h-2.5 w-2.5" />
          <span className="text-[9.5px]">{ciCounts.failed}</span>
        </span>
      )}
      {ciCounts.expired > 0 && (
        <span
          className="flex items-center gap-0.5 text-orange-400"
          title={`${ciCounts.expired} expired`}
        >
          <AlertTriangle className="h-2.5 w-2.5" />
          <span className="text-[9.5px]">{ciCounts.expired}</span>
        </span>
      )}
      <span className="text-ink-3 text-[9.5px]">CI</span>
    </span>
  );
}

// ─── Main FeedItemCard ───────────────────────────────────────────
export function FeedItemCard({
  item,
  isSelected,
  currentTaskId,
  currentWorkItemId,
  currentPrId,
  isSubtask,
  isDraggable,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  mobileDeviceAssignments,
}: {
  item: FeedItem;
  isSelected?: boolean;
  currentTaskId?: string;
  currentWorkItemId?: string;
  currentPrId?: string;
  isSubtask?: boolean;
  isDraggable?: boolean;
  onDragStart?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  mobileDeviceAssignments?: readonly MobilePreviewDeviceAssignment[];
}) {
  const navigate = useNavigate();
  const pin = useFeedStore((s) => s.pin);
  const unpin = useFeedStore((s) => s.unpin);
  const dismiss = useFeedStore((s) => s.dismiss);
  const toggleLowPriority = useFeedStore((s) => s.toggleLowPriority);
  const isPinned = useFeedStore((s) => s.pinned.some((p) => p.id === item.id));
  const isLowPriority = useFeedStore((s) => s.lowPriority.includes(item.id));
  const runCommandStatus = useTaskMessagesStore((s) =>
    item.taskId ? s.runCommandRunning[item.taskId] : undefined,
  );
  const runningCommands = useMemo(
    () =>
      runCommandStatus?.commands.filter((c) => c.status === 'running') ?? [],
    [runCommandStatus],
  );
  const hasRunningCommand = runningCommands.length > 0;
  const mobileBuildStatus = useTaskMessagesStore((s) =>
    item.taskId ? s.mobileBuildStatuses?.[item.taskId] : undefined,
  );
  const isMobileBuildRunning = mobileBuildStatus?.status === 'running';
  const runningBgJobs = useRunningBackgroundJobsForTask(item.taskId ?? null);
  const { data: cachedPr } = useCachedPullRequest(
    item.projectId,
    item.pullRequestId,
  );
  const pendingCommentCount = useOpenReviewCommentCount(item.taskId ?? '');
  const isDeleting = runningBgJobs.some((j) => j.type === 'task-deletion');
  const isCompleting = runningBgJobs.some((j) => j.type === 'task-completion');
  const hasNonDeleteBgJob =
    runningBgJobs.length > 0 &&
    runningBgJobs.some((j) => j.type !== 'task-deletion');
  const menuRef = useRef<{ toggle: () => void } | null>(null);

  const isTask = item.source === 'task';
  const itemTitle =
    item.source === 'pull-request'
      ? (cachedPr?.title ?? item.title)
      : item.title;
  const itemTimestamp =
    item.source === 'pull-request'
      ? (cachedPr?.creationDate ?? item.timestamp)
      : item.timestamp;
  const pullRequestUrl = cachedPr?.url ?? item.pullRequestUrl;
  const isDraft = isTask
    ? (item.isDraft ?? cachedPr?.isDraft)
    : (cachedPr?.isDraft ?? item.isDraft);
  const pullRequestMergeStatus =
    isTask
      ? (item.pullRequestMergeStatus ?? cachedPr?.mergeStatus)
      : (cachedPr?.mergeStatus ?? item.pullRequestMergeStatus);
  const approvedBy =
    cachedPr?.reviewers
      .filter(
        (reviewer) =>
          !reviewer.isContainer &&
          (reviewer.voteStatus === 'approved' ||
            reviewer.voteStatus === 'approved-with-suggestions'),
      )
      .map((reviewer) => ({
        displayName: reviewer.displayName,
        uniqueName: reviewer.uniqueName,
        imageUrl: reviewer.imageUrl,
      })) ??
    item.approvedBy ??
    [];
  const isRunning = item.attention === 'running';
  const isInterrupted = isTask && item.attention === 'interrupted';
  const hasUnread = Boolean(item.hasUnread);
  const needsPermission = item.attention === 'needs-permission';
  const hasQuestion = item.attention === 'has-question';
  const needsAttention = needsPermission || hasQuestion;
  const visibleChildren = useMemo(
    () => (item.children ?? []).filter((child) => !child.isCompleted),
    [item.children],
  );
  const hasChildren = !isSubtask && visibleChildren.length > 0;
  const hasPr = isTask && !!item.pullRequestId;
  const prStatus = resolvePrStatus({
    cachedStatus: cachedPr?.status,
    feedStatus: item.workItemPrStatus,
  });
  const prMerged = prStatus === 'completed';
  const prStatusLabel = getPrStatusLabel(prStatus);
  const prWaitingForAuthor =
    item.isWaitingForAuthor ??
    cachedPr?.reviewers.some(
      (reviewer) =>
        !reviewer.isContainer && reviewer.voteStatus === 'waiting',
    ) ??
    false;
  const prHasConflicts = pullRequestMergeStatus === 'conflicts';
  const prHasOpenComments = (item.activeThreadCount ?? 0) > 0;
  const prApprovalCount = approvedBy.length;
  const prStateColor = getPrStateColor({
    status: prStatus,
    isDraft,
    hasConflicts: prHasConflicts,
    hasOpenComments: prHasOpenComments,
  });
  const railColor =
    hasPr
      ? prStateColor
      : item.taskType === 'pr-review'
        ? PR_REVIEW_TASK_COLOR
        : FEED_RAIL_COLOR;
  const showRail = isTask && !isSubtask && (hasChildren || hasPr);
  const isPrFocused = hasPr && currentPrId === String(item.pullRequestId);
  const canSetPrAutoComplete =
    hasPr &&
    item.taskType !== 'pr-review' &&
    prApprovalCount > 0 &&
    !prMerged &&
    !prHasConflicts &&
    !isDraft &&
    !!item.pullRequestId;
  const showRailPrAutoComplete =
    hasPr && !prMerged && !isDraft && !!item.pullRequestId;

  // Complete task (for merged PRs)
  const canComplete =
    isTask && prMerged && !!item.taskId && !item.isCompleted && !isCompleting;

  const handleClick = useCallback(
    (e?: React.MouseEvent) => {
      if (
        e &&
        item.source === 'work-item' &&
        isModifiedClick(e) &&
        openExternalUrl(item.workItemUrl)
      ) {
        return;
      }

      if (
        e &&
        item.source === 'pull-request' &&
        isModifiedClick(e) &&
        openExternalUrl(pullRequestUrl)
      ) {
        return;
      }

      if (item.source === 'work-item' && item.workItemId) {
        navigate({
          to: '/all/work-items/$projectId/$workItemId',
          params: {
            projectId: item.projectId,
            workItemId: String(item.workItemId),
          },
        });
      } else if (item.source === 'pull-request' && item.pullRequestId) {
        navigate({
          to: '/all/prs/$projectId/$prId',
          params: {
            projectId: item.projectId,
            prId: String(item.pullRequestId),
          },
        });
      } else if (item.taskId) {
        if (item.taskId === currentTaskId) return;
        navigate({
          to: '/all/$taskId',
          params: { taskId: item.taskId },
        });
      }
    },
    [currentTaskId, navigate, item, pullRequestUrl],
  );

  const openMenu = useCallback((e: React.MouseEvent | React.KeyboardEvent) => {
    e.preventDefault();
    menuRef.current?.toggle();
  }, []);

  const handlePin = useCallback(() => {
    if (isPinned) {
      unpin(item.id);
    } else {
      pin(item.id);
    }
    menuRef.current?.toggle();
  }, [isPinned, pin, unpin, item.id]);

  const handleToggleLowPriority = useCallback(() => {
    toggleLowPriority(item.id);
    menuRef.current?.toggle();
  }, [toggleLowPriority, item.id]);

  const handleDismiss = useCallback(() => {
    dismiss(item.id);
    menuRef.current?.toggle();
  }, [dismiss, item.id]);

  const openOverlay = useOverlaysStore((s) => s.open);
  const setDraftProjectId = useNewTaskDraftStore((s) => s.setSelectedProjectId);
  const setDraft = useNewTaskDraftStore((s) => s.setDraft);

  const handleCreateSubtask = useCallback(() => {
    if (!item.taskId) return;
    setDraftProjectId(item.projectId);
    setDraft(item.projectId, { parentTaskId: item.taskId });
    openOverlay('new-task');
    menuRef.current?.toggle();
  }, [item, setDraftProjectId, setDraft, openOverlay]);

  const handlePrClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (isModifiedClick(e) && openExternalUrl(pullRequestUrl)) {
        return;
      }
      if (item.pullRequestId) {
        navigate({
          to: '/all/prs/$projectId/$prId',
          params: {
            projectId: item.projectId,
            prId: String(item.pullRequestId),
          },
        });
      }
    },
    [navigate, item.projectId, item.pullRequestId, pullRequestUrl],
  );

  const handleUncommittedClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!item.taskId) return;
      const navigation = useNavigationStore.getState();
      navigation.setTaskViewMode(item.taskId, 'diff');
      navigation.setReviewMode(item.taskId, 'changes');
      navigate({
        to: '/all/$taskId',
        params: { taskId: item.taskId },
      });
    },
    [item.taskId, navigate],
  );

  const handleWorkItemClick = useCallback(
    (e: React.MouseEvent, workItemId: string) => {
      e.stopPropagation();
      if (
        isModifiedClick(e) &&
        openExternalUrl(
          getTaskWorkItemUrlsById(item.workItemUrls).get(workItemId),
        )
      ) {
        return;
      }
      const numericId = Number(workItemId);
      if (!Number.isFinite(numericId)) return;
      useWorkItemModalStore.getState().open({
        projectId: item.projectId,
        workItemId: numericId,
      });
    },
    [item.projectId, item.workItemUrls],
  );

  return (
    <Dropdown
      variant="bright"
      trigger={({ triggerRef }) => (
        <div
          ref={triggerRef as React.Ref<HTMLDivElement>}
          className={clsx(
            isDeleting && 'opacity-50',
            showRail && 'border-line-soft border-b',
          )}
        >
          {/* ─── Main row with graph rail ─── */}
          <div
            role="link"
            tabIndex={0}
            data-feed-selected={isSelected ? 'true' : 'false'}
            draggable={isDraggable}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onDragEnd={onDragEnd}
            onClick={handleClick}
            onContextMenu={openMenu}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleClick();
                return;
              }
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                openMenu(e);
              }
            }}
            className={clsx(
              'group/row relative flex cursor-pointer overflow-hidden transition-colors',
              !showRail && 'border-b',
              isRunning || isMobileBuildRunning
                ? [
                    'feed-running-row border-transparent',
                    (hasRunningCommand || isMobileBuildRunning) &&
                      'feed-command-running-row',
                    isSelected && 'feed-running-row-focused',
                    isSelected &&
                      (hasRunningCommand || isMobileBuildRunning) &&
                      'feed-command-running-row-focused',
                  ]
                  : needsPermission
                    ? 'feed-permission-row border-transparent'
                    : hasQuestion
                      ? 'feed-question-row border-transparent'
                      : isInterrupted
                        ? 'bg-status-run/5 border-status-run/20'
                        : hasUnread
                          ? 'feed-unread-row border-transparent'
                          : !showRail && 'border-line-soft',
              isSelected
                ? 'border-l-[3px] border-l-[var(--color-acc)]'
                : 'border-l-[3px] border-l-transparent',
              !isSelected &&
                !isRunning &&
                !isMobileBuildRunning &&
                !needsAttention &&
                !hasUnread &&
                'hover:bg-glass-light',
            )}
            style={{ minHeight: isSubtask ? 36 : 50 }}
          >
            {!isSubtask && <FeedProjectBackgroundLogo item={item} />}
            {(hasRunningCommand || isMobileBuildRunning) && (
              <div className="feed-command-running-bottom-border" />
            )}
            {/* ─ Rail column (tasks) ─ */}
            {isTask && !isSubtask && (
              <div className="relative shrink-0" style={{ width: RAIL_W }}>
                {/* Vertical rail line */}
                {showRail && (
                  <div
                    style={{
                      position: 'absolute',
                      left: NODE_X - 0.75,
                      top: 0,
                      bottom: 0,
                      width: 1.5,
                      background: railColor,
                      opacity: 0.45,
                    }}
                  />
                )}
                {/* Main node */}
                {showRail && (
                  <GraphNode attention={item.attention} color={railColor} />
                )}
              </div>
            )}

            {/* ─ Icon column (non-task items) ─ */}
            {!isTask && !isSubtask && (
              <div
                className="flex shrink-0 items-center justify-center"
                style={{ width: RAIL_W }}
              >
                {item.source === 'work-item' &&
                  (item.workItemType === 'Bug' ? (
                    <Bug className="text-status-fail h-3.5 w-3.5" />
                  ) : (
                    <ClipboardList className="text-status-azure h-3.5 w-3.5" />
                  ))}
                {item.source === 'pull-request' && (
                  <GitPullRequest className="text-status-pr h-3.5 w-3.5" />
                )}
                {item.source === 'note' && (
                  <StickyNote className="text-ink-3 h-3.5 w-3.5" />
                )}
              </div>
            )}

            {/* ─ Content column ─ */}
            <div
              className={clsx(
                'flex min-w-0 flex-1 flex-col gap-0.5 transition-[padding] duration-150',
                isSubtask ? 'py-2 pr-3 pl-1' : 'py-2.5 pr-3.5',
                isSelected && 'pl-3',
              )}
            >
              {/* Work item chips row */}
              {item.workItemIds && item.workItemIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 pb-0.5">
                  {item.workItemIds.map((wiId, index) => (
                    <WorkItemChip
                      key={wiId}
                      label={`#${wiId}`}
                      type={item.workItemTypes?.[index]}
                      isFocused={currentWorkItemId === wiId}
                      onClick={(e) => handleWorkItemClick(e, wiId)}
                    />
                  ))}
                  <WorkItemStatusChips matches={item.workItemStatusChips} />
                </div>
              )}

              {/* Title */}
              <div className="flex flex-wrap items-start gap-1.5">
                {item.taskType === 'skill-creation' && (
                  <Bot className="text-status-pr mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                {item.taskType === 'pr-review' && (
                  <span
                    aria-label="PR Workspace"
                    className="border-status-pr/30 bg-status-pr/10 text-status-pr mt-px shrink-0 rounded border px-1 py-0.5 text-[10px] font-medium leading-none uppercase"
                  >
                    PR Workspace
                  </span>
                )}
                {item.taskType === 'pr-review' && isDraft && (
                  <span
                    aria-label="Draft"
                    className="border-glass-border text-ink-3 mt-px shrink-0 rounded border px-1 py-0.5 text-[10px] font-medium leading-none uppercase"
                  >
                    Draft
                  </span>
                )}
                <span
                  className={clsx(
                    'order-first basis-full truncate leading-snug',
                    isSubtask
                      ? 'text-ink-2 text-[11.5px]'
                      : isSelected
                        ? 'text-ink-0 text-[12.5px] font-medium'
                        : 'text-ink-1 text-[12.5px]',
                  )}
                >
                  {itemTitle}
                </span>
                {isTask && (
                  <FeedItemDeviceBadge
                    taskId={item.taskId}
                    assignments={mobileDeviceAssignments}
                  />
                )}
                {isTask && mobileBuildStatus && (
                  <span
                    className={clsx(
                      'mt-px flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium ring-1',
                      mobileBuildStatus.status === 'running'
                        ? 'bg-status-run/10 text-status-run ring-status-run/25'
                        : mobileBuildStatus.status === 'succeeded'
                          ? 'bg-status-done/10 text-status-done ring-status-done/25'
                          : 'bg-status-fail/10 text-status-fail ring-status-fail/25',
                    )}
                    aria-label={`Mobile build ${mobileBuildStatus.status}`}
                  >
                    {mobileBuildStatus.status === 'running' ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    ) : mobileBuildStatus.status === 'succeeded' ? (
                      <CheckCircle2 className="h-2.5 w-2.5" />
                    ) : (
                      <XCircle className="h-2.5 w-2.5" />
                    )}
                    {mobileBuildStatus.status === 'running'
                      ? 'Build ongoing'
                      : mobileBuildStatus.status === 'succeeded'
                        ? 'Build succeeded'
                        : 'Build failed'}
                  </span>
                )}
                {item.source === 'task' && needsAttention && (
                  <span
                    className={clsx(
                      'mt-px flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium ring-1',
                      needsPermission
                        ? 'bg-status-run/10 text-status-run ring-status-run/25'
                        : 'bg-status-azure/10 text-status-azure ring-status-azure/25',
                    )}
                  >
                    {needsPermission ? (
                      <>
                        <ShieldQuestion className="h-2.5 w-2.5 shrink-0" />
                        Waiting for permission
                      </>
                    ) : (
                      <>
                        <MessageSquare className="h-2.5 w-2.5 shrink-0" />
                        Waiting for answer
                      </>
                    )}
                  </span>
                )}
              </div>

              {item.source === 'work-item' && item.workItemSummary && (
                <div className="text-ink-3 flex min-w-0 items-center gap-1.5 text-[10.5px] leading-snug">
                  <Sparkles className="text-acc h-3 w-3 shrink-0" />
                  <span className="line-clamp-1 min-w-0">
                    {item.workItemSummary}
                  </span>
                  {item.workItemSummaryStale && (
                    <span
                      className="bg-status-run h-1.5 w-1.5 shrink-0 rounded-full"
                      title="Summary source updated"
                    />
                  )}
                </div>
              )}

              {/* Bottom row: project + time + status */}
              <div className="flex flex-wrap items-center gap-1.5">
                {!isSubtask && <FeedProjectLabel item={item} />}
                <span className="text-ink-3/80 ml-auto shrink-0 font-mono text-[9.5px]">
                  {formatRelativeTime(itemTimestamp)}
                </span>

                {/* Interrupted task status */}
                {isInterrupted && (
                  <span className="bg-status-run/10 text-status-run ring-status-run/25 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1">
                    <CircleDotDashed className="h-2.5 w-2.5" />
                    Interrupted
                  </span>
                )}

                {/* PR status badges for work items (non-task) */}
                {item.source === 'work-item' &&
                  item.workItemPrStatus &&
                  item.workItemPrStatus !== 'active' && (
                    <span
                      className={clsx(
                        'flex items-center gap-0.5 text-[10px]',
                        item.workItemPrStatus === 'completed'
                          ? 'text-status-pr'
                          : 'text-ink-3',
                      )}
                    >
                      {item.workItemPrStatus === 'completed' ? (
                        <GitMerge className="h-3 w-3" />
                      ) : (
                        <GitPullRequest className="h-3 w-3" />
                      )}
                      {item.workItemPrStatus === 'completed'
                        ? 'Merged'
                        : 'Abandoned'}
                    </span>
                  )}

                {/* PR thread count */}
                {item.source === 'pull-request' &&
                  (item.activeThreadCount ?? 0) > 0 && (
                    <span
                      className="text-status-pr flex items-center gap-0.5"
                      title={`${item.activeThreadCount} active comment thread(s)`}
                    >
                      <MessageSquare className="h-3 w-3" />
                      <span className="text-[10px]">
                        {item.activeThreadCount}
                      </span>
                    </span>
                  )}
                {item.source === 'pull-request' &&
                  (item.resolvedThreadCount ?? 0) > 0 && (
                    <span
                      className="text-status-done flex items-center gap-0.5"
                      title={`${item.resolvedThreadCount} resolved comment thread(s)`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      <span className="text-[10px]">
                        {item.resolvedThreadCount}
                      </span>
                    </span>
                  )}

                {/* Draft badge (non-task items only, task draft shown in PR rail) */}
                {isDraft && item.source !== 'task' && (
                  <span className="border-glass-border text-ink-3 rounded border px-1 py-0 text-[9px]">
                    Draft
                  </span>
                )}

                {/* Work item state badge */}
                {item.source === 'work-item' && item.workItemState && (
                  <span className="bg-status-azure/15 text-status-azure ring-status-azure/30 ml-auto rounded px-1.5 py-0 text-[10px] font-medium ring-1">
                    {item.workItemState}
                  </span>
                )}
              </div>

              {/* Pending message */}
              {item.source === 'task' && item.pendingMessage && (
                <div
                  className={clsx(
                    'flex items-center gap-1 pt-0.5 text-[11px]',
                    hasQuestion ? 'text-status-azure' : 'text-status-run',
                  )}
                >
                  {/* Icon omitted when the title-row badge already signals state */}
                  {!needsAttention && (
                    <MessageSquare className="h-3 w-3 shrink-0" />
                  )}
                  <span className="min-w-0 truncate">
                    {item.pendingMessage}
                  </span>
                </div>
              )}

              {/* Pending review comments */}
              {item.source === 'task' && pendingCommentCount > 0 && (
                <div className="bg-status-pr/10 ring-status-pr/20 mt-0.5 flex items-center gap-1.5 rounded px-2 py-0.5 ring-1">
                  <MessageSquare className="text-status-pr h-3 w-3 shrink-0" />
                  <span className="text-status-pr text-[11px] font-medium">
                    {pendingCommentCount} pending{' '}
                    {pendingCommentCount === 1 ? 'comment' : 'comments'}
                  </span>
                </div>
              )}

              {/* Running commands */}
              {runningCommands.length > 0 && (
                <div className="bg-status-done/10 ring-status-done/20 mt-0.5 flex items-center gap-1.5 rounded px-2 py-0.5 ring-1">
                  <Terminal className="text-status-done animate-command-running h-3 w-3 shrink-0" />
                  <span className="text-status-done min-w-0 truncate text-[11px]">
                    {runningCommands.map(getRunCommandDisplayName).join(', ')}
                  </span>
                </div>
              )}

              {/* Background jobs */}
              {hasNonDeleteBgJob && (
                <div className="bg-acc/10 ring-acc/20 mt-0.5 flex items-center gap-1.5 rounded px-2 py-0.5 ring-1">
                  <Loader2 className="text-acc-ink h-3 w-3 shrink-0 animate-spin" />
                  <span className="text-acc-ink min-w-0 truncate text-[11px]">
                    {runningBgJobs
                      .filter((j) => j.type !== 'task-deletion')
                      .map((j) => bgJobLabel(j.type))
                      .join(', ')}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* ─── Sub-task rows (branch off main rail) ─── */}
          {hasChildren &&
            visibleChildren.map((child) => (
              <SubtaskRow
                key={child.id}
                child={child}
                currentWorkItemId={currentWorkItemId}
                isRunning={child.attention === 'running'}
                isSelected={child.taskId === currentTaskId}
                mobileDeviceAssignments={mobileDeviceAssignments}
              />
            ))}

          {/* ─── PR merge node at bottom ─── */}
          {hasPr && !isSubtask && (
            <div
              className={clsx(
                'relative flex cursor-pointer transition-colors',
                'hover:bg-glass-light',
                isPrFocused
                  ? 'border-l-[3px] border-l-[var(--color-acc)]'
                  : 'border-l-[3px] border-l-transparent',
              )}
              style={{ minHeight: 30 }}
              onClick={handlePrClick}
            >
              <div className="relative shrink-0" style={{ width: RAIL_W }}>
                {/* Rail line from node down to diamond */}
                <div
                  style={{
                    position: 'absolute',
                    left: NODE_X - 0.75,
                    top: 0,
                    bottom: 14,
                    width: 1.5,
                    background: prStateColor,
                    opacity: 0.45,
                  }}
                />
                <PrDiamond color={prStateColor} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1 py-1.5 pr-3.5">
                <div className="text-ink-3 flex min-w-0 flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span
                    className={clsx(
                      'font-mono',
                      prMerged ? 'text-status-done' : 'text-status-pr',
                    )}
                  >
                    {prMerged ? (
                      <GitMerge className="inline h-3 w-3" />
                    ) : (
                      <GitPullRequest className="inline h-3 w-3" />
                    )}{' '}
                    #{item.pullRequestId}
                  </span>
                  <span>{prStatusLabel}</span>
                  {prWaitingForAuthor && (
                    <span className="flex items-center gap-0.5 text-amber-400">
                      <Hand className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">Waiting for author</span>
                    </span>
                  )}
                  {isDraft && (
                    <span className="border-glass-border text-ink-3 rounded border px-1 py-0 text-[9px]">
                      Draft
                    </span>
                  )}
                  {prApprovalCount > 0 && (
                    <span
                      className="text-status-done flex items-center gap-0.5"
                      title={approvedBy
                        .map((reviewer) => reviewer.displayName)
                        .join(', ')}
                    >
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">
                        {prApprovalCount === 1
                          ? 'Approved'
                          : `${prApprovalCount} approvals`}
                      </span>
                    </span>
                  )}
                  {prHasConflicts && (
                    <span className="text-status-fail flex items-center gap-0.5">
                      <XCircle className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">Conflicts</span>
                    </span>
                  )}
                  {item.hasUncommittedChanges && !prMerged && (
                    <button
                      type="button"
                      onClick={handleUncommittedClick}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="text-status-run hover:bg-status-run/15 flex items-center gap-0.5 rounded px-1 py-0.5 transition-colors"
                      title="Open uncommitted worktree changes"
                    >
                      <CircleDotDashed className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">Uncommitted</span>
                    </button>
                  )}
                  {item.hasUnpushedCommits && !prMerged && (
                    <span
                      className="text-status-run flex items-center gap-0.5"
                      title="Local commits not pushed to remote"
                    >
                      <ArrowUpFromLine className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">Unpushed</span>
                    </span>
                  )}
                  {(item.activeThreadCount ?? 0) > 0 && (
                    <span
                      className="text-status-pr flex items-center gap-0.5"
                      title={`${item.activeThreadCount} active comment thread(s)`}
                    >
                      <MessageSquare className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">
                        {item.activeThreadCount}
                      </span>
                    </span>
                  )}
                  {(item.resolvedThreadCount ?? 0) > 0 && (
                    <span
                      className="text-status-done flex items-center gap-0.5"
                      title={`${item.resolvedThreadCount} resolved comment thread(s)`}
                    >
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      <span className="text-[9.5px]">
                        {item.resolvedThreadCount}
                      </span>
                    </span>
                  )}
                  {!prMerged && item.pullRequestId && (
                    <RailPrCiStatus
                      projectId={item.projectId}
                      prId={item.pullRequestId}
                    />
                  )}
                  {canComplete && <CompleteTaskButton taskId={item.taskId!} />}
                </div>
                {showRailPrAutoComplete && item.pullRequestId && (
                  <RailPrAutoCompleteButton
                    projectId={item.projectId}
                    prId={item.pullRequestId}
                    canSet={canSetPrAutoComplete}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}
      dropdownRef={menuRef}
      className="min-w-[180px]"
    >
      <DropdownItem
        onClick={handlePin}
        shortcut="cmd+shift+p"
        icon={
          isPinned ? (
            <PinOff className="text-ink-2" />
          ) : (
            <Pin className="text-ink-2" />
          )
        }
      >
        {isPinned ? 'Unpin' : 'Pin to top'}
      </DropdownItem>
      <DropdownItem
        onClick={handleToggleLowPriority}
        shortcut="cmd+shift+l"
        icon={<ArrowDownNarrowWide className="text-ink-2" />}
      >
        {isLowPriority ? 'Remove low priority' : 'Mark low priority'}
      </DropdownItem>
      <DropdownItem
        onClick={handleDismiss}
        shortcut="cmd+shift+d"
        icon={<XCircle className="text-ink-2" />}
      >
        Dismiss
      </DropdownItem>
      {item.source === 'task' && item.taskId && (
        <DropdownItem
          onClick={handleCreateSubtask}
          icon={<ListTodo className="text-ink-2" />}
        >
          Create sub-task
        </DropdownItem>
      )}
      <DropdownDivider />
      <DropdownInfo label="Menu shortcut" value="Shift+F10" />
    </Dropdown>
  );
}

// ─── SubtaskRow (renders with branch connector from parent rail) ──
function SubtaskRow({
  child,
  currentWorkItemId,
  isRunning,
  isSelected,
  mobileDeviceAssignments,
}: {
  child: FeedItem;
  currentWorkItemId?: string;
  isRunning: boolean;
  isSelected?: boolean;
  mobileDeviceAssignments?: readonly MobilePreviewDeviceAssignment[];
}) {
  const navigate = useNavigate();
  const childRunCommandStatus = useTaskMessagesStore((s) =>
    child.taskId ? s.runCommandRunning[child.taskId] : undefined,
  );
  const childMobileBuildStatus = useTaskMessagesStore((s) =>
    child.taskId ? s.mobileBuildStatuses?.[child.taskId] : undefined,
  );
  const childIsMobileBuildRunning = childMobileBuildStatus?.status === 'running';
  const childRunningCommands = useMemo(
    () =>
      childRunCommandStatus?.commands.filter((c) => c.status === 'running') ??
      [],
    [childRunCommandStatus],
  );
  const childHasRunningCommand = childRunningCommands.length > 0;
  const childRunningBgJobs = useRunningBackgroundJobsForTask(
    child.taskId ?? null,
  );
  const childMergeJobs = useMemo(
    () => childRunningBgJobs.filter((job) => job.type === 'merge'),
    [childRunningBgJobs],
  );

  const handleClick = useCallback(() => {
    if (child.taskId) {
      navigate({
        to: '/all/$taskId',
        params: { taskId: child.taskId },
      });
    }
  }, [navigate, child.taskId]);

  const handleWorkItemClick = useCallback(
    (e: React.MouseEvent, workItemId: string) => {
      e.stopPropagation();
      if (
        isModifiedClick(e) &&
        openExternalUrl(
          getTaskWorkItemUrlsById(child.workItemUrls).get(workItemId),
        )
      ) {
        return;
      }
      const numericId = Number(workItemId);
      if (!Number.isFinite(numericId)) return;
      useWorkItemModalStore.getState().open({
        projectId: child.projectId,
        workItemId: numericId,
      });
    },
    [child.projectId, child.workItemUrls],
  );

  const childNeedsPermission = child.attention === 'needs-permission';
  const childHasQuestion = child.attention === 'has-question';
  const childNeedsAttention = childNeedsPermission || childHasQuestion;

  return (
    <div
      onClick={handleClick}
      className={clsx(
        'relative flex cursor-pointer transition-colors',
        (isRunning || childIsMobileBuildRunning) && 'feed-running-row',
        (isRunning || childIsMobileBuildRunning) &&
          (childHasRunningCommand || childIsMobileBuildRunning) &&
          'feed-command-running-row',
        isRunning && isSelected && 'feed-running-row-focused',
        isRunning &&
          isSelected &&
          childHasRunningCommand &&
          'feed-command-running-row-focused',
        !isRunning && !childIsMobileBuildRunning && childNeedsPermission && 'feed-permission-row',
        !isRunning && !childIsMobileBuildRunning && childHasQuestion && 'feed-question-row',
        !isRunning &&
          !childNeedsAttention &&
          !child.hasUnread &&
          !isSelected &&
          'hover:bg-glass-light',
        child.hasUnread &&
          !isRunning &&
          !childNeedsAttention &&
          'feed-unread-row',
        isSelected
          ? 'border-l-[3px] border-l-[var(--color-acc)]'
          : 'border-l-[3px] border-l-transparent',
      )}
      style={{ minHeight: 36 }}
    >
      {childHasRunningCommand && (
        <div className="feed-command-running-bottom-border" />
      )}
      {childMobileBuildStatus && (
        <span
          className={clsx(
            'absolute right-2 top-2 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1',
            childMobileBuildStatus.status === 'running'
              ? 'bg-status-run/10 text-status-run ring-status-run/25'
              : childMobileBuildStatus.status === 'succeeded'
                ? 'bg-status-done/10 text-status-done ring-status-done/25'
                : 'bg-status-fail/10 text-status-fail ring-status-fail/25',
          )}
        >
          {childMobileBuildStatus.status === 'running' ? 'Build ongoing' : childMobileBuildStatus.status === 'succeeded' ? 'Build succeeded' : 'Build failed'}
        </span>
      )}
      {/* Rail with branch SVG */}
      <div className="relative shrink-0" style={{ width: RAIL_W }}>
        {/* Parent rail continues */}
        <div
          style={{
            position: 'absolute',
            left: NODE_X - 0.75,
            top: 0,
            bottom: 0,
            width: 1.5,
            background: FEED_RAIL_COLOR,
            opacity: 0.45,
          }}
        />
        {/* Branch curve */}
        <svg
          width={RAIL_W}
          height={36}
          className="absolute inset-0"
          style={{ pointerEvents: 'none' }}
        >
          <path
            d={`M ${NODE_X} 0 L ${NODE_X} 12 Q ${NODE_X} 18 ${NODE_X + 7} 18 L ${RAIL_W - 6} 18`}
            stroke={FEED_RAIL_COLOR}
            strokeWidth="1.5"
            fill="none"
            opacity="0.7"
          />
        </svg>
        {/* Sub-task node */}
        <GraphNode attention={child.attention} isSubtask />
      </div>

      {/* Sub-task content */}
      <div className="flex min-w-0 flex-1 flex-col justify-center py-2 pr-3.5 pl-1">
        <div className="flex items-center gap-1.5">
          <span className="text-ink-2 min-w-0 flex-1 truncate text-[11.5px]">
            {child.title}
          </span>
          <FeedItemDeviceBadge
            taskId={child.taskId}
            assignments={mobileDeviceAssignments}
          />
          {childNeedsAttention && (
            <span
              className={clsx(
                'flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium ring-1',
                childNeedsPermission
                  ? 'bg-status-run/10 text-status-run ring-status-run/25'
                  : 'bg-status-azure/10 text-status-azure ring-status-azure/25',
              )}
            >
              {childNeedsPermission ? (
                <>
                  <ShieldQuestion className="h-2.5 w-2.5 shrink-0" />
                  Waiting for permission
                </>
              ) : (
                <>
                  <MessageSquare className="h-2.5 w-2.5 shrink-0" />
                  Waiting for answer
                </>
              )}
            </span>
          )}
          <span className="text-ink-4 shrink-0 font-mono text-[9px]">
            {formatRelativeTime(child.timestamp)}
          </span>
        </div>
        {/* Background merge jobs */}
        {childMergeJobs.length > 0 && (
          <div className="bg-acc/10 ring-acc/20 mt-0.5 flex items-center gap-1.5 rounded px-2 py-0.5 ring-1">
            <Loader2 className="text-acc-ink h-3 w-3 shrink-0 animate-spin" />
            <span className="text-acc-ink min-w-0 truncate text-[11px]">
              {childMergeJobs.map((job) => bgJobLabel(job.type)).join(', ')}
            </span>
          </div>
        )}
        {/* Sub-task work items */}
        {child.workItemIds && child.workItemIds.length > 0 && (
          <div className="mt-0.5 flex flex-wrap gap-1">
          {child.workItemIds.map((wiId, index) => (
              <WorkItemChip
                key={wiId}
                label={`#${wiId}`}
                type={child.workItemTypes?.[index]}
                isFocused={currentWorkItemId === wiId}
                onClick={(e) => handleWorkItemClick(e, wiId)}
              />
            ))}
            <WorkItemStatusChips matches={child.workItemStatusChips} />
          </div>
        )}
      </div>
    </div>
  );
}
