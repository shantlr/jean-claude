import { parseAzureOrgId } from './work-activity-utils';

import type { Project, Task } from './types';

export function getTaskWorkItemUrlsById(
  urls: readonly string[] | null | undefined,
): Map<string, string> {
  const urlsById = new Map<string, string>();
  for (const url of urls ?? []) {
    if (!url) continue;
    try {
      const { protocol, pathname } = new URL(url);
      if (protocol !== 'https:' && protocol !== 'http:') continue;
      const id = /\/(?:_workitems\/edit|_apis\/wit\/workitems)\/(\d+)\/?$/i.exec(
        pathname,
      )?.[1];
      if (id) urlsById.set(id, url);
    } catch {
      continue;
    }
  }
  return urlsById;
}

/** Whether the project's board and repository are the same Azure project. */
export function boardSharesRepoProject(
  project: Pick<
    Project,
    | 'workItemProviderId'
    | 'workItemProjectId'
    | 'repoProviderId'
    | 'repoProjectId'
  >,
): boolean {
  return (
    !!project.repoProviderId &&
    !!project.repoProjectId &&
    project.workItemProviderId === project.repoProviderId &&
    project.workItemProjectId === project.repoProjectId
  );
}

export function getTaskWorkItemIdsForAzurePr({
  task,
  repoBaseUrl,
  linkIdsWithoutUrl,
}: {
  task: Pick<Task, 'workItemIds' | 'workItemUrls'>;
  repoBaseUrl: string;
  /**
   * Ids without a usable saved URL can't be checked against the repository's
   * organization; pass `boardSharesRepoProject(project)` to vouch for them.
   */
  linkIdsWithoutUrl: boolean;
}): string[] {
  const org = parseAzureOrgId(repoBaseUrl)?.toLowerCase();
  if (!org || !task.workItemIds?.length) return [];

  const urlsById = getTaskWorkItemUrlsById(task.workItemUrls);
  return task.workItemIds.filter((id) => {
    const url = urlsById.get(id);
    return url
      ? parseAzureOrgId(url)?.toLowerCase() === org
      : linkIdsWithoutUrl;
  });
}
