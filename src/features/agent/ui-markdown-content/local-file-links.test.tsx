// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

const getImageUrl = vi.hoisted(() => vi.fn());
const openPath = vi.hoisted(() => vi.fn());
const addToast = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
  api: { fs: { getImageUrl }, shell: { openPath } },
}));

vi.mock('@/stores/toasts', () => ({
  useToastStore: { getState: () => ({ addToast }) },
}));

vi.mock('@/common/ui/image-preview-modal', () => ({
  ImagePreviewModal: ({ imageUrl }: { imageUrl: string }) => (
    <div data-testid="image-modal">{imageUrl}</div>
  ),
}));

import { MarkdownContent } from '.';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  // Un-intercepted links would make happy-dom try a real navigation.
  container.addEventListener('click', (event) => event.preventDefault());
  root = createRoot(container);
  getImageUrl.mockReset();
  openPath.mockReset().mockResolvedValue(undefined);
  addToast.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(
  content: string,
  onFilePathClick: ReturnType<typeof vi.fn> | undefined = vi.fn(),
) {
  act(() => {
    root.render(
      <MarkdownContent content={content} onFilePathClick={onFilePathClick} />,
    );
  });
}

async function clickLink(content: string, onFilePathClick = vi.fn()) {
  render(content, onFilePathClick);
  const link = container.querySelector('a');
  expect(link).not.toBeNull();
  await act(async () => {
    link!.click();
  });
  return onFilePathClick;
}

describe('MarkdownContent local file links', () => {
  it('opens image links in the in-app image preview modal', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/abc');

    await clickLink('[Watch](/private/tmp/study/motion.webp)');

    expect(getImageUrl).toHaveBeenCalledWith('/private/tmp/study/motion.webp');
    expect(
      document.querySelector('[data-testid="image-modal"]')?.textContent,
    ).toBe('jc-local-image://image/abc');
    expect(openPath).not.toHaveBeenCalled();
  });

  it('shows an error toast when the image cannot be served', async () => {
    getImageUrl.mockResolvedValue(null);

    await clickLink('[Watch](/missing.png)');

    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' }),
    );
    expect(openPath).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="image-modal"]')).toBeNull();
  });

  it('opens absolute PDFs with the default app', async () => {
    await clickLink('[report](/tmp/report.pdf)');

    expect(openPath).toHaveBeenCalledWith('/tmp/report.pdf');
  });

  it('does not intercept relative images it cannot resolve', async () => {
    const onFilePathClick = await clickLink('[shot](screenshots/out.png)');

    expect(getImageUrl).not.toHaveBeenCalled();
    expect(onFilePathClick).not.toHaveBeenCalled();
  });

  it('does not intercept code links without a file preview host', async () => {
    render('[layout](references/layout-failures.md)', undefined);
    await act(async () => {
      container.querySelector('a')!.click();
    });

    expect(openPath).not.toHaveBeenCalled();
    expect(addToast).not.toHaveBeenCalled();
  });

  it('opens code files in the side pane with line numbers', async () => {
    const onFilePathClick = await clickLink('[foo](src/foo.ts:42-50)');

    expect(onFilePathClick).toHaveBeenCalledWith('src/foo.ts', 42, 50);
    expect(getImageUrl).not.toHaveBeenCalled();
  });
});
