// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { NormalizedEntry } from '@shared/normalized-message-v2';

const getImageUrl = vi.hoisted(() => vi.fn());
const openPath = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
  api: { fs: { getImageUrl }, shell: { openPath } },
}));

vi.mock('@/cache/cache-subscriptions', () => ({
  subscribeCacheResources: () => () => {},
}));

import { RootKeyboardBindings } from '@/common/context/keyboard-bindings';
import { RootOverlay } from '@/common/context/overlay';

import { MessageStream } from '.';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = '/Users/me/.jean-claude/worktrees/repo/task';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  container.addEventListener('click', (event) => event.preventDefault());
  root = createRoot(container);
  getImageUrl.mockReset().mockResolvedValue('jc-local-image://image/abc');
  openPath.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const PROMPT: NormalizedEntry = {
  id: 'prompt',
  date: '2026-12-22T12:00:00.000Z',
  type: 'user-prompt',
  value: 'go',
};

const REPLY = {
  id: 'reply',
  date: '2026-12-22T12:00:01.000Z',
  type: 'assistant-message',
  value:
    '[Screenshot](.jean-claude/tmp/shot.png) and [PDF](.jean-claude/tmp/sample.pdf)',
} satisfies NormalizedEntry;

const RESULT: NormalizedEntry = {
  id: 'result',
  date: '2026-12-22T12:00:02.000Z',
  type: 'result',
  value: REPLY.value,
  isError: false,
};

it.each([
  { name: 'a prompt group', messages: [PROMPT, REPLY, RESULT] },
  { name: 'a standalone entry', messages: [REPLY] },
])(
  'opens worktree-relative image and PDF links in $name',
  async ({ messages }) => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <RootKeyboardBindings>
            <RootOverlay>
              <MessageStream messages={messages} rootPath={ROOT} taskId="task" />
            </RootOverlay>
          </RootKeyboardBindings>
        </QueryClientProvider>,
      );
    });

    const link = (href: string) =>
      container.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!;
    await act(async () => link('.jean-claude/tmp/sample.pdf').click());
    await act(async () => link('.jean-claude/tmp/shot.png').click());

    expect(openPath).toHaveBeenCalledWith(`${ROOT}/.jean-claude/tmp/sample.pdf`);
    expect(getImageUrl).toHaveBeenCalledWith(
      `${ROOT}/.jean-claude/tmp/shot.png`,
    );
  },
);
