import { isImagePath, isSvgPath } from '@shared/image-types';
import { isSpreadsheetPath } from '@shared/spreadsheet-types';

/**
 * How the file preview pane renders a file.
 * - `markdown` / `svg` / `json`: rendered by default, with a Raw toggle
 * - `image` / `spreadsheet`: binary, rendered only
 * - `code`: syntax-highlighted source
 */
export type PreviewKind =
  | 'markdown'
  | 'svg'
  | 'json'
  | 'image'
  | 'spreadsheet'
  | 'code';

const MARKDOWN_EXTENSIONS = ['.md', '.mdx', '.markdown'];

export function getPreviewKind(filePath: string): PreviewKind {
  const lower = filePath.toLowerCase();
  if (isSpreadsheetPath(lower)) return 'spreadsheet';
  if (isSvgPath(lower)) return 'svg';
  if (isImagePath(lower)) return 'image';
  if (MARKDOWN_EXTENSIONS.some((ext) => lower.endsWith(ext))) return 'markdown';
  if (lower.endsWith('.json')) return 'json';
  return 'code';
}

/** Kinds that have both a rendered view and a raw source view. */
export function hasRawToggle(kind: PreviewKind): boolean {
  return kind === 'markdown' || kind === 'svg' || kind === 'json';
}
