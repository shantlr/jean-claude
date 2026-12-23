import {
  ChevronDown,
  ExternalLink,
  Loader2,
  Plus,
  X,
} from 'lucide-react';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import clsx from 'clsx';
import type React from 'react';



import type { AzureDevOpsWorkItem } from '@/lib/api';
import { PrLinkWorkItemsModal } from '@/features/pull-request/ui-pr-link-work-items-modal';
import { useWorkItemModalStore } from '@/stores/work-item-modal';


import {
  getAssignee,
  getState,
  getTitle,
  getWorkItemType,
} from '@shared/work-item-field-types';

import { WorkItemTypeIcon } from '../../work-item/ui-work-item-shared';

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

export function PrWorkItems({
  projectId,
  workItems,
  isLoading,
  providerId,
  azureProjectId,
  azureProjectName,
  onLink,
  onUnlink,
  isUnlinking,
}: {
  projectId: string;
  workItems: AzureDevOpsWorkItem[];
  isLoading: boolean;
  providerId?: string;
  azureProjectId?: string;
  azureProjectName?: string;
  onLink?: (workItemId: number) => Promise<void>;
  onUnlink?: (workItemId: number) => void;
  isUnlinking?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<number | null>(null);
  const openWorkItemModal = useWorkItemModalStore((state) => state.open);
  const openPreview = useCallback(
    (wi: AzureDevOpsWorkItem) => {
      openWorkItemModal({ projectId, workItemId: wi.id });
    },
    [openWorkItemModal, projectId],
  );

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent, wi: AzureDevOpsWorkItem) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPreview(wi);
      }
    },
    [openPreview],
  );

  const linkedWorkItemIds = useMemo(
    () => new Set(workItems.map((wi) => wi.id)),
    [workItems],
  );

  const canLink = !!providerId && !!azureProjectId && !!azureProjectName && !!onLink;
  const canUnlink = !!onUnlink;

  const handleUnlink = useCallback(
    (e: React.MouseEvent, workItemId: number) => {
      e.preventDefault();
      e.stopPropagation();
      setUnlinkingId(workItemId);
      onUnlink?.(workItemId);
    },
    [onUnlink],
  );

  // Clear unlinking state when mutation completes
  useEffect(() => {
    if (!isUnlinking) {
      startTransition(() => setUnlinkingId(null));
    }
  }, [isUnlinking]);

  // Linking refetches this list; swapping to the loader would unmount the modal
  // mid-submit and drop its selection.
  if (isLoading && !isLinkModalOpen) {
    return (
      <div className="mb-6">
        <h2 className="text-ink-2 mb-3 text-sm font-medium">Work Items</h2>
        <div className="flex items-center gap-2 py-2">
          <Loader2 className="text-ink-3 h-4 w-4 animate-spin" />
          <span className="text-ink-3 text-xs">Loading work items…</span>
        </div>
      </div>
    );
  }

  // Show section even when empty if we can link
  if (workItems.length === 0 && !canLink) {
    return null;
  }

  return (
    <div className="mb-6">
      <div className="mb-3 flex items-center gap-1">
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-ink-2 flex items-center gap-1 text-sm font-medium"
        >
          <ChevronDown
            className={clsx(
              'h-3.5 w-3.5 transition-transform',
              !expanded && '-rotate-90',
            )}
          />
          Work Items
          {workItems.length > 0 && (
            <span className="text-ink-3 ml-1 text-xs font-normal">
              ({workItems.length})
            </span>
          )}
        </button>

        {canLink && expanded && (
          <button
            onClick={() => setIsLinkModalOpen(true)}
            className="text-ink-3 hover:text-ink-1 ml-auto rounded p-0.5 transition-colors"
            title="Link work items"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {expanded && (
        <>
          {workItems.length > 0 && (
            <div className="space-y-1">
              {workItems.map((wi) => (
                <div
                  key={wi.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openPreview(wi)}
                  onKeyDown={(e) => handleRowKeyDown(e, wi)}
                  className="hover:bg-bg-2 group flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 transition-colors"
                >
                  <span className="mt-0.5 shrink-0">
                    <WorkItemTypeIcon type={getWorkItemType(wi)} size="sm" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-acc-ink shrink-0 text-xs font-medium">
                        #{wi.id}
                      </span>
                      <span className="text-ink-1 min-w-0 flex-1 truncate text-xs">
                        {getTitle(wi)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-2">
                      <span
                        className={clsx(
                          'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
                          getStatusColor(getState(wi)),
                        )}
                      >
                        {getState(wi)}
                      </span>
                      {getAssignee(wi) && (
                        <span className="text-ink-3 max-w-28 min-w-0 truncate text-[10px]">
                          {getAssignee(wi)?.displayName}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-0.5 shrink-0">
                    {unlinkingId === wi.id ? (
                      <Loader2 className="text-ink-3 h-3 w-3 animate-spin" />
                    ) : (
                      <span className="flex items-center gap-0.5">
                        <a
                          href={wi.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-ink-3 hover:text-ink-1 rounded p-0.5 transition-colors"
                          title="Open in Azure DevOps"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {canUnlink && (
                          <button
                            onClick={(e) => handleUnlink(e, wi.id)}
                            className="text-ink-3 hover:text-status-fail rounded p-0.5 transition-colors"
                            title="Unlink work item"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {workItems.length === 0 && (
            <p className="text-ink-3 px-2 text-xs italic">
              No linked work items
            </p>
          )}
        </>
      )}

      {isLinkModalOpen && canLink && (
        <PrLinkWorkItemsModal
          projectId={projectId}
          providerId={providerId}
          azureProjectId={azureProjectId}
          azureProjectName={azureProjectName}
          linkedWorkItemIds={linkedWorkItemIds}
          onLink={onLink}
          onClose={() => setIsLinkModalOpen(false)}
        />
      )}
    </div>
  );
}
