/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import type { AzureDevOpsWorkItem } from '@/lib/api';
import { RootKeyboardBindings } from '@/common/context/keyboard-bindings';
import { RootOverlay } from '@/common/context/overlay';
import { useAzureBoardStore } from '@/stores/azure-board';

import {
  type ConfiguredWorkItemProject,
  WORK_ITEM_SELECTION_EXCLUDE_TYPES,
  WorkItemWorkspace,
} from '.';

const feature: AzureDevOpsWorkItem = {
  id: 500,
  url: 'https://dev.azure.com/example/_workitems/edit/500',
  fields: {
    'System.Title': 'Old feature',
    'System.WorkItemType': 'Feature',
    'System.State': 'Active',
  },
};

const mocks = vi.hoisted(() => ({
  useWorkItems: vi.fn(),
  boardItems: [] as { id: number }[],
}));

vi.mock('@/hooks/use-work-items', () => {
  const empty = {
    data: [],
    status: 'success',
    isPending: false,
    isLoading: false,
    isFetching: false,
    error: null,
  };
  return {
    useWorkItems: mocks.useWorkItems.mockImplementation(() => ({
      ...empty,
      data: [feature],
    })),
    useIterations: () => ({
      ...empty,
      data: [{ id: 'i', name: 'Sprint 2', path: 'P\\Sprint 2', isCurrent: true }],
    }),
    useBoardColumns: () => empty,
    useWorkItemById: () => ({ ...empty, data: undefined }),
    useWorkItemsByIds: () => empty,
  };
});
vi.mock('@/hooks/use-debounced-value', () => ({
  useDebouncedValue: (value: unknown) => value,
}));
vi.mock('@/features/work-item/ui-work-item-board', () => ({
  EMPTY_BOARD_COLUMNS: [],
  WorkItemBoard: ({ workItems }: { workItems: { id: number }[] }) => {
    mocks.boardItems = workItems;
    return null;
  },
}));
vi.mock('@/features/work-item/ui-work-item-preview', () => ({
  WorkItemPreview: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  useAzureBoardStore.setState({
    filtersByScope: {
      'pull-request:p1': {
        search: '',
        iterations: ['__current__'],
        workItemTypes: ['Bug'],
        assignees: ['Someone Else'],
        tags: ['backend'],
      },
    },
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function searchFilters(search: string, idSearchIgnoresFilters: boolean) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <RootKeyboardBindings>
          <RootOverlay>
          <WorkItemWorkspace
            project={
              {
                id: 'p1',
                workItemProviderId: 'prov',
                workItemProjectId: 'az',
                workItemProjectName: 'Azure',
              } as ConfiguredWorkItemProject
            }
            surface="pull-request"
            search={search}
            excludeWorkItemTypes={WORK_ITEM_SELECTION_EXCLUDE_TYPES}
            idSearchIgnoresFilters={idSearchIgnoresFilters}
          />
          </RootOverlay>
        </RootKeyboardBindings>
      </QueryClientProvider>,
    );
  });
  return mocks.useWorkItems.mock.calls
    .map(([params]) => params.filters)
    .filter((filters) => filters.searchText !== undefined)
    .at(-1);
}

describe('WorkItemWorkspace id search', () => {
  it('finds an id outside every active filter when opted in', async () => {
    const filters = await searchFilters('#500', true);
    expect(filters).toEqual({ searchText: '500' });
    expect(mocks.boardItems.map((item) => item.id)).toEqual([500]);
  });

  it('keeps the filters for title searches', async () => {
    const filters = await searchFilters('feature', true);
    expect(filters).toEqual({
      searchText: 'feature',
      excludeWorkItemTypes: WORK_ITEM_SELECTION_EXCLUDE_TYPES,
      workItemTypes: ['Bug'],
      iterationPaths: ['P\\Sprint 2'],
    });
  });

  it('keeps the filters for id searches on other surfaces', async () => {
    const filters = await searchFilters('500', false);
    expect(filters.iterationPaths).toEqual(['P\\Sprint 2']);
  });
});
