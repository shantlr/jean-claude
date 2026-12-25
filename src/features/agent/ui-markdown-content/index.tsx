import { Check, Columns3, Copy, Maximize2, MoveHorizontal } from 'lucide-react';
import { highlightToHtml, resolveLanguage } from '@/lib/syntax-highlight';
import React, {
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';



import {
  COMMENTABLE_CONTENT_ATTRIBUTE,
  useCommentableTarget,
} from '@/common/context/commentable-target';
import {
  decodeAzureProxyParts,
  isAbsoluteLocalPath,
  parseLocalFileLink,
  sanitizeMarkdownUrl,
} from '@/lib/markdown-urls';
import { api } from '@/lib/api';
import { isDefaultAppFile } from '@shared/default-app-extensions';
import { isImagePath } from '@shared/image-types';
import { useToastStore } from '@/stores/toasts';
import {
  type ExtractedMarkdownContent,
  extractImagesFromMarkdown,
} from '@/lib/markdown-images';
import { getImageDisplayWidth } from '@/lib/markdown-image-size';
import { getNodeCharOffset } from '@/lib/text-offsets';
import { ImagePreviewModal } from '@/common/ui/image-preview-modal';
import { isGifBlobPreviewUrl } from '@/lib/blob-preview-url';
import { MermaidDiagram } from '@/features/common/ui-mermaid-diagram';
import { Modal } from '@/common/ui/modal';
import { ModalArbitrationScope } from '@/common/context/modal-arbitration';
import { useLocalPathRoot } from '@/common/context/local-path-root';
import { Tooltip } from '@/common/ui/tooltip';

import {
  createGifFrameCache,
  decodeGifFrameImages,
} from './gif-frame-decoder';
import { gifScrubberLeaseCoordinator } from './gif-scrubber-lease';


// Pattern to match file paths like src/foo.ts:42-50 or just src/foo.ts:42 or src/foo.ts
const FILE_PATH_EXTENSIONS = [
  'dockerfile',
  'json',
  'yaml',
  'yml',
  'toml',
  'tsx',
  'jsx',
  'hpp',
  'cpp',
  'scss',
  'less',
  'html',
  'java',
  'swift',
  'php',
  'xml',
  'ini',
  'sql',
  'css',
  'md',
  'py',
  'go',
  'rs',
  'sh',
  'rb',
  'kt',
  'cs',
  'ts',
  'js',
  'c',
  'h',
].join('|');

const FILE_PATH_PATTERN =
  new RegExp(
    `([\\w\\-./]+\\.(${FILE_PATH_EXTENSIONS}))(?::(\\d+)(?:-(\\d+))?)?`,
    'g',
  );

const PROMPT_XML_ROOT_TAGS = new Set([
  'attached_files',
  'feature_context',
  'file_context_comments',
  'overall_intent',
  'user_review',
]);

type MarkdownSegment =
  | { type: 'markdown'; content: string }
  | { type: 'prompt-xml'; content: string; tag: string };

function getTextContent(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(getTextContent).join('');
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return getTextContent(node.props.children);
  }

  return '';
}

function isStrongElement(node: React.ReactNode): node is React.ReactElement<{
  children?: React.ReactNode;
  className?: string;
}> {
  return React.isValidElement(node) && node.type === 'strong';
}

function startsWithSectionLabel(children: React.ReactNode): boolean {
  const nodes = React.Children.toArray(children);
  const firstContentNode = nodes.find((node) => getTextContent(node).trim());

  return (
    isStrongElement(firstContentNode) &&
    getTextContent(firstContentNode).trim().endsWith(':')
  );
}

function promoteSectionLabel(children: React.ReactNode): React.ReactNode {
  let promoted = false;

  return React.Children.map(children, (child) => {
    if (promoted || !isStrongElement(child)) {
      return child;
    }

    const text = getTextContent(child).trim();
    if (!text.endsWith(':')) {
      return child;
    }

    promoted = true;
    return React.cloneElement(child, {
      className: clsx(child.props.className, 'text-acc-ink'),
    });
  });
}

function getCollapsedUrlLabel(url: string): string {
  try {
    const parsedUrl = new URL(url);
    const host = parsedUrl.hostname.replace(/^www\./, '');
    const pathSegments = parsedUrl.pathname.split('/').filter(Boolean);

    if (pathSegments.length === 0) {
      return `${host}/`;
    }

    if (pathSegments.length === 1) {
      return `${host}/${pathSegments[0]}/`;
    }

    const firstPathSegment = pathSegments[0];
    const lastPathSegment = pathSegments.at(-1);
    return `${host}/${firstPathSegment}/…/${lastPathSegment}${parsedUrl.search ? '?' : ''}`;
  } catch {
    return url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 32);
  }
}

function isBareUrlLink(href: string | undefined, children: React.ReactNode) {
  if (!href?.startsWith('http')) {
    return false;
  }

  const label = getTextContent(children).trim();
  return label === href || /^https?:\/\//.test(label);
}

function getCalloutKind(children: React.ReactNode): 'note' | 'warning' | null {
  const text = getTextContent(children).trim();
  const match = text.match(/^(note|tip|warning|caution|important)\s*:/i);

  if (!match) {
    return null;
  }

  const label = match[1].toLowerCase();
  return label === 'warning' || label === 'caution' || label === 'important'
    ? 'warning'
    : 'note';
}

function parseFilePath(match: string): {
  path: string;
  lineStart?: number;
  lineEnd?: number;
} {
  const parts = match.match(/([\w\-./]+\.\w+)(?::(\d+)(?:-(\d+))?)?/);
  if (!parts) return { path: match };
  return {
    path: parts[1],
    lineStart: parts[2] ? parseInt(parts[2], 10) : undefined,
    lineEnd: parts[3] ? parseInt(parts[3], 10) : undefined,
  };
}

export function getFilePathMatches(text: string): string[] {
  return [...text.matchAll(new RegExp(FILE_PATH_PATTERN))].map(
    (match) => match[0],
  );
}

function TextWithFilePaths({
  text,
  onFilePathClick,
}: {
  text: string;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
}) {
  if (!onFilePathClick) {
    return <>{text}</>;
  }

  const parts: (string | React.ReactElement)[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const regex = new RegExp(FILE_PATH_PATTERN);
  while ((match = regex.exec(text)) !== null) {
    // Add text before the match
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }

    const { path, lineStart, lineEnd } = parseFilePath(match[0]);
    parts.push(
      <button
        key={match.index}
        className="text-acc-ink hover:text-acc-ink underline"
        onClick={() => onFilePathClick(path, lineStart, lineEnd)}
      >
        {match[0]}
      </button>,
    );

    lastIndex = regex.lastIndex;
  }

  // Add remaining text
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <>{parts}</>;
}

// Detect ASCII art by looking for box-drawing characters or repeated patterns
function isAsciiArt(code: string): boolean {
  // Box-drawing characters (Unicode)
  const boxDrawingChars = /[┌┐└┘├┤┬┴┼─│╔╗╚╝╠╣╦╩╬═║]/;

  // Also detect ASCII box drawing with +, -, |, corners
  const asciiBoxPattern = /[+][-]+[+]|[|].*[|]/;

  // Check if code contains box-drawing characters
  if (boxDrawingChars.test(code)) {
    return true;
  }

  // Check for ASCII-style boxes (multiple lines with | or + patterns)
  const lines = code.split('\n');
  const linesWithBoxChars = lines.filter((line) => asciiBoxPattern.test(line));
  if (linesWithBoxChars.length >= 2) {
    return true;
  }

  return false;
}

// Special rendering for ASCII art - no syntax highlighting, smaller font, no wrap
function AsciiArtBlock({ code }: { code: string }) {
  return (
    <div className="bg-bg-0 overflow-x-auto rounded-lg p-3">
      <pre className="text-ink-1 font-mono text-[10px] leading-tight whitespace-pre">
        {code}
      </pre>
    </div>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  // Check if this is ASCII art
  const asciiArt = isAsciiArt(code);

  // `language` is the raw markdown fence info string, so normalize it.
  // Synchronous, so there is no unhighlighted first paint.
  const html = useMemo(
    () => (asciiArt ? '' : highlightToHtml(code, resolveLanguage(language))),
    [code, language, asciiArt],
  );

  // Render ASCII art with special styling
  if (asciiArt) {
    return <AsciiArtBlock code={code} />;
  }

  return (
    <div className="border-glass-border mb-3 overflow-x-auto rounded border">
      <pre className="w-max min-w-full p-2 whitespace-pre">
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}

function isLocalImageFileUrl(url: string): boolean {
  if (!url.startsWith('file://')) return false;
  const path = parseLocalFileLink(url)?.path;
  return !!path && isImagePath(path);
}

function customUrlTransform(
  url: string,
  key: string,
  node: Readonly<{ tagName: string }>,
  allowBlobImages: boolean,
  allowLocalImages: boolean,
): string {
  // Local file links are intercepted in the `a` renderer and opened via IPC.
  if (key === 'href' && parseLocalFileLink(url)) {
    return url;
  }
  // Same for `file://` images, which the `img` renderer loads via IPC.
  if (
    allowLocalImages &&
    key === 'src' &&
    node.tagName === 'img' &&
    isLocalImageFileUrl(url)
  ) {
    return url;
  }

  const sanitizedUrl = sanitizeMarkdownUrl(url, {
    allowBlob: allowBlobImages && key === 'src' && node.tagName === 'img',
  });
  if (!sanitizedUrl) {
    console.log('[MarkdownContent] Blocking URL with unsafe protocol:', url);
  }

  return sanitizedUrl;
}

function showOpenError(message: string) {
  useToastStore.getState().addToast({ type: 'error', message });
}

/** Turns a path written in the markdown into an absolute one, or null. */
type ResolveLocalPath = (path: string) => string | null;

type LocalFileLinkAction = 'image-modal' | 'default-app' | 'file-preview';

/**
 * Resolves a relative path against `localPathRoot` (e.g. the task's worktree),
 * or returns null when it can't be made absolute. Home-relative (`~/…`) and
 * parent-traversal (`../…`) paths are rejected: they don't live in the root.
 */
function toAbsoluteLocalPath({
  path,
  localPathRoot,
}: {
  path: string;
  localPathRoot: string | null | undefined;
}): string | null {
  if (isAbsoluteLocalPath(path)) return path;
  if (!localPathRoot || path.startsWith('~')) return null;
  if (path.split(/[\\/]/).includes('..')) return null;
  const root = localPathRoot.replace(/[\\/]+$/, '');
  const joined = `${root}/${path.replace(/^\.[\\/]/, '')}`;
  // Windows roots get one consistent separator.
  return /^[a-z]:\\/i.test(localPathRoot) ? joined.replace(/\//g, '\\') : joined;
}

/**
 * Decides how a local file link opens, or null to leave it un-intercepted.
 * Images/media open from here, so they need an absolute path — either written
 * that way or resolvable via `resolveLocalPath`. Code files go to the host's file
 * preview, which resolves relative paths itself.
 */
function getLocalFileLinkAction({
  path,
  hasFilePreview,
  resolveLocalPath,
}: {
  path: string;
  hasFilePreview: boolean;
  resolveLocalPath: ResolveLocalPath;
}): { action: LocalFileLinkAction; path: string } | null {
  if (isImagePath(path) || isDefaultAppFile(path)) {
    const absolutePath = resolveLocalPath(path);
    if (!absolutePath) return null;
    return {
      action: isImagePath(path) ? 'image-modal' : 'default-app',
      path: absolutePath,
    };
  }
  return hasFilePreview ? { action: 'file-preview', path } : null;
}

// Lets inline code know it is already inside a link, so it never nests a
// second interactive element (and a second click action) inside the <a>.
const InsideLinkContext = React.createContext(false);
const INLINE_CODE_CLASS_NAME =
  'border-line-soft bg-bg-2 text-acc-ink rounded border px-1.5 py-0.5 font-mono text-[11.5px]';

function formatLineRange({
  lineStart,
  lineEnd,
}: {
  lineStart?: number;
  lineEnd?: number;
}) {
  if (!lineStart) return '';
  return lineEnd && lineEnd !== lineStart
    ? `:${lineStart}-${lineEnd}`
    : `:${lineStart}`;
}

/** Hover tooltip revealing where a transcript link points (file path or URL). */
function LinkTargetTooltip({
  target,
  children,
}: {
  target: string;
  children: React.ReactElement;
}) {
  return (
    <Tooltip
      triggerClassName="inline"
      delay={300}
      dismissOnPress
      className="max-w-[min(640px,90vw)]"
      content={
        <span className="font-mono text-[11px] [overflow-wrap:anywhere]">
          {target}
        </span>
      }
    >
      {children}
    </Tooltip>
  );
}

type MarkdownLinkContextValue = {
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
  resolveLocalPath: ResolveLocalPath;
  onImageOpen: (image: { src: string; alt: string }) => void;
};

const MarkdownLinkContext = React.createContext<MarkdownLinkContextValue>({
  resolveLocalPath: (path) => toAbsoluteLocalPath({ path, localPathRoot: null }),
  onImageOpen: () => {},
});

const LINK_CLASS_NAME =
  'text-acc-ink border-acc-line hover:text-ink-0 hover:border-acc-ink border-b no-underline transition-colors';

/**
 * Stable `a` renderer for ReactMarkdown. Kept at module level (not inline in
 * `components`) so streaming re-renders don't remount it and reset the hover
 * tooltip timer.
 */
function MarkdownLink({
  href,
  children,
}: {
  href?: string;
  children?: ReactNode;
}) {
  const { onFilePathClick, resolveLocalPath, onImageOpen } =
    React.useContext(MarkdownLinkContext);

  if (href?.startsWith('azure-devops-mention:')) {
    return (
      <span className="text-acc-ink font-medium">
        <InsideLinkContext.Provider value>{children}</InsideLinkContext.Provider>
      </span>
    );
  }

  const localFile = parseLocalFileLink(href);
  const localFileAction = localFile
    ? getLocalFileLinkAction({
        path: localFile.path,
        hasFilePreview: !!onFilePathClick,
        resolveLocalPath,
      })
    : null;
  if (localFile && localFileAction) {
    // Show the resolved absolute path when the worktree root is known.
    const displayPath =
      resolveLocalPath(localFile.path) ?? localFile.path;
    return (
      <LinkTargetTooltip target={`${displayPath}${formatLineRange(localFile)}`}>
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openLocalFileLink({
              ...localFile,
              ...localFileAction,
              onFilePathClick,
              onImageOpen,
            });
          }}
          className={`${LINK_CLASS_NAME} cursor-pointer`}
        >
          <InsideLinkContext.Provider value>{children}</InsideLinkContext.Provider>
        </a>
      </LinkTargetTooltip>
    );
  }

  if (href && isBareUrlLink(href, children)) {
    return <MarkdownUrlChip url={href} />;
  }

  const link = (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={LINK_CLASS_NAME}
    >
      <InsideLinkContext.Provider value>{children}</InsideLinkContext.Provider>
    </a>
  );
  if (!href) return link;
  // Unhandled links show their raw target: it is what a click will follow.
  return <LinkTargetTooltip target={href}>{link}</LinkTargetTooltip>;
}

function MarkdownUrlChip({
  url,
  showFullUrl = false,
}: {
  url: string;
  showFullUrl?: boolean;
}) {
  const insideLink = React.useContext(InsideLinkContext);
  if (insideLink) return <code className={INLINE_CODE_CLASS_NAME}>{url}</code>;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={url}
      title={url}
      className="bg-acc-soft border-acc-line text-acc-ink hover:text-ink-0 inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-1 align-baseline font-mono text-[11.5px] leading-none no-underline transition-colors hover:bg-[oklch(0.72_0.2_295_/_0.26)]"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {showFullUrl ? url : getCollapsedUrlLabel(url)}
      </span>
      <span className="shrink-0 text-[10px] opacity-70">↗</span>
    </a>
  );
}

// Roots that are real filesystem locations. A bare `/images/logo.png` is far
// more likely a web route / public asset than a local file.
const LOCAL_IMAGE_ROOT = /^(?:\/(?:tmp|private|Users|home|var|Volumes|opt|mnt|root)\/|[a-z]:[\\/])/i;

// Relative path with a directory, like `tasks/x/shot.png` or `./shot.png`.
// A bare `logo.png` or an alias like `@/assets/x.png` is too ambiguous to
// resolve against the root, so it stays plain code.
const RELATIVE_PATH = /^(?:\.\/[\w.-][\w.\-/]*|[\w-][\w.-]*\/[\w.\-/]+)$/;

/**
 * Local image path written as inline code: absolute (`/tmp/x/shot.png`), or
 * relative (`tasks/x/shot.png`) when `resolveLocalPath` can resolve it.
 * Returns the absolute path to open, or null.
 */
function getInlineImagePath({
  text,
  resolveLocalPath,
}: {
  text: string;
  resolveLocalPath: ResolveLocalPath;
}): string | null {
  const path = text.trim();
  if (!path || /\s/.test(path) || !isImagePath(path)) return null;
  if (LOCAL_IMAGE_ROOT.test(path)) return path;
  if (!RELATIVE_PATH.test(path)) return null;
  return resolveLocalPath(path);
}

/**
 * Inline code chip that opens the image preview. Stays a selectable <code>
 * (not a <button>) so the path can still be drag-selected and copied.
 */
function InlineImagePathCode({
  path,
  label,
  onImageOpen,
}: {
  path: string;
  label: string;
  onImageOpen: (image: { src: string; alt: string }) => void;
}) {
  const insideLink = React.useContext(InsideLinkContext);
  if (insideLink) return <code className={INLINE_CODE_CLASS_NAME}>{label}</code>;

  const open = () =>
    openLocalFileLink({ action: 'image-modal', path, onImageOpen });

  return (
    <code
      role="button"
      tabIndex={0}
      title={`Preview ${path}`}
      onClick={(event) => {
        event.stopPropagation();
        // A drag-selection ending on the chip should copy, not open.
        if (window.getSelection()?.toString()) return;
        open();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open();
      }}
      className={`${INLINE_CODE_CLASS_NAME} hover:text-ink-0 hover:border-acc-ink cursor-pointer select-text transition-colors`}
    >
      {label}
    </code>
  );
}

function openLocalFileLink({
  action,
  path,
  lineStart,
  lineEnd,
  onFilePathClick,
  onImageOpen,
}: {
  action: LocalFileLinkAction;
  path: string;
  lineStart?: number;
  lineEnd?: number;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
  onImageOpen: (image: { src: string; alt: string }) => void;
}) {
  if (action === 'image-modal') {
    // Served through the local image protocol (no base64 copy in memory).
    api.fs
      .getImageUrl(path)
      .then((src) => {
        if (src) {
          onImageOpen({ src, alt: path.split(/[\\/]/).pop() || path });
        } else {
          showOpenError(`Image not found: ${path}`);
        }
      })
      .catch(() => showOpenError(`Could not open ${path}`));
    return;
  }

  if (action === 'default-app') {
    // Main process re-checks the allowlist and existence.
    api.shell.openPath(path).catch((error: unknown) => {
      showOpenError(
        error instanceof Error ? error.message : `Could not open ${path}`,
      );
    });
    return;
  }

  onFilePathClick?.(path, lineStart, lineEnd);
}

function decodeAzureProxyUrl(src: string): string | null {
  return decodeAzureProxyParts(src)?.imageUrl ?? null;
}

function isGifSource(src: string): boolean {
  if (src.startsWith('data:image/gif') || isGifBlobPreviewUrl(src)) {
    return true;
  }

  const inspectedSrc = decodeAzureProxyUrl(src) ?? src;

  try {
    const url = new URL(inspectedSrc, window.location.href);
    return (
      url.pathname.toLowerCase().endsWith('.gif') ||
      url.searchParams.get('fileName')?.toLowerCase().endsWith('.gif') === true
    );
  } catch {
    return inspectedSrc.toLowerCase().includes('.gif');
  }
}

function getFenceMarker(
  line: string,
): { marker: '`' | '~'; length: number } | null {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})/);
  if (!match) return null;

  return { marker: match[1][0] as '`' | '~', length: match[1].length };
}

function getPromptXmlRootTag(line: string): string | null {
  if (/^( {4,}|\t)/.test(line)) return null;

  const match = line.trim().match(/^<([a-z_][\w:-]*)(?:\s[^>]*)?>$/);
  if (!match || line.trim().endsWith('/>')) return null;

  return PROMPT_XML_ROOT_TAGS.has(match[1]) ? match[1] : null;
}

function findPromptXmlBlockEnd(lines: string[], start: number, tag: string) {
  const openPattern = new RegExp(`^<${tag}(?:\\s[^>]*)?>$`);
  const closePattern = new RegExp(`^</${tag}>$`);
  let depth = 0;

  for (let index = start; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();

    if (openPattern.test(trimmed)) {
      depth += 1;
    }

    if (closePattern.test(trimmed)) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }

  return -1;
}

export function splitPromptXmlSegments(content: string): MarkdownSegment[] {
  const lines = content.split('\n');
  const segments: MarkdownSegment[] = [];
  let fence: { marker: '`' | '~'; length: number } | null = null;
  let markdownStart = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const fenceMarker = getFenceMarker(lines[index]);

    if (fenceMarker) {
      if (!fence) {
        fence = fenceMarker;
      } else if (
        fence.marker === fenceMarker.marker &&
        fenceMarker.length >= fence.length
      ) {
        fence = null;
      }

      continue;
    }

    if (fence) continue;

    const tag = getPromptXmlRootTag(lines[index]);
    if (!tag) continue;

    const blockEnd = findPromptXmlBlockEnd(lines, index, tag);
    const end = blockEnd >= index ? blockEnd : lines.length - 1;

    if (markdownStart < index) {
      segments.push({
        type: 'markdown',
        content: lines.slice(markdownStart, index).join('\n'),
      });
    }

    segments.push({
      type: 'prompt-xml',
      content: lines.slice(index, end + 1).join('\n'),
      tag,
    });
    index = end;
    markdownStart = end + 1;
  }

  if (markdownStart < lines.length) {
    segments.push({
      type: 'markdown',
      content: lines.slice(markdownStart).join('\n'),
    });
  }

  return segments.filter((segment) => segment.content.length > 0);
}

function normalizeMarkdownContent(content: string): string {
  return normalizeMarkdownImageSizeSyntax(collapseConsecutiveImageBlocks(content));
}

function isMarkdownImageOnlyLine(line: string): boolean {
  if (/^( {4,}|\t)/.test(line)) return false;

  return /^\s*!\[[^\]]*\]\([^\n]+\)\s*$/.test(line);
}

function collapseConsecutiveImageBlocks(content: string): string {
  const lines = content.split('\n');
  const collapsed: string[] = [];
  let fence: { marker: '`' | '~'; length: number } | null = null;
  let imageRun: string[] = [];
  let blankRun: string[] = [];

  const flushImages = () => {
    if (imageRun.length > 0) {
      collapsed.push(imageRun.join(' '));
      imageRun = [];
    }
  };

  const flushBlanks = () => {
    if (blankRun.length > 0) {
      collapsed.push(...blankRun);
      blankRun = [];
    }
  };

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      flushImages();
      flushBlanks();
      const marker = fenceMatch[1][0] as '`' | '~';
      const length = fenceMatch[1].length;
      if (!fence) {
        fence = { marker, length };
      } else if (fence.marker === marker && length >= fence.length) {
        fence = null;
      }
      collapsed.push(line);
      continue;
    }

    if (fence) {
      collapsed.push(line);
      continue;
    }

    if (isMarkdownImageOnlyLine(line)) {
      imageRun.push(line.trim());
      blankRun = [];
      continue;
    }

    if (line.trim() === '' && imageRun.length > 0) {
      blankRun.push(line);
      continue;
    }

    flushImages();
    flushBlanks();
    collapsed.push(line);
  }

  flushImages();
  flushBlanks();

  return collapsed.join('\n');
}

function PromptXmlBlock({
  code,
  tag,
  onFilePathClick,
}: {
  code: string;
  tag: string;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
}) {
  return (
    <div className="border-line-soft bg-bg-0 mb-3 overflow-hidden rounded-lg border">
      <div className="border-line-soft bg-bg-1 text-ink-3 flex items-center gap-2 border-b px-3 py-1.5 font-mono text-[10px] tracking-[0.08em] uppercase">
        <span className="bg-acc h-1.5 w-1.5 rounded-full" />
        XML prompt · {tag}
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre">
        {code.split('\n').map((line, index) => (
          <PromptXmlLine
            key={index}
            line={line}
            rootTag={tag}
            onFilePathClick={onFilePathClick}
          />
        ))}
      </pre>
    </div>
  );
}

function decodeXmlAttr(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function parseAttachedFileAttrs(
  attrs: string,
): { name: string; path: string; rawName: string; rawPath: string } | null {
  const values = new Map<string, { decoded: string; raw: string }>();

  for (const match of attrs.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    values.set(match[1], {
      decoded: decodeXmlAttr(match[2]),
      raw: match[2],
    });
  }

  const name = values.get('name');
  const path = values.get('path');

  return name && path
    ? {
        name: name.decoded,
        path: path.decoded,
        rawName: name.raw,
        rawPath: path.raw,
      }
    : null;
}

function PromptXmlLine({
  line,
  rootTag,
  onFilePathClick,
}: {
  line: string;
  rootTag: string;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
}) {
  const tagLine = line.match(
    /^(\s*)(&lt;|<)(\/?)([\w:-]+)([^>]*?)(\/?)(>|&gt;)$/,
  );
  if (!tagLine) {
    return (
      <span className="text-ink-1 block">
        {line ? (
          <TextWithFilePaths text={line} onFilePathClick={onFilePathClick} />
        ) : (
          ' '
        )}
      </span>
    );
  }

  const [, indent, open, slash, tag, attrs, selfClose, close] = tagLine;
  const attachedFile =
    rootTag === 'attached_files' && tag === 'file'
      ? parseAttachedFileAttrs(attrs)
      : null;

  if (attachedFile && onFilePathClick) {
    return (
      <span className="block">
        <span className="text-ink-4">{indent}</span>
        <span className="text-ink-3">{open}</span>
        <span className="text-acc-ink">{tag}</span>
        <span className="text-ink-2"> name=&quot;</span>
        <button
          type="button"
          className="text-acc-ink hover:text-acc-ink cursor-pointer underline"
          onClick={() => onFilePathClick(attachedFile.path)}
          title={attachedFile.path}
        >
          {attachedFile.rawName}
        </button>
        <span className="text-ink-2">&quot; path=&quot;</span>
        <button
          type="button"
          className="text-acc-ink hover:text-acc-ink cursor-pointer underline"
          onClick={() => onFilePathClick(attachedFile.path)}
          title={attachedFile.path}
        >
          {attachedFile.rawPath}
        </button>
        <span className="text-ink-2">&quot; </span>
        <span className="text-status-run">{selfClose}</span>
        <span className="text-ink-3">{close}</span>
      </span>
    );
  }

  return (
    <span className="block">
      <span className="text-ink-4">{indent}</span>
      <span className="text-ink-3">{open}</span>
      <span className="text-status-run">{slash}</span>
      <span className="text-acc-ink">{tag}</span>
      <span className="text-ink-2">
        <TextWithFilePaths text={attrs} onFilePathClick={onFilePathClick} />
      </span>
      <span className="text-status-run">{selfClose}</span>
      <span className="text-ink-3">{close}</span>
    </span>
  );
}

function normalizeMarkdownImageSizeSyntax(content: string): string {
  let fence: { marker: '`' | '~'; length: number } | null = null;

  return content
    .split('\n')
    .map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0] as '`' | '~';
        const length = fenceMatch[1].length;
        if (!fence) {
          fence = { marker, length };
        } else if (fence.marker === marker && length >= fence.length) {
          fence = null;
        }

        return line;
      }

      if (fence) {
        return line;
      }

      let inInlineCode = false;
      return line
        .split(/(`+)/)
        .map((part) => {
          if (/^`+$/.test(part)) {
            inInlineCode = !inInlineCode;
            return part;
          }

          if (inInlineCode) {
            return part;
          }

          return normalizeMarkdownImageSizeText(part);
        })
        .join('');
    })
    .join('\n');
}

function normalizeMarkdownImageSizeText(content: string): string {
  return content.replace(
    /(!\[[^\]]*\]\()([^\s)]+)\s+=(\d+)x(\d*)(\))/g,
    '$1$2 "jc-size=$3x$4"$5',
  );
}

function getMarkdownImageSizeFromTitle(
  title: string | undefined,
): { width: number; height?: number } | undefined {
  const match = title?.match(/^jc-size=(\d+)x(\d*)$/);
  if (!match) {
    return undefined;
  }

  return {
    width: Number(match[1]),
    height: match[2] ? Number(match[2]) : undefined,
  };
}

function getSizedImageStyle(
  requestedSize: { width: number; height?: number } | undefined,
  style?: React.CSSProperties,
): React.CSSProperties | undefined {
  if (!requestedSize) {
    return style;
  }

  return {
    ...style,
    width: requestedSize.width,
    height: requestedSize.height,
    maxWidth: '100%',
  };
}

function getNaturalImageMaxWidthStyle(width: number, height: number): string {
  return `min(100%, ${getImageDisplayWidth(width, height)}px)`;
}

function MarkdownImage({
  src,
  alt,
  title,
  imageClassName,
  interactive,
  requestedSize,
  style,
  onOpen,
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement> & {
  src: string;
  alt: string;
  imageClassName?: string;
  interactive: boolean;
  requestedSize?: { width: number; height?: number };
  onOpen: () => void;
}) {
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const sizedStyle = getSizedImageStyle(requestedSize, style);
  const imageStyle =
    requestedSize || !naturalSize
      ? sizedStyle
      : {
          ...sizedStyle,
          maxWidth: getNaturalImageMaxWidthStyle(
            naturalSize.width,
            naturalSize.height,
          ),
        };

  return (
    <img
      {...props}
      src={src}
      alt={alt}
      title={title}
      className={clsx(
        'my-2 mr-2 inline-block max-w-full rounded align-top',
        interactive && 'cursor-zoom-in',
        imageClassName,
      )}
      style={imageStyle}
      aria-label={interactive ? alt || 'Open image preview' : undefined}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onLoad={(event) => {
        props.onLoad?.(event);
        const image = event.currentTarget;
        if (image.naturalWidth && image.naturalHeight) {
          setNaturalSize({
            width: image.naturalWidth,
            height: image.naturalHeight,
          });
        }
      }}
      onClick={
        interactive
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              onOpen();
            }
          : props.onClick
      }
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                onOpen();
              }
            }
          : props.onKeyDown
      }
    />
  );
}

/**
 * Absolute path of a local image source: relative (`./docs/arch.png`),
 * absolute (`/tmp/shot.png`) or `file://`. Returns null for anything else.
 * Other rooted sources (`/logo.png`) are left alone: usually web routes.
 */
function getLocalImagePath({
  src,
  resolveLocalPath,
}: {
  src: string;
  resolveLocalPath: ResolveLocalPath;
}): string | null {
  const path = parseLocalFileLink(src)?.path;
  if (!path || !isImagePath(path)) return null;
  if (isAbsoluteLocalPath(path)) {
    return isLocalImageFileUrl(src) || LOCAL_IMAGE_ROOT.test(path)
      ? path
      : null;
  }
  return resolveLocalPath(path);
}

/** Local paths would load against the app's own URL, so fetch a real one first. */
function LocalMarkdownImage({
  path,
  fallbackSrc,
  children,
}: {
  path: string;
  fallbackSrc: string;
  children: (src: string) => ReactNode;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.fs
      .getImageUrl(path)
      .catch(() => null)
      .then((url) => {
        if (!cancelled) setSrc(url ?? fallbackSrc);
      });
    return () => {
      cancelled = true;
    };
  }, [path, fallbackSrc]);
  return src === null ? null : children(src);
}

function getSizedFigureStyle(
  requestedSize: { width: number; height?: number } | undefined,
): React.CSSProperties | undefined {
  if (!requestedSize) {
    return undefined;
  }

  return { width: requestedSize.width, maxWidth: '100%' };
}

const gifFrameCache = createGifFrameCache({ decode: decodeGifFrameImages });

export function GifFrameScrubber({
  src,
  alt,
  imageClassName,
  interactive,
  requestedSize,
  onOpen,
}: {
  src: string;
  alt: string;
  imageClassName?: string;
  interactive: boolean;
  requestedSize?: { width: number; height?: number };
  onOpen: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cacheReleaseRef = useRef<(() => void) | null>(null);
  const leaseReleaseRef = useRef<(() => void) | null>(null);
  const leaseGenerationRef = useRef(0);
  const hasLeaseRef = useRef(false);
  const [frameImages, setFrameImages] = useState<ImageData[]>([]);
  const [frameIndex, setFrameIndex] = useState(0);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isDecoding, setIsDecoding] = useState(false);
  const [failed, setFailed] = useState(false);
  const sizedStyle = getSizedImageStyle(requestedSize);
  const imageStyle =
    requestedSize || !naturalSize
      ? sizedStyle
      : {
          ...sizedStyle,
          maxWidth: getNaturalImageMaxWidthStyle(
            naturalSize.width,
            naturalSize.height,
          ),
        };

  const releaseScrubber = () => {
    leaseGenerationRef.current += 1;
    hasLeaseRef.current = false;
    cacheReleaseRef.current?.();
    cacheReleaseRef.current = null;
    leaseReleaseRef.current?.();
    leaseReleaseRef.current = null;
    setFrameImages([]);
    setFrameIndex(0);
    setSize(null);
    setIsDecoding(false);
    setIsScrubbing(false);
  };

  const startScrubbing = () => {
    if (isDecoding || isScrubbing) return;
    leaseGenerationRef.current += 1;
    hasLeaseRef.current = true;
    leaseReleaseRef.current = gifScrubberLeaseCoordinator.acquire(() => {
      leaseGenerationRef.current += 1;
      hasLeaseRef.current = false;
      cacheReleaseRef.current?.();
      cacheReleaseRef.current = null;
      leaseReleaseRef.current = null;
      setFrameImages([]);
      setFrameIndex(0);
      setSize(null);
      setIsDecoding(false);
      setIsScrubbing(false);
    });
    setIsScrubbing(true);
  };

  useEffect(
    () => () => {
      leaseGenerationRef.current += 1;
      hasLeaseRef.current = false;
      cacheReleaseRef.current?.();
      leaseReleaseRef.current?.();
      cacheReleaseRef.current = null;
      leaseReleaseRef.current = null;
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    startTransition(() => setFrameImages([]));
    startTransition(() => setFrameIndex(0));
    startTransition(() => setSize(null));
    startTransition(() => setNaturalSize(null));
    startTransition(() => setFailed(false));
    startTransition(() => setIsDecoding(false));

    if (!isScrubbing) {
      return () => {
        cancelled = true;
      };
    }

    startTransition(() => setIsDecoding(true));
    const leaseGeneration = leaseGenerationRef.current;
    const cachedFrames = gifFrameCache.acquire(src);
    cacheReleaseRef.current = cachedFrames.release;
    cachedFrames.promise
      .then(({ images, width, height }) => {
        if (
          cancelled ||
          !hasLeaseRef.current ||
          leaseGeneration !== leaseGenerationRef.current
        ) {
          return;
        }

        if (images.length === 0) {
          throw new Error('GIF had no decodable frames');
        }
        if (images.length === 1) {
          releaseScrubber();
          return;
        }

        setSize({ width, height });
        setNaturalSize({ width, height });
        setFrameImages(images);
        setIsDecoding(false);
      })
      .catch((error: unknown) => {
        if (
          !cancelled &&
          hasLeaseRef.current &&
          leaseGeneration === leaseGenerationRef.current
        ) {
          console.warn('[MarkdownContent] Failed to decode GIF frames', error);
          setFailed(true);
          releaseScrubber();
        }
      });

    return () => {
      cancelled = true;
      if (leaseGeneration === leaseGenerationRef.current) {
        leaseGenerationRef.current += 1;
      }
      cachedFrames.release();
      if (cacheReleaseRef.current === cachedFrames.release) {
        cacheReleaseRef.current = null;
      }
    };
  }, [src, isScrubbing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const image = frameImages[frameIndex];
    const context = canvas?.getContext('2d');

    if (!canvas || !image || !context) {
      return;
    }

    context.putImageData(image, 0, 0);
  }, [frameImages, frameIndex]);

  if (!isScrubbing || failed || !size || frameImages.length <= 1) {
    return (
      <span className="my-2 mr-2 inline-block w-fit max-w-full align-top">
        <img
          src={src}
          alt={alt}
          className={clsx(
            'block max-w-full rounded',
            interactive && 'cursor-zoom-in',
            imageClassName,
          )}
          style={imageStyle}
          onLoad={(event) => {
            const image = event.currentTarget;
            if (image.naturalWidth && image.naturalHeight) {
              setNaturalSize({
                width: image.naturalWidth,
                height: image.naturalHeight,
              });
            }
          }}
          aria-label={interactive ? alt || 'Open image preview' : undefined}
          role={interactive ? 'button' : undefined}
          tabIndex={interactive ? 0 : undefined}
          onClick={
            interactive
              ? (event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen();
                }
              : undefined
          }
          onKeyDown={
            interactive
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpen();
                  }
                }
              : undefined
          }
        />
        <span className="mt-1.5 block">
          <span
            role="button"
            tabIndex={isDecoding ? undefined : 0}
            aria-disabled={isDecoding}
            className={clsx(
              'border-line-soft bg-bg-1/80 text-ink-2 hover:text-ink-0 hover:border-line inline-flex rounded-md border px-2 py-1 text-[10.5px] transition-colors',
              isDecoding && 'cursor-wait opacity-70',
            )}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              startScrubbing();
            }}
            onKeyDown={(event) => {
              if (!isDecoding && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                event.stopPropagation();
                startScrubbing();
              }
            }}
          >
            {isDecoding ? 'Loading frames...' : 'Scrub frames'}
          </span>
        </span>
      </span>
    );
  }

  return (
    <span
      className="my-2 mr-2 inline-block w-fit max-w-full align-top"
      style={getSizedFigureStyle(requestedSize)}
    >
      <canvas
        ref={canvasRef}
        width={size.width}
        height={size.height}
        className={clsx(
          'block max-w-full rounded',
          interactive && 'cursor-zoom-in',
          imageClassName,
        )}
        style={imageStyle}
        aria-label={interactive ? alt || 'Open image preview' : alt}
        role={interactive ? 'button' : 'img'}
        tabIndex={interactive ? 0 : undefined}
        onClick={
          interactive
            ? (event) => {
                event.preventDefault();
                event.stopPropagation();
                onOpen();
              }
            : undefined
        }
        onKeyDown={
          interactive
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen();
                }
              }
            : undefined
        }
      />
      <span className="border-line-soft bg-bg-1/80 mt-1.5 flex items-center gap-2 rounded-md border px-2 py-1.5 text-[10.5px]">
        <span className="text-ink-3 shrink-0 font-mono">
          {frameIndex + 1}/{frameImages.length}
        </span>
        <input
          type="range"
          min={0}
          max={frameImages.length - 1}
          value={frameIndex}
          aria-label="GIF frame"
          className="accent-acc h-1.5 min-w-32 flex-1"
          onChange={(event) => setFrameIndex(Number(event.target.value))}
        />
      </span>
    </span>
  );
}

/**
 * The markdown source of the segment currently being rendered, so the stable
 * table renderer can slice its own original text out of it for "copy as
 * markdown" without being re-created per render.
 */
const MarkdownSourceContext = React.createContext<string>('');

/** Stable `components.table` renderer — see the note at its use site. */
function MarkdownTableRenderer({
  children,
  node,
}: {
  children?: ReactNode;
  node?: { position?: { start: { offset?: number }; end: { offset?: number } } };
}) {
  const source = React.useContext(MarkdownSourceContext);
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  const markdown =
    typeof start === 'number' && typeof end === 'number'
      ? source.slice(start, end)
      : null;

  return <MarkdownTableBlock markdown={markdown}>{children}</MarkdownTableBlock>;
}

const TOOLBAR_BUTTON_CLASS =
  'border-line bg-bg-2 text-ink-2 hover:text-ink-0 hover:bg-bg-1 flex h-6 w-6 items-center justify-center rounded border transition-colors';

/**
 * Renders a markdown table with a hover toolbar (toggle column layout, copy as
 * raw markdown, expand into a full-width modal). `markdown` is the original
 * source slice for this table, or null when position info is unavailable.
 *
 * Layouts (both use CSS auto layout, so columns are always content-proportional
 * — they differ in how much room the table is allowed to claim):
 * - `fit` (default): `w-full`, so the table is capped at the container and
 *   columns divide it in proportion to content. A small 6rem floor per cell
 *   stops a short column from collapsing into a one-word ribbon.
 * - `wide`: `w-max`, so columns take the width their content wants (capped at
 *   26rem each) and the wrapper scrolls horizontally.
 *
 * Neither wrapper scrolls vertically — a nested vertical scroll container
 * would swallow the message stream's scroll whenever the pointer is over a
 * table. Tables grow to their full height and the page scrolls instead.
 */
function MarkdownTableBlock({
  children,
  markdown,
}: {
  children: ReactNode;
  markdown: string | null;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [layout, setLayout] = useState<'fit' | 'wide'>('fit');
  const commentableTarget = useCommentableTarget();
  const CommentableFragment = commentableTarget?.CommentableFragment;
  const inlineRef = useRef<HTMLDivElement>(null);

  // The modal renders the same cells as the inline table, so their text is
  // identical — offsets measured in the modal only need shifting by where the
  // inline table starts within the message for comments to line up in both.
  // Must stay referentially stable: it feeds the wrapper's effect deps.
  const getCharOffsetBase = useCallback(() => {
    const inlineTable = inlineRef.current;
    const outerContent = inlineTable?.closest(
      `[${COMMENTABLE_CONTENT_ATTRIBUTE}]`,
    );
    if (!outerContent || !inlineTable) return 0;
    const offset = getNodeCharOffset(outerContent, inlineTable);
    return offset >= 0 ? offset : 0;
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const handleCopy = useCallback(() => {
    if (!markdown) return;
    void navigator.clipboard
      .writeText(markdown)
      .then(() => setCopied(true))
      .catch((error) => {
        // Denied permission or an unfocused document — leave the icon alone
        // rather than falsely confirming a copy that never happened.
        console.error('[MarkdownTable] Failed to copy table markdown', error);
      });
  }, [markdown]);

  const renderTable = () => (
    <div
      className={clsx(
        // Horizontal scroll only — a vertical scroll container here would trap
        // the message stream's scroll when the pointer is over a table.
        'border-line overflow-x-auto rounded-lg border',
        // Fit mode relaxes the cell width band: the max cap would force
        // overflow, and a 10rem floor is too wide to divide a narrow pane
        // between 5+ columns. 6rem is still enough for ~2 words per line.
        layout === 'fit' &&
          '[&_td]:max-w-none [&_td]:min-w-[6rem] [&_th]:max-w-none [&_th]:min-w-[6rem]',
      )}
    >
      <table
        className={clsx(
          'border-collapse text-left',
          // Auto layout in both modes — only the available width differs.
          layout === 'fit' ? 'w-full' : 'w-max min-w-full',
        )}
      >
        {children}
      </table>
    </div>
  );

  const renderToolbar = ({ includeExpand }: { includeExpand: boolean }) => (
    <>
      <button
        type="button"
        onClick={() =>
          setLayout((current) => (current === 'fit' ? 'wide' : 'fit'))
        }
        title={
          layout === 'fit'
            ? 'Widen columns to fit content'
            : 'Shrink table to fit the width'
        }
        aria-label="Toggle table column width"
        aria-pressed={layout === 'wide'}
        className={TOOLBAR_BUTTON_CLASS}
      >
        {layout === 'fit' ? (
          <MoveHorizontal className="h-3 w-3" />
        ) : (
          <Columns3 className="h-3 w-3" />
        )}
      </button>
      {markdown && (
        <button
          type="button"
          onClick={handleCopy}
          title="Copy table as markdown"
          aria-label="Copy table as markdown"
          className={TOOLBAR_BUTTON_CLASS}
        >
          {copied ? (
            <Check className="h-3 w-3 text-green-500" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
        </button>
      )}
      {includeExpand && (
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          title="Expand table"
          aria-label="Expand table"
          className={TOOLBAR_BUTTON_CLASS}
        >
          <Maximize2 className="h-3 w-3" />
        </button>
      )}
    </>
  );

  const modalBody = (
    <div
      className={clsx(
        'jc-markdown text-ink-1 text-[12.5px] leading-[1.66]',
        // Extra horizontal room in the modal, but only in wide mode — fit
        // mode relies on the cells having no width cap at all.
        layout === 'wide' && '[&_td]:max-w-[44rem] [&_th]:max-w-[44rem]',
      )}
    >
      <div className="mb-2 flex justify-end gap-1">
        {renderToolbar({ includeExpand: false })}
      </div>
      {renderTable()}
    </div>
  );

  return (
    <>
      <div className="group/table relative mb-3" ref={inlineRef}>
        <div className="pointer-events-none absolute top-1 right-1 z-20 flex gap-1 opacity-0 transition-opacity group-hover/table:pointer-events-auto group-hover/table:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
          {renderToolbar({ includeExpand: true })}
        </div>
        {renderTable()}
      </div>

      {/* Scoped so this modal never enters global arbitration: MarkdownContent
          also renders inside other modals (e.g. the prompt-group diff modal),
          and registering at the default priority would steal ownership and
          unmount the parent — which unmounts this modal along with it. */}
      <ModalArbitrationScope>
      <Modal
        isOpen={isExpanded}
        onClose={() => setIsExpanded(false)}
        size="xl"
        title="Table"
        contentClassName="min-h-0 overflow-auto p-4"
        panelClassName="w-[95vw] max-w-[95vw]! h-[85vh]"
      >
        {/* Inside a portal the stream's selection listeners can't see us
            (they're DOM-`contains` scoped), so mount a commentable layer of
            our own against the same message entry. */}
        {CommentableFragment ? (
          <CommentableFragment charOffsetBase={getCharOffsetBase}>
            {modalBody}
          </CommentableFragment>
        ) : (
          modalBody
        )}
      </Modal>
      </ModalArbitrationScope>
    </>
  );
}

export function MarkdownContent({
  content,
  onFilePathClick,
  onTextPathClick = onFilePathClick,
  imageClassName,
  enableImageModal,
  imagePresentation = 'inline',
  allowBlobImages = false,
  truncateToChars,
  extractedContent,
  renderMermaid = false,
  linkInlineUrls = false,
  localPathRoot: localPathRootProp,
  resolveLocalPath: resolveLocalPathProp,
}: {
  content: string;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
  /**
   * Handles paths found in plain text (`see src/foo.ts`) when they resolve
   * differently from markdown links. Defaults to `onFilePathClick`.
   */
  onTextPathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
  imageClassName?: string;
  /**
   * Click an image to preview it. By default every image is clickable except
   * those inside a link, which follow the link; `true` includes those too.
   */
  enableImageModal?: boolean;
  imagePresentation?: 'inline' | 'footer-thumbnails';
  allowBlobImages?: boolean;
  truncateToChars?: number;
  extractedContent?: ExtractedMarkdownContent;
  renderMermaid?: boolean;
  linkInlineUrls?: boolean;
  /**
   * Root for resolving relative image/PDF paths. Defaults to the enclosing
   * `LocalPathRootProvider` (the task worktree inside a message stream).
   */
  localPathRoot?: string | null;
  /** Overrides `localPathRoot` resolution. Must be referentially stable. */
  resolveLocalPath?: ResolveLocalPath;
}) {
  const inheritedLocalPathRoot = useLocalPathRoot();
  const localPathRoot = localPathRootProp ?? inheritedLocalPathRoot;
  const resolveLocalPath = useMemo<ResolveLocalPath>(
    () =>
      resolveLocalPathProp ??
      ((path) => toAbsoluteLocalPath({ path, localPathRoot })),
    [resolveLocalPathProp, localPathRoot],
  );
  // Images load without a click, so only content with a local root (agent
  // messages, previewed files) may read from disk. Remote content (PR comments,
  // work items, registry skills) has none.
  const allowLocalImages = !!(resolveLocalPathProp ?? localPathRoot);
  const [selectedImage, setSelectedImage] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  // Callers often pass a fresh handler each render; route through a ref so
  // the memoized markdown components below stay stable.
  const onFilePathClickRef = useRef(onFilePathClick);
  useEffect(() => {
    onFilePathClickRef.current = onFilePathClick;
  }, [onFilePathClick]);
  const onTextPathClickRef = useRef(onTextPathClick);
  useEffect(() => {
    onTextPathClickRef.current = onTextPathClick;
  }, [onTextPathClick]);
  const hasTextPathHandler = !!onTextPathClick;
  const stableOnTextPathClick = useMemo(
    () =>
      hasTextPathHandler
        ? (filePath: string, lineStart?: number, lineEnd?: number) =>
            onTextPathClickRef.current?.(filePath, lineStart, lineEnd)
        : undefined,
    [hasTextPathHandler],
  );
  const hasFilePreview = !!onFilePathClick;
  const stableOnFilePathClick = useMemo(
    () =>
      hasFilePreview
        ? (filePath: string, lineStart?: number, lineEnd?: number) =>
            onFilePathClickRef.current?.(filePath, lineStart, lineEnd)
        : undefined,
    [hasFilePreview],
  );
  const linkContextValue = useMemo<MarkdownLinkContextValue>(
    () => ({
      onFilePathClick: stableOnFilePathClick,
      resolveLocalPath,
      onImageOpen: setSelectedImage,
    }),
    [stableOnFilePathClick, resolveLocalPath],
  );
  const normalizedContent = useMemo(
    () => normalizeMarkdownContent(content),
    [content],
  );
  const normalizedExtractedContent = useMemo(
    () =>
      extractedContent
        ? {
            ...extractedContent,
            contentWithoutImages: normalizeMarkdownContent(
              extractedContent.contentWithoutImages,
            ),
          }
        : null,
    [extractedContent],
  );
  const resolvedExtractedContent = useMemo(
    () =>
      normalizedExtractedContent ??
      (imagePresentation === 'footer-thumbnails'
        ? extractImagesFromMarkdown(normalizedContent)
        : { contentWithoutImages: normalizedContent, images: [] }),
    [normalizedContent, normalizedExtractedContent, imagePresentation],
  );
  const renderedContent = useMemo(() => {
    if (
      !truncateToChars ||
      resolvedExtractedContent.contentWithoutImages.length <= truncateToChars
    ) {
      return resolvedExtractedContent.contentWithoutImages;
    }

    return resolvedExtractedContent.contentWithoutImages
      .slice(0, truncateToChars)
      .trimEnd();
  }, [resolvedExtractedContent.contentWithoutImages, truncateToChars]);
  const renderedSegments = useMemo(
    () => splitPromptXmlSegments(renderedContent),
    [renderedContent],
  );
  const footerImages = useMemo(
    () =>
      resolvedExtractedContent.images.filter((image) =>
        (allowLocalImages && isLocalImageFileUrl(image.src)) ||
        sanitizeMarkdownUrl(image.src, { allowBlob: allowBlobImages }),
      ),
    [allowBlobImages, allowLocalImages, resolvedExtractedContent.images],
  );
  // Memoized so streaming re-renders don't hand ReactMarkdown new component
  // types, which would remount every paragraph/link (and reset hover state).
  const markdownComponents = useMemo<
    NonNullable<React.ComponentProps<typeof ReactMarkdown>['components']>
  >(
    () => ({
    p: ({ children }) => {
      const hasLabel = startsWithSectionLabel(children);
      const renderedChildren = hasLabel
        ? promoteSectionLabel(children)
        : children;

      return (
        <p
          className={clsx(
            'mb-[13px] text-pretty whitespace-pre-line last:mb-0',
            hasLabel && 'mt-[22px] first:mt-0',
          )}
        >
          {typeof renderedChildren === 'string' ? (
            <TextWithFilePaths
              text={renderedChildren}
              onFilePathClick={stableOnTextPathClick}
            />
          ) : (
            renderedChildren
          )}
        </p>
      );
    },
    code: ({ className, children, ...props }) => {
      const matchLang = /language-(\w+)/.exec(className || '');
      const isInline =
        !matchLang &&
        (typeof children !== 'string' || !children.includes('\n'));

      if (isInline) {
        if (typeof children === 'string') {
          if (
            linkInlineUrls &&
            /^https?:\/\/\S+$/i.test(children) &&
            URL.canParse(children)
          ) {
            return <MarkdownUrlChip url={children} showFullUrl />;
          }

          const imagePath = getInlineImagePath({
            text: children,
            resolveLocalPath,
          });
          if (imagePath) {
            return (
              <InlineImagePathCode
                path={imagePath}
                label={children}
                onImageOpen={setSelectedImage}
              />
            );
          }
        }

        return (
          <code
            className={INLINE_CODE_CLASS_NAME}
            {...props}
          >
            {children}
          </code>
        );
      }

      const code = String(children).replace(/\n$/, '');
      if (renderMermaid && matchLang?.[1].toLowerCase() === 'mermaid') {
        return (
          <MermaidDiagram
            source={code}
            className="border-line bg-surface-0 overflow-x-auto rounded-sm border p-3 text-center [&_svg]:mx-auto [&_svg]:max-w-full"
          />
        );
      }

      return (
        <CodeBlock
          language={matchLang ? matchLang[1] : 'text'}
          code={code}
        />
      );
    },
    pre: ({ children }) => <>{children}</>,
    a: MarkdownLink,
    ul: ({ children }) => (
      <ul className="jc-markdown-ul mb-3 list-none space-y-1.5 pl-0">
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="jc-markdown-ol mb-3 list-none space-y-1.5 pl-0">
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li className="jc-markdown-li relative ml-0 leading-[1.6] [&>*:first-child]:inline [&>ol]:mt-1.5 [&>ul]:mt-1.5">
        {children}
      </li>
    ),
    h1: ({ children }) => (
      <h1 className="border-line text-acc-ink mb-3.5 border-b pb-2.5 text-lg leading-[1.3] font-semibold tracking-[-0.015em]">
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="border-line-soft text-acc-ink mt-[26px] mb-2.5 border-b pb-2 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em]">
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="text-acc-ink mt-5 mb-2 text-[12.5px] leading-[1.3] font-semibold tracking-[0.7px] uppercase">
        {children}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="text-ink-0 mt-4 mb-1.5 text-[13px] leading-[1.3] font-semibold tracking-[-0.015em]">
        {children}
      </h4>
    ),
    strong: ({ children }) => (
      <strong className="text-ink-0 font-semibold">
        {children}
      </strong>
    ),
    blockquote: ({ children }) => {
      const calloutKind = getCalloutKind(children);
      const isWarning = calloutKind === 'warning';

      return (
        <blockquote
          className={clsx(
            'mb-4 rounded-lg border border-l-2 px-3.5 py-3 not-italic',
            isWarning
              ? 'bg-status-run-soft border-status-run/40'
              : 'bg-acc-soft border-acc-line',
          )}
        >
          {calloutKind && (
            <span
              className={clsx(
                'mb-1.5 inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.7px] uppercase',
                isWarning ? 'text-status-run' : 'text-acc-ink',
              )}
            >
              <span
                className={clsx(
                  'text-bg-0 flex h-3.5 w-3.5 items-center justify-center rounded-full font-serif text-[9px] font-black italic',
                  isWarning ? 'bg-status-run' : 'bg-acc',
                )}
              >
                i
              </span>
              {isWarning ? 'Warning' : 'Note'}
            </span>
          )}
          <div className="text-ink-2 [&_strong]:text-acc-ink text-[12.5px] leading-[1.6] [&_p]:mb-0 [&_p+p]:mt-2">
            {children}
          </div>
        </blockquote>
      );
    },
    // Must be a stable module-level reference: react-markdown uses
    // these as element types, so an inline arrow would get a new
    // identity every render and remount the table — wiping the
    // layout toggle and closing the modal mid-stream.
    table: MarkdownTableRenderer,
    th: ({ children }) => (
      // No `sticky top-0`: `overflow-x-auto` computes overflow-y to
      // `auto` too, making the wrapper a scrollport with zero
      // vertical travel, so a sticky header would never move.
      <th className="border-line-soft bg-bg-2 text-ink-0 min-w-[10rem] max-w-[26rem] border px-3 py-2 text-left align-bottom font-semibold">
        {children}
      </th>
    ),
    tr: ({ children }) => (
      <tr className="even:bg-bg-1/40 hover:bg-bg-2/60 transition-colors">
        {children}
      </tr>
    ),
    td: ({ children }) => (
      <td className="border-line-soft min-w-[10rem] max-w-[26rem] border px-3 py-2 align-top leading-[1.6] break-words [&_code]:break-all [&_code]:whitespace-pre-wrap">
        {children}
      </td>
    ),
    hr: () => <hr className="border-line my-[22px]" />,
    img: ({ src, alt, title, style, ...props }) => {
      if (imagePresentation === 'footer-thumbnails') {
        return null;
      }

      // Don't render if src is empty or undefined
      if (!src) {
        console.log(
          '[MarkdownContent] Skipping img with empty src',
        );
        return null;
      }

      const resolvedAlt = alt || '';
      const requestedSize = getMarkdownImageSizeFromTitle(title);
      const renderedTitle = requestedSize ? undefined : title;

      const renderImage = (imageSrc: string) => (
        <InsideLinkContext.Consumer>
          {(insideLink) => {
            const interactive = enableImageModal ?? !insideLink;
            return isGifSource(imageSrc) ? (
          <GifFrameScrubber
            src={imageSrc}
            alt={resolvedAlt}
            imageClassName={imageClassName}
            interactive={interactive}
            requestedSize={requestedSize}
            onOpen={() =>
              setSelectedImage({ src: imageSrc, alt: resolvedAlt })
            }
          />
        ) : (
        <MarkdownImage
          src={imageSrc}
          alt={resolvedAlt}
          title={renderedTitle}
          imageClassName={imageClassName}
          interactive={interactive}
          requestedSize={requestedSize}
          style={style}
          onOpen={() => setSelectedImage({ src: imageSrc, alt: resolvedAlt })}
          {...props}
        />
            );
          }}
        </InsideLinkContext.Consumer>
      );

      const localPath = allowLocalImages
        ? getLocalImagePath({ src, resolveLocalPath })
        : null;
      return localPath ? (
        <LocalMarkdownImage key={localPath} path={localPath} fallbackSrc={src}>
          {renderImage}
        </LocalMarkdownImage>
      ) : (
        renderImage(src)
      );
    },
    }),
    [
      stableOnTextPathClick,
      imageClassName,
      imagePresentation,
      enableImageModal,
      allowLocalImages,
      linkInlineUrls,
      resolveLocalPath,
      renderMermaid,
    ],
  );
  return (
    <>
      <div className="jc-markdown text-ink-1 w-fit max-w-full min-w-0 text-[12.5px] leading-[1.66] break-words">
        {renderedSegments.map((segment, segmentIndex) =>
          segment.type === 'prompt-xml' ? (
            <PromptXmlBlock
              key={segmentIndex}
              code={segment.content}
              tag={segment.tag}
              onFilePathClick={onTextPathClick}
            />
          ) : (
            <MarkdownSourceContext.Provider
              key={segmentIndex}
              value={segment.content}
            >
            <MarkdownLinkContext.Provider value={linkContextValue}>
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              urlTransform={(url, key, node) =>
                customUrlTransform(
                  url,
                  key,
                  node,
                  allowBlobImages,
                  allowLocalImages,
                )
              }
              components={markdownComponents}
            >
              {segment.content}
            </ReactMarkdown>
            </MarkdownLinkContext.Provider>
            </MarkdownSourceContext.Provider>
          ),
        )}
      </div>

      {imagePresentation === 'footer-thumbnails' && footerImages.length > 0 && (
        <div className="border-glass-border mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5">
          {footerImages.map((image, index) => {
            const renderThumbnail = (src: string) => (
              <button
                key={`${image.src}-${index}`}
                type="button"
                className="group/thumb border-glass-border bg-bg-1 hover:border-glass-border-strong relative h-12 w-12 shrink-0 overflow-hidden rounded border transition-colors"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setSelectedImage({ src, alt: image.alt });
                }}
                aria-label={image.alt || `Open image ${index + 1}`}
              >
                <img
                  src={src}
                  alt={image.alt}
                  className="h-full w-full object-cover"
                />
              </button>
            );
            const localPath = allowLocalImages
              ? getLocalImagePath({ src: image.src, resolveLocalPath })
              : null;
            return localPath ? (
              <LocalMarkdownImage
                key={`${localPath}-${index}`}
                path={localPath}
                fallbackSrc={image.src}
              >
                {renderThumbnail}
              </LocalMarkdownImage>
            ) : (
              renderThumbnail(image.src)
            );
          })}
        </div>
      )}

      {selectedImage && (
        // Scoped like the table modal: must not unmount a parent modal.
        <ModalArbitrationScope>
          <ImagePreviewModal
            imageUrl={selectedImage.src}
            title={selectedImage.alt || 'Image preview'}
            onClose={() => setSelectedImage(null)}
          />
        </ModalArbitrationScope>
      )}
    </>
  );
}
