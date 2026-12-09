// @vitest-environment happy-dom

import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { DiffSplitContext, useDividerResize } from './use-divider-resize';

function DiffTable() {
  const { tableRef, leftFraction, handleDividerMouseDown } = useDividerResize();
  return (
    <table
      ref={tableRef}
      data-split={leftFraction}
      onMouseDown={handleDividerMouseDown}
    />
  );
}

function Review({ file }: { file: string }) {
  const split = useState(0.5);
  return (
    <DiffSplitContext.Provider value={split}>
      <DiffTable key={file} />
    </DiffSplitContext.Provider>
  );
}

it('keeps the split when a file remounts and leaves other diff views independent', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = (file: string) =>
    flushSync(() => root.render(
      <>
        <Review file={file} />
        <DiffTable />
      </>,
    ));
  try {
    render('first.ts');
    const table = host.querySelector('table')!;
    vi.spyOn(table, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
    flushSync(() => {
      table.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }));
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 650, buttons: 1 }));
      document.dispatchEvent(new MouseEvent('mouseup'));
    });
    const resized = Number(table.dataset.split);
    expect(resized).toBeGreaterThan(0.5);
    render('second.ts');
    const [nextFile, independent] = host.querySelectorAll('table');
    expect(nextFile).not.toBe(table);
    expect(Number(nextFile.dataset.split)).toBe(resized);
    expect(Number(independent.dataset.split)).toBe(0.5);
  } finally {
    root.unmount();
    host.remove();
  }
});
