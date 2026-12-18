import {
  blockNoteJsonToMarkdown,
  markdownToBlockNoteJson,
} from '@shared/feed-note-blocknote';
import type { FeedItem, FeedItemAttention, FeedNote } from '@shared/feed-types';
import {
  FIELD_WORK_ITEM_TYPE,
  getChangedDate,
  getState,
  getStringField,
  getTitle,
  getWorkItemType,
} from '@shared/work-item-field-types';
import {
  getStatusChipRuleFieldRefNames,
} from '@shared/work-item-status-chip-types';
import {
  matchWorkItemStatusChipRules,
  mergeWorkItemStatusChipMatches,
} from '@shared/work-item-status-chip';
import type { TaskStatus, TaskStep, TaskStepStatus } from '@shared/types';
import type { AzureDevOpsPullRequest } from '@shared/azure-devops-types';
import { getTaskWorkItemUrlsById } from '@shared/task-work-item-links';
import { getWorkItemSummaryExcerpt } from '@shared/work-item-summary';


import {
  FeedNoteRepository,
  ProjectRepository,
  TaskRepository,
  WorkItemSummaryRepository,
} from '../database/repositories';
import { dbg } from '../lib/debug';
import { PrViewSnapshotRepository } from '../database/repositories/pr-view-snapshots';
import { TaskStepRepository } from '../database/repositories/task-steps';



import {
  getCurrentUser,
  getPullRequestActivityMetadata,
  getPullRequestStatuses,
  getWorkItemById,
  type LinkedPr,
  listPullRequests,
  queryAssignedWorkItems,
} from './azure-devops-service';
import {
  hasUncommittedWorktreeChanges,
  hasUnpushedWorktreeCommits,
} from './worktree-service';
import { emitCacheEvent } from './cache-event-service';
import { getMostRecentlyUpdatedStep } from './step-service';
import { reconcilePrWorkspaceState } from './pr-review-task-service';



// In-memory cache for PR feed items to avoid hammering Azure DevOps API
let prCache: {
  items: FeedItem[];
  pullRequests: Array<{
    providerId: string;
    repoId: string;
    projectId: string;
    pullRequest: AzureDevOpsPullRequest;
  }>;
  fetchedAt: number;
} | null = null;
const PR_CACHE_TTL_MS = 3 * 60 * 1000;

let activityCache: {
  metadata: Map<
    string,
    {
      lastCommitDate: string | null;
      lastThreadActivityDate: string | null;
      activeThreadCount: number;
      unresolvedCommentCount: number;
      resolvedThreadCount: number;
    }
  >;
  fetchedAt: number;
} | null = null;

let workItemCache: { items: FeedItem[]; fetchedAt: number } | null = null;
const WORK_ITEM_CACHE_TTL_MS = 3 * 60 * 1000;

export function invalidatePrCache(): void {
  prCache = null;
  activityCache = null;
}

export function invalidateWorkItemCache(): void {
  workItemCache = null;
}

const PR_ACTIVITY_CHUNK_SIZE = 10;
const WORK_ITEM_TYPE_CHUNK_SIZE = 10;

async function runInChunks<T>(
  items: T[],
  chunkSize: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    await Promise.all(chunk.map(fn));
  }
}

function isNewerActivity({
  latest,
  viewed,
}: {
  latest: string | null;
  viewed: string | null;
}): boolean {
  if (!latest) return false;
  if (!viewed) return true;
  return latest > viewed;
}

function linkedPrKey(linkedPr: LinkedPr): string {
  return `${linkedPr.projectId}:${linkedPr.repoId}:${linkedPr.prId}`;
}

function linkedPrIdentityKey(providerId: string, linkedPr: LinkedPr): string {
  return `${providerId}:${linkedPr.repoId}:${linkedPr.prId}`;
}

function feedItemPrIdentityKey(item: FeedItem): string | null {
  if (item.pullRequestId == null) return null;

  if (item.pullRequestProviderId && item.pullRequestRepoId) {
    return `${item.pullRequestProviderId}:${item.pullRequestRepoId}:${item.pullRequestId}`;
  }

  return `${item.projectId}:${item.pullRequestId}`;
}

function emitPullRequestSnapshots(
  pullRequests: NonNullable<typeof prCache>['pullRequests'],
) {
  for (const snapshot of pullRequests) {
    emitCacheEvent({
      type: 'pullRequest.upsert',
      providerId: snapshot.providerId,
      repoId: snapshot.repoId,
      projectId: snapshot.projectId,
      pullRequest: snapshot.pullRequest,
      invalidateFeed: false,
    });
  }
}

/**
 * Derives the attention level for a task based on its own status and its steps' statuses.
 * Priority order: errored > needs-permission > completed > running > waiting
 */
function deriveTaskAttention({
  taskStatus,
  steps,
}: {
  taskStatus: TaskStatus;
  steps: TaskStep[];
}): FeedItemAttention {
  // Use the most recently updated step's status for errored/interrupted so that
  // earlier failed steps don't keep the feed item marked as errored once a
  // newer step has progressed past that state.
  const mostRecentStep = getMostRecentlyUpdatedStep(steps);
  if (taskStatus === 'errored' || mostRecentStep?.status === 'errored') {
    return 'errored';
  }

  if (
    taskStatus === 'interrupted' ||
    mostRecentStep?.status === 'interrupted'
  ) {
    return 'interrupted';
  }

  // Waiting can mean different things (permission, question, or general wait).
  // We keep this neutral here and let renderer-side state refine the attention
  // to "needs-permission" or "has-question" when pending requests are known.
  if (taskStatus === 'waiting') {
    return 'waiting';
  }

  // If any step completed and no step is running, the task round is complete
  if (taskStatus === 'completed') {
    return 'completed';
  }

  // If any step is actively running
  if (taskStatus === 'running' || steps.some((s) => s.status === 'running')) {
    return 'running';
  }

  // Fallback: task exists but nothing active
  return 'waiting';
}

/**
 * Returns the subtitle text for a feed item based on the most relevant step.
 */
function getSubtitleFromSteps({
  stepStatuses,
  stepNames,
}: {
  stepStatuses: TaskStepStatus[];
  stepNames: string[];
}): string | undefined {
  // Find the most relevant step: first running, then first errored, then last completed
  const runningIdx = stepStatuses.indexOf('running');
  if (runningIdx !== -1) {
    return stepNames[runningIdx];
  }

  const erroredIdx = stepStatuses.indexOf('errored');
  if (erroredIdx !== -1) {
    return stepNames[erroredIdx];
  }

  // Last completed step
  for (let i = stepStatuses.length - 1; i >= 0; i--) {
    if (stepStatuses[i] === 'completed') {
      return stepNames[i];
    }
  }

  return undefined;
}

/**
 * Aggregates active and recently completed tasks into FeedItem[].
 */
export async function getTaskFeedItems({
  prItems = [],
}: {
  prItems?: FeedItem[];
} = {}): Promise<FeedItem[]> {
  const startedAt = Date.now();
  dbg.feed('getTaskFeedItems: fetching active tasks');

  const [activeTasks, prWorkspaceTasks] = await Promise.all([
    TaskRepository.findAllActive(),
    TaskRepository.findPrWorkspaceTasksForFeed(),
  ]);
  const activeTaskIds = new Set(activeTasks.map((task) => task.id));
  activeTasks.push(
    ...prWorkspaceTasks.filter((task) => !activeTaskIds.has(task.id)),
  );
  const stepsByTaskId = await TaskStepRepository.findByTaskIds(
    activeTasks.map((task) => task.id),
  );
  dbg.feed('getTaskFeedItems: %d active', activeTasks.length);

  const feedItems: FeedItem[] = [];

  for (const task of activeTasks) {
    const steps = stepsByTaskId[task.id] ?? [];
    const stepStatuses = steps.map((s) => s.status);
    const stepNames = steps.map((s) => s.name);

    const attention = deriveTaskAttention({
      taskStatus: task.status,
      steps,
    });

    const subtitle = getSubtitleFromSteps({ stepStatuses, stepNames });

    // The findAllActive / findAllCompleted queries join with projects table
    // and include projectName, projectColor as extra fields.
    const taskWithProject = task as typeof task & {
      projectName: string;
      projectColor: string;
      projectLogoPath: string | null;
      repoProviderId: string | null;
      repoId: string | null;
    };

    const taskFeedItem: FeedItem = {
      id: `task:${task.id}`,
      source: 'task',
      attention,
      timestamp: task.updatedAt,
      projectId: task.projectId,
      projectName: taskWithProject.projectName,
      projectColor: taskWithProject.projectColor,
      projectLogoPath: taskWithProject.projectLogoPath,
      projectPriority: 'normal',
      title: task.name ?? task.prompt.slice(0, 80),
      subtitle,
      hasUnread: task.hasUnread,
      taskId: task.id,
      taskType: task.type,
      pendingMessage: task.pendingMessage ?? undefined,
      pullRequestId: task.pullRequestId
        ? parseInt(task.pullRequestId, 10)
        : undefined,
      pullRequestProviderId: taskWithProject.repoProviderId ?? undefined,
      pullRequestRepoId: taskWithProject.repoId ?? undefined,
      pullRequestUrl: task.pullRequestUrl ?? undefined,
      workItemIds: task.workItemIds ?? undefined,
      workItemUrls: task.workItemUrls ?? undefined,
    };

    feedItems.push(taskFeedItem);
  }

  // Fetch child tasks and nest them into parent feed items
  const parentTaskIds = activeTasks.map((t) => t.id);
  const childrenByParent =
    await TaskRepository.findChildrenForTasks(parentTaskIds);

  // Load steps for all child tasks
  const allChildTasks = Object.values(childrenByParent).flat();
  const childStepsByTaskId = await TaskStepRepository.findByTaskIds(
    allChildTasks.map((c) => c.id),
  );

  for (const item of feedItems) {
    if (item.source !== 'task' || !item.taskId) continue;
    const children = childrenByParent[item.taskId];
    if (!children?.length) continue;

    item.children = children.map((childRow) => {
      const child = childRow as typeof childRow & {
        projectName: string;
        projectColor: string;
        projectLogoPath: string | null;
        repoProviderId: string | null;
        repoId: string | null;
      };
      const steps = childStepsByTaskId[child.id] ?? [];
      const childAttention = deriveTaskAttention({
        taskStatus: child.status as TaskStatus,
        steps,
      });
      const childSubtitle = getSubtitleFromSteps({
        stepStatuses: steps.map((s) => s.status),
        stepNames: steps.map((s) => s.name),
      });

      return {
        id: `task:${child.id}`,
        source: 'task' as const,
        attention: childAttention,
        timestamp: child.updatedAt,
        projectId: child.projectId,
        projectName: child.projectName,
        projectColor: child.projectColor,
        projectLogoPath: child.projectLogoPath,
        projectPriority: 'normal' as const,
        title: child.name ?? (child.prompt as string).slice(0, 80),
        subtitle: childSubtitle,
        hasUnread: Boolean(child.hasUnread),
        isCompleted: Boolean(child.userCompleted),
        taskId: child.id,
        taskType: (child.type ?? 'agent') as string,
        parentTaskId: child.parentTaskId ?? undefined,
        pendingMessage: child.pendingMessage ?? undefined,
        pullRequestId: child.pullRequestId
          ? parseInt(child.pullRequestId, 10)
          : undefined,
        pullRequestProviderId: child.repoProviderId ?? undefined,
        pullRequestRepoId: child.repoId ?? undefined,
        pullRequestUrl: child.pullRequestUrl ?? undefined,
        workItemUrls: child.workItemUrls
          ? JSON.parse(child.workItemUrls as string)
          : undefined,
        workItemIds: child.workItemIds
          ? JSON.parse(child.workItemIds as string)
          : undefined,
      };
    });
  }

  const allTaskFeedItems = feedItems.flatMap((item) => [
    item,
    ...(item.children ?? []),
  ]);
  const feedItemsByTaskId = new Map(
    allTaskFeedItems.flatMap((item) =>
      item.taskId ? [[item.taskId, item] as const] : [],
    ),
  );
  await runInChunks(
    [...activeTasks, ...allChildTasks].filter(
      (task) => task.pullRequestId && task.worktreePath,
    ),
    10,
    async (task) => {
      const item = feedItemsByTaskId.get(task.id);
      if (!item) return;

      const [uncommittedResult, unpushedResult] = await Promise.allSettled([
        hasUncommittedWorktreeChanges(task.worktreePath!),
        hasUnpushedWorktreeCommits(task.worktreePath!),
      ]);
      if (uncommittedResult.status === 'fulfilled') {
        item.hasUncommittedChanges = uncommittedResult.value;
      } else {
        dbg.feed(
          'getTaskFeedItems: failed checking uncommitted status for task %s: %O',
          task.id,
          uncommittedResult.reason,
        );
      }
      if (unpushedResult.status === 'fulfilled') {
        item.hasUnpushedCommits = unpushedResult.value;
      } else {
        dbg.feed(
          'getTaskFeedItems: failed checking unpushed status for task %s: %O',
          task.id,
          unpushedResult.reason,
        );
      }
    },
  );

  const workItemEnrichmentStartedAt = Date.now();
  await enrichTaskFeedItemsWithWorkItemTypes({ feedItems });
  dbg.feed(
    'getTaskFeedItems: work-item enrichment finished in %dms (%d linked feed items)',
    Date.now() - workItemEnrichmentStartedAt,
    feedItems.reduce(
      (count, item) => count + (item.workItemIds?.length ?? 0),
      0,
    ),
  );
  await enrichTaskFeedItemsWithPrStatus({
    feedItems,
    prItems,
  });

  dbg.feed(
    'getTaskFeedItems: returning %d tasks after %dms',
    feedItems.length,
    Date.now() - startedAt,
  );
  return feedItems;
}

/**
 * Aggregates feed items across sources. Kept for older callers; the renderer
 * fetches source-specific endpoints so each query can invalidate separately.
 */
export async function getFeedItems(): Promise<FeedItem[]> {
  const prItems = await fetchPrFeedItems();
  const [taskItems, noteItems, workItemItems] = await Promise.all([
    getTaskFeedItems({ prItems }),
    fetchNoteFeedItems(),
    fetchWorkItemFeedItems(prItems),
  ]);
  const activeNoteItems = noteItems.filter((item) => !item.isCompleted);

  const taskWorkItemIds = new Set(
    taskItems.flatMap((t) => (t.workItemIds ?? []).map(Number)),
  );
  const filteredWorkItems = workItemItems.filter(
    (wi) => wi.workItemId === undefined || !taskWorkItemIds.has(wi.workItemId),
  );

  const allItems = [
    ...taskItems,
    ...prItems,
    ...activeNoteItems,
    ...filteredWorkItems,
  ];

  dbg.feed(
    'getFeedItems: returning %d items (%d tasks, %d PRs, %d notes, %d work items [%d filtered])',
    allItems.length,
    taskItems.length,
    prItems.length,
    activeNoteItems.length,
    filteredWorkItems.length,
    workItemItems.length - filteredWorkItems.length,
  );
  return allItems;
}

async function enrichTaskFeedItemsWithWorkItemTypes({
  feedItems,
}: {
  feedItems: FeedItem[];
}): Promise<void> {
  const projects = await ProjectRepository.findAll();
  const providerByProjectId = new Map(
    projects.map((project) => [project.id, project.workItemProviderId]),
  );
  const workItemCache = new Map<string, Awaited<ReturnType<typeof getWorkItemById>>>();
  const linkedItems = feedItems.flatMap((item) => [
    item,
    ...(item.children ?? []),
  ]);

  await runInChunks(linkedItems, WORK_ITEM_TYPE_CHUNK_SIZE, async (item) => {
    if (!item.workItemIds?.length) return;
    const providerId = providerByProjectId.get(item.projectId);
    if (!providerId) return;

    const project = projects.find((candidate) => candidate.id === item.projectId);
    const rules = project?.workItemDisplayConfig?.statusChips ?? [];
    const uniqueExtraFieldRefNames = getStatusChipRuleFieldRefNames(rules);
    const workItemDetails = await Promise.all(
      item.workItemIds.map(async (workItemId) => {
        const cacheKey = `${providerId}:${workItemId}:${uniqueExtraFieldRefNames.join(',')}`;
        if (workItemCache.has(cacheKey)) return workItemCache.get(cacheKey) ?? null;

        const numericWorkItemId = Number(workItemId);
        if (!Number.isFinite(numericWorkItemId)) {
          workItemCache.set(cacheKey, null);
          return null;
        }

        try {
          const workItem = await getWorkItemById({
            providerId,
            workItemId: numericWorkItemId,
            ...(uniqueExtraFieldRefNames.length > 0
              ? { extraFieldRefNames: uniqueExtraFieldRefNames }
              : {}),
          });
          workItemCache.set(cacheKey, workItem);
          return workItem;
        } catch (err) {
          dbg.feed(
            'enrichTaskFeedItemsWithWorkItemTypes: failed fetching work item %s for project %s: %O',
            workItemId,
            item.projectId,
            err,
          );
          workItemCache.set(cacheKey, null);
          return null;
        }
      }),
    );

    const savedUrls = getTaskWorkItemUrlsById(item.workItemUrls);
    item.workItemUrls = item.workItemIds.map(
      (id, index) => savedUrls.get(id) || workItemDetails[index]?.url || '',
    );
    item.workItemTypes = workItemDetails.map((workItem) =>
      workItem ? (getStringField(workItem, FIELD_WORK_ITEM_TYPE) ?? null) : null,
    );
    if (rules.length > 0) {
      for (const [index, workItem] of workItemDetails.entries()) {
        if (!workItem) continue;
        for (const rule of rules) {
          if (workItem.fields[rule.field] === undefined) {
            dbg.feed(
              'enrichTaskFeedItemsWithWorkItemTypes: missing status chip field %s for work item %s (project %s, linked index %d)',
              rule.field,
              item.workItemIds[index],
              item.projectId,
              index,
            );
          }
        }
      }
      const matches = workItemDetails.flatMap((workItem) =>
        workItem
          ? matchWorkItemStatusChipRules({ workItem, rules })
          : [],
      );
      item.workItemStatusChips = mergeWorkItemStatusChipMatches(matches);
    }
  });
}

async function enrichTaskFeedItemsWithPrStatus({
  feedItems,
  prItems,
}: {
  feedItems: FeedItem[];
  prItems: FeedItem[];
}): Promise<void> {
  const reconciledPrs = new Set<string>();
  const reconcileObservedPr = async (item: FeedItem, pullRequestId: number) => {
    const key = `${item.projectId}:${pullRequestId}`;
    if (reconciledPrs.has(key)) return;
    reconciledPrs.add(key);
    try {
      await reconcilePrWorkspaceState({
        projectId: item.projectId,
        pullRequestId,
      });
    } catch (err) {
      dbg.feed(
        'Failed reconciling PR workspace state for project %s PR %s: %O',
        item.projectId,
        pullRequestId,
        err,
      );
    }
  };
  // --- Enrich task feed items with PR status ---
  // Build a set of known active PRs from the PR feed.
  const activePrMap = new Map<
    string,
    {
      isDraft: boolean;
      mergeStatus: FeedItem['pullRequestMergeStatus'];
      approvedBy: FeedItem['approvedBy'];
      isWaitingForAuthor: boolean;
      activeThreadCount: FeedItem['activeThreadCount'];
      unresolvedCommentCount: FeedItem['unresolvedCommentCount'];
      resolvedThreadCount: FeedItem['resolvedThreadCount'];
    }
  >();
  for (const prItem of prItems) {
    const key = feedItemPrIdentityKey(prItem);
    if (!key) continue;

    activePrMap.set(key, {
      isDraft: !!prItem.isDraft,
      mergeStatus: prItem.pullRequestMergeStatus,
      approvedBy: prItem.approvedBy,
      isWaitingForAuthor: !!prItem.isWaitingForAuthor,
      activeThreadCount: prItem.activeThreadCount,
      unresolvedCommentCount: prItem.unresolvedCommentCount,
      resolvedThreadCount: prItem.resolvedThreadCount,
    });
  }

  // Refresh linked task PRs directly; active-feed data remains fallback metadata.
  const projects = await ProjectRepository.findAll();
  const projectsById = new Map(projects.map((p) => [p.id, p]));

  const taskPrsToFetch: {
    item: FeedItem;
    linkedPr: LinkedPr;
    providerId: string;
  }[] = [];

  // Include child subtasks: they own their own PRs and the feed surfaces
  // their PR status on the parent's rail.
  const taskItemsWithChildren = feedItems.flatMap((item) => [
    item,
    ...(item.children ?? []),
  ]);

  for (const item of taskItemsWithChildren) {
    if (item.source !== 'task') continue;

    // Case 1: task has pullRequestId directly — check if we know the status
    if (item.pullRequestId) {
      const itemPrKey = feedItemPrIdentityKey(item);
      const activePrInfo = itemPrKey ? activePrMap.get(itemPrKey) : undefined;
      if (activePrInfo) {
        // Use active-feed metadata as fallback if direct status refresh fails.
        item.workItemPrStatus = 'active';
        item.isDraft = activePrInfo.isDraft;
        item.pullRequestMergeStatus = activePrInfo.mergeStatus;
        item.approvedBy = activePrInfo.approvedBy;
        item.isWaitingForAuthor = activePrInfo.isWaitingForAuthor;
        item.activeThreadCount = activePrInfo.activeThreadCount;
        item.unresolvedCommentCount = activePrInfo.unresolvedCommentCount;
        item.resolvedThreadCount = activePrInfo.resolvedThreadCount;
        await reconcileObservedPr(item, item.pullRequestId);
      }

      const project = projectsById.get(item.projectId);
      if (
        project?.repoProviderId &&
        project.repoProjectId &&
        project.repoId
      ) {
        taskPrsToFetch.push({
          item,
          linkedPr: {
            prId: item.pullRequestId,
            projectId: project.repoProjectId,
            repoId: project.repoId,
          },
          providerId: project.repoProviderId,
        });
      }
      continue;
    }

    // Case 2: task has no pullRequestId — skip.
    // Previously this propagated PR status from linked work items, but that
    // incorrectly matched PRs when multiple tasks share the same work item.
    // Tasks should only show PR status via their direct pullRequestId.
  }

  // Fetch unknown task PR statuses grouped by provider
  if (taskPrsToFetch.length > 0) {
    const byProvider = new Map<
      string,
      { item: FeedItem; linkedPr: LinkedPr }[]
    >();
    for (const entry of taskPrsToFetch) {
      if (!byProvider.has(entry.providerId)) {
        byProvider.set(entry.providerId, []);
      }
      byProvider.get(entry.providerId)!.push(entry);
    }

    for (const [providerId, entries] of byProvider) {
      try {
        const statuses = await getPullRequestStatuses({
          providerId,
          linkedPrs: Array.from(
            new Map(
              entries.map((entry) => [
                linkedPrKey(entry.linkedPr),
                entry.linkedPr,
              ]),
            ).values(),
          ),
          includeActiveThreadCount: true,
        });
        for (const entry of entries) {
          const status = statuses.get(linkedPrKey(entry.linkedPr));
          if (status) {
            entry.item.workItemPrStatus = status.status;
            entry.item.isDraft = status.isDraft;
            entry.item.pullRequestMergeStatus = status.mergeStatus;
            entry.item.approvedBy = status.approvedBy;
            entry.item.isWaitingForAuthor = !!status.isWaitingForAuthor;
            if (status.activeThreadCount !== undefined) {
              entry.item.activeThreadCount = status.activeThreadCount;
            }
            if (status.resolvedThreadCount !== undefined) {
              entry.item.resolvedThreadCount = status.resolvedThreadCount;
            }
            await reconcileObservedPr(entry.item, entry.linkedPr.prId);
            if (status.url) {
              entry.item.workItemPrUrl = status.url;
            }
          }
        }
      } catch (err) {
        dbg.feed(
          'Error fetching task PR statuses for provider %s: %O',
          providerId,
          err,
        );
      }
    }
  }

}

async function fetchNoteFeedItems(): Promise<FeedItem[]> {
  const notes = await FeedNoteRepository.findAll();
  return notes.map((note) => {
    const markdown = blockNoteJsonToMarkdown(note.content);

    return {
      id: `note:${note.id}`,
      source: 'note' as const,
      attention: 'note' as const,
      timestamp: note.updatedAt,
      projectId: '',
      projectName: '',
      projectColor: '',
      projectLogoPath: null,
      projectPriority: 'normal' as const,
      title: markdown,
      noteId: note.id,
      noteContent: note.content,
      isCompleted: Boolean(note.completedAt),
    };
  });
}

export async function getNoteFeedItems(): Promise<FeedItem[]> {
  return fetchNoteFeedItems();
}

// --- Feed note CRUD ---

export async function getFeedNotes(): Promise<FeedNote[]> {
  return FeedNoteRepository.findAll();
}

export async function createFeedNote({
  content,
}: {
  content: string;
}): Promise<FeedNote> {
  return FeedNoteRepository.create({
    content: markdownToBlockNoteJson(content),
  });
}

export async function updateFeedNote({
  id,
  content,
  completedAt,
}: {
  id: string;
  content?: string;
  completedAt?: string | null;
}): Promise<FeedNote> {
  return FeedNoteRepository.update(id, {
    ...(content !== undefined ? { content } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
  });
}

export async function deleteFeedNote({ id }: { id: string }): Promise<void> {
  await FeedNoteRepository.delete(id);
}

async function fetchPrFeedItems(): Promise<FeedItem[]> {
  // Return cached items if still fresh
  if (prCache && Date.now() - prCache.fetchedAt < PR_CACHE_TTL_MS) {
    dbg.feed('fetchPrFeedItems: using cache (%d items)', prCache.items.length);
    emitPullRequestSnapshots(prCache.pullRequests);
    return prCache.items;
  }

  dbg.feed('fetchPrFeedItems: fetching from Azure DevOps');
  const projects = await ProjectRepository.findAll();
  const repoProjects = projects.filter(
    (p) =>
      !p.archivedAt &&
      p.repoProviderId &&
      p.repoProjectId &&
      p.repoId &&
      p.showPrsInFeed,
  );

  const providerUserEmailMap = new Map<string, string>();
  await Promise.all(
    [...new Set(repoProjects.map((p) => p.repoProviderId).filter(Boolean))].map(
      async (providerId) => {
        if (!providerId) return;
        try {
          const currentUser = await getCurrentUser(providerId);
          providerUserEmailMap.set(
            providerId,
            currentUser.emailAddress.toLowerCase(),
          );
        } catch (err) {
          dbg.feed(
            'fetchPrFeedItems: error fetching current user for provider %s: %O',
            providerId,
            err,
          );
        }
      },
    ),
  );

  const projectResults = await Promise.all(
    repoProjects.map(async (project) => {
      try {
        const prs = await listPullRequests({
          providerId: project.repoProviderId!,
          projectId: project.repoProjectId!,
          repoId: project.repoId!,
          status: 'active',
        });

        const pullRequests = prs.map((pr) => ({
          providerId: project.repoProviderId!,
          repoId: project.repoId!,
          projectId: project.id,
          pullRequest: pr,
        }));

        const items = prs.map(
          (pr): FeedItem => ({
            id: `pr:${project.id}:${pr.id}`,
            source: 'pull-request',
            attention: 'review-requested',
            timestamp: pr.creationDate,
            projectId: project.id,
            projectName: project.name,
            projectColor: project.color,
            projectLogoPath: project.logoPath,
            projectPriority: project.prPriority as 'high' | 'normal' | 'low',
            title: pr.title,
            isDraft: pr.isDraft,
            isOwnedByCurrentUser:
              !!project.repoProviderId &&
              pr.createdBy.uniqueName.toLowerCase() ===
                providerUserEmailMap.get(project.repoProviderId),
            pullRequestId: pr.id,
            pullRequestProviderId: project.repoProviderId ?? undefined,
            pullRequestRepoId: project.repoId ?? undefined,
            pullRequestUrl: pr.url,
            isApprovedByMe:
              !!project.repoProviderId &&
              pr.reviewers.some(
                (r) =>
                  !r.isContainer &&
                  (r.voteStatus === 'approved' ||
                    r.voteStatus === 'approved-with-suggestions') &&
                  r.uniqueName.toLowerCase() ===
                    providerUserEmailMap.get(project.repoProviderId!),
              ),
            isWaitingForAuthor: pr.reviewers.some(
              (reviewer) =>
                !reviewer.isContainer && reviewer.voteStatus === 'waiting',
            ),
          }),
        );

        return { items, pullRequests };
      } catch (err) {
        // Non-fatal: skip this project's PRs on error
        dbg.feed(
          'fetchPrFeedItems: error fetching PRs for project %s: %O',
          project.id,
          err,
        );
        return { items: [], pullRequests: [] };
      }
    }),
  );

  const prItems = projectResults.flatMap((result) => result.items);
  const pullRequests = projectResults.flatMap((result) => result.pullRequests);
  emitPullRequestSnapshots(pullRequests);
  const repoProjectsById = new Map(
    repoProjects.map((project) => [project.id, project]),
  );

  // Fetch activity metadata for each PR (cached separately)
  const shouldRefreshActivity =
    !activityCache || Date.now() - activityCache.fetchedAt > PR_CACHE_TTL_MS;

  if (shouldRefreshActivity) {
    const metadataMap = new Map<
      string,
      {
        lastCommitDate: string | null;
        lastThreadActivityDate: string | null;
        activeThreadCount: number;
        unresolvedCommentCount: number;
        resolvedThreadCount: number;
      }
    >();

    await runInChunks(prItems, PR_ACTIVITY_CHUNK_SIZE, async (item) => {
      if (!item.pullRequestId) return;
      const project = repoProjectsById.get(item.projectId);
      if (!project?.repoProviderId || !project.repoProjectId || !project.repoId)
        return;

      try {
        const metadata = await getPullRequestActivityMetadata({
          providerId: project.repoProviderId,
          projectId: project.repoProjectId,
          repoId: project.repoId,
          pullRequestId: item.pullRequestId,
        });
        metadataMap.set(item.id, metadata);
      } catch (err) {
        dbg.feed(
          'fetchPrFeedItems: error fetching activity for %s: %O',
          item.id,
          err,
        );
      }
    });

    activityCache = { metadata: metadataMap, fetchedAt: Date.now() };
  }

  // Load all snapshots for comparison
  const snapshotsByProject = new Map<
    string,
    Map<
      string,
      { lastCommitDate: string | null; lastThreadActivityDate: string | null }
    >
  >();
  const projectIds = [...new Set(prItems.map((item) => item.projectId))];
  await Promise.all(
    projectIds.map(async (projectId) => {
      const snapshots = await PrViewSnapshotRepository.findByProject(projectId);
      const map = new Map<
        string,
        {
          lastCommitDate: string | null;
          lastThreadActivityDate: string | null;
        }
      >();
      for (const s of snapshots) {
        map.set(s.pullRequestId, {
          lastCommitDate: s.lastCommitDate,
          lastThreadActivityDate: s.lastThreadActivityDate,
        });
      }
      snapshotsByProject.set(projectId, map);
    }),
  );

  // Enrich each PR item with activity data
  const enrichedItems = prItems.map((item) => {
    if (!item.pullRequestId) return item;

    const metadata = activityCache?.metadata.get(item.id);
    const snapshot = snapshotsByProject
      .get(item.projectId)
      ?.get(String(item.pullRequestId));

    // Determine hasNewActivity by comparing timestamps.
    // If the user has never viewed this PR (no snapshot), any existing activity
    // counts as new so the blue dot appears.
    let hasNewActivity = false;
    if (metadata) {
      if (!snapshot) {
        // Never viewed — any activity at all means new
        hasNewActivity =
          !!metadata.lastCommitDate || !!metadata.lastThreadActivityDate;
      } else {
        const newCommits = isNewerActivity({
          latest: metadata.lastCommitDate,
          viewed: snapshot.lastCommitDate,
        });
        const newThreads = isNewerActivity({
          latest: metadata.lastThreadActivityDate,
          viewed: snapshot.lastThreadActivityDate,
        });
        hasNewActivity = newCommits || newThreads;
      }
    }

    const activeThreadCount = metadata?.activeThreadCount ?? 0;
    const unresolvedCommentCount = metadata?.unresolvedCommentCount ?? 0;
    const resolvedThreadCount = metadata?.resolvedThreadCount ?? 0;

    // Determine attention level
    let attention = item.attention;
    if (item.isApprovedByMe && !hasNewActivity) {
      attention = 'pr-approved-by-me' as const;
    } else if (hasNewActivity) {
      attention = 'review-requested' as const;
    } else if (activeThreadCount > 0) {
      attention = 'pr-comments' as const;
    }

    return {
      ...item,
      attention,
      hasNewActivity,
      activeThreadCount,
      unresolvedCommentCount,
      resolvedThreadCount,
    };
  });

  prCache = { items: enrichedItems, pullRequests, fetchedAt: Date.now() };
  dbg.feed('fetchPrFeedItems: cached %d PR items', enrichedItems.length);
  return enrichedItems;
}

export async function getPrFeedItems(): Promise<FeedItem[]> {
  return fetchPrFeedItems();
}

async function fetchWorkItemFeedItems(
  prFeedItems: FeedItem[],
): Promise<FeedItem[]> {
  if (
    workItemCache &&
    Date.now() - workItemCache.fetchedAt < WORK_ITEM_CACHE_TTL_MS
  ) {
    dbg.feed(
      'fetchWorkItemFeedItems: using cache (%d items)',
      workItemCache.items.length,
    );
    return workItemCache.items;
  }

  dbg.feed('fetchWorkItemFeedItems: fetching from Azure DevOps');
  const projects = await ProjectRepository.findAll();
  const wiProjects = projects.filter(
    (p) =>
      !p.archivedAt &&
      p.workItemProviderId &&
      p.workItemProjectName &&
      p.showWorkItemsInFeed,
  );

  if (wiProjects.length === 0) {
    workItemCache = { items: [], fetchedAt: Date.now() };
    return [];
  }

  // Build a map of known active PRs from the already-fetched PR feed items
  const knownActivePrs = new Map<
    string,
    { status: 'active' | 'completed' | 'abandoned'; url: string }
  >();
  for (const prItem of prFeedItems) {
    const key = feedItemPrIdentityKey(prItem);
    if (!key) continue;

    knownActivePrs.set(key, {
      status: 'active',
      url: prItem.pullRequestUrl ?? '',
    });
  }

  const feedItems: FeedItem[] = [];
  const seen = new Set<string>();

  // Collect linked PRs that we DON'T already know about (not in the active PR feed)
  const unknownPrsByProvider = new Map<string, LinkedPr[]>();
  const workItemPrMap = new Map<
    string,
    { providerId: string; linkedPrs: LinkedPr[] }
  >();

  for (const project of wiProjects) {
    const key = `${project.workItemProviderId}:${project.workItemProjectName}`;
    if (seen.has(key)) continue;
    seen.add(key);

    try {
      const workItems = await queryAssignedWorkItems({
        providerId: project.workItemProviderId!,
        projectName: project.workItemProjectName!,
      });
      const summaries = await WorkItemSummaryRepository.findByWorkItems({
        providerId: project.workItemProviderId!,
        workItemIds: workItems.map((workItem) => workItem.id),
      });
      const summariesByWorkItemId = new Map(
        summaries.map((summary) => [summary.workItemId, summary] as const),
      );

      for (const wi of workItems) {
        const cachedSummary = summariesByWorkItemId.get(wi.id);
        const workItemSummary = cachedSummary
          ? getWorkItemSummaryExcerpt(cachedSummary.content)
          : null;
        // Track linked PRs — only queue unknown ones for fetching
        if (wi.linkedPrs && wi.linkedPrs.length > 0) {
          const providerId = project.workItemProviderId!;
          workItemPrMap.set(`${project.id}:${wi.id}`, {
            providerId,
            linkedPrs: wi.linkedPrs,
          });
          for (const lpr of wi.linkedPrs) {
            if (!knownActivePrs.has(linkedPrIdentityKey(providerId, lpr))) {
              if (!unknownPrsByProvider.has(providerId)) {
                unknownPrsByProvider.set(providerId, []);
              }
              unknownPrsByProvider.get(providerId)!.push(lpr);
            }
          }
        }

        feedItems.push({
          id: `work-item:${project.id}:${wi.id}`,
          source: 'work-item',
          attention: 'assigned-work-item',
          timestamp: getChangedDate(wi) ?? new Date().toISOString(),
          projectId: project.id,
          projectName: project.name,
          projectColor: project.color,
          projectLogoPath: project.logoPath,
          projectPriority:
            (project.workItemPriority as 'high' | 'normal' | 'low') ?? 'normal',
          title: getTitle(wi),
          subtitle: `${getWorkItemType(wi)} #${wi.id}`,
          workItemId: wi.id,
          workItemUrl: wi.url,
          workItemType: getWorkItemType(wi),
          workItemState: getState(wi),
          workItemSummary: workItemSummary || undefined,
          workItemSummaryStale:
            !!cachedSummary &&
            cachedSummary.sourceChangedDate !== (getChangedDate(wi) ?? null),
        });
      }
    } catch (err) {
      dbg.feed(
        'fetchWorkItemFeedItems: error fetching work items for project %s: %O',
        project.id,
        err,
      );
    }
  }

  // Only fetch statuses for PRs NOT already in the active PR feed (likely completed/abandoned)
  const allPrStatuses = new Map(knownActivePrs);

  for (const [providerId, linkedPrs] of unknownPrsByProvider) {
    try {
      const statuses = await getPullRequestStatuses({
        providerId,
        linkedPrs,
      });
      for (const linkedPr of linkedPrs) {
        const status = statuses.get(linkedPrKey(linkedPr));
        if (status) {
          allPrStatuses.set(linkedPrIdentityKey(providerId, linkedPr), status);
        }
      }
    } catch (err) {
      dbg.feed(
        'fetchWorkItemFeedItems: error fetching PR statuses for provider %s: %O',
        providerId,
        err,
      );
    }
  }

  // Enrich feed items with PR status (use the "best" status: completed > active > abandoned)
  for (const item of feedItems) {
    if (!item.workItemId) continue;
    const workItemPrInfo = workItemPrMap.get(
      `${item.projectId}:${item.workItemId}`,
    );
    if (!workItemPrInfo || workItemPrInfo.linkedPrs.length === 0) continue;

    // Pick the most relevant PR status
    let bestStatus: 'active' | 'completed' | 'abandoned' | undefined;
    let bestUrl: string | undefined;
    let bestPrId: number | undefined;
    for (const lpr of workItemPrInfo.linkedPrs) {
      const prInfo = allPrStatuses.get(
        linkedPrIdentityKey(workItemPrInfo.providerId, lpr),
      );
      if (!prInfo) continue;
      // Prefer completed (merged), then active, then abandoned
      if (
        !bestStatus ||
        prInfo.status === 'completed' ||
        (prInfo.status === 'active' && bestStatus !== 'completed')
      ) {
        bestStatus = prInfo.status;
        bestUrl = prInfo.url;
        bestPrId = lpr.prId;
      }
    }

    if (bestStatus) {
      item.workItemPrId = bestPrId;
      item.workItemPrStatus = bestStatus;
      item.workItemPrUrl = bestUrl;
    }
  }

  workItemCache = { items: feedItems, fetchedAt: Date.now() };
  dbg.feed(
    'fetchWorkItemFeedItems: cached %d work item items',
    feedItems.length,
  );
  return feedItems;
}

export async function getWorkItemFeedItems(): Promise<FeedItem[]> {
  return fetchWorkItemFeedItems([]);
}
