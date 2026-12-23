/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

import type { AzureDevOpsWorkItem } from '@/lib/api';
import { RootKeyboardBindings } from '@/common/context/keyboard-bindings';
import type { WorkItemWorkspace } from '@/features/work-item/ui-work-item-workspace';

import { PrLinkWorkItemsModal } from '.';

type WorkspaceProps = Parameters<typeof WorkItemWorkspace>[0];

const mocks = vi.hoisted(() => ({
  workspaceProps: null as unknown,
  project: {} as Record<string, unknown>,
}));

vi.mock('@/hooks/use-projects', () => ({
  useProject: () => ({ data: mocks.project }),
}));
vi.mock('@/features/work-item/ui-work-item-workspace', () => ({
  CURRENT_ITERATION_DEFAULT_FILTERS: {},
  WORK_ITEM_SELECTION_EXCLUDE_TYPES: [],
  WorkItemWorkspace: (props: unknown) => {
    mocks.workspaceProps = props;
    return null;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root;
let container: HTMLDivElement;

const workspace = () => mocks.workspaceProps as WorkspaceProps;

beforeEach(() => {
  mocks.project = {
    id: 'project-1',
    workItemProviderId: 'provider-1',
    workItemProjectId: 'boards-1',
    workItemProjectName: 'Boards',
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(onLink: (id: number) => Promise<void> = async () => {}) {
  const onClose = vi.fn();
  await act(async () => {
    root.render(
      <RootKeyboardBindings>
        <PrLinkWorkItemsModal
          projectId="project-1"
          providerId="provider-1"
          azureProjectId="repo-project"
          azureProjectName="Repo Project"
          linkedWorkItemIds={new Set([1])}
          onLink={onLink}
          onClose={onClose}
        />
      </RootKeyboardBindings>,
    );
  });
  return onClose;
}

async function toggle(id: number) {
  await act(async () => {
    workspace().selection!.onToggleSelect({ id } as AzureDevOpsWorkItem);
  });
}

async function press(init: KeyboardEventInit) {
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, ...init }),
    );
  });
}

const submit = () => press({ key: 'Enter', metaKey: true });

describe('PrLinkWorkItemsModal', () => {
  it('links nothing until submit, then links every selected item', async () => {
    const onLink = vi.fn(async () => {});
    const onClose = await render(onLink);
    await toggle(2);
    await toggle(3);
    await toggle(4);
    await toggle(3);
    expect(onLink).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Link 2 work items');

    await submit();

    expect(onLink.mock.calls).toEqual([[2], [4]]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows already linked items as locked and never re-links them', async () => {
    const onLink = vi.fn(async () => {});
    const onClose = await render(onLink);
    await toggle(1);
    expect(workspace().selection!.lockedWorkItemIds).toEqual(['1']);
    expect(workspace().selection!.selectedWorkItemIds).toEqual([]);

    await submit();
    expect(onLink).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays open with only the failed items selected', async () => {
    const onClose = await render(async (id) => {
      if (id === 3) throw new Error('nope');
    });
    await toggle(2);
    await toggle(3);
    await submit();

    expect(onClose).not.toHaveBeenCalled();
    expect(workspace().selection!.selectedWorkItemIds).toEqual(['3']);
  });

  it('lets the details pane consume escape before closing', async () => {
    const onClose = await render();
    const ref = workspace().escapeInterceptorRef!;
    ref.current = () => true;
    await press({ key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    ref.current = () => false;
    await press({ key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("uses the PR's Azure project when the board is on another provider", async () => {
    await render();
    expect(workspace().project.workItemProjectId).toBe('boards-1');

    mocks.project = { ...mocks.project, workItemProviderId: 'provider-2' };
    await render();
    expect(workspace().project).toMatchObject({
      workItemProviderId: 'provider-1',
      workItemProjectId: 'repo-project',
      workItemProjectName: 'Repo Project',
    });
  });
});
