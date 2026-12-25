// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

const mocks = vi.hoisted(() => ({
  activateProfile: vi.fn(),
  getBackendModels: vi.fn(),
  commands: new Map<string, () => void>(),
  pressEnter: () => {},
}));

vi.mock('@/lib/api', () => ({
  api: { agent: { getBackendModels: mocks.getBackendModels } },
}));
vi.mock('@/common/hooks/use-commands', () => ({
  useCommands: (
    _: string,
    commands: (false | { label: string; handler: () => void })[],
  ) => {
    for (const command of commands) {
      if (command) mocks.commands.set(command.label, command.handler);
    }
  },
}));
vi.mock('@/hooks/use-model-profiles', () => {
  const profiles = [{ id: 'claude' }, { id: 'copilot' }];
  return {
    RESOLVED_MODEL_QUERY_KEY: ['resolved-model'],
    useActivateModelProfile: () => ({ mutateAsync: mocks.activateProfile }),
    useEffectiveModelProfile: () => ({
      profiles,
      effectiveProfileId: 'claude',
      policy: undefined,
    }),
    useResolvedModelForRole: () => ({ data: undefined }),
  };
});
vi.mock('@shared/model-profiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/model-profiles')>()),
  listSelectableProfiles: ({ profiles }: { profiles: unknown[] }) => profiles,
}));
vi.mock('@/hooks/use-settings', () => ({
  useBackendsSetting: () => ({ data: undefined }),
  usePromptSnippetsSetting: () => ({ data: undefined }),
}));
vi.mock('@/hooks/use-projects', () => ({
  useProject: () => ({ data: undefined, isLoading: false }),
  useProjectFeatureMap: () => ({ data: null }),
}));
vi.mock('@/hooks/use-tasks', () => ({
  useTask: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('@/hooks/use-skills', () => ({ useSkills: () => ({ data: [] }) }));
vi.mock('@/hooks/use-work-items', () => ({
  useWorkItemsByIds: () => ({ data: undefined, isFetched: true }),
  useRelatedTestCasesForWorkItems: () => ({ data: undefined, isFetched: true }),
}));
vi.mock('@/features/new-task/ui-prompt-composer', () => ({
  buildWorkItemSnippetContext: () => [],
}));
vi.mock('@/features/common/ui-prompt-textarea', () => ({
  PromptTextarea: ({ onEnterKey }: { onEnterKey: (e: unknown) => void }) => {
    mocks.pressEnter = () => onEnterKey({ metaKey: true });
    return null;
  },
}));
vi.mock('@/features/agent/ui-rate-limit-swap-preview', () => ({
  RateLimitSwapPreview: () => null,
  useRateLimitSwapPreview: () => ({ data: undefined }),
  resolveRateLimitSwapSelection: async (selection: unknown) => selection,
}));
vi.mock('@/features/agent/ui-model-profile-switcher', () => ({
  ModelProfileSwitcher: () => null,
}));
vi.mock('@/features/agent/ui-mode-selector', () => ({
  ModeSelector: () => null,
}));

import { RootKeyboardBindings } from '@/common/context/keyboard-bindings';
import { RootOverlay } from '@/common/context/overlay';
import { useNavigationStore } from '@/stores/navigation';

import { AddStepDialog } from './add-step-dialog';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let root: Root;
let container: HTMLDivElement;
let finishSwitch: () => void;
const onConfirm = vi.fn();

async function openDialog(presetType: 'new-session' | 'review-changes') {
  useNavigationStore
    .getState()
    .setAddStepDraft('task', { promptTemplate: 'go', presetType });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  mocks.activateProfile.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishSwitch = () => {
          queryClient.setQueryData(['resolved-model', 'agent', null, null], {
            backend: 'copilot',
            model: 'gpt-x',
            thinkingEffort: 'high',
          });
          resolve();
        };
      }),
  );
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <RootKeyboardBindings>
          <RootOverlay>
            <AddStepDialog
              isOpen
              onClose={() => {}}
              onConfirm={onConfirm}
              defaultBackend="claude-code"
              defaultModel="opus"
              taskId="task"
            />
          </RootOverlay>
        </RootKeyboardBindings>
      </QueryClientProvider>,
    );
    await flush();
  });
}

beforeEach(() => {
  mocks.commands.clear();
  onConfirm.mockReset().mockResolvedValue(true);
  mocks.getBackendModels.mockReset().mockImplementation(async (backend) =>
    backend === 'copilot'
      ? [
          {
            id: 'gpt-x',
            label: 'GPT X',
            supportsThinking: true,
            thinkingEfforts: ['low', 'high'],
          },
        ]
      : [],
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function switchProfileAndSubmit({ presses }: { presses: number }) {
  await act(async () => {
    mocks.commands.get('Cycle Model Profile')!();
    await flush();
  });
  for (let i = 0; i < presses; i += 1) {
    await act(async () => {
      mocks.pressEnter();
      await flush();
    });
  }
  expect(onConfirm).not.toHaveBeenCalled();
  await act(async () => {
    finishSwitch();
    await flush();
    await flush();
  });
  await vi.waitFor(() => expect(onConfirm).toHaveBeenCalled());
}

it('creates one step when submitted twice during a profile switch', async () => {
  await openDialog('new-session');
  await switchProfileAndSubmit({ presses: 2 });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('can submit again after a failed submit', async () => {
  onConfirm.mockResolvedValue(false);
  await openDialog('new-session');
  for (let i = 0; i < 2; i += 1) {
    await act(async () => {
      mocks.pressEnter();
      await flush();
    });
  }
  expect(onConfirm).toHaveBeenCalledTimes(2);
});

it("keeps the new profile's effort when the backend changes", async () => {
  await openDialog('new-session');
  await switchProfileAndSubmit({ presses: 1 });
  expect(onConfirm.mock.calls[0][0]).toMatchObject({
    agentBackend: 'copilot',
    modelPreference: 'gpt-x',
    thinkingEffort: 'high',
  });
});

it('moves default reviewers to the new backend', async () => {
  await openDialog('review-changes');
  await switchProfileAndSubmit({ presses: 1 });
  const { reviewers } = onConfirm.mock.calls[0][0];
  expect(reviewers).toHaveLength(3);
  expect(
    reviewers.map((reviewer: { backend: string }) => reviewer.backend),
  ).toEqual(['copilot', 'copilot', 'copilot']);
});
