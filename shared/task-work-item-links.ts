import { parseAzureOrgId } from './work-activity-utils';

import type { Task } from './types';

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

export function getTaskWorkItemIdsForAzurePr(
  task: Pick<Task, 'workItemIds' | 'workItemUrls'>,
  repoBaseUrl: string,
): string[] {
  const org = parseAzureOrgId(repoBaseUrl)?.toLowerCase();
  if (!org || !task.workItemIds?.length) return [];

  const urlsById = getTaskWorkItemUrlsById(task.workItemUrls);
  return task.workItemIds.filter(
    (id) => parseAzureOrgId(urlsById.get(id) ?? null)?.toLowerCase() === org,
  );
}
