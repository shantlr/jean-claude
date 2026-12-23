/**
 * @vitest-environment happy-dom
 */
import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';

import { PrWorkItems } from '.';

vi.mock('@/features/pull-request/ui-pr-link-work-items-modal', () => ({
  PrLinkWorkItemsModal: function MockModal() {
    const [count, setCount] = useState(0);
    return (
      <button data-modal onClick={() => setCount(count + 1)}>
        {count}
      </button>
    );
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

it('keeps the link modal and its state while the list reloads', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (isLoading: boolean) =>
    act(async () => {
      root.render(
        <PrWorkItems
          projectId="p1"
          workItems={[]}
          isLoading={isLoading}
          providerId="prov"
          azureProjectId="az"
          azureProjectName="Azure"
          onLink={async () => {}}
        />,
      );
    });
  const modal = () => container.querySelector<HTMLElement>('[data-modal]');

  await render(false);
  await act(async () => {
    container
      .querySelector<HTMLElement>('button[title="Link work items"]')!
      .click();
  });
  await act(async () => modal()!.click());
  await render(true);
  expect(modal()?.textContent).toBe('1');
  await render(false);
  expect(modal()?.textContent).toBe('1');

  act(() => root.unmount());
});
