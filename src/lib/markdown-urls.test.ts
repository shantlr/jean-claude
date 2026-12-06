import { describe, expect, it } from 'vitest';

import { parseLocalFileLink, sanitizeMarkdownUrl } from './markdown-urls';

describe('sanitizeMarkdownUrl', () => {
  it('rejects Blob URLs by default', () => {
    expect(sanitizeMarkdownUrl('blob:local-preview')).toBe('');
  });

  it('accepts Blob URLs only with explicit opt-in', () => {
    expect(
      sanitizeMarkdownUrl('blob:local-preview', { allowBlob: true }),
    ).toBe('blob:local-preview');
  });
});

describe('parseLocalFileLink', () => {
  it('ignores web and special links', () => {
    expect(parseLocalFileLink('http://127.0.0.1:5199/?a=1')).toBeNull();
    expect(parseLocalFileLink('https://example.com')).toBeNull();
    expect(parseLocalFileLink('mailto:a@b.c')).toBeNull();
    expect(parseLocalFileLink('azure-devops-mention:x')).toBeNull();
    expect(parseLocalFileLink('#section')).toBeNull();
    expect(parseLocalFileLink('')).toBeNull();
    expect(parseLocalFileLink(undefined)).toBeNull();
  });

  it('parses absolute and relative paths', () => {
    expect(
      parseLocalFileLink('/private/tmp/patlin-corruption-study/motion.webp'),
    ).toEqual({ path: '/private/tmp/patlin-corruption-study/motion.webp' });
    expect(parseLocalFileLink('references/layout-failures.md')).toEqual({
      path: 'references/layout-failures.md',
    });
  });

  it('parses line suffixes and file:// URLs', () => {
    expect(parseLocalFileLink('src/foo.ts:42-50')).toEqual({
      path: 'src/foo.ts',
      lineStart: 42,
      lineEnd: 50,
    });
    expect(parseLocalFileLink('file:///Users/me/My%20File.ts#L10')).toEqual({
      path: '/Users/me/My File.ts',
      lineStart: 10,
      lineEnd: undefined,
    });
  });
});

describe('parseLocalFileLink bare filenames', () => {
  it('treats foo.ts:42 as a file, not a scheme', () => {
    expect(parseLocalFileLink('foo.ts:42')).toEqual({
      path: 'foo.ts',
      lineStart: 42,
      lineEnd: undefined,
    });
    expect(parseLocalFileLink('tel:0612345678')).toBeNull();
  });
});

describe('parseLocalFileLink review cases', () => {
  it('accepts multi-dot file names with line numbers', () => {
    expect(parseLocalFileLink('foo.test.ts:42')?.path).toBe('foo.test.ts');
    expect(parseLocalFileLink('vite.config.ts:10')?.lineStart).toBe(10);
  });

  it('ignores scheme-less web links', () => {
    expect(parseLocalFileLink('/Org/Proj/_workitems/edit/42')).toBeNull();
    expect(parseLocalFileLink('127.0.0.1:5199')).toBeNull();
    expect(parseLocalFileLink('www.example.com')).toBeNull();
    expect(parseLocalFileLink('example.com/path')).toBeNull();
  });

  it('parses file:// URLs with localhost or Windows drives', () => {
    expect(parseLocalFileLink('file://localhost/tmp/out.png')?.path).toBe(
      '/tmp/out.png',
    );
    expect(parseLocalFileLink('file:///C:/x.ts')?.path).toBe('C:/x.ts');
    expect(parseLocalFileLink('file://remote-host/x.ts')).toBeNull();
  });
});
