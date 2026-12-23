import {
  getBoardColumn,
  getIterationPath,
  getStackRank,
  getState,
  getWorkItemType,
} from '@shared/work-item-field-types';

import type { AzureDevOpsBoardColumn, AzureDevOpsWorkItem } from '@/lib/api';
import { normalizeOwnerName } from '@/features/work-item/utils-owner-color';

const AZURE_BACKLOG_ITEM_TYPES = new Set([
  'user story',
  'product backlog item',
  'requirement',
  'issue',
]);

export function isAzureBacklogItemType(workItemType: string) {
  return AZURE_BACKLOG_ITEM_TYPES.has(workItemType.trim().toLocaleLowerCase());
}

export function isAzureWorkItemOutOfSprint(
  workItem: AzureDevOpsWorkItem,
  currentIterationPath: string | undefined,
) {
  const iterationPath = getIterationPath(workItem);
  return (
    !!currentIterationPath &&
    !!iterationPath &&
    iterationPath.toLowerCase() !== currentIterationPath.toLowerCase()
  );
}

export function parseAzureWorkItemTags(tags: string | undefined) {
  if (!tags) return [];
  return tags
    .split(';')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function normalizeAzureWorkItemTags(tags: string[]) {
  const normalizedTags = new Map<string, string>();
  for (const value of tags) {
    const tag = value.trim();
    const key = tag.toLocaleLowerCase();
    if (tag && !normalizedTags.has(key)) normalizedTags.set(key, tag);
  }
  return [...normalizedTags.values()];
}

export function serializeAzureWorkItemTags(tags: string[]) {
  return normalizeAzureWorkItemTags(tags).join('; ');
}

export function matchesAnyAzureWorkItemTag(
  tags: string | undefined,
  selectedTags: string[],
) {
  if (selectedTags.length === 0) return true;
  const itemTags = new Set(
    parseAzureWorkItemTags(tags).map((tag) => tag.toLocaleLowerCase()),
  );
  return selectedTags.some((tag) => itemTags.has(tag.trim().toLocaleLowerCase()));
}

export function matchesAnyAzureWorkItemAssignee(
  assignee: string | undefined,
  selectedAssignees: string[],
) {
  if (selectedAssignees.length === 0) return true;
  const normalized = assignee ? normalizeOwnerName(assignee) : '';
  return !!normalized && selectedAssignees.some(
    (selected) => normalizeOwnerName(selected) === normalized,
  );
}

export function getLinkedBugCandidateIds(workItem: AzureDevOpsWorkItem) {
  return [
    ...new Set([
      ...(workItem.childIds ?? []),
      ...(workItem.relatedWorkItemIds ?? []),
    ]),
  ];
}

export function calculateLinkedBugProgress(
  workItem: AzureDevOpsWorkItem,
  workItems: AzureDevOpsWorkItem[],
) {
  const candidateIds = getLinkedBugCandidateIds(workItem);
  if (candidateIds.length === 0) return null;
  const candidateIdSet = new Set(candidateIds);
  const bugs = workItems.filter(
    (item) =>
      candidateIdSet.has(item.id) &&
      getWorkItemType(item).toLocaleLowerCase() === 'bug',
  );
  if (bugs.length === 0) return null;
  return {
    closed: bugs.filter((item) => isWorkItemClosedState(getState(item))).length,
    total: bugs.length,
  };
}

export function isWorkItemClosedState(state: string) {
  const normalized = state.trim().toLocaleLowerCase();
  return normalized === 'closed' || normalized === 'done';
}

export function pushWorkItemStack(stack: number[], workItemId: number) {
  return stack.at(-1) === workItemId ? stack : [...stack, workItemId];
}

const STATUS_WORKFLOW_ORDER: Record<string, number> = {
  New: 1,
  'To Do': 1.5,
  Active: 2,
  'In Progress': 2.5,
  'In Design': 2.5,
  'Non-Compliant': 2.9,
  Resolved: 3,
  Deployed: 3.5,
  Closed: 4,
  Done: 4.5,
  Removed: 5,
};

function getStatusWorkflowOrder(status: string): number {
  return STATUS_WORKFLOW_ORDER[status] ?? 3;
}

function sortWorkItemsByStackRank(workItems: AzureDevOpsWorkItem[]) {
  return [...workItems].sort((a, b) => {
    // Preserve the pre-refName semantics exactly: only a *finite* stack rank
    // counts, and everything else sinks to the end in its original order.
    const aStackRank = getStackRank(a);
    const bStackRank = getStackRank(b);
    const aRank = Number.isFinite(aStackRank) ? aStackRank : undefined;
    const bRank = Number.isFinite(bStackRank) ? bStackRank : undefined;
    if (aRank === undefined && bRank === undefined) return 0;
    if (aRank === undefined) return 1;
    if (bRank === undefined) return -1;
    return aRank - bRank;
  });
}

export function groupWorkItemsByBoardColumns({
  workItems,
  boardColumns,
}: {
  workItems: AzureDevOpsWorkItem[];
  boardColumns: AzureDevOpsBoardColumn[];
}) {
  if (boardColumns.length === 0) {
    const groups = new Map<string, AzureDevOpsWorkItem[]>();
    for (const item of workItems) {
      const state = getState(item);
      const group = groups.get(state) ?? [];
      group.push(item);
      groups.set(state, group);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => getStatusWorkflowOrder(a) - getStatusWorkflowOrder(b))
      .map(([state, items]) => ({
        id: `state:${state}`,
        name: state,
        items: sortWorkItemsByStackRank(items),
      }));
  }

  const groups = new Map(
    boardColumns.map((column) => [column.id, [] as AzureDevOpsWorkItem[]]),
  );
  const unmatched = new Map<string, AzureDevOpsWorkItem[]>();
  for (const item of workItems) {
    const state = getState(item);
    const column =
      boardColumns.find((candidate) => candidate.name === getBoardColumn(item)) ??
      boardColumns.find(
        (candidate) => candidate.stateMappings[getWorkItemType(item)] === state,
      );
    if (column) {
      groups.get(column.id)?.push(item);
    } else {
      const fallback = unmatched.get(state) ?? [];
      fallback.push(item);
      unmatched.set(state, fallback);
    }
  }

  return [
    ...boardColumns.map((column) => ({
      id: column.id,
      name: column.name,
      items: sortWorkItemsByStackRank(groups.get(column.id) ?? []),
    })),
    ...[...unmatched.entries()]
      .sort(([a], [b]) => getStatusWorkflowOrder(a) - getStatusWorkflowOrder(b))
      .map(([state, items]) => ({
        id: `state:${state}`,
        name: state,
        items: sortWorkItemsByStackRank(items),
      })),
  ];
}

/**
 * Left/right must move the caret while the user edits search text. In an empty
 * field there is no caret to move, so the arrows stay available for navigation.
 */
export function isEditingText() {
  const element = document.activeElement;
  return (
    (element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement) &&
    element.value.length > 0
  );
}
