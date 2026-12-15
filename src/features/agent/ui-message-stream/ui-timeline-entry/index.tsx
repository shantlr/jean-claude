import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  File,
  Loader2,
  PackageOpen,
} from 'lucide-react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { memo, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';


import type {
  NormalizedEntry,
  NormalizedToolUse,
  ToolUseByName,
} from '@shared/normalized-message-v2';
import { formatDuration } from '@/lib/time';
import { formatNumber } from '@/lib/number';
import type { TodoItem } from '@shared/agent-types';



import {
  computeDiff,
  parseUnifiedPatchToStrings,
} from '../../ui-diff-view/diff-utils';
import {
  DEFAULT_LANGUAGE,
  getLanguageFromPath,
  tokenizeLines,
} from '@/lib/syntax-highlight';
import { CommentableTextEntry } from '../ui-commentable-text-entry';
import { MarkdownContent } from '../../ui-markdown-content';
import { MergeResolutionEntry } from '../ui-merge-resolution-entry';
import { TodoListEntry } from '../ui-todo-list-entry';



import { getToolSummary } from './tool-summary';

// Parse line-numbered content (e.g., "     1->import..." format from Read tool)
// Optionally apply syntax highlighting if filePath is provided
function LineNumberedContent({
  content,
  filePath,
}: {
  content: string;
  filePath?: string;
}) {
  // Check if content has line numbers (format: spaces + number + arrow)
  const lineNumberPattern = /^(\s*\d+)\u2192(.*)$/;
  const lines = content.split('\n');
  const hasLineNumbers = lines.length > 0 && lineNumberPattern.test(lines[0]);

  // Parse lines into line number and content
  const parsedLines = hasLineNumbers
    ? lines.map((line) => {
        const match = line.match(lineNumberPattern);
        if (match) {
          return { lineNum: match[1], content: match[2] };
        }
        return { lineNum: '', content: line };
      })
    : null;

  // Extract raw code for syntax highlighting (join parsed content lines)
  const rawCode = parsedLines
    ? parsedLines.map((l) => l.content).join('\n')
    : content;

  // Get language from file path for syntax highlighting
  const language = filePath ? getLanguageFromPath(filePath) : DEFAULT_LANGUAGE;

  // Skip highlighting entirely for plain text so we render raw content.
  // No useMemo needed: the React Compiler hoists this call into a cache guard
  // keyed on `content` and `filePath` (verified in the compiler output), which
  // is equivalent. Don't rely on tokenizeLines' own cache for this — it skips
  // inputs over MAX_CACHEABLE_ENTRY_CHARS.
  const tokens =
    language === DEFAULT_LANGUAGE ? null : tokenizeLines(rawCode, language);

  // Render content without line numbers
  if (!hasLineNumbers || !parsedLines) {
    return (
      <div className="relative">
        <pre className="text-ink-1 overflow-auto rounded bg-black/30 p-2 whitespace-pre-wrap">
          {content}
        </pre>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="overflow-auto rounded bg-black/30 p-2 font-mono text-xs">
        <table className="w-full border-collapse">
          <tbody>
            {parsedLines.map((line, i) => {
              const lineTokens = tokens?.[i];
              return (
                <tr key={i}>
                  <td className="text-ink-4 pr-3 text-right align-top select-none">
                    {line.lineNum}
                  </td>
                  <td className="whitespace-pre-wrap">
                    {lineTokens ? (
                      lineTokens.map((token, j) => (
                        <span key={j} style={{ color: token.color }}>
                          {token.content}
                        </span>
                      ))
                    ) : (
                      <span className="text-ink-1">{line.content}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatToolInput(toolUse: NormalizedToolUse): string {
  switch (toolUse.name) {
    case 'bash':
      return (toolUse as ToolUseByName<'bash'>).input.command;
    case 'read':
      return (toolUse as ToolUseByName<'read'>).input.filePath;
    case 'write': {
      const w = toolUse as ToolUseByName<'write'>;
      return `${w.input.filePath}\n${w.input.value}`;
    }
    case 'edit': {
      const e = toolUse as ToolUseByName<'edit'>;
      return `${e.input.filePath}\n-${e.input.oldString}\n+${e.input.newString}`;
    }
    case 'grep':
      return (toolUse as ToolUseByName<'grep'>).input.pattern;
    case 'glob':
      return (toolUse as ToolUseByName<'glob'>).input.pattern;
    case 'web-search':
      return (toolUse as ToolUseByName<'web-search'>).input.query;
    case 'web-fetch':
      return (toolUse as ToolUseByName<'web-fetch'>).input.url;
    case 'mcp':
      return JSON.stringify((toolUse as ToolUseByName<'mcp'>).input, null, 2);
    default: {
      const input = toolUse.input;
      if (input && typeof input === 'object') {
        return JSON.stringify(input, null, 2);
      }
      return String(input ?? '');
    }
  }
}

function formatToolResult(toolUse: NormalizedToolUse): string {
  const result = toolUse.result;
  if (result === undefined || result === null) return '';
  if (typeof result === 'string') return result;
  if (typeof result === 'object') {
    // Extract content string from bash results instead of showing raw JSON
    if (
      toolUse.name === 'bash' &&
      'content' in result &&
      typeof (result as Record<string, unknown>).content === 'string'
    ) {
      return (result as { content: string }).content;
    }
    return JSON.stringify(result, null, 2);
  }
  return String(result);
}

type EntryType = 'user' | 'tool' | 'text' | 'thinking' | 'result' | 'system';

function TodoUpdateEntry({
  oldTodos,
  newTodos,
}: {
  oldTodos: TodoItem[];
  newTodos: TodoItem[];
}) {
  return <TodoListEntry oldTodos={oldTodos} newTodos={newTodos} />;
}

function FileEditedEntry({
  filePath,
  onFilePathClick,
}: {
  filePath: string;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
}) {
  return (
    <DotEntry
      type="system"
      summary={`Edited ${filePath}`}
      persistentContent={
        <button
          type="button"
          className="text-ink-2 hover:text-ink-1 mt-1 flex items-center gap-1 text-xs"
          onClick={(e) => {
            e.stopPropagation();
            onFilePathClick?.(filePath);
          }}
        >
          <File className="h-3 w-3 shrink-0" />
          <span className="truncate">{filePath}</span>
        </button>
      }
    />
  );
}

// Single dot entry component
function DotEntry({
  type,
  isError,
  isPending,
  summary,
  metadata,
  expandedContent,
  persistentContent,
  codeStyle = 'default',
  defaultExpanded = false,
}: {
  type: EntryType;
  isError?: boolean;
  isPending?: boolean;
  summary: string;
  metadata?: string;
  expandedContent?: ReactNode;
  persistentContent?: ReactNode;
  codeStyle?: CodeStyle;
  defaultExpanded?: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const hasExpandedContent = !!expandedContent;
  const handleClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!hasExpandedContent) return;
    const selection = window.getSelection();
    if (
      selection &&
      !selection.isCollapsed &&
      selection.toString().trim() &&
      [selection.anchorNode, selection.focusNode].some(
        (node) => node && event.currentTarget.contains(node),
      )
    ) {
      return;
    }
    setIsExpanded((current) => !current);
  }, [hasExpandedContent]);

  // Dot colors: blue for tools, yellow for system, amber for thinking, gray for text/result, purple for user
  const dotColor = isError
    ? 'bg-status-fail'
    : type === 'tool'
      ? 'bg-acc'
      : type === 'user'
        ? 'bg-acc'
        : type === 'system'
          ? 'bg-status-run'
          : type === 'thinking'
            ? 'bg-status-run'
            : 'bg-ink-3';

  const bgClass = type === 'user' ? 'bg-purple-500/5' : '';

  return (
    <div className={`relative pl-6 ${bgClass}`}>
      {/* Dot - centered on the border-left line (-4px to center 8px dot) */}
      <div
        className={clsx(
          'absolute top-2.5 -left-1 h-2 w-2 rounded-full',
          dotColor,
          isPending && 'animate-pulse',
          isPending &&
            type === 'tool' &&
            'shadow-[0_0_6px_theme(colors.blue.500/40)]',
          isPending &&
            type === 'system' &&
            'shadow-[0_0_6px_theme(colors.amber.500/40)]',
        )}
      />

      {/* Content */}
      <div
        className={`py-1.5 pr-3 ${hasExpandedContent ? 'cursor-pointer hover:bg-white/5' : ''}`}
        onClick={handleClick}
      >
        {/* Summary row */}
        <div className="flex items-center gap-2">
          {isPending && (
            <Loader2
              className="text-ink-2 h-3 w-3 shrink-0 animate-spin"
              aria-hidden
            />
          )}
          {isError && (
            <AlertCircle
              className="text-status-fail h-3 w-3 shrink-0"
              aria-hidden
            />
          )}
          <span
            className={clsx(
              'text-xs',
              type === 'tool'
                ? 'text-ink-2'
                : type === 'result'
                  ? 'text-ink-3'
                  : 'text-ink-1',
            )}
          >
            <SummaryText text={summary} codeStyle={codeStyle} />
          </span>
          {metadata && (
            <span className="border-glass-border text-ink-3 rounded border px-1.5 py-0.5 text-[10px]">
              {metadata}
            </span>
          )}
        </div>

        {persistentContent && (
          <div className="mt-2 ml-5">{persistentContent}</div>
        )}

        {/* Expanded content */}
        {isExpanded && expandedContent && (
          <div className="relative mt-2 ml-5 pl-4">
            <div className="absolute top-1 bottom-1 left-1.5 w-px rounded-full bg-white/[0.06]" />
            {expandedContent}
          </div>
        )}
      </div>
    </div>
  );
}

type CodeStyle = 'file' | 'command' | 'pattern' | 'default';

// Render inline code in summary text with tool-specific styling
function SummaryText({
  text,
  codeStyle = 'default',
}: {
  text: string;
  codeStyle?: CodeStyle;
}) {
  // Split by backticks and render code spans
  const parts = text.split(/(`[^`]+`)/g);

  const codeClasses: Record<CodeStyle, string> = {
    file: 'text-acc-ink underline decoration-blue-400/50',
    command:
      'rounded border border-cyan-700/50 bg-cyan-900/30 px-1 py-0.5 text-cyan-200',
    pattern:
      'rounded border border-green-700/50 bg-green-900/30 px-1 py-0.5 text-green-200',
    default: 'rounded bg-bg-1 px-1 py-0.5 text-ink-1',
  };

  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('`') && part.endsWith('`')) {
          const code = part.slice(1, -1);
          return (
            <code key={i} className={codeClasses[codeStyle]}>
              {code}
            </code>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

// Get code style based on V2 tool name (lowercase)
function getCodeStyleForTool(toolName: string): CodeStyle {
  switch (toolName) {
    case 'read':
    case 'write':
    case 'edit':
      return 'file';
    case 'bash':
      return 'command';
    case 'glob':
    case 'grep':
      return 'pattern';
    default:
      return 'default';
  }
}

const DIFF_PREVIEW_MAX_LINES = 10;

function getPreviewStringsFromFile(file: {
  before?: string;
  after?: string;
  patch?: string;
}): { oldString: string; newString: string } | null {
  if (file.before !== undefined || file.after !== undefined) {
    return {
      oldString: file.before ?? '',
      newString: file.after ?? '',
    };
  }

  if (!file.patch) return null;
  return parseUnifiedPatchToStrings(file.patch);
}

function getEditPreview(toolUse: NormalizedToolUse): {
  filePath: string;
  oldString: string;
  newString: string;
} {
  if (toolUse.name === 'edit') {
    const editTool = toolUse as ToolUseByName<'edit'>;
    const file = editTool.input.files?.[0];
    const preview = file ? getPreviewStringsFromFile(file) : null;

    return {
      filePath: file?.filePath ?? editTool.input.filePath,
      oldString: preview?.oldString ?? editTool.input.oldString,
      newString: preview?.newString ?? editTool.input.newString,
    };
  }

  const writeTool = toolUse as ToolUseByName<'write'>;
  const file = writeTool.input.files?.[0];
  const preview = file ? getPreviewStringsFromFile(file) : null;

  return {
    filePath: file?.filePath ?? writeTool.input.filePath,
    oldString: preview?.oldString ?? '',
    newString: preview?.newString ?? writeTool.input.value,
  };
}

function CompactDiffPreview({
  filePath,
  oldString,
  newString,
  onClick,
}: {
  filePath: string;
  oldString: string;
  newString: string;
  onClick?: (filePath: string, oldString: string, newString: string) => void;
}) {
  const language = getLanguageFromPath(filePath);

  // Tokens stay indexed by absolute file line, since the preview slices diff
  // lines that carry original line numbers. Cached, so opening the full diff
  // view for this same file reuses this work.
  const oldTokens = useMemo(
    () => tokenizeLines(oldString, language),
    [oldString, language],
  );
  const newTokens = useMemo(
    () => tokenizeLines(newString, language),
    [newString, language],
  );

  const preview = useMemo(() => {
    const lines = computeDiff(oldString, newString);
    const firstChangeIndex = lines.findIndex((line) => line.type !== 'context');
    const startIndex =
      firstChangeIndex === -1 ? 0 : Math.max(0, firstChangeIndex - 2);
    const endIndex = Math.min(
      lines.length,
      startIndex + DIFF_PREVIEW_MAX_LINES,
    );

    return {
      lines: lines.slice(startIndex, endIndex),
      hasMore: endIndex < lines.length,
      hiddenCount: lines.length - endIndex,
    };
  }, [oldString, newString]);

  const handleClick = useCallback(() => {
    onClick?.(filePath, oldString, newString);
  }, [filePath, oldString, newString, onClick]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handleClick();
      }
    },
    [handleClick],
  );

  const getLineTokens = useCallback(
    (line: {
      type: 'context' | 'addition' | 'deletion';
      oldLineNumber?: number;
      newLineNumber?: number;
    }) => {
      if (line.type === 'deletion' && line.oldLineNumber) {
        return oldTokens[line.oldLineNumber - 1] ?? null;
      }
      if (
        (line.type === 'addition' || line.type === 'context') &&
        line.newLineNumber
      ) {
        return newTokens[line.newLineNumber - 1] ?? null;
      }
      return null;
    },
    [newTokens, oldTokens],
  );

  const renderLineContent = useCallback(
    (line: {
      type: 'context' | 'addition' | 'deletion';
      content: string;
      oldLineNumber?: number;
      newLineNumber?: number;
    }) => {
      const lineTokens = getLineTokens(line);
      if (!lineTokens || lineTokens.length === 0) {
        return <span className="text-ink-1">{line.content || ' '}</span>;
      }
      return lineTokens.map((token, tokenIndex) => (
        <span key={tokenIndex} style={{ color: token.color }}>
          {token.content}
        </span>
      ));
    },
    [getLineTokens],
  );

  return (
    <div
      onClick={handleClick}
      onKeyDown={onClick ? handleKeyDown : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={clsx(
        'text-ink-1 w-full rounded bg-black/30 p-2 text-left font-mono text-xs',
        onClick && 'cursor-pointer hover:bg-blue-500/5',
      )}
      title={onClick ? `Open full diff for ${filePath}` : undefined}
    >
      <table className="w-full border-collapse">
        <tbody>
          {preview.lines.map((line, index) => {
            const prefix =
              line.type === 'addition'
                ? '+'
                : line.type === 'deletion'
                  ? '-'
                  : ' ';
            return (
              <tr
                key={`${index}-${line.oldLineNumber ?? 'x'}-${line.newLineNumber ?? 'x'}-${line.content}`}
                className={clsx(
                  line.type === 'addition' && 'bg-green-500/20',
                  line.type === 'deletion' && 'bg-red-500/20',
                )}
              >
                <td
                  className={clsx(
                    'text-ink-4 w-8 pr-1 text-right align-top tabular-nums select-none',
                    line.type === 'deletion' && 'text-status-fail',
                  )}
                >
                  {line.oldLineNumber ?? ''}
                </td>
                <td
                  className={clsx(
                    'text-ink-4 w-8 pr-1 text-right align-top tabular-nums select-none',
                    line.type === 'addition' && 'text-status-done',
                  )}
                >
                  {line.newLineNumber ?? ''}
                </td>
                <td
                  className={clsx(
                    'text-ink-4 w-4 text-center align-top select-none',
                    {
                      'text-status-done': line.type === 'addition',
                      'text-status-fail': line.type === 'deletion',
                    },
                  )}
                >
                  {prefix}
                </td>
                <td className="pr-2 whitespace-pre-wrap">
                  {renderLineContent(line)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {preview.hasMore && (
        <div className="text-ink-3 mt-2 text-[11px]">
          +{preview.hiddenCount} more lines (click to open full diff)
        </div>
      )}
    </div>
  );
}

function getPermissionMetadata(toolUse: NormalizedToolUse): string | undefined {
  if (!toolUse.permission) return undefined;
  if (toolUse.permission.source === 'sandbox') {
    return 'allowed by Codex sandbox';
  }
  if (toolUse.permission.allowedBy === 'agent') return 'allowed by agent';

  const rule = toolUse.permission.rule;
  if (!rule) return 'allowed by system';
  return `allowed by system: ${rule.tool}:${rule.pattern}`;
}

// Tool entry with expandable input/output
function ToolEntry({
  toolUse,
  onToolDiffClick,
}: {
  toolUse: NormalizedToolUse;
  onToolDiffClick?: (
    filePath: string,
    oldString: string,
    newString: string,
  ) => void;
}) {
  const summary = getToolSummary(toolUse);
  const permissionMetadata = getPermissionMetadata(toolUse);
  const hasResult = toolUse.result !== undefined;
  const isError =
    toolUse.name === 'bash'
      ? (toolUse as ToolUseByName<'bash'>).result?.isError
      : false;
  const isPending = !hasResult;
  const codeStyle = getCodeStyleForTool(toolUse.name);

  // Check if this is an Edit or Write tool with diff content
  const isEditTool = toolUse.name === 'edit';
  const isWriteTool = toolUse.name === 'write';

  // Extract file_path for Read tool syntax highlighting
  const readFilePath =
    toolUse.name === 'read'
      ? (toolUse as ToolUseByName<'read'>).input.filePath
      : undefined;

  const formattedInput = formatToolInput(toolUse);
  const formattedResult = formatToolResult(toolUse);
  const [expandContent, setExpandContent] = useState(false);

  // Custom rendering for TodoWrite
  if (toolUse.name === 'todo-write') {
    const tw = toolUse as ToolUseByName<'todo-write'>;
    // Case 1: Result available with todo data
    if (tw.result) {
      return (
        <TodoListEntry
          oldTodos={
            tw.result.oldTodos?.map((t) => ({
              content: t.content,
              status: t.status,
              activeForm: t.description ?? t.content,
            })) ?? []
          }
          newTodos={
            tw.result.newTodos?.map((t) => ({
              content: t.content,
              status: t.status,
              activeForm: t.description ?? t.content,
            })) ?? []
          }
        />
      );
    }

    // Case 2: Pending (no result yet) - show from input
    if (tw.input.todos) {
      return (
        <TodoListEntry
          oldTodos={[]}
          newTodos={tw.input.todos.map((t) => ({
            content: t.content,
            status: t.status,
            activeForm: t.description ?? t.content,
          }))}
          isPending
        />
      );
    }
  }

  // Custom rendering for AskUserQuestion to show question-response pairs
  if (toolUse.name === 'ask-user-question') {
    const ask = toolUse as ToolUseByName<'ask-user-question'>;
    const answersByQuestion = new Map(
      (ask.result?.answers ?? []).map((answer) => [
        answer.question,
        answer.answer,
      ]),
    );

    return (
      <DotEntry
        type="tool"
        isPending={isPending}
        summary={summary}
        metadata={permissionMetadata}
        expandedContent={
          <div className="space-y-3 text-xs">
            {ask.input.questions.map((question, index) => {
              const response = answersByQuestion.get(question.question);
              const responseText = Array.isArray(response)
                ? response.join(', ')
                : response;

              const selectedAnswers = Array.isArray(response)
                ? response
                : response
                  ? [response]
                  : [];
              const hasOptions = question.options.length > 0;
              const isCustomAnswer =
                hasOptions &&
                responseText != null &&
                !question.options.some((opt) =>
                  selectedAnswers.includes(opt.label),
                );

              return (
                <div
                  key={`${question.question}-${index}`}
                  className="space-y-2"
                >
                  <div className="text-ink-3 font-medium">
                    {ask.input.questions.length > 1
                      ? `Question ${index + 1}`
                      : 'Question'}
                  </div>
                  <div className="text-ink-1 rounded bg-black/30 p-2 whitespace-pre-wrap">
                    {question.question}
                  </div>
                  {ask.result && hasOptions && (
                    <div className="flex flex-wrap gap-1.5">
                      {question.options.map((option) => {
                        const isSelected = selectedAnswers.includes(
                          option.label,
                        );
                        return (
                          <span
                            key={option.label}
                            className={`rounded px-2 py-1 text-xs ${
                              isSelected
                                ? 'bg-teal-600 text-white'
                                : 'text-ink-3 bg-black/20'
                            }`}
                          >
                            {option.label}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {ask.result && isCustomAnswer && (
                    <div>
                      <div className="text-ink-3 mb-1 font-medium">
                        Custom response
                      </div>
                      <div className="text-ink-1 rounded bg-black/30 p-2 whitespace-pre-wrap">
                        {responseText}
                      </div>
                    </div>
                  )}
                  {ask.result && !hasOptions && (
                    <div>
                      <div className="text-ink-3 mb-1 font-medium">
                        Response
                      </div>
                      <div className="text-ink-1 rounded bg-black/30 p-2 whitespace-pre-wrap">
                        {responseText ?? 'No response'}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        }
        defaultExpanded
      />
    );
  }

  if (toolUse.name === 'merge-resolution') {
    return (
      <MergeResolutionEntry
        toolUse={toolUse as ToolUseByName<'merge-resolution'>}
      />
    );
  }

  if (isEditTool || isWriteTool) {
    const { filePath, oldString, newString } = getEditPreview(toolUse);

    return (
      <DotEntry
        type="tool"
        isPending={isPending}
        summary={summary}
        metadata={permissionMetadata}
        codeStyle={codeStyle}
        persistentContent={
          <CompactDiffPreview
            filePath={filePath}
            oldString={oldString}
            newString={newString}
            onClick={onToolDiffClick}
          />
        }
      />
    );
  }

  const hasDiffView = false;

  // Get diff view content based on tool type
  const getDiffViewContent = () => {
    return <LineNumberedContent content={formattedInput} />;
  };

  const expandedContent = (
    <div className="space-y-2 text-xs">
      <div>
        <div className="text-ink-3 mb-1 font-medium">
          {hasDiffView ? 'Changes' : 'Input'}
        </div>
        <div
          className={clsx('cursor-pointer', {
            'max-h-48 overflow-auto rounded': !expandContent,
          })}
          role="button"
          tabIndex={0}
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            setExpandContent((v) => !v);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.stopPropagation();
              event.preventDefault();
              setExpandContent((v) => !v);
            }
          }}
        >
          {getDiffViewContent()}
        </div>
      </div>
      {/* Only show Result section for non-diff tools or errors */}
      {hasResult && !hasDiffView && (
        <div>
          <div
            className={`mb-1 font-medium ${isError ? 'text-status-fail' : 'text-ink-3'}`}
          >
            {isError ? 'Error' : 'Result'}
          </div>
          {isError ? (
            <pre className="text-ink-1 max-h-64 overflow-auto rounded bg-red-900/20 p-2 whitespace-pre-wrap">
              {formattedResult}
            </pre>
          ) : (
            <LineNumberedContent
              content={formattedResult}
              filePath={readFilePath}
            />
          )}
        </div>
      )}
      {/* Show error for diff tools */}
      {hasResult && hasDiffView && isError && (
        <div>
          <div className="text-status-fail mb-1 font-medium">Error</div>
          <pre className="text-ink-1 max-h-64 overflow-auto rounded bg-red-900/20 p-2 whitespace-pre-wrap">
            {formattedResult}
          </pre>
        </div>
      )}
    </div>
  );

  return (
    <DotEntry
      type="tool"
      isError={isError}
      isPending={isPending}
      summary={summary}
      metadata={permissionMetadata}
      expandedContent={expandedContent}
      codeStyle={codeStyle}
    />
  );
}

// Text entry (agent thinking) - always fully visible, not expandable
function TextEntry({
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
  return (
    <div className="relative pl-6">
      {/* Dot - gray for text */}
      <div className="bg-ink-3 absolute top-2.5 -left-1 h-2 w-2 rounded-full" />
      <div className="text-ink-1 py-1.5 pr-3 text-xs">
        <MarkdownContent content={text} onFilePathClick={onFilePathClick} />
      </div>
    </div>
  );
}

// Thinking entry - collapsible extended thinking / chain-of-thought
function ThinkingEntry({ text }: { text: string }) {
  return (
    <DotEntry
      type="thinking"
      summary="Thinking…"
      expandedContent={
        <pre className="text-ink-2 max-h-64 overflow-auto text-xs whitespace-pre-wrap">
          {text}
        </pre>
      }
    />
  );
}

// User message entry - shows full content, clickable for file paths
const USER_MESSAGE_MAX_CHARS = 300;

function UserEntry({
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
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const wasTruncated = text.length > USER_MESSAGE_MAX_CHARS;
  const displayText =
    expanded || !wasTruncated
      ? text
      : text.slice(0, USER_MESSAGE_MAX_CHARS).trimEnd();

  const handleCopy = useCallback(
    async (e: MouseEvent) => {
      e.stopPropagation();
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    },
    [text],
  );

  return (
    <div className="group/user relative border-l-2 border-purple-500 bg-purple-500/8 pl-6">
      <div className="text-ink-1 py-2.5 pr-3 text-[13px] leading-relaxed">
        <MarkdownContent
          content={displayText}
          onFilePathClick={onFilePathClick}
        />
        {wasTruncated && !expanded && (
          <span className="text-ink-3">&hellip;</span>
        )}
      </div>
      {wasTruncated && (
        <button
          onClick={() => setExpanded((prev) => !prev)}
          className="text-ink-3 hover:text-ink-1 flex items-center gap-0.5 pb-1.5 text-[10px]"
        >
          {expanded ? (
            <>
              <ChevronDown className="h-3 w-3" />
              Show less
            </>
          ) : (
            <>
              <ChevronRight className="h-3 w-3" />
              Show more
            </>
          )}
        </button>
      )}
      {/* Copy button - shown on hover */}
      <button
        onClick={handleCopy}
        className="text-ink-3 hover:text-ink-1 hover:bg-glass-medium absolute top-1 right-1 rounded p-1 opacity-0 transition-opacity group-hover/user:opacity-100"
        title="Copy message"
      >
        {copied ? (
          <Check className="text-status-done h-3.5 w-3.5" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  );
}

// Result entry (session complete or error)
function ResultEntry({
  entry,
  durationMs,
  onFilePathClick,
}: {
  entry: Extract<NormalizedEntry, { type: 'result' }>;
  durationMs?: number;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
}) {
  if (entry.isError) {
    const errorText = entry.value || 'Unknown error';
    return (
      <DotEntry
        type="result"
        isError
        summary={errorText}
        defaultExpanded={false}
      />
    );
  }

  const cost = entry.cost?.toFixed(2) || '0.00';
  const apiCost = entry.apiCost?.toFixed(2);
  const tokens = formatNumber(
    (entry.usage?.inputTokens ?? 0) + (entry.usage?.outputTokens ?? 0),
  );
  const resolvedDurationMs =
    typeof durationMs === 'number' &&
    Number.isFinite(durationMs) &&
    durationMs >= 0
      ? durationMs
      : typeof entry.durationMs === 'number' &&
          Number.isFinite(entry.durationMs) &&
          entry.durationMs >= 0
        ? entry.durationMs
        : 0;
  const costSummary = apiCost ? `$${cost}, api cost $${apiCost}` : `$${cost}`;
  const summary = `--- ${tokens} tokens, ${formatDuration(resolvedDurationMs)}, ${costSummary}`;

  const expandedContent = entry.value ? (
    <div className="text-ink-1 text-xs">
      <MarkdownContent
        content={entry.value}
        onFilePathClick={onFilePathClick}
      />
    </div>
  ) : null;

  return (
    <DotEntry
      type="result"
      summary={summary}
      expandedContent={expandedContent}
    />
  );
}

// Compacting entry - shows context compaction status
export function CompactingEntry({ isComplete }: { isComplete: boolean }) {
  const summary = isComplete ? 'Context compacted' : 'Compacting context...';

  return (
    <div className="relative pl-6">
      {/* Dot - orange/amber for compacting */}
      <div
        className={clsx(
          'absolute top-2.5 -left-1 h-2 w-2 rounded-full bg-amber-500',
          !isComplete &&
            'animate-pulse shadow-[0_0_6px_theme(colors.amber.500/40)]',
        )}
      />
      <div className="py-1.5 pr-3">
        <div className="flex items-center gap-2">
          {!isComplete && (
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-amber-400"
              aria-hidden
            />
          )}
          {isComplete && (
            <PackageOpen
              className="h-3 w-3 shrink-0 text-amber-400"
              aria-hidden
            />
          )}
          <span className="text-ink-2 text-xs">{summary}</span>
        </div>
      </div>
    </div>
  );
}

export const TimelineEntry = memo(function TimelineEntry({
  entry,
  resultDurationMs,
  onFilePathClick,
  onToolDiffClick,
  taskId,
}: {
  entry: NormalizedEntry;
  resultDurationMs?: number;
  onFilePathClick?: (
    filePath: string,
    lineStart?: number,
    lineEnd?: number,
  ) => void;
  onToolDiffClick?: (
    filePath: string,
    oldString: string,
    newString: string,
  ) => void;
  /** Task ID for comment anchoring in assistant messages */
  taskId?: string;
}) {
  switch (entry.type) {
    case 'user-prompt':
      if (!entry.value.trim()) return null;
      return <UserEntry text={entry.value} onFilePathClick={onFilePathClick} />;
    case 'assistant-message':
      if (!entry.value.trim()) return null;
      if (taskId) {
        return (
          <CommentableTextEntry
            text={entry.value}
            entryId={entry.id}
            taskId={taskId}
            onFilePathClick={onFilePathClick}
          />
        );
      }
      return <TextEntry text={entry.value} onFilePathClick={onFilePathClick} />;
    case 'thinking':
      if (!entry.value.trim()) return null;
      return <ThinkingEntry text={entry.value} />;
    case 'todo-update':
      return (
        <TodoUpdateEntry oldTodos={entry.oldTodos} newTodos={entry.newTodos} />
      );
    case 'file-edited':
      return (
        <FileEditedEntry
          filePath={entry.filePath}
          onFilePathClick={onFilePathClick}
        />
      );
    case 'session-summary':
      return null;
    case 'tool-use':
      // Sub-agent tool-use entries are rendered as SubagentEntry in message stream
      if (entry.name === 'sub-agent') return null;
      return <ToolEntry toolUse={entry} onToolDiffClick={onToolDiffClick} />;
    case 'result':
      return (
        <ResultEntry
          entry={entry}
          durationMs={resultDurationMs}
          onFilePathClick={onFilePathClick}
        />
      );
    case 'system-status':
      // Handled by CompactingEntry in merger
      return null;
    case 'system-notice':
      return <DotEntry type="system" summary={entry.value} metadata="warning" />;
    default:
      return null;
  }
});
