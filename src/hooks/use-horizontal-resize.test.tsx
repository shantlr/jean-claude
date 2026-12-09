// @vitest-environment happy-dom

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { useHorizontalResize } from './use-horizontal-resize';

it('finishes a sidebar drag when the release target stops propagation', () => {
  const onWidthChange = vi.fn();
  function Sidebar() {
    const { handleMouseDown } = useHorizontalResize({
      initialWidth: 200,
      minWidth: 100,
      onWidthChange,
    });
    return (
      <aside>
        <div data-handle onMouseDown={handleMouseDown} />
        <button onMouseUp={(event) => event.stopPropagation()}>Fold</button>
      </aside>
    );
  }

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  function mouse(target: EventTarget, type: string, clientX: number, buttons: number) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, buttons }));
  }
  try {
    flushSync(() => root.render(<Sidebar />));
    mouse(host.querySelector('[data-handle]')!, 'mousedown', 200, 1);
    mouse(document, 'mousemove', 245, 1);
    mouse(host.querySelector('button')!, 'mouseup', 245, 0);
    expect(onWidthChange).toHaveBeenCalledWith(245);
    mouse(document, 'mousemove', 300, 0);
    mouse(document, 'mouseup', 300, 0);
    expect(onWidthChange).toHaveBeenCalledTimes(1);
    expect(host.querySelector('aside')?.style.width).toBe('245px');
  } finally {
    root.unmount();
    host.remove();
  }
});
