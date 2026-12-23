import { useCallback, useEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';


import {
  getAssignee,
  getState,
  getTitle,
  getWorkItemType,
} from '@shared/work-item-field-types';

import type { AzureDevOpsWorkItem } from '@/lib/api';
import { isEditingText } from '@/features/work-item/ui-work-item-board/utils';
import { useCommands } from '@/common/hooks/use-commands';
import { useCurrentAzureUser } from '@/hooks/use-work-items';
import { UserAvatar } from '@/common/ui/user-avatar';


import {
  HighlightedSearchText,
  SelectionCheckbox,
  WorkItemTypeIcon,
} from '../ui-work-item-shared';

// Group work items so children appear right after their parents
function groupWorkItemsByParent(
  workItems: AzureDevOpsWorkItem[],
): AzureDevOpsWorkItem[] {
  // Create a set of IDs in the current list for quick lookup
  const idsInList = new Set(workItems.map((wi) => wi.id));

  // Find work items that are parents (have children in the list)
  const childrenByParent = new Map<number, AzureDevOpsWorkItem[]>();
  const topLevelItems: AzureDevOpsWorkItem[] = [];

  for (const item of workItems) {
    if (item.parentId && idsInList.has(item.parentId)) {
      // This item has a parent in the list - group it under the parent
      const siblings = childrenByParent.get(item.parentId) ?? [];
      siblings.push(item);
      childrenByParent.set(item.parentId, siblings);
    } else {
      // This is a top-level item (no parent in the list)
      topLevelItems.push(item);
    }
  }

  // Build the final list: parent followed by its children
  const result: AzureDevOpsWorkItem[] = [];
  for (const item of topLevelItems) {
    result.push(item);
    const children = childrenByParent.get(item.id);
    if (children) {
      result.push(...children);
    }
  }

  return result;
}

// Status badge colors
function getStatusColor(status: string): string {
  switch (status.toLowerCase()) {
    case 'in progress':
    case 'active':
      return 'bg-acc/20 text-acc-ink';
    case 'new':
    case 'to do':
      return 'bg-bg-2/20 text-ink-2';
    case 'resolved':
    case 'done':
    case 'closed':
      return 'bg-status-done/20 text-status-done';
    case 'removed':
      return 'bg-status-fail/20 text-status-fail';
    default:
      return 'bg-bg-2/20 text-ink-2';
  }
}

export function WorkItemList({
  workItems,
  highlightedWorkItemId,
  exactMatchWorkItemId,
  selectedWorkItemIds,
  providerId,
  search,
  onToggleSelect,
  onHighlight,
  showSelection = true,
}: {
  workItems: AzureDevOpsWorkItem[];
  highlightedWorkItemId: string | null;
  exactMatchWorkItemId?: string | null;
  selectedWorkItemIds: string[];
  providerId?: string;
  search: string;
  onToggleSelect?: (workItem: AzureDevOpsWorkItem) => void;
  onHighlight: (workItem: AzureDevOpsWorkItem) => void;
  /** Browse-only surfaces hide the checkbox, mirroring `WorkItemBoard`. */
  showSelection?: boolean;
}) {
  const itemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const { data: currentUser } = useCurrentAzureUser(providerId ?? null);
  const currentUserUniqueName = currentUser?.emailAddress?.toLowerCase();

  // Group work items so children appear after their parents
  const { groupedItems, parentIdsInList } = useMemo(() => {
    const idsInList = new Set(workItems.map((wi) => wi.id));
    return {
      groupedItems: groupWorkItemsByParent(workItems),
      parentIdsInList: idsInList,
    };
  }, [workItems]);

  // Find the highlighted index in the grouped list
  const highlightedIndex = useMemo(() => {
    if (highlightedWorkItemId === null) return -1;
    return groupedItems.findIndex(
      (wi) => wi.id.toString() === highlightedWorkItemId,
    );
  }, [groupedItems, highlightedWorkItemId]);

  const exactMatchIndex = useMemo(() => {
    if (!exactMatchWorkItemId) return -1;
    return groupedItems.findIndex(
      (wi) => wi.id.toString() === exactMatchWorkItemId,
    );
  }, [exactMatchWorkItemId, groupedItems]);

  // Flat list navigation: all directions move linearly
  const navigate = useCallback(
    (direction: 'up' | 'down' | 'left' | 'right') => {
      if (groupedItems.length === 0) return;

      const cur = highlightedIndex;
      let next: number;

      if (cur === -1) {
        next =
          direction === 'up' || direction === 'left'
            ? groupedItems.length - 1
            : 0;
      } else if (direction === 'down' || direction === 'right') {
        next = (cur + 1) % groupedItems.length;
      } else {
        next = (cur - 1 + groupedItems.length) % groupedItems.length;
      }

      const item = groupedItems[next];
      if (item) onHighlight(item);
    },
    [groupedItems, highlightedIndex, onHighlight],
  );

  // Register keyboard bindings for list navigation
  useCommands('work-item-list-nav', [
    {
      label: 'Navigate Up',
      shortcut: 'up',
      handler: () => navigate('up'),
      hideInCommandPalette: true,
    },
    {
      label: 'Navigate Down',
      shortcut: 'down',
      handler: () => navigate('down'),
      hideInCommandPalette: true,
    },
    {
      label: 'Navigate Left',
      shortcut: 'left',
      handler: () => {
        if (isEditingText()) return false;
        navigate('left');
      },
      hideInCommandPalette: true,
    },
    {
      label: 'Navigate Right',
      shortcut: 'right',
      handler: () => {
        if (isEditingText()) return false;
        navigate('right');
      },
      hideInCommandPalette: true,
    },
  ]);

  // Exact ID searches should jump to the matching row; normal highlight should not.
  useEffect(() => {
    if (exactMatchIndex >= 0 && exactMatchIndex < groupedItems.length) {
      const itemElement = itemRefs.current.get(exactMatchIndex);
      itemElement?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [exactMatchIndex, groupedItems]);

  // Empty state: no work items
  if (workItems.length === 0) {
    return (
      <div className="flex h-full min-h-[100px] items-center justify-center">
        <p className="text-ink-2 text-sm">No work items available</p>
      </div>
    );
  }

  return (
    <div
      role="listbox"
      aria-label="Work items"
      className="space-y-0.5"
      data-work-item-list
    >
      {groupedItems.map((workItem, index) => {
        const isHighlighted = index === highlightedIndex;
        const isExactMatch = workItem.id.toString() === exactMatchWorkItemId;
        const isSelected = selectedWorkItemIds.includes(workItem.id.toString());
        const itemId = `work-item-${workItem.id}`;
        // Check if this item has a parent that is in the current list
        const hasParentInList =
          workItem.parentId && parentIdsInList.has(workItem.parentId);
        const assignee = getAssignee(workItem);
        // Identity match prefers uniqueName (the Azure UPN/email); display
        // names are not unique and can collide between two real people. Falls
        // back to the display name when the identity carries no uniqueName —
        // normalizeFieldValue only sets it when Azure supplies one, and
        // without the fallback nothing is ever highlighted as yours.
        const isAssignedToCurrentUser =
          assignee?.uniqueName && currentUserUniqueName
            ? assignee.uniqueName.toLowerCase() === currentUserUniqueName
            : !!assignee?.displayName &&
              !!currentUser?.displayName &&
              assignee.displayName.toLowerCase() ===
                currentUser.displayName.toLowerCase();

        return (
          <div
            key={workItem.id}
            id={itemId}
            data-work-item-id={workItem.id}
            ref={(el) => {
              if (el) {
                itemRefs.current.set(index, el);
              } else {
                itemRefs.current.delete(index);
              }
            }}
            role="option"
            aria-selected={isHighlighted || isSelected}
            onClick={() => onHighlight(workItem)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              onHighlight(workItem);
            }}
            tabIndex={0}
            className={clsx(
              'flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left transition-[box-shadow,background-color]',
              isExactMatch &&
                'bg-acc/15 shadow-[0_0_0_2px_oklch(0.78_0.18_295_/_0.45),0_0_24px_oklch(0.78_0.18_295_/_0.3)]',
              !isExactMatch && isHighlighted && 'bg-glass-medium/50',
              !isExactMatch && !isHighlighted && 'hover:bg-glass-medium/30',
              hasParentInList && 'pl-6', // Add left indent for child items
            )}
          >
            {/* Selection checkbox */}
            {showSelection && onToggleSelect && (
              <button
                type="button"
                aria-label={`${isSelected ? 'Deselect' : 'Select'} work item #${workItem.id}`}
                aria-checked={isSelected}
                role="checkbox"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleSelect(workItem);
                }}
                className="rounded"
              >
                <SelectionCheckbox checked={isSelected} />
              </button>
            )}

            {/* Type icon */}
            <WorkItemTypeIcon type={getWorkItemType(workItem)} />

            {/* Work item ID */}
            <span className="text-ink-3 shrink-0 text-xs">
              <HighlightedSearchText text={`#${workItem.id}`} search={search} />
            </span>

            {isExactMatch && (
              <span className="bg-acc text-bg-1 shrink-0 rounded px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide">
                Exact
              </span>
            )}

            {/* Title (truncated) */}
            <span className="text-ink-1 min-w-0 flex-1 truncate text-sm">
              <HighlightedSearchText
                text={getTitle(workItem)}
                search={search}
              />
            </span>

            {/* Status badge */}
            <span
              className={clsx(
                'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
                getStatusColor(getState(workItem)),
              )}
            >
              {getState(workItem)}
            </span>

            {/* Owner avatar */}
            {assignee && (
              <UserAvatar
                name={assignee.displayName}
                title={
                  isAssignedToCurrentUser
                    ? `${assignee.displayName} (you)`
                    : assignee.displayName
                }
                highlight={isAssignedToCurrentUser}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
