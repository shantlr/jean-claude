import { Loader2, Search } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';

import {
  type ConfiguredWorkItemProject,
  CURRENT_ITERATION_DEFAULT_FILTERS,
  WORK_ITEM_SELECTION_EXCLUDE_TYPES,
  WorkItemWorkspace,
} from '@/features/work-item/ui-work-item-workspace';
import {
  KeyboardLayerProvider,
  useKeyboardLayer,
} from '@/common/context/keyboard-bindings';
import type { AzureDevOpsWorkItem } from '@/lib/api';
import { Button } from '@/common/ui/button';
import { Input } from '@/common/ui/input';
import { Kbd } from '@/common/ui/kbd';
import { Modal } from '@/common/ui/modal';
import { useCommands } from '@/common/hooks/use-commands';
import { useProject } from '@/hooks/use-projects';
import { useToastStore } from '@/stores/toasts';

/** Mount only while open: it takes an exclusive keyboard layer. */
export function PrLinkWorkItemsModal({
  projectId,
  providerId,
  azureProjectId,
  azureProjectName,
  linkedWorkItemIds,
  onLink,
  onClose,
}: {
  projectId: string;
  /** Azure coordinates of the PR's repository. */
  providerId: string;
  azureProjectId: string;
  azureProjectName: string;
  linkedWorkItemIds: Set<number>;
  onLink: (workItemId: number) => Promise<void>;
  onClose: () => void;
}) {
  const layer = useKeyboardLayer('dialog', { exclusive: true });
  const { data: project } = useProject(projectId);
  const addToast = useToastStore((state) => state.addToast);
  const [search, setSearch] = useState('');
  const [selectedWorkItemIds, setSelectedWorkItemIds] = useState<string[]>([]);
  const [isLinking, setIsLinking] = useState(false);
  const isLinkingRef = useRef(false);
  const escapeInterceptorRef = useRef<(() => boolean) | null>(null);

  // Links are created through the PR's provider, so a board configured on
  // another provider would offer ids that don't exist there (or, worse, that
  // belong to unrelated items). Fall back to the PR's own Azure project then.
  const boardProject = useMemo<ConfiguredWorkItemProject | null>(() => {
    if (!project) return null;
    if (
      project.workItemProviderId === providerId &&
      project.workItemProjectId &&
      project.workItemProjectName
    ) {
      return project as ConfiguredWorkItemProject;
    }
    return {
      ...project,
      workItemProviderId: providerId,
      workItemProjectId: azureProjectId,
      workItemProjectName: azureProjectName,
    };
  }, [project, providerId, azureProjectId, azureProjectName]);

  const handleToggle = useCallback(
    (workItem: AzureDevOpsWorkItem) => {
      if (isLinkingRef.current) return;
      if (linkedWorkItemIds.has(workItem.id)) {
        addToast({
          type: 'success',
          message: `Work item #${workItem.id} is already linked to this PR`,
        });
        return;
      }
      const id = String(workItem.id);
      setSelectedWorkItemIds((previous) =>
        previous.includes(id)
          ? previous.filter((selectedId) => selectedId !== id)
          : [...previous, id],
      );
    },
    [addToast, linkedWorkItemIds],
  );

  const selection = useMemo(
    () => ({
      selectedWorkItemIds,
      lockedWorkItemIds: [...linkedWorkItemIds].map(String),
      onToggleSelect: handleToggle,
      onClearSelection: () => setSelectedWorkItemIds([]),
    }),
    [selectedWorkItemIds, linkedWorkItemIds, handleToggle],
  );

  const handleClose = () => {
    if (!isLinkingRef.current) onClose();
  };

  const handleSubmit = async () => {
    if (isLinkingRef.current || selectedWorkItemIds.length === 0) return;
    isLinkingRef.current = true;
    setIsLinking(true);
    const results = await Promise.allSettled(
      selectedWorkItemIds.map((id) => onLink(Number(id))),
    );
    isLinkingRef.current = false;
    setIsLinking(false);

    const failedIds = selectedWorkItemIds.filter(
      (_, index) => results[index].status === 'rejected',
    );
    if (failedIds.length === 0) {
      onClose();
      return;
    }
    // Keep only the failures selected so submitting again retries just those.
    setSelectedWorkItemIds(failedIds);
    addToast({
      type: 'error',
      message: `Failed to link ${failedIds.map((id) => `#${id}`).join(', ')}`,
    });
  };

  useCommands(
    'pr-link-work-items',
    [
      {
        label: 'Close Link Work Items',
        shortcut: 'escape',
        hideInCommandPalette: true,
        handler: () => {
          // Escape closes the details pane before the modal, which would
          // otherwise discard the selection.
          if (escapeInterceptorRef.current?.()) return;
          handleClose();
        },
      },
      {
        label: 'Link Selected Work Items',
        shortcut: 'cmd+enter',
        hideInCommandPalette: true,
        handler: () => {
          void handleSubmit();
        },
      },
    ],
    { layer },
  );

  const count = selectedWorkItemIds.length;

  return (
    <KeyboardLayerProvider layer={layer}>
      <Modal
        isOpen
        onClose={handleClose}
        closeOnEscape={false}
        closeDisabled={isLinking}
        title="Link work items"
        ariaLabel="Link work items"
        size="xl"
        panelClassName="h-[85vh]"
        contentClassName="flex min-h-0 flex-1 flex-col p-4"
      >
        <div className="mb-2 shrink-0 px-1">
          <Input
            type="text"
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            disabled={isLinking}
            placeholder="Search by title or work item ID…"
            size="sm"
            icon={<Search />}
          />
        </div>
        <div className="flex min-h-0 flex-1 flex-col" inert={isLinking}>
          {boardProject ? (
            <WorkItemWorkspace
              project={boardProject}
              surface="pull-request"
              selection={selection}
              escapeInterceptorRef={escapeInterceptorRef}
              search={search}
              onSearchChange={setSearch}
              defaultFilters={CURRENT_ITERATION_DEFAULT_FILTERS}
              excludeWorkItemTypes={WORK_ITEM_SELECTION_EXCLUDE_TYPES}
              idSearchIgnoresFilters
            />
          ) : (
            <div className="grid flex-1 place-items-center">
              <Loader2 className="text-ink-3 h-5 w-5 animate-spin" />
            </div>
          )}
        </div>
        <div className="border-glass-border flex shrink-0 items-center justify-end gap-2 border-t pt-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleClose}
            disabled={isLinking}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleSubmit}
            disabled={count === 0}
            loading={isLinking}
          >
            {count === 0
              ? 'Link work items'
              : `Link ${count} work item${count === 1 ? '' : 's'}`}
            <Kbd shortcut="cmd+enter" />
          </Button>
        </div>
      </Modal>
    </KeyboardLayerProvider>
  );
}
