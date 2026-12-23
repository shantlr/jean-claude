/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

import type { AzureDevOpsWorkItem } from '@/lib/api';
import { RootKeyboardBindings } from '@/common/context/keyboard-bindings';
import { WorkItemList } from '@/features/work-item/ui-work-item-list';

import { WorkItemBoard } from '.';

vi.mock('@/hooks/use-work-item-summary', () => ({
  useCachedWorkItemSummaries: () => ({ data: [] }),
}));
vi.mock('@/hooks/use-work-items', () => ({
  useCurrentAzureUser: () => ({ data: undefined }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const workItem: AzureDevOpsWorkItem = {
  id: 1,
  url: 'https://dev.azure.com/example/_workitems/edit/1',
  fields: {
    'System.Title': 'Item',
    'System.WorkItemType': 'Bug',
    'System.State': 'Active',
  },
};

let root: Root;
let container: HTMLDivElement;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe.each(['board', 'list'])('%s arrow keys in a search box', (view) => {
  it('leaves left/right to the caret only while there is text', async () => {
    const onHighlight = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const props = {
      workItems: [workItem],
      highlightedWorkItemId: null,
      selectedWorkItemIds: [],
      search: '',
      onHighlight,
    };
    await act(async () => {
      root.render(
        <RootKeyboardBindings>
          <input />
          {view === 'board' ? (
            <WorkItemBoard {...props} boardColumns={[]} />
          ) : (
            <WorkItemList {...props} />
          )}
        </RootKeyboardBindings>,
      );
    });
    const input = container.querySelector('input')!;
    input.focus();
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        input.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    input.value = 'logn bug';
    expect(press('ArrowLeft')).toBe(false);
    expect(press('ArrowRight')).toBe(false);
    expect(onHighlight).not.toHaveBeenCalled();
    expect(press('ArrowDown')).toBe(true);
    expect(onHighlight).toHaveBeenCalledOnce();

    input.value = '';
    expect(press('ArrowRight')).toBe(true);
    expect(onHighlight).toHaveBeenCalledTimes(2);
  });
});
