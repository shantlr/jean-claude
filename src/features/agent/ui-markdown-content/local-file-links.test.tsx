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
  ImagePreviewModal: ({
    imageUrl,
    title,
  }: {
    imageUrl: string;
    title: string;
  }) => (
    <div data-testid="image-modal" data-title={title}>
      {imageUrl}
    </div>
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

it('preserves the rendered text of URLs in backticks by default', () => {
  const url = 'http://localhost:5173/admin?mode=world&node=p2&dist=55';

  render(`Open \`${url}\` and check the result.`);

  expect(container.querySelector('a')).toBeNull();
  expect(container.querySelector('p')?.textContent).toBe(
    `Open ${url} and check the result.`,
  );
});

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

  it('opens absolute image paths written as inline code in the modal', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/inline');

    render('Sheet: `/tmp/study8/sheet.png`');
    const button = container.querySelector<HTMLElement>('code[role="button"]');
    expect(button?.textContent).toBe('/tmp/study8/sheet.png');
    await act(async () => {
      button!.click();
    });

    expect(getImageUrl).toHaveBeenCalledWith('/tmp/study8/sheet.png');
    expect(
      document.querySelector('[data-testid="image-modal"]')?.textContent,
    ).toBe('jc-local-image://image/inline');
  });

  it('leaves relative, non-image and web-route inline code untouched', () => {
    render('`src/shot.png`, `/tmp/notes.txt` and `/images/logo.png`');
    expect(container.querySelector('[role="button"]')).toBeNull();
  });

  it('resolves relative inline image paths against localPathRoot', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/rel');
    act(() => {
      root.render(
        <MarkdownContent
          content="Sheet: `tasks/run/sheet.png` and `src/index.ts`"
          localPathRoot="/Users/me/repo/"
        />,
      );
    });
    const chips = container.querySelectorAll<HTMLElement>('code[role="button"]');
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toBe('tasks/run/sheet.png');
    await act(async () => {
      chips[0].click();
    });
    expect(getImageUrl).toHaveBeenCalledWith('/Users/me/repo/tasks/run/sheet.png');
    expect(
      document.querySelector('[data-testid="image-modal"]')?.textContent,
    ).toBe('jc-local-image://image/rel');
  });

  it('leaves ambiguous relative inline paths as plain code', () => {
    act(() => {
      root.render(
        <MarkdownContent
          content="`logo.png`, `@/assets/x.png`, `~/Desktop/a.png`, `../../x/b.png`"
          localPathRoot="/Users/me/repo"
        />,
      );
    });
    expect(container.querySelector('[role="button"]')).toBeNull();
  });

  it('does not resolve home-relative or parent-traversal image links', async () => {
    for (const href of ['~/Desktop/shot.png', '../other/shot.png']) {
      const onFilePathClick = vi.fn();
      act(() => {
        root.render(
          <MarkdownContent
            content={`[shot](${href})`}
            localPathRoot="/Users/me/repo"
            onFilePathClick={onFilePathClick}
          />,
        );
      });
      await act(async () => {
        container.querySelector('a')!.click();
      });
      expect(onFilePathClick).not.toHaveBeenCalled();
    }
    expect(getImageUrl).not.toHaveBeenCalled();
  });

  it('joins Windows roots with a backslash', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/win-rel');
    act(() => {
      root.render(
        <MarkdownContent
          content="[x](./assets/shot.png)"
          localPathRoot={'C:\\wt\\'}
        />,
      );
    });
    await act(async () => {
      container.querySelector('a')!.click();
    });
    expect(getImageUrl).toHaveBeenCalledWith('C:\\wt\\assets\\shot.png');
  });

  it('resolves relative image links against localPathRoot', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/rel-link');
    act(() => {
      root.render(
        <MarkdownContent
          content="[shot](./screenshots/out.png)"
          localPathRoot="/Users/me/repo"
        />,
      );
    });
    await act(async () => {
      container.querySelector('a')!.click();
    });
    expect(getImageUrl).toHaveBeenCalledWith(
      '/Users/me/repo/screenshots/out.png',
    );
  });

  it('does not nest a preview control inside an existing link', () => {
    render('[`/tmp/shot.png`](https://example.com/report)');
    const link = container.querySelector('a');
    expect(link?.querySelector('code')?.textContent).toBe('/tmp/shot.png');
    expect(link?.querySelector('[role="button"]')).toBeNull();
  });

  it('uses the file name as the title for Windows paths', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/win');
    render('`C:\\Users\\me\\shot.png`');
    const chip = container.querySelector<HTMLElement>('code[role="button"]');
    expect(chip?.getAttribute('title')).toBe('Preview C:\\Users\\me\\shot.png');
    await act(async () => {
      chip!.click();
    });
    expect(getImageUrl).toHaveBeenCalledWith('C:\\Users\\me\\shot.png');
    expect(
      document
        .querySelector('[data-testid="image-modal"]')
        ?.getAttribute('data-title'),
    ).toBe('shot.png');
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

describe('MarkdownContent local images', () => {
  async function renderImage(content: string, props = {}) {
    await act(async () => {
      root.render(
        <MarkdownContent
          content={content}
          localPathRoot="/Users/me/repo"
          {...props}
        />,
      );
    });
    return container.querySelector('img')!;
  }

  it.each([
    ['![x](/tmp/shot.png)', '/tmp/shot.png'],
    ['![x]( /tmp/shot.png )', '/tmp/shot.png'],
    ['![x](file:///tmp/my%20shot.png)', '/tmp/my shot.png'],
    ['![x](docs/shot.png)', '/Users/me/repo/docs/shot.png'],
    ['![x](./docs/shot.png)', '/Users/me/repo/docs/shot.png'],
    ['![x](/tmp/motion.gif)', '/tmp/motion.gif'],
  ])('loads %s and previews it on click', async (content, path) => {
    getImageUrl.mockResolvedValue('jc-local-image://image/abc');
    const image = await renderImage(content);

    expect(getImageUrl).toHaveBeenCalledWith(path);
    expect(image.getAttribute('src')).toBe('jc-local-image://image/abc');
    await act(async () => image.click());
    expect(
      document.querySelector('[data-testid="image-modal"]')?.textContent,
    ).toBe('jc-local-image://image/abc');
  });

  it('loads local paths in footer thumbnails', async () => {
    getImageUrl.mockResolvedValue('jc-local-image://image/abc');
    const image = await renderImage('![x](/tmp/shot.png)', {
      imagePresentation: 'footer-thumbnails',
    });
    expect(image.getAttribute('src')).toBe('jc-local-image://image/abc');
  });

  it.each([undefined, 'footer-thumbnails'])(
    'never reads local images for content without a local root (%s)',
    async (imagePresentation) => {
      await renderImage('![a](/tmp/a.png) ![b](file:///tmp/b.png)', {
        localPathRoot: undefined,
        imagePresentation,
      });
      expect(getImageUrl).not.toHaveBeenCalled();
    },
  );

  it.each(['file:////host/share/x.png', 'file:///%5C%5Chost/share/x.png'])(
    'never touches the network path %s',
    async (src) => {
      await renderImage(`![x](${src})`);
      expect(getImageUrl).not.toHaveBeenCalled();
    },
  );

  it('leaves web-route images alone', async () => {
    const image = await renderImage('![x](/images/logo.png)');
    expect(getImageUrl).not.toHaveBeenCalled();
    expect(image.getAttribute('src')).toBe('/images/logo.png');
  });

  it('lets an image inside a link follow the link', async () => {
    const image = await renderImage(
      '[![badge](https://example.com/b.png)](https://example.com)',
    );
    await act(async () => image.click());
    expect(document.querySelector('[data-testid="image-modal"]')).toBeNull();
  });
});

describe('link path tooltips', () => {
  it('shows the file path and line range when hovering a local link', async () => {
    vi.useFakeTimers();
    try {
      await act(async () => {
        root.render(
          <MarkdownContent
            content="[Design plan](docs/plans/design.md#L10-L20)"
            onFilePathClick={vi.fn()}
          />,
        );
      });
      const link = container.querySelector('a');
      expect(link?.getAttribute('title')).toBeNull();
      act(() => {
        link?.parentElement?.dispatchEvent(
          new MouseEvent('mouseover', { bubbles: true }),
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(400);
      });
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
        'docs/plans/design.md:10-20',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the hover timer alive when streaming content re-renders', async () => {
    vi.useFakeTimers();
    try {
      const onFilePathClick = vi.fn();
      const renderContent = (suffix: string) =>
        root.render(
          <MarkdownContent
            content={`[plan](docs/plan.md) ${suffix}`}
            onFilePathClick={onFilePathClick}
          />,
        );
      await act(async () => renderContent('a'));
      const link = container.querySelector('a');
      act(() => {
        link?.parentElement?.dispatchEvent(
          new MouseEvent('mouseover', { bubbles: true }),
        );
      });
      // A streaming update lands before the 300ms delay elapses.
      await act(async () => {
        vi.advanceTimersByTime(150);
        renderContent('ab');
      });
      expect(container.querySelector('a')).toBe(link);
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
        'docs/plan.md',
      );

      act(() => {
        link?.parentElement?.dispatchEvent(
          new PointerEvent('pointerdown', { bubbles: true }),
        );
      });
      expect(document.querySelector('[role="tooltip"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
