import clsx from 'clsx';
import { ExternalLink, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { highlightToHtml, resolveLanguage } from '@/lib/syntax-highlight';
import { IconButton } from '@/common/ui/icon-button';
import { JsonViewer } from '@/common/ui/json-viewer';
import { Separator } from '@/common/ui/separator';
import { MarkdownContent } from '@/features/agent/ui-markdown-content';
import { SpreadsheetViewer } from '@/features/common/ui-spreadsheet-viewer';
import { useHorizontalResize } from '@/hooks/use-horizontal-resize';
import { useSpreadsheetFile } from '@/hooks/use-spreadsheet-file';
import { useFilePreviewPaneWidth } from '@/stores/navigation';

import { getPreviewKind, hasRawToggle, type PreviewKind } from './utils-preview-kind';
import { resolvePathFromFile } from './utils-resolve-path';

// Code rows are `leading-5` (20px) inside `py-3` (12px) padding; the line
// highlight overlay positions itself from these.
const CODE_LINE_HEIGHT_PX = 20;
const CODE_PADDING_TOP_PX = 12;

const TRANSPARENCY_GRID_STYLE = {
  backgroundColor: '#f8fafc',
  backgroundImage:
    'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
  backgroundSize: '16px 16px',
};

export function FilePreviewPane({
  filePath,
  projectPath,
  lineStart,
  lineEnd,
  onOpenFile,
  onClose,
}: {
  filePath: string;
  projectPath: string;
  lineStart?: number;
  lineEnd?: number;
  /** Opens a file linked from the previewed markdown. */
  onOpenFile: (filePath: string, lineStart?: number, lineEnd?: number) => void;
  onClose: () => void;
}) {
  const fullPath = filePath.startsWith('/')
    ? filePath
    : `${projectPath}/${filePath}`;
  const kind = getPreviewKind(fullPath);
  const canToggleRaw = hasRawToggle(kind);

  // A line reference only makes sense on the source, so open raw then.
  const [showRaw, setShowRaw] = useState(lineStart !== undefined);
  const [prevKey, setPrevKey] = useState(`${fullPath}:${lineStart}`);
  if (prevKey !== `${fullPath}:${lineStart}`) {
    setPrevKey(`${fullPath}:${lineStart}`);
    setShowRaw(lineStart !== undefined);
  }

  const { width, setWidth, minWidth, maxWidth } = useFilePreviewPaneWidth();
  const { isDragging, handleMouseDown } = useHorizontalResize({
    initialWidth: width,
    minWidth,
    maxWidth,
    maxWidthFraction: 0.7,
    direction: 'left',
    onWidthChange: setWidth,
  });

  return (
    <div
      style={{ width }}
      className={clsx(
        'panel-edge-shadow bg-bg-0 relative flex h-full shrink-0 flex-col',
        isDragging && 'select-none',
      )}
    >
      <div
        onMouseDown={handleMouseDown}
        className={clsx(
          'hover:bg-acc/50 absolute top-0 left-0 z-10 h-full w-1 cursor-col-resize transition-colors',
          isDragging && 'bg-acc/50',
        )}
      />

      {/* Header */}
      <div className="flex min-h-[44px] items-center gap-2 px-4 py-2">
        <div className="min-w-0 flex-1">
          <div
            className="text-ink-1 truncate text-xs font-medium"
            title={fullPath}
          >
            {filePath}
          </div>
          {lineStart && (
            <div className="text-ink-3 text-[11px]">
              Line {lineStart}
              {lineEnd && lineEnd !== lineStart && `-${lineEnd}`}
            </div>
          )}
        </div>
        {canToggleRaw && (
          <div className="bg-glass-light flex shrink-0 rounded-md p-0.5 text-[11px]">
            {(['Preview', 'Raw'] as const).map((label) => {
              const active = (label === 'Raw') === showRaw;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => setShowRaw(label === 'Raw')}
                  className={clsx(
                    'rounded px-2 py-0.5 transition-colors',
                    active
                      ? 'bg-glass-strong text-ink-1'
                      : 'text-ink-3 hover:text-ink-1',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
        <IconButton
          onClick={() => void api.shell.openInEditor(fullPath, projectPath)}
          size="sm"
          icon={<ExternalLink />}
          tooltip="Open in editor"
        />
        <IconButton onClick={onClose} size="sm" icon={<X />} tooltip="Close" />
      </div>
      <Separator />

      {/* Content */}
      <div
        key={fullPath}
        className="flex min-h-0 flex-1 flex-col overflow-auto"
      >
        <FilePreviewContent
          fullPath={fullPath}
          projectPath={projectPath}
          kind={kind}
          showRaw={canToggleRaw && showRaw}
          lineStart={lineStart}
          lineEnd={lineEnd}
          onOpenFile={onOpenFile}
        />
      </div>
    </div>
  );
}

/**
 * Paths mentioned in prose (`see src/foo.ts`) are usually written from the
 * project root, unlike markdown links, which are relative to their file.
 */
async function resolveTextPath({
  path,
  projectPath,
  resolveFromFile,
}: {
  path: string;
  projectPath: string;
  resolveFromFile: (path: string) => string | null;
}): Promise<string | null> {
  const fromFile = resolveFromFile(path);
  if (/^(?:\/|\.\.?\/)/.test(path)) return fromFile;
  const fromRoot = `${projectPath}/${path}`;
  const exists = async (target: string) =>
    (await api.fs.getFileSize(target).catch(() => null)) !== null;
  if (fromFile && !(await exists(fromRoot)) && (await exists(fromFile))) {
    return fromFile;
  }
  return fromRoot;
}

function FilePreviewContent({
  fullPath,
  projectPath,
  kind,
  showRaw,
  lineStart,
  lineEnd,
  onOpenFile,
}: {
  fullPath: string;
  projectPath: string;
  kind: PreviewKind;
  showRaw: boolean;
  lineStart?: number;
  lineEnd?: number;
  onOpenFile: (filePath: string, lineStart?: number, lineEnd?: number) => void;
}) {
  const resolveLocalPath = useCallback(
    (path: string) => resolvePathFromFile({ fromFile: fullPath, path }),
    [fullPath],
  );
  const spreadsheet = useSpreadsheetFile(fullPath);
  const needsText = kind !== 'image' && kind !== 'spreadsheet';
  const needsImage = kind === 'image' || kind === 'svg';

  // Own query keys: the file explorer and review view cache `file-content` and
  // `image-content` forever, so sharing them would pin what we read here.
  const text = useQuery({
    queryKey: ['file-preview-content', fullPath],
    queryFn: () => api.fs.readFile(fullPath),
    enabled: needsText,
    refetchOnWindowFocus: false,
  });
  const image = useQuery({
    queryKey: ['file-preview-image', fullPath],
    queryFn: () => api.fs.readImageAsDataUrl(fullPath),
    enabled: needsImage,
    refetchOnWindowFocus: false,
  });

  if (kind === 'spreadsheet') {
    if (spreadsheet.isLoading) return <Status>Loading...</Status>;
    if (!spreadsheet.base64) {
      return <Status error>Unable to read spreadsheet</Status>;
    }
    return (
      <SpreadsheetViewer
        newBase64={spreadsheet.base64}
        className="min-h-0 flex-1"
      />
    );
  }

  if (kind === 'image' || (kind === 'svg' && !showRaw)) {
    if (image.isLoading) return <Status>Loading...</Status>;
    if (!image.data) return <Status error>Unable to read image</Status>;
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div
          className="overflow-hidden rounded-md"
          style={TRANSPARENCY_GRID_STYLE}
        >
          <img
            src={image.data}
            alt={fullPath.split('/').pop() ?? 'Image'}
            className="max-h-[70vh] max-w-full object-contain"
          />
        </div>
      </div>
    );
  }

  if (text.isLoading) return <Status>Loading...</Status>;
  if (text.error) {
    return <Status error>{text.error.message || 'Failed to read file'}</Status>;
  }
  if (!text.data) return <Status error>File not found</Status>;

  const { content, language } = text.data;

  if (kind === 'markdown' && !showRaw) {
    return (
      <div className="px-5 py-4 text-sm">
        <MarkdownContent
          content={content}
          renderMermaid
          enableImageModal
          resolveLocalPath={resolveLocalPath}
          onFilePathClick={(path, start, end) => {
            const target = resolveLocalPath(path);
            if (target) onOpenFile(target, start, end);
          }}
          onTextPathClick={async (path, start, end) => {
            const target = await resolveTextPath({
              path,
              projectPath,
              resolveFromFile: resolveLocalPath,
            });
            if (target) onOpenFile(target, start, end);
          }}
        />
      </div>
    );
  }

  if (kind === 'json' && !showRaw) {
    return <JsonPreview content={content} language={language} />;
  }

  return (
    <CodeView
      content={content}
      language={language}
      lineStart={lineStart}
      lineEnd={lineEnd}
    />
  );
}

function JsonPreview({
  content,
  language,
}: {
  content: string;
  language: string;
}) {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(content) as unknown };
    } catch {
      return { ok: false as const };
    }
  }, [content]);

  // Invalid JSON (e.g. JSONC with comments) falls back to the source view.
  if (!parsed.ok) return <CodeView content={content} language={language} />;
  return (
    <div className="px-4 py-3">
      <JsonViewer value={parsed.value} />
    </div>
  );
}

function CodeView({
  content,
  language,
  lineStart,
  lineEnd,
}: {
  content: string;
  language: string;
  lineStart?: number;
  lineEnd?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const html = useMemo(
    () => highlightToHtml(content, resolveLanguage(language)),
    [content, language],
  );
  const lineCount = useMemo(() => content.split('\n').length, [content]);

  useEffect(() => {
    if (!lineStart) return;
    containerRef.current
      ?.querySelector<HTMLElement>(`[data-line="${lineStart}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [html, lineStart]);

  return (
    <div ref={containerRef} className="relative font-mono text-xs leading-5">
      {/* Line numbers */}
      <div className="border-glass-border bg-bg-0 text-ink-4 absolute top-0 left-0 flex min-w-10 flex-col border-r px-2 py-3 text-right text-[11px] select-none">
        {Array.from({ length: lineCount }, (_, index) => {
          const lineNum = index + 1;
          const isHighlighted =
            lineStart !== undefined &&
            lineNum >= lineStart &&
            lineNum <= (lineEnd ?? lineStart);
          return (
            <div
              key={lineNum}
              data-line={lineNum}
              className={clsx(
                'leading-5',
                isHighlighted && 'bg-yellow-900/30 text-yellow-400',
              )}
            >
              {lineNum}
            </div>
          );
        })}
      </div>
      <pre
        className="overflow-x-auto bg-transparent py-3 pr-3 leading-5"
        style={{ paddingLeft: `calc(${String(lineCount).length}ch + 1.75rem)` }}
      >
        <code className="block" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
      {lineStart && (
        <div
          className="pointer-events-none absolute right-0 left-0 bg-yellow-500/10"
          style={{
            top: `${(lineStart - 1) * CODE_LINE_HEIGHT_PX + CODE_PADDING_TOP_PX}px`,
            height: `${((lineEnd ?? lineStart) - lineStart + 1) * CODE_LINE_HEIGHT_PX}px`,
          }}
        />
      )}
    </div>
  );
}

function Status({
  children,
  error = false,
}: {
  children: React.ReactNode;
  error?: boolean;
}) {
  return (
    <div
      className={clsx(
        'flex flex-1 items-center justify-center text-sm',
        error ? 'text-status-fail' : 'text-ink-3',
      )}
    >
      {children}
    </div>
  );
}
