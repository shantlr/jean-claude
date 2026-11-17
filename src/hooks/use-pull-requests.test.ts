/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { flushSync } from 'react-dom';

import { cache$, resetCache } from '@/cache/cache-store';
import { api, type AzureDevOpsPolicyEvaluation } from '@/lib/api';

import {
  getAllowedMergeStrategies,
  resolveMergeStrategy,
  useAddPullRequestComment,
  useAddPullRequestFileComment,
  useAddThreadReply,
  useMarkPullRequestDraft,
  usePublishPullRequest,
  useRequeuePolicyEvaluation,
  useSetAutoComplete,
} from './use-pull-requests';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
  resetCache();
  vi.restoreAllMocks();
});

describe('useSetAutoComplete', () => {
  it('shares pending state between hook instances for the same PR', async () => {
    vi.spyOn(api.azureDevOps, 'setPullRequestAutoComplete').mockImplementation(
      () => new Promise(() => {}),
    );

    const results: unknown[] = [];
    const repoInfo = {
      projectName: 'Project',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
    };
    function Consumer({ index }: { index: number }) {
      results[index] = useSetAutoComplete('local-project-1', 42, repoInfo);
      return null;
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(Consumer, { index: 0 }),
          createElement(Consumer, { index: 1 }),
        ),
      );
    });

    Reflect.get(results[0] as object, 'mutate')({ enabled: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(Reflect.get(results[0] as object, 'isAnyPending')).toBe(true);
    expect(Reflect.get(results[1] as object, 'isAnyPending')).toBe(true);
  });

  it('updates feed documents when a queued PR is found merged', async () => {
    const repoInfo = {
      projectName: 'Project',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
    };
    vi.spyOn(api.azureDevOps, 'setPullRequestAutoComplete').mockResolvedValue({
      id: 42,
      title: 'Merged PR',
      status: 'completed',
      isDraft: false,
      createdBy: { id: 'owner-1', displayName: 'Owner', uniqueName: 'owner@example.com' },
      creationDate: '2026-01-01T00:00:00Z',
      sourceRefName: 'refs/heads/feature',
      targetRefName: 'refs/heads/main',
      url: 'https://example.test/pr/42',
      description: '',
      reviewers: [],
    });
    cache$.documents['feed:pullRequests'].data.set([
      { id: 'pr-42', source: 'pull-request', projectId: 'local-project-1', pullRequestId: 42 } as never,
    ]);
    cache$.documents['feed:tasks'].data.set([
      { id: 'task-1', source: 'task', projectId: 'local-project-1', pullRequestId: 42, workItemPrStatus: 'active' } as never,
    ]);
    let mutation: ReturnType<typeof useSetAutoComplete> | null = null;
    function Consumer() {
      mutation = useSetAutoComplete('local-project-1', 42, repoInfo);
      return null;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Consumer)));
    });

    await mutation!.mutateAsync({ enabled: true });

    expect(cache$.documents['feed:pullRequests'].data.get()).toEqual([]);
    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { workItemPrStatus: 'completed' },
    ]);
  });
});

describe('useMarkPullRequestDraft', () => {
  it('updates cached PR draft state after success', async () => {
    vi.spyOn(api.azureDevOps, 'markPullRequestDraft').mockResolvedValue();

    const repoInfo = {
      projectName: 'Project',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
    };
    const queryKey = [
      'pull-request',
      'local-project-1',
      'provider-1',
      'azure-project-1',
      'repo-1',
      42,
    ];
    const queryClient = new QueryClient();
    queryClient.setQueryData(queryKey, { id: 42, isDraft: false });
    let mutation: ReturnType<typeof useMarkPullRequestDraft> | null = null;

    function Consumer() {
      mutation = useMarkPullRequestDraft('local-project-1', 42, repoInfo);
      return null;
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(Consumer),
        ),
      );
    });

    mutation!.mutate();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(api.azureDevOps.markPullRequestDraft).toHaveBeenCalledWith({
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
      pullRequestId: 42,
    });
    expect(queryClient.getQueryData(queryKey)).toMatchObject({
      id: 42,
      isDraft: true,
    });
  });
});

describe('useRequeuePolicyEvaluation', () => {
  it('invalidates PR details and policy evaluations after CI is triggered', async () => {
    vi.spyOn(api.azureDevOps, 'requeuePolicyEvaluation').mockResolvedValue();

    const repoInfo = {
      projectName: 'Project',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
    };
    const prKey = [
      'local-project-1',
      'provider-1',
      'azure-project-1',
      'repo-1',
      42,
    ];
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    let mutation: ReturnType<typeof useRequeuePolicyEvaluation> | null = null;

    function Consumer() {
      mutation = useRequeuePolicyEvaluation('local-project-1', 42, repoInfo);
      return null;
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(Consumer),
        ),
      );
    });

    await mutation!.mutateAsync({ evaluationId: 'eval-1' });

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => call[0]?.queryKey,
    );
    expect(invalidatedKeys).toContainEqual([
      'pull-request-policy-evaluations',
      ...prKey,
    ]);
    expect(invalidatedKeys).toContainEqual(['pull-request', ...prKey]);
  });
});

describe('usePublishPullRequest', () => {
  it('updates linked task feed item draft state after success', async () => {
    vi.spyOn(api.azureDevOps, 'publishPullRequest').mockResolvedValue();
    cache$.documents['feed:tasks'].data.set([
      {
        id: 'task-1',
        source: 'task',
        projectId: 'local-project-1',
        pullRequestId: 42,
        isDraft: true,
        children: [
          {
            id: 'task-child-1',
            source: 'task',
            projectId: 'local-project-1',
            pullRequestId: 42,
            isDraft: true,
          } as never,
        ],
      } as never,
    ]);

    const repoInfo = {
      projectName: 'Project',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
    };
    let mutation: ReturnType<typeof usePublishPullRequest> | null = null;

    function Consumer() {
      mutation = usePublishPullRequest('local-project-1', 42, repoInfo);
      return null;
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    root.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(Consumer),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    mutation!.mutate();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        pullRequestId: 42,
        isDraft: false,
        children: [{ pullRequestId: 42, isDraft: false }],
      },
    ]);
  });
});

describe('pull request comment capture metadata', () => {
  const repoInfo = {
    projectName: 'Project',
    providerId: 'provider-1',
    projectId: 'azure-project-1',
    repoId: 'repo-1',
  };

  async function renderMutation<T>(useMutationHook: () => T): Promise<T> {
    let mutation: T | null = null;
    function Consumer() {
      mutation = useMutationHook();
      return null;
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(Consumer),
        ),
      );
    });
    return mutation!;
  }

  it('passes local project ID only for a user-posted top-level comment', async () => {
    vi.spyOn(api.azureDevOps, 'addPullRequestComment').mockResolvedValue({
      id: 8,
      status: 'active',
      comments: [],
      isDeleted: false,
    });
    const mutation = await renderMutation(() =>
      useAddPullRequestComment('local-project-1', 42, repoInfo),
    );

    await mutation.mutateAsync('User feedback');

    expect(api.azureDevOps.addPullRequestComment).toHaveBeenCalledWith({
      localProjectId: 'local-project-1',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
      pullRequestId: 42,
      content: 'User feedback',
    });
  });

  it('passes exact selected lines as advisory file-comment metadata', async () => {
    vi.spyOn(api.azureDevOps, 'addPullRequestFileComment').mockResolvedValue({
      id: 8,
      status: 'active',
      comments: [],
      isDeleted: false,
    });
    const mutation = await renderMutation(() =>
      useAddPullRequestFileComment('local-project-1', 42, repoInfo),
    );

    await mutation.mutateAsync({
      filePath: 'src/app.ts',
      line: 3,
      lineEnd: 4,
      selectedLines: 'third\nfourth',
      content: 'User feedback',
    });

    expect(api.azureDevOps.addPullRequestFileComment).toHaveBeenCalledWith({
      localProjectId: 'local-project-1',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
      pullRequestId: 42,
      filePath: 'src/app.ts',
      line: 3,
      lineEnd: 4,
      selectedLines: 'third\nfourth',
      content: 'User feedback',
    });
  });

  it('passes local project ID for replies without renderer thread text', async () => {
    vi.spyOn(api.azureDevOps, 'addThreadReply').mockResolvedValue({
      id: 9,
      content: 'Reply',
      commentType: 'text',
      author: { id: 'me', displayName: 'Me', uniqueName: 'me@example.com' },
      usersLiked: [],
      publishedDate: '2026-07-18T12:00:00.000Z',
      lastUpdatedDate: '2026-07-18T12:00:00.000Z',
    });
    const mutation = await renderMutation(() =>
      useAddThreadReply('local-project-1', 42, repoInfo),
    );

    await mutation.mutateAsync({ threadId: 8, content: 'Reply' });

    expect(api.azureDevOps.addThreadReply).toHaveBeenCalledWith({
      localProjectId: 'local-project-1',
      providerId: 'provider-1',
      projectId: 'azure-project-1',
      repoId: 'repo-1',
      pullRequestId: 42,
      threadId: 8,
      content: 'Reply',
    });
  });
});

describe('resolveMergeStrategy', () => {
  it('keeps the PR strategy when policy allows it', () => {
    expect(
      resolveMergeStrategy({ preferred: 'squash', allowed: ['squash', 'rebase'] }),
    ).toBe('squash');
  });

  it('falls back to an allowed strategy when the policy forbids the PR one', () => {
    // Azure returns `completionOptions` without a `mergeStrategy` whenever only
    // other options are set, and used to be read as `noFastForward`. Arming
    // that in a squash-only repo made the PATCH fail with "Merge strategy is
    // not alowed by policy".
    expect(
      resolveMergeStrategy({ preferred: 'noFastForward', allowed: ['squash'] }),
    ).toBe('squash');
  });

  it('falls back when the PR carries no strategy at all', () => {
    expect(resolveMergeStrategy({ preferred: undefined, allowed: ['rebase'] })).toBe(
      'rebase',
    );
  });

  it('defaults to noFastForward when no strategy is allowed', () => {
    expect(resolveMergeStrategy({ preferred: undefined, allowed: [] })).toBe(
      'noFastForward',
    );
  });
});

// The whole fix depends on this helper actually FINDING the "Limit merge types"
// policy in the evaluations payload and reading its flags. Both the policy type
// GUID and the four `allow*` keys reach it through an index signature, so a
// wrong GUID or a renamed key would not be a type error — it would silently
// fail open to all four strategies and re-introduce the original bug. These
// tests pin the GUID and the key names.
describe('getAllowedMergeStrategies', () => {
  const mergeTypePolicy = (
    settings: Record<string, unknown>,
  ): AzureDevOpsPolicyEvaluation => ({
    evaluationId: 'eval-1',
    status: 'approved',
    isBlocking: true,
    configuration: {
      id: 1,
      isEnabled: true,
      isBlocking: true,
      // "Limit merge types" policy type id.
      type: {
        id: 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab',
        displayName: 'Require a merge strategy',
      },
      settings,
    },
  });

  it('narrows to the single strategy a squash-only repo allows', () => {
    expect(
      getAllowedMergeStrategies([mergeTypePolicy({ allowSquash: true })]),
    ).toEqual(['squash']);
  });

  it('reads every allow flag, in menu order', () => {
    expect(
      getAllowedMergeStrategies([
        mergeTypePolicy({
          allowNoFastForward: true,
          allowSquash: true,
          allowRebase: true,
          allowRebaseMerge: true,
        }),
      ]),
    ).toEqual(['noFastForward', 'squash', 'rebase', 'rebaseMerge']);
  });

  it('ignores unrelated policies when looking for the merge-type one', () => {
    const buildPolicy: AzureDevOpsPolicyEvaluation = {
      evaluationId: 'eval-2',
      status: 'approved',
      isBlocking: true,
      configuration: {
        id: 2,
        isEnabled: true,
        isBlocking: true,
        type: { id: 'some-build-policy-id', displayName: 'Build' },
        settings: { buildDefinitionId: 42 },
      },
    };
    expect(
      getAllowedMergeStrategies([
        buildPolicy,
        mergeTypePolicy({ allowRebase: true }),
      ]),
    ).toEqual(['rebase']);
  });

  it('fails open to every strategy when no merge-type policy is present', () => {
    expect(getAllowedMergeStrategies([])).toEqual([
      'noFastForward',
      'squash',
      'rebase',
      'rebaseMerge',
    ]);
  });

  it('fails open when the policy exists but allows nothing', () => {
    expect(getAllowedMergeStrategies([mergeTypePolicy({})])).toEqual([
      'noFastForward',
      'squash',
      'rebase',
      'rebaseMerge',
    ]);
  });
});
