/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

const fs = vi.hoisted(() => ({ readFile: vi.fn(), getImageUrl: vi.fn(), getFileSize: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: { fs, shell: {} } }));

import { FilePreviewPane } from '.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root;
let container: HTMLDivElement;
let queryClient: QueryClient;
const onOpenFile = vi.fn();

beforeEach(async () => {
  onOpenFile.mockReset();
  fs.getImageUrl.mockReset();
  fs.readFile.mockResolvedValue({
    content:
      '![arch](../img/arch%20v2.png) ![logo](https://example.com/logo.png)\n\n[setup](./setup.md)\n\nUpdate src/app.ts',
    language: 'markdown',
  });
  fs.getImageUrl.mockResolvedValue('jc-local-image://image/abc');
  queryClient = new QueryClient();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <FilePreviewPane
          filePath="docs/readme.md"
          projectPath="/repo"
          onOpenFile={onOpenFile}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() =>
    expect(container.querySelectorAll('img')).toHaveLength(2),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('loads relative images from the folder of the previewed file', () => {
  expect(fs.getImageUrl.mock.calls).toEqual([['/repo/img/arch v2.png']]);
  expect(
    [...container.querySelectorAll('img')].map((img) => img.getAttribute('src')),
  ).toEqual(['jc-local-image://image/abc', 'https://example.com/logo.png']);
});

it('opens relative document links in the pane', async () => {
  await act(async () => container.querySelector('a')!.click());
  expect(onOpenFile).toHaveBeenCalledWith(
    '/repo/docs/setup.md',
    undefined,
    undefined,
  );
});

it.each([
  ['the project root', ['/repo/src/app.ts'], '/repo/src/app.ts'],
  ['the file folder', ['/repo/docs/src/app.ts'], '/repo/docs/src/app.ts'],
  ['both', ['/repo/src/app.ts', '/repo/docs/src/app.ts'], '/repo/src/app.ts'],
])('opens a path in prose that exists in %s', async (_, existing, expected) => {
  fs.getFileSize.mockImplementation(async (path: string) =>
    existing.includes(path) ? 1 : null,
  );
  const button = [...container.querySelectorAll('button')].find(
    (element) => element.textContent === 'src/app.ts',
  )!;
  await act(async () => button.click());
  expect(onOpenFile).toHaveBeenCalledWith(expected, undefined, undefined);
});

it('does not fill the cache other viewers keep forever', () => {
  expect(
    queryClient.getQueryData(['file-content', '/repo/docs/readme.md']),
  ).toBeUndefined();
});
