// electron/services/azure-devops-service.ts

import { createHash } from 'crypto';

import type {
  AzureFieldRefName,
  WorkItemFieldMetadata,
  WorkItemFieldType,
  WorkItemFieldValue,
} from '@shared/work-item-field-types';
import {
  CORE_FIELD_METADATA,
  CORE_FIELD_REFNAMES,
  FIELD_ACCEPTANCE_CRITERIA,
  FIELD_ASSIGNED_TO,
  FIELD_DESCRIPTION,
  FIELD_REPRO_STEPS,
  FIELD_STEPS,
  getIdentityField,
  getStringField,
  getTeamProject,
  getWorkItemType,
  normalizeFieldValue,
} from '@shared/work-item-field-types';


import type {
  AzureBuildDefinition,
  AzureBuildDefinitionDetail,
  AzureBuildDetail,
  AzureBuildRun,
  AzureBuildTimeline,
  AzureGitRef,
  AzureRelease,
  AzureReleaseDefinition,
  AzureReleaseDetail,
  YamlPipelineParameter,
} from '@shared/pipeline-types';
import type {
  AzureDevOpsBranchDivergence,
  AzureDevOpsComment,
  AzureDevOpsCommentThread,
  AzureDevOpsCommit,
  AzureDevOpsFileChange,
  AzureDevOpsIdentity,
  AzureDevOpsPullRequest,
  AzureDevOpsPullRequestDetails,
  AzureDevOpsPullRequestTag,
  ReviewerVoteStatus,
} from '@shared/azure-devops-types';
import {
  parseYamlParameters,
  validateYamlFilename,
} from './yaml-pipeline-parser';

import { createDebug, dbg } from '../lib/debug';
import { azureHtmlToMarkdown } from './azure-html-to-markdown';
import { cloneFromUrl } from './git-clone-service';
import { getTaskWorkItemIdsForAzurePr } from '@shared/task-work-item-links';
import { logPrImageEventSync } from '../lib/pr-image-log';
import { parseAzureOrgId } from '@shared/work-activity-utils';
import { ProviderRepository } from '../database/repositories/providers';
import type { Task } from '@shared/types';
import { TokenRepository } from '../database/repositories/tokens';

export { azureHtmlToMarkdown } from './azure-html-to-markdown';
export type {
  AzureDevOpsPullRequest,
  AzureDevOpsPullRequestDetails,
  AzureDevOpsBranchDivergence,
  AzureDevOpsCommit,
  AzureDevOpsFileChange,
  AzureDevOpsCommentThread,
  AzureDevOpsComment,
  AzureDevOpsIdentity,
  AzureDevOpsPullRequestTag,
};

export interface AzureDevOpsOrganization {
  id: string;
  name: string;
  url: string;
}

export interface AzureDevOpsUser {
  id: string;
  displayName: string;
  emailAddress: string;
  identityId?: string; // Org-level identity ID (matches reviewer IDs)
}

export interface AzureDevOpsProject {
  id: string;
  name: string;
  url: string;
}

export interface AzureDevOpsRepo {
  id: string;
  name: string;
  url: string;
  projectId: string;
}

export interface AzureDevOpsOrgDetails {
  projects: Array<{
    project: AzureDevOpsProject;
    repos: AzureDevOpsRepo[];
  }>;
}

export interface LinkedPr {
  prId: number;
  projectId: string; // GUID from vstfs URL
  repoId: string; // GUID from vstfs URL
}

export interface TestStep {
  action: string;
  expectedResult: string;
}

export interface AzureDevOpsWorkItem {
  id: number;
  url: string;
  fields: Record<AzureFieldRefName, WorkItemFieldValue>;
  testSteps?: TestStep[];
  parentId?: number;
  childIds?: number[];
  relatedWorkItemIds?: number[];
  linkedPrs?: LinkedPr[];
  relatedTestCaseIds?: number[];
  attachments?: Array<{ name: string; url: string }>;
  /**
   * Extra refNames Azure refused (F3). Present only when the request had to be
   * retried without the configured extras.
   */
  partialFieldFailure?: AzureFieldRefName[];
}

/**
 * The array returned by the multi-item fetchers, carrying the F3 marker. The
 * marker is also copied onto every item so it survives IPC structured cloning.
 */
export type AzureDevOpsWorkItemList = AzureDevOpsWorkItem[] & {
  partialFieldFailure?: AzureFieldRefName[];
};

/**
 * Longest `fields=` value we will put in a GET URL (F8). Measured in encoded
 * characters rather than refName count, because a count-based cap either fires
 * far too early (the fetch set always carries the 17 core refNames) or lets a
 * few very long custom refNames through. Well under the ~2 KB that proxies and
 * IIS start rejecting, leaving room for the rest of the URL.
 */
export const WORK_ITEM_FIELDS_URL_LIMIT = 1500;

/** Dedupes and drops blanks from a caller-supplied extras list. */
function normalizeExtraFieldRefNames(
  extraFieldRefNames: AzureFieldRefName[] | undefined,
): AzureFieldRefName[] {
  if (!extraFieldRefNames || extraFieldRefNames.length === 0) return [];
  const core = new Set<AzureFieldRefName>(CORE_FIELD_REFNAMES);
  const seen = new Set<AzureFieldRefName>();
  const extras: AzureFieldRefName[] = [];
  for (const refName of extraFieldRefNames) {
    const trimmed = refName?.trim();
    if (!trimmed || core.has(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    extras.push(trimmed);
  }
  return extras;
}

/**
 * `CORE_FIELD_REFNAMES ∪ extraFieldRefNames`, deduped, core first.
 * The display config never *narrows* the fetch set (design `## Data flow`).
 */
export function resolveFieldFetchSet(
  extraFieldRefNames?: AzureFieldRefName[],
): AzureFieldRefName[] {
  return [
    ...CORE_FIELD_REFNAMES,
    ...normalizeExtraFieldRefNames(extraFieldRefNames),
  ];
}

/** Maps a raw Azure `fields` bag onto the refName value model. */
function mapWorkItemFields(
  raw: unknown,
): Record<AzureFieldRefName, WorkItemFieldValue> {
  const mapped: Record<AzureFieldRefName, WorkItemFieldValue> = {};
  if (raw === null || typeof raw !== 'object') return mapped;
  for (const [refName, value] of Object.entries(
    raw as Record<string, unknown>,
  )) {
    mapped[refName] = normalizeFieldValue(value);
  }
  return mapped;
}

/**
 * F3 — decides whether a non-2xx response was caused by the extra refNames we
 * asked for. Returns the offending refNames, or `null` when the failure is
 * unrelated (so the original error still propagates).
 *
 * Azure names the bad field in the message (`TF51005`, `VS402337`); it also
 * rejects `fields` combined with `$expand` on some endpoints, which we treat
 * the same way because the retry drops `fields` entirely.
 */
function detectExtraFieldFailure(
  message: string,
  extras: AzureFieldRefName[],
): AzureFieldRefName[] | null {
  if (extras.length === 0) return null;
  const named = extras.filter((refName) => message.includes(refName));
  if (named.length > 0) return named;
  if (
    /TF51005|VS402337|VS403474|field[^.]{0,60}(does not exist|doesn't exist|not recognized|was not found|cannot be used|is not supported)/i.test(
      message,
    )
  ) {
    return [...extras];
  }
  return null;
}

function markPartialFieldFailure(
  items: AzureDevOpsWorkItem[],
  partialFieldFailure: AzureFieldRefName[] | null,
): AzureDevOpsWorkItemList {
  const list = items as AzureDevOpsWorkItemList;
  if (!partialFieldFailure || partialFieldFailure.length === 0) return list;
  list.partialFieldFailure = partialFieldFailure;
  for (const item of list) item.partialFieldFailure = partialFieldFailure;
  return list;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface WorkItemComment {
  id: number;
  workItemId: number;
  text: string;
  rawText?: string;
  format?: 'html' | 'markdown';
  attachmentBaseUrl?: string;
  createdBy: string;
  createdDate: string;
  reactions?: WorkItemCommentReaction[];
}

export type WorkItemCommentReactionType =
  | 'like' | 'dislike' | 'heart' | 'hooray' | 'smile' | 'confused';

export interface WorkItemCommentReaction {
  type: WorkItemCommentReactionType;
  count: number;
  isCurrentUserEngaged: boolean;
}

export interface AzureDevOpsIteration {
  id: string;
  name: string;
  path: string;
  startDate: string | null;
  finishDate: string | null;
  isCurrent: boolean;
}

export interface AzureDevOpsWorkItemState {
  name: string;
  color?: string;
  category?: string;
}

export interface AzureDevOpsBoardColumn {
  id: string;
  name: string;
  columnType?: string;
  stateMappings: Record<string, string>;
  teamId?: string;
  boardId?: string;
}

type AzureDevOpsBoardConfiguration = {
  columns: AzureDevOpsBoardColumn[];
  columnFieldReferenceName: string;
  doneFieldReferenceName: string;
  teamId: string;
  boardId: string;
};

export interface WorkItemHistoryEntry {
  id: number;
  revisedBy: string;
  revisedDate: string;
  fields: Array<{
    name: string;
    oldValue?: string;
    newValue?: string;
  }>;
}

interface WiqlResponse {
  workItems: Array<{ id: number; url: string }>;
}

interface WorkItemRelation {
  rel: string;
  url: string;
  attributes: {
    name?: string;
    isLocked?: boolean;
  };
}

function extractWorkItemAttachments(
  relations?: WorkItemRelation[],
): Array<{ name: string; url: string }> {
  if (!relations) return [];
  return relations
    .filter((relation) => relation.rel === 'AttachedFile')
    .map((relation) => {
      let name = relation.attributes.name?.trim() ?? '';
      if (!name) {
        try {
          name = new URL(relation.url).searchParams.get('fileName') ?? '';
        } catch {
          // Keep the safe fallback below for malformed provider URLs.
        }
      }
      return {
        name: name || 'Untitled attachment',
        url: relation.url,
      };
    });
}

interface WorkItemsBatchResponse {
  count: number;
  value: Array<{
    id: number;
    url: string;
    fields: Record<string, unknown>;
    relations?: WorkItemRelation[];
  }>;
}

interface AzureDevOpsTeamResponse {
  value?: Array<{ id: string; name: string }>;
}

interface AzureDevOpsBoardsResponse {
  value?: Array<{
    id: string;
    name: string;
    columns?: AzureDevOpsBoardColumn[];
  }>;
}

interface AzureDevOpsBoardResponse {
  id: string;
  name: string;
  columns?: AzureDevOpsBoardColumn[];
  fields?: {
    columnField?: { referenceName?: string };
    doneField?: { referenceName?: string };
  };
}

interface WorkItemUpdateRelation {
  rel?: string;
  url?: string;
  attributes?: {
    name?: string;
    comment?: string;
  };
}

interface WorkItemUpdateResponse {
  count?: number;
  value?: Array<{
    id: number;
    revisedBy?: { displayName?: string };
    revisedDate?: string;
    fields?: Record<
      string,
      {
        oldValue?: unknown;
        newValue?: unknown;
      }
    >;
    relations?: {
      added?: WorkItemUpdateRelation[];
      removed?: WorkItemUpdateRelation[];
      updated?: Array<{
        oldValue?: WorkItemUpdateRelation;
        newValue?: WorkItemUpdateRelation;
      }>;
    };
  }>;
}

interface ProfileResponse {
  id: string;
  displayName: string;
  emailAddress: string;
}

interface IdentitiesResponse {
  value?: Array<{
    id?: string;
    providerDisplayName?: string;
    isActive?: boolean;
    properties?: {
      Account?: { $value?: string };
      Mail?: { $value?: string };
    };
  }>;
}

interface GraphUsersResponse {
  value?: Array<{
    descriptor?: string;
    displayName?: string;
    principalName?: string;
    mailAddress?: string;
    isDeletedInOrigin?: boolean;
  }>;
}

interface GraphStorageKeyResponse {
  value?: string;
}

function maskEmail(emailAddress: string): string {
  const [name, domain] = emailAddress.split('@');
  if (!name || !domain) return '<unknown>';
  return `${name.slice(0, 2)}***@${domain}`;
}

interface AccountsResponse {
  count: number;
  value: Array<{
    accountId: string;
    accountName: string;
    accountUri: string;
  }>;
}

interface ProjectsResponse {
  count: number;
  value: Array<{
    id: string;
    name: string;
    url: string;
  }>;
}

interface ReposResponse {
  count: number;
  value: Array<{
    id: string;
    name: string;
    webUrl: string;
    project: {
      id: string;
    };
  }>;
}

export function createAuthHeader(token: string): string {
  return `Basic ${Buffer.from(`:${token}`).toString('base64')}`;
}

// Internal function that uses raw token
async function getOrganizationsWithToken(
  token: string,
): Promise<AzureDevOpsOrganization[]> {
  // Step 1: Get the user's member ID from profile
  const profileResponse = await fetch(
    'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.0',
    {
      headers: {
        Authorization: createAuthHeader(token),
      },
    },
  );

  if (!profileResponse.ok) {
    const error = await profileResponse.text();
    throw new Error(`Failed to authenticate with Azure DevOps: ${error}`);
  }

  const profile: ProfileResponse = await profileResponse.json();

  // Step 2: Get the list of organizations
  const accountsResponse = await fetch(
    `https://app.vssps.visualstudio.com/_apis/accounts?memberId=${profile.id}&api-version=7.0`,
    {
      headers: {
        Authorization: createAuthHeader(token),
      },
    },
  );

  if (!accountsResponse.ok) {
    const error = await accountsResponse.text();
    throw new Error(`Failed to fetch organizations: ${error}`);
  }

  const accounts: AccountsResponse = await accountsResponse.json();

  return accounts.value.map((account) => ({
    id: account.accountId,
    name: account.accountName,
    url: `https://dev.azure.com/${account.accountName}`,
  }));
}

// Get organizations using a tokenId (looks up decrypted token internally)
export async function getOrganizationsByTokenId(
  tokenId: string,
): Promise<AzureDevOpsOrganization[]> {
  const token = await TokenRepository.getDecryptedToken(tokenId);
  if (!token) {
    throw new Error(`Token not found: ${tokenId}`);
  }
  return getOrganizationsWithToken(token);
}

// Validate token and get organizations (for initial token creation)
export async function validateTokenAndGetOrganizations(
  token: string,
): Promise<AzureDevOpsOrganization[]> {
  return getOrganizationsWithToken(token);
}

// Get PAT expiration date from Azure DevOps API
export async function getTokenExpiration(
  tokenId: string,
): Promise<string | null> {
  const token = await TokenRepository.getDecryptedToken(tokenId);
  if (!token) {
    throw new Error(`Token not found: ${tokenId}`);
  }

  try {
    // First get organizations to find one we can query
    const orgs = await getOrganizationsWithToken(token);
    if (orgs.length === 0) {
      return null;
    }

    const orgName = orgs[0].name;

    // Query PAT lifecycle API
    const response = await fetch(
      `https://vssps.dev.azure.com/${orgName}/_apis/tokens/pats?api-version=7.1-preview.1`,
      {
        headers: {
          Authorization: createAuthHeader(token),
        },
      },
    );

    if (!response.ok) {
      // API might not be accessible with this token's scopes
      return null;
    }

    const data = await response.json();

    // Find the current token in the list (compare by checking auth works)
    // The API returns PATs but doesn't identify which one we're using
    // Best effort: return the earliest expiring non-expired token
    const pats = data.patTokens || [];
    const now = new Date();

    const validPats = pats
      .filter((pat: { validTo: string }) => new Date(pat.validTo) > now)
      .sort(
        (a: { validTo: string }, b: { validTo: string }) =>
          new Date(a.validTo).getTime() - new Date(b.validTo).getTime(),
      );

    if (validPats.length > 0) {
      return validPats[0].validTo;
    }

    return null;
  } catch {
    // If anything fails, return null (user can set manually)
    return null;
  }
}

/**
 * Parse Azure DevOps TCM Steps XML into structured test steps.
 * Each step has two parameterizedString elements (action + expected result)
 * containing HTML content, which is converted to Markdown.
 */
function parseTestSteps(stepsXml: string): TestStep[] {
  const stepRegex =
    /<step[^>]*>[\s\S]*?<parameterizedString[^>]*>([\s\S]*?)<\/parameterizedString>(?:[\s\S]*?<parameterizedString[^>]*>([\s\S]*?)<\/parameterizedString>)?[\s\S]*?<\/step>/gi;
  const steps: TestStep[] = [];
  let match;
  while ((match = stepRegex.exec(stepsXml)) !== null) {
    steps.push({
      action: azureHtmlToMarkdown(match[1] || ''),
      expectedResult: azureHtmlToMarkdown(match[2] || ''),
    });
  }
  return steps;
}

/** Escape single quotes for WIQL query string interpolation. */
function escapeWiql(value: string): string {
  return value.replace(/'/g, "''");
}

export function buildIterationPathsCondition(iterationPaths: string[]) {
  const paths = [...new Set(iterationPaths.map((path) => path.trim()).filter(Boolean))];
  if (paths.length === 0) {
    throw new Error('At least one iteration path is required');
  }
  return `[System.IterationPath] IN (${paths
    .map((path) => `'${escapeWiql(path)}'`)
    .join(', ')})`;
}

/** Extract parent work item ID from a work item's relations array. */
function extractParentId(relations?: WorkItemRelation[]): number | undefined {
  if (!relations) return undefined;
  const parentRelation = relations.find(
    (r) => r.rel === 'System.LinkTypes.Hierarchy-Reverse',
  );
  if (!parentRelation) return undefined;
  const match = parentRelation.url.match(/\/workItems\/(\d+)$/i);
  return match ? parseInt(match[1], 10) : undefined;
}

function extractWorkItemRelationIds(
  relations: WorkItemRelation[] | undefined,
  rel: string,
): number[] {
  if (!relations) return [];
  return relations
    .filter((r) => r.rel === rel)
    .map((r) => r.url.match(/\/workItems\/(\d+)$/i)?.[1])
    .filter((id): id is string => !!id)
    .map((id) => parseInt(id, 10));
}

function extractChildIds(relations?: WorkItemRelation[]): number[] {
  return extractWorkItemRelationIds(relations, 'System.LinkTypes.Hierarchy-Forward');
}

function extractRelatedWorkItemIds(relations?: WorkItemRelation[]): number[] {
  return extractWorkItemRelationIds(relations, 'System.LinkTypes.Related');
}

/**
 * Extract linked Pull Request IDs from a work item's relations array.
 * PR artifact links use rel "ArtifactLink" with URL format:
 *   vstfs:///Git/PullRequestId/{projectGuid}%2F{repoGuid}%2F{prId}
 */
function extractLinkedPrs(relations?: WorkItemRelation[]): LinkedPr[] {
  if (!relations) {
    return [];
  }
  const artifactLinks = relations.filter((r) => r.rel === 'ArtifactLink');
  const prs: LinkedPr[] = [];
  for (const r of artifactLinks) {
    // Match vstfs:///Git/PullRequestId/{projectGuid}%2F{repoGuid}%2F{prId}
    // Handles both %2F-encoded and plain / separators
    const match = r.url.match(
      /vstfs:\/\/\/Git\/PullRequestId\/([^%/]+)(?:%2F|\/)([^%/]+)(?:%2F|\/)(\d+)/i,
    );
    if (match) {
      prs.push({
        projectId: match[1],
        repoId: match[2],
        prId: parseInt(match[3], 10),
      });
    }
  }
  return prs;
}

/** Extract linked test case IDs from a work item's relations array.
 * Test case links use rel "Microsoft.VSTS.Common.TestedBy-Forward" (work item → test case)
 * and "Microsoft.VSTS.Common.TestedBy-Reverse" (test case → work item).
 */
function extractLinkedTestCaseIds(relations?: WorkItemRelation[]): number[] {
  if (!relations) return [];
  const testRelations = relations.filter(
    (r) =>
      r.rel === 'Microsoft.VSTS.Common.TestedBy-Forward' ||
      r.rel === 'Microsoft.VSTS.Common.TestedBy-Reverse',
  );
  const ids: number[] = [];
  for (const r of testRelations) {
    const match = r.url.match(/\/workItems\/(\d+)$/i);
    if (match) {
      ids.push(parseInt(match[1], 10));
    }
  }
  return ids;
}

/**
 * Fetch PR statuses using project-scoped API (more reliable than org-level).
 * Each LinkedPr carries the project and repo GUIDs extracted from the vstfs URL.
 * Returns a map of PR ID → status metadata.
 */
type PullRequestStatusMetadata = {
  status: 'active' | 'completed' | 'abandoned';
  url: string;
  isDraft: boolean;
  activeThreadCount?: number;
  resolvedThreadCount?: number;
  mergeStatus?: 'succeeded' | 'conflicts' | 'failure' | 'notSet';
  approvedBy: Array<{
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
  }>;
  isWaitingForAuthor?: boolean;
};

export async function getPullRequestStatuses(params: {
  providerId: string;
  linkedPrs: LinkedPr[];
  includeActiveThreadCount?: boolean;
}): Promise<Map<string, PullRequestStatusMetadata>> {
  if (params.linkedPrs.length === 0) return new Map();
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const results = new Map<string, PullRequestStatusMetadata>();

  // Fetch in chunks to avoid too many concurrent requests
  for (let i = 0; i < params.linkedPrs.length; i += 10) {
    const chunk = params.linkedPrs.slice(i, i + 10);
    await Promise.all(
      chunk.map(async (linkedPr) => {
        try {
          // Use project-scoped API with GUIDs extracted from the vstfs artifact link
          const apiUrl = `https://dev.azure.com/${orgName}/${linkedPr.projectId}/_apis/git/repositories/${linkedPr.repoId}/pullrequests/${linkedPr.prId}?api-version=7.0`;
          const response = await fetch(apiUrl, {
            headers: { Authorization: authHeader },
          });
          if (!response.ok) {
            dbg.azure(
              'getPullRequestStatuses: failed PR#%d → %d %s',
              linkedPr.prId,
              response.status,
              response.statusText,
            );
            return;
          }
          const pr: {
            status: string;
            isDraft?: boolean;
            mergeStatus?: string;
            repository?: { project?: { name?: string }; name?: string };
            pullRequestId: number;
            reviewers?: PullRequestResponse['reviewers'];
          } = await response.json();
          const projectName = pr.repository?.project?.name ?? '';
          const repoName = pr.repository?.name ?? '';
          const url =
            projectName && repoName
              ? `https://dev.azure.com/${orgName}/${encodeURIComponent(projectName)}/_git/${encodeURIComponent(repoName)}/pullrequest/${linkedPr.prId}`
              : '';
          const mappedStatus = mapPrStatus(pr.status);
          let activeThreadCount: number | undefined;
          let resolvedThreadCount: number | undefined;
          if (mappedStatus === 'active' && params.includeActiveThreadCount) {
            try {
              const threads = await getPullRequestThreads({
                providerId: params.providerId,
                projectId: linkedPr.projectId,
                repoId: linkedPr.repoId,
                pullRequestId: linkedPr.prId,
              });
              const counts = getPullRequestThreadCounts(threads);
              activeThreadCount = counts.active;
              resolvedThreadCount = counts.resolved;
            } catch (err) {
              dbg.azure(
                'getPullRequestStatuses: failed threads for PR#%d: %O',
                linkedPr.prId,
                err,
              );
            }
          }
          results.set(
            `${linkedPr.projectId}:${linkedPr.repoId}:${linkedPr.prId}`,
            {
              status: mappedStatus,
              url,
              isDraft: !!pr.isDraft,
              activeThreadCount,
              resolvedThreadCount,
              mergeStatus:
                pr.mergeStatus as PullRequestStatusMetadata['mergeStatus'],
              approvedBy: (pr.reviewers ?? [])
                .filter(
                  (r) =>
                    !r.isContainer &&
                    (mapVoteToStatus(r.vote) === 'approved' ||
                      mapVoteToStatus(r.vote) === 'approved-with-suggestions'),
                )
                .map((r) => ({
                  displayName: r.displayName,
                  uniqueName: r.uniqueName,
                  imageUrl: r.imageUrl,
                })),
              isWaitingForAuthor: (pr.reviewers ?? []).some(
                (r) => !r.isContainer && mapVoteToStatus(r.vote) === 'waiting',
              ),
            },
          );
        } catch (err) {
          dbg.azure(
            'getPullRequestStatuses: exception fetching PR#%d: %O',
            linkedPr.prId,
            err,
          );
        }
      }),
    );
  }

  return results;
}

export async function queryWorkItems(params: {
  providerId: string;
  projectId: string;
  projectName: string;
  filters: {
    states?: string[];
    workItemTypes?: string[];
    excludeWorkItemTypes?: string[];
    searchText?: string;
    iterationPath?: string;
    iterationPaths?: string[];
    assignedTo?: string;
  };
  extraFieldRefNames?: AzureFieldRefName[];
}): Promise<AzureDevOpsWorkItem[]> {
  const provider = await ProviderRepository.findById(params.providerId);
  if (!provider) {
    throw new Error(`Provider not found: ${params.providerId}`);
  }
  if (!provider.tokenId) {
    throw new Error(`Provider has no associated token: ${params.providerId}`);
  }

  const token = await TokenRepository.getDecryptedToken(provider.tokenId);
  if (!token) {
    throw new Error(`Token not found for provider: ${params.providerId}`);
  }

  // Extract org name from baseUrl
  const orgName = provider.baseUrl.split('/').pop();
  if (!orgName) {
    throw new Error(`Invalid provider baseUrl: ${provider.baseUrl}`);
  }

  const authHeader = createAuthHeader(token);

  // Build WIQL query conditions
  // Note: [System.TeamProject] requires the project name, not the GUID
  const conditions: string[] = [
    `[System.TeamProject] = '${escapeWiql(params.projectName)}'`,
  ];

  if (params.filters.states && params.filters.states.length > 0) {
    const statesList = params.filters.states
      .map((s) => `'${escapeWiql(s)}'`)
      .join(', ');
    conditions.push(`[System.State] IN (${statesList})`);
  }

  if (params.filters.workItemTypes && params.filters.workItemTypes.length > 0) {
    const typesList = params.filters.workItemTypes
      .map((t) => `'${escapeWiql(t)}'`)
      .join(', ');
    conditions.push(`[System.WorkItemType] IN (${typesList})`);
  }

  // Exclude specific work item types
  if (
    params.filters.excludeWorkItemTypes &&
    params.filters.excludeWorkItemTypes.length > 0
  ) {
    for (const excludeType of params.filters.excludeWorkItemTypes) {
      conditions.push(`[System.WorkItemType] <> '${escapeWiql(excludeType)}'`);
    }
  }

  // Add search text filter - search ID (exact match) OR title (contains)
  if (params.filters.searchText && params.filters.searchText.trim()) {
    const searchText = params.filters.searchText.trim();
    const escapedSearch = escapeWiql(searchText);

    // System.Id is an integer field, so we can only do exact match on it
    // If search text is numeric, search both ID (exact) and title; otherwise just title
    if (/^\d+$/.test(searchText)) {
      conditions.push(
        `([System.Id] = ${searchText} OR [System.Title] Contains '${escapedSearch}')`,
      );
    } else {
      conditions.push(`[System.Title] Contains '${escapedSearch}'`);
    }
  }

  // Filter by iteration path
  if (params.filters.iterationPaths?.length) {
    conditions.push(buildIterationPathsCondition(params.filters.iterationPaths));
  } else if (params.filters.iterationPath) {
    conditions.push(
      `[System.IterationPath] = '${escapeWiql(params.filters.iterationPath)}'`,
    );
  }

  if (params.filters.assignedTo?.trim()) {
    conditions.push(
      `[System.AssignedTo] CONTAINS '${escapeWiql(params.filters.assignedTo.trim())}'`,
    );
  }

  const wiqlQuery = `SELECT [System.Id] FROM WorkItems WHERE ${conditions.join(' AND ')} ORDER BY [System.ChangedDate] DESC`;

  // POST WIQL query - use projectName in URL path (Azure DevOps requires name, not GUID)
  const wiqlResponse = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/wiql?api-version=7.0`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: wiqlQuery }),
    },
  );

  if (!wiqlResponse.ok) {
    const error = await wiqlResponse.text();
    throw new Error(`Failed to query work items: ${error}`);
  }

  const wiqlData: WiqlResponse = await wiqlResponse.json();

  if (wiqlData.workItems.length === 0) {
    return [];
  }

  const ids = wiqlData.workItems.map((wi) => wi.id);
  // F8 — a long `fields=` list would bloat a GET URL, so the details fetch is
  // routed through the POST `workitemsbatch` path. `getWorkItemsByIds` already
  // uses that path unconditionally, which covers both sides of
  // `WORK_ITEM_FIELDS_URL_LIMIT`.
  return getWorkItemsByIds({
    providerId: params.providerId,
    projectName: params.projectName,
    workItemIds: ids,
    extraFieldRefNames: params.extraFieldRefNames,
  });
}

/**
 * True when an owner record carries no real display name — its display name is
 * just the unique name (email) again, which cannot disambiguate anything.
 */
function isDegenerateOwner(owner: { displayName: string; value: string }): boolean {
  return owner.displayName.toLocaleLowerCase() === owner.value.toLocaleLowerCase();
}

export async function queryWorkItemOwners(params: {
  providerId: string;
  projectName: string;
}): Promise<Array<{ displayName: string; value: string }>> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const projectName = escapeWiql(params.projectName);
  const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${projectName}' AND [System.AssignedTo] <> '' AND [System.WorkItemType] <> 'Test Suite' AND [System.WorkItemType] <> 'Test Plan'`;
  const wiqlResponse = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/wiql?api-version=7.0`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
    },
  );
  if (!wiqlResponse.ok) {
    const error = await wiqlResponse.text();
    throw new Error(`Failed to query work item owners: ${error}`);
  }

  const wiqlData: WiqlResponse = await wiqlResponse.json();
  const ids = wiqlData.workItems.map((workItem) => workItem.id);
  const chunks: number[][] = [];
  for (let index = 0; index < ids.length; index += 200) {
    chunks.push(ids.slice(index, index + 200));
  }
  const ownersByKey = new Map<
    string,
    { displayName: string; value: string }
  >();
  for (let index = 0; index < chunks.length; index += 4) {
    const batches = await Promise.all(
      chunks.slice(index, index + 4).map(async (chunk) => {
        const response = await fetch(
          `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workitemsbatch?api-version=7.0`,
          {
            method: 'POST',
            headers: {
              Authorization: authHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              ids: chunk,
              fields: [FIELD_ASSIGNED_TO],
              errorPolicy: 'Omit',
            }),
          },
        );
        if (!response.ok) {
          const error = await response.text();
          throw new Error(`Failed to fetch work item owners: ${error}`);
        }
        return (await response.json()) as WorkItemsBatchResponse;
      }),
    );
    for (const item of batches.flatMap((batch) => batch.value)) {
      const identity = getIdentityField(
        { fields: mapWorkItemFields(item.fields) },
        FIELD_ASSIGNED_TO,
      );
      const displayName = identity?.displayName.trim();
      const value = identity?.uniqueName?.trim() || displayName;
      if (!displayName || !value) continue;
      const key = value.toLocaleLowerCase();
      const existing = ownersByKey.get(key);
      // An address can carry several Azure identities — typically a stale one
      // whose display name *is* the address, plus the real user. Only a record
      // with a distinct display name can be written back as the unambiguous
      // `Display Name <unique>` form, so upgrade to it rather than keeping
      // whichever identity the parallel batch scan happened to see first.
      if (existing && !isDegenerateOwner(existing)) continue;
      if (existing && isDegenerateOwner({ displayName, value })) continue;
      ownersByKey.set(key, { displayName, value });
    }
  }
  return [...ownersByKey.values()].sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );
}

export async function queryAssignedWorkItems(params: {
  providerId: string;
  projectName: string;
}): Promise<AzureDevOpsWorkItem[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const conditions: string[] = [
    `[System.TeamProject] = '${escapeWiql(params.projectName)}'`,
    `[System.AssignedTo] = @Me`,
    `[System.State] IN ('New', 'Active')`,
    `[System.WorkItemType] <> 'Test Suite'`,
    `[System.WorkItemType] <> 'Test Plan'`,
  ];

  const wiqlQuery = `SELECT [System.Id] FROM WorkItems WHERE ${conditions.join(' AND ')} ORDER BY [System.ChangedDate] DESC`;

  const wiqlResponse = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/wiql?api-version=7.0&$top=50`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: wiqlQuery }),
    },
  );

  if (!wiqlResponse.ok) {
    const error = await wiqlResponse.text();
    throw new Error(`Failed to query assigned work items: ${error}`);
  }

  const wiqlData: WiqlResponse = await wiqlResponse.json();

  if (wiqlData.workItems.length === 0) {
    return [];
  }

  const ids = wiqlData.workItems.map((wi) => wi.id);
  const batchResponse = await fetch(
    `https://dev.azure.com/${orgName}/_apis/wit/workitems?ids=${ids.join(',')}&$expand=relations&api-version=7.0`,
    {
      headers: { Authorization: authHeader },
    },
  );

  if (!batchResponse.ok) {
    const error = await batchResponse.text();
    throw new Error(`Failed to fetch assigned work item details: ${error}`);
  }

  const batchData: WorkItemsBatchResponse = await batchResponse.json();

  return batchData.value.map((wi) => ({
    id: wi.id,
    url: `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_workitems/edit/${wi.id}`,
    fields: mapWorkItemFields(wi.fields),
    parentId: extractParentId(wi.relations),
    childIds: extractChildIds(wi.relations),
    relatedWorkItemIds: extractRelatedWorkItemIds(wi.relations),
    linkedPrs: extractLinkedPrs(wi.relations),
    relatedTestCaseIds: extractLinkedTestCaseIds(wi.relations),
    attachments: extractWorkItemAttachments(wi.relations),
  }));
}

/** Azure `FieldType` → our `WorkItemFieldType`. Unknown types degrade to text. */
function toWorkItemFieldType(raw: unknown): WorkItemFieldType | null {
  if (typeof raw !== 'string') return null;
  switch (raw.toLowerCase()) {
    case 'string':
      return 'string';
    case 'plaintext':
      return 'plainText';
    case 'html':
    case 'history':
      return 'html';
    case 'integer':
    case 'picklistinteger':
      return 'integer';
    case 'double':
    case 'picklistdouble':
      return 'double';
    case 'datetime':
      return 'dateTime';
    case 'boolean':
      return 'boolean';
    case 'identity':
      return 'identity';
    case 'treepath':
      return 'treePath';
    case 'pickliststring':
      return 'picklistString';
    case 'guid':
      return 'string';
    default:
      return null;
  }
}

interface AzureWorkItemTypeFieldResponse {
  value?: Array<{
    referenceName?: string;
    name?: string;
    type?: string;
    readOnly?: boolean;
    alwaysRequired?: boolean;
  }>;
}

/**
 * Fetches and merges the Azure field metadata for every work item type in a
 * project. Deduped by refName; `validWorkItemTypes` is the union of the types
 * the field appeared under.
 */
export async function getWorkItemTypeFields(params: {
  providerId: string;
  azureProjectId: string;
}): Promise<WorkItemFieldMetadata[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const projectSegment = encodeURIComponent(params.azureProjectId);
  const baseUrl = `https://dev.azure.com/${orgName}/${projectSegment}/_apis/wit/workitemtypes`;

  const typesResponse = await fetch(`${baseUrl}?api-version=7.0`, {
    headers: { Authorization: authHeader },
  });
  if (!typesResponse.ok) {
    const error = await typesResponse.text();
    throw new Error(`Failed to fetch work item types: ${error}`);
  }
  const typesData: { value?: Array<{ name?: string }> } =
    await typesResponse.json();
  const typeNames = (typesData.value ?? [])
    .map((entry) => entry.name)
    .filter((name): name is string => Boolean(name));

  const perType = await Promise.all(
    typeNames.map(async (typeName) => {
      const response = await fetch(
        `${baseUrl}/${encodeURIComponent(typeName)}/fields?api-version=7.0`,
        { headers: { Authorization: authHeader } },
      );
      if (!response.ok) {
        const error = await response.text();
        throw new Error(
          `Failed to fetch fields for work item type ${typeName}: ${error}`,
        );
      }
      const data: AzureWorkItemTypeFieldResponse = await response.json();
      return { typeName, fields: data.value ?? [] };
    }),
  );

  const merged = new Map<AzureFieldRefName, WorkItemFieldMetadata>();
  for (const { typeName, fields } of perType) {
    for (const field of fields) {
      const refName = field.referenceName;
      if (!refName) continue;
      const existing = merged.get(refName);
      if (existing) {
        if (!existing.validWorkItemTypes.includes(typeName)) {
          existing.validWorkItemTypes.push(typeName);
        }
        continue;
      }
      const builtIn = CORE_FIELD_METADATA[refName];
      merged.set(refName, {
        refName,
        name: field.name ?? builtIn?.name ?? refName,
        type: toWorkItemFieldType(field.type) ?? builtIn?.type ?? 'string',
        readOnly: field.readOnly ?? builtIn?.readOnly ?? false,
        validWorkItemTypes: [typeName],
      });
    }
  }

  return [...merged.values()];
}

export async function getWorkItemById(params: {
  providerId: string;
  workItemId: number;
  extraFieldRefNames?: AzureFieldRefName[];
}): Promise<AzureDevOpsWorkItem | null> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const extras = normalizeExtraFieldRefNames(params.extraFieldRefNames);
  const fetchSet = resolveFieldFetchSet(extras);

  const requestOnce = async (
    fields: AzureFieldRefName[] | null,
  ): Promise<
    | { ok: true; body: unknown }
    | { ok: false; error: string; status: number }
  > => {
    // `fields=` is only sent when the project actually configured extras: the
    // default payload already contains every field, so narrowing it buys
    // nothing and Azure rejects `fields` combined with `$expand` on some
    // endpoints (recovered from by the retry below).
    const fieldsParam = fields
      ? `&fields=${fields.map((refName) => encodeURIComponent(refName)).join(',')}`
      : '';
    const response = await fetch(
      `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?$expand=relations${fieldsParam}&api-version=7.0`,
      {
        headers: { Authorization: authHeader },
      },
    );
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: await response.text(),
      };
    }
    return { ok: true, body: await response.json() };
  };

  let partialFieldFailure: AzureFieldRefName[] | null = null;
  // F8 on the single-item GET: `fields=` rides in the URL here, and a config
  // may reference far more refNames than a URL should carry (the guard caps
  // each list, not the union across detail + board + every type override).
  // Dropping the param is lossless — the default payload contains every field
  // — whereas an over-long URL 400s with a body that names no refName, so the
  // retry below could not recover it.
  const fieldsFitInUrl =
    fetchSet.map((refName) => encodeURIComponent(refName)).join(',').length <=
    WORK_ITEM_FIELDS_URL_LIMIT;
  let result = await requestOnce(
    extras.length > 0 && fieldsFitInUrl ? fetchSet : null,
  );
  if (
    !result.ok &&
    result.status !== 404 &&
    extras.length > 0 &&
    fieldsFitInUrl
  ) {
    const offending = detectExtraFieldFailure(result.error, extras);
    if (offending) {
      console.error(
        '[azure] work item field request rejected, retrying without configured extras:',
        offending,
      );
      partialFieldFailure = offending;
      result = await requestOnce(null);
    }
  }

  if (!result.ok) {
    if (result.status === 404) return null;
    throw new Error(
      `Failed to fetch work item ${params.workItemId}: ${result.error}`,
    );
  }

  const wi = result.body as {
    id: number;
    fields?: Record<string, unknown>;
    relations?: WorkItemRelation[];
    _links?: { html?: { href?: string } };
  };
  const fields = mapWorkItemFields(wi.fields);
  const holder = { fields };

  if (
    !getStringField(holder, FIELD_DESCRIPTION) &&
    !getStringField(holder, FIELD_ACCEPTANCE_CRITERIA) &&
    !getStringField(holder, FIELD_REPRO_STEPS)
  ) {
    const contentFields = Object.entries(wi.fields ?? {})
      .filter(([name]) =>
        /(description|criteria|content|detail|repro|step)/i.test(name),
      )
      .map(([name, value]) => ({
        name,
        type: Array.isArray(value) ? 'array' : typeof value,
        length: typeof value === 'string' ? value.length : undefined,
      }));
    dbg.azure(
      'Work item %d has no mapped content fields; candidates=%o',
      wi.id,
      contentFields,
    );
  }

  const item: AzureDevOpsWorkItem = {
    id: wi.id,
    url:
      wi._links?.html?.href ??
      `https://dev.azure.com/${orgName}/_workitems/edit/${wi.id}`,
    fields,
    parentId: extractParentId(wi.relations),
    childIds: extractChildIds(wi.relations),
    relatedWorkItemIds: extractRelatedWorkItemIds(wi.relations),
    linkedPrs: extractLinkedPrs(wi.relations),
    relatedTestCaseIds: extractLinkedTestCaseIds(wi.relations),
    attachments: extractWorkItemAttachments(wi.relations),
  };
  if (partialFieldFailure) item.partialFieldFailure = partialFieldFailure;
  return item;
}

export async function getWorkItemsByIds(params: {
  providerId: string;
  projectName: string;
  workItemIds: number[];
  extraFieldRefNames?: AzureFieldRefName[];
}): Promise<AzureDevOpsWorkItem[]> {
  const ids = [...new Set(params.workItemIds)];
  if (ids.length === 0) return [];

  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const extras = normalizeExtraFieldRefNames(params.extraFieldRefNames);
  const fetchSet = resolveFieldFetchSet(extras);
  const chunks: number[][] = [];
  for (let index = 0; index < ids.length; index += 200) {
    chunks.push(ids.slice(index, index + 200));
  }

  // F8 — this POST body carries the refName list, so a long fetch set never
  // bloats a URL regardless of `WORK_ITEM_FIELDS_URL_LIMIT`.
  const runBatches = async (
    fields: AzureFieldRefName[] | null,
  ): Promise<WorkItemsBatchResponse[]> => {
    const results = new Array<WorkItemsBatchResponse>(chunks.length);
    const controller = new AbortController();
    let firstError: unknown = null;
    let failureClaimed = false;
    let stopped = false;
    let nextChunkIndex = 0;
    const workers = Array.from(
      { length: Math.min(4, chunks.length) },
      async () => {
        while (!stopped && nextChunkIndex < chunks.length) {
          const chunkIndex = nextChunkIndex++;
          const chunk = chunks[chunkIndex];
          try {
            const response = await fetch(
              `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workitemsbatch?api-version=7.0`,
              {
                method: 'POST',
                headers: {
                  Authorization: authHeader,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  ids: chunk,
                  ...(fields ? { fields } : {}),
                  $expand: 'Relations',
                  errorPolicy: 'Omit',
                }),
                signal: controller.signal,
              },
            );
            if (!response.ok) {
              if (failureClaimed) return;
              failureClaimed = true;
              stopped = true;
              const error = await response.text();
              firstError = new Error(
                `Failed to batch-fetch work items for ${params.projectName}: ${error}`,
              );
              controller.abort();
              return;
            }
            results[chunkIndex] =
              (await response.json()) as WorkItemsBatchResponse;
          } catch (error) {
            if (!failureClaimed) {
              failureClaimed = true;
              stopped = true;
              firstError = error;
              controller.abort();
            }
            return;
          }
        }
      },
    );
    await Promise.allSettled(workers);
    if (firstError !== null) throw firstError;
    return results;
  };

  // `fields` is only sent when the project configured extras — the default
  // payload already contains every field.
  let partialFieldFailure: AzureFieldRefName[] | null = null;
  let results: WorkItemsBatchResponse[];
  try {
    results = await runBatches(extras.length > 0 ? fetchSet : null);
  } catch (error) {
    const offending = detectExtraFieldFailure(errorMessage(error), extras);
    if (!offending) throw error;
    console.error(
      '[azure] work item batch rejected, retrying without configured extras:',
      offending,
    );
    partialFieldFailure = offending;
    results = await runBatches(null);
  }

  const items = results.flatMap((result) =>
    result.value.map((wi) => ({
      id: wi.id,
      url: `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_workitems/edit/${wi.id}`,
      fields: mapWorkItemFields(wi.fields),
      parentId: extractParentId(wi.relations),
      childIds: extractChildIds(wi.relations),
      relatedWorkItemIds: extractRelatedWorkItemIds(wi.relations),
      linkedPrs: extractLinkedPrs(wi.relations),
      relatedTestCaseIds: extractLinkedTestCaseIds(wi.relations),
      attachments: extractWorkItemAttachments(wi.relations),
    })),
  );
  const itemById = new Map(items.map((item) => [item.id, item]));
  const ordered = ids.flatMap((id) => {
    const item = itemById.get(id);
    return item ? [item] : [];
  });
  return markPartialFieldFailure(ordered, partialFieldFailure);
}

export async function getWorkItemStates(params: {
  providerId: string;
  projectName: string;
  workItemType: string;
}): Promise<AzureDevOpsWorkItemState[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const response = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workitemtypes/${encodeURIComponent(params.workItemType)}/states?api-version=7.1`,
    {
      headers: { Authorization: authHeader },
    },
  );

  if (!response.ok) {
    const error = await response.text();
    throw new Error(
      `Failed to fetch states for work item type ${params.workItemType}: ${error}`,
    );
  }

  const data = await response.json();
  return (data.value ?? []).map(
    (state: { name: string; color?: string; category?: string }) => ({
      name: state.name,
      color: state.color,
      category: state.category,
    }),
  );
}

export async function getBoardColumns(params: {
  providerId: string;
  projectId: string;
  projectName: string;
}): Promise<AzureDevOpsBoardColumn[]> {
  const configuration = await getBoardConfiguration(params);
  return configuration?.columns ?? [];
}

async function getBoardConfiguration(params: {
  providerId: string;
  projectId: string;
  projectName: string;
}): Promise<AzureDevOpsBoardConfiguration | null> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const projectPath = encodeURIComponent(params.projectName);

  const teamsResponse = await fetch(
    `https://dev.azure.com/${orgName}/_apis/projects/${encodeURIComponent(params.projectId)}/teams?api-version=7.1`,
    { headers: { Authorization: authHeader } },
  );

  if (!teamsResponse.ok) {
    const error = await teamsResponse.text();
    throw new Error(`Failed to fetch Azure DevOps teams: ${error}`);
  }

  const teamsData: AzureDevOpsTeamResponse = await teamsResponse.json();
  const teams = (teamsData.value ?? []).sort((a, b) => {
    const defaultName = `${params.projectName} Team`;
    if (a.name === defaultName) return -1;
    if (b.name === defaultName) return 1;
    return a.name.localeCompare(b.name);
  });

  let bestConfiguration: AzureDevOpsBoardConfiguration | null = null;
  let bestScore = -1;

  for (const team of teams) {
    const teamPath = encodeURIComponent(team.name);
    const boardsResponse = await fetch(
      `https://dev.azure.com/${orgName}/${projectPath}/${teamPath}/_apis/work/boards?api-version=7.1`,
      { headers: { Authorization: authHeader } },
    );
    if (!boardsResponse.ok) continue;

    const boardsData: AzureDevOpsBoardsResponse = await boardsResponse.json();
    for (const board of boardsData.value ?? []) {
      const fullBoard = await fetchBoard({
        authHeader,
        orgName,
        projectPath,
        teamPath,
        boardId: board.id,
      });
      const columns = fullBoard?.columns ?? [];
      const columnFieldReferenceName =
        fullBoard?.fields?.columnField?.referenceName;
      const doneFieldReferenceName = fullBoard?.fields?.doneField?.referenceName;
      if (!columnFieldReferenceName || !doneFieldReferenceName) continue;
      const mappedColumns = columns.filter(
        (column) => Object.keys(column.stateMappings ?? {}).length > 0,
      );
      if (mappedColumns.length === 0) continue;
      const score = getTaskBoardScore(mappedColumns);
      if (score > bestScore) {
        bestConfiguration = {
          columns: mappedColumns.map((column) => ({
            ...column,
            teamId: team.id,
            boardId: board.id,
          })),
          columnFieldReferenceName,
          doneFieldReferenceName,
          teamId: team.id,
          boardId: board.id,
        };
        bestScore = score;
      }
      if (score >= TASK_BOARD_TYPES.length) return bestConfiguration;
    }
  }

  return bestConfiguration;
}

async function getBoardConfigurationById(params: {
  providerId: string;
  projectName: string;
  teamId: string;
  boardId: string;
}): Promise<AzureDevOpsBoardConfiguration | null> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const board = await fetchBoard({
    authHeader,
    orgName,
    projectPath: encodeURIComponent(params.projectName),
    teamPath: encodeURIComponent(params.teamId),
    boardId: params.boardId,
  });
  const columnFieldReferenceName = board?.fields?.columnField?.referenceName;
  const doneFieldReferenceName = board?.fields?.doneField?.referenceName;
  if (!board?.columns || !columnFieldReferenceName || !doneFieldReferenceName) {
    return null;
  }
  return {
    columns: board.columns
      .filter((column) => Object.keys(column.stateMappings ?? {}).length > 0)
      .map((column) => ({
        ...column,
        teamId: params.teamId,
        boardId: params.boardId,
      })),
    columnFieldReferenceName,
    doneFieldReferenceName,
    teamId: params.teamId,
    boardId: params.boardId,
  };
}

const TASK_BOARD_TYPES = ['Bug', 'Task', 'User Story', 'Product Backlog Item'];

function getTaskBoardScore(columns: AzureDevOpsBoardColumn[]): number {
  const mappedTypes = new Set(
    columns.flatMap((column) => Object.keys(column.stateMappings ?? {})),
  );
  return TASK_BOARD_TYPES.filter((type) => mappedTypes.has(type)).length;
}

async function fetchBoard(params: {
  authHeader: string;
  orgName: string;
  projectPath: string;
  teamPath: string;
  boardId: string;
}): Promise<AzureDevOpsBoardResponse | null> {
  const response = await fetch(
    `https://dev.azure.com/${params.orgName}/${params.projectPath}/${params.teamPath}/_apis/work/boards/${encodeURIComponent(params.boardId)}?api-version=7.1`,
    { headers: { Authorization: params.authHeader } },
  );
  if (!response.ok) return null;

  return response.json();
}

/**
 * Fetch test cases related to a work item using a WIQL link query.
 * Uses WorkItemLinks query mode with Microsoft.VSTS.Common.TestedBy-Forward
 * to find test cases linked via the "Tested By" relationship.
 */
export async function getRelatedTestCases(params: {
  providerId: string;
  projectName: string;
  workItemId: number;
}): Promise<AzureDevOpsWorkItem[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  // WIQL link query to find test cases linked to this work item
  const wiqlQuery = `SELECT [System.Id] FROM WorkItemLinks WHERE ([Source].[System.Id] = ${params.workItemId}) AND ([System.Links.LinkType] = 'Microsoft.VSTS.Common.TestedBy-Forward') AND ([Target].[System.WorkItemType] = 'Test Case') MODE (MustContain)`;

  const wiqlResponse = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/wiql?api-version=7.0`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: wiqlQuery }),
    },
  );

  if (!wiqlResponse.ok) {
    const error = await wiqlResponse.text();
    console.error(
      `[azure] Failed to query related test cases for work item ${params.workItemId}:`,
      error,
    );
    return [];
  }

  const wiqlData = await wiqlResponse.json();

  // WorkItemLinks query returns { workItemRelations: [{ source, target, rel }] }
  // target contains the linked test case IDs; source is null for the root item
  const targetIds: number[] = (wiqlData.workItemRelations ?? [])
    .filter(
      (r: { target?: { id: number } }) =>
        r.target && r.target.id !== params.workItemId,
    )
    .map((r: { target: { id: number } }) => r.target.id);

  if (targetIds.length === 0) {
    return [];
  }

  // Batch-fetch the test case work item details
  const batchResponse = await fetch(
    `https://dev.azure.com/${orgName}/_apis/wit/workitems?ids=${targetIds.join(',')}&api-version=7.0`,
    {
      headers: { Authorization: authHeader },
    },
  );

  if (!batchResponse.ok) {
    const error = await batchResponse.text();
    console.error(`[azure] Failed to fetch test case details:`, error);
    return [];
  }

  const batchData: WorkItemsBatchResponse = await batchResponse.json();

  return batchData.value.map((wi) => {
    const fields = mapWorkItemFields(wi.fields);
    const rawSteps = getStringField({ fields }, FIELD_STEPS);

    return {
      id: wi.id,
      url: `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_workitems/edit/${wi.id}`,
      fields,
      testSteps: rawSteps ? parseTestSteps(rawSteps) : undefined,
    };
  });
}

export async function getWorkItemComments(params: {
  providerId: string;
  projectName: string;
  workItemId: number;
}): Promise<WorkItemComment[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const baseUrl = `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workItems/${params.workItemId}/comments?api-version=7.0-preview.4&$top=50&order=desc&$expand=all`;
  const comments: {
    id: number;
    workItemId: number;
    text: string;
    renderedText?: string;
    createdBy?: { displayName?: string };
    createdDate?: string;
    reactions?: WorkItemCommentReaction[];
  }[] = [];
  const seenCommentIds = new Set<number>();
  const seenContinuationTokens = new Set<string>();
  let continuationToken: string | undefined;

  do {
    const url = continuationToken
      ? `${baseUrl}&${new URLSearchParams({ continuationToken })}`
      : baseUrl;
    const response = await fetch(url, {
      headers: { Authorization: authHeader },
    });

    if (!response.ok) {
      if (response.status === 404) return [];
      const error = await response.text();
      throw new Error(
        `Failed to fetch comments for work item ${params.workItemId}: ${error}`,
      );
    }

    const data: {
      comments?: typeof comments;
      continuationToken?: string;
    } = await response.json();
    for (const comment of data.comments ?? []) {
      if (typeof comment.id === 'number') {
        if (seenCommentIds.has(comment.id)) continue;
        seenCommentIds.add(comment.id);
      }
      comments.push(comment);
    }

    continuationToken =
      typeof data.continuationToken === 'string'
        ? data.continuationToken
        : (response.headers.get('x-ms-continuationtoken') ?? undefined);
    if (!continuationToken) break;
    if (seenContinuationTokens.has(continuationToken)) {
      throw new Error(
        `Repeated continuation token while fetching comments for work item ${params.workItemId}`,
      );
    }
    seenContinuationTokens.add(continuationToken);
  } while (continuationToken);

  const attachmentBaseUrl = getWorkItemAttachmentBaseUrl({
    orgName,
    projectName: params.projectName,
  });

  return comments.map((c) => {
    const renderedComment = getRenderedCommentText({
      text: c.text,
      renderedText: c.renderedText,
      attachmentBaseUrl,
    });
    return {
      id: c.id,
      workItemId: c.workItemId,
      ...renderedComment,
      rawText: c.text,
      attachmentBaseUrl,
      createdBy: c.createdBy?.displayName ?? 'Unknown',
      createdDate: c.createdDate ?? '',
      reactions: c.reactions ?? [],
    };
  });
}

export async function setWorkItemCommentReaction(params: {
  providerId: string;
  projectName: string;
  workItemId: number;
  commentId: number;
  reactionType: WorkItemCommentReactionType;
  engaged: boolean;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workItems/${params.workItemId}/comments/${params.commentId}/reactions/${params.reactionType}?api-version=7.1-preview.1`;
  const response = await fetch(url, {
    method: params.engaged ? 'PUT' : 'DELETE',
    headers: { Authorization: authHeader },
  });
  if (!response.ok) {
    throw new Error(
      `Failed to update work item comment reaction (${response.status} ${response.statusText}) ${params.engaged ? 'PUT' : 'DELETE'} ${url}: ${await response.text()}`,
    );
  }
}

function getRenderedCommentText(comment: {
  text?: string;
  renderedText?: string;
  attachmentBaseUrl?: string;
}): { text: string; format: 'html' | 'markdown' } {
  if (comment.renderedText?.trim()) {
    return {
      text:
        comment.attachmentBaseUrl
          ? expandRelativeWorkItemAttachmentUrls({
              content: comment.renderedText,
              attachmentBaseUrl: comment.attachmentBaseUrl,
            })
          : comment.renderedText,
      format: 'html',
    };
  }

  return {
    text:
      comment.attachmentBaseUrl
        ? expandRelativeWorkItemAttachmentUrls({
            content: comment.text ?? '',
            attachmentBaseUrl: comment.attachmentBaseUrl,
          })
        : (comment.text ?? ''),
    format: 'markdown',
  };
}

function getWorkItemAttachmentBaseUrl({
  orgName,
  projectName,
}: {
  orgName: string;
  projectName: string;
}) {
  return `https://dev.azure.com/${orgName}/${encodeURIComponent(projectName)}/_apis/wit/attachments`;
}

function expandRelativeWorkItemAttachmentUrls({
  content,
  attachmentBaseUrl,
}: {
  content: string;
  attachmentBaseUrl: string;
}) {
  const relativeAttachmentUrlPattern = new RegExp(
    String.raw`(^|["'\s]|\(\s*)[\u0000-\u001f\u007f]*(\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?:\?[^"')\s<]*)?)`,
    'g',
  );
  return content.replace(relativeAttachmentUrlPattern, (_match, prefix, path) =>
    `${prefix.startsWith('(') ? '(' : prefix}${attachmentBaseUrl}${path}`,
  );
}

const WORK_ITEM_FIELD_LABELS: Record<string, string> = {
  'System.AssignedTo': 'Assigned To',
  'System.AreaPath': 'Area Path',
  'System.CreatedBy': 'Created By',
  'System.CreatedDate': 'Created Date',
  'System.Description': 'Description',
  'System.History': 'Comment',
  'System.IterationPath': 'Iteration Path',
  'System.Reason': 'Reason',
  'System.State': 'State',
  'System.Tags': 'Tags',
  'System.Title': 'Title',
  'System.WorkItemType': 'Work Item Type',
  'Microsoft.VSTS.Common.AcceptanceCriteria': 'Acceptance Criteria',
  'Microsoft.VSTS.Common.Priority': 'Priority',
  'Microsoft.VSTS.Scheduling.StoryPoints': 'Story Points',
  'Microsoft.VSTS.Common.ResolvedReason': 'Resolved Reason',
  'Microsoft.VSTS.Scheduling.Effort': 'Effort',
  'Microsoft.VSTS.Scheduling.RemainingWork': 'Remaining Work',
  'Microsoft.VSTS.TCM.ReproSteps': 'Repro Steps',
};

const WORK_ITEM_HISTORY_IGNORED_FIELDS = new Set([
  'System.AuthorizedAs',
  'System.AuthorizedDate',
  'System.ChangedBy',
  'System.ChangedDate',
  'System.CommentCount',
  'System.Id',
  'System.PersonId',
  'System.Rev',
  'System.RevisedDate',
  'System.Watermark',
]);

function formatWorkItemHistoryValue(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (typeof value === 'object' && 'displayName' in value) {
    const displayName = (value as { displayName?: unknown }).displayName;
    return typeof displayName === 'string' ? displayName : undefined;
  }
  return JSON.stringify(value);
}

function getWorkItemFieldLabel(refName: string): string {
  if (WORK_ITEM_FIELD_LABELS[refName]) return WORK_ITEM_FIELD_LABELS[refName];
  return refName.split('.').at(-1) ?? refName;
}

function getWorkItemRelationLabel(relation: WorkItemUpdateRelation): string {
  return (
    relation.attributes?.name ??
    relation.rel?.split('.').at(-1)?.replace(/-/g, ' ') ??
    'Link'
  );
}

function formatWorkItemRelation(relation: WorkItemUpdateRelation): string {
  const label = getWorkItemRelationLabel(relation);
  const target = relation.url?.split('/').at(-1);
  const comment = relation.attributes?.comment;
  return [
    target ? `${label} #${target}` : label,
    comment ? `(${comment})` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

function mapWorkItemUpdateFields(
  entry: NonNullable<WorkItemUpdateResponse['value']>[number],
): WorkItemHistoryEntry['fields'] {
  const fieldChanges = Object.entries(entry.fields ?? {})
    .filter(([refName]) => !WORK_ITEM_HISTORY_IGNORED_FIELDS.has(refName))
    .map(([refName, change]) => ({
      name: getWorkItemFieldLabel(refName),
      oldValue: formatWorkItemHistoryValue(change.oldValue),
      newValue: formatWorkItemHistoryValue(change.newValue),
    }));

  const relationChanges: WorkItemHistoryEntry['fields'] = [
    ...(entry.relations?.added ?? []).map((relation) => ({
      name: 'Added Link',
      newValue: formatWorkItemRelation(relation),
    })),
    ...(entry.relations?.removed ?? []).map((relation) => ({
      name: 'Removed Link',
      oldValue: formatWorkItemRelation(relation),
    })),
    ...(entry.relations?.updated ?? []).map((relation) => ({
      name: 'Updated Link',
      oldValue: relation.oldValue
        ? formatWorkItemRelation(relation.oldValue)
        : undefined,
      newValue: relation.newValue
        ? formatWorkItemRelation(relation.newValue)
        : undefined,
    })),
  ];

  return [...fieldChanges, ...relationChanges];
}

export async function getWorkItemHistory(params: {
  providerId: string;
  projectName: string;
  workItemId: number;
}): Promise<WorkItemHistoryEntry[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const updates: NonNullable<WorkItemUpdateResponse['value']> = [];
  const pageSize = 200;

  for (let skip = 0; ; skip += pageSize) {
    const response = await fetch(
      `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workItems/${params.workItemId}/updates?$top=${pageSize}&$skip=${skip}&api-version=7.1`,
      {
        headers: { Authorization: authHeader },
      },
    );

    if (!response.ok) {
      if (response.status === 404) return [];
      const error = await response.text();
      throw new Error(
        `Failed to fetch history for work item ${params.workItemId}: ${error}`,
      );
    }

    const data: WorkItemUpdateResponse = await response.json();
    const page = data.value ?? [];
    updates.push(...page);

    if (page.length < pageSize) break;
  }

  return updates
    .map((entry) => ({
      id: entry.id,
      revisedBy: entry.revisedBy?.displayName ?? 'Unknown',
      revisedDate: entry.revisedDate ?? '',
      fields: mapWorkItemUpdateFields(entry),
    }))
    .filter((entry) => entry.fields.length > 0)
    .sort(
      (a, b) =>
        new Date(b.revisedDate).getTime() - new Date(a.revisedDate).getTime(),
    );
}

export async function addWorkItemComment(params: {
  providerId: string;
  projectName: string;
  workItemId: number;
  text: string;
}): Promise<{
  id: number;
  workItemId: number;
  text: string;
  rawText?: string;
  createdBy: string;
  createdDate: string;
  format: 'html' | 'markdown';
  attachmentBaseUrl?: string;
}> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const response = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workItems/${params.workItemId}/comments?format=markdown&api-version=7.0-preview.4`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: params.text }),
    },
  );

  if (!response.ok) {
    const error = await response.text();
    throw new Error(
      `Failed to add comment for work item ${params.workItemId}: ${error}`,
    );
  }

  const c: {
    id: number;
    workItemId?: number;
    text?: string;
    renderedText?: string;
    createdBy?: { displayName?: string };
    createdDate?: string;
  } = await response.json();

  const attachmentBaseUrl = getWorkItemAttachmentBaseUrl({
    orgName,
    projectName: params.projectName,
  });
  const renderedComment = getRenderedCommentText({
    text: c.text ?? params.text,
    renderedText: c.renderedText,
    attachmentBaseUrl,
  });

  return {
    id: c.id,
    workItemId: c.workItemId ?? params.workItemId,
    text: renderedComment.text,
    rawText: c.text,
    format: renderedComment.format,
    attachmentBaseUrl,
    createdBy: c.createdBy?.displayName ?? 'Unknown',
    createdDate: c.createdDate ?? new Date().toISOString(),
  };
}

export async function uploadWorkItemAttachment(params: {
  providerId: string;
  projectName: string;
  workItemId?: number;
  filename: string;
  mimeType: string;
  base64: string;
}): Promise<{ url: string }> {
  if (!params.filename.trim() || params.filename.length > 255) {
    throw new Error('Attachment filename must be between 1 and 255 characters');
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(params.base64) || params.base64.length % 4 !== 0) {
    throw new Error('Invalid attachment data');
  }
  const padding = params.base64.endsWith('==')
    ? 2
    : params.base64.endsWith('=')
      ? 1
      : 0;
  const decodedSize = (params.base64.length / 4) * 3 - padding;
  if (decodedSize > 50 * 1024 * 1024) {
    throw new Error('Attachment exceeds 50 MB');
  }
  const content = Buffer.from(params.base64, 'base64');
  if (content.length === 0) {
    throw new Error('Attachment cannot be empty');
  }
  if (content.length > 50 * 1024 * 1024) {
    throw new Error('Attachment exceeds 50 MB');
  }
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/attachments?fileName=${encodeURIComponent(params.filename)}&api-version=7.0`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/octet-stream' },
    body: content,
  });
  if (!response.ok) {
    throw new Error(`Failed to upload work item attachment: ${await response.text()}`);
  }
  const result: { url?: string } = await response.json();
  if (!result.url) throw new Error('Azure DevOps did not return an attachment URL');
  if (params.workItemId !== undefined) {
    const workItemUrl = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`;
    const linkResponse = await fetch(workItemUrl, {
      method: 'PATCH',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json-patch+json',
      },
      body: JSON.stringify([
        {
          op: 'add',
          path: '/relations/-',
          value: {
            rel: 'AttachedFile',
            url: result.url,
            attributes: { name: params.filename },
          },
        },
      ]),
    });
    if (!linkResponse.ok) {
      throw new Error(
        `Attachment uploaded but could not be linked to work item ${params.workItemId}: ${await linkResponse.text()}`,
      );
    }
  }
  return { url: result.url };
}

export async function updateWorkItemComment(params: {
  providerId: string;
  projectName: string;
  workItemId: number;
  commentId: number;
  text: string;
}): Promise<WorkItemComment> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const response = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/wit/workItems/${params.workItemId}/comments/${params.commentId}?format=markdown&api-version=7.0-preview.4`,
    {
      method: 'PATCH',
      headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: params.text }),
    },
  );
  if (!response.ok) {
    const body = await response.text();
    console.error('[azure-devops] updateWorkItemComment failed', {
      status: response.status,
      workItemId: params.workItemId,
      commentId: params.commentId,
      body: body.slice(0, 500),
    });
    throw new Error(
      `Failed to update comment for work item ${params.workItemId} (HTTP ${response.status}): ${body.slice(0, 300)}`,
    );
  }
  const c: { id: number; workItemId?: number; text?: string; renderedText?: string; createdBy?: { displayName?: string }; createdDate?: string } = await response.json();
  const attachmentBaseUrl = getWorkItemAttachmentBaseUrl({ orgName, projectName: params.projectName });
  const renderedComment = getRenderedCommentText({ text: c.text ?? params.text, renderedText: c.renderedText, attachmentBaseUrl });
  return {
    id: c.id,
    workItemId: c.workItemId ?? params.workItemId,
    ...renderedComment,
    rawText: c.text ?? params.text,
    attachmentBaseUrl,
    createdBy: c.createdBy?.displayName ?? 'Unknown',
    createdDate: c.createdDate ?? new Date().toISOString(),
  };
}

export async function getIterations(params: {
  providerId: string;
  projectName: string;
}): Promise<AzureDevOpsIteration[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const response = await fetch(
    `https://dev.azure.com/${orgName}/${encodeURIComponent(params.projectName)}/_apis/work/teamsettings/iterations?api-version=7.0`,
    {
      headers: { Authorization: authHeader },
    },
  );

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to fetch iterations: ${error}`);
  }

  const data: {
    count: number;
    value: Array<{
      id: string;
      name: string;
      path: string;
      attributes: {
        startDate?: string;
        finishDate?: string;
        timeFrame?: string;
      };
    }>;
  } = await response.json();

  const now = new Date();

  return data.value.map((iter) => {
    const startDate = iter.attributes.startDate ?? null;
    const finishDate = iter.attributes.finishDate ?? null;
    const isCurrent =
      iter.attributes.timeFrame?.toLocaleLowerCase() === 'current' ||
      (startDate && finishDate
        ? now >= new Date(startDate) && now <= new Date(finishDate)
        : false);

    return {
      id: iter.id,
      name: iter.name,
      path: iter.path,
      startDate,
      finishDate,
      isCurrent,
    };
  });
}

export async function createPullRequest(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  sourceBranch: string;
  targetBranch: string;
  title: string;
  description: string;
  isDraft: boolean;
  workItemIds?: string[];
  taskWorkItems?: Pick<Task, 'workItemIds' | 'workItemUrls'> & {
    linkIdsWithoutUrl: boolean;
  };
}): Promise<{ id: number; url: string }> {
  const provider = await ProviderRepository.findById(params.providerId);
  if (!provider) {
    throw new Error(`Provider not found: ${params.providerId}`);
  }
  if (!provider.tokenId) {
    throw new Error(`Provider has no associated token: ${params.providerId}`);
  }

  const token = await TokenRepository.getDecryptedToken(provider.tokenId);
  if (!token) {
    throw new Error(`Token not found for provider: ${params.providerId}`);
  }

  const orgName = parseAzureOrgId(provider.baseUrl);
  if (!orgName) {
    throw new Error(`Invalid provider baseUrl: ${provider.baseUrl}`);
  }

  const workItemIds = params.taskWorkItems
    ? getTaskWorkItemIdsForAzurePr({
        task: params.taskWorkItems,
        repoBaseUrl: provider.baseUrl,
        linkIdsWithoutUrl: params.taskWorkItems.linkIdsWithoutUrl,
      })
    : params.workItemIds;

  const response = await fetch(
    `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests?api-version=7.0`,
    {
      method: 'POST',
      headers: {
        Authorization: createAuthHeader(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceRefName: `refs/heads/${params.sourceBranch}`,
        targetRefName: `refs/heads/${params.targetBranch}`,
        title: params.title,
        description: params.description,
        isDraft: params.isDraft,
        ...(workItemIds &&
          workItemIds.length > 0 && {
            workItemRefs: workItemIds.map((id) => ({
              id,
            })),
          }),
      }),
    },
  );

  if (!response.ok) {
    const errorText = await response.text();
    let errorMessage = '';
    if (errorText) {
      try {
        const errorJson = JSON.parse(errorText);
        errorMessage = errorJson.message || errorJson.Message || errorText;
      } catch {
        errorMessage = errorText;
      }
    }
    throw new Error(
      `Failed to create pull request (HTTP ${response.status}): ${errorMessage || response.statusText}`,
    );
  }

  const pr = await response.json();
  return {
    id: pr.pullRequestId,
    url: `https://dev.azure.com/${orgName}/${params.projectId}/_git/${params.repoId}/pullrequest/${pr.pullRequestId}`,
  };
}

export async function getProviderDetails(
  providerId: string,
): Promise<AzureDevOpsOrgDetails> {
  const provider = await ProviderRepository.findById(providerId);
  if (!provider) {
    throw new Error(`Provider not found: ${providerId}`);
  }
  if (provider.type !== 'azure-devops') {
    throw new Error(`Provider is not Azure DevOps: ${provider.type}`);
  }
  if (!provider.tokenId) {
    throw new Error(`Provider has no associated token: ${providerId}`);
  }

  const token = await TokenRepository.getDecryptedToken(provider.tokenId);
  if (!token) {
    throw new Error(`Token not found for provider: ${providerId}`);
  }

  // Extract org name from baseUrl
  const orgName = provider.baseUrl.split('/').pop();
  if (!orgName) {
    throw new Error(`Invalid provider baseUrl: ${provider.baseUrl}`);
  }

  const authHeader = createAuthHeader(token);

  // Fetch all projects in the organization
  const projectsResponse = await fetch(
    `https://dev.azure.com/${orgName}/_apis/projects?api-version=7.0`,
    {
      headers: { Authorization: authHeader },
    },
  );

  if (!projectsResponse.ok) {
    const error = await projectsResponse.text();
    throw new Error(`Failed to fetch projects: ${error}`);
  }

  const projectsData: ProjectsResponse = await projectsResponse.json();

  // Fetch repos for all projects in parallel
  const projectsWithRepos = await Promise.all(
    projectsData.value.map(async (project) => {
      const reposResponse = await fetch(
        `https://dev.azure.com/${orgName}/${project.id}/_apis/git/repositories?api-version=7.0`,
        {
          headers: { Authorization: authHeader },
        },
      );

      let repos: AzureDevOpsRepo[] = [];
      if (reposResponse.ok) {
        const reposData: ReposResponse = await reposResponse.json();
        repos = reposData.value.map((repo) => ({
          id: repo.id,
          name: repo.name,
          url: repo.webUrl,
          projectId: repo.project.id,
        }));
      }

      return {
        project: {
          id: project.id,
          name: project.name,
          url: `https://dev.azure.com/${orgName}/${encodeURIComponent(project.name)}`,
        },
        repos,
      };
    }),
  );

  return { projects: projectsWithRepos };
}

export interface CloneRepositoryParams {
  orgName: string;
  projectName: string;
  repoName: string;
  targetPath: string;
}

export interface CloneRepositoryResult {
  success: boolean;
  error?: string;
}

export async function cloneRepository(
  params: CloneRepositoryParams,
): Promise<CloneRepositoryResult> {
  const { orgName, projectName, repoName, targetPath } = params;

  // Build SSH URL for Azure DevOps
  // Format: git@ssh.dev.azure.com:v3/{org}/{project}/{repo}
  const sshUrl = `git@ssh.dev.azure.com:v3/${orgName}/${encodeURIComponent(projectName)}/${encodeURIComponent(repoName)}`;

  // Delegates to the shared clone service so this flow and the clone-from-URL
  // flow share host-key prompting, timeout handling, and error mapping.
  return cloneFromUrl({ cloneUrl: sshUrl, targetPath, protocol: 'ssh' });
}

// Helper to get auth header and org name from provider
async function getProviderAuth(providerId: string): Promise<{
  authHeader: string;
  orgName: string;
}> {
  const provider = await ProviderRepository.findById(providerId);
  if (!provider) {
    throw new Error(`Provider not found: ${providerId}`);
  }
  if (!provider.tokenId) {
    throw new Error(`Provider has no associated token: ${providerId}`);
  }

  const token = await TokenRepository.getDecryptedToken(provider.tokenId);
  if (!token) {
    throw new Error(`Token not found for provider: ${providerId}`);
  }

  const orgName = provider.baseUrl.split('/').pop();
  if (!orgName) {
    throw new Error(`Invalid provider baseUrl: ${provider.baseUrl}`);
  }

  return {
    authHeader: createAuthHeader(token),
    orgName,
  };
}

export async function getCurrentUser(
  providerId: string,
): Promise<AzureDevOpsUser> {
  const { authHeader, orgName } = await getProviderAuth(providerId);

  // Fetch profile and org identity in parallel
  const [profileResponse, connectionResponse] = await Promise.all([
    fetch(
      'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.0',
      {
        headers: { Authorization: authHeader },
      },
    ),
    fetch(
      `https://dev.azure.com/${orgName}/_apis/connectionData?api-version=7.0-preview`,
      {
        headers: { Authorization: authHeader },
      },
    ),
  ]);

  if (!profileResponse.ok) {
    const error = await profileResponse.text();
    throw new Error(`Failed to fetch user profile: ${error}`);
  }

  const profile: ProfileResponse = await profileResponse.json();

  const connectionBody = await connectionResponse.text();

  // Extract org-level identity ID (matches reviewer IDs in PRs)
  let identityId: string | undefined;
  if (connectionResponse.ok) {
    const connectionData = JSON.parse(connectionBody);
    identityId = connectionData?.authenticatedUser?.id;
  }

  if (!identityId) {
    const resolvedIdentityId = await resolveIdentityIdByEmail({
      authHeader,
      orgName,
      emailAddress: profile.emailAddress,
    });
    if (resolvedIdentityId) {
      identityId = resolvedIdentityId;
    }
  }

  return {
    id: profile.id,
    displayName: profile.displayName,
    emailAddress: profile.emailAddress,
    identityId,
  };
}

async function resolveIdentityIdByEmail({
  authHeader,
  orgName,
  emailAddress,
}: {
  authHeader: string;
  orgName: string;
  emailAddress: string;
}): Promise<string | undefined> {
  const url = `https://vssps.dev.azure.com/${orgName}/_apis/identities?searchFilter=General&filterValue=${encodeURIComponent(emailAddress)}&queryMembership=None&api-version=7.1`;
  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const responseText = await response.text();
    dbg.azure('identity-lookup:failed', {
      orgName,
      email: maskEmail(emailAddress),
      status: response.status,
      body: responseText,
    });
    return undefined;
  }

  const identities: IdentitiesResponse = await response.json();
  const normalizedEmail = emailAddress.toLowerCase();
  const match = identities.value?.find((identity) => {
    const account = identity.properties?.Account?.$value?.toLowerCase();
    const mail = identity.properties?.Mail?.$value?.toLowerCase();
    return account === normalizedEmail || mail === normalizedEmail;
  });

  dbg.azure('identity-lookup:resolved', {
    orgName,
    email: maskEmail(emailAddress),
    resultCount: identities.value?.length ?? 0,
    matchedByEmail: !!match,
    identityId: match?.id ?? null,
  });

  return match?.id;
}

export async function searchIdentities(params: {
  providerId: string;
  query: string;
}): Promise<AzureDevOpsIdentity[]> {
  const query = params.query.trim();

  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  if (!query) {
    return listGraphUsers({ authHeader, orgName });
  }

  const url = new URL(
    `https://vssps.dev.azure.com/${orgName}/_apis/identities`,
  );
  url.searchParams.set('queryMembership', 'None');
  url.searchParams.set('api-version', '7.1');
  if (query) {
    url.searchParams.set('searchFilter', 'General');
    url.searchParams.set('filterValue', query);
  }
  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    dbg.azure('identity-search:failed', {
      orgName,
      query,
      status: response.status,
      body: error,
    });
    return [];
  }

  const identities: IdentitiesResponse = await response.json();
  return (identities.value ?? [])
    .filter((identity) => !!identity.id && !!identity.providerDisplayName)
    .filter((identity) => identity.isActive !== false)
    .map((identity) => ({
      id: identity.id!,
      displayName: identity.providerDisplayName!,
      uniqueName:
        identity.properties?.Mail?.$value ??
        identity.properties?.Account?.$value,
    }))
    .slice(0, 10);
}

async function listGraphUsers({
  authHeader,
  orgName,
}: {
  authHeader: string;
  orgName: string;
}): Promise<AzureDevOpsIdentity[]> {
  const url = new URL(
    `https://vssps.dev.azure.com/${orgName}/_apis/graph/users`,
  );
  url.searchParams.set('api-version', '7.1-preview.1');

  const graphUsers: NonNullable<GraphUsersResponse['value']> = [];
  let continuationToken: string | null = null;
  for (let page = 0; page < 5; page += 1) {
    if (continuationToken) {
      url.searchParams.set('continuationToken', continuationToken);
    }

    const response = await fetch(url, {
      headers: { Authorization: authHeader },
    });

    if (!response.ok) {
      const error = await response.text();
      dbg.azure('graph-users:list-failed', {
        orgName,
        status: response.status,
        reason:
          response.status === 401
            ? 'Azure DevOps token is missing Graph Read scope (vso.graph)'
            : undefined,
        body: error,
      });
      return [];
    }

    const users: GraphUsersResponse = await response.json();
    graphUsers.push(...(users.value ?? []));
    continuationToken = response.headers.get('x-ms-continuationtoken');
    if (!continuationToken || graphUsers.length >= 500) break;
  }

  const people = graphUsers
    .filter((user) => user.descriptor && user.displayName)
    .filter((user) => user.isDeletedInOrigin !== true)
    .filter((user) => user.mailAddress || user.principalName?.includes('@'))
    .slice(0, 500);

  const identities = await Promise.all(
    people.map(async (user): Promise<AzureDevOpsIdentity | null> => {
      const storageKey = await getGraphStorageKey({
        authHeader,
        orgName,
        descriptor: user.descriptor!,
      });
      if (!storageKey) return null;
      return {
        id: storageKey,
        displayName: user.displayName!,
        uniqueName: user.mailAddress || user.principalName,
      } satisfies AzureDevOpsIdentity;
    }),
  );

  return identities
    .filter((identity): identity is AzureDevOpsIdentity => !!identity)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

async function getGraphStorageKey({
  authHeader,
  orgName,
  descriptor,
}: {
  authHeader: string;
  orgName: string;
  descriptor: string;
}): Promise<string | null> {
  const response = await fetch(
    `https://vssps.dev.azure.com/${orgName}/_apis/graph/storagekeys/${encodeURIComponent(descriptor)}?api-version=7.1`,
    { headers: { Authorization: authHeader } },
  );

  if (!response.ok) return null;

  const data: GraphStorageKeyResponse = await response.json();
  return data.value ?? null;
}

// Pull Request API response types
interface PullRequestResponse {
  pullRequestId: number;
  title: string;
  status: string;
  isDraft: boolean;
  createdBy: {
    id: string;
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
  };
  creationDate: string;
  sourceRefName: string;
  targetRefName: string;
  description?: string;
  mergeStatus?: string;
  autoCompleteSetBy?: {
    displayName: string;
    id: string;
  };
  completionOptions?: {
    mergeStrategy?: string;
    deleteSourceBranch?: boolean;
    transitionWorkItems?: boolean;
    mergeCommitMessage?: string;
    autoCompleteIgnoreConfigIds?: number[];
  };
  reviewers?: Array<{
    id: string;
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
    vote: number;
    isContainer?: boolean; // true if this is a group, false/undefined if user
  }>;
}

interface PullRequestsListResponse {
  count: number;
  value: PullRequestResponse[];
}

interface PullRequestLabelsResponse {
  count: number;
  value: Array<{ id?: string; name?: string }>;
}

// GitUserDate from Azure DevOps API
interface GitUserDate {
  date: string;
  email: string;
  name: string;
  imageUrl?: string;
}

// GitCommitRef from Azure DevOps API
interface CommitResponse {
  commitId: string;
  author: GitUserDate;
  committer?: GitUserDate;
  comment: string;
  commentTruncated?: boolean;
  url: string;
  remoteUrl?: string;
  parents?: string[];
}

interface CommitsListResponse {
  count: number;
  value: CommitResponse[];
}

interface PullRequestIterationResponse {
  id: number;
  commonRefCommit?: { commitId: string };
  sourceRefCommit?: { commitId: string };
  targetRefCommit?: { commitId: string };
}

interface PullRequestIterationsListResponse {
  count: number;
  value: PullRequestIterationResponse[];
}

// GitPullRequestChange from Azure DevOps API
// changeType can be: None(0), Add(1), Edit(2), Encoding(4), Rename(8), Delete(16),
// Undelete(32), Branch(64), Merge(128), Lock(256), Rollback(512), SourceRename(1024),
// TargetRename(2048), Property(4096), All(8191)
// The API returns string values like "add", "edit", "delete", "rename", etc.
interface ChangeResponse {
  changeTrackingId?: number;
  changeId?: number;
  changeType: string; // e.g., "add", "edit", "delete", "rename", "edit, rename"
  item?: {
    objectId?: string;
    originalObjectId?: string;
    path: string;
    url?: string;
    isFolder?: boolean;
  };
  originalPath?: string;
  sourceServerItem?: string;
  url?: string;
}

// Paging for PR iteration changes. Azure caps $top server-side; the loop below
// follows `nextSkip` until the last page.
const CHANGES_PAGE_SIZE = 1000;
const CHANGES_MAX_PAGES = 20;

// GitPullRequestIterationChanges from Azure DevOps API
interface ChangesListResponse {
  changeEntries: ChangeResponse[];
  nextSkip?: number;
  nextTop?: number;
}

async function getLatestPullRequestIteration(params: {
  authHeader: string;
  orgName: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<PullRequestIterationResponse | null> {
  const iterationsUrl = `https://dev.azure.com/${params.orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/iterations?api-version=7.0`;
  const iterationsResponse = await fetch(iterationsUrl, {
    headers: { Authorization: params.authHeader },
  });

  if (!iterationsResponse.ok) {
    const error = await iterationsResponse.text();
    throw new Error(`Failed to get pull request iterations: ${error}`);
  }

  const iterationsData: PullRequestIterationsListResponse =
    await iterationsResponse.json();

  if (iterationsData.value.length === 0) {
    return null;
  }

  return iterationsData.value[iterationsData.value.length - 1];
}

async function getPullRequestIterations(params: {
  authHeader: string;
  orgName: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<PullRequestIterationResponse[]> {
  const iterationsUrl = `https://dev.azure.com/${params.orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/iterations?api-version=7.0`;
  const iterationsResponse = await fetch(iterationsUrl, {
    headers: { Authorization: params.authHeader },
  });

  if (!iterationsResponse.ok) {
    const error = await iterationsResponse.text();
    throw new Error(`Failed to get pull request iterations: ${error}`);
  }

  const iterationsData: PullRequestIterationsListResponse =
    await iterationsResponse.json();

  return iterationsData.value;
}

interface CommentResponse {
  id: number;
  parentCommentId?: number;
  content?: string;
  commentType?: string; // 'unknown', 'text', 'codeChange', 'system'
  isDeleted?: boolean;
  author: {
    id?: string;
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
  };
  usersLiked?: Array<{
    id?: string;
    displayName: string;
    uniqueName?: string;
    imageUrl?: string;
  }>;
  publishedDate: string;
  lastUpdatedDate: string;
  lastContentUpdatedDate?: string;
}

function mapCommentResponse(comment: CommentResponse): AzureDevOpsComment {
  return {
    id: comment.id,
    parentCommentId: comment.parentCommentId,
    content: comment.content ?? '',
    commentType: mapCommentType(comment.commentType),
    author: {
      id: comment.author.id,
      displayName: comment.author.displayName,
      uniqueName: comment.author.uniqueName,
      imageUrl: comment.author.imageUrl,
    },
    usersLiked: (comment.usersLiked ?? []).map((user) => ({
      id: user.id,
      displayName: user.displayName,
      uniqueName: user.uniqueName,
      imageUrl: user.imageUrl,
    })),
    publishedDate: comment.publishedDate,
    lastUpdatedDate: comment.lastUpdatedDate,
  };
}

interface ThreadResponse {
  id: number;
  status?: string; // 'unknown', 'active', 'fixed', 'wontFix', 'closed', 'byDesign', 'pending'
  publishedDate?: string;
  lastUpdatedDate?: string;
  threadContext?: {
    filePath: string;
    leftFileStart?: { line: number; offset?: number };
    leftFileEnd?: { line: number; offset?: number };
    rightFileStart?: { line: number; offset?: number };
    rightFileEnd?: { line: number; offset?: number };
  };
  pullRequestThreadContext?: {
    iterationContext?: {
      firstComparingIteration: number;
      secondComparingIteration: number;
    };
    changeTrackingId?: number;
  };
  comments: CommentResponse[];
  isDeleted: boolean;
  properties?: Record<string, unknown>;
}

interface ThreadsListResponse {
  count: number;
  value: ThreadResponse[];
}

function mapPrStatus(status: string): 'active' | 'completed' | 'abandoned' {
  switch (status.toLowerCase()) {
    case 'active':
      return 'active';
    case 'completed':
      return 'completed';
    case 'abandoned':
      return 'abandoned';
    default:
      return 'active';
  }
}

function mapVoteToStatus(vote: number): ReviewerVoteStatus {
  if (vote === 10) return 'approved';
  if (vote === 5) return 'approved-with-suggestions';
  if (vote === -5) return 'waiting';
  if (vote <= -10) return 'rejected';
  return 'none';
}

function mapChangeType(
  changeType: string,
): 'add' | 'edit' | 'delete' | 'rename' {
  // changeType can be a single value or combined (e.g., "edit, rename")
  const lowerType = String(changeType ?? '').toLowerCase();

  // Check for specific types - order matters for combined types
  if (lowerType.includes('delete')) {
    return 'delete';
  }
  if (
    lowerType.includes('rename') ||
    lowerType.includes('sourcerename') ||
    lowerType.includes('targetrename')
  ) {
    return 'rename';
  }
  if (lowerType.includes('add')) {
    return 'add';
  }
  if (
    lowerType.includes('edit') ||
    lowerType.includes('merge') ||
    lowerType.includes('encoding')
  ) {
    return 'edit';
  }

  return 'edit';
}

function mapThreadStatus(
  status?: string,
):
  | 'active'
  | 'fixed'
  | 'wontFix'
  | 'closed'
  | 'byDesign'
  | 'pending'
  | 'unknown' {
  if (!status) return 'unknown';
  switch (status.toLowerCase()) {
    case 'active':
      return 'active';
    case 'fixed':
      return 'fixed';
    case 'wontfix':
      return 'wontFix';
    case 'closed':
      return 'closed';
    case 'bydesign':
      return 'byDesign';
    case 'pending':
      return 'pending';
    default:
      return 'unknown';
  }
}

function mapCommentType(
  commentType?: string,
): 'text' | 'codeChange' | 'system' | 'unknown' {
  if (!commentType) return 'text';
  switch (commentType.toLowerCase()) {
    case 'text':
      return 'text';
    case 'codechange':
      return 'codeChange';
    case 'system':
      return 'system';
    default:
      return 'unknown';
  }
}

export async function listPullRequests(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  status?: 'active' | 'completed' | 'abandoned' | 'all';
}): Promise<AzureDevOpsPullRequest[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const statusParam =
    params.status === 'all' ? 'all' : (params.status ?? 'active');
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests?searchCriteria.status=${statusParam}&api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to list pull requests: ${error}`);
  }

  const data: PullRequestsListResponse = await response.json();

  return data.value.map((pr) => ({
    id: pr.pullRequestId,
    title: pr.title,
    status: mapPrStatus(pr.status),
    isDraft: pr.isDraft,
    createdBy: {
      id: pr.createdBy.id,
      displayName: pr.createdBy.displayName,
      uniqueName: pr.createdBy.uniqueName,
      imageUrl: pr.createdBy.imageUrl,
    },
    creationDate: pr.creationDate,
    sourceRefName: pr.sourceRefName,
    targetRefName: pr.targetRefName,
    url: `https://dev.azure.com/${orgName}/${params.projectId}/_git/${params.repoId}/pullrequest/${pr.pullRequestId}`,
    mergeStatus: pr.mergeStatus as AzureDevOpsPullRequest['mergeStatus'],
    reviewers: (pr.reviewers ?? []).map((r) => ({
      id: r.id,
      displayName: r.displayName,
      uniqueName: r.uniqueName,
      imageUrl: r.imageUrl,
      voteStatus: mapVoteToStatus(r.vote),
      isContainer: r.isContainer,
    })),
  }));
}

function mapPullRequestResponse(
  pr: PullRequestResponse,
  webUrl: string,
): AzureDevOpsPullRequestDetails {
  return {
    id: pr.pullRequestId,
    title: pr.title,
    status: mapPrStatus(pr.status),
    isDraft: pr.isDraft,
    createdBy: {
      id: pr.createdBy.id,
      displayName: pr.createdBy.displayName,
      uniqueName: pr.createdBy.uniqueName,
      imageUrl: pr.createdBy.imageUrl,
    },
    creationDate: pr.creationDate,
    sourceRefName: pr.sourceRefName,
    targetRefName: pr.targetRefName,
    url: webUrl,
    description: pr.description ?? '',
    mergeStatus: pr.mergeStatus as AzureDevOpsPullRequestDetails['mergeStatus'],
    autoCompleteSetBy: pr.autoCompleteSetBy
      ? {
          displayName: pr.autoCompleteSetBy.displayName,
          id: pr.autoCompleteSetBy.id,
        }
      : undefined,
    completionOptions: pr.completionOptions
      ? {
          // Left undefined when Azure does not report one — see the note on
          // `completionOptions.mergeStrategy` in shared/azure-devops-types.ts.
          mergeStrategy: pr.completionOptions.mergeStrategy as
            | 'noFastForward'
            | 'squash'
            | 'rebase'
            | 'rebaseMerge'
            | undefined,
          deleteSourceBranch: pr.completionOptions.deleteSourceBranch ?? false,
          transitionWorkItems:
            pr.completionOptions.transitionWorkItems ?? false,
          mergeCommitMessage: pr.completionOptions.mergeCommitMessage,
          autoCompleteIgnoreConfigIds:
            pr.completionOptions.autoCompleteIgnoreConfigIds,
        }
      : undefined,
    reviewers: (pr.reviewers ?? []).map((r) => ({
      id: r.id,
      displayName: r.displayName,
      uniqueName: r.uniqueName,
      imageUrl: r.imageUrl,
      voteStatus: mapVoteToStatus(r.vote),
      isContainer: r.isContainer,
    })),
  };
}

export async function getPullRequest(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<AzureDevOpsPullRequestDetails> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get pull request: ${error}`);
  }

  const pr: PullRequestResponse = await response.json();
  const webUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_git/${params.repoId}/pullrequest/${pr.pullRequestId}`;

  return mapPullRequestResponse(pr, webUrl);
}

async function assertCurrentUserOwnsPullRequest(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<void> {
  const [currentUser, pullRequest] = await Promise.all([
    getCurrentUser(params.providerId),
    getPullRequest(params),
  ]);
  const currentUserEmail = currentUser.emailAddress.toLowerCase();
  const ownerEmail = pullRequest.createdBy.uniqueName.toLowerCase();

  if (
    currentUser.identityId !== pullRequest.createdBy.id &&
    currentUser.id !== pullRequest.createdBy.id &&
    currentUserEmail !== ownerEmail
  ) {
    throw new Error('Only the pull request owner can edit this pull request');
  }
}

export async function updatePullRequestTitle(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  title: string;
}): Promise<AzureDevOpsPullRequestDetails> {
  const title = params.title.trim();
  if (!title) {
    throw new Error('Pull request title is required');
  }

  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to update pull request title: ${error}`);
  }

  const pr: PullRequestResponse = await response.json();
  const webUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_git/${params.repoId}/pullrequest/${pr.pullRequestId}`;

  return mapPullRequestResponse(pr, webUrl);
}

export async function updatePullRequestDescription(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  description: string;
}): Promise<AzureDevOpsPullRequestDetails> {
  await assertCurrentUserOwnsPullRequest(params);

  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}?api-version=7.0`;

  const descriptionStats = {
    pullRequestId: params.pullRequestId,
    length: params.description.length,
    imageMarkdownCount: (params.description.match(/!\[[^\]]*\]\(/g) ?? [])
      .length,
    hasPlaceholders: params.description.includes('jc-image://'),
  };
  dbg.azure('pr-description:update', descriptionStats);
  logPrImageEventSync({
    source: 'azure',
    message: 'pr-description:update',
    data: descriptionStats,
  });

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ description: params.description }),
  });

  if (!response.ok) {
    const error = await response.text();
    dbg.azure('pr-description:update-failed', {
      pullRequestId: params.pullRequestId,
      status: response.status,
      error: error.slice(0, 500),
    });
    logPrImageEventSync({
      source: 'azure',
      message: 'pr-description:update-failed',
      data: {
        pullRequestId: params.pullRequestId,
        status: response.status,
        error: error.slice(0, 500),
      },
    });
    throw new Error(`Failed to update pull request description: ${error}`);
  }

  const pr: PullRequestResponse = await response.json();

  // Azure echoes the stored description back. Comparing it with what we sent
  // is the only way to tell "Azure dropped our image markdown" apart from
  // "Azure kept it but renders it broken" -- the two look identical in the UI.
  const storedStats = {
    pullRequestId: params.pullRequestId,
    sentLength: params.description.length,
    storedLength: pr.description?.length ?? 0,
    sentImageMarkdownCount: descriptionStats.imageMarkdownCount,
    storedImageMarkdownCount: (pr.description?.match(/!\[[^\]]*\]\(/g) ?? [])
      .length,
    identical: (pr.description ?? '') === params.description,
  };
  dbg.azure('pr-description:stored', storedStats);
  logPrImageEventSync({
    source: 'azure',
    message: 'pr-description:stored',
    data: storedStats,
  });

  const webUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_git/${params.repoId}/pullrequest/${pr.pullRequestId}`;

  return mapPullRequestResponse(pr, webUrl);
}

export async function getPullRequestTags(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<AzureDevOpsPullRequestTag[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullRequests/${params.pullRequestId}/labels?api-version=7.1-preview.1`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get pull request tags: ${error}`);
  }

  const labels: PullRequestLabelsResponse = await response.json();
  return labels.value
    .filter((label) => !!label.name)
    .map((label) => ({ id: label.id, name: label.name! }));
}

export async function addPullRequestTag(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  name: string;
}): Promise<AzureDevOpsPullRequestTag> {
  const name = params.name.trim();
  if (!name) {
    throw new Error('Pull request tag is required');
  }

  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullRequests/${params.pullRequestId}/labels?api-version=7.1`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to add pull request tag: ${error}`);
  }

  const label: { id?: string; name?: string } = await response.json();
  return { id: label.id, name: label.name ?? name };
}

export async function removePullRequestTag(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  name: string;
}): Promise<void> {
  const name = params.name.trim();
  if (!name) {
    throw new Error('Pull request tag is required');
  }

  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const encodedName = encodeURIComponent(name);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullRequests/${params.pullRequestId}/labels/${encodedName}?api-version=7.1`;

  const response = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to remove pull request tag: ${error}`);
  }
}

const AZURE_ALLOWED_ATTACHMENT_EXTENSIONS = new Set(['png', 'gif', 'jpg']);

export async function uploadPullRequestAttachment(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  fileName: string;
  mimeType: string;
  dataBase64: string;
}): Promise<{ url: string }> {
  // No ownership check here: attachments back both description edits (owner
  // only, enforced in updatePullRequestDescription) and comments, which any
  // user with repo access may post on someone else's pull request.
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const data = Buffer.from(params.dataBase64, 'base64');
  const hashSuffix = createHash('sha256')
    .update(data)
    .digest('hex')
    .slice(0, 8);

  // The renderer's claimed mime/extension can drift from the actual bytes
  // (canvas re-encoding, fallbacks). Azure serves attachments with a content
  // type derived from the file name, so sniff the bytes and make them win.
  const sniffed = sniffImageExtension(data);
  // Azure rejects anything outside its extension allow list, so fail with a
  // clear message instead of uploading a name it will refuse.
  if (sniffed && !AZURE_ALLOWED_ATTACHMENT_EXTENSIONS.has(sniffed)) {
    throw new Error(
      `Unsupported attachment format "${sniffed}": Azure DevOps only accepts PNG, GIF, JPG or JPEG images.`,
    );
  }
  const requestedName = params.fileName || 'image.png';
  const baseName = sniffed
    ? `${requestedName.replace(/\.[^./\\]+$/, '') || 'image'}.${sniffed}`
    : requestedName;

  const uploadStats = {
    pullRequestId: params.pullRequestId,
    requestedName,
    requestedMimeType: params.mimeType,
    sniffedExtension: sniffed ?? 'unknown',
    bytes: data.byteLength,
    magic: data.subarray(0, 12).toString('hex'),
  };
  dbg.azure('pr-attachment:upload', uploadStats);
  logPrImageEventSync({
    source: 'azure',
    message: 'pr-attachment:upload',
    data: uploadStats,
  });

  for (let attempt = 0; attempt < 10; attempt++) {
    const fileName = getPullRequestAttachmentFileName(
      baseName,
      hashSuffix,
      attempt,
    );
    const encodedFileName = encodeURIComponent(fileName);
    const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullRequests/${params.pullRequestId}/attachments/${encodedFileName}?api-version=7.1-preview.1`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/octet-stream',
      },
      body: data,
    });

    if (!response.ok) {
      const error = await response.text();
      dbg.azure('pr-attachment:upload-failed', {
        fileName,
        attempt,
        status: response.status,
        error: error.slice(0, 500),
      });
      logPrImageEventSync({
        source: 'azure',
        message: 'pr-attachment:upload-failed',
        data: {
          fileName,
          attempt,
          status: response.status,
          error: error.slice(0, 500),
        },
      });
      if (isDuplicateAttachmentNameError(error) && attempt < 9) {
        continue;
      }
      throw new Error(`Failed to upload pull request attachment: ${error}`);
    }

    const attachment: { url?: string } = await response.json();
    if (!attachment.url) {
      throw new Error('Azure DevOps did not return an attachment URL');
    }

    // The bare URL Azure returns is an unversioned API route: fetching it
    // (even with a PAT) answers 401 with an empty body, which is exactly what
    // the markdown renderer gets -- so the image never draws. Azure's own web
    // editor inserts the download-flavoured URL below, so match it.
    const renderableUrl = `${attachment.url}?download=false&resolveLfs=true&%24format=octetStream&api-version=5.0-preview.1&sanitize=true`;

    dbg.azure('pr-attachment:uploaded', {
      fileName,
      attempt,
      url: renderableUrl,
    });
    logPrImageEventSync({
      source: 'azure',
      message: 'pr-attachment:uploaded',
      data: { fileName, attempt, url: renderableUrl },
    });

    await verifyAttachmentContentType({
      attachmentUrl: renderableUrl,
      authHeader,
      expectedBytes: data.byteLength,
    });

    return { url: renderableUrl };
  }

  throw new Error('Failed to upload pull request attachment');
}

function getPullRequestAttachmentFileName(
  fileName: string,
  hashSuffix: string,
  attempt: number,
) {
  const suffix = attempt === 0 ? hashSuffix : `${hashSuffix}-${attempt}`;

  const extensionIndex = fileName.lastIndexOf('.');
  if (extensionIndex <= 0) return `${fileName}-${suffix}`;

  return `${fileName.slice(0, extensionIndex)}-${suffix}${fileName.slice(extensionIndex)}`;
}

/**
 * Read the attachment back so a wrong served content type shows up in the logs
 * instead of only as a broken image in the Azure UI. Debug-gated (HEAD only) so
 * it costs nothing when `jc:azure` logging is disabled.
 */
async function verifyAttachmentContentType(params: {
  attachmentUrl: string;
  authHeader: string;
  expectedBytes: number;
}): Promise<void> {
  if (!createDebug.enabled('jc:azure')) return;

  // Never send the PAT to a host Azure didn't vouch for.
  let url: URL;
  try {
    url = new URL(params.attachmentUrl);
  } catch {
    dbg.azure('pr-attachment:verify-skipped', { reason: 'invalid-url' });
    return;
  }
  const isAllowedHost =
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    (url.hostname === 'dev.azure.com' ||
      url.hostname.endsWith('.visualstudio.com'));
  if (!isAllowedHost) {
    dbg.azure('pr-attachment:verify-skipped', {
      reason: 'disallowed-host',
      host: url.hostname,
    });
    return;
  }

  try {
    const verify = await fetch(url.href, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { Authorization: params.authHeader },
    });
    // HEAD has no body, but cancel defensively so no socket is pinned.
    await verify.body?.cancel();
    dbg.azure('pr-attachment:verify', {
      url: url.href,
      status: verify.status,
      contentType: verify.headers.get('content-type'),
      contentLength: verify.headers.get('content-length'),
      expectedBytes: params.expectedBytes,
    });
  } catch (verifyError) {
    dbg.azure('pr-attachment:verify-failed', {
      url: url.href,
      error: String(verifyError),
    });
  }
}

/**
 * Detect the real image format from magic bytes. Authoritative over the
 * caller-provided mime type, since Azure derives the served content type from
 * the attachment file name.
 */
export function sniffImageExtension(data: Buffer): string | null {
  const ascii = (start: number, end: number) =>
    data.subarray(start, end).toString('ascii');

  if (data.length >= 8 && data[0] === 0x89 && ascii(1, 4) === 'PNG')
    return 'png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8) return 'jpg';
  if (data.length >= 6 && ascii(0, 3) === 'GIF') return 'gif';
  if (data.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP')
    return 'webp';
  if (data.length >= 12 && ascii(4, 8) === 'ftyp') {
    // Check the major brand *and* the compatible-brands list: AVIF files are
    // commonly stamped `mif1` as the major brand with `avif` as compatible.
    const boxSize = data.readUInt32BE(0);
    const brandsEnd = Math.min(
      data.length,
      boxSize > 8 && boxSize <= data.length ? boxSize : data.length,
    );
    const brands = ascii(8, brandsEnd);
    if (/avif|avis/.test(brands)) return 'avif';
    const majorBrand = ascii(8, 12);
    if (majorBrand.startsWith('hei') || majorBrand.startsWith('mif'))
      return 'heic';
  }
  if (data.length >= 4 && /^\s*(<\?xml|<svg)/.test(ascii(0, 64))) return 'svg';
  return null;
}

function isDuplicateAttachmentNameError(error: string) {
  return /attachment with file name ['"][^'"]+['"] already exists/i.test(error);
}

export async function votePullRequest(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  reviewerId: string;
  vote: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/reviewers/${params.reviewerId}?api-version=7.0`;

  dbg.azure('pr-vote:request', {
    projectId: params.projectId,
    repoId: params.repoId,
    pullRequestId: params.pullRequestId,
    reviewerId: params.reviewerId,
    vote: params.vote,
  });

  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: params.reviewerId,
      vote: params.vote,
    }),
  });

  const responseText = await response.text();

  dbg.azure('pr-vote:response', {
    projectId: params.projectId,
    repoId: params.repoId,
    pullRequestId: params.pullRequestId,
    reviewerId: params.reviewerId,
    vote: params.vote,
    status: response.status,
    ok: response.ok,
    body: response.ok ? undefined : responseText,
  });

  if (!response.ok) {
    throw new Error(`Failed to vote on pull request: ${responseText}`);
  }
}

const MERGE_TYPE_POLICY_TYPE_ID = 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab';

type MergeStrategyName = 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge';

// Canonical order. Azure has no notion of a "default" strategy, so when the
// requested one is forbidden we fall back to the first allowed one here.
const MERGE_STRATEGY_SETTING_KEYS: Array<[MergeStrategyName, string]> = [
  ['noFastForward', 'allowNoFastForward'],
  ['squash', 'allowSquash'],
  ['rebase', 'allowRebase'],
  ['rebaseMerge', 'allowRebaseMerge'],
];

function scopeMatches(
  scope: { repositoryId?: string | null; refName?: string; matchKind?: string },
  params: { repoId: string; targetRefName?: string },
): boolean {
  if (
    scope.repositoryId &&
    scope.repositoryId.toLowerCase() !== params.repoId.toLowerCase()
  ) {
    return false;
  }
  if (!scope.refName) return true;
  // The scope names a branch but we do not know the PR's target branch: treat
  // the policy as not applicable rather than applicable. `true` here would let
  // a `release`-only policy clamp a `main` PR; `false` degrades to "no policy
  // known", which the retry loop below already handles.
  if (!params.targetRefName) return false;
  return scope.matchKind === 'Exact'
    ? scope.refName.toLowerCase() === params.targetRefName.toLowerCase()
    : params.targetRefName.toLowerCase().startsWith(scope.refName.toLowerCase());
}

/**
 * Reads the "Limit merge types" branch policy from the policy
 * *configurations* API.
 *
 * The renderer used to derive this from policy *evaluations*, but Azure only
 * returns an evaluation for a policy that actually participates in the PR's
 * gating. A repository-wide "Limit merge types" policy is frequently absent
 * from that list, so the renderer saw "no policy" and happily sent
 * `noFastForward` to a squash-only repo — Azure then rejected the whole PATCH
 * with "Merge strategy is not alowed by policy". Configurations always list it.
 *
 * Returns `null` when no merge-type policy applies (every strategy allowed) so
 * callers can distinguish that from "policy allows nothing".
 */
async function getPolicyAllowedMergeStrategies(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  targetRefName?: string;
}): Promise<MergeStrategyName[] | null> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  // `policyType` filters server-side. This endpoint paginates, and without the
  // filter a project with hundreds of configurations could return the
  // merge-type policy on a page we never read — silently disabling the clamp.
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/policy/configurations?policyType=${MERGE_TYPE_POLICY_TYPE_ID}&api-version=7.0`;

  const response = await fetch(url, { headers: { Authorization: authHeader } });
  if (!response.ok) {
    dbg.azure('merge-policy:configurations-failed', {
      status: response.status,
    });
    return null;
  }

  const data: {
    value: Array<{
      isEnabled: boolean;
      isDeleted?: boolean;
      type: { id: string };
      settings: Record<string, unknown> & {
        scope?: Array<{
          repositoryId?: string | null;
          refName?: string;
          matchKind?: string;
        }>;
      };
    }>;
  } = await response.json();

  const applicable = data.value.filter(
    (c) =>
      c.isEnabled &&
      !c.isDeleted &&
      c.type.id.toLowerCase() === MERGE_TYPE_POLICY_TYPE_ID &&
      (c.settings.scope ?? []).some((scope) => scopeMatches(scope, params)),
  );

  if (applicable.length === 0) {
    dbg.azure('merge-policy:none-applicable', {
      repoId: params.repoId,
      targetRefName: params.targetRefName,
    });
    return null;
  }

  // Several policies can target the same branch; a strategy is usable only if
  // every one of them allows it.
  const allowed = MERGE_STRATEGY_SETTING_KEYS.filter(([, key]) =>
    applicable.every((c) => c.settings[key] === true),
  ).map(([strategy]) => strategy);

  dbg.azure('merge-policy:allowed', {
    repoId: params.repoId,
    targetRefName: params.targetRefName,
    policyCount: applicable.length,
    allowed,
  });

  // Two policies with disjoint allowances (or settings we failed to read)
  // intersect to nothing. Reporting `[]` would be read as "clamp to nothing",
  // which silently cancels both the clamp and its retries, so report the
  // honest answer: we do not know what is allowed.
  return allowed.length > 0 ? allowed : null;
}

function isMergeStrategyPolicyError(error: string): boolean {
  // Azure's own typo ("alowed"); match both spellings defensively.
  return /merge strategy is not al{1,2}owed by policy/i.test(error);
}

export async function setPullRequestAutoComplete(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  enabled: boolean;
  autoCompleteSetById?: string;
  completionOptions?: {
    mergeStrategy: string;
    deleteSourceBranch: boolean;
    transitionWorkItems: boolean;
    mergeCommitMessage?: string;
    autoCompleteIgnoreConfigIds?: number[];
  };
}): Promise<AzureDevOpsPullRequestDetails> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}?api-version=7.0`;

  const attempt = async (mergeStrategy?: string) => {
    const body = params.enabled
      ? {
          autoCompleteSetBy: { id: params.autoCompleteSetById },
          completionOptions: params.completionOptions
            ? { ...params.completionOptions, mergeStrategy }
            : undefined,
        }
      : {
          autoCompleteSetBy: {
            id: '00000000-0000-0000-0000-000000000000',
          },
        };

    const response = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    dbg.azure('pr-auto-complete:response', {
      pullRequestId: params.pullRequestId,
      enabled: params.enabled,
      mergeStrategy,
      status: response.status,
      ok: response.ok,
    });

    return response;
  };

  // Candidate strategies to try, in order. The first is what the caller asked
  // for; the rest come from the branch's "Limit merge types" policy, which the
  // renderer cannot see reliably (it only has policy *evaluations*, where a
  // repo-wide merge-type policy is often absent).
  const requested = params.completionOptions?.mergeStrategy;
  const candidates: Array<string | undefined> = [requested];

  if (params.enabled && params.completionOptions) {
    let allowed: MergeStrategyName[] | null = null;
    try {
      const pr = await getPullRequest(params);
      allowed = await getPolicyAllowedMergeStrategies({
        providerId: params.providerId,
        projectId: params.projectId,
        repoId: params.repoId,
        targetRefName: pr.targetRefName,
      });
    } catch (error) {
      // Never block arming on the policy lookup; the retry below still covers
      // a rejected strategy.
      dbg.azure('merge-policy:lookup-error', {
        pullRequestId: params.pullRequestId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    // Policy forbids the requested strategy: put the allowed ones first so the
    // very first PATCH is the one Azure will accept. An *absent* strategy is
    // left absent — the caller meant "keep whatever the PR already has", and
    // injecting one here would arm a merge style nobody chose.
    if (allowed && requested && !allowed.includes(requested as MergeStrategyName)) {
      candidates.unshift(...allowed);
    }

    // Every strategy stays a retry candidate, policy-allowed ones first. The
    // policy read is a hint, not the authority: scope matching is heuristic and
    // the settings can disagree with what Azure actually enforces. A retry only
    // ever fires after Azure itself rejected the previous strategy.
    candidates.push(
      ...(allowed ?? []),
      ...MERGE_STRATEGY_SETTING_KEYS.map(([strategy]) => strategy),
    );
  }

  const uniqueCandidates = candidates.filter(
    (value, index) => candidates.indexOf(value) === index,
  );

  let response: Response | undefined;
  let lastError = '';

  for (const [index, strategy] of uniqueCandidates.entries()) {
    response = await attempt(strategy);
    if (response.ok) break;

    lastError = await response.text();

    // The PR may have merged after the cached active state was read. Azure
    // rejects edits to completed PRs, so confirm its current state before
    // reporting an auto-complete failure.
    if (params.enabled && lastError.includes('TF401181')) {
      try {
        const currentPr = await getPullRequest(params);
        if (currentPr.status === 'completed') return currentPr;
      } catch {
        // Preserve the original PATCH error if the follow-up read also fails.
      }
      break;
    }

    const hasAnotherCandidate = index < uniqueCandidates.length - 1;
    if (!isMergeStrategyPolicyError(lastError) || !hasAnotherCandidate) break;

    dbg.azure('pr-auto-complete:strategy-rejected-by-policy', {
      pullRequestId: params.pullRequestId,
      rejected: strategy,
      next: uniqueCandidates[index + 1],
    });
  }

  if (!response?.ok) {
    // Azure's rejection body names no strategy, so without this context a
    // failed arm is indistinguishable from a failed policy read.
    const attempted = uniqueCandidates.filter(Boolean).join(', ');
    const context =
      params.enabled && attempted
        ? ` (requested ${requested ?? 'none'}, tried ${attempted})`
        : '';
    throw new Error(`Failed to set auto-complete${context}: ${lastError}`);
  }

  const pr: PullRequestResponse = await response.json();
  const isAutoCompleteSet = !!pr.autoCompleteSetBy;

  if (params.enabled && !isAutoCompleteSet && pr.status !== 'completed') {
    throw new Error(
      'Azure DevOps accepted the request but did not enable auto-complete',
    );
  }

  if (!params.enabled && isAutoCompleteSet) {
    throw new Error(
      'Azure DevOps accepted the request but did not cancel auto-complete',
    );
  }

  const webUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_git/${params.repoId}/pullrequest/${pr.pullRequestId}`;

  return mapPullRequestResponse(pr, webUrl);
}

export async function publishPullRequest(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ isDraft: false }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to publish pull request: ${error}`);
  }
}

export async function markPullRequestDraft(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ isDraft: true }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to mark pull request as draft: ${error}`);
  }
}

export async function getPullRequestPolicyEvaluations(params: {
  providerId: string;
  projectId: string;
  pullRequestId: number;
}): Promise<
  import('@shared/azure-devops-types').AzureDevOpsPolicyEvaluation[]
> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const artifactId = encodeURIComponent(
    `vstfs:///CodeReview/CodeReviewId/${params.projectId}/${params.pullRequestId}`,
  );
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/policy/evaluations?artifactId=${artifactId}&api-version=7.0-preview`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get policy evaluations: ${error}`);
  }

  const data: {
    value: Array<{
      evaluationId: string;
      status: string;
      configuration: {
        id: number;
        isEnabled: boolean;
        isBlocking: boolean;
        type: { id: string; displayName: string };
        settings: Record<string, unknown>;
      };
      context?: Record<string, unknown>;
    }>;
  } = await response.json();

  const enabledEvals = data.value.filter((e) => e.configuration.isEnabled);

  // Auto-complete clamps the merge strategy to the "Limit merge types" policy,
  // which it can only do if that policy actually comes back as an *evaluation*
  // here (rather than only via the policy/configurations API). When it is
  // missing the clamp silently falls open to all four strategies, so log what
  // arrived — this is the one assumption the test suite cannot verify.
  const mergeTypeEval = enabledEvals.find(
    (e) => e.configuration.type.id === MERGE_TYPE_POLICY_TYPE_ID,
  );
  dbg.azure('policy-evaluations:merge-type-policy', {
    pullRequestId: params.pullRequestId,
    found: !!mergeTypeEval,
    settings: mergeTypeEval?.configuration.settings,
    policyTypeIds: enabledEvals.map((e) => e.configuration.type.id),
  });

  // Resolve build definition names for policies that have a buildDefinitionId
  // but no displayName set
  const buildDefIds = [
    ...new Set(
      enabledEvals
        .filter(
          (e) =>
            e.configuration.settings.buildDefinitionId &&
            !e.configuration.settings.displayName,
        )
        .map((e) => e.configuration.settings.buildDefinitionId as number),
    ),
  ];

  const buildDefNames = new Map<number, string>();
  if (buildDefIds.length > 0) {
    try {
      const defsUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/definitions?definitionIds=${buildDefIds.join(',')}&api-version=7.0`;
      const defsResponse = await fetch(defsUrl, {
        headers: { Authorization: authHeader },
      });
      if (defsResponse.ok) {
        const defsData: {
          value: Array<{ id: number; name: string }>;
        } = await defsResponse.json();
        for (const def of defsData.value) {
          buildDefNames.set(def.id, def.name);
        }
      }
    } catch {
      // Fallback to type.displayName if build def lookup fails
    }
  }

  const validStatuses = new Set([
    'approved',
    'rejected',
    'running',
    'queued',
    'notApplicable',
    'broken',
  ]);

  return enabledEvals.map((e) => {
    const buildDefId = e.configuration.settings.buildDefinitionId as
      | number
      | undefined;
    const resolvedName =
      (e.configuration.settings.displayName as string | undefined) ??
      (buildDefId ? buildDefNames.get(buildDefId) : undefined) ??
      e.configuration.type.displayName;

    const status = validStatuses.has(e.status)
      ? (e.status as import('@shared/azure-devops-types').AzureDevOpsPolicyEvaluation['status'])
      : 'broken';

    return {
      evaluationId: e.evaluationId,
      status,
      isBlocking: e.configuration.isBlocking,
      configuration: {
        id: e.configuration.id,
        isEnabled: e.configuration.isEnabled,
        isBlocking: e.configuration.isBlocking,
        type: e.configuration.type,
        settings: {
          ...e.configuration.settings,
          buildDefinitionId: buildDefId,
          displayName: resolvedName,
        },
      },
      context: e.context
        ? {
            buildId: e.context.buildId as number | undefined,
            buildDefinitionId: e.context.buildDefinitionId as
              | number
              | undefined,
            isExpired: e.context.isExpired as boolean | undefined,
          }
        : undefined,
    };
  });
}

export async function requeuePolicyEvaluation(params: {
  providerId: string;
  projectId: string;
  evaluationId: string;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/policy/evaluations/${params.evaluationId}?api-version=7.0-preview`;

  dbg.azure('policy-requeue:request', {
    evaluationId: params.evaluationId,
    url,
  });

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'queued' }),
  });

  const responseText = await response.text();
  dbg.azure('policy-requeue:response', {
    status: response.status,
    ok: response.ok,
    body: responseText,
  });

  if (!response.ok) {
    throw new Error(`Failed to requeue policy evaluation: ${responseText}`);
  }
}

export async function getPullRequestWorkItems(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<AzureDevOpsWorkItem[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const refsUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/workitems?api-version=7.0`;

  const refsResponse = await fetch(refsUrl, {
    headers: { Authorization: authHeader },
  });

  if (!refsResponse.ok) {
    const error = await refsResponse.text();
    throw new Error(`Failed to fetch PR work items: ${error}`);
  }

  const refsData: { value: Array<{ id: string; url: string }> } =
    await refsResponse.json();

  if (refsData.value.length === 0) {
    return [];
  }

  const ids = refsData.value.map((ref) => ref.id);
  const batchResponse = await fetch(
    `https://dev.azure.com/${orgName}/_apis/wit/workitems?ids=${ids.join(',')}&$expand=relations&api-version=7.0`,
    {
      headers: { Authorization: authHeader },
    },
  );

  if (!batchResponse.ok) {
    const error = await batchResponse.text();
    throw new Error(`Failed to fetch PR work item details: ${error}`);
  }

  const batchData: WorkItemsBatchResponse = await batchResponse.json();

  return batchData.value.map((wi) => ({
    id: wi.id,
    url: `https://dev.azure.com/${orgName}/_workitems/edit/${wi.id}`,
    fields: mapWorkItemFields(wi.fields),
    parentId: extractParentId(wi.relations),
    childIds: extractChildIds(wi.relations),
    relatedWorkItemIds: extractRelatedWorkItemIds(wi.relations),
  }));
}

export async function getPullRequestCommits(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<AzureDevOpsCommit[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/commits?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get pull request commits: ${error}`);
  }

  const data: CommitsListResponse = await response.json();

  return data.value.map((commit) => ({
    commitId: commit.commitId,
    author: {
      name: commit.author.name,
      email: commit.author.email,
      date: commit.author.date,
    },
    comment: commit.comment,
    url: commit.url,
  }));
}

/**
 * How many commits the PR source branch is ahead of / behind its target branch.
 *
 * Azure's `diffs/commits` endpoint reports the counts relative to `baseVersion`,
 * so we pass the target branch (e.g. `main`) as the base and the PR's source
 * branch as the target: `behindCount` is then the number of commits that landed
 * on the target branch since the source branch last took from it.
 *
 * Callers that already hold the PR (the renderer always does) should pass the
 * ref names so we skip a redundant PR round-trip.
 */
export async function getPullRequestDivergence(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  sourceRefName?: string;
  targetRefName?: string;
}): Promise<AzureDevOpsBranchDivergence> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  let { sourceRefName, targetRefName } = params;
  if (!sourceRefName || !targetRefName) {
    const pr = await getPullRequest(params);
    sourceRefName = pr.sourceRefName;
    targetRefName = pr.targetRefName;
  }

  const sourceBranch = sourceRefName.replace(/^refs\/heads\//, '');
  const targetBranch = targetRefName.replace(/^refs\/heads\//, '');

  // `$top=0` only pages the `changes[]` payload; the ahead/behind counts are
  // computed over the full divergence and are unaffected.
  const url =
    `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/diffs/commits` +
    `?baseVersion=${encodeURIComponent(targetBranch)}&baseVersionType=branch` +
    `&targetVersion=${encodeURIComponent(sourceBranch)}&targetVersionType=branch` +
    `&$top=0&api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get pull request divergence: ${error}`);
  }

  const data: { aheadCount?: number; behindCount?: number } =
    await response.json();

  return {
    aheadCount: data.aheadCount ?? 0,
    behindCount: data.behindCount ?? 0,
  };
}

export async function getPullRequestChanges(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<AzureDevOpsFileChange[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const latestIteration = await getLatestPullRequestIteration({
    authHeader,
    orgName,
    projectId: params.projectId,
    repoId: params.repoId,
    pullRequestId: params.pullRequestId,
  });

  if (!latestIteration) {
    return [];
  }

  // Get changes from the latest iteration.
  // The endpoint pages (default $top is small), and it does NOT sort deletes
  // last — but any file past the first page is silently dropped if we don't
  // follow `nextSkip`, which is how deleted files went missing from the tree.
  const latestIterationId = latestIteration.id;
  const entries: ChangeResponse[] = [];
  let skip = 0;

  // Bounded so a provider that keeps echoing `nextSkip` can't spin forever.
  for (let page = 0; page < CHANGES_MAX_PAGES; page++) {
    const changesUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/iterations/${latestIterationId}/changes?api-version=7.0&$top=${CHANGES_PAGE_SIZE}&$skip=${skip}`;

    const changesResponse = await fetch(changesUrl, {
      headers: { Authorization: authHeader },
    });

    if (!changesResponse.ok) {
      const error = await changesResponse.text();
      throw new Error(`Failed to get pull request changes: ${error}`);
    }

    const data: ChangesListResponse = await changesResponse.json();
    entries.push(...(data.changeEntries ?? []));

    // Azure omits nextSkip on the last page; guard against a non-advancing
    // cursor so a malformed response ends the loop instead of repeating it.
    if (data.nextSkip == null || data.nextSkip <= skip) break;
    skip = data.nextSkip;
  }

  return entries
    .filter((change) => change.item?.path && !change.item.isFolder)
    .map((change) => ({
      path: change.item!.path,
      changeType: mapChangeType(change.changeType),
      originalPath: change.originalPath ?? change.sourceServerItem,
    }));
}

export async function getCommitChanges(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  commitId: string;
}): Promise<AzureDevOpsFileChange[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/commits/${params.commitId}/changes?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get commit changes: ${error}`);
  }

  const data: {
    changeCounts: Record<string, number>;
    changes: Array<
      ChangeResponse & {
        item?: ChangeResponse['item'] & { isFolder?: boolean };
      }
    >;
  } = await response.json();

  return data.changes
    .filter((change) => change.item?.path && !change.item.isFolder)
    .map((change) => ({
      path: change.item!.path,
      changeType: mapChangeType(change.changeType),
      originalPath: change.sourceServerItem,
    }));
}

export async function getFileContentAtCommit(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  commitId: string;
  filePath: string;
  version: 'current' | 'parent';
}): Promise<string> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  let versionId = params.commitId;

  if (params.version === 'parent') {
    // Get parent commit ID
    const commitUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/commits/${params.commitId}?api-version=7.0`;
    const commitResponse = await fetch(commitUrl, {
      headers: { Authorization: authHeader },
    });
    if (!commitResponse.ok) {
      return '';
    }
    const commitData: { parents?: string[] } = await commitResponse.json();
    if (!commitData.parents?.length) {
      return ''; // Initial commit, no parent
    }
    versionId = commitData.parents[0];
  }

  const contentUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/items?path=${encodeURIComponent(params.filePath)}&versionDescriptor.version=${encodeURIComponent(versionId)}&versionDescriptor.versionType=commit&api-version=7.0`;

  const response = await fetch(contentUrl, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    if (response.status === 404) {
      return ''; // File doesn't exist at this version (new or deleted)
    }
    const error = await response.text();
    throw new Error(`Failed to get file content at commit: ${error}`);
  }

  return response.text();
}

export async function getPullRequestFileContent(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  filePath: string;
  version: 'base' | 'head';
}): Promise<string> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const latestIteration = await getLatestPullRequestIteration({
    authHeader,
    orgName,
    projectId: params.projectId,
    repoId: params.repoId,
    pullRequestId: params.pullRequestId,
  });

  if (!latestIteration) {
    return '';
  }

  const versionCommitId =
    params.version === 'base'
      ? (latestIteration.commonRefCommit?.commitId ??
        latestIteration.targetRefCommit?.commitId)
      : latestIteration.sourceRefCommit?.commitId;

  if (!versionCommitId) {
    return '';
  }

  const contentUrl = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/items?path=${encodeURIComponent(params.filePath)}&versionDescriptor.version=${encodeURIComponent(versionCommitId)}&versionDescriptor.versionType=commit&api-version=7.0`;

  const response = await fetch(contentUrl, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    // File might not exist in base (new file) or head (deleted file)
    if (response.status === 404) {
      return '';
    }
    const error = await response.text();
    throw new Error(`Failed to get file content: ${error}`);
  }

  return response.text();
}

export async function getPullRequestThreads(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<AzureDevOpsCommentThread[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get pull request threads: ${error}`);
  }

  const data: ThreadsListResponse = await response.json();
  const iterationIds = new Set(
    data.value
      .map(
        (thread) =>
          thread.pullRequestThreadContext?.iterationContext
            ?.secondComparingIteration,
      )
      .filter((id): id is number => id !== undefined),
  );
  const sourceCommitByIteration = new Map<number, string>();

  if (iterationIds.size > 0) {
    try {
      const iterations = await getPullRequestIterations({
        authHeader,
        orgName,
        projectId: params.projectId,
        repoId: params.repoId,
        pullRequestId: params.pullRequestId,
      });

      for (const iteration of iterations) {
        if (iteration.sourceRefCommit?.commitId) {
          sourceCommitByIteration.set(
            iteration.id,
            iteration.sourceRefCommit.commitId,
          );
        }
      }
    } catch {
      // Original comment preview is optional; don't hide comments if iterations fail.
    }
  }

  return (
    data.value
      // Filter out threads that only contain system comments
      .filter((thread) => {
        if (thread.isDeleted) return false;
        // Keep thread if it has at least one non-system comment
        return thread.comments.some(
          (c) =>
            c.isDeleted !== true &&
            c.commentType !== 'system' &&
            Boolean(c.content),
        );
      })
      .map((thread) => ({
        id: thread.id,
        status: mapThreadStatus(thread.status),
        threadContext: thread.threadContext
          ? {
              filePath: thread.threadContext.filePath,
              leftFileStart: thread.threadContext.leftFileStart,
              leftFileEnd: thread.threadContext.leftFileEnd,
              rightFileStart: thread.threadContext.rightFileStart,
              rightFileEnd: thread.threadContext.rightFileEnd,
              originalCommitId:
                sourceCommitByIteration.get(
                  thread.pullRequestThreadContext?.iterationContext
                    ?.secondComparingIteration ?? -1,
                ),
            }
          : undefined,
        comments: thread.comments
          // Filter out system comments within threads
          .filter(
            (c) =>
              c.isDeleted !== true &&
              c.commentType !== 'system' &&
              Boolean(c.content),
          )
          .map(mapCommentResponse),
        isDeleted: thread.isDeleted,
      }))
  );
}

export async function addPullRequestComment(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  content: string;
}): Promise<AzureDevOpsCommentThread> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads?api-version=7.0`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      comments: [{ content: params.content, commentType: 1 }],
      status: 'active',
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to add comment: ${error}`);
  }

  const thread: ThreadResponse = await response.json();

  return {
    id: thread.id,
    status: mapThreadStatus(thread.status),
    threadContext: thread.threadContext
      ? {
          filePath: thread.threadContext.filePath,
          leftFileStart: thread.threadContext.leftFileStart,
          leftFileEnd: thread.threadContext.leftFileEnd,
          rightFileStart: thread.threadContext.rightFileStart,
          rightFileEnd: thread.threadContext.rightFileEnd,
        }
      : undefined,
    comments: thread.comments.map(mapCommentResponse),
    isDeleted: thread.isDeleted,
  };
}

export async function getWorkItem(params: {
  providerId: string;
  workItemId: number;
}): Promise<{ assignedTo?: string }> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?fields=System.AssignedTo&api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to fetch work item ${params.workItemId}: ${error}`);
  }

  const data: {
    fields: {
      'System.AssignedTo'?: { displayName: string; uniqueName: string };
    };
  } = await response.json();

  return {
    assignedTo: data.fields['System.AssignedTo']?.uniqueName,
  };
}

export async function updateWorkItemState(params: {
  providerId: string;
  workItemId: number;
  state: string;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const patchOps = [
    {
      op: 'add',
      path: '/fields/System.State',
      value: params.state,
    },
  ];

  const url = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json-patch+json',
    },
    body: JSON.stringify(patchOps),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(
      `Failed to update work item ${params.workItemId} state to ${params.state}: ${error}`,
    );
  }
}

const EDITABLE_WORK_ITEM_FIELDS = new Set([
  'System.Title',
  'System.AssignedTo',
  'System.Tags',
  'Microsoft.VSTS.Common.Priority',
  'Microsoft.VSTS.Scheduling.StoryPoints',
  'System.State',
  'System.IterationPath',
]);

export function buildWorkItemFieldPatch(params: {
  field: string;
  value: string | number | null;
}) {
  if (!EDITABLE_WORK_ITEM_FIELDS.has(params.field)) {
    throw new Error(`Work item field is not editable: ${params.field}`);
  }

  const value = typeof params.value === 'string' ? params.value.trim() : params.value;
  if (params.field === 'System.Title' && !value) {
    throw new Error('Work item title cannot be empty');
  }
  if (params.field === 'System.State' && !value) {
    throw new Error('Work item state cannot be empty');
  }
  if (params.field === 'System.IterationPath' && !value) {
    throw new Error('Work item iteration cannot be empty');
  }
  if (params.field === 'Microsoft.VSTS.Common.Priority') {
    if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 4) {
      throw new Error('Work item priority must be an integer from 1 to 4');
    }
  }
  if (params.field === 'Microsoft.VSTS.Scheduling.StoryPoints') {
    if (value !== null && value !== '' && (!Number.isInteger(Number(value)) || Number(value) < 0)) {
      throw new Error('Work item story points must be a non-negative integer');
    }
  }

  const removable =
    params.field === 'System.AssignedTo' ||
    params.field === 'System.Tags' ||
    params.field === 'Microsoft.VSTS.Scheduling.StoryPoints';
  if ((value === null || value === '') && !removable) {
    throw new Error(`Work item field cannot be empty: ${params.field}`);
  }
  return {
    op: value === null || value === '' ? 'remove' : 'add',
    path: `/fields/${params.field}`,
    ...(value === null || value === '' ? {} : { value }),
  };
}

export async function updateWorkItemField(params: {
  providerId: string;
  workItemId: number;
  field: string;
  value: string | number | null;
}): Promise<void> {
  const patch = buildWorkItemFieldPatch(params);
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const response = await fetch(
    `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`,
    {
      method: 'PATCH',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json-patch+json',
      },
      body: JSON.stringify([patch]),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Failed to update work item ${params.workItemId}: ${await response.text()}`,
    );
  }
}

export function buildWorkItemBoardColumnPatch(params: {
  column: string;
  state: string;
  isDone: boolean;
  columnFieldReferenceName: string;
  doneFieldReferenceName: string;
}) {
  const column = params.column.trim();
  const state = params.state.trim();
  if (!column) throw new Error('Work item board column cannot be empty');
  if (!state) throw new Error('Work item state cannot be empty');

  return [
    { op: 'add', path: '/fields/System.State', value: state },
    {
      op: 'add',
      path: `/fields/${params.columnFieldReferenceName}`,
      value: column,
    },
    {
      op: 'add',
      path: `/fields/${params.doneFieldReferenceName}`,
      value: params.isDone,
    },
  ];
}

export function resolveWorkItemBoardColumnUpdate(params: {
  columns: AzureDevOpsBoardColumn[];
  workItemType: string;
  column: string;
}) {
  const columnName = params.column.trim();
  const column = params.columns.find((candidate) => candidate.name === columnName);
  if (!column) throw new Error(`Board column not found: ${columnName}`);
  const state = column.stateMappings[params.workItemType];
  if (!state) {
    throw new Error(
      `Board column ${column.name} is not mapped for ${params.workItemType}`,
    );
  }
  return {
    column: column.name,
    state,
    isDone: false,
  };
}

export async function updateWorkItemBoardColumn(params: {
  providerId: string;
  projectId: string;
  projectName: string;
  workItemId: number;
  column: string;
  teamId: string;
  boardId: string;
}): Promise<void> {
  const workItem = await getWorkItemById({
    providerId: params.providerId,
    workItemId: params.workItemId,
  });
  if (!workItem) throw new Error(`Work item not found: ${params.workItemId}`);
  const teamProject = getTeamProject(workItem);
  if (
    teamProject &&
    teamProject.toLowerCase() !== params.projectName.toLowerCase()
  ) {
    throw new Error(`Work item ${params.workItemId} does not belong to ${params.projectName}`);
  }
  const boardConfiguration = await getBoardConfigurationById({
    providerId: params.providerId,
    projectName: params.projectName,
    teamId: params.teamId,
    boardId: params.boardId,
  });
  if (!boardConfiguration) {
    throw new Error(`No writable board configuration found for ${params.projectName}`);
  }
  const update = resolveWorkItemBoardColumnUpdate({
    columns: boardConfiguration.columns,
    workItemType: getWorkItemType(workItem),
    column: params.column,
  });
  const patch = buildWorkItemBoardColumnPatch({
    ...update,
    columnFieldReferenceName: boardConfiguration.columnFieldReferenceName,
    doneFieldReferenceName: boardConfiguration.doneFieldReferenceName,
  });
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const response = await fetch(
    `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`,
    {
      method: 'PATCH',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json-patch+json',
      },
      body: JSON.stringify(patch),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Failed to move work item ${params.workItemId} to ${update.column}: ${await response.text()}`,
    );
  }
}

export async function activateWorkItem(params: {
  providerId: string;
  workItemId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  // Check if work item is currently unassigned
  const workItem = await getWorkItem(params);

  // Build patch operations
  const patchOps: Array<{ op: string; path: string; value: string }> = [
    {
      op: 'add',
      path: '/fields/System.State',
      value: 'Active',
    },
  ];

  // Only assign if currently unassigned
  if (!workItem.assignedTo) {
    const currentUser = await getCurrentUser(params.providerId);
    patchOps.push({
      op: 'add',
      path: '/fields/System.AssignedTo',
      value: currentUser.emailAddress,
    });
  }

  const url = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json-patch+json',
    },
    body: JSON.stringify(patchOps),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(
      `Failed to activate work item ${params.workItemId}: ${error}`,
    );
  }
}

export async function getPullRequestActivityMetadata(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
}): Promise<{
  lastCommitDate: string | null;
  lastThreadActivityDate: string | null;
  activeThreadCount: number;
  unresolvedCommentCount: number;
  resolvedThreadCount: number;
}> {
  const [commits, threads] = await Promise.all([
    getPullRequestCommits(params),
    getPullRequestThreads(params),
  ]);

  // Latest commit date (commits are returned newest-first by Azure DevOps)
  const lastCommitDate = commits.length > 0 ? commits[0].author.date : null;

  // Find max lastUpdatedDate across all comments in all threads
  let lastThreadActivityDate: string | null = null;
  const threadCounts = getPullRequestThreadCounts(threads);

  for (const thread of threads) {
    if (
      thread.isDeleted ||
      !thread.comments.some((comment) => comment.commentType !== 'system')
    ) {
      continue;
    }
    for (const comment of thread.comments) {
      if (
        !lastThreadActivityDate ||
        comment.lastUpdatedDate > lastThreadActivityDate
      ) {
        lastThreadActivityDate = comment.lastUpdatedDate;
      }
    }
  }

  return {
    lastCommitDate,
    lastThreadActivityDate,
    activeThreadCount: threadCounts.active,
    unresolvedCommentCount: threadCounts.unresolvedComments,
    resolvedThreadCount: threadCounts.resolved,
  };
}

function getPullRequestThreadCounts(threads: AzureDevOpsCommentThread[]) {
  let active = 0;
  let unresolvedComments = 0;
  let resolved = 0;

  for (const thread of threads) {
    const comments = thread.comments.filter(
      (comment) => comment.commentType !== 'system',
    );
    const isActive =
      thread.status === 'active' ||
      thread.status === 'pending' ||
      thread.status === 'unknown';
    if (!thread.isDeleted && comments.length > 0 && isActive) {
      active++;
      unresolvedComments += comments.length;
    } else if (!thread.isDeleted && comments.length > 0) {
      resolved++;
    }
  }

  return { active, unresolvedComments, resolved };
}

export async function addThreadReply(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  threadId: number;
  content: string;
}): Promise<AzureDevOpsComment> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads/${params.threadId}/comments?api-version=7.0`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      content: params.content,
      parentCommentId: 1,
      commentType: 1,
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to add thread reply: ${error}`);
  }

  const comment: CommentResponse = await response.json();

  return mapCommentResponse(comment);
}

export async function setThreadCommentLike(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  threadId: number;
  commentId: number;
  liked: boolean;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads/${params.threadId}/comments/${params.commentId}/likes?api-version=7.1`;

  const response = await fetch(url, {
    method: params.liked ? 'POST' : 'DELETE',
    headers: { Authorization: authHeader },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to update comment like: ${error}`);
  }
}

export async function deleteThreadComment(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  threadId: number;
  commentId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads/${params.threadId}/comments/${params.commentId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: authHeader,
    },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to delete thread comment: ${error}`);
  }
}

export async function updateThreadComment(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  threadId: number;
  commentId: number;
  content: string;
}): Promise<AzureDevOpsComment> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads/${params.threadId}/comments/${params.commentId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ content: params.content }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to update thread comment: ${error}`);
  }

  const comment: CommentResponse = await response.json();

  return mapCommentResponse(comment);
}

const THREAD_STATUS_MAP: Record<string, number> = {
  active: 1,
  fixed: 2,
  wontFix: 3,
  closed: 4,
  byDesign: 5,
  pending: 6,
};

export async function updateThreadStatus(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  threadId: number;
  status: string;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads/${params.threadId}?api-version=7.0`;

  const statusValue = THREAD_STATUS_MAP[params.status] ?? 1;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      status: statusValue,
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to update thread status: ${error}`);
  }
}

export async function addPullRequestFileComment(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  filePath: string;
  line: number;
  lineEnd?: number;
  content: string;
}): Promise<AzureDevOpsCommentThread> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/pullrequests/${params.pullRequestId}/threads?api-version=7.0`;

  const endLine = params.lineEnd ?? params.line;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      comments: [{ content: params.content, commentType: 1 }],
      status: 'active',
      threadContext: {
        filePath: params.filePath.startsWith('/')
          ? params.filePath
          : `/${params.filePath}`,
        rightFileStart: { line: params.line, offset: 1 },
        rightFileEnd: { line: endLine, offset: 1 },
      },
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to add file comment: ${error}`);
  }

  const thread: ThreadResponse = await response.json();

  return {
    id: thread.id,
    status: mapThreadStatus(thread.status),
    threadContext: thread.threadContext
      ? {
          filePath: thread.threadContext.filePath,
          leftFileStart: thread.threadContext.leftFileStart,
          leftFileEnd: thread.threadContext.leftFileEnd,
          rightFileStart: thread.threadContext.rightFileStart,
          rightFileEnd: thread.threadContext.rightFileEnd,
        }
      : undefined,
    comments: thread.comments.map(mapCommentResponse),
    isDeleted: thread.isDeleted,
  };
}

// ─── Pipeline & Release Tracking APIs ────────────────────────────────

const PIPELINE_API_TIMEOUT_MS = 15_000;

export async function listBuildDefinitions(params: {
  providerId: string;
  projectId: string;
}): Promise<AzureBuildDefinition[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/definitions?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to list build definitions: ${error}`);
  }

  const data: { value: AzureBuildDefinition[] } = await response.json();
  return data.value;
}

export async function listReleaseDefinitions(params: {
  providerId: string;
  projectId: string;
}): Promise<AzureReleaseDefinition[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://vsrm.dev.azure.com/${orgName}/${params.projectId}/_apis/release/definitions?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to list release definitions: ${error}`);
  }

  const data: { value: AzureReleaseDefinition[] } = await response.json();
  return data.value;
}

export async function listBuilds(params: {
  providerId: string;
  projectId: string;
  definitionId: number;
  minId?: number;
}): Promise<AzureBuildRun[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  let url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/builds?definitions=${params.definitionId}&$top=50&api-version=7.0`;
  if (params.minId) {
    url += `&minId=${params.minId}`;
  }

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to list builds: ${error}`);
  }

  const data: { value: AzureBuildRun[] } = await response.json();
  return data.value;
}

export async function listReleases(params: {
  providerId: string;
  projectId: string;
  definitionId: number;
  minCreatedTime?: string;
}): Promise<AzureRelease[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  let url = `https://vsrm.dev.azure.com/${orgName}/${params.projectId}/_apis/release/releases?definitionId=${params.definitionId}&$top=50&api-version=7.0`;
  if (params.minCreatedTime) {
    url += `&minCreatedTime=${encodeURIComponent(params.minCreatedTime)}`;
  }

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to list releases: ${error}`);
  }

  const data: { value: AzureRelease[] } = await response.json();
  return data.value;
}

export async function getBuild(params: {
  providerId: string;
  projectId: string;
  buildId: number;
}): Promise<AzureBuildDetail> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/builds/${params.buildId}?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get build: ${error}`);
  }

  return response.json();
}

export async function getBuildTimeline(params: {
  providerId: string;
  projectId: string;
  buildId: number;
}): Promise<AzureBuildTimeline> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/builds/${params.buildId}/timeline?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get build timeline: ${error}`);
  }

  return response.json();
}

export async function getBuildLog(params: {
  providerId: string;
  projectId: string;
  buildId: number;
  logId: number;
}): Promise<string> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/builds/${params.buildId}/logs/${params.logId}?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader, Accept: 'text/plain' },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get build log: ${error}`);
  }

  return response.text();
}

export async function getRelease(params: {
  providerId: string;
  projectId: string;
  releaseId: number;
}): Promise<AzureReleaseDetail> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://vsrm.dev.azure.com/${orgName}/${params.projectId}/_apis/release/releases/${params.releaseId}?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get release: ${error}`);
  }

  return response.json();
}

export async function listBranches(params: {
  providerId: string;
  projectId: string;
  repoId: string;
}): Promise<AzureGitRef[]> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/git/repositories/${params.repoId}/refs?filter=heads/&api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to list branches: ${error}`);
  }

  const data: { value: AzureGitRef[] } = await response.json();
  return data.value;
}

/** Maximum YAML response size to accept (1 MB). */
const MAX_YAML_CONTENT_LENGTH = 1_048_576;

export async function getBuildDefinitionDetail(params: {
  providerId: string;
  projectId: string;
  definitionId: number;
}): Promise<AzureBuildDefinitionDetail> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/definitions/${params.definitionId}?api-version=7.0`;

  const response = await fetch(url, {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get build definition: ${error}`);
  }

  return response.json();
}

export async function getYamlPipelineParameters(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  yamlFilename: string;
  branch: string;
}): Promise<YamlPipelineParameter[]> {
  validateYamlFilename(params.yamlFilename);

  if (
    !params.providerId ||
    !params.projectId ||
    !params.repoId ||
    !params.branch
  ) {
    throw new Error(
      'All parameters (providerId, projectId, repoId, branch) are required',
    );
  }

  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const yamlPath = params.yamlFilename.startsWith('/')
    ? params.yamlFilename
    : `/${params.yamlFilename}`;
  const branch = params.branch.replace('refs/heads/', '');

  const yamlUrl = new URL(
    `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(params.projectId)}/_apis/git/repositories/${encodeURIComponent(params.repoId)}/items`,
  );
  yamlUrl.searchParams.set('path', yamlPath);
  yamlUrl.searchParams.set('versionDescriptor.version', branch);
  yamlUrl.searchParams.set('versionDescriptor.versionType', 'branch');
  yamlUrl.searchParams.set('api-version', '7.0');

  const yamlResponse = await fetch(yamlUrl.toString(), {
    headers: { Authorization: authHeader },
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!yamlResponse.ok) {
    console.warn(
      `[pipelines] Failed to fetch YAML file ${params.yamlFilename} on branch ${branch}: ${yamlResponse.status} ${yamlResponse.statusText}`,
    );
    return [];
  }

  // Check Content-Length before buffering the entire response into memory
  // to avoid exhausting memory on unexpectedly large files.
  const contentLength = yamlResponse.headers.get('content-length');
  if (contentLength && parseInt(contentLength, 10) > MAX_YAML_CONTENT_LENGTH) {
    console.warn(
      `[pipelines] YAML response too large (${contentLength} bytes), skipping`,
    );
    return [];
  }

  return parseYamlParameters(await yamlResponse.text());
}

export async function queueBuild(params: {
  providerId: string;
  projectId: string;
  definitionId: number;
  sourceBranch: string;
  parameters?: Record<string, string>;
  templateParameters?: Record<string, string>;
}): Promise<AzureBuildRun> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/builds?api-version=7.0`;

  const sourceBranch = params.sourceBranch.startsWith('refs/heads/')
    ? params.sourceBranch
    : `refs/heads/${params.sourceBranch}`;

  const body: Record<string, unknown> = {
    definition: { id: params.definitionId },
    sourceBranch,
  };
  if (params.parameters) {
    body.parameters = JSON.stringify(params.parameters);
  }
  if (params.templateParameters) {
    body.templateParameters = params.templateParameters;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to queue build: ${error}`);
  }

  return response.json();
}

export async function createRelease(params: {
  providerId: string;
  projectId: string;
  definitionId: number;
  description?: string;
}): Promise<AzureRelease> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://vsrm.dev.azure.com/${orgName}/${params.projectId}/_apis/release/releases?api-version=7.0`;

  const body: Record<string, unknown> = {
    definitionId: params.definitionId,
  };
  if (params.description) {
    body.description = params.description;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to create release: ${error}`);
  }

  return response.json();
}

export async function cancelBuild(params: {
  providerId: string;
  projectId: string;
  buildId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);
  const url = `https://dev.azure.com/${orgName}/${params.projectId}/_apis/build/builds/${params.buildId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'cancelling' }),
    signal: AbortSignal.timeout(PIPELINE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to cancel build: ${error}`);
  }
}

export async function linkWorkItemToPr(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  workItemId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  const artifactUrl = `vstfs:///Git/PullRequestId/${params.projectId}%2F${params.repoId}%2F${params.pullRequestId}`;

  const patchOps = [
    {
      op: 'add',
      path: '/relations/-',
      value: {
        rel: 'ArtifactLink',
        url: artifactUrl,
        attributes: {
          name: 'Pull Request',
        },
      },
    },
  ];

  const url = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json-patch+json',
    },
    body: JSON.stringify(patchOps),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(
      `Failed to link work item ${params.workItemId} to PR: ${error}`,
    );
  }
}

export async function unlinkWorkItemFromPr(params: {
  providerId: string;
  projectId: string;
  repoId: string;
  pullRequestId: number;
  workItemId: number;
}): Promise<void> {
  const { authHeader, orgName } = await getProviderAuth(params.providerId);

  // Fetch work item with relations to find the relation index
  const wiUrl = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?$expand=relations&api-version=7.0`;

  const wiResponse = await fetch(wiUrl, {
    headers: { Authorization: authHeader },
  });

  if (!wiResponse.ok) {
    const error = await wiResponse.text();
    throw new Error(`Failed to fetch work item ${params.workItemId}: ${error}`);
  }

  const wiData: {
    relations?: Array<{ rel: string; url: string }>;
  } = await wiResponse.json();

  // Find the relation index matching our PR artifact link
  const artifactUrl = `vstfs:///Git/PullRequestId/${params.projectId}%2F${params.repoId}%2F${params.pullRequestId}`;

  const relationIndex = wiData.relations?.findIndex(
    (r) => r.rel === 'ArtifactLink' && r.url === artifactUrl,
  );

  if (relationIndex === undefined || relationIndex === -1) {
    // Already unlinked
    return;
  }

  const patchOps = [
    {
      op: 'remove',
      path: `/relations/${relationIndex}`,
    },
  ];

  const url = `https://dev.azure.com/${orgName}/_apis/wit/workitems/${params.workItemId}?api-version=7.0`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json-patch+json',
    },
    body: JSON.stringify(patchOps),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(
      `Failed to unlink work item ${params.workItemId} from PR: ${error}`,
    );
  }
}
