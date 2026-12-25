import { Plus, Trash2 } from 'lucide-react';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { nanoid } from 'nanoid';



import {
  type AddStepPresetType,
  useAddStepDialogDraft,
  useNavigationStore,
} from '@/stores/navigation';
import type {
  AgentBackendType,
  PromptFilePart,
  PromptImagePart,
} from '@shared/agent-backend-types';
import {
  AVAILABLE_BACKENDS,
  getModelsForBackend,
  getModelThinkingCapabilities,
} from '@/features/agent/ui-backend-selector';
import {
  getThinkingEffortOptions,
  normalizeThinkingEffortForModel,
} from '@shared/thinking-settings';
import {
  type InteractionMode,
  type ModelPreference,
  normalizeInteractionModeForBackend,
  type PromptSnippet,
  type ReviewerConfig,
  type ThinkingEffort,
} from '@shared/types';
import {
  KeyboardLayerProvider,
  useKeyboardLayer,
} from '@/common/context/keyboard-bindings';
import {
  PromptTextarea,
  type PromptTextareaRef,
} from '@/features/common/ui-prompt-textarea';
import {
  RateLimitSwapPreview,
  resolveRateLimitSwapSelection,
  useRateLimitSwapPreview,
} from '@/features/agent/ui-rate-limit-swap-preview';
import {
  resolvePromptSnippet,
  type SnippetVariableContext,
} from '@/lib/resolve-snippet-template';
import {
  reviewCommentToAgentMemoryCapture,
  synthesizeReviewPrompt,
  useReviewComments,
} from '@/stores/review-comments';
import {
  RESOLVED_MODEL_QUERY_KEY,
  useActivateModelProfile,
  useEffectiveModelProfile,
  useResolvedModelForRole,
} from '@/hooks/use-model-profiles';
import {
  reviewCommentToPill,
  ReviewPillsQueue,
} from '@/features/common/ui-review-pills';
import { Select, type SelectOption } from '@/common/ui/select';
import {
  useBackendsSetting,
  usePromptSnippetsSetting,
} from '@/hooks/use-settings';
import { useProject, useProjectFeatureMap } from '@/hooks/use-projects';
import type { AgentMemoryTaskReviewCapture } from '@shared/agent-memory-types';
import { BackendModelPresetPicker } from '@/features/agent/ui-backend-model-preset-picker';
import { buildAttachedFilesXml } from '@/lib/file-attachment-utils';
import { buildWorkItemSnippetContext } from '@/features/new-task/ui-prompt-composer';
import { Button } from '@/common/ui/button';
import { Checkbox } from '@/common/ui/checkbox';
import { expandFeatureReferencesInPrompt } from '@/lib/prompt-feature-context';
import { getDefaultInteractionMode } from '@/lib/default-interaction-mode';
import { IconButton } from '@/common/ui/icon-button';
import { Input } from '@/common/ui/input';
import { Kbd } from '@/common/ui/kbd';
import { listSelectableProfiles, type ResolvedModel } from '@shared/model-profiles';
import { Modal } from '@/common/ui/modal';
import { ModelProfileSwitcher } from '@/features/agent/ui-model-profile-switcher';
import { ModeSelector } from '@/features/agent/ui-mode-selector';
import { Textarea } from '@/common/ui/textarea';
import { ThinkingSelector } from '@/features/agent/ui-thinking-selector';
import {
  backendModelsQueryOptions,
  useBackendModels,
} from '@/hooks/use-backend-models';
import { useCommands } from '@/common/hooks/use-commands';
import { useQueryClient } from '@tanstack/react-query';
import { useToastStore } from '@/stores/toasts';
import { useRelatedTestCasesForWorkItems } from '@/hooks/use-work-items';
import { useSkills } from '@/hooks/use-skills';
import { useTask } from '@/hooks/use-tasks';
import { useWorkItemsByIds } from '@/hooks/use-work-items';



function createDefaultReviewers(backend: AgentBackendType): ReviewerConfig[] {
  return [
    {
      id: nanoid(),
      label: 'Bug Detection',
      focusPrompt:
        'Focus on potential bugs, edge cases, error handling, and logic errors.',
      backend,
      model: 'default',
    },
    {
      id: nanoid(),
      label: 'Code Quality',
      focusPrompt:
        'Focus on code quality, readability, naming conventions, and maintainability.',
      backend,
      model: 'default',
    },
    {
      id: nanoid(),
      label: 'Security & Performance',
      focusPrompt:
        'Focus on security vulnerabilities, performance bottlenecks, and resource management.',
      backend,
      model: 'default',
    },
  ];
}

function ReviewerModelSelect({
  reviewer,
  onChange,
}: {
  reviewer: ReviewerConfig;
  onChange: (model: ModelPreference) => void;
}) {
  const { data: dynamicModels } = useBackendModels(reviewer.backend);
  const modelOptions = useMemo(
    () =>
      getModelsForBackend(reviewer.backend, dynamicModels).map(
        (m): SelectOption<string> => ({
          value: m.value,
          label: m.label,
          description: m.description,
        }),
      ),
    [reviewer.backend, dynamicModels],
  );

  return (
    <Select
      value={reviewer.model ?? 'default'}
      onChange={(value) => onChange(value as ModelPreference)}
      options={modelOptions}
      side="top"
      className="w-[130px]"
    />
  );
}

const STEP_PRESET_OPTIONS = [
  {
    value: 'new-session',
    label: 'New session',
    description: 'Start from a fresh context',
  },
  {
    value: 'continue',
    label: 'Continue',
    description: 'Continue with summary of previous step',
  },
  {
    value: 'review-changes',
    label: 'Review changes',
    description: 'Run a dedicated code review step',
  },
] as const;

function AddStepPromptSection({
  taskId,
  presetType,
  isOpen,
  skills,
  projectRoot,
  projectId,
  featureMap,
  images,
  files,
  promptSnippets,
  snippetVariableContext,
  onSnippetNeedsContext,
  onPromptChange,
  onEnterKey,
  onImageAttach,
  onImageRemove,
  onFileAttach,
  onFileRemove,
  onAutocompleteOpenChange,
}: {
  taskId: string;
  presetType: AddStepPresetType;
  isOpen: boolean;
  skills: ReturnType<typeof useSkills>['data'];
  projectRoot?: string | null;
  projectId?: string;
  featureMap: ReturnType<typeof useProjectFeatureMap>['data'];
  images: PromptImagePart[];
  files: PromptFilePart[];
  promptSnippets: ReturnType<typeof usePromptSnippetsSetting>['data'];
  snippetVariableContext: SnippetVariableContext;
  onSnippetNeedsContext: (snippet: PromptSnippet) => void;
  onPromptChange: (value: string) => void;
  onEnterKey: (e: KeyboardEvent<HTMLTextAreaElement>) => true | undefined;
  onImageAttach: (image: PromptImagePart) => void;
  onImageRemove: (index: number) => void;
  onFileAttach: (file: PromptFilePart) => void;
  onFileRemove: (index: number) => void;
  onAutocompleteOpenChange: (isOpen: boolean) => void;
}) {
  const { draft } = useAddStepDialogDraft(taskId);
  const { promptTemplate } = draft;
  const textareaRef = useRef<PromptTextareaRef>(null);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }, [isOpen]);

  const stepSnippets = useMemo(
    () => promptSnippets.filter((s) => s.enabled && s.contexts.newTaskStep),
    [promptSnippets],
  );

  return (
    <>
      {stepSnippets.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {stepSnippets.map((snippet) => (
            <button
              key={snippet.id}
              type="button"
              className="bg-bg-2 text-ink-2 hover:bg-bg-3 hover:text-ink-1 rounded-full px-2.5 py-0.5 text-xs transition-colors"
              onClick={() => {
                if (/{{[^}]*\bworkItems\b/.test(snippet.template)) {
                  onSnippetNeedsContext(snippet);
                } else {
                  const { output } = resolvePromptSnippet(
                    snippet,
                    snippetVariableContext,
                  );
                  onPromptChange(output);
                }
                setTimeout(() => textareaRef.current?.focus(), 0);
              }}
            >
              {snippet.name}
            </button>
          ))}
        </div>
      )}
      <PromptTextarea
        ref={textareaRef}
        value={promptTemplate}
        onChange={onPromptChange}
        onEnterKey={onEnterKey}
        placeholder={
          presetType === 'review-changes'
            ? 'Optional: add any extra review focus...'
            : 'Describe what this step should do...'
        }
        maxHeight={200}
        showCommands
        skills={skills}
        enableFilePathAutocomplete={!!projectRoot}
        projectRoot={projectRoot}
        projectId={projectId}
        featureMap={featureMap}
        images={images}
        onImageAttach={onImageAttach}
        onImageRemove={onImageRemove}
        files={files}
        onFileAttach={onFileAttach}
        onFileRemove={onFileRemove}
        promptSnippets={promptSnippets}
        snippetVariableContext={snippetVariableContext}
        onAutocompleteOpenChange={onAutocompleteOpenChange}
      />
    </>
  );
}

function AddStepSubmitButton({
  taskId,
  presetType,
  hasReviewComments,
  hasFiles,
  reviewersValid,
  isSubmitting,
  onSubmit,
}: {
  taskId: string;
  presetType: AddStepPresetType;
  hasReviewComments: boolean;
  hasFiles: boolean;
  reviewersValid: boolean;
  isSubmitting: boolean;
  onSubmit: () => void;
}) {
  const promptTemplate = useNavigationStore(
    (state) => state.addStepDrafts[taskId]?.promptTemplate ?? '',
  );
  const canSubmit =
    presetType === 'review-changes'
      ? reviewersValid
      : promptTemplate.trim().length > 0 || hasReviewComments || hasFiles;

  return (
    <Button
      type="button"
      onClick={onSubmit}
      disabled={!canSubmit}
      loading={isSubmitting}
      variant="primary"
    >
      Add Step
      <Kbd shortcut="cmd+enter" className="ml-1" />
    </Button>
  );
}

function AddStepDialogFooter({
  taskId,
  presetType,
  hasReviewComments,
  hasFiles,
  reviewersValid,
  isSubmitting,
  autoStart,
  onAutoStartChange,
  onClose,
  onSubmit,
}: {
  taskId: string;
  presetType: AddStepPresetType;
  hasReviewComments: boolean;
  hasFiles: boolean;
  reviewersValid: boolean;
  isSubmitting: boolean;
  autoStart: boolean;
  onAutoStartChange: (enabled: boolean) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex items-center justify-between pt-1">
      <div className="flex items-center gap-2">
        <Checkbox
          size="sm"
          checked={autoStart}
          onChange={onAutoStartChange}
          label="Auto-start"
        />
        <Kbd shortcut="cmd+shift+s" />
      </div>
      <div className="flex gap-3">
        <Button type="button" onClick={onClose} variant="ghost">
          Cancel
        </Button>
        <AddStepSubmitButton
          taskId={taskId}
          presetType={presetType}
          hasReviewComments={hasReviewComments}
          hasFiles={hasFiles}
          reviewersValid={reviewersValid}
          isSubmitting={isSubmitting}
          onSubmit={onSubmit}
        />
      </div>
    </div>
  );
}

export function AddStepDialog({
  isOpen,
  onClose,
  onConfirm,
  defaultBackend = 'claude-code',
  defaultModel = 'default',
  defaultThinkingEffort = 'default',
  taskId,
  activeStepId,
  projectRoot,
  projectId,
  canContinue = true,
}: {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (data: {
    promptTemplate: string;
    hasUserPrompt: boolean;
    presetType: AddStepPresetType;
    interactionMode: InteractionMode;
    agentBackend: AgentBackendType;
    modelPreference: ModelPreference;
    thinkingEffort: ThinkingEffort;
    images: PromptImagePart[];
    start: boolean;
    includedReviewCommentIds: string[];
    agentMemoryUserText: string;
    agentMemoryReviews: AgentMemoryTaskReviewCapture[];
    reviewers?: ReviewerConfig[];
  }) => boolean | Promise<boolean>;
  defaultBackend?: AgentBackendType;
  defaultModel?: ModelPreference;
  defaultThinkingEffort?: ThinkingEffort | null;
  taskId: string;
  activeStepId?: string;
  projectRoot?: string | null;
  projectId?: string;
  canContinue?: boolean;
}) {
  const layer = useKeyboardLayer('dialog', { exclusive: isOpen });
  const presetType = useNavigationStore(
    (state) => state.addStepDrafts[taskId]?.presetType ?? 'new-session',
  );
  const presetOptions = canContinue
    ? STEP_PRESET_OPTIONS
    : STEP_PRESET_OPTIONS.filter((option) => option.value !== 'continue');
  const setDraftAction = useNavigationStore((state) => state.setAddStepDraft);
  const clearDraftAction = useNavigationStore(
    (state) => state.clearAddStepDraft,
  );
  const setDraft = useCallback(
    (
      update: Partial<{
        promptTemplate: string;
        presetType: AddStepPresetType;
      }>,
    ) => setDraftAction(taskId, update),
    [taskId, setDraftAction],
  );
  const clearDraft = useCallback(
    () => clearDraftAction(taskId),
    [taskId, clearDraftAction],
  );

  useEffect(() => {
    if (isOpen && !canContinue && presetType === 'continue') {
      setDraft({ presetType: 'new-session' });
    }
  }, [canContinue, isOpen, presetType, setDraft]);

  const [interactionMode, setInteractionMode] =
    useState<InteractionMode>('ask');
  // Seeded once per open, from the project's auto-accept setting. Kept out of
  // the on-open reset effect below because the project query may still be in
  // flight when the dialog opens: re-running that whole effect on a late
  // arrival would clobber the user's other in-progress selections.
  const modeSeededRef = useRef(false);
  const [backend, setBackend] = useState<AgentBackendType>(defaultBackend);
  const [model, setModel] = useState<ModelPreference>(defaultModel);
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>(
    defaultThinkingEffort ?? 'default',
  );
  const [backendModelPresetId, setBackendModelPresetId] = useState<
    string | null
  >(null);
  const [images, setImages] = useState<PromptImagePart[]>([]);
  const [files, setFiles] = useState<PromptFilePart[]>([]);
  const [autoStart, setAutoStart] = useState(true);
  const [includeReviewComments, setIncludeReviewComments] = useState(true);
  const [showReviewPreview, setShowReviewPreview] = useState(false);
  const [isAutocompleteOpen, setIsAutocompleteOpen] = useState(false);
  const [shouldLoadWorkItemContext, setShouldLoadWorkItemContext] =
    useState(false);
  const [pendingSnippet, setPendingSnippet] = useState<PromptSnippet | null>(
    null,
  );
  const [reviewers, setReviewers] = useState<ReviewerConfig[]>(
    createDefaultReviewers(defaultBackend),
  );
  const userTouchedSelectionRef = useRef(false);
  const [userTouchedSelection, setUserTouchedSelection] = useState(false);
  const markUserTouchedSelection = useCallback(() => {
    userTouchedSelectionRef.current = true;
    setUserTouchedSelection(true);
  }, [setUserTouchedSelection]);

  // `cmd+j` cycles model profiles, mirroring the New Task overlay. Activating a
  // profile re-seeds the step's model through the resolver, so — like a pick
  // from the switcher — it supersedes any "Override this step only…" choice.
  const queryClient = useQueryClient();
  const addToast = useToastStore((state) => state.addToast);
  const { profiles, effectiveProfileId, policy } =
    useEffectiveModelProfile(projectId);
  const { mutateAsync: activateProfile } = useActivateModelProfile(projectId);
  // Target of the newest in-flight press. The optimistic active id only lands
  // after `onMutate` awaits `cancelQueries`, so a fast double press would
  // otherwise read the old id twice and activate the same profile twice.
  const pendingProfileIdRef = useRef<string | null>(null);
  // Presses are persisted in the order they were typed.
  const activationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingActivationsRef = useRef(0);
  const cycleProfile = useCallback(() => {
    if (projectId && !policy) return;
    const selectable = listSelectableProfiles({ profiles, policy });
    if (selectable.length === 0) return;
    const currentIndex = selectable.findIndex(
      (profile) =>
        profile.id === (pendingProfileIdRef.current ?? effectiveProfileId),
    );
    const nextId = selectable[(currentIndex + 1) % selectable.length].id;
    pendingProfileIdRef.current = nextId;
    pendingActivationsRef.current += 1;

    const run = activationQueueRef.current.then(() => activateProfile(nextId));
    activationQueueRef.current = run.then(
      async () => {
        // Only a successful switch drops the step override; a rejected one
        // keeps whatever the user had picked by hand.
        userTouchedSelectionRef.current = false;
        setUserTouchedSelection(false);
        // Settle the resolved model before the queue drains, so a submit that
        // waited on this queue reads the new profile's model.
        await queryClient.refetchQueries({ queryKey: RESOLVED_MODEL_QUERY_KEY });
      },
      () => {
        addToast({ message: 'Could not switch model profile.', type: 'error' });
      },
    ).finally(() => {
      pendingActivationsRef.current -= 1;
      if (pendingActivationsRef.current === 0) {
        pendingProfileIdRef.current = null;
      }
    });
  }, [
    activateProfile,
    addToast,
    effectiveProfileId,
    policy,
    profiles,
    projectId,
    queryClient,
    setUserTouchedSelection,
  ]);

  const { data: backendsSetting } = useBackendsSetting();
  // Defaults for any backend the user picks by hand come from the resolver
  // (active profile / project policy), never from the legacy per-backend
  // default-model setting.
  const { data: resolvedAgentModel } = useResolvedModelForRole(
    'agent',
    projectId ?? null,
  );
  const enabledBackends =
    backendsSetting?.enabledBackends ??
    ([defaultBackend] as AgentBackendType[]);
  const reviewerBackendOptions = AVAILABLE_BACKENDS.filter((option) =>
    enabledBackends.includes(option.value),
  ).map((option) => ({
    value: option.value,
    label: option.label,
    description: option.description,
  }));
  const { data: skills } = useSkills({
    taskId,
    stepId: activeStepId,
  });
  const { data: promptSnippets = [] } = usePromptSnippetsSetting();
  const { data: stepTask, isLoading: isTaskLoading } = useTask(taskId);
  const { data: stepProject, isLoading: isProjectLoading } = useProject(
    projectId ?? '',
  );
  const { data: featureMap = null } = useProjectFeatureMap(projectId ?? null);
  const taskWorkItemIds = useMemo(
    () => (stepTask?.workItemIds ?? []).map(Number).filter(Number.isFinite),
    [stepTask?.workItemIds],
  );
  const { data: taskWorkItems = [], isFetched: hasFetchedWorkItems } =
    useWorkItemsByIds({
    providerId: stepProject?.workItemProviderId ?? null,
    projectName: stepProject?.workItemProjectName ?? null,
    workItemIds: taskWorkItemIds,
    enabled: isOpen && shouldLoadWorkItemContext,
    });
  const { data: testCasesByWorkItem = {}, isFetched: hasFetchedTestCases } =
    useRelatedTestCasesForWorkItems({
      providerId: stepProject?.workItemProviderId ?? null,
      projectName: stepProject?.workItemProjectName ?? null,
      workItemIds: taskWorkItemIds,
      enabled: isOpen && shouldLoadWorkItemContext,
    });
  const { data: dynamicModels } = useBackendModels(backend);
  const reviewComments = useReviewComments(taskId);
  const openReviewComments = useMemo(
    () => reviewComments.filter((comment) => !comment.resolved),
    [reviewComments],
  );
  const reviewPills = useMemo(
    () => openReviewComments.map(reviewCommentToPill),
    [openReviewComments],
  );
  const reviewPromptParts = useMemo(
    () => synthesizeReviewPrompt(openReviewComments),
    [openReviewComments],
  );
  const reviewPromptText = useMemo(
    () =>
      reviewPromptParts
        ?.filter(
          (part): part is { type: 'text'; text: string } =>
            part.type === 'text',
        )
        .map((part) => part.text)
        .join('\n') ?? '',
    [reviewPromptParts],
  );
  const thinkingCapabilities = getModelThinkingCapabilities(
    model,
    dynamicModels,
  );
  const thinkingOptions = getThinkingEffortOptions({
    backend,
    model,
    capabilities: thinkingCapabilities,
  });
  const normalizedThinkingEffort = normalizeThinkingEffortForModel({
    backend,
    model,
    effort: thinkingEffort,
    capabilities: thinkingCapabilities,
  });
  const { data: rateLimitSuggestion } = useRateLimitSwapPreview(
    backend,
    isOpen && presetType !== 'review-changes' && !userTouchedSelection,
  );
  const snippetVariableContext: SnippetVariableContext = useMemo(
    () => ({
      task: stepTask
        ? {
            worktreePath: stepTask.worktreePath,
            name: stepTask.name,
            note: stepTask.prompt,
            sourceBranch: stepTask.sourceBranch,
            branchName: stepTask.branchName,
          }
        : undefined,
      project: stepProject
        ? { name: stepProject.name, path: stepProject.path }
        : undefined,
      workItems: buildWorkItemSnippetContext({
        workItems: taskWorkItems,
        testCasesByWorkItem,
      }),
    }),
    [stepProject, taskWorkItems, testCasesByWorkItem, stepTask],
  );

  const handleSnippetNeedsContext = useCallback(
    (snippet: PromptSnippet) => {
      setPendingSnippet(snippet);
      setShouldLoadWorkItemContext(true);
    },
    [],
  );

  useEffect(() => {
    if (!pendingSnippet) return;

    const hasWorkItemSource =
      taskWorkItemIds.length > 0 &&
      !!stepProject?.workItemProviderId &&
      !!stepProject?.workItemProjectName;
    if (
      isTaskLoading ||
      isProjectLoading ||
      (hasWorkItemSource && (!hasFetchedWorkItems || !hasFetchedTestCases))
    ) {
      return;
    }

    const { output } = resolvePromptSnippet(
      pendingSnippet,
      snippetVariableContext,
    );
    startTransition(() => {
      setDraft({ promptTemplate: output });
      setPendingSnippet(null);
      setShouldLoadWorkItemContext(false);
    });
  }, [
    hasFetchedTestCases,
    hasFetchedWorkItems,
    isProjectLoading,
    isTaskLoading,
    pendingSnippet,
    setDraft,
    snippetVariableContext,
    stepProject?.workItemProviderId,
    stepProject?.workItemProjectName,
    taskWorkItemIds.length,
  ]);

  const handlePromptChange = useCallback(
    (value: string) => {
      setPendingSnippet(null);
      setShouldLoadWorkItemContext(false);
      setDraft({ promptTemplate: value });
    },
    [setDraft],
  );

  // Deliberately depends on `isOpen` only. The resolver-provided defaults
  // change whenever the active / effective profile changes, and re-running this
  // reset then would also clear the user's images, files and auto-start choice.
  // Seeding from those defaults is the next effect's job.
  useEffect(() => {
    if (isOpen) {
      userTouchedSelectionRef.current = false;
      startTransition(() => setUserTouchedSelection(false));
      startTransition(() => setBackendModelPresetId(null));
      startTransition(() => setImages([]));
       startTransition(() => setFiles([]));
       startTransition(() => setShouldLoadWorkItemContext(false));
       startTransition(() => setPendingSnippet(null));
      startTransition(() => setAutoStart(true));
      startTransition(() => setIncludeReviewComments(true));
      startTransition(() => setShowReviewPreview(false));
      startTransition(() => setIsAutocompleteOpen(false));
    }
  }, [isOpen]);

  // Seed — and re-seed — the model selection from the resolver.
  //
  // Re-seeding is the point: picking a profile in the switcher only writes the
  // active / per-project profile, so without this the dialog kept whatever
  // triple it held when it opened and the step ran the old model. An explicit
  // "Override this step only…" pick wins, hence the touched guard.
  useEffect(() => {
    if (!isOpen || userTouchedSelectionRef.current) return;
    startTransition(() => setBackend(defaultBackend));
    startTransition(() => setModel(defaultModel));
    startTransition(() => setThinkingEffort(defaultThinkingEffort ?? 'default'));
    startTransition(() => setBackendModelPresetId(null));
    // `userTouchedSelection` is a dependency so that *clearing* it (a profile
    // pick superseding a raw override) re-runs this seed even when the
    // resolver's defaults happen not to change.
  }, [
    defaultBackend,
    defaultModel,
    defaultThinkingEffort,
    isOpen,
    userTouchedSelection,
  ]);

  // Reviewer defaults follow `defaultBackend` specifically, so they are re-made
  // when the resolver answers. Latching them to the first value instead left a
  // `review-changes` step running its reviewers on the placeholder backend
  // (`activeStep?.agentBackend ?? 'claude-code'`) while the step itself ran the
  // resolved one.
  useEffect(() => {
    if (!isOpen || userTouchedSelectionRef.current) return;
    startTransition(() => setReviewers(createDefaultReviewers(defaultBackend)));
  }, [defaultBackend, isOpen, userTouchedSelection]);

  // Re-arm the seed only when the dialog actually opens. Deliberately NOT part
  // of the reset effect above: that effect also depends on defaultBackend /
  // defaultModel / defaultThinkingEffort, so a settings query settling while
  // the dialog is open would re-arm the seed and clobber the user's mode.
  useEffect(() => {
    if (!isOpen) return;

    modeSeededRef.current = false;
    // Reset to the safe mode immediately. The dialog is never unmounted
    // (`if (!isOpen) return null` happens after the hooks), so without this the
    // previous open's mode stays live — and submittable — for as long as the
    // project query is in flight, which is exactly when the seed below bails.
    startTransition(() => setInteractionMode('ask'));
  }, [isOpen]);

  // Seed the step's interaction mode from the project's auto-accept setting,
  // once per open and only after the project query settles. The ref is also set
  // by the mode selector's onChange, so an explicit pick always wins over a
  // late-arriving project.
  useEffect(() => {
    if (!isOpen || modeSeededRef.current || isProjectLoading) return;

    modeSeededRef.current = true;
    // Not normalized against `backend`: this effect can run before the on-open
    // reset's `setBackend` has committed, so `backend` may still hold the
    // previous open's value — and normalizing 'ask' for a backend without an
    // ask mode yields 'auto'. ModeSelector normalizes for display and submit
    // normalizes against the real backend, so the raw default is correct here.
    setInteractionMode(getDefaultInteractionMode({ project: stepProject }));
  }, [isOpen, isProjectLoading, stepProject]);

  useEffect(() => {
    if (
      !isOpen ||
      presetType === 'review-changes' ||
      !rateLimitSuggestion?.swapped ||
      userTouchedSelection
    ) {
      return;
    }

    const nextBackend = rateLimitSuggestion.backend;
    startTransition(() => setBackend(nextBackend));
    startTransition(() => setBackendModelPresetId(null));
    startTransition(() =>
      setModel(
        rateLimitSuggestion.model ??
          (nextBackend !== backend ? 'default' : model),
      ),
    );
    startTransition(() =>
      setThinkingEffort(
        rateLimitSuggestion.thinkingEffort ??
          (nextBackend !== backend ? 'default' : normalizedThinkingEffort),
      ),
    );
    startTransition(() =>
      setInteractionMode((mode) =>
        normalizeInteractionModeForBackend({ backend: nextBackend, mode }),
      ),
    );
  }, [
    backend,
    isOpen,
    model,
    normalizedThinkingEffort,
    presetType,
    rateLimitSuggestion,
    userTouchedSelection,
  ]);

  const reviewersValid =
    reviewers.length > 0 &&
    reviewers.every(
      (reviewer) =>
        reviewer.label.trim().length > 0 &&
        reviewer.focusPrompt.trim().length > 0,
    );

  const submitStep = useCallback(async () => {
    const currentDraft = useNavigationStore.getState().addStepDrafts[taskId];
    const promptTemplate = currentDraft?.promptTemplate ?? '';
    const draftPresetType = currentDraft?.presetType ?? 'new-session';
    const submitPresetType =
      !canContinue && draftPresetType === 'continue'
        ? 'new-session'
        : draftPresetType;
    const canSubmit =
      submitPresetType === 'review-changes'
        ? reviewersValid
        : promptTemplate.trim().length > 0 ||
          (includeReviewComments && openReviewComments.length > 0) ||
          files.length > 0;
    if (!canSubmit) return;
    // A `cmd+j` just before submit: the seeded state still holds the previous
    // profile's model, so wait for the switch and read the re-resolved model.
    let selection = { backend, model, thinkingEffort: normalizedThinkingEffort };
    let submitReviewers = reviewers;
    if (pendingActivationsRef.current > 0) {
      while (pendingActivationsRef.current > 0) {
        await activationQueueRef.current;
      }
      const resolved = queryClient.getQueryData<ResolvedModel>([...RESOLVED_MODEL_QUERY_KEY, 'agent', projectId ?? null, null]);
      if (resolved && !userTouchedSelectionRef.current) {
        // `dynamicModels` belongs to the previous backend, where the new model
        // has no capabilities and its effort would be reset to default.
        const resolvedModels = await queryClient
          .fetchQuery(backendModelsQueryOptions(resolved.backend))
          .catch(() => undefined);
        selection = {
          backend: resolved.backend,
          model: resolved.model,
          // Without a model list there is nothing to check the effort against,
          // so trust the profile rather than drop it.
          thinkingEffort: resolvedModels
            ? normalizeThinkingEffortForModel({
                backend: resolved.backend,
                model: resolved.model,
                effort: resolved.thinkingEffort,
                capabilities: getModelThinkingCapabilities(
                  resolved.model,
                  resolvedModels,
                ),
              })
            : resolved.thinkingEffort,
        };
        // Reviewers still on the previous default follow the profile; ones
        // moved to another backend by hand stay there.
        if (resolved.backend !== defaultBackend) {
          submitReviewers = reviewers.map((reviewer) =>
            reviewer.backend === defaultBackend
              ? { ...reviewer, backend: resolved.backend, model: 'default' }
              : reviewer,
          );
        }
      }
    }
    const submitSelection = await resolveRateLimitSwapSelection({
      ...selection,
      enabled: submitPresetType !== 'review-changes',
    });

    const expandedPrompt = expandFeatureReferencesInPrompt({
      text: promptTemplate.trim(),
      featureMap,
    });
    const promptWithFiles = `${expandedPrompt}${buildAttachedFilesXml(files)}`;
    const shouldIncludeReviewComments =
      includeReviewComments && openReviewComments.length > 0;
    const reviewParts = shouldIncludeReviewComments ? reviewPromptParts : null;
    const reviewText =
      reviewParts
        ?.filter(
          (part): part is { type: 'text'; text: string } =>
            part.type === 'text',
        )
        .map((part) => part.text)
        .join('\n') ?? '';
    const reviewImages =
      reviewParts?.filter(
        (part): part is PromptImagePart => part.type === 'image',
      ) ?? [];

    const didConfirm = await onConfirm({
      promptTemplate: [promptWithFiles, reviewText]
        .filter((part) => part.trim().length > 0)
        .join('\n\n'),
      hasUserPrompt: expandedPrompt.trim().length > 0,
      presetType: submitPresetType,
      interactionMode: normalizeInteractionModeForBackend({
        backend: submitSelection.backend,
        mode: interactionMode,
      }),
      agentBackend: submitSelection.backend,
      modelPreference: submitSelection.model,
      thinkingEffort: submitSelection.thinkingEffort as ThinkingEffort,
      images: [...images, ...reviewImages],
      start: autoStart,
      includedReviewCommentIds: shouldIncludeReviewComments
        ? openReviewComments.map((comment) => comment.id)
        : [],
      agentMemoryUserText: promptTemplate.trim(),
      agentMemoryReviews: shouldIncludeReviewComments
        ? openReviewComments.map(reviewCommentToAgentMemoryCapture)
        : [],
      reviewers:
        submitPresetType === 'review-changes'
          ? submitReviewers.map((reviewer) => ({
              ...reviewer,
              label: reviewer.label.trim(),
              focusPrompt: reviewer.focusPrompt.trim(),
            }))
          : undefined,
    });
    if (didConfirm) clearDraft();
  }, [
    taskId,
    canContinue,
    onConfirm,
    interactionMode,
    backend,
    model,
    normalizedThinkingEffort,
    images,
    files,
    autoStart,
    reviewers,
    reviewersValid,
    featureMap,
    includeReviewComments,
    openReviewComments,
    reviewPromptParts,
    clearDraft,
    projectId,
    queryClient,
    defaultBackend,
  ]);

  // Submitting can wait on a profile switch with the dialog still open, so a
  // second press must not create the step again.
  const isSubmittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const handleSubmit = async () => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    await submitStep().finally(() => {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    });
  };

  const handleEnterKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.metaKey || e.ctrlKey) {
      void handleSubmit();
      return true;
    }
  };

  const handleImageAttach = useCallback((image: PromptImagePart) => {
    setImages((prev) => [...prev, image]);
  }, []);

  const handleImageRemove = useCallback((index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleFileAttach = useCallback((file: PromptFilePart) => {
    setFiles((prev) => [...prev, file]);
  }, []);

  const handleFileRemove = useCallback((index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  useCommands(
    'add-step-dialog',
    [
      isOpen && {
        label: 'Toggle Auto-start',
        shortcut: 'cmd+shift+s',
        hideInCommandPalette: true,
        handler: () => {
          setAutoStart((prev) => !prev);
        },
      },
      isOpen && {
        label: 'Cycle Model Profile',
        section: 'Model profiles',
        shortcut: 'cmd+j',
        handler: cycleProfile,
      },
    ],
    { layer },
  );

  if (!isOpen) return null;

  return (
    <KeyboardLayerProvider layer={layer}>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Add Step"
        size="lg"
        closeOnEscape={!isAutocompleteOpen}
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Select
              value={presetType}
              onChange={(value) =>
                setDraft({ presetType: value as AddStepPresetType })
              }
              options={[...presetOptions]}
              shortcut="cmd+t"
              side="top"
            />
          </div>
          <AddStepPromptSection
            taskId={taskId}
            presetType={presetType}
            isOpen={isOpen}
            skills={skills}
            projectRoot={projectRoot}
            projectId={projectId}
            featureMap={featureMap}
            images={images}
            files={files}
            promptSnippets={promptSnippets}
            snippetVariableContext={snippetVariableContext}
            onSnippetNeedsContext={handleSnippetNeedsContext}
            onPromptChange={handlePromptChange}
            onEnterKey={handleEnterKey}
            onImageAttach={handleImageAttach}
            onImageRemove={handleImageRemove}
            onFileAttach={handleFileAttach}
            onFileRemove={handleFileRemove}
            onAutocompleteOpenChange={setIsAutocompleteOpen}
          />
          {openReviewComments.length > 0 && (
            <div className="border-line bg-bg-1/50 rounded-lg border py-2">
              <div className="flex items-center justify-between px-3 pb-1.5">
                <Checkbox
                  size="sm"
                  checked={includeReviewComments}
                  onChange={setIncludeReviewComments}
                  label={`Include current comments (${openReviewComments.length})`}
                />
              </div>
              <ReviewPillsQueue
                pills={reviewPills}
                onPreview={
                  reviewPromptText
                    ? () => setShowReviewPreview(true)
                    : undefined
                }
              />
            </div>
          )}
          {presetType === 'review-changes' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-ink-1 text-xs font-medium">
                  Reviewers
                </span>
                <Button
                  type="button"
                  onClick={() =>
                    setReviewers((prev) => [
                      ...prev,
                      {
                        id: nanoid(),
                        label: '',
                        focusPrompt: '',
                        backend,
                        model: 'default',
                      },
                    ])
                  }
                  variant="ghost"
                  size="sm"
                  icon={<Plus />}
                >
                  Add reviewer
                </Button>
              </div>
              <div className="max-h-[240px] space-y-2 overflow-y-auto">
                {reviewers.map((reviewer, idx) => (
                  <div
                    key={reviewer.id}
                    className="bg-bg-1/50 border-glass-border rounded-md border p-2"
                  >
                    <div className="mb-1.5 flex items-center gap-2">
                      <Input
                        size="sm"
                        value={reviewer.label}
                        onChange={(e) =>
                          setReviewers((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, label: e.target.value } : r,
                            ),
                          )
                        }
                        placeholder="Reviewer label"
                        className="flex-1"
                      />
                      <Select
                        value={reviewer.backend}
                        onChange={(value) =>
                          setReviewers((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    backend: value as AgentBackendType,
                                    model:
                                      resolvedAgentModel?.backend === value
                                        ? resolvedAgentModel.model
                                        : 'default',
                                  }
                                : r,
                            ),
                          )
                        }
                        options={reviewerBackendOptions}
                        side="top"
                        className="w-[130px]"
                      />
                      <ReviewerModelSelect
                        reviewer={reviewer}
                        onChange={(model) =>
                          setReviewers((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, model } : r,
                            ),
                          )
                        }
                      />
                      <IconButton
                        onClick={() =>
                          setReviewers((prev) =>
                            prev.filter((_, i) => i !== idx),
                          )
                        }
                        size="sm"
                        icon={<Trash2 />}
                        tooltip="Remove reviewer"
                      />
                    </div>
                    <Textarea
                      size="sm"
                      value={reviewer.focusPrompt}
                      onChange={(e) =>
                        setReviewers((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, focusPrompt: e.target.value }
                              : r,
                          ),
                        )
                      }
                      placeholder="Focus prompt for this reviewer..."
                      rows={2}
                    />
                  </div>
                ))}
              </div>
              {!reviewersValid && (
                <p className="text-status-run text-xs">
                  Add at least one reviewer and fill every label/focus prompt.
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <ModeSelector
              value={interactionMode}
              onChange={(mode) => {
                // Count an explicit pick as "seeded" so a project query that
                // settles afterwards cannot overwrite the user's choice.
                modeSeededRef.current = true;
                setInteractionMode(mode);
              }}
              backend={backend}
              shortcut="cmd+i"
              side="top"
              layer={layer}
            />
            {/* Design §5: profiles first, raw pickers behind
                "Override this step only…". */}
            <ModelProfileSwitcher
              projectId={projectId}
              side="top"
              shortcutHint="cmd+j"
              // A profile pick supersedes an earlier "Override this step
              // only…" pick, so the seed effect is re-armed. Without this the
              // trigger showed the new profile while the step still submitted
              // the stale raw override.
              onProfileActivated={() => {
                userTouchedSelectionRef.current = false;
                setUserTouchedSelection(false);
              }}
              overrideContent={
                <div className="flex flex-wrap items-center gap-2">
                  <BackendModelPresetPicker
                    projectId={projectId}
                    backend={backend}
              model={model}
              selectedPresetId={backendModelPresetId}
              enabledBackends={enabledBackends}
              modelShortcut="cmd+l"
              side="top"
              layer={layer}
              onChange={(selection) => {
                markUserTouchedSelection();
                setBackend(selection.backend);
                setBackendModelPresetId(selection.presetId);
                setModel(selection.model);
                const nextCapabilities = getModelThinkingCapabilities(
                  selection.model,
                  dynamicModels,
                );
                setThinkingEffort(
                  normalizeThinkingEffortForModel({
                    backend: selection.backend,
                    model: selection.model,
                    effort: selection.thinkingEffort ?? 'default',
                    capabilities: nextCapabilities,
                  }),
                      );
                    }}
                  />
                  {!backendModelPresetId && (
                    <ThinkingSelector
                      value={normalizedThinkingEffort}
                      onChange={(nextThinkingEffort) => {
                        markUserTouchedSelection();
                        setThinkingEffort(nextThinkingEffort);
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
            {presetType !== 'review-changes' && (
              <RateLimitSwapPreview
                requestedBackend={backend}
                model={model}
                thinkingEffort={normalizedThinkingEffort}
                onApplySuggestion={(selection) => {
                  markUserTouchedSelection();
                  setBackend(selection.backend);
                  setBackendModelPresetId(null);
                  setModel(selection.model as ModelPreference);
                  setThinkingEffort(selection.thinkingEffort as ThinkingEffort);
                  setInteractionMode((mode) =>
                    normalizeInteractionModeForBackend({
                      backend: selection.backend,
                      mode,
                    }),
                  );
                }}
              />
            )}
          </div>
          <AddStepDialogFooter
            taskId={taskId}
            presetType={presetType}
            hasReviewComments={
              includeReviewComments && openReviewComments.length > 0
            }
            hasFiles={files.length > 0}
            reviewersValid={reviewersValid}
            isSubmitting={isSubmitting}
            autoStart={autoStart}
            onAutoStartChange={setAutoStart}
            onClose={onClose}
            onSubmit={() => void handleSubmit()}
          />
        </div>
        {showReviewPreview && (
          <Modal
            isOpen={showReviewPreview}
            onClose={() => setShowReviewPreview(false)}
            title="Review prompt preview"
            size="lg"
          >
            <pre className="bg-bg-2 text-ink-1 max-h-[60vh] overflow-auto rounded-lg p-4 text-xs leading-relaxed whitespace-pre-wrap">
              {reviewPromptText}
            </pre>
          </Modal>
        )}
      </Modal>
    </KeyboardLayerProvider>
  );
}
