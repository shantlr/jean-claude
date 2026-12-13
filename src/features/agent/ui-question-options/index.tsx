import { Check, Paperclip, Plus, Sparkles, X } from 'lucide-react';
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';

import {
  type AgentQuestion,
  DECIDE_FOR_ME,
  type QuestionResponse,
} from '@shared/agent-types';
import {
  buildQuestionResponse,
  getQuestionInputMode,
  getQuestionKey,
  getSelectedLabels,
} from './question-response';
import {
  getQuestionDraftKey,
  type QuestionDraft,
  useTaskMessagesStore,
} from '@/stores/task-messages';
import { deleteAttachmentFiles } from '@/lib/prompt-attachment-cleanup';
import { Kbd } from '@/common/ui/kbd';
import { MarkdownContent } from '@/features/agent/ui-markdown-content';
import { processAttachmentFile } from '@/lib/file-attachment-utils';
import type { PromptFilePart } from '@shared/agent-backend-types';
import { Textarea } from '@/common/ui/textarea';
import { useCommands } from '@/common/hooks/use-commands';

const EMPTY_ANSWERS: Record<string, string> = {};
const EMPTY_FILES: PromptFilePart[] = [];

function QuestionAttachments({
  files,
  projectRoot,
  disabled,
  onAttach,
  onRemove,
  onUploadingChange,
}: {
  files: PromptFilePart[];
  projectRoot?: string | null;
  disabled?: boolean;
  onAttach: (file: PromptFilePart) => void;
  onRemove: (file: PromptFilePart) => void;
  onUploadingChange: (delta: number) => void;
}) {
  const inputId = useId();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-1.5">
      <input
        id={inputId}
        type="file"
        multiple
        className="sr-only"
        disabled={!projectRoot || disabled}
        onChange={(event) => {
          const selected = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (!projectRoot || disabled || selected.length === 0) return;
          setError(null);
          onUploadingChange(selected.length);
          for (const file of selected) {
            void processAttachmentFile(
              file,
              projectRoot,
              onAttach,
              setError,
            ).finally(() => onUploadingChange(-1));
          }
        }}
      />
      <label
        htmlFor={inputId}
        className={`inline-flex items-center gap-1 text-xs font-medium text-ink-3 ${projectRoot && !disabled ? 'cursor-pointer hover:text-ink-1' : 'cursor-not-allowed opacity-50'}`}
      >
        <Paperclip className="h-3 w-3" /> Attach files
      </label>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {files.map((file) => (
            <span
              key={file.filePath}
              className="inline-flex max-w-full items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-xs text-ink-2"
            >
              <span className="truncate">{file.filename}</span>
              <button
                type="button"
                aria-label={`Remove ${file.filename}`}
                onClick={() => onRemove(file)}
                className="text-ink-3 hover:text-ink-0"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function RecommendedBadge() {
  return (
    <span className="rounded border border-teal-400/30 bg-teal-400/10 px-1 py-0.5 font-mono text-[9px] font-semibold uppercase leading-none tracking-wide text-teal-300">
      Recommended
    </span>
  );
}

function isQuestionAnswered({
  question,
  value,
  other,
  leftEmpty = false,
  hasFiles = false,
}: {
  question: AgentQuestion;
  value: string | undefined;
  other: string | undefined;
  leftEmpty?: boolean;
  hasFiles?: boolean;
}) {
  if (leftEmpty) return true;
  // An optional question can be skipped, but files must accompany an answer.
  if (question.required === false && !hasFiles) return true;
  if (other?.trim()) return true;
  if (value === undefined) return false;
  if (getQuestionInputMode(question) === 'multi-choice') {
    return getSelectedLabels(value).length > 0;
  }
  return value.trim().length > 0;
}

function QuestionNotes({
  question,
  questionIndex,
  value,
  isOpen,
  onOpen,
  onClose,
  onChange,
}: {
  question: AgentQuestion;
  questionIndex: number;
  value: string;
  isOpen: boolean;
  onOpen: (questionIndex: number) => void;
  onClose: (questionIndex: number) => void;
  onChange: (params: { questionIndex: number; value: string }) => void;
}) {
  if (!isOpen && !value.trim()) {
    return (
      <button
        type="button"
        onClick={() => onOpen(questionIndex)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            onOpen(questionIndex);
          }
        }}
        className="inline-flex items-center gap-1 px-0.5 py-0.5 text-xs font-medium text-ink-3 transition-colors hover:text-ink-2"
      >
        <Plus className="h-3 w-3" />
        Add note
      </button>
    );
  }

  return (
    <Textarea
      value={value}
      aria-label={`${question.question} notes`}
      onChange={(event) =>
        onChange({ questionIndex, value: event.currentTarget.value })
      }
      placeholder="Add context, constraints, edge cases..."
      size="sm"
      rows={2}
      onBlur={() => {
        if (!value.trim()) onClose(questionIndex);
      }}
      className="border-white/10 bg-white/[0.04] text-[13px] text-ink-0 placeholder:text-ink-3 focus-visible:border-teal-400/50"
      autoFocus={isOpen && !value}
    />
  );
}

const QuestionInput = memo(function QuestionInput({
  question,
  questionIndex,
  value,
  otherValue,
  notesValue,
  isNotesOpen,
  isOtherOpen,
  isLeftEmptySelected,
  onActivate,
  onSelectOption,
  onTextChange,
  onOtherChange,
  onCloseOther,
  onNotesChange,
  onOpenNotes,
  onCloseNotes,
}: {
  question: AgentQuestion;
  questionIndex: number;
  value: string;
  otherValue: string;
  notesValue: string;
  isNotesOpen: boolean;
  isOtherOpen: boolean;
  isLeftEmptySelected: boolean;
  onActivate: (params: { questionIndex: number; optionIndex: number }) => void;
  onSelectOption: (params: {
    questionIndex: number;
    optionIndex: number;
  }) => void;
  onTextChange: (params: { questionIndex: number; value: string }) => void;
  onOtherChange: (params: { questionIndex: number; value: string }) => void;
  onCloseOther: (questionIndex: number) => void;
  onNotesChange: (params: { questionIndex: number; value: string }) => void;
  onOpenNotes: (questionIndex: number) => void;
  onCloseNotes: (questionIndex: number) => void;
}) {
  const mode = getQuestionInputMode(question);
  const selectedLabels = getSelectedLabels(value);
  const allowsFreeform = question.allowFreeform ?? true;
  const allowsLeaveEmpty = question.allowLeaveEmpty ?? true;
  const decideForMeIndex = question.options.length;
  const leaveEmptyIndex = decideForMeIndex + (allowsFreeform ? 1 : 0);
  const otherOptionIndex = leaveEmptyIndex + (allowsLeaveEmpty ? 1 : 0);
  const isFreeformOpen = allowsFreeform && isOtherOpen;
  const isDecideForMeSelected = value === DECIDE_FOR_ME;
  const otherPlaceholder =
    mode === 'text' ? 'Add another answer...' : 'Add other answer...';

  if (mode === 'text') {
    return (
      <div className="space-y-1.5">
        <Textarea
          value={isDecideForMeSelected || isLeftEmptySelected ? '' : value}
          onFocus={() => onActivate({ questionIndex, optionIndex: 0 })}
          onChange={(event) =>
            onTextChange({ questionIndex, value: event.currentTarget.value })
          }
          placeholder="Enter your answer..."
          size="sm"
          rows={3}
          className="border-white/10 bg-white/[0.04] text-[13px] text-ink-0 placeholder:text-ink-3 focus-visible:border-teal-400/50"
        />
        <button
          type="button"
          aria-pressed={isDecideForMeSelected}
          onFocus={() => onActivate({ questionIndex, optionIndex: 0 })}
          onClick={() => {
            onActivate({ questionIndex, optionIndex: 0 });
            onSelectOption({ questionIndex, optionIndex: 0 });
          }}
          className={`flex items-center gap-2 rounded-lg border p-2 text-left text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none ${
            isDecideForMeSelected
              ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
              : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          Decide for me
        </button>
        {allowsLeaveEmpty ? <button
          type="button"
          aria-pressed={isLeftEmptySelected}
          onFocus={() => onActivate({ questionIndex, optionIndex: 1 })}
          onClick={() => {
            onActivate({ questionIndex, optionIndex: 1 });
            onSelectOption({ questionIndex, optionIndex: 1 });
          }}
          className={`flex items-center gap-2 rounded-lg border p-2 text-left text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none ${
            isLeftEmptySelected
              ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
              : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
          }`}
        >
          Leave empty
        </button> : null}
        {allowsFreeform ? (
          <Textarea
            value={otherValue}
            aria-label={`${question.question} other answer`}
            onChange={(event) =>
              onOtherChange({
                questionIndex,
                value: event.currentTarget.value,
              })
            }
            placeholder={otherPlaceholder}
            size="sm"
            rows={2}
            className="border-white/10 bg-white/[0.04] text-[13px] text-ink-0 placeholder:text-ink-3 focus-visible:border-teal-400/50"
          />
        ) : null}
        <QuestionNotes
          question={question}
          questionIndex={questionIndex}
          value={notesValue}
          isOpen={isNotesOpen}
          onOpen={onOpenNotes}
          onClose={onCloseNotes}
          onChange={onNotesChange}
        />
      </div>
    );
  }

  if (mode === 'multi-choice') {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1">
          {question.options.map((option, index) => {
            const isSelected = selectedLabels.includes(option.label);
            return (
              <button
                key={option.label}
                type="button"
                aria-pressed={isSelected}
                onFocus={() => onActivate({ questionIndex, optionIndex: index })}
                onClick={() => {
                  onActivate({ questionIndex, optionIndex: index });
                  onSelectOption({ questionIndex, optionIndex: index });
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-left text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none ${
                  isSelected
                    ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
                    : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
                }`}
                title={option.description}
              >
                {isSelected ? (
                  <span className="grid h-3 w-3 place-items-center rounded-full bg-teal-300 text-bg-0">
                    <Check className="h-2.5 w-2.5" />
                  </span>
                ) : null}
                <span className="flex flex-col items-start gap-0.5">
                  <span className="flex items-center gap-1.5">
                    <span>{option.label}</span>
                    {option.recommended ? <RecommendedBadge /> : null}
                  </span>
                  {option.description ? (
                    <span className="text-[11px] leading-tight text-current/70">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
          {allowsFreeform ? (
            <button
              type="button"
              aria-pressed={isDecideForMeSelected}
              onFocus={() =>
                onActivate({ questionIndex, optionIndex: decideForMeIndex })
              }
              onClick={() => {
                onActivate({ questionIndex, optionIndex: decideForMeIndex });
                onSelectOption({ questionIndex, optionIndex: decideForMeIndex });
              }}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-left text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none ${
                isDecideForMeSelected
                  ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
                  : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Decide for me
            </button>
          ) : null}
          {allowsLeaveEmpty ? <button
            type="button"
            aria-pressed={isLeftEmptySelected}
            onFocus={() => onActivate({ questionIndex, optionIndex: leaveEmptyIndex })}
            onClick={() => {
              onActivate({ questionIndex, optionIndex: leaveEmptyIndex });
              onSelectOption({ questionIndex, optionIndex: leaveEmptyIndex });
            }}
            className={`inline-flex items-center rounded-md border px-2.5 py-1 text-left text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none ${
              isLeftEmptySelected
                ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
                : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
            }`}
          >
            Leave empty
          </button> : null}
        </div>
        {allowsFreeform ? (
          <Textarea
            value={otherValue}
            aria-label={`${question.question} other answer`}
            onChange={(event) =>
              onOtherChange({
                questionIndex,
                value: event.currentTarget.value,
              })
            }
            placeholder={otherPlaceholder}
            size="sm"
            rows={2}
            className="border-white/10 bg-white/[0.04] text-[13px] text-ink-0 placeholder:text-ink-3 focus-visible:border-teal-400/50"
          />
        ) : null}
        <QuestionNotes
          question={question}
          questionIndex={questionIndex}
          value={notesValue}
          isOpen={isNotesOpen}
          onOpen={onOpenNotes}
          onClose={onCloseNotes}
          onChange={onNotesChange}
        />
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {question.options.map((option, index) => {
          const isSelected = value === option.label && !isFreeformOpen;
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={isSelected}
              onFocus={() => onActivate({ questionIndex, optionIndex: index })}
              onClick={() => {
                onActivate({ questionIndex, optionIndex: index });
                onSelectOption({ questionIndex, optionIndex: index });
              }}
              className={`group flex items-start gap-2 rounded-lg border p-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none ${
                isSelected
                  ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
                  : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
              }`}
              title={option.description}
            >
              <span
                className={`mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border ${
                  isSelected
                    ? 'border-teal-300 bg-teal-300 text-bg-0'
                    : 'border-white/15 text-transparent group-hover:border-white/25'
                }`}
              >
                <Check className="h-2.5 w-2.5" />
              </span>
              <span className="min-w-0 space-y-0.5">
                <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold leading-tight text-ink-0">
                  <span>{option.label}</span>
                  {option.recommended ? <RecommendedBadge /> : null}
                </span>
                {option.description ? (
                  <span className="block text-xs leading-snug text-ink-2">
                    {option.description}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
        {allowsFreeform ? (
          <button
            type="button"
            aria-pressed={isDecideForMeSelected}
            onFocus={() =>
              onActivate({ questionIndex, optionIndex: decideForMeIndex })
            }
            onClick={() => {
              onActivate({ questionIndex, optionIndex: decideForMeIndex });
              onSelectOption({ questionIndex, optionIndex: decideForMeIndex });
            }}
            className={`flex items-start gap-2 rounded-lg border p-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none ${
              isDecideForMeSelected
                ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
                : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
            }`}
          >
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="block text-[13px] font-semibold leading-tight text-ink-0">
              Decide for me
            </span>
          </button>
        ) : null}
        {allowsLeaveEmpty ? <button
          type="button"
          aria-pressed={isLeftEmptySelected}
          onFocus={() => onActivate({ questionIndex, optionIndex: leaveEmptyIndex })}
          onClick={() => {
            onActivate({ questionIndex, optionIndex: leaveEmptyIndex });
            onSelectOption({ questionIndex, optionIndex: leaveEmptyIndex });
          }}
          className={`flex items-start gap-2 rounded-lg border p-2 text-left text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none ${
            isLeftEmptySelected
              ? 'border-teal-400/70 bg-teal-400/15 text-teal-50 ring-1 ring-teal-400/40'
              : 'border-white/10 bg-white/[0.04] text-ink-1 hover:border-white/15 hover:bg-white/[0.07]'
          }`}
        >
          Leave empty
        </button> : null}
        {allowsFreeform ? (
          isFreeformOpen ? (
            <Textarea
              value={value}
              aria-label={`${question.question} custom answer`}
              onFocus={() =>
                onActivate({ questionIndex, optionIndex: otherOptionIndex })
              }
              onChange={(event) =>
                onOtherChange({ questionIndex, value: event.currentTarget.value })
              }
              onBlur={() => {
                if (!value.trim()) onCloseOther(questionIndex);
              }}
              placeholder="Add another answer..."
              size="sm"
              rows={2}
              className="border-teal-400/50 bg-teal-400/10 text-[13px] text-ink-0 placeholder:text-ink-3 focus-visible:border-teal-400/70 sm:col-span-2 xl:col-span-3 2xl:col-span-4"
              autoFocus
            />
          ) : (
            <button
              type="button"
              aria-pressed={isOtherOpen}
              onFocus={() =>
                onActivate({ questionIndex, optionIndex: otherOptionIndex })
              }
              onClick={() => {
                onActivate({ questionIndex, optionIndex: otherOptionIndex });
                onSelectOption({ questionIndex, optionIndex: otherOptionIndex });
              }}
              className={`flex items-center gap-2 rounded-lg border p-2 text-left text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none sm:col-span-2 xl:col-span-3 2xl:col-span-4 ${
                'border-white/10 bg-white/[0.04] text-ink-2 hover:border-white/15 hover:bg-white/[0.07]'
              }`}
            >
              <span className="grid h-3.5 w-3.5 place-items-center rounded-full border border-dashed border-white/20">
                <Plus className="h-3 w-3" />
              </span>
              Add another answer
            </button>
          )
        ) : null}
      </div>
      <QuestionNotes
        question={question}
        questionIndex={questionIndex}
        value={notesValue}
        isOpen={isNotesOpen}
        onOpen={onOpenNotes}
        onClose={onCloseNotes}
        onChange={onNotesChange}
      />
    </div>
  );
});

export function QuestionContextReminder({
  content,
  projectRoot,
}: {
  content?: string;
  projectRoot?: string | null;
}) {
  if (!content) return null;

  return (
    <aside className="rounded-lg border border-white/10 bg-white/[0.035] px-3 py-2.5">
      <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-teal-300/80">
        Context
      </div>
      <MarkdownContent
        content={content}
        localPathRoot={projectRoot}
        linkInlineUrls
      />
    </aside>
  );
}

export function QuestionOptions({
  request,
  onRespond,
  projectRoot,
}: {
  request: {
    taskId: string;
    requestId: string;
    contextReminder?: string;
    questions: AgentQuestion[];
  };
  onRespond: (
    requestId: string,
    response: QuestionResponse,
  ) => void | Promise<void | boolean>;
  projectRoot?: string | null;
}) {
  const draftKey = getQuestionDraftKey(request.taskId, request.requestId);
  const draft = useTaskMessagesStore((state) => state.questionDrafts[draftKey]);
  const updateQuestionDraft = useTaskMessagesStore(
    (state) => state.updateQuestionDraft,
  );
  const clearQuestionDraft = useTaskMessagesStore(
    (state) => state.clearQuestionDraft,
  );
  const uploadingCount = useTaskMessagesStore(
    (state) => state.questionFileUploads[draftKey] ?? 0,
  );
  const isResponding = useTaskMessagesStore(
    (state) => !!state.questionResponsesInFlight[draftKey],
  );
  const startQuestionFileUploads = useTaskMessagesStore(
    (state) => state.startQuestionFileUploads,
  );
  const finishQuestionFileUpload = useTaskMessagesStore(
    (state) => state.finishQuestionFileUpload,
  );
  const attachQuestionFile = useTaskMessagesStore(
    (state) => state.attachQuestionFile,
  );
  const tryStartQuestionResponse = useTaskMessagesStore(
    (state) => state.tryStartQuestionResponse,
  );
  const finishQuestionResponse = useTaskMessagesStore(
    (state) => state.finishQuestionResponse,
  );
  const answers = draft?.answers ?? EMPTY_ANSWERS;
  const leftEmptyQuestionKeys = draft?.leftEmptyQuestionKeys ?? {};
  const otherAnswers = draft?.otherAnswers ?? EMPTY_ANSWERS;
  const notes = draft?.notes ?? EMPTY_ANSWERS;
  const files = draft?.files;
  const [notesOpenByQuestion, setNotesOpenByQuestion] = useState<
    Record<string, boolean>
  >({});
  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0);
  const [activeOptionIndex, setActiveOptionIndex] = useState(0);
  const [otherOpenByQuestion, setOtherOpenByQuestion] = useState<
    Record<string, boolean>
  >({});
  const [wasFreeformByQuestion, setWasFreeformByQuestion] = useState<
    Record<string, boolean>
  >({});
  const questionIdentity = request.questions
    .map(
      (question) =>
        `${question.question}:${question.allowFreeform === false ? 'fixed' : 'free'}`,
    )
    .join('|');

  useEffect(() => {
    startTransition(() => {
      setNotesOpenByQuestion({});
      setOtherOpenByQuestion({});
      setWasFreeformByQuestion({});
      setActiveQuestionIndex(0);
      setActiveOptionIndex(0);
    });
  }, [request.requestId, questionIdentity]);

  const updateDraft = useCallback(
    (update: (draft: QuestionDraft) => QuestionDraft) =>
      updateQuestionDraft(draftKey, update),
    [draftKey, updateQuestionDraft],
  );

  const attachFile = useCallback(
    (questionKey: string, file: PromptFilePart) => {
      if (useTaskMessagesStore.getState().questionDrafts[draftKey]
        ?.leftEmptyQuestionKeys?.[questionKey]) {
        void deleteAttachmentFiles({ projectPath: projectRoot, files: [file] });
        return;
      }
      if (
        !projectRoot ||
        !attachQuestionFile(draftKey, questionKey, file, projectRoot)
      ) {
        void deleteAttachmentFiles({ projectPath: projectRoot, files: [file] });
      } else {
        updateDraft((prev) => ({
          ...prev,
          leftEmptyQuestionKeys: { ...prev.leftEmptyQuestionKeys, [questionKey]: false },
        }));
      }
    },
    [attachQuestionFile, draftKey, projectRoot, updateDraft],
  );

  const removeFile = useCallback(
    (questionKey: string, file: PromptFilePart) => {
      updateDraft((prev) => ({
        ...prev,
        files: {
          ...prev.files,
          [questionKey]: (prev.files?.[questionKey] ?? []).filter(
            (candidate) => candidate.filePath !== file.filePath,
          ),
        },
      }));
      void deleteAttachmentFiles({ projectPath: projectRoot, files: [file] });
    },
    [projectRoot, updateDraft],
  );

  useEffect(() => {
    if (request.questions.length === 0) {
      startTransition(() => setActiveQuestionIndex(0));
      startTransition(() => setActiveOptionIndex(0));
      return;
    }

    startTransition(() =>
      setActiveQuestionIndex((current) => {
        if (current < request.questions.length) return current;
        return 0;
      }),
    );
  }, [request.questions]);

  const getOptionCount = useCallback((question: AgentQuestion) => {
    const mode = getQuestionInputMode(question);
    const blankCount = question.allowLeaveEmpty === false ? 0 : 1;
    if (mode === 'text') return 1 + blankCount;
    if (mode === 'multi-choice')
      return question.options.length + (question.allowFreeform === false ? 0 : 1) + blankCount;
    return question.options.length + (question.allowFreeform === false ? 0 : 2) + blankCount;
  }, []);

  useEffect(() => {
    const question = request.questions[activeQuestionIndex];
    if (!question) return;
    const optionCount = getOptionCount(question);
    startTransition(() =>
      setActiveOptionIndex((current) => {
        if (optionCount === 0) return 0;
        if (current < optionCount) return current;
        return 0;
      }),
    );
  }, [activeQuestionIndex, getOptionCount, request.questions]);

  const activateOption = useCallback(
    ({
      questionIndex,
      optionIndex,
    }: {
      questionIndex: number;
      optionIndex: number;
    }) => {
      setActiveQuestionIndex(questionIndex);
      setActiveOptionIndex(optionIndex);
    },
    [],
  );

  const selectOption = useCallback(
    ({
      questionIndex,
      optionIndex,
    }: {
      questionIndex: number;
      optionIndex: number;
    }) => {
      const question = request.questions[questionIndex];
      if (!question) return false;
      const questionKey = getQuestionKey(question);
      const mode = getQuestionInputMode(question);
      const leaveEmptyIndex =
        mode === 'text'
          ? 1
          : question.options.length + (question.allowFreeform === false ? 0 : 1);

      if (question.allowLeaveEmpty !== false && optionIndex === leaveEmptyIndex) {
        const attached = useTaskMessagesStore.getState().questionDrafts[draftKey]
          ?.files?.[questionKey] ?? [];
        updateDraft((prev) => ({
          ...prev,
          answers: { ...prev.answers, [questionKey]: '' },
          otherAnswers: { ...prev.otherAnswers, [questionKey]: '' },
          notes: { ...prev.notes, [questionKey]: '' },
          files: { ...prev.files, [questionKey]: [] },
          leftEmptyQuestionKeys: { ...prev.leftEmptyQuestionKeys, [questionKey]: true },
        }));
        if (attached.length) {
          void deleteAttachmentFiles({ projectPath: projectRoot, files: attached });
        }
        setOtherOpenByQuestion((prev) => ({ ...prev, [questionKey]: false }));
        setWasFreeformByQuestion((prev) => ({ ...prev, [questionKey]: false }));
        return true;
      }

      updateDraft((prev) => ({
        ...prev,
        leftEmptyQuestionKeys: { ...prev.leftEmptyQuestionKeys, [questionKey]: false },
      }));

      if (optionIndex === question.options.length && question.allowFreeform !== false) {
        updateDraft((prev) => ({
          ...prev,
          answers: { ...prev.answers, [questionKey]: DECIDE_FOR_ME },
          otherAnswers: { ...prev.otherAnswers, [questionKey]: '' },
        }));
        setOtherOpenByQuestion((prev) => ({ ...prev, [questionKey]: false }));
        setWasFreeformByQuestion((prev) => ({
          ...prev,
          [questionKey]: true,
        }));
        return true;
      }

      if (mode === 'text') return false;

      if (mode === 'multi-choice') {
        const label = question.options[optionIndex]?.label;
        if (!label) return false;
        updateDraft((prev) => {
          const selected = getSelectedLabels(prev.answers[questionKey] ?? '').filter(
            (item) => item !== DECIDE_FOR_ME,
          );
          const next = selected.includes(label)
            ? selected.filter((item) => item !== label)
            : [...selected, label];
          return {
            ...prev,
            answers: { ...prev.answers, [questionKey]: JSON.stringify(next) },
          };
        });
        setWasFreeformByQuestion((prev) => ({
          ...prev,
          [questionKey]: false,
        }));
        return true;
      }

      const isOther =
        question.allowFreeform !== false &&
        optionIndex === question.options.length +
          (question.allowLeaveEmpty === false ? 1 : 2);
      setOtherOpenByQuestion((prev) => ({ ...prev, [questionKey]: isOther }));

      if (isOther) {
        setWasFreeformByQuestion((prev) => ({
          ...prev,
          [questionKey]: true,
        }));
        updateDraft((prev) => {
          const current = prev.answers[questionKey] ?? '';
          const matchesOption = question.options.some(
            (option) => option.label === current,
          );
          return matchesOption || current === DECIDE_FOR_ME
            ? { ...prev, answers: { ...prev.answers, [questionKey]: '' } }
            : prev;
        });
        return true;
      }

      const label = question.options[optionIndex]?.label;
      if (!label) return false;
       updateDraft((prev) => ({
         ...prev,
         answers: { ...prev.answers, [questionKey]: label },
       }));
      setWasFreeformByQuestion((prev) => ({
        ...prev,
        [questionKey]: false,
      }));
      return true;
    },
    [draftKey, projectRoot, request.questions, updateDraft],
  );

  const updateTextAnswer = useCallback(
    ({ questionIndex, value }: { questionIndex: number; value: string }) => {
      const question = request.questions[questionIndex];
      if (!question) return;
      updateDraft((prev) => ({
        ...prev,
        answers: { ...prev.answers, [getQuestionKey(question)]: value },
        leftEmptyQuestionKeys: {
          ...prev.leftEmptyQuestionKeys,
          [getQuestionKey(question)]: false,
        },
      }));
    },
    [request.questions, updateDraft],
  );

  const updateOtherAnswer = useCallback(
    ({ questionIndex, value }: { questionIndex: number; value: string }) => {
      const question = request.questions[questionIndex];
      if (!question || question.allowFreeform === false) return;
      const questionKey = getQuestionKey(question);
      const mode = getQuestionInputMode(question);
      updateDraft((prev) => ({
        ...prev,
        leftEmptyQuestionKeys: { ...prev.leftEmptyQuestionKeys, [questionKey]: false },
      }));
      if (mode === 'text' || mode === 'multi-choice') {
        updateDraft((prev) => ({
          ...prev,
          otherAnswers: { ...prev.otherAnswers, [questionKey]: value },
        }));
        if (value.trim()) {
          updateDraft((prev) =>
            prev.answers[questionKey] === DECIDE_FOR_ME
              ? { ...prev, answers: { ...prev.answers, [questionKey]: '' } }
              : prev,
          );
        }
        if (mode === 'multi-choice') {
          setWasFreeformByQuestion((prev) => ({
            ...prev,
            [questionKey]: value.trim().length > 0,
          }));
        }
        return;
      }

      updateDraft((prev) => ({
        ...prev,
        answers: { ...prev.answers, [questionKey]: value },
      }));
      setWasFreeformByQuestion((prev) => ({
        ...prev,
        [questionKey]: true,
      }));
      setOtherOpenByQuestion((prev) => ({ ...prev, [questionKey]: true }));
    },
    [request.questions, updateDraft],
  );

  const closeOtherAnswer = useCallback(
    (questionIndex: number) => {
      const question = request.questions[questionIndex];
      if (!question) return;
      const questionKey = getQuestionKey(question);
      setOtherOpenByQuestion((prev) => ({ ...prev, [questionKey]: false }));
      if (getQuestionInputMode(question) === 'single-choice') {
        updateDraft((prev) => ({
          ...prev,
          answers: { ...prev.answers, [questionKey]: '' },
        }));
        setWasFreeformByQuestion((prev) => ({
          ...prev,
          [questionKey]: false,
        }));
      }
    },
    [request.questions, updateDraft],
  );

  const updateNotes = useCallback(
    ({ questionIndex, value }: { questionIndex: number; value: string }) => {
      const question = request.questions[questionIndex];
      if (!question) return;
      updateDraft((prev) => ({
        ...prev,
        notes: { ...prev.notes, [getQuestionKey(question)]: value },
        leftEmptyQuestionKeys: {
          ...prev.leftEmptyQuestionKeys,
          [getQuestionKey(question)]: false,
        },
      }));
    },
    [request.questions, updateDraft],
  );

  const openNotes = useCallback(
    (questionIndex: number) => {
      const question = request.questions[questionIndex];
      if (!question) return;
      setNotesOpenByQuestion((prev) => ({
        ...prev,
        [getQuestionKey(question)]: true,
      }));
    },
    [request.questions],
  );

  const closeNotes = useCallback(
    (questionIndex: number) => {
      const question = request.questions[questionIndex];
      if (!question) return;
      setNotesOpenByQuestion((prev) => ({
        ...prev,
        [getQuestionKey(question)]: false,
      }));
    },
    [request.questions],
  );

  const moveActiveOption = useCallback(
    (offset: 1 | -1) => {
      const question = request.questions[activeQuestionIndex];
      if (!question) return false;
      const optionCount = getOptionCount(question);
      if (optionCount === 0) return false;

      setActiveOptionIndex((current) => {
        return (current + offset + optionCount) % optionCount;
      });
      return true;
    },
    [activeQuestionIndex, getOptionCount, request.questions],
  );

  const activateCurrentOption = useCallback(() => {
    return selectOption({
      questionIndex: activeQuestionIndex,
      optionIndex: activeOptionIndex,
    });
  }, [activeOptionIndex, activeQuestionIndex, selectOption]);

  const allAnswered = request.questions.every((question) => {
    const key = getQuestionKey(question);
    return isQuestionAnswered({
      question,
      value: answers[key],
      other: otherAnswers[key],
      leftEmpty: !!leftEmptyQuestionKeys[key],
      hasFiles: (files?.[key]?.length ?? 0) > 0,
    });
  });
  const answeredCount = request.questions.filter((question) => {
    const key = getQuestionKey(question);
    return isQuestionAnswered({
      question,
      value: answers[key],
      other: otherAnswers[key],
      leftEmpty: !!leftEmptyQuestionKeys[key],
      hasFiles: (files?.[key]?.length ?? 0) > 0,
    });
  }).length;

  const submitAnswers = async () => {
    if (!allAnswered || uploadingCount > 0) return;
    // Keyed per request, not per task: sibling steps of the same task can each
    // have their own question in flight concurrently.
    if (!tryStartQuestionResponse(draftKey)) return;
    try {
      const effectiveWasFreeformByQuestion = { ...wasFreeformByQuestion };
      for (const question of request.questions) {
        const key = getQuestionKey(question);
        const value = answers[key];
        const isCustomSingleChoice =
          getQuestionInputMode(question) === 'single-choice' &&
          !!value?.trim() &&
          value !== DECIDE_FOR_ME &&
          !question.options.some((option) => option.label === value);
        if (
          value === DECIDE_FOR_ME ||
          isCustomSingleChoice ||
          otherAnswers[key]?.trim()
        ) {
          effectiveWasFreeformByQuestion[key] = true;
        }
      }

      const responseResult = await onRespond(request.requestId, {
        ...buildQuestionResponse({
          questions: request.questions,
          answers,
          customAnswers: otherAnswers,
          notes,
          wasFreeformByQuestion: effectiveWasFreeformByQuestion,
          leftEmptyQuestionKeys,
        }),
        files,
      });
      if (responseResult !== false) {
        clearQuestionDraft(draftKey, draft ?? null);
      }
    } finally {
      finishQuestionResponse(draftKey);
    }
  };

  const handleSubmit = () => {
    if (!allAnswered || uploadingCount > 0) return false;
    void submitAnswers();
    return true;
  };

  useCommands('question-options', [
    {
      label: 'Select Previous Question Option',
      shortcut: ['left', 'up'],
      hideInCommandPalette: true,
      ignoreIfInput: true,
      handler: () => moveActiveOption(-1),
    },
    {
      label: 'Select Next Question Option',
      shortcut: ['right', 'down'],
      hideInCommandPalette: true,
      ignoreIfInput: true,
      handler: () => moveActiveOption(1),
    },
    {
      label: 'Activate Question Option',
      shortcut: 'enter',
      hideInCommandPalette: true,
      ignoreIfInput: true,
      handler: activateCurrentOption,
    },
    {
      label: 'Submit Question Answers',
      shortcut: 'cmd+enter',
      hideInCommandPalette: true,
      handler: handleSubmit,
    },
  ]);

  return (
    <div className="space-y-2">
      <QuestionContextReminder
        content={request.contextReminder}
        projectRoot={projectRoot}
      />
      <div className="overflow-hidden rounded-xl border border-white/10 bg-bg-2/95 shadow-[0_18px_50px_-30px_rgba(0,0,0,0.8)]">
        <div className="space-y-2.5 px-3 py-2.5">
          {request.questions.map((question, index) => {
            const questionKey = getQuestionKey(question);
            const isAnswered = isQuestionAnswered({
              question,
              value: answers[questionKey],
              other: otherAnswers[questionKey],
              leftEmpty: !!leftEmptyQuestionKeys[questionKey],
            });

            return (
              <section key={questionKey} className="space-y-1.5">
              <header className="flex items-center gap-1.5">
                <span
                  className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] leading-none transition-colors ${
                    isAnswered
                      ? 'border-teal-400/50 bg-teal-400/10 text-teal-300'
                      : 'border-white/10 text-ink-3'
                  }`}
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="text-[13px] font-semibold leading-tight text-ink-0">
                  {question.question}
                </h3>
              </header>
              <QuestionInput
                question={question}
                questionIndex={index}
                value={answers[questionKey] || ''}
                otherValue={otherAnswers[questionKey] || ''}
                notesValue={notes[questionKey] || ''}
                isNotesOpen={!!notesOpenByQuestion[questionKey]}
                isOtherOpen={!!otherOpenByQuestion[questionKey]}
                isLeftEmptySelected={!!leftEmptyQuestionKeys[questionKey]}
                onActivate={activateOption}
                onSelectOption={selectOption}
                onTextChange={updateTextAnswer}
                onOtherChange={updateOtherAnswer}
                onCloseOther={closeOtherAnswer}
                onNotesChange={updateNotes}
                onOpenNotes={openNotes}
                onCloseNotes={closeNotes}
              />
              {question.allowFileAttachments !== false && (
                <QuestionAttachments
                  files={files?.[questionKey] ?? EMPTY_FILES}
                  projectRoot={projectRoot}
                  disabled={isResponding}
                  onAttach={(file) => attachFile(questionKey, file)}
                  onRemove={(file) => removeFile(questionKey, file)}
                  onUploadingChange={(delta) => {
                    if (delta > 0) startQuestionFileUploads(draftKey, delta);
                    else finishQuestionFileUpload(draftKey);
                  }}
                />
              )}
              </section>
            );
          })}
        </div>
        <div className="flex items-center gap-2.5 border-t border-white/10 px-3 py-2.5">
          <button
            type="button"
            onClick={submitAnswers}
            disabled={!allAnswered || uploadingCount > 0}
            className="flex items-center gap-2 rounded-lg bg-teal-300 px-3 py-1.5 text-[13px] font-bold text-bg-0 transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-ink-3 disabled:hover:brightness-100"
          >
            Submit answers
            <Kbd
              shortcut="cmd+enter"
              className="border-bg-0/20 bg-bg-0/10 text-bg-0"
            />
          </button>
          <span className="text-xs text-ink-3">
            {request.questions.length} questions · {answeredCount} answered
          </span>
        </div>
      </div>
    </div>
  );
}
