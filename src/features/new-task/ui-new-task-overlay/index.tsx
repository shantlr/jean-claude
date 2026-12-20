import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { ChevronRight, Eye, Search } from 'lucide-react';
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import React, {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { CSS as DndCSS } from '@dnd-kit/utilities';
import FocusLock from 'react-focus-lock';

import {
  BranchOrTaskSelect,
  type BranchOrTaskSelection,
} from '@/common/ui/branch-or-task-select';
import {
  type ComposerFileComment,
  synthesizeFileCommentsPrompt,
  useComposerFileCommentCount,
  useComposerFileComments,
  useComposerFileCommentsStore,
} from '@/stores/composer-file-comments';
import {
  type ConfiguredWorkItemProject,
  CURRENT_ITERATION_DEFAULT_FILTERS,
  WORK_ITEM_SELECTION_EXCLUDE_TYPES,
  WorkItemWorkspace,
} from '@/features/work-item/ui-work-item-workspace';
import {
  deleteAttachmentFiles,
  deleteRelocatedAttachmentFiles,
  findMissingAttachmentPaths,
} from '@/lib/prompt-attachment-cleanup';
import {
  isPastedPromptFilename,
  removePastedPromptPlaceholder,
} from '@/lib/pasted-prompt-placeholders';
import {
  expandFeatureReferencesInPrompt,
  getReferencedFeatures,
  type PreparedProjectFeatures,
  prepareProjectFeatureReferences,
} from '@/lib/prompt-feature-context';
import {
  getDefaultInteractionMode,
  renormalizeDraftInteractionMode,
} from '@/lib/default-interaction-mode';
import {
  getDescriptionHtml,
  getReproStepsHtml,
  getState,
  getTitle,
  getWorkItemType,
} from '@shared/work-item-field-types';
import {
  getModelsForBackend,
  getModelThinkingCapabilities,
} from '@/features/agent/ui-backend-selector';
import {
  getThinkingEffortOptions,
  normalizeThinkingEffortForModel,
} from '@shared/thinking-settings';
import {
  type InputMode,
  useNewTaskDraftMetadata,
  useNewTaskDraftStore,
} from '@/stores/new-task-draft';
import { useProfileActivation } from '@/features/new-task/use-profile-activation';
import {
  KeyboardLayerProvider,
  useKeyboardLayer,
} from '@/common/context/keyboard-bindings';
import {
  normalizeInteractionModeForBackend,
  type Project,
  type ProjectFeatureMap,
  type ThinkingEffort,
} from '@shared/types';
import type {
  PromptFilePart,
  PromptImagePart,
} from '@shared/agent-backend-types';
import {
  PromptTextarea,
  type PromptTextareaProps,
  type PromptTextareaRef,
} from '@/features/common/ui-prompt-textarea';
import {
  RateLimitSwapPreview,
  resolveRateLimitSwapSelection,
  useRateLimitSwapPreview,
} from '@/features/agent/ui-rate-limit-swap-preview';
import {
  resolveSnippetTemplate,
  type SnippetVariableContext,
} from '@/lib/resolve-snippet-template';
import {
  useActiveProjects,
  useProjectBranches,
  useProjectFeatureMap,
  useReorderProjects,
} from '@/hooks/use-projects';
import {
  useBackendsSetting,
  useCompletionSetting,
  usePromptSnippetsSetting,
} from '@/hooks/use-settings';
import {
  useCreateFeedNote,
  useCreateWorkItemVerificationNote,
} from '@/hooks/use-feed-notes';
import { useCreateTaskWithWorktree, useProjectTasks } from '@/hooks/use-tasks';
import {
  useRelatedTestCasesForWorkItems,
  useWorkItemComments,
  useWorkItems,
} from '@/hooks/use-work-items';
import { api } from '@/lib/api';
import type { AzureDevOpsWorkItem } from '@/lib/api';
import { BackendModelPresetPicker } from '@/features/agent/ui-backend-model-preset-picker';
import { buildAttachedFilesXml } from '@/lib/file-attachment-utils';
import { Button } from '@/common/ui/button';
import { compressImage } from '@/lib/image-compression';
import { findMatchingBackendModelPresetId } from '@/features/agent/ui-backend-preset-selector';
import { getOriginalTaskAgentMemoryPrompt } from '@/lib/agent-memory-prompt-input';
import { Kbd } from '@/common/ui/kbd';
import { Modal } from '@/common/ui/modal';
import { ModelProfileSwitcher } from '@/features/agent/ui-model-profile-switcher';
import { ModeSelector } from '@/features/agent/ui-mode-selector';
import { NewTaskMoreMenu } from '@/features/new-task/ui-new-task-more-menu';
import {
  listSelectableProfiles,
  type ProfilePreset,
  readProjectProfilePick,
} from '@shared/model-profiles';
import { ProjectLogoBackground } from '@/features/project/ui-project-logo';
import { resolveAgentModelSelection } from '@/lib/default-models';
import { resolveBackendModelSelection } from '@/features/agent/utils-backend-model-selection';
import { ThinkingSelector } from '@/features/agent/ui-thinking-selector';
import { useBackendModels } from '@/hooks/use-backend-models';
import { useBackgroundJobsStore } from '@/stores/background-jobs';
import { useToastStore } from '@/stores/toasts';
import { downloadWorkItemPromptAttachments } from '@/lib/work-item-prompt-attachments';
import { useCommands } from '@/common/hooks/use-commands';
import { useDeleteProjectTodo } from '@/hooks/use-project-todos';
import {
  ACTIVE_MODEL_PROFILE_QUERY_KEY,
  PROJECT_MODEL_PROFILE_SELECTIONS_QUERY_KEY,
  useActivateModelProfile,
  useEffectiveModelProfile,
} from '@/hooks/use-model-profiles';
import type { ProjectModelProfileSelectionsSetting } from '@shared/types';
import { useProjectCanCreateWorktree } from '@/hooks/use-project-git';
import { useProjectSkills } from '@/hooks/use-skills';
import { useShrinkToTarget } from '@/common/hooks/use-shrink-to-target';



import {
  buildWorkItemSnippetContext,
  expandTemplate,
  extractWorkItemImageUrls,
  generateInitialTemplate,
  getWorkItemCommentSelectionId,
  PromptComposer,
} from '../ui-prompt-composer';
import { ComposerFileExplorer } from '../ui-composer-file-explorer';


// Check if project has work items linked
function projectHasWorkItems(project: Project | null): boolean {
  if (!project) return false;
  return !!(
    project.workItemProviderId &&
    project.workItemProjectId &&
    project.workItemProjectName
  );
}

const EMPTY_PROMPT_FILES: PromptFilePart[] = [];
/** Stable fallback so a fresh `[]` doesn't defeat the workspace's memoization. */
const EMPTY_WORK_ITEM_IDS: string[] = [];
/** Stable fallbacks for the active profile's presets / quick list. */
const EMPTY_PROFILE_PRESETS: ProfilePreset[] = [];
const EMPTY_QUICK_PRESET_IDS: string[] = [];

const FinalPromptPreviewButton = memo(function FinalPromptPreviewButton({
  getPrompt,
  projectRoot,
  preparedFeatures,
  referencedFeatureCount,
  fileComments,
  files,
}: {
  getPrompt: () => string;
  projectRoot: string | null | undefined;
  preparedFeatures: PreparedProjectFeatures;
  referencedFeatureCount: number;
  fileComments: ComposerFileComment[];
  files: PromptFilePart[];
}) {
  const [isOpen, setIsOpen] = useState(false);

  const fileContextParts = useMemo(
    () => synthesizeFileCommentsPrompt(fileComments, projectRoot ?? undefined),
    [fileComments, projectRoot],
  );

  const fileCommentText = useMemo(() => {
    const textPart = fileContextParts?.find((part) => part.type === 'text');
    return textPart?.type === 'text' ? textPart.text : '';
  }, [fileContextParts]);

  const finalPromptPreview = useMemo(() => {
    if (!isOpen) return '';

    let finalPrompt = getPrompt();
    if (fileCommentText) {
      finalPrompt = finalPrompt.trim()
        ? `${finalPrompt}\n\n${fileCommentText}`
        : fileCommentText;
    }
    finalPrompt = expandFeatureReferencesInPrompt({
      text: finalPrompt,
      preparedFeatures,
    });
    finalPrompt += buildAttachedFilesXml(files);
    return finalPrompt;
  }, [isOpen, getPrompt, fileCommentText, preparedFeatures, files]);

  const hasGeneratedContext =
    referencedFeatureCount > 0 ||
    fileComments.length > 0 ||
    files.length > 0;
  if (!hasGeneratedContext) return null;

  return (
    <>
      <button
        type="button"
        className="border-glass-border bg-glass-light text-ink-2 hover:bg-glass-medium hover:text-ink-1 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors"
        onClick={() => setIsOpen(true)}
      >
        <Eye className="h-3 w-3" />
        <span className="text-acc font-mono text-[10px]">Preview</span>
        <span className="text-ink-3 text-[10px]">final prompt</span>
        {referencedFeatureCount > 0 && (
          <span className="bg-acc-soft text-acc rounded px-1.5 py-px font-mono text-[10px]">
            {referencedFeatureCount} feat
          </span>
        )}
        {fileComments.length > 0 && (
          <span className="bg-glass-medium text-ink-3 rounded px-1.5 py-px font-mono text-[10px]">
            {fileComments.length} comments
          </span>
        )}
        {files.length > 0 && (
          <span className="bg-glass-medium text-ink-3 rounded px-1.5 py-px font-mono text-[10px]">
            {files.length} files
          </span>
        )}
      </button>

      <Modal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title="Final prompt preview"
        size="lg"
        contentClassName="min-h-0 overflow-hidden p-0"
      >
        <div className="flex max-h-[70vh] min-h-0 flex-col">
          <div className="border-glass-border text-ink-3 flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 font-mono text-[10px]">
            <span>{finalPromptPreview.length.toLocaleString()} chars</span>
            <span>
              ~{Math.ceil(finalPromptPreview.length / 4).toLocaleString()}{' '}
              tokens
            </span>
            {referencedFeatureCount > 0 && (
              <span>{referencedFeatureCount} feature refs</span>
            )}
            {fileComments.length > 0 && (
              <span>{fileComments.length} comments</span>
            )}
            {files.length > 0 && <span>{files.length} files</span>}
          </div>
          <pre className="text-ink-2 flex-1 overflow-auto p-4 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
            {finalPromptPreview}
          </pre>
        </div>
      </Modal>
    </>
  );
});

// Auto-detect input mode based on selection
function getAutoInputMode(
  selectedProjectId: string | null,
  projects: Project[],
): InputMode {
  // Note mode always uses prompt-style input
  if (selectedProjectId === null) return 'prompt';

  const project = projects.find((p) => p.id === selectedProjectId);
  if (!project) return 'prompt';

  // Project with work items linked shows search mode
  if (projectHasWorkItems(project)) return 'search';

  // Project without work items shows prompt mode
  return 'prompt';
}

// Placeholder text based on input mode
function getPlaceholder({
  mode,
  isNoteMode,
}: {
  mode: InputMode;
  isNoteMode: boolean;
}): string {
  if (isNoteMode) return 'Write a note...';
  return mode === 'search' ? 'Search work items...' : 'Describe your task...';
}

function getImageIdentity(image: PromptImagePart): string {
  return `${image.filename ?? ''}:${image.storageData ?? image.data}`;
}

function NewTaskPromptInput({
  draftKey,
  inputMode,
  isNoteMode,
  selectedProject,
  projectSkills,
  completionEnabled,
  selectedProjectFeatureMap,
  preparedFeatures,
  images,
  files,
  promptSnippets,
  snippetVariableContext,
  fileComments,
  promptInputRef,
  onKeyDown,
  onImageAttach,
  onImageRemove,
  onFileAttach,
  onFileRemove,
  onAutocompleteOpenChange,
  hasCreateTaskError,
  resetCreateTaskError,
}: {
  draftKey: string;
  inputMode: InputMode;
  isNoteMode: boolean;
  selectedProject: Project | null;
  projectSkills: PromptTextareaProps['skills'];
  completionEnabled: boolean;
  selectedProjectFeatureMap: ProjectFeatureMap | null;
  preparedFeatures: PreparedProjectFeatures;
  images: PromptImagePart[] | undefined;
  files: PromptFilePart[] | undefined;
  promptSnippets: PromptTextareaProps['promptSnippets'];
  snippetVariableContext: SnippetVariableContext;
  fileComments: ComposerFileComment[];
  promptInputRef: React.RefObject<PromptTextareaRef | null>;
  onKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement>;
  onImageAttach: (image: PromptImagePart) => void;
  onImageRemove: (index: number) => void;
  onFileAttach: (file: PromptFilePart) => void;
  onFileRemove: (index: number) => void;
  onAutocompleteOpenChange: (isOpen: boolean) => void;
  hasCreateTaskError: boolean;
  resetCreateTaskError: () => void;
}) {
  const prompt = useNewTaskDraftStore(
    (state) => state.drafts[draftKey]?.prompt ?? '',
  );
  const setDraft = useNewTaskDraftStore((state) => state.setDraft);
  const referencedFeatures = useMemo(
    () => getReferencedFeatures({ text: prompt, preparedFeatures }),
    [prompt, preparedFeatures],
  );

  // Keep the latest prompt in a ref so the preview button (memoized) doesn't
  // re-render on every keystroke; it reads the prompt lazily when opened.
  const promptRef = useRef(prompt);
  useEffect(() => {
    promptRef.current = prompt;
  }, [prompt]);
  const getPrompt = useCallback(() => promptRef.current, []);

  const handlePromptChange = useCallback(
    (nextPrompt: string) => {
      if (hasCreateTaskError) {
        resetCreateTaskError();
      }
      setDraft(draftKey, { prompt: nextPrompt });
    },
    [draftKey, hasCreateTaskError, resetCreateTaskError, setDraft],
  );

  return (
    <div className="flex shrink-0 flex-col">
      <div className="flex flex-1 flex-col">
        <PromptTextarea
          ref={promptInputRef}
          value={prompt}
          onChange={handlePromptChange}
          onKeyDown={onKeyDown}
          placeholder={getPlaceholder({
            mode: inputMode,
            isNoteMode,
          })}
          skills={projectSkills}
          showCommands={false}
          maxHeight={320}
          projectRoot={selectedProject?.path ?? null}
          enableFilePathAutocomplete
          enableCompletion={completionEnabled}
          projectId={selectedProject?.id}
          featureMap={selectedProjectFeatureMap}
          preparedFeatures={preparedFeatures}
          referencedFeatures={referencedFeatures}
          images={images}
          onImageAttach={onImageAttach}
          onImageRemove={onImageRemove}
          files={files}
          onFileAttach={onFileAttach}
          onFileRemove={onFileRemove}
          promptSnippets={promptSnippets}
          snippetVariableContext={snippetVariableContext}
          onAutocompleteOpenChange={onAutocompleteOpenChange}
          containerClassName={`px-[18px] pt-3.5 ${selectedProject ? 'pb-2' : 'pb-3.5'}`}
          className="text-ink-1 placeholder-ink-3 border-transparent bg-transparent px-0 py-0 text-sm focus:border-transparent focus:ring-0 focus:outline-none"
        />
        {!isNoteMode && selectedProject && (
          <div className="px-[18px] pb-3.5">
            <FinalPromptPreviewButton
              getPrompt={getPrompt}
              projectRoot={selectedProject.path}
              preparedFeatures={preparedFeatures}
              referencedFeatureCount={referencedFeatures.length}
              fileComments={fileComments}
              files={files ?? EMPTY_PROMPT_FILES}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Owns the work-item search text. Kept separate from the overlay (like
 * `NewTaskPromptInput`) so typing re-renders only this input instead of the
 * whole overlay tree, the project grid and the work item list/board.
 */
function NewTaskSearchInput({
  draftKey,
  inputRef,
  placeholder,
  onKeyDown,
  hasCreateTaskError,
  resetCreateTaskError,
}: {
  draftKey: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  placeholder: string;
  onKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement>;
  hasCreateTaskError: boolean;
  resetCreateTaskError: () => void;
}) {
  const value = useNewTaskDraftStore(
    (state) => state.drafts[draftKey]?.workItemsFilter ?? '',
  );
  const setDraft = useNewTaskDraftStore((state) => state.setDraft);

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (hasCreateTaskError) {
        resetCreateTaskError();
      }
      setDraft(draftKey, { workItemsFilter: event.target.value });
    },
    [draftKey, hasCreateTaskError, resetCreateTaskError, setDraft],
  );

  return (
    <div
      className="flex shrink-0 items-center gap-2.5 px-[18px] py-3.5"
      style={{ borderBottom: '1px solid oklch(1 0 0 / 0.04)' }}
    >
      <Search
        className="h-3.5 w-3.5 shrink-0"
        style={{ color: 'oklch(0.55 0.01 280)' }}
      />
      <textarea
        ref={inputRef}
        value={value}
        onChange={handleChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="text-ink-1 placeholder-ink-3 field-sizing-content max-h-[40svh] min-h-[1lh] flex-1 resize-none bg-transparent text-sm outline-none"
        style={{
          caretColor: 'oklch(0.78 0.18 295)',
          letterSpacing: '-0.005em',
        }}
      />
    </div>
  );
}

function getProjectGridColumns(): number {
  if (typeof window === 'undefined') return 8;
  if (window.innerWidth >= 1024) return 10;
  if (window.innerWidth >= 640) return 8;
  return 7;
}

export function NewTaskOverlay({
  onClose,
  onDiscardDraft,
}: {
  onClose: () => void;
  onDiscardDraft: () => void;
}) {
  const layer = useKeyboardLayer('overlay', {
    exclusive: true,
    passthrough: ['global-nav'],
  });

  const {
    selectedProjectId,
    draft,
    setSelectedProjectId,
    updateDraft,
    clearDraft,
  } = useNewTaskDraftMetadata();
  const draftKey = selectedProjectId ?? 'all';
  const userTouchedSelectionRef = useRef(false);

  const { data: projects = [], isLoading: projectsLoading } =
    useActiveProjects();
  const reorderProjectsMutation = useReorderProjects();
  const createTaskMutation = useCreateTaskWithWorktree();
  const createNoteMutation = useCreateFeedNote();
  const createVerificationNoteMutation = useCreateWorkItemVerificationNote();
  const deleteBacklogTodo = useDeleteProjectTodo();
  const queryClient = useQueryClient();

  useEffect(() => {
    userTouchedSelectionRef.current = false;
  }, [selectedProjectId]);
  const addRunningJob = useBackgroundJobsStore((state) => state.addRunningJob);
  const markJobSucceeded = useBackgroundJobsStore(
    (state) => state.markJobSucceeded,
  );
  const markJobFailed = useBackgroundJobsStore((state) => state.markJobFailed);
  const updateTaskCreationInput = useBackgroundJobsStore(
    (state) => state.updateTaskCreationInput,
  );
  const addToast = useToastStore((state) => state.addToast);

  const { data: completionSetting } = useCompletionSetting();
  const { data: promptSnippets = [] } = usePromptSnippetsSetting();

  const searchInputRef = useRef<HTMLTextAreaElement>(null);
  const promptInputRef = useRef<PromptTextareaRef>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const workItemImageFetchSessionRef = useRef(0);
  const startingTaskRef = useRef(false);
  const [isPreparingTask, setIsPreparingTask] = useState(false);
  const [isPromptAutocompleteOpen, setIsPromptAutocompleteOpen] =
    useState(false);
  const [highlightedWorkItemId, setHighlightedWorkItemId] = useState<
    string | null
  >(null);
  // Set by WorkItemWorkspace so Escape pops its details pane stack first.
  const workItemEscapeInterceptorRef = useRef<(() => boolean) | null>(null);


  const { triggerAnimation } = useShrinkToTarget({
    panelRef,
    targetSelector: '[data-animation-target="jobs-button"]',
  });

  // Prompt template state (not persisted - derived from selections)
  // null = user has not edited it yet, fall back to the derived default
  const [promptTemplateOverride, setPromptTemplate] = useState<string | null>(
    null,
  );

  // Sort projects by sortOrder
  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => a.sortOrder - b.sortOrder),
    [projects],
  );

  // Tab options: null (Note) + project IDs
  const tabOptions = useMemo<(string | null)[]>(
    () => [null, ...sortedProjects.map((p) => p.id)],
    [sortedProjects],
  );

  // Current tab index
  const currentTabIndex = tabOptions.indexOf(selectedProjectId);

  // Selected project object
  const selectedProject = useMemo(
    () =>
      selectedProjectId
        ? (projects.find((p) => p.id === selectedProjectId) ?? null)
        : null,
    [selectedProjectId, projects],
  );
  useEffect(() => {
    if (projectsLoading || selectedProjectId === null || selectedProject) {
      return;
    }

    setSelectedProjectId(projects[0]?.id ?? null);
  }, [
    projects,
    projectsLoading,
    selectedProject,
    selectedProjectId,
    setSelectedProjectId,
  ]);
  const snippetVariableContext: SnippetVariableContext = useMemo(
    () => ({
      project: selectedProject
        ? { name: selectedProject.name, path: selectedProject.path }
        : undefined,
    }),
    [selectedProject],
  );
  const isNoteMode = selectedProjectId === null;
  const { data: selectedProjectFeatureMap = null } =
    useProjectFeatureMap(selectedProjectId);
  const preparedProjectFeatures = useMemo(
    () => prepareProjectFeatureReferences(selectedProjectFeatureMap),
    [selectedProjectFeatureMap],
  );

  // Fetch work items for the selected project (used for navigation)
  const { data: workItems = [] } = useWorkItems({
    providerId: selectedProject?.workItemProviderId ?? '',
    projectId: selectedProject?.workItemProjectId ?? '',
    projectName: selectedProject?.workItemProjectName ?? '',
    filters: {
      excludeWorkItemTypes: ['Test Suite', 'Test Case', 'Epic', 'Feature'],
    },
  });

  // Not just "is a git repo": a repo with no commits has nothing to branch
  // from, so `git worktree add` would fail after the task was already created.
  const {
    data: canCreateWorktree = false,
    isFetching: isGitRepositoryFetching,
  } = useProjectCanCreateWorktree(selectedProjectId);

  // Fetch branches for the selected project
  const { data: branchInfos = [], isFetching: branchesFetching } =
    useProjectBranches(canCreateWorktree ? selectedProjectId : null);
  const branches = useMemo(() => branchInfos.map((b) => b.name), [branchInfos]);

  // Fetch active tasks for the selected project (for parent task selection)
  const { data: projectTasks = [] } = useProjectTasks(selectedProjectId ?? '');
  const activeProjectTasks = useMemo(
    () =>
      projectTasks.filter(
        (t) =>
          t.status !== 'completed' && t.status !== 'errored' && t.branchName,
      ),
    [projectTasks],
  );

  // Get selected work items objects
  const selectedWorkItems = useMemo(() => {
    const ids = draft?.workItemIds ?? [];
    return workItems.filter((wi) => ids.includes(wi.id.toString()));
  }, [workItems, draft?.workItemIds]);

  // Fetch comments for selected work items
  const workItemIdNumbers = useMemo(
    () => (draft?.workItemIds ?? []).map(Number).filter((n) => !isNaN(n)),
    [draft?.workItemIds],
  );

  const { data: workItemComments = [], isLoading: isLoadingComments } =
    useWorkItemComments({
      providerId: selectedProject?.workItemProviderId ?? null,
      projectName: selectedProject?.workItemProjectName ?? null,
      workItemIds: workItemIdNumbers,
    });

  // Fetch related test cases for selected work items (used in snippet context)
  const { data: testCasesByWorkItem = {} } = useRelatedTestCasesForWorkItems({
    providerId: selectedProject?.workItemProviderId ?? null,
    projectName: selectedProject?.workItemProjectName ?? null,
    workItemIds: workItemIdNumbers,
  });

  const selectedWorkItemIdsSignature = useMemo(
    () => [...(draft?.workItemIds ?? [])].sort().join(','),
    [draft?.workItemIds],
  );
  const previousSelectedWorkItemIdsSignatureRef = useRef<string | null>(null);

  // Identity of the compose-step seeding (project + selected work items), so we
  // seed the prompt template at most once per selection and never overwrite
  // what the user typed.
  const composeSeedKey = `${selectedProjectId ?? 'all'}:${selectedWorkItemIdsSignature}`;
  const seededComposeKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (previousSelectedWorkItemIdsSignatureRef.current === null) {
      previousSelectedWorkItemIdsSignatureRef.current =
        selectedWorkItemIdsSignature;
      return;
    }

    if (
      previousSelectedWorkItemIdsSignatureRef.current !==
      selectedWorkItemIdsSignature
    ) {
      previousSelectedWorkItemIdsSignatureRef.current =
        selectedWorkItemIdsSignature;
      updateDraft({ selectedCommentIds: undefined });
    }
  }, [selectedWorkItemIdsSignature, updateDraft]);

  // Auto-select all comments when they first load
  useEffect(() => {
    if (
      workItemComments.length > 0 &&
      (draft?.selectedCommentIds === undefined ||
        draft?.selectedCommentIds === null)
    ) {
      updateDraft({
        selectedCommentIds: workItemComments.map(getWorkItemCommentSelectionId),
      });
    }
  }, [workItemComments, draft?.selectedCommentIds, updateDraft]);

  // Input mode from draft, constrained by selection capabilities
  // - note selected: force prompt mode
  // - project without work items: force prompt mode
  // - project with work items: use draft.inputMode
  const canToggleMode =
    selectedProjectId !== null && projectHasWorkItems(selectedProject);
  const inputMode = canToggleMode
    ? (draft?.inputMode ?? 'search')
    : getAutoInputMode(selectedProjectId, projects);

  // Current search step (only relevant in search mode)
  const searchStep = draft?.searchStep ?? 'select';

  // Effective prompt template: what the user typed, else the default generated
  // from the selected work items. Deriving it (instead of seeding via effect)
  // also covers entry points that jump straight to the compose step, e.g.
  // "Create task" from the Azure board details pane.
  const promptTemplate =
    promptTemplateOverride ??
    (inputMode === 'search' &&
    searchStep === 'compose' &&
    selectedWorkItems.length > 0 &&
    selectedWorkItems.length === (draft?.workItemIds ?? []).length
      ? generateInitialTemplate(draft?.workItemIds ?? [])
      : '');

  // Toggle input mode
  const toggleInputMode = useCallback(() => {
    if (!canToggleMode) return;
    const newMode = inputMode === 'search' ? 'prompt' : 'search';
    updateDraft({ inputMode: newMode });
  }, [inputMode, canToggleMode, updateDraft]);

  // File comments for the selected project
  const fileCommentCount = useComposerFileCommentCount(selectedProjectId ?? '');
  const fileComments = useComposerFileComments(selectedProjectId ?? '');
  const currentCreateWorktree =
    canCreateWorktree && (draft?.createWorktree ?? true);
  const currentUseExistingBranch =
    currentCreateWorktree && (draft?.useExistingBranch ?? false);
  const selectableBranchInfos = useMemo(
    () =>
      currentUseExistingBranch
        ? branchInfos.filter((branch) => !branch.isCheckedOut)
        : branchInfos,
    [branchInfos, currentUseExistingBranch],
  );
  const isWorktreeDataFetching =
    isGitRepositoryFetching || (currentCreateWorktree && branchesFetching);

  // Check if we can advance to compose step
  const canAdvanceToCompose = useMemo(() => {
    if (inputMode !== 'search') return false;
    if (searchStep !== 'select') return false;
    return (draft?.workItemIds ?? []).length > 0;
  }, [inputMode, searchStep, draft?.workItemIds]);

  // Navigate project tabs
  const navigateTab = useCallback(
    (direction: 'next' | 'prev') => {
      const newIndex =
        direction === 'next'
          ? (currentTabIndex + 1) % tabOptions.length
          : (currentTabIndex - 1 + tabOptions.length) % tabOptions.length;
      setSelectedProjectId(tabOptions[newIndex]);
    },
    [currentTabIndex, tabOptions, setSelectedProjectId],
  );

  const navigateTabRow = useCallback(
    (direction: 'up' | 'down') => {
      if (currentTabIndex < 0) return;

      const columns = getProjectGridColumns();
      const newIndex =
        direction === 'up'
          ? Math.max(0, currentTabIndex - columns)
          : Math.min(tabOptions.length - 1, currentTabIndex + columns);

      setSelectedProjectId(tabOptions[newIndex]);
    },
    [currentTabIndex, tabOptions, setSelectedProjectId],
  );

  // Toggle worktree checkbox
  const currentUpdateWorkItemStatus = draft?.updateWorkItemStatus ?? true;
  const currentShowFileExplorer = draft?.showFileExplorer ?? false;
  const toggleWorktree = useCallback(
    (checked: boolean) => {
      updateDraft({ createWorktree: checked });
    },
    [updateDraft],
  );

  // Handle branch or parent task selection
  const handleBranchOrTaskChange = useCallback(
    (selection: BranchOrTaskSelection) => {
      if (selection.type === 'task') {
        updateDraft({
          parentTaskId: selection.taskId,
          sourceBranch: selection.taskBranch || null,
        });
      } else {
        updateDraft({
          parentTaskId: null,
          sourceBranch: selection.branch,
        });
      }
    },
    [updateDraft],
  );

  // Enabled backends from settings
  const { data: backendsSetting } = useBackendsSetting();
  const {
    profile: effectiveProfile,
    profiles,
    effectiveProfileId,
    projectProfileId,
  } = useEffectiveModelProfile(selectedProjectId);
  const activateProfile = useActivateModelProfile(selectedProjectId);
  // Revision 1: presets and the quick list are owned by a profile, and the one
  // that counts here is the *effective* profile — the project may pin a
  // different profile than the globally active one.
  const profilePresets = effectiveProfile?.presets ?? EMPTY_PROFILE_PRESETS;
  const quickPresetIds =
    effectiveProfile?.quickPresetIds ?? EMPTY_QUICK_PRESET_IDS;
  const { data: effectivePolicy } = useQuery({
    queryKey: ['projects', 'effective-model-policy', selectedProjectId],
    queryFn: () => api.projects.getEffectivePolicy(selectedProjectId as string),
    enabled: Boolean(selectedProjectId),
  });

  const {
    selectProfile,
    pendingProfileRef,
    waitForPendingActivations,
    clearPendingProfile,
  } = useProfileActivation({
    draftKey,
    updateDraft,
    activate: activateProfile.mutateAsync,
    addToast,
    userTouchedSelectionRef,
  });

  useEffect(() => {
    if (
      pendingProfileRef.current?.draftKey === draftKey &&
      pendingProfileRef.current.profileId === effectiveProfileId
    ) {
      clearPendingProfile();
    }
  }, [clearPendingProfile, draftKey, effectiveProfileId, pendingProfileRef]);

  const cycleProfile = useCallback(() => {
    if (selectedProjectId && !effectivePolicy) return;
    const selectable = listSelectableProfiles({
      profiles,
      policy: effectivePolicy?.policy,
    });
    if (selectable.length === 0) return;

    const currentProfileId =
      pendingProfileRef.current?.draftKey === draftKey
        ? pendingProfileRef.current.profileId
        : effectiveProfileId;
    const currentIndex = selectable.findIndex(
      (profile) => profile.id === currentProfileId,
    );
    const next = selectable[(currentIndex + 1) % selectable.length];
    selectProfile(next.id);
  }, [
    draftKey,
    effectivePolicy,
    effectiveProfileId,
    pendingProfileRef,
    profiles,
    selectProfile,
    selectedProjectId,
  ]);

  // The `agent` role is the single source of truth for what a new task runs.
  // The draft's own model fields are an explicit per-task override and win;
  // everything else follows the active profile (and the project policy).
  const resolvedAgentModel = useMemo(
    () =>
      resolveAgentModelSelection({
        profiles,
        activeProfileId: effectiveProfileId,
        projectProfileId,
        policy: effectivePolicy?.policy ?? null,
        enabledBackends: backendsSetting?.enabledBackends,
        draft: {
          agentBackend: draft?.agentBackend,
          modelPreference: draft?.modelPreference,
          thinkingEffort: draft?.thinkingEffort,
          backendModelPresetId: draft?.backendModelPresetId,
        },
      }),
    [
      backendsSetting?.enabledBackends,
      draft?.agentBackend,
      draft?.backendModelPresetId,
      draft?.modelPreference,
      draft?.thinkingEffort,
      effectivePolicy?.policy,
      effectiveProfileId,
      profiles,
      projectProfileId,
    ],
  );

  // Null until the enabled-backend list has loaded: resolving against an empty
  // list would fall back to a backend the user may not even have enabled.
  const currentBackend = backendsSetting ? resolvedAgentModel.backend : null;
  const { data: projectSkills = [] } = useProjectSkills(
    selectedProjectId ?? undefined,
    currentBackend,
  );

  const { data: dynamicModels, isFetched: areBackendModelsFetched } =
    useBackendModels(currentBackend);

  const availableModelPreferences = useMemo(
    () =>
      getModelsForBackend(currentBackend, dynamicModels).map(
        (model) => model.value,
      ),
    [currentBackend, dynamicModels],
  );

  const currentInteractionMode = normalizeInteractionModeForBackend({
    backend: currentBackend,
    mode:
      draft?.interactionMode ??
      getDefaultInteractionMode({ project: selectedProject }),
  });
  const backendModelSelection = useMemo(
    () =>
      resolveBackendModelSelection({
        presets: profilePresets,
        quickPresetIds,
        backend: currentBackend,
        defaultModel: resolvedAgentModel.model,
        draftModelPreference: draft?.modelPreference,
        draftAgentBackend: draft?.agentBackend,
        draftPresetId: draft?.backendModelPresetId,
        shouldAutoSelectPreset: draft?.shouldAutoSelectBackendModelPreset,
        enabledBackends: backendsSetting?.enabledBackends,
        availableModels: availableModelPreferences,
        areModelsFetched: areBackendModelsFetched,
        profiles,
        activeProfileId: effectiveProfileId,
        projectProfileId,
        policy: effectivePolicy?.policy ?? null,
      }),
    [
      areBackendModelsFetched,
      availableModelPreferences,
      backendsSetting?.enabledBackends,
      currentBackend,
      draft?.agentBackend,
      draft?.backendModelPresetId,
      draft?.modelPreference,
      draft?.shouldAutoSelectBackendModelPreset,
      effectivePolicy?.policy,
      effectiveProfileId,
      profilePresets,
      profiles,
      projectProfileId,
      quickPresetIds,
      resolvedAgentModel.model,
    ],
  );
  const currentBackendModelPreset = backendModelSelection.preset;
  const currentBackendPresetId = backendModelSelection.presetId;
  const currentModelPreference = backendModelSelection.model;
  const thinkingCapabilities = getModelThinkingCapabilities(
    currentModelPreference,
    dynamicModels,
  );
  const thinkingOptions = getThinkingEffortOptions({
    backend: currentBackend,
    model: currentModelPreference,
    capabilities: thinkingCapabilities,
  });
  const currentThinkingEffort = useMemo<ThinkingEffort>(() => {
    const configuredEffort =
      draft?.thinkingEffort ??
      currentBackendModelPreset?.thinkingEffort ??
      resolvedAgentModel.thinkingEffort;

    return normalizeThinkingEffortForModel({
      backend: currentBackend,
      model: currentModelPreference,
      effort: configuredEffort,
      capabilities: thinkingCapabilities,
    });
  }, [
    draft?.thinkingEffort,
    currentBackendModelPreset?.thinkingEffort,
    resolvedAgentModel.thinkingEffort,
    currentBackend,
    currentModelPreference,
    thinkingCapabilities,
  ]);
  const { data: rateLimitSuggestion } = useRateLimitSwapPreview(
    currentBackend,
    !isNoteMode && !draft?.agentBackend && !draft?.modelPreference,
  );
  const rateLimitSuggestedPresetId = useMemo(() => {
    if (!rateLimitSuggestion?.swapped) return null;

    const backendChanged = rateLimitSuggestion.backend !== currentBackend;
    return findMatchingBackendModelPresetId({
      presets: profilePresets,
      backend: rateLimitSuggestion.backend,
      model:
        rateLimitSuggestion.model ??
        (backendChanged ? 'default' : currentModelPreference),
      thinkingEffort:
        rateLimitSuggestion.thinkingEffort ??
        (backendChanged ? 'default' : currentThinkingEffort),
    });
  }, [
    currentBackend,
    currentModelPreference,
    currentThinkingEffort,
    profilePresets,
    rateLimitSuggestion,
  ]);
  useEffect(() => {
    if (
      isNoteMode ||
      !rateLimitSuggestion?.swapped ||
      userTouchedSelectionRef.current ||
      draft?.agentBackend ||
      draft?.modelPreference
    ) {
      return;
    }

    const nextBackend = rateLimitSuggestion.backend;
    const nextModel =
      rateLimitSuggestion.model ??
      (nextBackend !== currentBackend ? 'default' : currentModelPreference);
    const nextThinkingEffort =
      rateLimitSuggestion.thinkingEffort ??
      (nextBackend !== currentBackend ? 'default' : currentThinkingEffort);
    // Functional form: the mode must be re-read from live store state, not the
    // render-scoped snapshot, or an imperative write between render and this
    // effect would be clobbered with a stale value.
    updateDraft((prev) => ({
      agentBackend: nextBackend,
      modelPreference: nextModel,
      thinkingEffort: nextThinkingEffort,
      backendModelPresetId: null,
      shouldAutoSelectBackendModelPreset: false,
      interactionMode: renormalizeDraftInteractionMode({
        draftMode: prev?.interactionMode,
        backend: nextBackend,
      }),
    }));
  }, [
    currentBackend,
    currentModelPreference,
    currentThinkingEffort,
    draft?.agentBackend,
    draft?.interactionMode,
    draft?.modelPreference,
    isNoteMode,
    rateLimitSuggestion,
    updateDraft,
  ]);
  const currentSourceBranch = useMemo(() => {
    const draftSourceBranch = draft?.sourceBranch;
    const availableBranches = selectableBranchInfos.map((branch) => branch.name);
    if (
      draftSourceBranch &&
      availableBranches.includes(draftSourceBranch)
    ) {
      return draftSourceBranch;
    }

    const projectDefaultBranch = selectedProject?.defaultBranch;
    if (projectDefaultBranch && availableBranches.includes(projectDefaultBranch)) {
      return projectDefaultBranch;
    }

    return availableBranches[0] ?? null;
  }, [draft?.sourceBranch, selectedProject?.defaultBranch, selectableBranchInfos]);

  // Toggle selection of highlighted work item
  const toggleHighlightedWorkItem = useCallback(() => {
    if (!highlightedWorkItemId) return;
    updateDraft((prev) => {
      const currentIds = prev?.workItemIds ?? [];
      const newIds = currentIds.includes(highlightedWorkItemId)
        ? currentIds.filter((id) => id !== highlightedWorkItemId)
        : [...currentIds, highlightedWorkItemId];
      return { workItemIds: newIds };
    });
  }, [highlightedWorkItemId, updateDraft]);

  // Handle work item toggle from list click
  const handleWorkItemToggle = useCallback(
    (workItem: AzureDevOpsWorkItem) => {
      const workItemId = workItem.id.toString();
      updateDraft((prev) => {
        const currentIds = prev?.workItemIds ?? [];
        const newIds = currentIds.includes(workItemId)
          ? currentIds.filter((id) => id !== workItemId)
          : [...currentIds, workItemId];
        return { workItemIds: newIds };
      });
    },
    [updateDraft],
  );

  const handleClearSelectedWorkItems = useCallback(() => {
    updateDraft({ workItemIds: [] });
  }, [updateDraft]);

  // Track whether work item images are being fetched
  const [isFetchingWorkItemImages, setIsFetchingWorkItemImages] =
    useState(false);

  // Extract and fetch images from work item HTML in background
  const fetchWorkItemImages = useCallback(async () => {
    const providerId = selectedProject?.workItemProviderId;
    if (!providerId) return;

    const imageUrls = extractWorkItemImageUrls(selectedWorkItems);
    if (imageUrls.length === 0) return;

    // Fetch images in parallel (limit to 5 max, matching the prompt textarea limit)
    const existingImages = draft?.images ?? [];
    const slotsAvailable = 5 - existingImages.length;
    if (slotsAvailable <= 0) return;

    const urlsToFetch = imageUrls.slice(0, slotsAvailable);
    const fetchSessionId = ++workItemImageFetchSessionRef.current;
    const imageDraftKey = selectedProjectId ?? 'all';
    startTransition(() => setIsFetchingWorkItemImages(true));
    try {
      const fetchedImages = await Promise.all(
        urlsToFetch.map(async (imageUrl) => {
          if (workItemImageFetchSessionRef.current !== fetchSessionId) {
            return null;
          }

          try {
            const result = await window.api.azureDevOps.fetchImageAsBase64({
              providerId,
              imageUrl,
            });
            if (!result) return null;

            if (workItemImageFetchSessionRef.current !== fetchSessionId) {
              return null;
            }

            // Convert base64 to Blob for compression
            const raw = Uint8Array.from(atob(result.data), (c) =>
              c.charCodeAt(0),
            );
            const blob = new Blob([raw], { type: result.mimeType });

            // Compress using existing image compression utility
            const compressed = await compressImage(blob);

            // Extract filename from URL
            const urlObj = new URL(imageUrl);
            const fileName =
              urlObj.searchParams.get('fileName') ?? 'work-item-image';

            return {
              type: 'image' as const,
              data: compressed.agent.data,
              mimeType: compressed.agent.mimeType,
              filename: fileName,
              width: compressed.width,
              height: compressed.height,
              storageData: compressed.storage.data,
              storageMimeType: compressed.storage.mimeType,
            };
          } catch (error) {
            console.error('Failed to fetch work item image:', imageUrl, error);
            return null;
          }
        }),
      );

      const validImages: PromptImagePart[] = fetchedImages.filter(
        (img) => img !== null,
      );

      if (validImages.length > 0) {
        if (workItemImageFetchSessionRef.current !== fetchSessionId) {
          return;
        }

        const state = useNewTaskDraftStore.getState();
        const latestDraft = state.drafts[imageDraftKey];

        if (!latestDraft || latestDraft.searchStep !== 'compose') {
          return;
        }

        const latestImages = latestDraft.images ?? [];
        const remainingSlots = 5 - latestImages.length;
        if (remainingSlots <= 0) {
          return;
        }

        const existingImageIds = new Set(latestImages.map(getImageIdentity));
        const imagesToAppend: PromptImagePart[] = [];

        for (const image of validImages) {
          const identity = getImageIdentity(image);
          if (existingImageIds.has(identity)) {
            continue;
          }

          existingImageIds.add(identity);
          imagesToAppend.push(image);

          if (imagesToAppend.length >= remainingSlots) {
            break;
          }
        }

        if (imagesToAppend.length > 0) {
          state.setDraft(imageDraftKey, {
            images: [...latestImages, ...imagesToAppend],
          });
        }
      }
    } finally {
      if (workItemImageFetchSessionRef.current === fetchSessionId) {
        startTransition(() => setIsFetchingWorkItemImages(false));
      }
    }
  }, [
    draft?.images,
    selectedProjectId,
    selectedWorkItems,
    selectedProject?.workItemProviderId,
  ]);

  // Advance to compose step and extract work item images
  const advanceToCompose = useCallback(async () => {
    if (!canAdvanceToCompose) return;
    seededComposeKeyRef.current = composeSeedKey;
    setPromptTemplate(null);
    updateDraft({ searchStep: 'compose' });
    await fetchWorkItemImages();
  }, [
    canAdvanceToCompose,
    composeSeedKey,
    fetchWorkItemImages,
    updateDraft,
  ]);

  // Entry points that jump straight to the compose step (e.g. "Create task"
  // from the Azure board details pane) bypass advanceToCompose, so fetch the
  // work item images here. The prompt template itself is derived.
  useEffect(() => {
    if (inputMode !== 'search' || searchStep !== 'compose') return;
    if (seededComposeKeyRef.current === composeSeedKey) return;
    const ids = draft?.workItemIds ?? [];
    if (ids.length === 0 || selectedWorkItems.length !== ids.length) return;
    seededComposeKeyRef.current = composeSeedKey;
    void fetchWorkItemImages();
  }, [
    inputMode,
    searchStep,
    composeSeedKey,
    draft?.workItemIds,
    selectedWorkItems,
    fetchWorkItemImages,
  ]);

  // Go back to select step
  const backToSelect = useCallback(() => {
    workItemImageFetchSessionRef.current += 1;
    setIsFetchingWorkItemImages(false);
    updateDraft({ searchStep: 'select' });
  }, [updateDraft]);

  // Comment selection handlers
  const handleCommentToggle = useCallback(
    (commentSelectionId: string) => {
      updateDraft((prev) => {
        const current = prev?.selectedCommentIds ?? [];
        const next = current.includes(commentSelectionId)
          ? current.filter((id) => id !== commentSelectionId)
          : [...current, commentSelectionId];
        return { selectedCommentIds: next };
      });
    },
    [updateDraft],
  );

  const handleSelectAllComments = useCallback(() => {
    updateDraft({
      selectedCommentIds: workItemComments.map(getWorkItemCommentSelectionId),
    });
  }, [workItemComments, updateDraft]);

  const handleDeselectAllComments = useCallback(() => {
    updateDraft({ selectedCommentIds: [] });
  }, [updateDraft]);

  // Start task handler
  const handleStartTask = useCallback(async () => {
    if (!selectedProjectId || !selectedProject) return;

    // A fast ⌘J, ⌘Enter sequence must wait for the selected profile to be
    // persisted, then resolve from the latest cache and draft instead of this
    // render's model values.
    const wasProfileActivationPending = await waitForPendingActivations();

    const latestDraft = useNewTaskDraftStore.getState().drafts[draftKey];
    const submissionDraft = { ...(draft ?? {}), ...(latestDraft ?? {}) };

    if (isWorktreeDataFetching) return;
    if (inputMode === 'search' && searchStep === 'compose') {
      const expanded = expandTemplate(promptTemplate, selectedWorkItems);
      if (!expanded.trim()) return;
    } else if (inputMode === 'prompt') {
      const hasPrompt = !!(submissionDraft.prompt ?? '').trim();
      if (!hasPrompt && fileCommentCount === 0) return;
    } else {
      return;
    }

    if (startingTaskRef.current) return;
    startingTaskRef.current = true;
    setIsPreparingTask(true);
    let taskCreationStarted = false;
    let jobId: string | null = null;
    let downloadedWorkItemFiles: PromptFilePart[] = [];

    try {
      // Determine the final prompt
      let finalPrompt: string;
      let workItemIds: string[] | null = null;
      let workItemUrls: string[] | null = null;

      if (inputMode === 'search' && searchStep === 'compose') {
        // Expand the template to get the final prompt
        // Use Handlebars if template contains `{{`, otherwise use old {#id} regex
        if (promptTemplate.includes('{{')) {
          const selectedComments = workItemComments.filter((c) =>
            (submissionDraft.selectedCommentIds ?? []).includes(
              getWorkItemCommentSelectionId(c),
            ),
          );
          const workItemsContext = buildWorkItemSnippetContext({
            workItems: selectedWorkItems,
            comments: selectedComments,
            testCasesByWorkItem,
          });
          const result = resolveSnippetTemplate(promptTemplate, {
            ...snippetVariableContext,
            workItems: workItemsContext,
          });
          finalPrompt = result.output;
        } else {
          const selectedComments = workItemComments.filter((c) =>
            (submissionDraft.selectedCommentIds ?? []).includes(
              getWorkItemCommentSelectionId(c),
            ),
          );
          finalPrompt = expandTemplate(
            promptTemplate,
            selectedWorkItems,
            selectedComments,
          );
        }
        workItemIds = submissionDraft.workItemIds ?? null;
        const urlsById = new Map(
          selectedWorkItems.map((wi) => [String(wi.id), wi.url]),
        );
        workItemUrls = workItemIds?.map((id) => urlsById.get(id) ?? '') ?? null;
      } else {
        finalPrompt = submissionDraft.prompt ?? '';
      }
      const agentMemoryPrompt = getOriginalTaskAgentMemoryPrompt({
        inputMode:
          inputMode === 'search' && searchStep === 'compose'
            ? 'work-item'
            : 'prompt',
        prompt: submissionDraft.prompt ?? '',
        workItemTemplate: promptTemplate,
      });
      let draftImages: PromptImagePart[] | undefined =
        submissionDraft.images && submissionDraft.images.length > 0
          ? submissionDraft.images
          : undefined;
      const draftFiles = submissionDraft.files ?? [];
      const backlogTodoIds = submissionDraft.backlogTodoIds ?? [];
      const latestModel = wasProfileActivationPending
        ? resolveAgentModelSelection({
            profiles,
            activeProfileId:
              queryClient.getQueryData<string | null>(
                ACTIVE_MODEL_PROFILE_QUERY_KEY,
              ) ?? effectiveProfileId,
            projectProfileId: readProjectProfilePick({
              selections:
                queryClient.getQueryData<ProjectModelProfileSelectionsSetting>(
                  PROJECT_MODEL_PROFILE_SELECTIONS_QUERY_KEY,
                ),
              projectId: selectedProjectId,
              policy: effectivePolicy?.policy,
            }),
            policy: effectivePolicy?.policy,
            enabledBackends: backendsSetting?.enabledBackends,
            draft: submissionDraft,
          })
        : null;
      const submitBackend = latestModel?.backend ?? currentBackend;
      if (!submitBackend) {
        throw new Error('Select an agent backend before creating a task.');
      }
      const submitSelection = await resolveRateLimitSwapSelection({
        backend: submitBackend,
        model: latestModel?.model ?? currentModelPreference,
        thinkingEffort:
          (latestModel?.thinkingEffort as ThinkingEffort | undefined) ??
          currentThinkingEffort,
        enabled: !isNoteMode,
      });

      const creationInput = {
        projectId: selectedProjectId,
        prompt: finalPrompt,
        agentMemoryPrompt,
        images: draftImages,
        interactionMode: normalizeInteractionModeForBackend({
          backend: submitSelection.backend,
          mode: currentInteractionMode,
        }),
        agentBackend: submitSelection.backend,
        modelPreference: submitSelection.model,
        thinkingEffort: submitSelection.thinkingEffort as ThinkingEffort,
        useWorktree: currentCreateWorktree,
        useExistingBranch: currentUseExistingBranch,
        sourceBranch: currentCreateWorktree ? currentSourceBranch : null,
        workItemIds,
        workItemUrls,
        parentTaskId: submissionDraft.parentTaskId ?? null,
        updateWorkItemStatus: currentUpdateWorkItemStatus,
        updatedAt: new Date().toISOString(),
        autoStart: true,
      };
      jobId = addRunningJob({
        type: 'task-creation',
        title: `Creating task in ${selectedProject.name}`,
        projectId: selectedProjectId,
        details: {
          projectName: selectedProject.name,
          promptPreview: finalPrompt.slice(0, 120),
          backlogTodoIds,
          creationInput,
        },
      });
      const activeJobId = jobId;

      // The job remains visible while attachments download, even if this
      // overlay closes. Reset only this submission's draft before a new one opens.
      workItemImageFetchSessionRef.current += 1;
      setIsFetchingWorkItemImages(false);
      void triggerAnimation();
      clearDraft();
      userTouchedSelectionRef.current = false;
      useComposerFileCommentsStore.getState().clearComments(selectedProjectId);

      const workItemAttachments =
        inputMode === 'search' && searchStep === 'compose' &&
        selectedProject.workItemProviderId
          ? await downloadWorkItemPromptAttachments({
              workItems: selectedWorkItems,
              providerId: selectedProject.workItemProviderId,
              projectPath: selectedProject.path,
            })
          : { files: [], failures: [] };
      downloadedWorkItemFiles = workItemAttachments.files;
      if (workItemAttachments.failures.length > 0) {
        addToast({
          type: 'error',
          message: `Could not attach: ${workItemAttachments.failures.join(', ')}`,
        });
        finalPrompt += `\n\nWork item attachments unavailable: ${workItemAttachments.failures.join(', ')}`;
      }

      // Append synthesized file comments to prompt
      const fileContextParts = synthesizeFileCommentsPrompt(
        fileComments,
        selectedProject?.path,
      );
      if (fileContextParts) {
        const textPart = fileContextParts.find((p) => p.type === 'text');
        if (textPart && textPart.type === 'text') {
          finalPrompt = finalPrompt.trim()
            ? `${finalPrompt}\n\n${textPart.text}`
            : textPart.text;
        }
        const commentImages = fileContextParts.filter(
          (p): p is PromptImagePart => p.type === 'image',
        );
        if (commentImages.length > 0) {
          draftImages = [...(draftImages ?? []), ...commentImages];
        }
      }

      // Append file attachment references to prompt text
      finalPrompt = expandFeatureReferencesInPrompt({
        text: finalPrompt,
        preparedFeatures: preparedProjectFeatures,
      });
      finalPrompt += buildAttachedFilesXml([
        ...draftFiles,
        ...workItemAttachments.files,
      ]);

      creationInput.prompt = finalPrompt;
      creationInput.images = draftImages;
      updateTaskCreationInput(activeJobId, creationInput);

      // Refocus the input for the next task.
      setTimeout(() => {
        if (inputMode === 'prompt') {
          promptInputRef.current?.focus();
          return;
        }
        searchInputRef.current?.focus();
      }, 50);

      const taskCreation = createTaskMutation.mutateAsync({
          projectId: selectedProjectId,
          prompt: finalPrompt,
          agentMemoryPrompt,
          images: draftImages,
          interactionMode: normalizeInteractionModeForBackend({
            backend: submitSelection.backend,
            mode: currentInteractionMode,
          }),
          modelPreference: submitSelection.model,
          thinkingEffort: submitSelection.thinkingEffort as ThinkingEffort,
          agentBackend: submitSelection.backend,
           useWorktree: currentCreateWorktree,
           useExistingBranch: currentUseExistingBranch,
           sourceBranch: currentCreateWorktree ? currentSourceBranch : null,
          workItemIds,
          workItemUrls,
          updateWorkItemStatus: currentUpdateWorkItemStatus,
          parentTaskId: submissionDraft.parentTaskId ?? null,
          updatedAt: new Date().toISOString(),
          autoStart: true,
        });
      taskCreationStarted = true;
      setIsPreparingTask(false);
      void taskCreation
        .then((task) => {
          markJobSucceeded(activeJobId, {
            taskId: task.id,
            projectId: task.projectId,
          });
          void deleteRelocatedAttachmentFiles({
            projectPath: selectedProject.path,
            files: downloadedWorkItemFiles,
            prompt: task.prompt,
            worktreePath: task.worktreePath,
          });
          queryClient.invalidateQueries({ queryKey: ['tasks'] });
          queryClient.invalidateQueries({
            queryKey: ['tasks', { projectId: task.projectId }],
          });

          // Clean up backlog todos if this task was converted from them
          for (const id of backlogTodoIds) {
            deleteBacklogTodo.mutate(id, {
              onError: (err) =>
                console.error(`Failed to delete backlog item ${id}:`, err),
            });
          }
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : 'Failed to create task';
          markJobFailed(activeJobId, message);
        })
        .finally(() => {
          startingTaskRef.current = false;
        });
    } catch (error) {
      console.error('Failed to create task:', error);
      if (jobId) {
        markJobFailed(jobId, error instanceof Error ? error.message : 'Could not prepare task');
      } else {
        addToast({ type: 'error', message: 'Could not prepare task' });
      }
      void deleteAttachmentFiles({
        projectPath: selectedProject.path,
        files: downloadedWorkItemFiles,
      });
      // A job created before this error remains visible in Jobs.
    } finally {
      if (!taskCreationStarted) {
        startingTaskRef.current = false;
        setIsPreparingTask(false);
      }
    }
  }, [
    addToast,
    addRunningJob,
    clearDraft,
    createTaskMutation,
    currentBackend,
    currentCreateWorktree,
    currentUseExistingBranch,
    currentInteractionMode,
    currentModelPreference,
    currentSourceBranch,
    currentThinkingEffort,
    currentUpdateWorkItemStatus,
    effectivePolicy,
    effectiveProfileId,
    backendsSetting,
    deleteBacklogTodo,
    draft,
    draftKey,
    fileCommentCount,
    fileComments,
    inputMode,
    isWorktreeDataFetching,
    isNoteMode,
    markJobFailed,
    markJobSucceeded,
    promptTemplate,
    queryClient,
    profiles,
    searchStep,
    selectedProject,
    preparedProjectFeatures,
    selectedProjectId,
    selectedWorkItems,
    snippetVariableContext,
    testCasesByWorkItem,
    triggerAnimation,
    updateTaskCreationInput,
    waitForPendingActivations,
    workItemComments,
  ]);

  const handleCreateNote = useCallback(async () => {
    const content = (
      useNewTaskDraftStore.getState().drafts[draftKey]?.prompt ?? ''
    ).trim();
    if (!content) return;

    // Notes carry only the prompt text, so any attachments are discarded here
    // and their temp files would otherwise leak.
    const draftState = useNewTaskDraftStore.getState().drafts[draftKey];

    try {
      await createNoteMutation.mutateAsync({ content });
      clearDraft();
      void deleteAttachmentFiles({
        projectPath: draftState?.projectPath,
        files: draftState?.files,
      });
      setTimeout(() => {
        promptInputRef.current?.focus();
      }, 50);
    } catch (error) {
      console.error('Failed to create note:', error);
    }
  }, [draftKey, createNoteMutation, clearDraft]);

  const handleCreateVerificationNote = useCallback(async () => {
    if (selectedWorkItems.length === 0) return;
    if (!currentBackend) return;

    const workItemTitles = selectedWorkItems.map((workItem) =>
      getTitle(workItem).slice(0, 80),
    );
    const creationInput = {
      backend: currentBackend,
      model: currentModelPreference,
      projectAiSkillSlots: selectedProject?.aiSkillSlots ?? null,
      workItems: selectedWorkItems.map((workItem) => ({
        id: workItem.id,
        title: getTitle(workItem),
        workItemType: getWorkItemType(workItem),
        state: getState(workItem),
        description: getDescriptionHtml(workItem),
        reproSteps: getReproStepsHtml(workItem),
      })),
      testCasesByWorkItem,
    };
    const jobId = addRunningJob({
      type: 'verification-note',
      title: 'Generating verification note',
      details: {
        workItemCount: selectedWorkItems.length,
        workItemTitles,
      },
    });

    // Built from the selected work items, not the draft's attachments, so any
    // attached files are discarded and their temp copies must be reclaimed.
    const discardedDraft = useNewTaskDraftStore.getState().drafts[draftKey];

    void triggerAnimation();
    clearDraft();
    void deleteAttachmentFiles({
      projectPath: discardedDraft?.projectPath,
      files: discardedDraft?.files,
    });
    onClose();

    void createVerificationNoteMutation
      .mutateAsync(creationInput)
      .then((note) => {
        markJobSucceeded(jobId, { noteId: note.id });
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to create verification note';
        markJobFailed(jobId, message);
      });
  }, [
    selectedWorkItems,
    testCasesByWorkItem,
    currentBackend,
    currentModelPreference,
    selectedProject?.aiSkillSlots,
    addRunningJob,
    createVerificationNoteMutation,
    clearDraft,
    draftKey,
    onClose,
    triggerAnimation,
    markJobSucceeded,
    markJobFailed,
  ]);

  // Handle Cmd+Enter based on current state
  const handleCmdEnter = useCallback(() => {
    if (isNoteMode) {
      void handleCreateNote();
      return;
    }

    if (inputMode === 'search' && searchStep === 'select') {
      // In select step, advance to compose
      advanceToCompose();
    } else {
      // In compose or prompt mode, start task
      handleStartTask();
    }
  }, [
    isNoteMode,
    inputMode,
    searchStep,
    handleCreateNote,
    advanceToCompose,
    handleStartTask,
  ]);

  // Handle Escape based on current state
  const handleEscape = useCallback(() => {
    if (isPromptAutocompleteOpen) {
      return false;
    }

    // The work item details pane steps back one level before the overlay closes.
    if (workItemEscapeInterceptorRef.current?.()) {
      return true;
    }

    if (inputMode === 'search' && searchStep === 'compose') {
      // In compose step, go back to select
      backToSelect();
    } else {
      // Otherwise close overlay
      onClose();
    }
    return true;
  }, [isPromptAutocompleteOpen, inputMode, searchStep, backToSelect, onClose]);

  // Show search input only in select step
  const showSearchInput = inputMode === 'search' && searchStep === 'select';
  const showPromptInput = isNoteMode || inputMode === 'prompt';

  // Focus input on mount
  useEffect(() => {
    if (showPromptInput) {
      promptInputRef.current?.focus();
      return;
    }
    searchInputRef.current?.focus();
  }, [showPromptInput]);

  const handleImageAttach = useCallback(
    (image: PromptImagePart) => {
      updateDraft((prev) => ({
        images: [...(prev?.images ?? []), image],
      }));
    },
    [updateDraft],
  );

  const handleImageRemove = useCallback(
    (index: number) => {
      updateDraft((prev) => ({
        images: (prev?.images ?? []).filter((_, i) => i !== index),
      }));
    },
    [updateDraft],
  );

  const handleFileAttach = useCallback(
    (file: PromptFilePart) => {
      const projectPath = selectedProject?.path;
      updateDraft((prev) => ({
        files: [...(prev?.files ?? []), file],
        // Recorded so a discarded draft can reclaim these temp files.
        ...(projectPath ? { projectPath } : {}),
      }));
    },
    [updateDraft, selectedProject?.path],
  );

  const handleFileRemove = useCallback(
    (index: number) => {
      // Read the entry from current store state before updating, so the
      // updater stays side-effect free.
      const removed =
        useNewTaskDraftStore.getState().drafts[draftKey]?.files?.[index];

      // A pasted chunk's marker lives in the prompt text, so dropping the chip
      // without it would leave the prompt naming a file that is no longer
      // attached. Both composers are cleaned here rather than in each one: the
      // overlay owns chip removal and does not know which is mounted.
      const strip = removed && isPastedPromptFilename(removed.filename);

      updateDraft((prev) => ({
        files: (prev?.files ?? []).filter((_, i) => i !== index),
        ...(strip
          ? {
              prompt: removePastedPromptPlaceholder(
                prev?.prompt ?? '',
                removed.filename,
              ),
            }
          : {}),
      }));

      // The work-item composer's text is local state, not the draft.
      if (strip) {
        setPromptTemplate((prev) =>
          prev === null
            ? prev
            : removePastedPromptPlaceholder(prev, removed.filename),
        );
      }

      // Unsent attachment — reclaim its temp file. The main process refuses
      // paths outside the managed tmp dir, so original user files are safe.
      void deleteAttachmentFiles({
        projectPath: selectedProject?.path ?? null,
        files: removed ? [removed] : [],
      });
    },
    [updateDraft, selectedProject?.path, draftKey, setPromptTemplate],
  );

  // Persisted attachments can point at files deleted since the draft was
  // written; drop those pills quietly when the overlay opens.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const files =
        useNewTaskDraftStore.getState().drafts[draftKey]?.files ?? [];
      if (files.length === 0) return;

      const missing = await findMissingAttachmentPaths(files);
      if (cancelled || missing.size === 0) return;

      // Functional update: files attached while the checks were in flight
      // must survive.
      updateDraft((prev) => ({
        files: (prev?.files ?? []).filter(
          (file) => !missing.has(file.filePath),
        ),
      }));
    })();

    return () => {
      cancelled = true;
    };
  }, [draftKey, updateDraft]);

  // Register keyboard shortcuts
  useCommands(
    'new-task-overlay',
    [
      {
        label: 'Close New Task Overlay',
        shortcut: 'cmd+n',
        handler: () => {
          onClose();
        },
      },
      {
        label: 'Close or Go Back',
        shortcut: 'escape',
        handler: () => handleEscape(),
      },
      {
        label: 'Discard Draft and Close',
        shortcut: 'cmd+shift+escape',
        handler: () => {
          onDiscardDraft();
        },
      },
      !isNoteMode &&
        canCreateWorktree && {
          label: 'Toggle Worktree',
          shortcut: 'cmd+b',
          handler: () => {
            toggleWorktree(!currentCreateWorktree);
          },
        },
      !isNoteMode &&
        !!selectedProjectId && {
          label: 'Toggle File Explorer',
          shortcut: 'cmd+e',
          handler: () => {
            updateDraft({ showFileExplorer: !currentShowFileExplorer });
          },
        },
      !isNoteMode && {
        label: 'Cycle Model Profile',
        section: 'Model profiles',
        shortcut: 'cmd+j',
        handler: cycleProfile,
      },
      {
        label: 'Next / Submit',
        shortcut: 'cmd+enter',
        handler: () => {
          handleCmdEnter();
        },
      },
      {
        label: 'Navigate to Next Project Tab',
        shortcut: 'cmd+right',
        handler: () => {
          navigateTab('next');
        },
      },
      {
        label: 'Navigate to Previous Project Tab',
        shortcut: 'cmd+left',
        handler: () => {
          navigateTab('prev');
        },
      },
      {
        label: 'Navigate to Previous Project Grid Item',
        shortcut: 'cmd+up',
        handler: () => {
          navigateTabRow('up');
        },
      },
      {
        label: 'Navigate to Next Project Grid Item',
        shortcut: 'cmd+down',
        handler: () => {
          navigateTabRow('down');
        },
      },
      inputMode === 'search' &&
        searchStep === 'select' && {
          label: 'Toggle Work Item Selection',
          shortcut: 'enter',
          handler: () => {
            toggleHighlightedWorkItem();
          },
        },
      canToggleMode && {
        label: 'Toggle Input Mode',
        shortcut: 'cmd+m',
        handler: () => {
          toggleInputMode();
        },
      },
    ],
    { layer },
  );

  // Handle clicking outside to close
  const handleOverlayClick = useCallback(() => {
    onClose();
  }, [onClose]);

  // Prevent clicks inside the modal from closing
  const handleModalClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  // Prevent Enter in search mode select step (in prompt mode it adds newline)
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        e.key === 'Enter' &&
        inputMode === 'search' &&
        searchStep === 'select'
      ) {
        e.preventDefault();
      }
    },
    [inputMode, searchStep],
  );

  return createPortal(
    <KeyboardLayerProvider layer={layer}>
      <FocusLock returnFocus>
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh]"
          onClick={handleOverlayClick}
        >
          <div
            ref={panelRef}
            className="flex max-h-[86svh] w-[90svw] max-w-[1280px] flex-col overflow-hidden rounded-[14px] border border-white/10"
            style={{
              background: `
            radial-gradient(ellipse 700px 500px at 10% -10%, oklch(0.55 0.22 295 / 0.32), transparent 55%),
            radial-gradient(ellipse 600px 420px at 110% 110%, oklch(0.55 0.18 205 / 0.25), transparent 55%),
            oklch(0.14 0.015 280 / 0.94)
          `,
              backdropFilter: 'blur(40px) saturate(140%)',
              boxShadow:
                '0 30px 80px oklch(0 0 0 / 0.55), inset 0 0 0 1px oklch(1 0 0 / 0.04)',
            }}
            onClick={handleModalClick}
          >
            {/* Search/Prompt input - only show in select or prompt mode */}
            {showSearchInput && (
              <NewTaskSearchInput
                draftKey={draftKey}
                inputRef={searchInputRef}
                placeholder={getPlaceholder({ mode: inputMode, isNoteMode })}
                onKeyDown={handleKeyDown}
                hasCreateTaskError={createTaskMutation.isError}
                resetCreateTaskError={createTaskMutation.reset}
              />
            )}
            {showPromptInput && (
              <NewTaskPromptInput
                draftKey={draftKey}
                inputMode={inputMode}
                isNoteMode={isNoteMode}
                selectedProject={selectedProject}
                projectSkills={projectSkills}
                completionEnabled={completionSetting?.enabled ?? false}
                selectedProjectFeatureMap={selectedProjectFeatureMap}
                preparedFeatures={preparedProjectFeatures}
                images={draft?.images}
                files={draft?.files}
                promptSnippets={promptSnippets}
                snippetVariableContext={snippetVariableContext}
                fileComments={fileComments}
                promptInputRef={promptInputRef}
                onKeyDown={handleKeyDown}
                onImageAttach={handleImageAttach}
                onImageRemove={handleImageRemove}
                onFileAttach={handleFileAttach}
                onFileRemove={handleFileRemove}
                onAutocompleteOpenChange={setIsPromptAutocompleteOpen}
                hasCreateTaskError={createTaskMutation.isError}
                resetCreateTaskError={createTaskMutation.reset}
              />
            )}

            {/* Project grid - only show in select or prompt mode */}
            {(showSearchInput || showPromptInput) && (
              <ProjectGrid
                sortedProjects={sortedProjects}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onReorderProjects={(orderedIds) =>
                  reorderProjectsMutation.mutate(orderedIds)
                }
              />
            )}

            {/* File explorer (toggleable in prompt mode) */}
            {currentShowFileExplorer &&
              selectedProject &&
              inputMode === 'prompt' && (
                <div
                  className="flex flex-1 flex-col overflow-hidden"
                  style={{
                    borderTop: '1px solid oklch(1 0 0 / 0.04)',
                    minHeight: 200,
                  }}
                >
                  <ComposerFileExplorer
                    projectId={selectedProject.id}
                    projectRoot={selectedProject.path}
                  />
                </div>
              )}

            {/* Main content area */}
            {inputMode === 'search' && searchStep === 'select' && (
              <div className="flex h-full w-full grow flex-col overflow-hidden p-2">
                <SearchModeContent
                  project={selectedProject}
                  draftKey={draftKey}
                  selectedWorkItemIds={draft?.workItemIds ?? EMPTY_WORK_ITEM_IDS}
                  onWorkItemToggle={handleWorkItemToggle}
                  onClearSelectedWorkItems={handleClearSelectedWorkItems}
                  onHighlightChange={setHighlightedWorkItemId}
                  escapeInterceptorRef={workItemEscapeInterceptorRef}
                  onAdvanceToCompose={advanceToCompose}
                  canAdvance={canAdvanceToCompose}
                />
              </div>
            )}

            {inputMode === 'search' && searchStep === 'compose' && (
              <div className="flex h-full w-full grow flex-col overflow-hidden">
                <PromptComposer
                  template={promptTemplate}
                  workItems={selectedWorkItems}
                  onTemplateChange={setPromptTemplate}
                  onBack={backToSelect}
                  images={draft?.images}
                  isFetchingImages={isFetchingWorkItemImages}
                  onImageAttach={handleImageAttach}
                  onImageRemove={handleImageRemove}
                  files={draft?.files}
                  onFileAttach={handleFileAttach}
                  onFileRemove={handleFileRemove}
                  projectRoot={selectedProject?.path ?? null}
                  comments={workItemComments}
                  selectedCommentIds={draft?.selectedCommentIds ?? []}
                  onCommentToggle={handleCommentToggle}
                  onSelectAllComments={handleSelectAllComments}
                  onDeselectAllComments={handleDeselectAllComments}
                  isLoadingComments={isLoadingComments}
                  snippets={promptSnippets}
                  snippetVariableContext={snippetVariableContext}
                  testCasesByWorkItem={testCasesByWorkItem}
                  featureMap={selectedProjectFeatureMap}
                />
              </div>
            )}

            {/* Footer */}
            <div
              className="flex min-h-[50px] shrink-0 flex-wrap items-center gap-2 overflow-hidden px-3.5 py-2.5"
              style={{
                borderTop: '1px solid oklch(1 0 0 / 0.06)',
                background: 'oklch(0 0 0 / 0.28)',
              }}
            >
              <div className="flex items-center gap-2">
                {/* Interaction mode selector */}
                {!isNoteMode && currentBackend && (
                  <ModeSelector
                    value={currentInteractionMode}
                    onChange={(mode) => updateDraft({ interactionMode: mode })}
                    backend={currentBackend}
                    shortcut="cmd+i"
                    side="top"
                    layer={layer}
                  />
                )}

                {/* Design §5: profiles are the primary control; the raw
                    backend / model / thinking pickers move behind the
                    switcher's "Override this step only…" entry. */}
                {!isNoteMode && currentBackend && (
                  <ModelProfileSwitcher
                    projectId={selectedProjectId}
                    side="top"
                    shortcutHint="cmd+j"
                    onProfileSelected={selectProfile}
                    overrideContent={
                      <div className="flex flex-wrap items-center gap-2">
                        <BackendModelPresetPicker
                    backend={currentBackend}
                    model={currentModelPreference}
                    selectedPresetId={currentBackendPresetId}
                    enabledBackends={backendsSetting?.enabledBackends}
                    modelShortcut="cmd+l"
                    side="top"
                    layer={layer}
                    onChange={(selection) => {
                      userTouchedSelectionRef.current = true;

                      const nextThinkingCapabilities =
                        getModelThinkingCapabilities(
                          selection.model,
                          dynamicModels,
                        );

                      updateDraft((prev) => ({
                        agentBackend: selection.backend,
                        backendModelPresetId: selection.presetId,
                        shouldAutoSelectBackendModelPreset:
                          selection.presetId !== null,
                        interactionMode: renormalizeDraftInteractionMode({
                          draftMode: prev?.interactionMode,
                          backend: selection.backend,
                        }),
                        modelPreference: selection.model,
                        thinkingEffort: normalizeThinkingEffortForModel({
                          backend: selection.backend,
                          model: selection.model,
                          effort: selection.thinkingEffort ?? 'default',
                          capabilities: nextThinkingCapabilities,
                        }),
                      }));
                          }}
                        />
                        {!currentBackendPresetId && (
                          <ThinkingSelector
                            value={currentThinkingEffort}
                            onChange={(thinkingEffort) => {
                              userTouchedSelectionRef.current = true;
                              updateDraft({ thinkingEffort });
                            }}
                            options={thinkingOptions}
                            disabled={thinkingOptions.length <= 1}
                            side="top"
                            layer={layer}
                          />
                        )}
                      </div>
                    }
                  />
                )}

                {!isNoteMode && currentBackend && (
                  <RateLimitSwapPreview
                    requestedBackend={currentBackend}
                    model={currentModelPreference}
                    thinkingEffort={currentThinkingEffort}
                    selectedPresetId={currentBackendPresetId}
                    suggestedPresetId={rateLimitSuggestedPresetId}
                    onApplySuggestion={(selection) => {
                      userTouchedSelectionRef.current = true;
                      updateDraft((prev) => ({
                        agentBackend: selection.backend,
                        backendModelPresetId: null,
                        shouldAutoSelectBackendModelPreset: false,
                        interactionMode: renormalizeDraftInteractionMode({
                          draftMode: prev?.interactionMode,
                          backend: selection.backend,
                        }),
                        modelPreference: selection.model,
                        thinkingEffort:
                          selection.thinkingEffort as ThinkingEffort,
                      }));
                    }}
                  />
                )}

                {!isNoteMode && canCreateWorktree && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={currentCreateWorktree}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-[5px] text-xs font-medium"
                    style={
                      currentCreateWorktree
                        ? {
                            background:
                              'color-mix(in oklch, oklch(0.78 0.18 295) 14%, transparent)',
                            border:
                              '1px solid color-mix(in oklch, oklch(0.78 0.18 295) 30%, transparent)',
                            color: 'oklch(0.78 0.18 295)',
                          }
                        : {
                            background: 'oklch(1 0 0 / 0.03)',
                            border: '1px solid oklch(1 0 0 / 0.07)',
                            color: 'oklch(0.78 0.01 280)',
                          }
                    }
                    onClick={() => toggleWorktree(!currentCreateWorktree)}
                  >
                    <ToolCheckmark checked={currentCreateWorktree} />
                    Worktree
                    <Kbd shortcut="cmd+b" />
                  </button>
                )}

                {!isNoteMode && selectedProjectId && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={currentShowFileExplorer}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-[5px] text-xs font-medium"
                    style={
                      currentShowFileExplorer
                        ? {
                            background:
                              'color-mix(in oklch, oklch(0.78 0.18 295) 14%, transparent)',
                            border:
                              '1px solid color-mix(in oklch, oklch(0.78 0.18 295) 30%, transparent)',
                            color: 'oklch(0.78 0.18 295)',
                          }
                        : {
                            background: 'oklch(1 0 0 / 0.03)',
                            border: '1px solid oklch(1 0 0 / 0.07)',
                            color: 'oklch(0.78 0.01 280)',
                          }
                    }
                    onClick={() =>
                      updateDraft({
                        showFileExplorer: !currentShowFileExplorer,
                      })
                    }
                  >
                    <ToolCheckmark checked={currentShowFileExplorer} />
                    Files
                    {fileCommentCount > 0 && (
                      <span
                        className="rounded-full px-1.5 py-px text-[10px] leading-none font-medium"
                        style={{
                          background:
                            'color-mix(in oklch, oklch(0.78 0.18 295) 24%, transparent)',
                        }}
                      >
                        {fileCommentCount}
                      </span>
                    )}
                    <Kbd shortcut="cmd+e" />
                  </button>
                )}

                {!isNoteMode && selectedWorkItems.length > 0 && (
                  <button
                    type="button"
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-[5px] text-xs font-medium"
                    style={{
                      background: 'oklch(1 0 0 / 0.03)',
                      border: '1px solid oklch(1 0 0 / 0.07)',
                      color: 'oklch(0.78 0.01 280)',
                    }}
                    onClick={() => void handleCreateVerificationNote()}
                    disabled={createVerificationNoteMutation.isPending}
                  >
                    {createVerificationNoteMutation.isPending
                      ? 'Generating note...'
                      : 'Verification note'}
                  </button>
                )}

                {!isNoteMode && selectedWorkItems.length > 0 && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={currentUpdateWorkItemStatus}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-[5px] text-xs font-medium"
                    style={
                      currentUpdateWorkItemStatus
                        ? {
                            background:
                              'color-mix(in oklch, oklch(0.78 0.18 295) 14%, transparent)',
                            border:
                              '1px solid color-mix(in oklch, oklch(0.78 0.18 295) 30%, transparent)',
                            color: 'oklch(0.78 0.18 295)',
                          }
                        : {
                            background: 'oklch(1 0 0 / 0.03)',
                            border: '1px solid oklch(1 0 0 / 0.07)',
                            color: 'oklch(0.78 0.01 280)',
                          }
                    }
                    onClick={() =>
                      updateDraft({
                        updateWorkItemStatus: !currentUpdateWorkItemStatus,
                      })
                    }
                  >
                    <ToolCheckmark checked={currentUpdateWorkItemStatus} />
                    Update work item status
                  </button>
                )}

                {/* Source branch / parent task selector */}
                {!isNoteMode &&
                  currentCreateWorktree &&
                  selectedProjectId &&
                  (branches.length > 0 || activeProjectTasks.length > 0) && (
                    <div
                      className="inline-flex shrink-0 items-center gap-[5px] rounded-[5px] px-2.5 py-[5px] text-xs"
                      style={{
                        background: 'oklch(1 0 0 / 0.03)',
                        border: '1px solid oklch(1 0 0 / 0.07)',
                      }}
                    >
                      {draft?.parentTaskId && (
                        <span style={{ color: 'oklch(0.55 0.01 280)' }}>
                          child of
                        </span>
                      )}
                      <select
                        value={currentUseExistingBranch ? 'reuse' : 'new'}
                        onChange={(event) =>
                          updateDraft({
                            useExistingBranch: event.target.value === 'reuse',
                            parentTaskId: null,
                          })
                        }
                        className="bg-transparent text-ink-1 max-w-[180px] rounded border-0 px-1 text-xs outline-none"
                      >
                        <option value="new">New branch</option>
                        <option value="reuse">Existing branch</option>
                      </select>
                      <BranchOrTaskSelect
                        branches={selectableBranchInfos}
                        favoriteBranches={selectedProject?.favoriteBranches}
                        defaultBranch={selectedProject?.defaultBranch}
                        activeTasks={
                          currentUseExistingBranch ? [] : activeProjectTasks
                        }
                        value={currentSourceBranch ?? undefined}
                        selectedTaskId={draft?.parentTaskId}
                        onChange={handleBranchOrTaskChange}
                        label="Source branch or parent task"
                        side="top"
                        size="xs"
                      />
                    </div>
                  )}

                {!isNoteMode && selectedProjectId && (
                  <NewTaskMoreMenu projectId={selectedProjectId} />
                )}
              </div>

              <div className="flex-1" />

              <div className="text-ink-3 flex items-center gap-3 font-mono text-[10.5px] whitespace-nowrap">
                {!isNoteMode && showSearchInput && (
                  <span className="flex items-center gap-1">
                    <Kbd shortcut="cmd+right" /> project
                  </span>
                )}
                {!isNoteMode && canToggleMode && (
                  <>
                    <div
                      className="mx-1 h-[18px] w-px"
                      style={{ background: 'oklch(1 0 0 / 0.06)' }}
                    />
                    <span className="flex items-center gap-1">
                      <Kbd shortcut="cmd+m" />{' '}
                      {inputMode === 'search' ? 'prompt' : 'search'}
                    </span>
                  </>
                )}
                {inputMode === 'search' && searchStep === 'select' && (
                  <>
                    <span className="flex items-center gap-1">
                      <Kbd shortcut="up" /> <Kbd shortcut="down" /> navigate
                    </span>
                    <span className="flex items-center gap-1">
                      <Kbd shortcut="enter" /> select
                    </span>
                    {canAdvanceToCompose && (
                      <span className="flex items-center gap-1">
                        <Kbd shortcut="cmd+enter" /> next
                      </span>
                    )}
                  </>
                )}
                {inputMode === 'search' && searchStep === 'compose' && (
                  <>
                    <span className="flex items-center gap-1">
                      <Kbd shortcut="escape" /> back
                    </span>
                    <span className="flex items-center gap-1">
                      <Kbd shortcut="cmd+enter" /> start
                    </span>
                  </>
                )}
                {isPreparingTask && <span>Attaching work item files…</span>}
                {isNoteMode && (
                  <span className="flex items-center gap-1">
                    <Kbd shortcut="cmd+enter" /> create note
                  </span>
                )}
                {!isNoteMode && inputMode === 'prompt' && (
                  <span className="flex items-center gap-1">
                    <Kbd shortcut="cmd+enter" /> start
                  </span>
                )}
                <span className="flex items-center gap-1">
                  <Kbd shortcut="cmd+shift+escape" /> discard
                </span>
              </div>
            </div>
          </div>
        </div>
      </FocusLock>
    </KeyboardLayerProvider>,
    document.body,
  );
}

function ProjectButtonContent({ project }: { project: Project }) {
  return (
    <>
      <ProjectLogoBackground project={project} showColorFallback size="sm" />
      <span className="relative z-10 truncate">{project.name}</span>
    </>
  );
}

function getProjectButtonStyle(project: Project, isSelected: boolean) {
  return isSelected
    ? {
        background: `color-mix(in oklch, ${project.color} 18%, transparent)`,
        border: `1px solid color-mix(in oklch, ${project.color} 45%, transparent)`,
        color: 'oklch(0.99 0 0)',
        fontWeight: 500,
      }
    : {
        background: 'transparent',
        border: '1px solid transparent',
        color: 'oklch(0.78 0.01 280)',
        fontWeight: 400,
      };
}

function SortableProjectButton({
  project,
  isSelected,
  onSelect,
}: {
  project: Project;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: project.id });

  return (
    <button
      ref={setNodeRef}
      data-project-tab={project.id}
      onClick={isDragging ? undefined : onSelect}
      className="relative flex min-w-0 items-center gap-[7px] overflow-hidden rounded-md px-[11px] py-[5px] text-left text-[12.5px] tracking-tight"
      style={{
        ...getProjectButtonStyle(project, isSelected),
        transform: DndCSS.Translate.toString(transform),
        transition: transition ?? undefined,
        opacity: isDragging ? 0.5 : 1,
        zIndex: isDragging ? 10 : undefined,
        boxShadow: isDragging ? '0 4px 16px oklch(0 0 0 / 0.4)' : undefined,
      }}
      {...attributes}
      {...listeners}
    >
      <ProjectButtonContent project={project} />
    </button>
  );
}

function ProjectGrid({
  sortedProjects,
  selectedProjectId,
  onSelectProject,
  onReorderProjects,
}: {
  sortedProjects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (projectId: string | null) => void;
  onReorderProjects: (orderedIds: string[]) => void;
}) {
  const projectGridRef = useRef<HTMLDivElement>(null);

  // Require 8px movement before drag starts so clicks aren't hijacked
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const projectIds = useMemo(
    () => sortedProjects.map((p) => p.id),
    [sortedProjects],
  );

  useEffect(() => {
    const gridContainer = projectGridRef.current;
    if (!gridContainer) return;

    const selectedValue = selectedProjectId ?? 'note';
    const selector = `[data-project-tab="${selectedValue}"]`;
    const selectedCard =
      gridContainer.querySelector<HTMLButtonElement>(selector);
    if (!selectedCard) return;

    selectedCard.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [selectedProjectId, sortedProjects.length]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = projectIds.indexOf(active.id as string);
      const newIndex = projectIds.indexOf(over.id as string);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(projectIds, oldIndex, newIndex);
      onReorderProjects(reordered);
    },
    [projectIds, onReorderProjects],
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
      autoScroll={false}
    >
      <div
        ref={projectGridRef}
        className="grid max-h-[180px] shrink-0 grid-cols-7 gap-1 overflow-y-auto px-3 py-2 sm:grid-cols-8 lg:grid-cols-10"
        style={{
          borderTop: '1px solid oklch(1 0 0 / 0.04)',
          borderBottom: '1px solid oklch(1 0 0 / 0.04)',
          background: 'oklch(0 0 0 / 0.2)',
        }}
      >
        <button
          data-project-tab="note"
          onClick={() => onSelectProject(null)}
          className="flex min-w-0 items-center gap-[7px] rounded-md px-[11px] py-[5px] text-[12.5px] tracking-tight transition-colors"
          style={
            selectedProjectId === null
              ? {
                  background: 'oklch(1 0 0 / 0.08)',
                  border: '1px solid oklch(1 0 0 / 0.14)',
                  color: 'oklch(0.99 0 0)',
                  fontWeight: 500,
                }
              : {
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: 'oklch(0.78 0.01 280)',
                  fontWeight: 400,
                }
          }
        >
          <span
            className="h-[7px] w-[7px] shrink-0 rounded-full"
            style={{ background: 'oklch(0.55 0.01 280)' }}
          />
          <span className="truncate">Note</span>
        </button>

        <SortableContext items={projectIds} strategy={rectSortingStrategy}>
          {sortedProjects.map((project) => (
            <SortableProjectButton
              key={project.id}
              project={project}
              isSelected={selectedProjectId === project.id}
              onSelect={() => onSelectProject(project.id)}
            />
          ))}
        </SortableContext>
      </div>
    </DndContext>
  );
}

/** Themed checkbox matching the aurora-glass toolbar style. */
function ToolCheckmark({ checked }: { checked: boolean }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-[3px]"
      style={{
        width: 13,
        height: 13,
        background: checked ? 'oklch(0.78 0.18 295)' : 'oklch(1 0 0 / 0.05)',
        border: `1px solid ${checked ? 'oklch(0.78 0.18 295)' : 'oklch(1 0 0 / 0.18)'}`,
      }}
    >
      {checked && (
        <svg
          width={9}
          height={9}
          viewBox="0 0 24 24"
          fill="none"
          stroke="oklch(0.12 0 0)"
          strokeWidth={3.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 6L9 17l-5-5" />
        </svg>
      )}
    </span>
  );
}

// Work item search mode content with real work items
function SearchModeContent({
  project,
  draftKey,
  selectedWorkItemIds,
  onWorkItemToggle,
  onClearSelectedWorkItems,
  onHighlightChange,
  escapeInterceptorRef,
  onAdvanceToCompose,
  canAdvance,
}: {
  project: Project | null;
  draftKey: string;
  selectedWorkItemIds: string[];
  onWorkItemToggle: (workItem: AzureDevOpsWorkItem) => void;
  onClearSelectedWorkItems: () => void;
  onHighlightChange?: (workItemId: string | null) => void;
  escapeInterceptorRef: React.RefObject<(() => boolean) | null>;
  onAdvanceToCompose: () => void;
  canAdvance: boolean;
}) {
  // Subscribed here rather than passed down from the overlay, so filter
  // keystrokes re-render only this subtree. Deliberately NOT deferred:
  // `exactMatchWorkItemId` (and therefore the highlight that Enter acts on) is
  // derived from this value, so deferring it lets a fast "type #12345 then
  // select" land on the previously highlighted item.
  const filter = useNewTaskDraftStore(
    (state) => state.drafts[draftKey]?.workItemsFilter ?? '',
  );
  const setDraft = useNewTaskDraftStore((state) => state.setDraft);
  const handleSearchChange = useCallback(
    (workItemsFilter: string) => setDraft(draftKey, { workItemsFilter }),
    [draftKey, setDraft],
  );
  const selection = useMemo(
    () => ({
      selectedWorkItemIds,
      onToggleSelect: onWorkItemToggle,
      onClearSelection: onClearSelectedWorkItems,
    }),
    [selectedWorkItemIds, onWorkItemToggle, onClearSelectedWorkItems],
  );

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-ink-2 text-center">
          <p className="text-sm">Select a project to search work items</p>
        </div>
      </div>
    );
  }

  if (!projectHasWorkItems(project)) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-ink-2 text-center">
          <p className="text-sm">No work items linked to this project.</p>
          <p className="mt-1 text-xs">
            Link Azure DevOps in project settings to see work items.
          </p>
        </div>
      </div>
    );
  }

  return (
    <WorkItemWorkspace
      key={project.id}
      project={project as ConfiguredWorkItemProject}
      surface="new-task"
      selection={selection}
      onHighlightChange={onHighlightChange}
      escapeInterceptorRef={escapeInterceptorRef}
      search={filter}
      onSearchChange={handleSearchChange}
      defaultFilters={CURRENT_ITERATION_DEFAULT_FILTERS}
      excludeWorkItemTypes={WORK_ITEM_SELECTION_EXCLUDE_TYPES}
      headerActions={
        canAdvance ? (
          <Button variant="primary" size="sm" onClick={onAdvanceToCompose}>
            Next
            <ChevronRight className="h-3 w-3" />
            <Kbd shortcut="cmd+enter" className="ml-1" />
          </Button>
        ) : undefined
      }
    />
  );
}
