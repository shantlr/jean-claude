import { beforeEach, describe, expect, it } from 'vitest';

import type { Project, Task, TaskStep } from '@shared/types';
import type { AzureDevOpsPullRequestDetails } from '@shared/azure-devops-types';
import type { FeedItem } from '@shared/feed-types';

import {
  allProjectsPullRequestsResourceKey,
  projectPullRequestsResourceKey,
  pullRequestResourceKey,
  repoPullRequestsResourceKey,
  selectPullRequest,
} from './domains/pull-requests';
import { cache$, resetCache } from './cache-store';
import {
  getResourceChangeVersion,
  markResourceStale,
  setDocumentResource,
} from './cache-actions';
import { removeTask, taskResourceKey } from './domains/tasks';
import { applyCacheEvent } from './cache-events';
import { isResourceInitialLoading } from './use-cache-resource';



function createProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-1',
    name: 'Project 1',
    path: '/project-1',
    providerId: null,
    remoteUrl: null,
    color: '#000000',
    type: 'local',
    logoPath: null,
    logoSource: null,
    sortOrder: 0,
    worktreesPath: null,
    defaultBranch: null,
    repoProviderId: null,
    repoProjectId: null,
    repoProjectName: null,
    repoId: null,
    repoName: null,
    workItemProviderId: null,
    workItemProjectId: null,
    workItemProjectName: null,
    workItemTitleParser: null,
    workItemDisplayConfig: null,
    showWorkItemsInFeed: false,
    showPrsInFeed: false,
    defaultAgentBackend: null,
    defaultAgentModelPreference: null,
    completionContext: null,
    summary: null,
    aiSkillSlots: null,
    protectedBranches: [],
    favoriteBranches: [],
    prPriority: 'normal',
    workItemPriority: 'normal',
    autoPullSourceBranch: false,
    commitWithNoVerify: false,
    queuePrAutoComplete: false,
    autoAcceptOnTaskCreation: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createPullRequest(
  overrides: Partial<AzureDevOpsPullRequestDetails> = {},
): AzureDevOpsPullRequestDetails {
  return {
    id: 42,
    title: 'Before',
    status: 'active',
    isDraft: false,
    createdBy: {
      id: 'user-1',
      displayName: 'User One',
      uniqueName: 'user@example.com',
    },
    creationDate: '2026-01-01T00:00:00.000Z',
    sourceRefName: 'refs/heads/feature',
    targetRefName: 'refs/heads/main',
    url: 'https://example.com/pr/42',
    reviewers: [],
    description: 'Keep description',
    ...overrides,
  };
}

function createTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    projectId: 'project-1',
    type: 'agent',
    name: 'Task 1',
    prompt: 'Do work',
    status: 'running',
    worktreePath: '/worktrees/task-1',
    startCommitHash: 'abc123',
    sourceBranch: 'main',
    branchName: 'task-1',
    prWorkspaceState: null,
    hasUnread: false,
    userCompleted: false,
    workItemIds: null,
    workItemUrls: null,
    pullRequestId: null,
    pullRequestUrl: null,
    pendingMessage: null,
    todoItems: [],
    parentTaskId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createStep(overrides: Partial<TaskStep> = {}): TaskStep {
  return {
    id: 'step-1',
    taskId: 'task-1',
    name: 'Step 1',
    type: 'agent',
    dependsOn: [],
    promptTemplate: 'Do step work',
    resolvedPrompt: null,
    status: 'pending',
    sessionId: null,
    interactionMode: null,
    modelPreference: null,
    thinkingEffort: null,
    agentBackend: null,
    output: null,
    images: null,
    sessionRules: {},
    meta: {},
    autoStart: false,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createFeedItem(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    id: 'task:task-1',
    source: 'task',
    attention: 'waiting',
    timestamp: '2026-01-01T00:00:00.000Z',
    projectId: 'project-1',
    projectName: 'Project 1',
    projectColor: '#000000',
    projectPriority: 'normal',
    title: 'Task 1',
    taskId: 'task-1',
    ...overrides,
  };
}

describe('cache store foundation', () => {
  beforeEach(() => {
    resetCache();
  });

  it('stores document resources and matching resource metadata', () => {
    setDocumentResource('doc:1', { value: 1 }, 123);

    expect(cache$.documents['doc:1'].get()).toMatchObject({
      data: { value: 1 },
      status: 'success',
      lastFetchedAt: 123,
      stale: false,
    });
    expect(cache$.resources['doc:1'].get()).toMatchObject({
      status: 'success',
      lastFetchedAt: 123,
      stale: false,
    });
  });

  it('structurally shares document snapshots by default', () => {
    setDocumentResource('doc:1', { items: [{ id: 'item-1' }] }, 123);
    const previous = cache$.documents['doc:1'].data.get() as {
      items: Array<{ id: string }>;
    };

    setDocumentResource('doc:1', { items: [{ id: 'item-1' }] }, 456);
    const current = cache$.documents['doc:1'].data.get();

    expect(current).toBe(previous);
    expect(cache$.documents['doc:1'].get()?.lastFetchedAt).toBe(456);
  });

  it('allows document structural sharing to be disabled', () => {
    setDocumentResource('doc:1', { value: 1 }, 123);
    const previous = cache$.documents['doc:1'].data.get();

    setDocumentResource('doc:1', { value: 1 }, 456, {
      structuralSharing: false,
    });

    expect(cache$.documents['doc:1'].data.get()).not.toBe(previous);
  });

  it('supports custom document structural sharing strategies', () => {
    setDocumentResource('doc:1', { value: 1 }, 123);
    const previous = cache$.documents['doc:1'].data.get() as { value: number };

    setDocumentResource('doc:1', { value: 2 }, 456, {
      structuralSharing: (current) => current ?? { value: 0 },
    });

    expect(cache$.documents['doc:1'].data.get()).toBe(previous);
  });

  it('marks existing resources stale', () => {
    setDocumentResource('doc:1', { value: 1 }, 123);
    markResourceStale('doc:1');

    expect(cache$.resources['doc:1'].get()?.stale).toBe(true);
  });

  it('applies project upsert events and marks the project list stale', () => {
    const project = createProject({ name: 'Before' });

    applyCacheEvent({
      type: 'project.upsert',
      project,
    });

    expect(cache$.projects['project-1'].get()).toEqual(project);
    expect(cache$.resources['project:project-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
    expect(cache$.resources.projects.get()?.stale).toBe(true);
  });

  it('invalidates work-item feeds when project display settings change', () => {
    const before = createProject({
      workItemProviderId: 'provider-1',
      workItemProjectId: 'project-1',
      workItemProjectName: 'Project 1',
      showWorkItemsInFeed: true,
      workItemDisplayConfig: null,
    });
    applyCacheEvent({ type: 'project.upsert', project: before });
    setDocumentResource('feed:tasks', []);
    setDocumentResource('feed:workItems', []);

    applyCacheEvent({
      type: 'project.upsert',
      project: {
        ...before,
        workItemDisplayConfig: {
          version: 1,
          detail: before.workItemDisplayConfig?.detail ?? {
            rows: [],
            tabs: [],
          },
          board: before.workItemDisplayConfig?.board ?? { rows: [] },
          overridesByType: before.workItemDisplayConfig?.overridesByType ?? {},
          statusChips: [
            {
              id: 'blocked',
              field: 'System.State',
              values: ['Blocked'],
              label: 'Blocked',
              tone: 'warning',
              enabled: true,
            },
          ],
        },
      },
    });

    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
    expect(cache$.resources['feed:workItems'].get()?.stale).toBe(true);
  });

  it('applies project patch events without replacing unrelated fields', () => {
    const project = createProject({
      name: 'Before',
      color: '#111111',
      logoPath: '/before.png',
      prPriority: 'normal',
      workItemPriority: 'normal',
      summary: 'Keep me',
    });

    applyCacheEvent({
      type: 'project.upsert',
      project,
    });
    applyCacheEvent({
      type: 'project.patch',
      projectId: 'project-1',
      patch: {
        name: 'After',
        color: '#222222',
        logoPath: '/after.png',
        prPriority: 'high',
        workItemPriority: 'low',
      },
    });

    expect(cache$.projects['project-1'].get()).toMatchObject({
      ...project,
      name: 'After',
      color: '#222222',
      logoPath: '/after.png',
      prPriority: 'high',
      workItemPriority: 'low',
      summary: 'Keep me',
    });
    expect(cache$.resources.projects.get()?.stale).toBe(true);
  });

  it('applies project delete events by removing the entity and index entry', () => {
    const first = createProject({ id: 'project-1' });
    const second = createProject({ id: 'project-2', path: '/project-2' });

    applyCacheEvent({ type: 'project.upsert', project: first });
    applyCacheEvent({ type: 'project.upsert', project: second });
    cache$.indexes.projects.ids.set(['project-1', 'project-2']);

    applyCacheEvent({ type: 'project.delete', projectId: 'project-1' });

    expect(cache$.projects['project-1'].get()).toBeUndefined();
    expect(cache$.indexes.projects.ids.get()).toEqual(['project-2']);
    expect(cache$.resources.projects.get()?.stale).toBe(true);
    expect(cache$.resources['project:project-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
  });

  it('applies project delete events by removing cascaded tasks and steps', () => {
    const project = createProject({ id: 'project-1' });
    const task = createTask({ id: 'task-1', projectId: project.id });
    const step = createStep({ id: 'step-1', taskId: task.id });

    applyCacheEvent({ type: 'project.upsert', project });
    applyCacheEvent({ type: 'task.upsert', task });
    applyCacheEvent({ type: 'step.upsert', step });
    cache$.indexes['tasks:project:project-1'].ids.set(['task-1']);
    cache$.indexes['steps:task:task-1'].ids.set(['step-1']);

    applyCacheEvent({
      type: 'project.delete',
      projectId: 'project-1',
      taskIds: ['task-1'],
      stepIds: ['step-1'],
    });

    expect(cache$.projects['project-1'].get()).toBeUndefined();
    expect(cache$.tasks['task-1'].get()).toBeUndefined();
    expect(cache$.steps['step-1'].get()).toBeUndefined();
    expect(cache$.indexes['tasks:project:project-1'].ids.get()).toEqual([]);
    expect(cache$.indexes['steps:task:task-1'].ids.get()).toEqual([]);
    expect(cache$.resources['task:task-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
    expect(cache$.resources['step:step-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('removes deleted project items from project-backed feed documents', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
      createFeedItem({
        id: 'task:other-parent',
        taskId: 'other-parent',
        projectId: 'project-2',
        children: [
          createFeedItem({
            id: 'task:task-2',
            taskId: 'task-2',
            projectId: 'project-1',
          }),
        ],
      }),
    ]);
    setDocumentResource('feed:pullRequests', [
      createFeedItem({ id: 'pr:1', source: 'pull-request' }),
      createFeedItem({ id: 'pr:2', source: 'pull-request', projectId: 'project-2' }),
    ]);
    setDocumentResource('feed:workItems', [
      createFeedItem({ id: 'work-item:1', source: 'work-item' }),
      createFeedItem({ id: 'work-item:2', source: 'work-item', projectId: 'project-2' }),
    ]);

    applyCacheEvent({ type: 'project.delete', projectId: 'project-1' });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { id: 'task:other-parent', projectId: 'project-2', children: undefined },
    ]);
    expect(cache$.documents['feed:pullRequests'].data.get()).toMatchObject([
      { id: 'pr:2', projectId: 'project-2' },
    ]);
    expect(cache$.documents['feed:workItems'].data.get()).toMatchObject([
      { id: 'work-item:2', projectId: 'project-2' },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
    expect(cache$.resources['feed:pullRequests'].get()?.stale).toBe(true);
    expect(cache$.resources['feed:workItems'].get()?.stale).toBe(true);
  });

  it('marks exact resources stale when a patch arrives before an entity', () => {
    applyCacheEvent({
      type: 'project.patch',
      projectId: 'missing-project',
      patch: { name: 'After' },
    });

    expect(cache$.resources.projects.get()?.stale).toBe(true);
    expect(cache$.resources['project:missing-project'].get()?.stale).toBe(true);
  });

  it('marks scoped list resources stale for task events', () => {
    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    expect(cache$.resources.tasks.get()?.stale).toBe(true);
    expect(cache$.resources['tasks:project:project-1'].get()?.stale).toBe(true);
  });

  it('applies task upsert events with normalized merge semantics and stales task lists', () => {
    const resourceKey = 'task:task-1';
    const task = createTask({ pendingMessage: 'Keep pending' });

    applyCacheEvent({ type: 'task.upsert', task });
    const versionAfterFirstUpsert = getResourceChangeVersion(resourceKey);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        name: 'After',
        pendingMessage: undefined,
      } as Partial<Task>),
    });

    expect(cache$.tasks['task-1'].get()).toMatchObject({
      name: 'After',
      pendingMessage: 'Keep pending',
    });
    expect(getResourceChangeVersion(resourceKey)).toBeGreaterThan(
      versionAfterFirstUpsert,
    );
    expect(cache$.resources.tasks.get()?.stale).toBe(true);
    expect(cache$.resources['tasks:active'].get()?.stale).toBe(true);
    expect(cache$.resources['tasks:project:project-1'].get()?.stale).toBe(true);
  });

  it('stales old and new project task lists when a cached task upsert moves projects', () => {
    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ projectId: 'project-1' }),
    });

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ projectId: 'project-2' }),
    });

    expect(cache$.tasks['task-1'].get()?.projectId).toBe('project-2');
    expect(cache$.resources.tasks.get()?.stale).toBe(true);
    expect(cache$.resources['tasks:active'].get()?.stale).toBe(true);
    expect(cache$.resources['tasks:project:project-1'].get()?.stale).toBe(true);
    expect(cache$.resources['tasks:project:project-2'].get()?.stale).toBe(true);
  });

  it('applies task patch events without replacing unrelated or undefined fields', () => {
    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ name: 'Before', pendingMessage: 'Keep pending' }),
    });

    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: {
        name: 'After',
        pendingMessage: undefined,
      } as Partial<Task>,
    });

    expect(cache$.tasks['task-1'].get()).toMatchObject({
      name: 'After',
      prompt: 'Do work',
      pendingMessage: 'Keep pending',
    });
  });

  it('optimistically updates task feed attention from task status events', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({
        attention: 'waiting',
        timestamp: '2026-01-01T00:00:00.000Z',
      }),
    ]);

    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: {
        status: 'running',
        updatedAt: '2026-01-01T00:01:00.000Z',
      },
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        taskId: 'task-1',
        attention: 'running',
        timestamp: '2026-01-01T00:01:00.000Z',
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('patches unread state without refreshing or replacing unrelated feed items', () => {
    const focusedItem = createFeedItem({
      id: 'task:task-1',
      taskId: 'task-1',
      hasUnread: true,
    });
    const unrelatedItem = createFeedItem({
      id: 'task:task-2',
      taskId: 'task-2',
    });
    setDocumentResource('feed:tasks', [focusedItem, unrelatedItem]);

    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: { hasUnread: false },
      invalidateFeed: false,
    });

    const items = cache$.documents['feed:tasks'].data.get() as FeedItem[];
    expect(items[0]).toMatchObject({ taskId: 'task-1', hasUnread: false });
    expect(items[1]).toBe(unrelatedItem);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(false);
  });

  it('invalidates in-flight feed loads when unread patches arrive before feed data', () => {
    const previousVersion = getResourceChangeVersion('feed:tasks');

    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: { hasUnread: false },
      invalidateFeed: false,
    });

    expect(getResourceChangeVersion('feed:tasks')).toBeGreaterThan(
      previousVersion,
    );
    expect(cache$.resources['feed:tasks'].get()?.stale).not.toBe(true);
  });

  it('optimistically inserts created tasks into the feed', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', []);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        id: 'task-1',
        name: 'New feed task',
        status: 'waiting',
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:task-1',
        taskId: 'task-1',
        title: 'New feed task',
        attention: 'waiting',
        projectName: 'Project 1',
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('keeps recovered work-item links when a task update still includes those IDs', () => {
    const recoveredUrl = 'https://dev.azure.com/org/boards/_workitems/edit/101';
    const removedUrl = 'https://dev.azure.com/org/boards/_workitems/edit/202';
    const latestUrl = 'https://dev.azure.com/org/boards/_workitems/edit/303';
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:task-1',
        taskId: 'task-1',
        workItemIds: ['101', '202'],
        workItemUrls: [recoveredUrl, removedUrl],
      }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        workItemIds: ['303', '101'],
        workItemUrls: [latestUrl, ''],
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { workItemIds: ['303', '101'], workItemUrls: [latestUrl, recoveredUrl] },
    ]);
  });

  it('keeps existing active feed items when task project is not cached', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ id: 'task-1', name: 'Updated task' }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { id: 'task:task-1', taskId: 'task-1' },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('optimistically nests created child tasks in the feed', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:parent', taskId: 'parent' }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        id: 'task-1',
        parentTaskId: 'parent',
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:parent',
        taskId: 'parent',
        children: [{ id: 'task:task-1', taskId: 'task-1' }],
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('preserves existing child task position during optimistic updates', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:parent',
        taskId: 'parent',
        children: [
          createFeedItem({ id: 'task:first', taskId: 'first' }),
          createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
          createFeedItem({ id: 'task:last', taskId: 'last' }),
        ],
      }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        id: 'task-1',
        name: 'Updated child',
        parentTaskId: 'parent',
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:parent',
        children: [
          { id: 'task:first' },
          { id: 'task:task-1', title: 'Updated child' },
          { id: 'task:last' },
        ],
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('preserves existing root task position during optimistic updates', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:first', taskId: 'first' }),
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
      createFeedItem({ id: 'task:last', taskId: 'last' }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ id: 'task-1', name: 'Updated root' }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { id: 'task:first' },
      { id: 'task:task-1', title: 'Updated root' },
      { id: 'task:last' },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('preserves child task rail when parent task upsert clears unread state', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:task-1',
        taskId: 'task-1',
        hasUnread: true,
        hasUncommittedChanges: true,
        hasUnpushedCommits: true,
        workItemTypes: ['Bug'],
        children: [
          createFeedItem({
            id: 'task:child-task',
            taskId: 'child-task',
            parentTaskId: 'task-1',
          }),
        ],
      }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ id: 'task-1', hasUnread: false }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:task-1',
        taskId: 'task-1',
        hasUnread: false,
        hasUncommittedChanges: true,
        hasUnpushedCommits: true,
        workItemTypes: ['Bug'],
        children: [
          {
            id: 'task:child-task',
            taskId: 'child-task',
          },
        ],
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('preserves child task enrichment when child task upsert clears unread state', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:parent',
        taskId: 'parent',
        children: [
          createFeedItem({
            id: 'task:task-1',
            taskId: 'task-1',
            parentTaskId: 'parent',
            hasUnread: true,
            hasUncommittedChanges: true,
            hasUnpushedCommits: true,
            workItemTypes: ['Bug'],
          }),
        ],
      }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        id: 'task-1',
        parentTaskId: 'parent',
        hasUnread: false,
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:parent',
        children: [
          {
            id: 'task:task-1',
            hasUnread: false,
            hasUncommittedChanges: true,
            hasUnpushedCommits: true,
            workItemTypes: ['Bug'],
          },
        ],
      },
    ]);
  });

  it('optimistically moves child tasks to the feed root', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:parent',
        taskId: 'parent',
        children: [createFeedItem({ id: 'task:task-1', taskId: 'task-1' })],
      }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ id: 'task-1', parentTaskId: null }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { id: 'task:task-1', taskId: 'task-1' },
      { id: 'task:parent', taskId: 'parent', children: [] },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('keeps existing feed items when new parent is not in the feed', () => {
    applyCacheEvent({ type: 'project.upsert', project: createProject() });
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ id: 'task-1', parentTaskId: 'missing-parent' }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { id: 'task:task-1', taskId: 'task-1' },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('optimistically removes completed parent tasks from the feed', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
      createFeedItem({ id: 'task:task-2', taskId: 'task-2' }),
    ]);
    const versionBefore = getResourceChangeVersion('feed:tasks');

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({ id: 'task-1', userCompleted: true }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:task-2',
        taskId: 'task-2',
      },
    ]);
    expect(getResourceChangeVersion('feed:tasks')).toBeGreaterThan(
      versionBefore,
    );
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('optimistically removes completed child tasks from the feed', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:parent',
        taskId: 'parent',
        children: [
          createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
          createFeedItem({ id: 'task:task-2', taskId: 'task-2' }),
        ],
      }),
    ]);

    applyCacheEvent({
      type: 'task.upsert',
      task: createTask({
        id: 'task-1',
        parentTaskId: 'parent',
        userCompleted: true,
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:parent',
        taskId: 'parent',
        children: [
          {
            id: 'task:task-2',
            taskId: 'task-2',
          },
        ],
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('optimistically removes completed tasks from task patch events', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
      createFeedItem({ id: 'task:task-2', taskId: 'task-2' }),
    ]);

    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: { userCompleted: true },
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:task-2',
        taskId: 'task-2',
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('preserves task feed timestamp when task status patch omits updatedAt', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({
        attention: 'waiting',
        timestamp: '2026-01-01T00:00:00.000Z',
      }),
    ]);

    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: { status: 'running' },
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        taskId: 'task-1',
        attention: 'running',
        timestamp: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('stales source and destination project task lists when an absent task patch moves projects', () => {
    applyCacheEvent({
      type: 'task.patch',
      taskId: 'task-1',
      projectId: 'project-1',
      patch: { projectId: 'project-2' },
    });

    expect(cache$.resources['task:task-1'].get()?.stale).toBe(true);
    expect(cache$.resources['tasks:project:project-1'].get()?.stale).toBe(true);
    expect(cache$.resources['tasks:project:project-2'].get()?.stale).toBe(true);
  });

  it('applies task delete events by removing the entity and index entries', () => {
    applyCacheEvent({ type: 'task.upsert', task: createTask() });
    cache$.indexes.tasks.ids.set(['task-1', 'task-2']);
    cache$.indexes['tasks:active'].ids.set(['task-1', 'task-2']);
    cache$.indexes['tasks:project:project-1'].ids.set(['task-1', 'task-2']);

    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    expect(cache$.tasks['task-1'].get()).toBeUndefined();
    expect(cache$.indexes.tasks.ids.get()).toEqual(['task-2']);
    expect(cache$.indexes['tasks:active'].ids.get()).toEqual(['task-2']);
    expect(cache$.indexes['tasks:project:project-1'].ids.get()).toEqual([
      'task-2',
    ]);
  });

  it('optimistically removes deleted tasks from the feed', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
      createFeedItem({ id: 'task:task-2', taskId: 'task-2' }),
    ]);

    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      { id: 'task:task-2', taskId: 'task-2' },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('optimistically removes deleted child tasks from the feed', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:parent',
        taskId: 'parent',
        children: [
          createFeedItem({ id: 'task:task-1', taskId: 'task-1' }),
          createFeedItem({ id: 'task:task-2', taskId: 'task-2' }),
        ],
      }),
    ]);

    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        id: 'task:parent',
        taskId: 'parent',
        children: [{ id: 'task:task-2', taskId: 'task-2' }],
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('applies task delete events by removing cached child steps', () => {
    applyCacheEvent({ type: 'task.upsert', task: createTask() });
    applyCacheEvent({ type: 'step.upsert', step: createStep() });
    cache$.indexes['steps:task:task-1'].ids.set(['step-1']);

    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
      stepIds: ['step-1'],
    });

    expect(cache$.tasks['task-1'].get()).toBeUndefined();
    expect(cache$.steps['step-1'].get()).toBeUndefined();
    expect(cache$.indexes['steps:task:task-1'].ids.get()).toEqual([]);
    expect(cache$.resources['task:task-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
    expect(cache$.resources['step:step-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
  });

  it('settles deleted observed detail resources without initial loading', () => {
    applyCacheEvent({ type: 'task.upsert', task: createTask() });

    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    const meta = cache$.resources['task:task-1'].get();
    expect(meta).toMatchObject({ status: 'success', stale: false });
    expect(isResourceInitialLoading(true, meta)).toBe(false);
  });

  it('keeps deleted task detail resources settled after mutation cleanup', () => {
    applyCacheEvent({ type: 'task.upsert', task: createTask() });
    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    removeTask('task-1', { deleteResource: false });

    const meta = cache$.resources[taskResourceKey('task-1')].get();
    expect(meta).toMatchObject({ status: 'success', stale: false });
    expect(isResourceInitialLoading(true, meta)).toBe(false);
  });

  it('stales task step lists when a task delete event cascades steps', () => {
    applyCacheEvent({
      type: 'task.delete',
      taskId: 'task-1',
      projectId: 'project-1',
    });

    expect(cache$.resources['steps:task:task-1'].get()?.stale).toBe(true);
  });

  it('applies step upsert events by storing the entity and staling task step lists', () => {
    const step = createStep();

    applyCacheEvent({ type: 'step.upsert', step });

    expect(cache$.steps['step-1'].get()).toEqual(step);
    expect(cache$.resources.steps.get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-1'].get()?.stale).toBe(true);
  });

  it('stales old and new task step lists when a cached step upsert moves tasks', () => {
    applyCacheEvent({
      type: 'step.upsert',
      step: createStep({ taskId: 'task-1' }),
    });

    applyCacheEvent({
      type: 'step.upsert',
      step: createStep({ taskId: 'task-2' }),
    });

    expect(cache$.steps['step-1'].get()?.taskId).toBe('task-2');
    expect(cache$.resources.steps.get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-1'].get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-2'].get()?.stale).toBe(true);
  });

  it('applies step patch events without replacing unrelated or undefined fields and marks detail changed', () => {
    const resourceKey = 'step:step-1';
    applyCacheEvent({
      type: 'step.upsert',
      step: createStep({ name: 'Before', output: 'Keep output' }),
    });
    const versionAfterUpsert = getResourceChangeVersion(resourceKey);

    applyCacheEvent({
      type: 'step.patch',
      stepId: 'step-1',
      taskId: 'task-1',
      patch: {
        name: 'After',
        output: undefined,
      } as Partial<TaskStep>,
    });

    expect(cache$.steps['step-1'].get()).toMatchObject({
      name: 'After',
      promptTemplate: 'Do step work',
      output: 'Keep output',
    });
    expect(getResourceChangeVersion(resourceKey)).toBeGreaterThan(
      versionAfterUpsert,
    );
  });

  it('optimistically updates nested task feed attention from running step events', () => {
    setDocumentResource('feed:tasks', [
      createFeedItem({
        id: 'task:parent',
        taskId: 'parent',
        children: [
          createFeedItem({
            id: 'task:task-1',
            taskId: 'task-1',
            attention: 'waiting',
            subtitle: 'Queued',
          }),
        ],
      }),
    ]);

    applyCacheEvent({
      type: 'step.upsert',
      step: createStep({
        status: 'running',
        name: 'Follow-up',
        updatedAt: '2026-01-01T00:02:00.000Z',
      }),
    });

    expect(cache$.documents['feed:tasks'].data.get()).toMatchObject([
      {
        taskId: 'parent',
        attention: 'waiting',
        children: [
          {
            taskId: 'task-1',
            attention: 'running',
            subtitle: 'Follow-up',
            timestamp: '2026-01-01T00:02:00.000Z',
          },
        ],
      },
    ]);
    expect(cache$.resources['feed:tasks'].get()?.stale).toBe(true);
  });

  it('stales source and destination task step lists when a step patch moves tasks', () => {
    applyCacheEvent({
      type: 'step.upsert',
      step: createStep({ taskId: 'task-1' }),
    });

    applyCacheEvent({
      type: 'step.patch',
      stepId: 'step-1',
      taskId: 'task-1',
      patch: { taskId: 'task-2' },
    });

    expect(cache$.steps['step-1'].get()?.taskId).toBe('task-2');
    expect(cache$.resources['steps:task:task-1'].get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-2'].get()?.stale).toBe(true);
  });

  it('stales source and destination task step lists when an absent step patch moves tasks', () => {
    applyCacheEvent({
      type: 'step.patch',
      stepId: 'step-1',
      taskId: 'task-1',
      patch: { taskId: 'task-2' },
    });

    expect(cache$.resources['step:step-1'].get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-1'].get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-2'].get()?.stale).toBe(true);
  });

  it('applies step delete events by removing the entity and index entries', () => {
    applyCacheEvent({ type: 'step.upsert', step: createStep() });
    cache$.indexes['steps:task:task-1'].ids.set(['step-1', 'step-2']);

    applyCacheEvent({
      type: 'step.delete',
      stepId: 'step-1',
      taskId: 'task-1',
    });

    expect(cache$.steps['step-1'].get()).toBeUndefined();
    expect(cache$.indexes['steps:task:task-1'].ids.get()).toEqual(['step-2']);
    expect(cache$.resources['step:step-1'].get()).toMatchObject({
      status: 'success',
      stale: false,
    });
    expect(cache$.resources.steps.get()?.stale).toBe(true);
    expect(cache$.resources['steps:task:task-1'].get()?.stale).toBe(true);
  });

  it('stores pull requests and marks repo/project resources stale by canonical identity', () => {
    applyCacheEvent({
      type: 'pullRequest.upsert',
      providerId: 'github',
      repoId: 'repo-1',
      projectId: 'project-1',
      pullRequest: {
        id: 42,
        title: 'Before',
        status: 'active',
        isDraft: false,
        createdBy: {
          id: 'user-1',
          displayName: 'User One',
          uniqueName: 'user@example.com',
        },
        creationDate: '2026-01-01T00:00:00.000Z',
        sourceRefName: 'refs/heads/feature',
        targetRefName: 'refs/heads/main',
        url: 'https://example.com/pr/42',
        reviewers: [],
      },
    });

    const canonicalKey = pullRequestResourceKey({
      providerId: 'github',
      repoId: 'repo-1',
      pullRequestId: 42,
    });

    expect(cache$.pullRequests[canonicalKey].get()?.title).toBe('Before');
    expect(cache$.pullRequests['github:repo-1:42'].get()).toBeUndefined();
    expect(
      selectPullRequest({
        providerId: 'github',
        repoId: 'repo-1',
        pullRequestId: 42,
      })?.title,
    ).toBe('Before');
    expect(cache$.resources.pullRequests.get()?.stale).toBe(true);
    expect(cache$.resources['feed:pullRequests'].get()?.stale).toBe(true);
    expect(
      cache$.resources[
        repoPullRequestsResourceKey({ providerId: 'github', repoId: 'repo-1' })
      ].get()?.stale,
    ).toBe(true);
    expect(
      cache$.resources[projectPullRequestsResourceKey('project-1')].get()
        ?.stale,
    ).toBe(true);
    for (const status of ['active', 'completed', 'abandoned', 'all'] as const) {
      expect(
        cache$.resources[
          repoPullRequestsResourceKey({
            providerId: 'github',
            repoId: 'repo-1',
            status,
          })
        ].get()?.stale,
      ).toBe(true);
      expect(
        cache$.resources[
          projectPullRequestsResourceKey('project-1', status)
        ].get()?.stale,
      ).toBe(true);
    }
    expect(cache$.resources['pullRequests:project-1'].get()).toBeUndefined();
  });

  it('hydrates pull request snapshots without staling the producing feed resource', () => {
    setDocumentResource<FeedItem[]>('feed:pullRequests', []);
    const feedChangeVersionBefore = getResourceChangeVersion(
      'feed:pullRequests',
    );

    applyCacheEvent({
      type: 'pullRequest.upsert',
      providerId: 'github',
      repoId: 'repo-1',
      projectId: 'project-1',
      invalidateFeed: false,
      pullRequest: createPullRequest(),
    });

    const canonicalKey = pullRequestResourceKey({
      providerId: 'github',
      repoId: 'repo-1',
      pullRequestId: 42,
    });

    expect(cache$.pullRequests[canonicalKey].get()?.title).toBe('Before');
    expect(cache$.resources['feed:pullRequests'].get()?.stale).toBe(false);
    expect(getResourceChangeVersion('feed:pullRequests')).toBe(
      feedChangeVersionBefore,
    );
    expect(cache$.resources.pullRequests.get()?.stale).toBe(true);
  });

  it('marks status-specific pull request list resources stale for patch events', () => {
    applyCacheEvent({
      type: 'pullRequest.patch',
      providerId: 'github',
      repoId: 'repo-1',
      projectId: 'project-1',
      pullRequestId: 42,
      patch: { title: 'After' },
    });

    for (const status of ['active', 'completed', 'abandoned', 'all'] as const) {
      expect(
        cache$.resources[
          repoPullRequestsResourceKey({
            providerId: 'github',
            repoId: 'repo-1',
            status,
          })
        ].get()?.stale,
      ).toBe(true);
      expect(
        cache$.resources[
          projectPullRequestsResourceKey('project-1', status)
        ].get()?.stale,
      ).toBe(true);
    }
  });

  it('applies pull request events without downgrading fields and marks detail changed', () => {
    const resourceKey = pullRequestResourceKey({
      providerId: 'github',
      repoId: 'repo-1',
      pullRequestId: 42,
    });

    applyCacheEvent({
      type: 'pullRequest.upsert',
      providerId: 'github',
      repoId: 'repo-1',
      pullRequest: createPullRequest(),
    });

    const versionAfterUpsert = getResourceChangeVersion(resourceKey);

    applyCacheEvent({
      type: 'pullRequest.patch',
      providerId: 'github',
      repoId: 'repo-1',
      pullRequestId: 42,
      patch: {
        title: 'After',
        description: undefined,
      } as Partial<AzureDevOpsPullRequestDetails>,
    });

    expect(cache$.pullRequests[resourceKey].get()).toMatchObject({
      title: 'After',
      description: 'Keep description',
    });
    expect(getResourceChangeVersion(resourceKey)).toBeGreaterThan(
      versionAfterUpsert,
    );
  });

  it('marks synthetic all-project pull request resources stale for PR events', () => {
    const allProjectsKey = allProjectsPullRequestsResourceKey({
      status: 'active',
      projects: [
        {
          id: 'project-1',
          name: 'Project 1',
          color: '#000000',
          repoProviderId: 'github',
          repoProjectId: 'org',
          repoId: 'repo-1',
        },
      ],
    });
    setDocumentResource(allProjectsKey, [], 123);

    applyCacheEvent({
      type: 'pullRequest.patch',
      providerId: 'github',
      repoId: 'repo-1',
      projectId: 'project-1',
      pullRequestId: 42,
      patch: { title: 'After' },
    });

    expect(cache$.resources[allProjectsKey].get()?.stale).toBe(true);
  });
});
