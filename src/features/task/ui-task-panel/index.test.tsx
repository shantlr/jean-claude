// @vitest-environment happy-dom

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import type { Task, TaskStep } from '@shared/types';
import type { AzureDevOpsWorkItem } from '@/lib/api';

import { RootKeyboardBindings } from '@/common/context/keyboard-bindings';
import { RootOverlay } from '@/common/context/overlay';
import { useBackgroundJobsStore } from '@/stores/background-jobs';
import { useMobileDevPaneStore } from '@/stores/mobile-dev-pane';
import { useNavigationStore } from '@/stores/navigation';
import { useTaskMessagesStore } from '@/stores/task-messages';
import { useToastStore } from '@/stores/toasts';

import { TaskPanel } from '.';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  addStepDialogProps: null as null | {
    defaultBackend?: string;
    defaultModel?: string;
    defaultThinkingEffort?: string | null;
  },
  resolvedAgentModel: {
    backend: 'claude-code',
    model: 'opus',
    thinkingEffort: 'low',
    source: 'profile',
  } as {
    backend: string;
    model: string;
    thinkingEffort: string;
    source: string;
  } | null,
  agentStreamStepIds: [] as Array<string | null>,
  commands: [] as Array<{
    label: string;
    handler: () => void;
    shortcut?: string;
    section?: string;
    keywords?: string[];
  }>,
  createStep: vi.fn(),
  deleteTask: vi.fn(),
  deleteTaskDialogProps: null as null | {
    isOpen: boolean;
    onConfirm: (params: { deleteWorktree: boolean }) => void;
  },
  deletePrWorkspace: vi.fn(),
  deletePrWorkspaceDialogProps: null as null | {
    isOpen: boolean;
    onConfirm: () => void;
  },
  navigate: vi.fn(),
  pathname: '/projects/project-1/tasks/task-1',
  removeSessionAllowedTool: vi.fn(),
  removalResult: null as Promise<void> | null,
  mobilePreviewRuntimeKey: null as string | null,
  startCommand: vi.fn(),
  steps: [] as TaskStep[] | undefined,
  taskStatus: 'waiting' as Task['status'],
  updateTask: vi.fn(),
  workItemsConfigured: false,
  taskType: 'pr-review' as Task['type'],
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: mocks.pathname } }),
}));

vi.mock('@/common/hooks/use-commands', () => ({
  useCommands: (_scope: string, commands: Array<false | null | undefined | (typeof mocks.commands)[number]>) => {
    mocks.commands.push(...commands.filter((command): command is (typeof mocks.commands)[number] => Boolean(command)));
  },
}));

vi.mock('@/common/context/modal', () => ({
  useModal: () => ({ confirm: vi.fn(), error: vi.fn() }),
}));

vi.mock('@/hooks/use-tasks', () => ({
  useTask: () => ({ data: createTask(mocks.taskType) }),
  useClearTaskUserCompleted: mutation,
  useCompleteTask: mutation,
  useDeleteTask: () => ({
    mutate: mocks.deleteTask,
    mutateAsync: mocks.deleteTask,
    isPending: false,
  }),
  useDeleteWorktree: mutation,
  useSetTaskMode: mutation,
  useToggleTaskUserCompleted: mutation,
  useUpdateTask: () => ({ ...mutation(), mutateAsync: mocks.updateTask }),
}));

vi.mock('@/hooks/use-projects', () => ({
  useProject: () => ({
    data: {
      id: 'project-1',
      name: 'Jean-Claude',
      path: '/repo',
      defaultAgentBackend: 'claude-code',
      defaultBranch: 'main',
      protectedBranches: [],
      ...(mocks.workItemsConfigured && {
        workItemProviderId: 'boards-provider',
        workItemProjectId: 'boards-project',
        workItemProjectName: 'Boards',
      }),
    },
  }),
  useProjectFeatureMap: () => ({ data: null }),
  useProjectIsGitRepository: () => ({ data: true }),
}));

vi.mock('@/features/work-item/ui-work-item-workspace', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/work-item/ui-work-item-workspace')>(),
  WorkItemWorkspace: ({
    selection,
  }: {
    selection: {
      selectedWorkItemIds: string[];
      onToggleSelect: (item: AzureDevOpsWorkItem) => void;
      onClearSelection: () => void;
    };
  }) => (
    <>
      <output>{selection.selectedWorkItemIds.join(',')}</output>
      <button
        onClick={() =>
          selection.onToggleSelect({
            id: 101,
            url: 'https://dev.azure.com/org/boards/_workitems/edit/101',
            fields: {},
          })
        }
      >
        Toggle item 101
      </button>
      <button onClick={selection.onClearSelection}>Clear selected items</button>
    </>
  ),
}));

vi.mock('@/hooks/use-pr-workspace-actions', () => ({
  usePrWorkspaceActions: () => ({
    deleteCurrent: {
      mutateAsync: mocks.deletePrWorkspace,
      isPending: false,
      error: null,
      reset: vi.fn(),
    },
    deleteAll: mutation(),
  }),
}));

vi.mock('@/hooks/use-steps', () => ({
  useArchiveStep: mutation,
  useSteps: () => ({ data: mocks.steps }),
  useStep: (stepId: string) => ({
    data: mocks.steps?.find((step) => step.id === stepId),
  }),
  useCreateStep: () => ({ mutateAsync: mocks.createStep }),
  useUpdateStep: mutation,
}));

// Fetches the PR via react-query; the panel tests render without a provider.
vi.mock('@/features/task/ui-pr-workspace-summary', () => ({
  PrWorkspaceSummary: ({ pullRequestId }: { pullRequestId: string }) => (
    <div data-testid="pr-workspace-summary">summary:{pullRequestId}</div>
  ),
}));

// Deliberately omits the legacy `backends.defaultBackend` /
// `backendDefaultModels` hooks: the task panel must resolve step defaults
// through the model-profile resolver instead.
vi.mock('@/hooks/use-settings', () => ({
  getEditorLabel: () => 'Editor',
  useEditorSetting: () => ({ data: null }),
  usePromptSnippetsSetting: () => ({ data: [] }),
}));

vi.mock('@/hooks/use-model-profiles', () => ({
  useResolvedModelForRole: () => ({ data: mocks.resolvedAgentModel }),
}));

vi.mock('@/hooks/use-step-permissions', () => ({
  useAddSessionAllowedTool: mutation,
  useAllowForProject: mutation,
  useAllowForProjectWorktrees: mutation,
  useAllowGlobally: mutation,
  useRemoveSessionAllowedTool: () => ({
    mutate: mocks.removeSessionAllowedTool,
    mutateAsync: mocks.removeSessionAllowedTool,
    isPending: false,
  }),
}));

vi.mock('@/hooks/use-agent', () => ({
  useAgentControls: () => ({
    start: vi.fn(),
    stop: vi.fn(),
    respondToPermission: vi.fn(),
    respondToQuestion: vi.fn(),
    sendMessage: vi.fn(),
    queuePrompt: vi.fn(),
    updateQueuedPrompt: vi.fn(),
    cancelQueuedPrompt: vi.fn(),
    isStarting: false,
    isStopping: false,
  }),
  useAgentStream: ({ stepId }: { stepId: string | null }) => {
    mocks.agentStreamStepIds.push(stepId);
    return {
      messages: stepId ? [{ id: 'message-1', type: 'assistant-message', value: 'Ready' }] : [],
      queuedPrompts: [],
      isLoading: false,
    };
  },
}));

vi.mock('@/hooks/use-project-commands', () => ({
  useProjectCommands: () => ({
    data: [
      {
        id: 'command-1',
        projectId: 'project-1',
        name: 'Dev server',
        command: 'pnpm dev',
        ports: [],
        portConflictStrategy: 'prompt',
        portOverrideProvider: 'env',
        portOverrideEnvVar: null,
        portOverrideArgs: null,
        envVars: [],
        confirmBeforeRun: false,
        confirmMessage: null,
        sortOrder: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    isError: false,
    isSuccess: true,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/hooks/use-project-command-groups', () => ({
  useProjectCommandGroups: () => ({
    data: [],
    isError: false,
    isSuccess: true,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/hooks/use-run-commands', () => ({
  useRunCommands: () => ({
    status: null,
    statusByCommandId: {},
    isCommandStarting: () => false,
    isCommandStopping: () => false,
    isStartingAnyCommand: false,
    startCommand: mocks.startCommand,
    startGroup: vi.fn(),
    stopCommand: vi.fn(),
    stopGroup: vi.fn(),
    portsInUseError: null,
    confirmKillPorts: vi.fn(),
    dismissPortsError: vi.fn(),
  }),
}));

vi.mock('@/hooks/use-agent-resource-snapshots', () => ({
  useAgentResourceSnapshots: () => ({ data: [], historyByStepId: {} }),
}));
vi.mock('@/hooks/use-backend-models', () => ({ useBackendModels: () => ({ data: [] }) }));
vi.mock('@/hooks/use-context-usage', () => ({ useContextUsage: () => null }));
vi.mock('@/hooks/use-worktree-diff', () => ({
  usePullBranch: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-skills', () => ({ useSkills: () => ({ data: [] }) }));
vi.mock('@/hooks/use-task-root-path', () => ({ useTaskRootPath: () => ({ rootPath: '/repo' }) }));
vi.mock('@/hooks/use-work-items', () => ({ useWorkItemById: () => ({ data: null }) }));

vi.mock('@/lib/api', () => ({
  api: {
    agent: { sendMessage: vi.fn() },
    shell: { openInEditor: vi.fn() },
    tasks: { focused: vi.fn() },
  },
}));

vi.mock('@/features/agent/ui-message-stream', () => ({
  MessageStream: ({
    onAddBashToPermissions,
  }: {
    onAddBashToPermissions?: (command: string) => void;
  }) => (
    <div>
      Normal message UI
      <button onClick={() => onAddBashToPermissions?.('pnpm test')}>
        Add command permission
      </button>
    </div>
  ),
}));
vi.mock('@/features/agent/ui-add-permission-modal', () => ({
  AddPermissionModal: ({ stepId, stepName }: { stepId: string; stepName: string }) => (
    <div>
      Add permission modal for {stepId}: {stepName}
    </div>
  ),
}));
// Renders only the composer control slot so the model-profile switcher mount
// point is observable without pulling in the real textarea.
vi.mock('@/features/agent/ui-message-input', () => ({
  MessageInput: ({
    controlsAboveButtons,
    toolbarLeading,
  }: {
    controlsAboveButtons?: ReactNode;
    toolbarLeading?: ReactNode;
  }) => (
    <div>
      {controlsAboveButtons}
      {toolbarLeading}
    </div>
  ),
}));

vi.mock('@/features/agent/ui-model-profile-switcher', () => ({
  ModelProfileSwitcher: () => <div>Model profile switcher</div>,
}));

vi.mock('./add-step-dialog', () => ({
  AddStepDialog: ({
    canContinue,
    isOpen,
    onConfirm,
    defaultBackend,
    defaultModel,
    defaultThinkingEffort,
  }: {
    canContinue?: boolean;
    isOpen: boolean;
    onConfirm: (data: unknown) => Promise<boolean>;
    defaultBackend?: string;
    defaultModel?: string;
    defaultThinkingEffort?: string | null;
  }) => {
    if (isOpen) {
      mocks.addStepDialogProps = {
        defaultBackend,
        defaultModel,
        defaultThinkingEffort,
      };
    }
    return isOpen ? (
      <div>
        <div>Add Step Dialog</div>
        {canContinue !== false ? <div>Continue preset</div> : null}
        <button
          type="button"
          onClick={() =>
            void onConfirm({
              promptTemplate: 'Inspect this PR',
              hasUserPrompt: true,
              presetType: 'new-session',
              interactionMode: 'auto',
              agentBackend: 'opencode',
              modelPreference: 'gpt-5',
              thinkingEffort: 'high',
              images: [],
              start: true,
              includedReviewCommentIds: [],
              agentMemoryUserText: '',
              agentMemoryReviews: [],
            })
          }
        >
          Submit first step
        </button>
      </div>
    ) : null;
  },
}));

vi.mock('./command-logs-pane', () => ({
  CommandLogsPane: () => <div>Existing command logs pane</div>,
}));
vi.mock('./mobile-dev-pane', () => ({
  MobileDevPane: () => <div>Mobile dev pane</div>,
}));
vi.mock('@/features/mobile-preview/utils-mobile-preview-task-action', () => ({
  getTaskMobilePreviewRuntimeKey: () => mocks.mobilePreviewRuntimeKey,
  openTaskMobilePreviewWorkspace: vi.fn(),
}));
vi.mock('./task-name-editor', () => ({
  getTaskTitle: ({ name }: { name: string | null }) => name ?? '',
  TaskNameEditor: () => <div>PR #42</div>,
}));
vi.mock('./task-pending-note-input', () => ({ TaskPendingNoteInput: () => null }));
vi.mock('./task-settings-pane', () => ({
  TaskSettingsPane: ({
    onRemoveTool,
  }: {
    onRemoveTool: (rule: { toolName: string; pattern?: string }) => Promise<void>;
  }) => (
    <div>
      Task settings pane
      <button
        onClick={() => {
          mocks.removalResult = onRemoveTool({
            toolName: 'Bash',
            pattern: 'pnpm test',
          });
        }}
      >
        Remove permission
      </button>
    </div>
  ),
}));
vi.mock('./debug-messages-pane', () => ({ DebugMessagesPane: () => <div>Raw messages pane</div> }));
vi.mock('./delete-task-dialog', () => ({
  DeleteTaskDialog: (props: {
    isOpen: boolean;
    onConfirm: (params: { deleteWorktree: boolean }) => void;
  }) => {
    mocks.deleteTaskDialogProps = props;
    return props.isOpen ? (
      <button onClick={() => props.onConfirm({ deleteWorktree: true })}>
        Confirm generic task delete
      </button>
    ) : null;
  },
}));
vi.mock('@/features/pull-request/ui-delete-pr-workspace-dialog', () => ({
  DeletePrWorkspaceDialog: (props: {
    isOpen: boolean;
    onConfirm: () => void;
  }) => {
    mocks.deletePrWorkspaceDialogProps = props;
    return props.isOpen ? (
      <button onClick={props.onConfirm}>Confirm PR workspace delete</button>
    ) : null;
  },
}));
vi.mock('./complete-task-dialog', () => ({ CompleteTaskDialog: () => null }));
vi.mock('./change-worktree-path-dialog', () => ({ ChangeWorktreePathDialog: () => null }));

function mutation() {
  return { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
}

function createTask(type: Task['type']): Task {
  return {
    id: 'task-1',
    projectId: 'project-1',
    type,
    name: 'PR #42',
    prompt: 'Review pull request',
    status: mocks.taskStatus,
    worktreePath: '/repo/.worktrees/pr-42',
    startCommitHash: 'abc123',
    sourceBranch: 'main',
    branchName: 'feature/pr-42',
    prWorkspaceState: 'active',
    hasUnread: false,
    userCompleted: false,
    workItemIds: null,
    workItemUrls: null,
    pullRequestId: '42',
    pullRequestUrl: 'https://example.com/pr/42',
    pendingMessage: null,
    todoItems: [],
    parentTaskId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function createStep(): TaskStep {
  return {
    id: 'step-1',
    taskId: 'task-1',
    name: 'Inspect this PR',
    type: 'agent',
    dependsOn: [],
    promptTemplate: 'Inspect this PR',
    resolvedPrompt: 'Inspect this PR',
    status: 'running',
    sessionId: 'session-1',
    interactionMode: 'auto',
    modelPreference: 'gpt-5',
    thinkingEffort: 'high',
    agentBackend: 'opencode',
    output: null,
    images: null,
    meta: {},
    sessionRules: {},
    autoStart: false,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('TaskPanel zero-step PR workspace', () => {
  let container: HTMLDivElement;
  let root: Root;

  async function renderPanel() {
    await act(async () =>
      root.render(
        <RootOverlay>
          <RootKeyboardBindings>
            <TaskPanel taskId="task-1" />
          </RootKeyboardBindings>
        </RootOverlay>,
      ),
    );
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    mocks.agentStreamStepIds = [];
    mocks.addStepDialogProps = null;
    mocks.resolvedAgentModel = {
      backend: 'claude-code',
      model: 'opus',
      thinkingEffort: 'low',
      source: 'profile',
    };
    mocks.commands = [];
    mocks.steps = [];
    mocks.taskStatus = 'waiting';
    mocks.workItemsConfigured = false;
    mocks.updateTask.mockReset().mockResolvedValue(undefined);
    mocks.taskType = 'pr-review';
    mocks.createStep.mockReset().mockImplementation(async () => {
      const step = createStep();
      mocks.steps = [step];
      return step;
    });
    mocks.navigate.mockReset();
    mocks.deleteTask.mockReset().mockResolvedValue(undefined);
    mocks.deleteTaskDialogProps = null;
    mocks.pathname = '/projects/project-1/tasks/task-1';
    mocks.deletePrWorkspace.mockReset().mockResolvedValue(undefined);
    mocks.deletePrWorkspaceDialogProps = null;
    mocks.removeSessionAllowedTool.mockReset().mockResolvedValue(undefined);
    mocks.removalResult = null;
    mocks.startCommand.mockReset().mockResolvedValue({ started: true });
    mocks.mobilePreviewRuntimeKey = null;
    useMobileDevPaneStore.setState({ selectedLogTabByTaskId: {} });
    useNavigationStore.setState({ taskState: {}, addStepDrafts: {} });
    useBackgroundJobsStore.setState({ jobs: [] });
    useTaskMessagesStore.setState({ steps: {}, runCommandLogs: {}, runCommandRunning: {} });
    useToastStore.setState({ toasts: [] });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });

  it('creates and activates first generic step, then renders normal messages', async () => {
    await renderPanel();
    expect(container.textContent).toContain('PR Workspace');
    expect(container.textContent).not.toContain('Task Settings');

    await act(async () => findButton('Add Step').click());
    expect(container.textContent).toContain('Add Step Dialog');
    expect(container.textContent).not.toContain('Continue preset');

    await act(async () => findButton('Submit first step').click());

    expect(mocks.createStep).toHaveBeenCalledWith({
      taskId: 'task-1',
      name: 'Inspect this PR',
      type: 'agent',
      promptTemplate: 'Inspect this PR',
      interactionMode: 'auto',
      agentBackend: 'opencode',
      modelPreference: 'gpt-5',
      thinkingEffort: 'high',
      images: null,
      dependsOn: [],
      sortOrder: 0,
      start: true,
    });
    expect(useNavigationStore.getState().taskState['task-1']?.activeStepId).toBe('step-1');

    await renderPanel();
    expect(container.textContent).not.toContain('PR Workspace');
    expect(container.textContent).toContain('Normal message UI');
    expect(mocks.steps?.[0]?.status).toBe('running');
    expect(mocks.steps?.[0]?.autoStart).toBe(false);
    expect(
      mocks.commands.some((command) => command.label === 'Toggle Task Settings'),
    ).toBe(true);
  });

  it('keeps the submitted work-item selection fixed until the save finishes', async () => {
    mocks.workItemsConfigured = true;
    let finishSave!: () => void;
    const save = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    mocks.updateTask.mockReturnValueOnce(save);
    await renderPanel();

    const taskMenu = container.querySelector<HTMLButtonElement>('[title^="Task menu"]');
    await act(async () => taskMenu!.click());
    await act(async () => findButton('Link Work Items').click());
    await act(async () => findButton('Toggle item 101').click());

    const saveHandler = mocks.commands
      .filter((command) => command.label === 'Save Work Items')
      .at(-1)?.handler;
    if (!saveHandler) throw new Error('Missing Save Work Items command');
    await act(async () => { saveHandler(); });

    await act(async () => {
      findButton('Toggle item 101').click();
      findButton('Clear selected items').click();
      findButton('Cancel').click();
      saveHandler();
    });
    expect(document.querySelector('output')?.textContent).toBe('101');
    expect(mocks.updateTask).toHaveBeenCalledExactlyOnceWith({
      id: 'task-1',
      data: {
        workItemIds: ['101'],
        workItemUrls: ['https://dev.azure.com/org/boards/_workitems/edit/101'],
      },
    });

    await act(async () => finishSave());
    expect(document.querySelector('output')).toBeNull();
  });

  it('wires actual RunButton, explicit logs, PR route, and hides settings commands', async () => {
    await renderPanel();

    expect(mocks.commands.some((command) => command.label === 'Toggle Task Settings')).toBe(false);
    expect(mocks.commands.some((command) => command.label.includes('Raw Message'))).toBe(false);
    expect(mocks.commands.some((command) => command.label === 'Copy Session ID')).toBe(false);

    const taskMenu = container.querySelector<HTMLButtonElement>(
      '[title^="Task menu"]',
    );
    expect(taskMenu).not.toBeNull();
    await act(async () => taskMenu!.click());
    expect(document.body.textContent).not.toContain('Task Settings');
    expect(document.body.textContent).not.toContain('Raw Messages');
    await act(async () => taskMenu!.click());

    await act(async () => findButton('Logs').click());
    expect(container.textContent).toContain('Existing command logs pane');

    await act(async () => findButton('View Pull Request').click());
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/projects/$projectId/prs/$prId',
      params: { projectId: 'project-1', prId: '42' },
    });

    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Run command"]')!.click());
    expect(document.body.textContent).toContain('Dev server');
    await act(async () => findButton('Dev server').click());
    expect(mocks.startCommand).toHaveBeenCalledWith('command-1');
    expect(container.textContent).toContain('Existing command logs pane');
  });

  it('uses Mobile Dev as the PR overview logs surface when configured', async () => {
    mocks.mobilePreviewRuntimeKey = 'runtime-1';
    await renderPanel();

    expect(container.textContent).toContain('Mobile Dev');
    expect(container.textContent).not.toContain('Existing command logs pane');

    await act(async () => findButton('Mobile Dev').click());
    expect(container.textContent).toContain('Mobile dev pane');

    // Command Logs remains available as the secondary pane action.
    mocks.commands = [];
    await renderPanel();
    const commandLogs = mocks.commands.find(
      (command) => command.label === 'Open Command Logs',
    );
    expect(commandLogs).toBeDefined();
    expect(commandLogs!.shortcut).toBeUndefined();
    await act(async () => commandLogs!.handler());
    expect(container.textContent).toContain('Existing command logs pane');
  });

  it('opens workspace deletion from zero-step empty state', async () => {
    await renderPanel();

    await act(async () => findButton('Delete PR Workspace').click());

    expect(mocks.deletePrWorkspaceDialogProps?.isOpen).toBe(true);
  });

  it('preserves Continue behavior for generic zero-step tasks', async () => {
    mocks.taskType = 'agent';
    await renderPanel();

    const addStepCommand = mocks.commands.find((command) => command.label === 'Add Step');
    expect(addStepCommand).toBeDefined();
    await act(async () => addStepCommand!.handler());
    expect(container.textContent).toContain('Continue preset');
  });

  it('reopens the workspace overview once steps exist and toggles back', async () => {
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    await renderPanel();

    expect(container.textContent).toContain('Normal message UI');

    mocks.agentStreamStepIds = [];
    // useCommands accumulates across renders — reset so the assertions below
    // describe the latest registration only.
    mocks.commands = [];
    await act(async () => findButton('Workspace')!.click());

    expect(container.textContent).toContain('Workspace overview');
    expect(container.textContent).not.toContain('Normal message UI');
    // The message section unmounts here, so the standalone stream sync must
    // pick the subscription up — otherwise the running step stops streaming.
    expect(mocks.agentStreamStepIds).toContain('step-1');
    // Step-scoped chrome and commands belong to the step, not the overview.
    expect(
      mocks.commands.some(
        (command) => command.label === 'Open PR Workspace Overview',
      ),
    ).toBe(false);
    expect(mocks.commands.some((c) => c.label === 'Copy Session ID')).toBe(
      false,
    );
    // Selection is kept so the toggle can return to it.
    expect(
      useNavigationStore.getState().taskState['task-1']?.activeStepId,
    ).toBe('step-1');

    // With steps present, continuing a session must stay available.
    await act(async () => findButton('Add Step')!.click());
    expect(container.textContent).toContain('Continue preset');

    mocks.commands = [];
    await act(async () => findButton('Workspace')!.click());
    expect(container.textContent).toContain('Normal message UI');
    expect(container.textContent).not.toContain('Workspace overview');
    expect(
      mocks.commands.some(
        (command) => command.label === 'Open PR Workspace Overview',
      ),
    ).toBe(true);
  });

  it('seeds a new step from the active profile, not the previous step', async () => {
    // The previous step ran on opencode/gpt-5/high; the active profile resolves
    // the `agent` role to claude-code/opus/low. Adding a step must follow the
    // profile — otherwise activating a profile changes nothing.
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    await renderPanel();

    await act(async () =>
      mocks.commands.find((command) => command.label === 'Add Step')!.handler(),
    );

    expect(mocks.addStepDialogProps).toEqual({
      defaultBackend: 'claude-code',
      defaultModel: 'opus',
      defaultThinkingEffort: 'low',
    });
  });

  it('persists an explicit per-step override instead of the profile default', async () => {
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    await renderPanel();

    await act(async () =>
      mocks.commands.find((command) => command.label === 'Add Step')!.handler(),
    );
    // The mocked dialog confirms with an explicit opencode/gpt-5/high pick.
    await act(async () => findButton('Submit first step').click());

    expect(mocks.createStep).toHaveBeenCalledWith(
      expect.objectContaining({
        agentBackend: 'opencode',
        modelPreference: 'gpt-5',
        thinkingEffort: 'high',
      }),
    );
  });

  it('renders the model profile switcher in the composer', async () => {
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    await renderPanel();

    expect(container.textContent).toContain('Model profile switcher');
  });

  it('preserves real generic task deletion flow without calling PR deletion', async () => {
    mocks.taskType = 'agent';
    await renderPanel();

    await act(async () =>
      mocks.commands.find((command) => command.label === 'Delete Task')!.handler(),
    );
    expect(mocks.deleteTaskDialogProps?.isOpen).toBe(true);

    await act(async () => findButton('Confirm generic task delete').click());
    await vi.waitFor(() => expect(mocks.deleteTask).toHaveBeenCalledTimes(1));

    expect(mocks.deleteTask).toHaveBeenCalledWith({
      id: 'task-1',
      deleteWorktree: true,
    });
    expect(mocks.deletePrWorkspace).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/all' });
    expect(useBackgroundJobsStore.getState().jobs.at(-1)).toMatchObject({
      taskId: 'task-1',
      type: 'task-deletion',
      status: 'succeeded',
    });
  });

  it('uses current PR workspace deletion and navigates after project-route success', async () => {
    await renderPanel();
    const deleteCommand = mocks.commands.find(
      (command) => command.label === 'Delete PR Workspace',
    );
    expect(deleteCommand).toBeDefined();
    expect(mocks.commands.some((command) => command.label === 'Delete Worktree')).toBe(
      false,
    );

    await act(async () => deleteCommand!.handler());
    await act(async () => findButton('Confirm PR workspace delete').click());

    expect(mocks.deletePrWorkspace).toHaveBeenCalledWith({ taskId: 'task-1' });
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/projects/$projectId/prs/$prId',
      params: { projectId: 'project-1', prId: '42' },
    });
    expect(useBackgroundJobsStore.getState().jobs.at(-1)).toMatchObject({
      taskId: 'task-1',
      type: 'task-deletion',
      status: 'succeeded',
    });
  });

  it('does not block modal or navigation while PR deletion is running', async () => {
    let resolveDeletion!: () => void;
    mocks.deletePrWorkspace.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveDeletion = resolve;
      }),
    );
    await renderPanel();

    await act(async () => {
      await findButton('Delete PR Workspace').click();
      findButton('Confirm PR workspace delete').click();
    });

    expect(mocks.deletePrWorkspace).toHaveBeenCalledWith({ taskId: 'task-1' });
    expect(mocks.deletePrWorkspaceDialogProps?.isOpen).toBe(false);
    expect(mocks.navigate).toHaveBeenCalled();
    expect(useBackgroundJobsStore.getState().jobs.at(-1)).toMatchObject({
      type: 'task-deletion',
      status: 'running',
    });

    await act(async () => resolveDeletion());
    await vi.waitFor(() =>
      expect(useBackgroundJobsStore.getState().jobs.at(-1)).toMatchObject({
        status: 'succeeded',
      }),
    );
  });

  it('keeps backend-managed PR workspace deletion available while running', async () => {
    mocks.taskStatus = 'running';
    await renderPanel();

    expect(
      mocks.commands.some((command) => command.label === 'Delete PR Workspace'),
    ).toBe(true);
    expect(
      mocks.commands.some((command) => command.label === 'Delete Worktree'),
    ).toBe(false);

    mocks.taskType = 'agent';
    mocks.commands = [];
    await renderPanel();
    expect(
      mocks.commands.some((command) => command.label === 'Delete Task'),
    ).toBe(false);
  });

  it('uses all-route PR redirect only after successful deletion', async () => {
    mocks.pathname = '/all/task-1';
    await renderPanel();
    await act(async () =>
      mocks.commands.find((command) => command.label === 'Delete PR Workspace')!.handler(),
    );
    expect(mocks.navigate).not.toHaveBeenCalled();

    await act(async () => findButton('Confirm PR workspace delete').click());
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/all/prs/$projectId/$prId',
      params: { projectId: 'project-1', prId: '42' },
    });
  });

  it('reports failed deletion through the background job', async () => {
    mocks.deletePrWorkspace.mockRejectedValue(new Error('cleanup failed'));
    await renderPanel();
    await act(async () =>
      mocks.commands.find((command) => command.label === 'Delete PR Workspace')!.handler(),
    );

    await act(async () => findButton('Confirm PR workspace delete').click());

    expect(mocks.deletePrWorkspace).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalled();
    expect(mocks.deletePrWorkspaceDialogProps?.isOpen).toBe(false);
    expect(useBackgroundJobsStore.getState().jobs.at(-1)).toMatchObject({
      type: 'task-deletion',
      status: 'failed',
      errorMessage: 'cleanup failed',
    });
  });

  it('uses route-family fallbacks and keeps normal task actions unchanged', async () => {
    mocks.pathname = '/all/unknown/task-1';
    await renderPanel();
    await act(async () =>
      mocks.commands.find((command) => command.label === 'Delete PR Workspace')!.handler(),
    );
    await act(async () => findButton('Confirm PR workspace delete').click());
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: '/all' });

    mocks.pathname = '/projects/project-1/unknown/task-1';
    mocks.commands = [];
    await renderPanel();
    await act(async () =>
      mocks.commands.find((command) => command.label === 'Delete PR Workspace')!.handler(),
    );
    await act(async () => findButton('Confirm PR workspace delete').click());
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: '/all' });

    mocks.taskType = 'agent';
    mocks.commands = [];
    await renderPanel();
    expect(mocks.commands.some((command) => command.label === 'Delete Task')).toBe(true);
    expect(mocks.commands.some((command) => command.label === 'Delete Worktree')).toBe(true);
  });

  it('keeps permission modal bound to its generic origin when active selection changes', async () => {
    const genericStep = createStep();
    const chatStep = createStep();
    chatStep.id = 'chat-step';
    chatStep.name = 'Review chat';
    chatStep.meta = {
      kind: 'pr-review-chat',
      pullRequestId: 42,
      filePath: 'src/app.ts',
      lineStart: 1,
      selectedText: 'text',
    };
    mocks.steps = [genericStep, chatStep];
    await act(async () =>
      useNavigationStore.getState().setActiveStepId('task-1', genericStep.id),
    );
    await renderPanel();
    await act(async () => findButton('Add command permission').click());
    expect(container.textContent).toContain(
      'Add permission modal for step-1: Inspect this PR',
    );

    await act(async () =>
      useNavigationStore.getState().setActiveStepId('task-1', chatStep.id),
    );
    await renderPanel();
    expect(container.textContent).toContain(
      'Add permission modal for step-1: Inspect this PR',
    );
  });

  it('closes a permission modal when its origin disappears and rejects chat origins', async () => {
    const genericStep = createStep();
    mocks.steps = [genericStep];
    await act(async () =>
      useNavigationStore.getState().setActiveStepId('task-1', genericStep.id),
    );
    await renderPanel();
    await act(async () => findButton('Add command permission').click());
    expect(container.textContent).toContain('Add permission modal for step-1');

    const chatStep = createStep();
    chatStep.id = 'chat-step';
    chatStep.meta = {
      kind: 'pr-review-chat',
      pullRequestId: 42,
      filePath: 'src/app.ts',
      lineStart: 1,
      selectedText: 'text',
    };
    mocks.steps = [chatStep];
    await act(async () =>
      useNavigationStore.getState().setActiveStepId('task-1', chatStep.id),
    );
    await renderPanel();
    expect(container.textContent).not.toContain('Add permission modal');

    await act(async () => findButton('Add command permission').click());
    expect(container.textContent).not.toContain('Add permission modal');
  });

  it('settles permission removal failures after showing backend reason', async () => {
    const genericStep = createStep();
    mocks.steps = [genericStep];
    mocks.removeSessionAllowedTool.mockRejectedValue(new Error('backend denied removal'));
    await act(async () =>
      useNavigationStore.getState().setActiveStepId('task-1', genericStep.id),
    );
    useNavigationStore.getState().setTaskRightPane('task-1', { type: 'settings' });
    await renderPanel();

    await act(async () => findButton('Remove permission').click());
    await expect(mocks.removalResult).resolves.toBeUndefined();
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({
      message: 'backend denied removal',
      type: 'error',
    });
  });

  it('closes prohibited panes when zero-state loads and keeps command logs allowed', async () => {
    mocks.steps = undefined;
    useNavigationStore.getState().setTaskRightPane('task-1', { type: 'settings' });
    await renderPanel();
    expect(container.textContent).toContain('Task settings pane');
    expect(container.querySelector('.mr-2')).not.toBeNull();

    mocks.steps = [];
    await renderPanel();
    expect(container.textContent).not.toContain('Task settings pane');
    expect(container.querySelector('.mr-2')).toBeNull();
    expect(useNavigationStore.getState().taskState['task-1']?.rightPane).toBeNull();

    await act(async () =>
      useNavigationStore
        .getState()
        .setTaskRightPane('task-1', { type: 'debugMessages' }),
    );
    expect(container.textContent).not.toContain('Raw messages pane');
    expect(useNavigationStore.getState().taskState['task-1']?.rightPane).toBeNull();

    await act(async () =>
      useNavigationStore
        .getState()
        .setTaskRightPane('task-1', {
          type: 'commandLogs',
          selectedCommandId: null,
        }),
    );
    expect(container.textContent).toContain('Existing command logs pane');
    expect(container.querySelector('.mr-2')).not.toBeNull();

    await act(async () => useNavigationStore.getState().setTaskRightPane('task-1', null));
    mocks.steps = [createStep()];
    await renderPanel();
    expect(useNavigationStore.getState().taskState['task-1']?.rightPane).toBeNull();
    expect(container.textContent).not.toContain('Task settings pane');
  });

  it('routes cmd+l to command logs when mobile dev is unavailable', async () => {
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    mocks.commands = [];
    await renderPanel();

    const toggle = mocks.commands.find(
      (command) => command.label === 'Open Command Logs',
    );
    expect(toggle).toBeDefined();
    expect(toggle!.shortcut).toBe('cmd+l');
    expect(toggle!.keywords).toContain('logs');
    await act(async () => toggle!.handler());
    expect(
      useNavigationStore.getState().taskState['task-1']?.rightPane?.type,
    ).toBe('commandLogs');
    expect(container.textContent).toContain('Existing command logs pane');
  });

  it('routes cmd+l to the mobile dev pane when mobile dev is available', async () => {
    mocks.mobilePreviewRuntimeKey = 'runtime-1';
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    mocks.commands = [];
    await renderPanel();

    const toggle = mocks.commands.find(
      (command) => command.label === 'Open Mobile Dev',
    );
    expect(toggle).toBeDefined();
    expect(toggle!.shortcut).toBe('cmd+l');
    // Searchability must survive the suppression of the shortcut-less twin.
    expect(toggle!.keywords).toContain('metro');
    expect(toggle!.keywords).toContain('simulator');
    expect(toggle!.keywords).toContain('emulator');
    expect(toggle!.keywords).toContain('device');
    await act(async () => toggle!.handler());
    expect(
      useNavigationStore.getState().taskState['task-1']?.rightPane?.type,
    ).toBe('mobileDev');
    expect(container.textContent).toContain('Mobile dev pane');

    // The standalone logs pane stays reachable without cmd+L.
    mocks.commands = [];
    await renderPanel();
    const logsCommand = mocks.commands.find(
      (command) => command.label === 'Open Command Logs',
    );
    expect(logsCommand).toBeDefined();
    expect(logsCommand!.shortcut).toBeUndefined();
    await act(async () => logsCommand!.handler());
    expect(
      useNavigationStore.getState().taskState['task-1']?.rightPane?.type,
    ).toBe('commandLogs');
  });

  describe('pane toggle palette entries', () => {
    async function renderAndCollect({
      mobileDevAvailable,
      prWorkspaceOverview,
    }: {
      mobileDevAvailable: boolean;
      prWorkspaceOverview: boolean;
    }) {
      mocks.mobilePreviewRuntimeKey = mobileDevAvailable ? 'runtime-1' : null;
      mocks.taskType = 'pr-review';
      if (prWorkspaceOverview) {
        // Zero-step PR workspaces render the overview instead of a step.
        mocks.steps = [];
      } else {
        mocks.steps = [createStep()];
        useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
      }
      mocks.commands = [];
      await renderPanel();
      return mocks.commands.filter((command) => command.section === 'Task');
    }

    const cases = [
      { mobileDevAvailable: true, prWorkspaceOverview: false },
      { mobileDevAvailable: true, prWorkspaceOverview: true },
      { mobileDevAvailable: false, prWorkspaceOverview: false },
      { mobileDevAvailable: false, prWorkspaceOverview: true },
    ];

    for (const testCase of cases) {
      it(`registers no duplicate labels (mobileDev=${testCase.mobileDevAvailable}, overview=${testCase.prWorkspaceOverview})`, async () => {
        const taskCommands = await renderAndCollect(testCase);
        const labels = taskCommands.map((command) => command.label);
        expect(labels.length).toBeGreaterThan(0);
        expect(labels).toEqual([...new Set(labels)]);
      });
    }

    it('gives cmd+l to mobile dev and keeps a bare command logs entry', async () => {
      const taskCommands = await renderAndCollect({
        mobileDevAvailable: true,
        prWorkspaceOverview: false,
      });
      const mobile = taskCommands.filter((command) =>
        command.label.endsWith('Mobile Dev'),
      );
      const logs = taskCommands.filter((command) =>
        command.label.endsWith('Command Logs'),
      );
      expect(mobile).toHaveLength(1);
      expect(logs).toHaveLength(1);
      expect(mobile[0].shortcut).toBe('cmd+l');
      expect(mobile[0].keywords).toContain('metro');
      expect(logs[0].shortcut).toBeUndefined();
      expect(logs[0].keywords).toContain('logs');
    });

    it('gives cmd+l to mobile dev and keeps a bare command logs entry on the workspace overview', async () => {
      const taskCommands = await renderAndCollect({
        mobileDevAvailable: true,
        prWorkspaceOverview: true,
      });
      const mobile = taskCommands.filter((command) =>
        command.label.endsWith('Mobile Dev'),
      );
      const logs = taskCommands.filter((command) =>
        command.label.endsWith('Command Logs'),
      );
      expect(mobile).toHaveLength(1);
      expect(logs).toHaveLength(1);
      expect(mobile[0].shortcut).toBe('cmd+l');
      expect(mobile[0].keywords).toContain('metro');
      expect(logs[0].shortcut).toBeUndefined();
      expect(logs[0].keywords).toContain('logs');
    });

    for (const prWorkspaceOverview of [false, true]) {
      it(`registers only the cmd+l command logs entry without mobile dev (overview=${prWorkspaceOverview})`, async () => {
        const taskCommands = await renderAndCollect({
          mobileDevAvailable: false,
          prWorkspaceOverview,
        });
        expect(
          taskCommands.filter((command) =>
            command.label.endsWith('Mobile Dev'),
          ),
        ).toHaveLength(0);
        const logs = taskCommands.filter((command) =>
          command.label.endsWith('Command Logs'),
        );
        expect(logs).toHaveLength(1);
        expect(logs[0].shortcut).toBe('cmd+l');
        expect(logs[0].keywords).toContain('logs');
      });
    }
  });

  it('selects the run command log tab before opening the mobile dev pane', async () => {
    mocks.mobilePreviewRuntimeKey = 'runtime-1';
    mocks.steps = [createStep()];
    useNavigationStore.getState().setActiveStepId('task-1', 'step-1');
    await renderPanel();

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Run command"]')!
        .click(),
    );
    await act(async () => findButton('Dev server').click());

    expect(mocks.startCommand).toHaveBeenCalledWith('command-1');
    expect(
      useMobileDevPaneStore.getState().selectedLogTabByTaskId['task-1'],
    ).toBe('command-1');
    expect(
      useNavigationStore.getState().taskState['task-1']?.rightPane?.type,
    ).toBe('mobileDev');
    expect(container.textContent).toContain('Mobile dev pane');
  });

  function findButton(label: string): HTMLButtonElement {
    const button = Array.from(document.querySelectorAll('button')).find((entry) =>
      entry.textContent?.includes(label),
    );
    if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${label}`);
    return button;
  }
});
