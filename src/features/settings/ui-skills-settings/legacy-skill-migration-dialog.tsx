import { RefreshCw, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type {
  LegacySkillMigrationExecuteResult,
  LegacySkillMigrationPreviewItem,
} from '@shared/skill-types';
import {
  useLegacySkillMigrationExecute,
  useLegacySkillMigrationPreview,
} from '@/hooks/use-managed-skills';
import { Button } from '@/common/ui/button';
import type { AgentBackendType } from '@shared/agent-backend-types';
import {
  getAgentBackendLabel,
  SKILL_INSTALL_BACKENDS,
} from '@shared/types';
import { Checkbox } from '@/common/ui/checkbox';
import { Chip } from '@/common/ui/chip';
import { IconButton } from '@/common/ui/icon-button';
import { useToastStore } from '@/stores/toasts';



const backendLabel = getAgentBackendLabel;

function StatusBadge({
  status,
}: {
  status: LegacySkillMigrationPreviewItem['status'];
}) {
  if (status === 'migrate') {
    return (
      <Chip size="sm" color="green">
        Migrate
      </Chip>
    );
  }

  if (status === 'skip-conflict') {
    return (
      <Chip size="sm" color="amber">
        Skip conflict
      </Chip>
    );
  }

  return (
    <Chip size="sm" color="neutral">
      Skip invalid
    </Chip>
  );
}

function entryTypeLabel(
  type: LegacySkillMigrationPreviewItem['folderEntries'][number]['type'],
): string {
  if (type === 'directory') return 'dir';
  if (type === 'symlink') return 'link';
  return type;
}

function FolderContents({ item }: { item: LegacySkillMigrationPreviewItem }) {
  const visibleEntries = item.folderEntries.slice(0, 8);
  const hiddenCount = item.folderEntries.length - visibleEntries.length;

  if (item.folderEntries.length === 0) return null;

  return (
    <div className="mt-3 text-xs">
      <div className="text-ink-3 mb-1">Files to copy</div>
      <div className="flex flex-wrap gap-1.5">
        {visibleEntries.map((entry) => (
          <span
            key={`${entry.name}:${entry.type}`}
            className="border-glass-border bg-bg-1/60 text-ink-2 rounded border px-2 py-0.5"
          >
            {entry.name}{' '}
            <span className="text-ink-4">{entryTypeLabel(entry.type)}</span>
          </span>
        ))}
        {hiddenCount > 0 && (
          <span className="border-glass-border bg-bg-1/60 text-ink-3 rounded border px-2 py-0.5">
            +{hiddenCount} more
          </span>
        )}
      </div>
    </div>
  );
}

export function LegacySkillMigrationDialog({
  onClose,
}: {
  onClose: () => void;
}) {
  const previewMutation = useLegacySkillMigrationPreview();
  const executeMutation = useLegacySkillMigrationExecute();
  const addToast = useToastStore((s) => s.addToast);
  const previewMutateAsync = previewMutation.mutateAsync;

  const [previewItems, setPreviewItems] = useState<
    LegacySkillMigrationPreviewItem[]
  >([]);
  const [result, setResult] =
    useState<LegacySkillMigrationExecuteResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    previewMutateAsync()
      .then((data) => {
        setPreviewItems(data.items);
        // Auto-select all migratable items
        setSelectedIds(
          new Set(
            data.items
              .filter((item) => item.status === 'migrate')
              .map((item) => item.id),
          ),
        );
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to preview manually installed skills migration';
        addToast({ message, type: 'error' });
      });
  }, [addToast, previewMutateAsync]);

  const groupedItems = useMemo(() => {
    return Object.fromEntries(
      SKILL_INSTALL_BACKENDS.map((backendType) => [
        backendType,
        previewItems.filter((item) => item.backendType === backendType),
      ]),
    ) as Record<AgentBackendType, LegacySkillMigrationPreviewItem[]>;
  }, [previewItems]);

  const migratableIds = useMemo(
    () =>
      previewItems
        .filter((item) => item.status === 'migrate')
        .map((item) => item.id),
    [previewItems],
  );

  const counts = useMemo(() => {
    const selected = selectedIds.size;
    const migrate = migratableIds.length;
    const conflict = previewItems.filter(
      (item) => item.status === 'skip-conflict',
    ).length;
    const invalid = previewItems.filter(
      (item) => item.status === 'skip-invalid',
    ).length;
    return { selected, migrate, conflict, invalid };
  }, [previewItems, migratableIds, selectedIds]);

  const executeCounts = useMemo(() => {
    if (!result) return null;
    const migrated = result.results.filter(
      (r) => r.status === 'migrated',
    ).length;
    const skipped = result.results.filter((r) => r.status === 'skipped').length;
    const failed = result.results.filter((r) => r.status === 'failed').length;
    return { migrated, skipped, failed };
  }, [result]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const toggleItem = useCallback((itemId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    if (selectedIds.size === migratableIds.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(migratableIds));
    }
  }, [selectedIds.size, migratableIds]);

  const handleExecute = useCallback(async () => {
    try {
      const next = await executeMutation.mutateAsync({
        itemIds: Array.from(selectedIds),
      });
      setResult(next);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to execute migration';
      addToast({ message, type: 'error' });
    }
  }, [executeMutation, selectedIds, addToast]);

  return (
    <div className="bg-bg-0/55 fixed inset-0 z-60 flex items-center justify-center">
      <div className="border-glass-border bg-bg-0 flex h-[75svh] w-[78svw] max-w-[1100px] flex-col rounded-lg border">
        <div className="border-glass-border flex items-center justify-between border-b px-4 py-3">
          <div className="space-y-2">
            <h3 className="text-ink-0 text-base font-semibold">
              Migrate Manually Installed Skills
            </h3>
            <p className="text-ink-2 text-xs">
              Jean-Claude will copy each selected skill folder into its
              canonical storage, including companion files, then replace the
              original backend folder with a symlink. This keeps skills
              available to the same backend while making Jean-Claude the source
              of truth.
            </p>
          </div>
          <IconButton
            onClick={onClose}
            icon={<X />}
            tooltip="Close"
            size="sm"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
          {previewMutation.isPending && (
            <div className="border-glass-border bg-bg-1/40 text-ink-1 flex items-center gap-2 rounded border p-3 text-sm">
              <RefreshCw className="h-4 w-4 animate-spin" />
              Preparing migration preview...
            </div>
          )}

          {!previewMutation.isPending && result && executeCounts && (
            <div className="space-y-3">
              <div className="border-glass-border bg-bg-1/40 text-ink-1 rounded border p-3 text-sm">
                <div className="text-ink-0 font-medium">Migration Results</div>
                <div className="text-ink-2 mt-1 text-xs">
                  Migrated: {executeCounts.migrated} · Skipped:{' '}
                  {executeCounts.skipped} · Failed: {executeCounts.failed}
                </div>
              </div>

              {result.results
                .filter((entry) => entry.status === 'failed')
                .map((entry) => (
                  <div
                    key={entry.id}
                    className="border-status-fail/50 bg-status-fail/30 rounded border p-3"
                  >
                    <div className="text-status-fail flex items-center gap-2 text-sm">
                      <TriangleAlert className="h-4 w-4" />
                      {entry.name || entry.id}
                    </div>
                    <div className="text-status-fail mt-1 text-xs">
                      {entry.reason}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {!previewMutation.isPending && !result && (
            <div className="space-y-4">
              <div className="border-glass-border bg-bg-1/40 text-ink-1 flex items-center justify-between rounded border p-3 text-xs">
                <div className="space-y-1">
                  <div>
                    Selected: {counts.selected}/{counts.migrate} · Conflicts:{' '}
                    {counts.conflict} · Invalid: {counts.invalid}
                  </div>
                </div>
                {migratableIds.length > 0 && (
                  <Button
                    type="button"
                    onClick={toggleAll}
                    variant="ghost"
                    size="sm"
                  >
                    {selectedIds.size === migratableIds.length
                      ? 'Deselect all'
                      : 'Select all'}
                  </Button>
                )}
              </div>

              {SKILL_INSTALL_BACKENDS.map((backendType) => {
                const items = groupedItems[backendType];
                if (items.length === 0) return null;

                return (
                  <div key={backendType} className="space-y-2">
                    <div className="text-ink-2 text-xs font-semibold tracking-wide uppercase">
                      {backendLabel(backendType)}
                    </div>
                    <div className="space-y-2">
                      {items.map((item) => {
                        const isMigratable = item.status === 'migrate';
                        const isChecked = selectedIds.has(item.id);

                        return (
                          <div
                            key={item.id}
                            className={`border-glass-border bg-bg-0/70 flex gap-3 rounded border p-3 ${
                              isMigratable
                                ? 'hover:border-glass-border-strong cursor-pointer'
                                : 'opacity-60'
                            }`}
                          >
                            {isMigratable ? (
                              <Checkbox
                                checked={isChecked}
                                onChange={() => toggleItem(item.id)}
                              />
                            ) : (
                              <div className="mt-0.5 h-4 w-4 shrink-0" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="text-ink-0 text-sm font-medium">
                                  {item.name}
                                </div>
                                <StatusBadge status={item.status} />
                              </div>
                              <div className="text-ink-3 mt-1 text-xs">
                                {item.legacyPath} → {item.targetCanonicalPath}
                              </div>
                              {item.reason && (
                                <div className="text-status-run mt-2 text-xs">
                                  {item.reason}
                                </div>
                              )}
                              {isMigratable && <FolderContents item={item} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-glass-border flex items-center justify-end gap-2 border-t px-4 py-3">
          <Button type="button" onClick={onClose} size="sm">
            {result ? 'Close' : 'Cancel'}
          </Button>
          {!result && (
            <Button
              type="button"
              onClick={handleExecute}
              disabled={selectedIds.size === 0 || executeMutation.isPending}
              loading={executeMutation.isPending}
              variant="primary"
              size="sm"
            >
              {executeMutation.isPending
                ? 'Migrating...'
                : `Migrate ${selectedIds.size} skill${selectedIds.size !== 1 ? 's' : ''}`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
