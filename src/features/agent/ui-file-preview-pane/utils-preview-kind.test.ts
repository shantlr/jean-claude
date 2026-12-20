import { describe, expect, it } from 'vitest';

import { getPreviewKind, hasRawToggle } from './utils-preview-kind';

describe('getPreviewKind', () => {
  it.each([
    ['docs/README.md', 'markdown'],
    ['notes.MDX', 'markdown'],
    ['icon.svg', 'svg'],
    ['photo.PNG', 'image'],
    ['package.json', 'json'],
    ['sheet.xlsx', 'spreadsheet'],
    ['src/index.ts', 'code'],
    ['Makefile', 'code'],
  ])('%s -> %s', (path, kind) => {
    expect(getPreviewKind(path)).toBe(kind);
  });
});

describe('hasRawToggle', () => {
  it('only offers raw for text formats with a rendered view', () => {
    expect(hasRawToggle('markdown')).toBe(true);
    expect(hasRawToggle('json')).toBe(true);
    expect(hasRawToggle('svg')).toBe(true);
    expect(hasRawToggle('image')).toBe(false);
    expect(hasRawToggle('code')).toBe(false);
  });
});
