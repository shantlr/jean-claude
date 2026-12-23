import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { findProviderByIdMock, getDecryptedTokenMock } = vi.hoisted(() => ({
  findProviderByIdMock: vi.fn(),
  getDecryptedTokenMock: vi.fn(),
}));

vi.mock('../database/repositories/providers', () => ({
  ProviderRepository: {
    findById: findProviderByIdMock,
  },
}));

vi.mock('../database/repositories/tokens', () => ({
  TokenRepository: {
    getDecryptedToken: getDecryptedTokenMock,
  },
}));

import {
  CORE_FIELD_REFNAMES,
  getAssignee,
  getBoardColumnDone,
  getStoryPoints,
  getTags,
  getTitle,
} from '@shared/work-item-field-types';

import {
  addWorkItemComment,
  createPullRequest,
  buildWorkItemBoardColumnPatch,
  buildWorkItemFieldPatch,
  buildIterationPathsCondition,
  getIterations,
  getBoardColumns,
  getWorkItemById,
  WORK_ITEM_FIELDS_URL_LIMIT,
  getWorkItemsByIds,
  getWorkItemTypeFields,
  resolveFieldFetchSet,
  getWorkItemComments,
  getPullRequestChanges,
  getPullRequestFileContent,
  getPullRequestStatuses,
  getPullRequestThreads,
  markPullRequestDraft,
  queryWorkItemOwners,
  queryWorkItems,
  resolveWorkItemBoardColumnUpdate,
  setPullRequestAutoComplete,
  setWorkItemCommentReaction,
  updatePullRequestTitle,
  updateWorkItemBoardColumn,
  sniffImageExtension,
  uploadPullRequestAttachment,
  uploadWorkItemAttachment,
} from './azure-devops-service';

describe('createPullRequest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    findProviderByIdMock.mockReset();
  });

  it.each([
    {
      workItemUrls: [
        'https://org.visualstudio.com/boards-project/_workitems/edit/101',
        'https://dev.azure.com/org/other-board/_workitems/edit/202',
      ],
      refs: [{ id: '101' }, { id: '202' }],
    },
    {
      workItemUrls: [
        'https://dev.azure.com/old-org/boards-project/_workitems/edit/101',
        'https://dev.azure.com/org/boards-project/_workitems/edit/202',
      ],
      refs: [{ id: '202' }],
    },
    { workItemUrls: ['', ''], refs: undefined },
    // Same Azure project for board and repo: a missing URL is not a mismatch.
    {
      workItemUrls: null,
      linkIdsWithoutUrl: true,
      refs: [{ id: '101' }, { id: '202' }],
    },
    {
      workItemUrls: [
        'https://dev.azure.com/old-org/boards-project/_workitems/edit/101',
        '',
      ],
      linkIdsWithoutUrl: true,
      refs: [{ id: '202' }],
    },
  ])('links only task work items verified to be in the repository organization ($refs)', async ({
    workItemUrls,
    linkIdsWithoutUrl = false,
    refs,
  }: {
    workItemUrls: string[] | null;
    linkIdsWithoutUrl?: boolean;
    refs: { id: string }[] | undefined;
  }) => {
    findProviderByIdMock.mockResolvedValue({
      type: 'azure-devops',
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ pullRequestId: 42 }, { ok: true }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await createPullRequest({
      providerId: 'repos-provider',
      projectId: 'repos-project',
      repoId: 'repo',
      sourceBranch: 'feature',
      targetBranch: 'main',
      title: 'Link work items',
      description: 'Work item links from the task',
      isDraft: true,
      taskWorkItems: {
        workItemIds: ['101', '202'],
        workItemUrls,
        linkIdsWithoutUrl,
      },
    });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).workItemRefs).toEqual(refs);
  });
});

describe('getWorkItemById', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps acceptance criteria from detailed work items', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            id: 55803,
            url: 'api-url',
            fields: {
              'System.Title': 'Story',
              'System.WorkItemType': 'User Story',
              'System.State': 'Active',
              'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>Ship it</p>',
            },
          },
          { ok: true },
        ),
      ),
    );

    await expect(
      getWorkItemById({ providerId: 'provider-1', workItemId: 55803 }),
    ).resolves.toMatchObject({
      fields: {
        'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>Ship it</p>',
      },
    });
  });

  it('omits the fields parameter when the project configured no extras', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ id: 1, fields: {} }, { ok: true }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await getWorkItemById({ providerId: 'provider-1', workItemId: 1 });

    expect(String(fetchMock.mock.calls[0][0])).not.toContain('fields=');
    expect(String(fetchMock.mock.calls[0][0])).toContain('$expand=relations');
  });

  it('omits fields= when the configured set would overflow the URL (F8)', async () => {
    // A config can reference far more refNames than a URL should carry: the
    // guard caps each list, not the union across detail + board + overrides.
    // Dropping the param is lossless because the default payload has every
    // field, whereas an over-long URL 400s with a body naming no refName,
    // which detectExtraFieldFailure cannot recognise and so cannot recover.
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: 1, fields: {} }, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    // Enough refNames to blow the encoded-length budget.
    const manyExtras = Array.from(
      { length: Math.ceil(WORK_ITEM_FIELDS_URL_LIMIT / 20) + 5 },
      (_unused, index) => `Custom.LongFieldName${index}`,
    );
    await getWorkItemById({
      providerId: 'provider-1',
      workItemId: 1,
      extraFieldRefNames: manyExtras,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('fields=');
    expect(String(fetchMock.mock.calls[0][0])).toContain('$expand=relations');
  });

  it('still sends fields= for a set that fits in the URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ id: 1, fields: {} }, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await getWorkItemById({
      providerId: 'provider-1',
      workItemId: 1,
      extraFieldRefNames: ['Custom.Severity'],
    });

    expect(String(fetchMock.mock.calls[0][0])).toContain('fields=');
    expect(String(fetchMock.mock.calls[0][0])).toContain('Custom.Severity');
  });

  it('round-trips every core refName and normalizes identities', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          { id: 7, fields: coreFieldsFixture() },
          { ok: true },
        ),
      ),
    );

    const item = await getWorkItemById({
      providerId: 'provider-1',
      workItemId: 7,
    });

    expect(item).not.toBeNull();
    for (const refName of CORE_FIELD_REFNAMES) {
      expect(item?.fields).toHaveProperty(refName);
      expect(item?.fields[refName]).not.toBeNull();
    }
    expect(getAssignee(item!)).toEqual({
      displayName: 'Zoe',
      uniqueName: 'zoe@example.com',
    });
    expect(getTitle(item!)).toBe('Story');
    expect(getStoryPoints(item!)).toBe(5);
    expect(getBoardColumnDone(item!)).toBe(false);
    expect(getTags(item!)).toEqual(['alpha', 'beta']);
  });

  it('sends core plus extras and retries without fields when Azure rejects one (F3)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          'TF51005: The query references a field that does not exist. The error is caused by «Custom.Nope».',
          { ok: false, status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { id: 7, fields: { 'System.Title': 'Story' } },
          { ok: true },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const item = await getWorkItemById({
      providerId: 'provider-1',
      workItemId: 7,
      extraFieldRefNames: ['Custom.Nope'],
    });

    const firstUrl = String(fetchMock.mock.calls[0][0]);
    const sent = decodeURIComponent(
      /[?&]fields=([^&]+)/.exec(firstUrl)?.[1] ?? '',
    ).split(',');
    expect(sent).toEqual([...CORE_FIELD_REFNAMES, 'Custom.Nope']);

    expect(String(fetchMock.mock.calls[1][0])).not.toContain('fields=');
    expect(item?.partialFieldFailure).toEqual(['Custom.Nope']);
    expect(getTitle(item!)).toBe('Story');
  });

  it('does not retry when the failure is unrelated to the extras', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse('boom', { ok: false, status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      getWorkItemById({
        providerId: 'provider-1',
        workItemId: 7,
        extraFieldRefNames: ['Custom.Severity'],
      }),
    ).rejects.toThrow('Failed to fetch work item 7');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('resolveFieldFetchSet', () => {
  it('is core when there are no extras', () => {
    expect(resolveFieldFetchSet()).toEqual([...CORE_FIELD_REFNAMES]);
    expect(resolveFieldFetchSet([])).toEqual([...CORE_FIELD_REFNAMES]);
  });

  it('appends extras and never duplicates core or repeated refNames', () => {
    expect(
      resolveFieldFetchSet([
        'System.Title',
        'Custom.Severity',
        'Custom.Severity',
        '  ',
      ]),
    ).toEqual([...CORE_FIELD_REFNAMES, 'Custom.Severity']);
  });
});

describe('getWorkItemTypeFields', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('merges types, dedupes by refName and unions valid work item types', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/workitemtypes?api-version=7.0')) {
        return jsonResponse(
          { value: [{ name: 'Bug' }, { name: 'User Story' }] },
          { ok: true },
        );
      }
      if (url.includes('/workitemtypes/Bug/fields')) {
        return jsonResponse(
          {
            value: [
              { referenceName: 'System.Title', name: 'Title', type: 'string' },
              {
                referenceName: 'Custom.Severity',
                name: 'Severity',
                type: 'picklistString',
                readOnly: true,
              },
              { referenceName: 'System.History', name: 'History', type: 'history' },
              { referenceName: 'Custom.Weird', name: 'Weird', type: 'nonsense' },
            ],
          },
          { ok: true },
        );
      }
      if (url.includes('/workitemtypes/User%20Story/fields')) {
        return jsonResponse(
          {
            value: [
              { referenceName: 'System.Title', name: 'Title', type: 'string' },
              {
                referenceName: 'Microsoft.VSTS.Scheduling.StoryPoints',
                name: 'Story Points',
                type: 'double',
              },
            ],
          },
          { ok: true },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const fields = await getWorkItemTypeFields({
      providerId: 'provider-1',
      azureProjectId: 'project-guid',
    });

    expect(fields.map((field) => field.refName)).toEqual([
      'System.Title',
      'Custom.Severity',
      'System.History',
      'Custom.Weird',
      'Microsoft.VSTS.Scheduling.StoryPoints',
    ]);
    expect(
      fields.find((field) => field.refName === 'System.Title'),
    ).toMatchObject({
      name: 'Title',
      type: 'string',
      readOnly: false,
      validWorkItemTypes: ['Bug', 'User Story'],
    });
    expect(
      fields.find((field) => field.refName === 'Custom.Severity'),
    ).toMatchObject({
      type: 'picklistString',
      readOnly: true,
      validWorkItemTypes: ['Bug'],
    });
    // history maps onto html; unknown Azure types degrade to string
    expect(
      fields.find((field) => field.refName === 'System.History')?.type,
    ).toBe('html');
    expect(fields.find((field) => field.refName === 'Custom.Weird')?.type).toBe(
      'string',
    );
  });

  it('throws when the work item types call fails (F4)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse('unauthorized', { ok: false })),
    );

    await expect(
      getWorkItemTypeFields({
        providerId: 'provider-1',
        azureProjectId: 'project-guid',
      }),
    ).rejects.toThrow('Failed to fetch work item types');
  });
});

describe('getWorkItemsByIds', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('deduplicates IDs and maps child and related relations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          count: 1,
          value: [
            {
              id: 10,
              url: 'api-url',
              fields: {
                'System.Title': 'Story',
                'System.WorkItemType': 'User Story',
                'System.State': 'Active',
              },
              relations: [
                {
                  rel: 'System.LinkTypes.Hierarchy-Forward',
                  url: 'https://example/_apis/wit/workItems/11',
                  attributes: {},
                },
                {
                  rel: 'System.LinkTypes.Related',
                  url: 'https://example/_apis/wit/workItems/12',
                  attributes: {},
                },
                {
                  rel: 'AttachedFile',
                  url: 'https://dev.azure.com/org/_apis/wit/attachments/file-1',
                  attributes: { name: 'design.pdf' },
                },
              ],
            },
          ],
        },
        { ok: true },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      getWorkItemsByIds({
        providerId: 'provider-1',
        projectName: 'Team Project',
        workItemIds: [10, 10],
      }),
    ).resolves.toMatchObject([
      {
        id: 10,
        childIds: [11],
        relatedWorkItemIds: [12],
        attachments: [
          {
            name: 'design.pdf',
            url: 'https://dev.azure.com/org/_apis/wit/attachments/file-1',
          },
        ],
      },
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      ids: [10],
      $expand: 'Relations',
      errorPolicy: 'Omit',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      '/Team%20Project/_apis/wit/workitemsbatch',
    );
    expect(
      (await getWorkItemsByIds({
        providerId: 'provider-1',
        projectName: 'Team Project',
        workItemIds: [10],
      }))[0].url,
    ).toContain('/Team%20Project/_workitems/edit/10');
  });

  it('rejects when a batch chunk request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse('service unavailable', { ok: false }),
      ),
    );

    await expect(
      getWorkItemsByIds({
        providerId: 'provider-1',
        projectName: 'Team Project',
        workItemIds: [10],
      }),
    ).rejects.toThrow('Failed to batch-fetch work items for Team Project');
  });

  it('fetches more than 200 IDs in chunks and preserves requested order', async () => {
    const ids = Array.from({ length: 401 }, (_, index) => index + 1);
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const chunk = JSON.parse(String(init?.body)).ids as number[];
      return jsonResponse(
        {
          count: chunk.length,
          value: [...chunk].reverse().map(workItemResponse),
        },
        { ok: true },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await getWorkItemsByIds({
      providerId: 'provider-1',
      projectName: 'Team Project',
      workItemIds: ids,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).ids.length)).toEqual([
      200,
      200,
      1,
    ]);
    expect(result.map(({ id }) => id)).toEqual(ids);
    expect(result[0].childIds).toEqual([10_001]);
  });

  it('bounds chunk concurrency at four requests', async () => {
    const ids = Array.from({ length: 1_201 }, (_, index) => index + 1);
    let active = 0;
    let maxActive = 0;
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      const chunk = JSON.parse(String(init?.body)).ids as number[];
      return jsonResponse(
        { count: chunk.length, value: chunk.map(workItemResponse) },
        { ok: true },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await getWorkItemsByIds({
      providerId: 'provider-1',
      projectName: 'Team Project',
      workItemIds: ids,
    });

    expect(maxActive).toBe(4);
    expect(result.map(({ id }) => id)).toEqual(ids);
  });

  it('rejects all results when a later chunk fails', async () => {
    const ids = Array.from({ length: 1_001 }, (_, index) => index + 1);
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const chunk = JSON.parse(String(init?.body)).ids as number[];
      if (chunk[0] === 801) {
        return jsonResponse('later chunk failed', { ok: false });
      }
      return jsonResponse(
        { count: chunk.length, value: chunk.map(workItemResponse) },
        { ok: true },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      getWorkItemsByIds({
        providerId: 'provider-1',
        projectName: 'Team Project',
        workItemIds: ids,
      }),
    ).rejects.toThrow('later chunk failed');
  });

  it('aborts active requests and does not claim later chunks after first failure', async () => {
    const ids = Array.from({ length: 1_201 }, (_, index) => index + 1);
    const startedChunks: number[] = [];
    const abortedChunks: number[] = [];
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const chunk = JSON.parse(String(init?.body)).ids as number[];
      const chunkStart = chunk[0];
      startedChunks.push(chunkStart);
      if (chunkStart === 1) {
        return jsonResponse('controlled first failure', { ok: false });
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortedChunks.push(chunkStart);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      getWorkItemsByIds({
        providerId: 'provider-1',
        projectName: 'Team Project',
        workItemIds: ids,
      }),
    ).rejects.toThrow('controlled first failure');

    expect(startedChunks).toEqual([1, 201, 401, 601]);
    expect(abortedChunks).toEqual([201, 401, 601]);
    expect(startedChunks).not.toContain(801);
  });

  it('sends core plus extras in the batch body, without duplicating core', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ count: 1, value: [workItemResponse(10)] }, { ok: true }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await getWorkItemsByIds({
      providerId: 'provider-1',
      projectName: 'Team Project',
      workItemIds: [10],
      extraFieldRefNames: ['Custom.Severity', 'System.Title', 'Custom.Severity'],
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.fields).toEqual([...CORE_FIELD_REFNAMES, 'Custom.Severity']);
    expect(body.$expand).toBe('Relations');
  });

  it('retries the batch without fields and flags partialFieldFailure (F3)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          'VS402337: The field Custom.Severity does not exist.',
          { ok: false, status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ count: 1, value: [workItemResponse(10)] }, { ok: true }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await getWorkItemsByIds({
      providerId: 'provider-1',
      projectName: 'Team Project',
      workItemIds: [10],
      extraFieldRefNames: ['Custom.Severity'],
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty(
      'fields',
    );
    expect(result).toHaveLength(1);
    expect(
      (result as { partialFieldFailure?: string[] }).partialFieldFailure,
    ).toEqual(['Custom.Severity']);
    expect(result[0].partialFieldFailure).toEqual(['Custom.Severity']);
  });

  it('propagates unrelated batch failures without retrying', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse('service unavailable', { ok: false }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      getWorkItemsByIds({
        providerId: 'provider-1',
        projectName: 'Team Project',
        workItemIds: [10],
        extraFieldRefNames: ['Custom.Severity'],
      }),
    ).rejects.toThrow('Failed to batch-fetch work items');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('queryWorkItems', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('does not truncate WIQL and batch-fetches every returned ID', async () => {
    const ids = Array.from({ length: 201 }, (_, index) => index + 1);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { workItems: ids.map((id) => ({ id, url: `work-item-${id}` })) },
          { ok: true },
        ),
      )
      .mockImplementation(async (_url, init) => {
        const chunk = JSON.parse(String(init?.body)).ids as number[];
        return jsonResponse(
          { count: chunk.length, value: chunk.map(workItemResponse) },
          { ok: true },
        );
      });
    vi.stubGlobal('fetch', fetchMock);

    const result = await queryWorkItems({
      providerId: 'provider-1',
      projectId: 'project-1',
      projectName: 'Team Project',
      filters: {},
    });

    expect(String(fetchMock.mock.calls[0][0])).not.toContain('$top=200');
    expect(result).toHaveLength(201);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('routes a >20-refName fetch set through the POST workitemsbatch body (F8)', async () => {
    const extras = Array.from(
      { length: 25 },
      (_, index) => `Custom.Field${index}`,
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ workItems: [{ id: 1, url: 'work-item-1' }] }, { ok: true }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ count: 1, value: [workItemResponse(1)] }, { ok: true }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await queryWorkItems({
      providerId: 'provider-1',
      projectId: 'project-1',
      projectName: 'Team Project',
      filters: {},
      extraFieldRefNames: extras,
    });

    const [batchUrl, batchInit] = fetchMock.mock.calls[1];
    expect(String(batchUrl)).toContain('/_apis/wit/workitemsbatch');
    expect(batchInit.method).toBe('POST');
    const body = JSON.parse(batchInit.body);
    expect(body.fields).toEqual([...CORE_FIELD_REFNAMES, ...extras]);
    expect(body.fields.length).toBeGreaterThan(20);
  });
});

describe('queryWorkItemOwners', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('fetches only assigned-to fields in batches and returns unique owners', async () => {
    const ids = Array.from({ length: 201 }, (_, index) => index + 1);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { workItems: ids.map((id) => ({ id, url: `work-item-${id}` })) },
          { ok: true },
        ),
      )
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          ids: number[];
          fields: string[];
          errorPolicy: string;
        };
        expect(body.fields).toEqual(['System.AssignedTo']);
        expect(body).not.toHaveProperty('$expand');
        return jsonResponse(
          {
            count: body.ids.length,
            value: body.ids.map((id) => ({
              id,
              fields: {
                'System.AssignedTo': {
                  displayName: id % 3 === 1 ? 'Zoe' : ' Alex ',
                  uniqueName:
                    id % 3 === 1
                      ? 'zoe@example.com'
                      : id % 3 === 2
                        ? 'alex.one@example.com'
                        : 'alex.two@example.com',
                },
              },
            })),
          },
          { ok: true },
        );
      });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      queryWorkItemOwners({
        providerId: 'provider-1',
        projectName: 'Team Project',
      }),
    ).resolves.toEqual([
      { displayName: 'Alex', value: 'alex.one@example.com' },
      { displayName: 'Alex', value: 'alex.two@example.com' },
      { displayName: 'Zoe', value: 'zoe@example.com' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('prefers the identity with a real display name over a stale email-named one', async () => {
    // Same address, two identities: the stale one is seen FIRST. Keeping it
    // would leave the owner unable to be written back as `Name <unique>`.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            workItems: [
              { id: 1, url: 'work-item-1' },
              { id: 2, url: 'work-item-2' },
            ],
          },
          { ok: true },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            count: 2,
            value: [
              {
                id: 1,
                fields: {
                  'System.AssignedTo': {
                    displayName: 'belen.reyes@squirel.fr',
                    uniqueName: 'belen.reyes@squirel.fr',
                  },
                },
              },
              {
                id: 2,
                fields: {
                  'System.AssignedTo': {
                    displayName: 'Belén Reyes',
                    uniqueName: 'Belen.Reyes@squirel.fr',
                  },
                },
              },
            ],
          },
          { ok: true },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      queryWorkItemOwners({
        providerId: 'provider-1',
        projectName: 'Team Project',
      }),
    ).resolves.toEqual([
      { displayName: 'Belén Reyes', value: 'Belen.Reyes@squirel.fr' },
    ]);
  });
});

describe('buildIterationPathsCondition', () => {
  it('deduplicates paths and escapes WIQL quotes', () => {
    expect(
      buildIterationPathsCondition([
        'Project\\Sprint 9',
        "Project\\Team's Sprint",
        'Project\\Sprint 9',
      ]),
    ).toBe(
      "[System.IterationPath] IN ('Project\\Sprint 9', 'Project\\Team''s Sprint')",
    );
  });
});

describe('getIterations', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses Azure timeFrame when current iteration has no dates', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            count: 1,
            value: [
              {
                id: 'iteration-1',
                name: 'Sprint 10',
                path: 'Project\\Sprint 10',
                attributes: { timeFrame: 'current' },
              },
            ],
          },
          { ok: true },
        ),
      ),
    );

    await expect(
      getIterations({ providerId: 'provider-1', projectName: 'Project' }),
    ).resolves.toEqual([
      {
        id: 'iteration-1',
        name: 'Sprint 10',
        path: 'Project\\Sprint 10',
        startDate: null,
        finishDate: null,
        isCurrent: true,
      },
    ]);
  });
});

describe('buildWorkItemFieldPatch', () => {
  it('validates required fields and priority bounds', () => {
    expect(() => buildWorkItemFieldPatch({ field: 'System.Title', value: ' ' })).toThrow(
      'title cannot be empty',
    );
    expect(() =>
      buildWorkItemFieldPatch({
        field: 'Microsoft.VSTS.Common.Priority',
        value: Number.NaN,
      }),
    ).toThrow('integer from 1 to 4');
    expect(() =>
      buildWorkItemFieldPatch({
        field: 'Microsoft.VSTS.Common.Priority',
        value: 5,
      }),
    ).toThrow('integer from 1 to 4');
  });

  it('only removes fields that Azure permits clearing', () => {
    expect(buildWorkItemFieldPatch({ field: 'System.Tags', value: '' })).toEqual({
      op: 'remove',
      path: '/fields/System.Tags',
    });
    expect(() =>
      buildWorkItemFieldPatch({ field: 'System.State', value: '' }),
    ).toThrow('state cannot be empty');
    expect(
      buildWorkItemFieldPatch({
        field: 'Microsoft.VSTS.Scheduling.StoryPoints',
        value: '',
      }),
    ).toEqual({
      op: 'remove',
      path: '/fields/Microsoft.VSTS.Scheduling.StoryPoints',
    });
  });

  it('validates story points as a non-negative integer', () => {
    expect(
      buildWorkItemFieldPatch({
        field: 'Microsoft.VSTS.Scheduling.StoryPoints',
        value: 3,
      }),
    ).toEqual({
      op: 'add',
      path: '/fields/Microsoft.VSTS.Scheduling.StoryPoints',
      value: 3,
    });
    expect(() =>
      buildWorkItemFieldPatch({
        field: 'Microsoft.VSTS.Scheduling.StoryPoints',
        value: -1,
      }),
    ).toThrow('non-negative integer');
  });

  it('builds an iteration path update', () => {
    expect(
      buildWorkItemFieldPatch({
        field: 'System.IterationPath',
        value: 'Project\\Sprint 9',
      }),
    ).toEqual({
      op: 'add',
      path: '/fields/System.IterationPath',
      value: 'Project\\Sprint 9',
    });
  });

  it('builds owner assignment and unassignment updates', () => {
    expect(
      buildWorkItemFieldPatch({
        field: 'System.AssignedTo',
        value: 'Alice',
      }),
    ).toEqual({
      op: 'add',
      path: '/fields/System.AssignedTo',
      value: 'Alice',
    });
    expect(
      buildWorkItemFieldPatch({ field: 'System.AssignedTo', value: '' }),
    ).toEqual({ op: 'remove', path: '/fields/System.AssignedTo' });
  });
});

describe('buildWorkItemBoardColumnPatch', () => {
  it('updates state, board column, and done status atomically', () => {
    expect(
      buildWorkItemBoardColumnPatch({
        column: 'Done',
        state: 'Closed',
        isDone: false,
        columnFieldReferenceName: 'WEF_BOARD_Kanban.Column',
        doneFieldReferenceName: 'WEF_BOARD_Kanban.Column.Done',
      }),
    ).toEqual([
      { op: 'add', path: '/fields/System.State', value: 'Closed' },
      {
        op: 'add',
        path: '/fields/WEF_BOARD_Kanban.Column',
        value: 'Done',
      },
      {
        op: 'add',
        path: '/fields/WEF_BOARD_Kanban.Column.Done',
        value: false,
      },
    ]);
  });

  it('rejects empty column and state values', () => {
    expect(() =>
      buildWorkItemBoardColumnPatch({
        column: ' ',
        state: 'Active',
        isDone: false,
        columnFieldReferenceName: 'WEF_BOARD_Kanban.Column',
        doneFieldReferenceName: 'WEF_BOARD_Kanban.Column.Done',
      }),
    ).toThrow('column cannot be empty');
    expect(() =>
      buildWorkItemBoardColumnPatch({
        column: 'Doing',
        state: ' ',
        isDone: false,
        columnFieldReferenceName: 'WEF_BOARD_Kanban.Column',
        doneFieldReferenceName: 'WEF_BOARD_Kanban.Column.Done',
      }),
    ).toThrow('state cannot be empty');
  });
});

describe('resolveWorkItemBoardColumnUpdate', () => {
  const columns: Parameters<
    typeof resolveWorkItemBoardColumnUpdate
  >[0]['columns'] = [
    {
      id: 'doing',
      name: 'Doing',
      stateMappings: { Bug: 'Active' },
    },
    {
      id: 'done',
      name: 'Done',
      columnType: 'outgoing',
      stateMappings: { Bug: 'Closed', Task: 'Closed' },
    },
  ];

  it('derives state and done status from server board mappings', () => {
    expect(
      resolveWorkItemBoardColumnUpdate({
        columns,
        workItemType: 'Bug',
        column: 'Done',
      }),
    ).toEqual({ column: 'Done', state: 'Closed', isDone: false });
  });

  it('rejects unknown and unmapped columns', () => {
    expect(() =>
      resolveWorkItemBoardColumnUpdate({
        columns,
        workItemType: 'Bug',
        column: 'Missing',
      }),
    ).toThrow('Board column not found');
    expect(() =>
      resolveWorkItemBoardColumnUpdate({
        columns,
        workItemType: 'Task',
        column: 'Doing',
      }),
    ).toThrow('not mapped for Task');
  });
});

describe('board column configuration and updates', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('returns custom-type board columns with stable board identity', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/_apis/projects/project-1/teams')) {
        return jsonResponse(
          { value: [{ id: 'team-1', name: 'Project Team' }] },
          { ok: true },
        );
      }
      if (url.endsWith('/Project%20Team/_apis/work/boards?api-version=7.1')) {
        return jsonResponse(
          { value: [{ id: 'board-1', name: 'Custom Items' }] },
          { ok: true },
        );
      }
      if (url.includes('/_apis/work/boards/board-1?')) {
        return jsonResponse(
          {
            id: 'board-1',
            name: 'Custom Items',
            columns: [
              {
                id: 'ready',
                name: 'Ready',
                stateMappings: { 'Custom Request': 'Ready' },
              },
            ],
            fields: {
              columnField: { referenceName: 'WEF_BOARD_Kanban.Column' },
              doneField: { referenceName: 'WEF_BOARD_Kanban.Column.Done' },
            },
          },
          { ok: true },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      getBoardColumns({
        providerId: 'provider-1',
        projectId: 'project-1',
        projectName: 'Project',
      }),
    ).resolves.toEqual([
      {
        id: 'ready',
        name: 'Ready',
        stateMappings: { 'Custom Request': 'Ready' },
        teamId: 'team-1',
        boardId: 'board-1',
      },
    ]);
  });

  it('updates exact selected board writable fields', async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/_apis/wit/workitems/55778?')) {
        if (init?.method === 'PATCH') return jsonResponse({}, { ok: true });
        return jsonResponse(
          {
            id: 55778,
            url: 'api-55778',
            fields: {
              'System.Title': 'Request',
              'System.WorkItemType': 'Custom Request',
              'System.TeamProject': 'Project',
              'System.State': 'New',
            },
          },
          { ok: true },
        );
      }
      if (url.includes('/Project/team-2/_apis/work/boards/board-2?')) {
        return jsonResponse(
          {
            id: 'board-2',
            name: 'Requests',
            columns: [
              {
                id: 'ready',
                name: 'Ready for development',
                stateMappings: { 'Custom Request': 'Ready' },
              },
            ],
            fields: {
              columnField: { referenceName: 'WEF_EXACT_Kanban.Column' },
              doneField: { referenceName: 'WEF_EXACT_Kanban.Column.Done' },
            },
          },
          { ok: true },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await updateWorkItemBoardColumn({
      providerId: 'provider-1',
      projectId: 'project-1',
      projectName: 'Project',
      workItemId: 55778,
      column: 'Ready for development',
      teamId: 'team-2',
      boardId: 'board-2',
    });

    const patchCall = vi.mocked(fetch).mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual([
      { op: 'add', path: '/fields/System.State', value: 'Ready' },
      {
        op: 'add',
        path: '/fields/WEF_EXACT_Kanban.Column',
        value: 'Ready for development',
      },
      {
        op: 'add',
        path: '/fields/WEF_EXACT_Kanban.Column.Done',
        value: false,
      },
    ]);
  });
});

describe('getPullRequestChanges', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('follows nextSkip so deleted files on later pages are not dropped', async () => {
    const fetchMock = vi
      .fn()
      // iterations
      .mockResolvedValueOnce(
        jsonResponse({ count: 1, value: [{ id: 3 }] }, { ok: true }),
      )
      // changes page 1 — more to come
      .mockResolvedValueOnce(
        jsonResponse(
          {
            changeEntries: [
              { changeType: 'edit', item: { path: '/src/kept.ts' } },
            ],
            nextSkip: 1,
          },
          { ok: true },
        ),
      )
      // changes page 2 — holds the delete, and a folder entry to ignore
      .mockResolvedValueOnce(
        jsonResponse(
          {
            changeEntries: [
              { changeType: 'delete', item: { path: '/src/gone.ts' } },
              { changeType: 'delete', item: { path: '/src', isFolder: true } },
            ],
          },
          { ok: true },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const changes = await getPullRequestChanges({
      providerId: 'provider-1',
      projectId: 'proj',
      repoId: 'repo',
      pullRequestId: 7,
    });

    expect(changes).toEqual([
      { path: '/src/kept.ts', changeType: 'edit', originalPath: undefined },
      { path: '/src/gone.ts', changeType: 'delete', originalPath: undefined },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2][0])).toContain('$skip=1');
  });

  it('stops paging when nextSkip does not advance', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ count: 1, value: [{ id: 1 }] }, { ok: true }),
      )
      .mockResolvedValue(
        jsonResponse(
          {
            changeEntries: [
              { changeType: 'delete', item: { path: '/a.ts' } },
            ],
            nextSkip: 0,
          },
          { ok: true },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const changes = await getPullRequestChanges({
      providerId: 'provider-1',
      projectId: 'proj',
      repoId: 'repo',
      pullRequestId: 7,
    });

    expect(changes).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

function jsonResponse(
  body: unknown,
  init: { ok: boolean; status?: number; headers?: HeadersInit },
) {
  return {
    ok: init.ok,
    status: init.status ?? (init.ok ? 200 : 400),
    headers: new Headers(init.headers),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

/**
 * One raw Azure value for every `CORE_FIELD_REFNAMES` entry. Keys are spelled
 * out by hand on purpose: the round-trip test walks `CORE_FIELD_REFNAMES` and
 * fails loudly if a constant and the real Azure refName ever diverge.
 */
function coreFieldsFixture() {
  return {
    'System.Title': 'Story',
    'System.WorkItemType': 'User Story',
    'System.TeamProject': 'Team Project',
    'System.State': 'Active',
    'System.AssignedTo': {
      displayName: 'Zoe',
      uniqueName: 'zoe@example.com',
    },
    'System.Description': '<p>description</p>',
    'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>criteria</p>',
    'Microsoft.VSTS.TCM.ReproSteps': '<p>repro</p>',
    'Microsoft.VSTS.TCM.Steps': '<steps id="0" />',
    'System.ChangedDate': '2026-01-01T00:00:00Z',
    'System.BoardColumn': 'Doing',
    'System.BoardColumnDone': false,
    'System.Tags': 'alpha; beta',
    'Microsoft.VSTS.Common.Priority': 2,
    'Microsoft.VSTS.Common.StackRank': 1000.5,
    'Microsoft.VSTS.Scheduling.StoryPoints': 5,
    'System.IterationPath': 'Team Project\\Sprint 1',
  };
}

function workItemResponse(id: number) {
  return {
    id,
    url: `api-${id}`,
    fields: {
      'System.Title': `Item ${id}`,
      'System.WorkItemType': 'User Story',
      'System.State': 'Active',
    },
    relations: [
      {
        rel: 'System.LinkTypes.Hierarchy-Forward',
        url: `https://example/_apis/wit/workItems/${id + 10_000}`,
        attributes: {},
      },
    ],
  };
}

describe('sniffImageExtension', () => {
  function isoBmff(majorBrand: string, compatibleBrands: string[]) {
    const brands = [majorBrand, '\0\0\0\0', ...compatibleBrands].join('');
    const body = Buffer.concat([
      Buffer.from('ftyp', 'ascii'),
      Buffer.from(brands, 'ascii'),
    ]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length + 4);
    return Buffer.concat([size, body]);
  }

  it('detects common raster formats from magic bytes', () => {
    expect(
      sniffImageExtension(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe('png');
    expect(sniffImageExtension(Buffer.from([0xff, 0xd8, 0xff]))).toBe('jpg');
    expect(sniffImageExtension(Buffer.from('GIF89a-data', 'ascii'))).toBe(
      'gif',
    );
    expect(
      sniffImageExtension(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'ascii')),
    ).toBe('webp');
  });

  it('detects AVIF from the major brand and the compatible-brands list', () => {
    expect(sniffImageExtension(isoBmff('avif', ['mif1']))).toBe('avif');
    expect(sniffImageExtension(isoBmff('mif1', ['avif', 'miaf']))).toBe('avif');
  });

  it('detects HEIC and SVG, and gives up on unknown bytes', () => {
    expect(sniffImageExtension(isoBmff('heic', ['mif1']))).toBe('heic');
    expect(sniffImageExtension(Buffer.from('  <svg xmlns=', 'ascii'))).toBe(
      'svg',
    );
    expect(sniffImageExtension(Buffer.from('not-an-image', 'ascii'))).toBeNull();
  });
});

describe('uploadPullRequestAttachment', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('uses a content hash suffix and retries when Azure reports a duplicate attachment name', async () => {
    const dataBase64 = Buffer.from('image').toString('base64');

    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/_apis/profile/profiles/me')) {
        return jsonResponse(
          {
            id: 'profile-id',
            displayName: 'PR Owner',
            emailAddress: 'owner@example.com',
          },
          { ok: true },
        );
      }

      if (url.includes('/_apis/connectionData')) {
        return jsonResponse(
          { authenticatedUser: { id: 'owner-id' } },
          { ok: true },
        );
      }

      if (url.includes('/pullrequests/123?')) {
        return jsonResponse(
          {
            pullRequestId: 123,
            title: 'Test PR',
            status: 'active',
            isDraft: false,
            createdBy: {
              id: 'owner-id',
              displayName: 'PR Owner',
              uniqueName: 'owner@example.com',
            },
            creationDate: '2026-01-01T00:00:00Z',
            sourceRefName: 'refs/heads/feature',
            targetRefName: 'refs/heads/main',
          },
          { ok: true },
        );
      }

      if (url.includes('/attachments/image-6105d6cc.png?')) {
        return jsonResponse(
          {
            message:
              "The attachment with file name 'image-6105d6cc.png' already exists.",
          },
          { ok: false, status: 400 },
        );
      }

      if (url.includes('/attachments/image-6105d6cc-1.png?')) {
        return jsonResponse(
          {
            url: 'https://dev.azure.com/org/project/_apis/attachment/image-6105d6cc-1.png',
          },
          { ok: true },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      uploadPullRequestAttachment({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        fileName: 'image.png',
        mimeType: 'image/png',
        dataBase64,
      }),
    ).resolves.toEqual({
      url: 'https://dev.azure.com/org/project/_apis/attachment/image-6105d6cc-1.png?download=false&resolveLfs=true&%24format=octetStream&api-version=5.0-preview.1&sanitize=true',
    });

    const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(urls).toContain(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/pullRequests/123/attachments/image-6105d6cc.png?api-version=7.1-preview.1',
    );
    expect(urls).toContain(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/pullRequests/123/attachments/image-6105d6cc-1.png?api-version=7.1-preview.1',
    );
  });

  it('allows uploading an attachment to a pull request owned by someone else', async () => {
    const dataBase64 = Buffer.from('image').toString('base64');

    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/_apis/profile/profiles/me')) {
        return jsonResponse(
          {
            id: 'profile-id',
            displayName: 'Other User',
            emailAddress: 'other@example.com',
          },
          { ok: true },
        );
      }

      if (url.includes('/_apis/connectionData')) {
        return jsonResponse(
          { authenticatedUser: { id: 'other-id' } },
          { ok: true },
        );
      }

      if (url.includes('/attachments/')) {
        return jsonResponse(
          {
            url: 'https://dev.azure.com/org/project/_apis/attachment/image-6105d6cc.png',
          },
          { ok: true },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      uploadPullRequestAttachment({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        fileName: 'image.png',
        mimeType: 'image/png',
        dataBase64,
      }),
    ).resolves.toEqual({
      url: 'https://dev.azure.com/org/project/_apis/attachment/image-6105d6cc.png?download=false&resolveLfs=true&%24format=octetStream&api-version=5.0-preview.1&sanitize=true',
    });

    // Uploading must not depend on a pull request ownership lookup.
    const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(urls.some((url) => url.includes('/pullrequests/123?'))).toBe(false);
  });
});

describe('uploadWorkItemAttachment', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('uploads arbitrary content and links it to the work item', async () => {
    const attachmentUrl =
      'https://dev.azure.com/org/Project/_apis/wit/attachments/attachment-id?fileName=spec.pdf';
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ url: attachmentUrl }, { ok: true }))
      .mockResolvedValueOnce(jsonResponse({}, { ok: true }));

    await expect(
      uploadWorkItemAttachment({
        providerId: 'provider-1',
        projectName: 'Project',
        workItemId: 299,
        filename: 'spec.pdf',
        mimeType: 'application/pdf',
        base64: Buffer.from('%PDF arbitrary bytes').toString('base64'),
      }),
    ).resolves.toEqual({ url: attachmentUrl });

    expect(vi.mocked(fetch).mock.calls[1]).toEqual([
      'https://dev.azure.com/org/_apis/wit/workitems/299?api-version=7.0',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify([
          {
            op: 'add',
            path: '/relations/-',
            value: {
              rel: 'AttachedFile',
              url: attachmentUrl,
              attributes: { name: 'spec.pdf' },
            },
          },
        ]),
      }),
    ]);
  });
});

describe('addWorkItemComment', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('posts work item comments as markdown so mention tokens resolve', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          id: 50,
          workItemId: 299,
          text: '@<09c05d5e-5817-4b65-b3f2-07f1c8047f52> please review',
          renderedText:
            '<p><a href="#" data-vss-mention="version:2.0,09c05d5e-5817-4b65-b3f2-07f1c8047f52">@Patrick Lin</a> please review</p>',
          createdBy: { displayName: 'Patrick Lin' },
          createdDate: '2026-01-01T00:00:00Z',
        },
        { ok: true },
      ),
    );

    const comment = await addWorkItemComment({
      providerId: 'provider-1',
      projectName: 'Project Name',
      workItemId: 299,
      text: '@<09c05d5e-5817-4b65-b3f2-07f1c8047f52> please review',
    });

    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      'https://dev.azure.com/org/Project%20Name/_apis/wit/workItems/299/comments?format=markdown&api-version=7.0-preview.4',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          text: '@<09c05d5e-5817-4b65-b3f2-07f1c8047f52> please review',
        }),
      }),
    );
    expect(comment.text).toContain('@Patrick Lin');
    expect(comment.format).toBe('html');
  });

  it('uses rendered comment HTML so mentions display without identity lookup', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          comments: [
            {
              id: 50,
              workItemId: 299,
              text: '@<09c05d5e-5817-4b65-b3f2-07f1c8047f52> please review',
              renderedText:
                '<p><a href="#" data-vss-mention="version:2.0,09c05d5e-5817-4b65-b3f2-07f1c8047f52">@Patrick Lin</a> please review</p>',
              createdBy: { displayName: 'Patrick Lin' },
              createdDate: '2026-01-01T00:00:00Z',
            },
          ],
        },
        { ok: true },
      ),
    );

    await expect(
      getWorkItemComments({
        providerId: 'provider-1',
        projectName: 'Project Name',
        workItemId: 299,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        text: '<p><a href="#" data-vss-mention="version:2.0,09c05d5e-5817-4b65-b3f2-07f1c8047f52">@Patrick Lin</a> please review</p>',
        format: 'html',
      }),
    ]);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      'https://dev.azure.com/org/Project%20Name/_apis/wit/workItems/299/comments?api-version=7.0-preview.4&$top=50&order=desc&$expand=all',
    );
  });

  it('fetches body-token pages newest-first and deduplicates comment ids', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse(
          {
            comments: [
              { id: 3, workItemId: 299, text: 'Newest' },
              { id: 2, workItemId: 299, text: 'Middle' },
            ],
            continuationToken: 'next token&page=2',
          },
          {
            ok: true,
            headers: { 'x-ms-continuationtoken': 'ignored-header-token' },
          },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            comments: [
              { id: 2, workItemId: 299, text: 'Duplicate middle' },
              { id: 1, workItemId: 299, text: 'Oldest' },
            ],
          },
          { ok: true },
        ),
      );

    const comments = await getWorkItemComments({
      providerId: 'provider-1',
      projectName: 'Project Name',
      workItemId: 299,
    });

    expect(comments.map((comment) => comment.id)).toEqual([3, 2, 1]);
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(
      'https://dev.azure.com/org/Project%20Name/_apis/wit/workItems/299/comments?api-version=7.0-preview.4&$top=50&order=desc&$expand=all&continuationToken=next+token%26page%3D2',
    );
  });

  it('fetches the next page using a header continuation token', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse(
          { comments: [{ id: 2, workItemId: 299, text: 'Newest' }] },
          {
            ok: true,
            headers: { 'x-ms-continuationtoken': 'header/token' },
          },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { comments: [{ id: 1, workItemId: 299, text: 'Oldest' }] },
          { ok: true },
        ),
      );

    const comments = await getWorkItemComments({
      providerId: 'provider-1',
      projectName: 'Project Name',
      workItemId: 299,
    });

    expect(comments.map((comment) => comment.id)).toEqual([2, 1]);
    expect(vi.mocked(fetch).mock.calls[1][0]).toContain(
      'continuationToken=header%2Ftoken',
    );
  });

  it('throws when Azure repeats a continuation token', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse(
          { comments: [], continuationToken: 'repeated-token' },
          { ok: true },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { comments: [], continuationToken: 'repeated-token' },
          { ok: true },
        ),
      );

    await expect(
      getWorkItemComments({
        providerId: 'provider-1',
        projectName: 'Project Name',
        workItemId: 299,
      }),
    ).rejects.toThrow(
      'Repeated continuation token while fetching comments for work item 299',
    );
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it('expands relative work item attachment URLs in rendered comments', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          comments: [
            {
              id: 50,
              workItemId: 299,
              text: '![Image]( /70ecf9b9-300f-48ea-a5a8-80d9c00b6209?fileName=image.png)',
              renderedText:
                '<p>![Image]( /70ecf9b9-300f-48ea-a5a8-80d9c00b6209?fileName=image.png)</p>',
              createdBy: { displayName: 'Patrick Lin' },
              createdDate: '2026-01-01T00:00:00Z',
            },
          ],
        },
        { ok: true },
      ),
    );

    await expect(
      getWorkItemComments({
        providerId: 'provider-1',
        projectName: 'Project Name',
        workItemId: 299,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        text: '<p>![Image](https://dev.azure.com/org/Project%20Name/_apis/wit/attachments/70ecf9b9-300f-48ea-a5a8-80d9c00b6209?fileName=image.png)</p>',
        format: 'html',
      }),
    ]);
  });

  it('falls back to raw markdown when Azure returns blank rendered HTML', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          comments: [
            {
              id: 50,
              workItemId: 299,
              text: 'Line one\nLine two\n\n![image.png]( /70ecf9b9-300f-48ea-a5a8-80d9c00b6209?fileName=image.png)',
              renderedText: '',
              createdBy: { displayName: 'Patrick Lin' },
              createdDate: '2026-01-01T00:00:00Z',
            },
          ],
        },
        { ok: true },
      ),
    );

    await expect(
      getWorkItemComments({
        providerId: 'provider-1',
        projectName: 'Project Name',
        workItemId: 299,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        text: 'Line one\nLine two\n\n![image.png](https://dev.azure.com/org/Project%20Name/_apis/wit/attachments/70ecf9b9-300f-48ea-a5a8-80d9c00b6209?fileName=image.png)',
        format: 'markdown',
      }),
    ]);
  });
});

describe('setWorkItemCommentReaction', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    ['like', 'PUT'],
    ['heart', 'DELETE'],
  ])('uses Azure reaction route for %s', async (reactionType, method) => {
    await setWorkItemCommentReaction({
      providerId: 'provider-1',
      projectName: 'Project Name',
      workItemId: 299,
      commentId: 42,
      reactionType: reactionType as 'like' | 'heart',
      engaged: method === 'PUT',
    });

    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      `https://dev.azure.com/org/Project%20Name/_apis/wit/workItems/299/comments/42/reactions/${reactionType}?api-version=7.1-preview.1`,
      { method, headers: { Authorization: 'Basic OnBhdA==' } },
    );
  });
});

describe('setPullRequestAutoComplete', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('returns the current PR when Azure rejects arming because it already merged', async () => {
    const currentPr = {
      pullRequestId: 123,
      title: 'Test PR',
      status: 'completed',
      isDraft: false,
      createdBy: { id: 'owner-id', displayName: 'PR Owner', uniqueName: 'owner@example.com' },
      creationDate: '2026-01-01T00:00:00Z',
      sourceRefName: 'refs/heads/feature',
      targetRefName: 'refs/heads/main',
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ message: 'TF401181: The pull request cannot be edited due to its state.' }, { ok: false, status: 400 }))
      .mockResolvedValueOnce(jsonResponse(currentPr, { ok: true }));

    await expect(setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: true,
      autoCompleteSetById: 'owner-id',
    })).resolves.toMatchObject({ id: 123, status: 'completed' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls[1]?.[1]).not.toHaveProperty('method', 'PATCH');
  });

  it('accepts a completed PR returned by a successful arm request', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({
      pullRequestId: 123,
      title: 'Test PR',
      status: 'completed',
      isDraft: false,
      createdBy: { id: 'owner-id', displayName: 'PR Owner', uniqueName: 'owner@example.com' },
      creationDate: '2026-01-01T00:00:00Z',
      sourceRefName: 'refs/heads/feature',
      targetRefName: 'refs/heads/main',
    }, { ok: true }));

    await expect(setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: true,
    })).resolves.toMatchObject({ id: 123, status: 'completed' });
  });

  it('preserves the edit error when the PR is still active', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ message: 'TF401181: The pull request cannot be edited due to its state.' }, { ok: false, status: 400 }))
      .mockResolvedValueOnce(jsonResponse({
        pullRequestId: 123,
        title: 'Test PR',
        status: 'active',
        isDraft: false,
        createdBy: { id: 'owner-id', displayName: 'PR Owner', uniqueName: 'owner@example.com' },
        creationDate: '2026-01-01T00:00:00Z',
        sourceRefName: 'refs/heads/feature',
        targetRefName: 'refs/heads/main',
      }, { ok: true }));

    await expect(setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: true,
    })).rejects.toThrow('TF401181');
  });

  it('leaves mergeStrategy undefined when Azure reports completion options without one', async () => {
    // Azure returns `completionOptions` as soon as ANY option is set, with
    // `mergeStrategy` absent until a strategy is actually chosen. Defaulting it
    // to 'noFastForward' here is what made the UI arm auto-complete with a
    // strategy a squash-only repo rejects ("Merge strategy is not alowed by
    // policy"). It must stay absent so callers clamp it to the repo's policy.
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          pullRequestId: 123,
          title: 'Test PR',
          status: 'active',
          isDraft: false,
          createdBy: {
            id: 'owner-id',
            displayName: 'PR Owner',
            uniqueName: 'owner@example.com',
          },
          creationDate: '2026-01-01T00:00:00Z',
          sourceRefName: 'refs/heads/feature',
          targetRefName: 'refs/heads/main',
          autoCompleteSetBy: { id: 'owner-id', displayName: 'PR Owner' },
          completionOptions: { deleteSourceBranch: true },
        },
        { ok: true },
      ),
    );

    const result = await setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: true,
      autoCompleteSetById: 'owner-id',
      completionOptions: {
        mergeStrategy: 'squash',
        deleteSourceBranch: true,
        transitionWorkItems: false,
      },
    });

    expect(result.completionOptions?.mergeStrategy).toBeUndefined();
    expect(result.completionOptions?.deleteSourceBranch).toBe(true);
  });

  it('sends optional policy ids in completion options', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          pullRequestId: 123,
          title: 'Test PR',
          status: 'active',
          isDraft: false,
          createdBy: {
            id: 'owner-id',
            displayName: 'PR Owner',
            uniqueName: 'owner@example.com',
          },
          creationDate: '2026-01-01T00:00:00Z',
          sourceRefName: 'refs/heads/feature',
          targetRefName: 'refs/heads/main',
          autoCompleteSetBy: {
            id: 'owner-id',
            displayName: 'PR Owner',
          },
          completionOptions: {
            mergeStrategy: 'squash',
            deleteSourceBranch: true,
            transitionWorkItems: false,
            autoCompleteIgnoreConfigIds: [11, 22],
          },
        },
        { ok: true },
      ),
    );

    await expect(
      setPullRequestAutoComplete({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        enabled: true,
        autoCompleteSetById: 'owner-id',
        completionOptions: {
          mergeStrategy: 'squash',
          deleteSourceBranch: true,
          transitionWorkItems: false,
          autoCompleteIgnoreConfigIds: [11, 22],
        },
      }),
    ).resolves.toMatchObject({
      completionOptions: {
        mergeStrategy: 'squash',
        deleteSourceBranch: true,
        transitionWorkItems: false,
        autoCompleteIgnoreConfigIds: [11, 22],
      },
    });

    expect(fetch).toHaveBeenCalledWith(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/pullrequests/123?api-version=7.0',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          autoCompleteSetBy: { id: 'owner-id' },
          completionOptions: {
            mergeStrategy: 'squash',
            deleteSourceBranch: true,
            transitionWorkItems: false,
            autoCompleteIgnoreConfigIds: [11, 22],
          },
        }),
      }),
    );
  });

  // Regression: the renderer clamps the strategy from policy *evaluations*,
  // but Azure often omits a repo-wide "Limit merge types" policy from that
  // list, so a squash-only repo still got `noFastForward` and rejected the
  // whole PATCH. The main process now clamps from policy *configurations*.
  const prPayload = (overrides: Record<string, unknown> = {}) => ({
    pullRequestId: 123,
    title: 'Test PR',
    status: 'active',
    isDraft: false,
    createdBy: {
      id: 'owner-id',
      displayName: 'PR Owner',
      uniqueName: 'owner@example.com',
    },
    creationDate: '2026-01-01T00:00:00Z',
    sourceRefName: 'refs/heads/feature',
    targetRefName: 'refs/heads/main',
    autoCompleteSetBy: { id: 'owner-id', displayName: 'PR Owner' },
    ...overrides,
  });

  const mergeTypePolicy = (settings: Record<string, unknown>) => ({
    isEnabled: true,
    isDeleted: false,
    type: { id: 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab' },
    settings: {
      scope: [{ repositoryId: 'repo', refName: 'refs/heads/main', matchKind: 'Exact' }],
      ...settings,
    },
  });

  const routeFetch = (opts: {
    policies?: unknown[];
    patch?: (body: Record<string, unknown>) => Response;
  }) => {
    const patchBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation((async (url: string, init?: RequestInit) => {
      if (String(url).includes('/policy/configurations')) {
        return jsonResponse({ value: opts.policies ?? [] }, { ok: true });
      }
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patchBodies.push(body);
        return (
          opts.patch?.(body) ?? jsonResponse(prPayload(), { ok: true })
        );
      }
      return jsonResponse(prPayload(), { ok: true });
    }) as unknown as typeof fetch);
    return patchBodies;
  };

  const armWith = (mergeStrategy: string) =>
    setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: true,
      autoCompleteSetById: 'owner-id',
      completionOptions: {
        mergeStrategy,
        deleteSourceBranch: true,
        transitionWorkItems: false,
      },
    });

  it('clamps a policy-forbidden strategy before sending the PATCH', async () => {
    const patchBodies = routeFetch({
      policies: [mergeTypePolicy({ allowSquash: true, allowNoFastForward: false })],
    });

    await armWith('noFastForward');

    expect(patchBodies).toHaveLength(1);
    expect(
      (patchBodies[0]!.completionOptions as { mergeStrategy: string })
        .mergeStrategy,
    ).toBe('squash');
  });

  it('keeps the requested strategy when policy allows it', async () => {
    const patchBodies = routeFetch({
      policies: [mergeTypePolicy({ allowSquash: true, allowRebase: true })],
    });

    await armWith('squash');

    expect(
      (patchBodies[0]!.completionOptions as { mergeStrategy: string })
        .mergeStrategy,
    ).toBe('squash');
  });

  it('ignores a merge-type policy scoped to another branch', async () => {
    const patchBodies = routeFetch({
      policies: [
        {
          ...mergeTypePolicy({ allowSquash: true }),
          settings: {
            scope: [
              { repositoryId: 'repo', refName: 'refs/heads/release', matchKind: 'Exact' },
            ],
            allowSquash: true,
          },
        },
      ],
    });

    await armWith('noFastForward');

    expect(
      (patchBodies[0]!.completionOptions as { mergeStrategy: string })
        .mergeStrategy,
    ).toBe('noFastForward');
  });

  it('retries another strategy when Azure still rejects the one it was given', async () => {
    const patchBodies = routeFetch({
      policies: [mergeTypePolicy({ allowNoFastForward: true, allowSquash: true })],
      patch: (body) =>
        (body.completionOptions as { mergeStrategy: string }).mergeStrategy ===
        'noFastForward'
          ? jsonResponse(
              { message: 'Merge strategy is not alowed by policy' },
              { ok: false, status: 400 },
            )
          : jsonResponse(prPayload(), { ok: true }),
    });

    await armWith('noFastForward');

    expect(
      patchBodies.map(
        (b) => (b.completionOptions as { mergeStrategy: string }).mergeStrategy,
      ),
    ).toEqual(['noFastForward', 'squash']);
  });

  it('still retries when two policies intersect to no allowed strategy', async () => {
    // Disjoint policies make the intersection empty. Reporting that as "clamp
    // to nothing" used to cancel the clamp AND its retries, leaving one PATCH
    // with the strategy the policy already forbade.
    const patchBodies = routeFetch({
      policies: [
        mergeTypePolicy({ allowSquash: true }),
        mergeTypePolicy({ allowNoFastForward: true }),
      ],
      patch: (body) =>
        (body.completionOptions as { mergeStrategy: string }).mergeStrategy ===
        'noFastForward'
          ? jsonResponse(
              { message: 'Merge strategy is not alowed by policy' },
              { ok: false, status: 400 },
            )
          : jsonResponse(prPayload(), { ok: true }),
    });

    await armWith('noFastForward');

    expect(
      patchBodies.map(
        (b) => (b.completionOptions as { mergeStrategy: string }).mergeStrategy,
      ),
    ).toEqual(['noFastForward', 'squash']);
  });

  it('retries beyond the policy-allowed set when Azure disagrees with the policy', async () => {
    // The policy read is a hint: scope matching is heuristic and settings can
    // be stale, so a strategy outside `allowed` must still be reachable.
    const patchBodies = routeFetch({
      policies: [mergeTypePolicy({ allowNoFastForward: true })],
      patch: (body) =>
        (body.completionOptions as { mergeStrategy: string }).mergeStrategy ===
        'rebase'
          ? jsonResponse(prPayload(), { ok: true })
          : jsonResponse(
              { message: 'Merge strategy is not alowed by policy' },
              { ok: false, status: 400 },
            ),
    });

    await armWith('noFastForward');

    expect(
      patchBodies.map(
        (b) => (b.completionOptions as { mergeStrategy: string }).mergeStrategy,
      ),
    ).toEqual(['noFastForward', 'squash', 'rebase']);
  });

  it('applies a project-wide policy that names no repository', async () => {
    const patchBodies = routeFetch({
      policies: [
        {
          isEnabled: true,
          isDeleted: false,
          type: { id: 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab' },
          settings: {
            scope: [{ repositoryId: null }],
            allowSquash: true,
          },
        },
      ],
    });

    await armWith('noFastForward');

    expect(
      (patchBodies[0]!.completionOptions as { mergeStrategy: string })
        .mergeStrategy,
    ).toBe('squash');
  });

  it('ignores a disabled or deleted merge-type policy', async () => {
    const patchBodies = routeFetch({
      policies: [
        { ...mergeTypePolicy({ allowSquash: true }), isEnabled: false },
        { ...mergeTypePolicy({ allowSquash: true }), isDeleted: true },
      ],
    });

    await armWith('noFastForward');

    expect(
      (patchBodies[0]!.completionOptions as { mergeStrategy: string })
        .mergeStrategy,
    ).toBe('noFastForward');
  });

  it('leaves an omitted merge strategy omitted instead of inventing one', async () => {
    // An absent `mergeStrategy` means "keep whatever the PR already has".
    // Injecting the first policy-allowed value here would arm a merge style
    // nobody chose.
    const patchBodies = routeFetch({
      policies: [mergeTypePolicy({ allowSquash: true })],
    });

    await setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: true,
      autoCompleteSetById: 'owner-id',
      completionOptions: {
        mergeStrategy: undefined as unknown as string,
        deleteSourceBranch: true,
        transitionWorkItems: false,
      },
    });

    expect(patchBodies[0]!.completionOptions).not.toHaveProperty(
      'mergeStrategy',
    );
  });

  it('falls back to every strategy when the policy read fails', async () => {
    const patchBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation((async (
      url: string,
      init?: RequestInit,
    ) => {
      if (String(url).includes('/policy/configurations')) {
        return jsonResponse({ message: 'forbidden' }, { ok: false, status: 403 });
      }
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patchBodies.push(body);
        return (body.completionOptions as { mergeStrategy: string })
          .mergeStrategy === 'squash'
          ? jsonResponse(prPayload(), { ok: true })
          : jsonResponse(
              { message: 'Merge strategy is not alowed by policy' },
              { ok: false, status: 400 },
            );
      }
      return jsonResponse(prPayload(), { ok: true });
    }) as unknown as typeof fetch);

    await armWith('noFastForward');

    expect(
      patchBodies.map(
        (b) => (b.completionOptions as { mergeStrategy: string }).mergeStrategy,
      ),
    ).toEqual(['noFastForward', 'squash']);
  });

  it('names the requested and attempted strategies when every attempt fails', async () => {
    routeFetch({
      policies: [mergeTypePolicy({ allowSquash: true })],
      patch: () =>
        jsonResponse(
          { message: 'Merge strategy is not alowed by policy' },
          { ok: false, status: 400 },
        ),
    });

    await expect(armWith('noFastForward')).rejects.toThrow(
      /requested noFastForward, tried squash, noFastForward, rebase, rebaseMerge/,
    );
  });

  it('sends exactly one PATCH and no policy lookup when disarming', async () => {
    // A disarmed PR comes back without `autoCompleteSetBy`.
    const patchBodies = routeFetch({
      policies: [],
      patch: () =>
        jsonResponse(prPayload({ autoCompleteSetBy: undefined }), { ok: true }),
    });

    await setPullRequestAutoComplete({
      providerId: 'provider-1',
      projectId: 'project',
      repoId: 'repo',
      pullRequestId: 123,
      enabled: false,
    });

    expect(patchBodies).toEqual([
      { autoCompleteSetBy: { id: '00000000-0000-0000-0000-000000000000' } },
    ]);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) =>
          String(url).includes('/policy/configurations'),
        ),
    ).toHaveLength(0);
  });
});

describe('markPullRequestDraft', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('patches the pull request draft state', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 200 }));

    await expect(
      markPullRequestDraft({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
      }),
    ).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledWith(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/pullrequests/123?api-version=7.0',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ isDraft: true }),
      }),
    );
  });

  it('surfaces Azure DevOps errors', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response('permission denied', { status: 403 }),
    );

    await expect(
      markPullRequestDraft({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
      }),
    ).rejects.toThrow(
      'Failed to mark pull request as draft: permission denied',
    );
  });
});

describe('updatePullRequestTitle', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('patches title without requiring current user to own the PR', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          pullRequestId: 123,
          title: 'Updated PR',
          status: 'active',
          isDraft: false,
          createdBy: {
            id: 'owner-id',
            displayName: 'PR Owner',
            uniqueName: 'owner@example.com',
          },
          creationDate: '2026-01-01T00:00:00Z',
          sourceRefName: 'refs/heads/feature',
          targetRefName: 'refs/heads/main',
        },
        { ok: true },
      ),
    );

    await expect(
      updatePullRequestTitle({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        title: '  Updated PR  ',
      }),
    ).resolves.toMatchObject({ title: 'Updated PR' });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/pullrequests/123?api-version=7.0',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ title: 'Updated PR' }),
      }),
    );
  });
});

describe('getPullRequestFileContent', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('loads base content from PR iteration common commit instead of target branch head', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/pullrequests/123/iterations?')) {
        return jsonResponse(
          {
            count: 1,
            value: [
              {
                id: 7,
                commonRefCommit: { commitId: 'common-commit' },
                sourceRefCommit: { commitId: 'source-commit' },
                targetRefCommit: { commitId: 'target-commit' },
              },
            ],
          },
          { ok: true },
        );
      }

      if (
        url.includes('/items?') &&
        url.includes('versionDescriptor.version=common-commit') &&
        url.includes('versionDescriptor.versionType=commit')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => 'base content',
        } as Response;
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      getPullRequestFileContent({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        filePath: '/src/file.ts',
        version: 'base',
      }),
    ).resolves.toBe('base content');

    const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(urls.some((url) => url.includes('versionType=branch'))).toBe(false);
    expect(urls).toContain(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/items?path=%2Fsrc%2Ffile.ts&versionDescriptor.version=common-commit&versionDescriptor.versionType=commit&api-version=7.0',
    );
  });

  it('loads head content from PR iteration source commit', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/pullrequests/123/iterations?')) {
        return jsonResponse(
          {
            count: 1,
            value: [
              {
                id: 7,
                commonRefCommit: { commitId: 'common-commit' },
                sourceRefCommit: { commitId: 'source-commit' },
                targetRefCommit: { commitId: 'target-commit' },
              },
            ],
          },
          { ok: true },
        );
      }

      if (
        url.includes('/items?') &&
        url.includes('versionDescriptor.version=source-commit') &&
        url.includes('versionDescriptor.versionType=commit')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => 'head content',
        } as Response;
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      getPullRequestFileContent({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        filePath: '/src/file.ts',
        version: 'head',
      }),
    ).resolves.toBe('head content');

    const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(urls).toContain(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/items?path=%2Fsrc%2Ffile.ts&versionDescriptor.version=source-commit&versionDescriptor.versionType=commit&api-version=7.0',
    );
  });

  it('falls back to PR iteration target commit when common commit is absent', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/pullrequests/123/iterations?')) {
        return jsonResponse(
          {
            count: 1,
            value: [
              {
                id: 7,
                sourceRefCommit: { commitId: 'source-commit' },
                targetRefCommit: { commitId: 'target-commit' },
              },
            ],
          },
          { ok: true },
        );
      }

      if (
        url.includes('/items?') &&
        url.includes('versionDescriptor.version=target-commit') &&
        url.includes('versionDescriptor.versionType=commit')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => 'target content',
        } as Response;
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      getPullRequestFileContent({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
        filePath: '/src/file.ts',
        version: 'base',
      }),
    ).resolves.toBe('target content');

    const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(urls).toContain(
      'https://dev.azure.com/org/project/_apis/git/repositories/repo/items?path=%2Fsrc%2Ffile.ts&versionDescriptor.version=target-commit&versionDescriptor.versionType=commit&api-version=7.0',
    );
  });
});

describe('getPullRequestStatuses', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('includes active thread count for active PRs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/threads?')) {
          return jsonResponse(
            {
              count: 2,
              value: [
                {
                  id: 1,
                  status: 'active',
                  isDeleted: false,
                  comments: [
                    {
                      id: 1,
                      content: 'Needs work',
                      commentType: 'text',
                      author: { id: 'user-1', displayName: 'Reviewer' },
                      publishedDate: '2026-01-01T00:00:00Z',
                      lastUpdatedDate: '2026-01-01T00:00:00Z',
                    },
                  ],
                },
                {
                  id: 2,
                  status: 'closed',
                  isDeleted: false,
                  comments: [
                    {
                      id: 2,
                      content: 'Resolved',
                      commentType: 'text',
                      author: { id: 'user-1', displayName: 'Reviewer' },
                      publishedDate: '2026-01-01T00:00:00Z',
                      lastUpdatedDate: '2026-01-01T00:00:00Z',
                    },
                  ],
                },
              ],
            },
            { ok: true },
          );
        }

        return jsonResponse(
          {
            status: 'active',
            isDraft: false,
            mergeStatus: 'succeeded',
            pullRequestId: 123,
            repository: {
              name: 'repo',
              project: { name: 'project' },
            },
            reviewers: [
              {
                id: 'reviewer-1',
                displayName: 'Reviewer',
                uniqueName: 'reviewer@example.com',
                vote: -5,
                isContainer: false,
              },
            ],
          },
          { ok: true },
        );
      }),
    );

    const statuses = await getPullRequestStatuses({
      providerId: 'provider-1',
      linkedPrs: [{ prId: 123, projectId: 'project', repoId: 'repo' }],
      includeActiveThreadCount: true,
    });

    expect(statuses.get('project:repo:123')).toMatchObject({
      status: 'active',
      activeThreadCount: 1,
      resolvedThreadCount: 1,
      isWaitingForAuthor: true,
    });
  });
});

describe('getPullRequestThreads', () => {
  beforeEach(() => {
    findProviderByIdMock.mockResolvedValue({
      tokenId: 'token-1',
      baseUrl: 'https://dev.azure.com/org',
    });
    getDecryptedTokenMock.mockResolvedValue('pat');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('maps thread iteration source commit for original comment code', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/pullrequests/123/threads?')) {
        return jsonResponse(
          {
            count: 1,
            value: [
              {
                id: 9,
                status: 'active',
                isDeleted: false,
                threadContext: {
                  filePath: '/src/file.ts',
                  rightFileStart: { line: 12 },
                  rightFileEnd: { line: 14 },
                },
                pullRequestThreadContext: {
                  iterationContext: {
                    firstComparingIteration: 1,
                    secondComparingIteration: 2,
                  },
                },
                comments: [
                  {
                    id: 1,
                    content: 'Please update this.',
                    commentType: 'text',
                    author: {
                      id: 'user-1',
                      displayName: 'Reviewer',
                      uniqueName: 'reviewer@example.com',
                    },
                    publishedDate: '2026-01-01T00:00:00Z',
                    lastUpdatedDate: '2026-01-01T00:00:00Z',
                  },
                ],
              },
            ],
          },
          { ok: true },
        );
      }

      if (url.includes('/pullrequests/123/iterations?')) {
        return jsonResponse(
          {
            count: 2,
            value: [
              { id: 1, sourceRefCommit: { commitId: 'source-1' } },
              { id: 2, sourceRefCommit: { commitId: 'source-2' } },
            ],
          },
          { ok: true },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      getPullRequestThreads({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
      }),
    ).resolves.toMatchObject([
      {
        threadContext: {
          filePath: '/src/file.ts',
          rightFileStart: { line: 12 },
          rightFileEnd: { line: 14 },
          originalCommitId: 'source-2',
        },
      },
    ]);
  });

  it('excludes deleted comments whose content Azure omits', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(
        {
          count: 2,
          value: [
            {
              id: 9,
              status: 'active',
              isDeleted: false,
              comments: [
                {
                  id: 1,
                  content: 'Keep this comment.',
                  commentType: 'text',
                  isDeleted: false,
                  author: {
                    id: 'user-1',
                    displayName: 'Reviewer',
                    uniqueName: 'reviewer@example.com',
                  },
                  publishedDate: '2026-01-01T00:00:00Z',
                  lastUpdatedDate: '2026-01-01T00:00:00Z',
                },
                {
                  id: 2,
                  commentType: 'text',
                  isDeleted: true,
                  author: {
                    id: 'user-1',
                    displayName: 'Reviewer',
                    uniqueName: 'reviewer@example.com',
                  },
                  publishedDate: '2026-01-01T00:00:00Z',
                  lastUpdatedDate: '2026-01-01T00:00:00Z',
                },
              ],
            },
            {
              id: 10,
              status: 'active',
              isDeleted: false,
              comments: [
                {
                  id: 3,
                  content: 'Deleted content may still be returned.',
                  commentType: 'text',
                  isDeleted: true,
                  author: {
                    id: 'user-1',
                    displayName: 'Reviewer',
                    uniqueName: 'reviewer@example.com',
                  },
                  publishedDate: '2026-01-01T00:00:00Z',
                  lastUpdatedDate: '2026-01-01T00:00:00Z',
                },
              ],
            },
          ],
        },
        { ok: true },
      ),
    );

    await expect(
      getPullRequestThreads({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 9,
        comments: [expect.objectContaining({ id: 1, content: 'Keep this comment.' })],
      }),
    ]);
  });

  it('keeps threads when original iteration lookup fails', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);

      if (url.includes('/pullrequests/123/threads?')) {
        return jsonResponse(
          {
            count: 1,
            value: [
              {
                id: 9,
                status: 'active',
                isDeleted: false,
                threadContext: {
                  filePath: '/src/file.ts',
                  rightFileStart: { line: 12 },
                  rightFileEnd: { line: 14 },
                },
                pullRequestThreadContext: {
                  iterationContext: {
                    firstComparingIteration: 1,
                    secondComparingIteration: 2,
                  },
                },
                comments: [
                  {
                    id: 1,
                    content: 'Please update this.',
                    commentType: 'text',
                    author: {
                      id: 'user-1',
                      displayName: 'Reviewer',
                      uniqueName: 'reviewer@example.com',
                    },
                    publishedDate: '2026-01-01T00:00:00Z',
                    lastUpdatedDate: '2026-01-01T00:00:00Z',
                  },
                ],
              },
            ],
          },
          { ok: true },
        );
      }

      if (url.includes('/pullrequests/123/iterations?')) {
        return jsonResponse({ message: 'nope' }, { ok: false, status: 500 });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      getPullRequestThreads({
        providerId: 'provider-1',
        projectId: 'project',
        repoId: 'repo',
        pullRequestId: 123,
      }),
    ).resolves.toMatchObject([
      {
        id: 9,
        threadContext: {
          filePath: '/src/file.ts',
          rightFileStart: { line: 12 },
          rightFileEnd: { line: 14 },
        },
      },
    ]);
  });
});
