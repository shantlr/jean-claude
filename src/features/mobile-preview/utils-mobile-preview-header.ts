import {
  isMobilePreviewProjectEnabled,
  type Project,
} from '@shared/types';
import { parseProjectRootRunId, type RunStatus } from '@shared/run-command-types';

import { parseMobileDevServerCommandId } from '@/lib/mobile-preview-runtime';

export function getMobilePreviewHeaderState({
  projects,
  runCommandRunning,
}: {
  projects: readonly Project[];
  runCommandRunning: Readonly<Record<string, RunStatus>>;
}) {
  let runningCount = 0;
  for (const [taskId, status] of Object.entries(runCommandRunning)) {
    if (parseProjectRootRunId(taskId)) continue;
    for (const command of status.commands) {
      if (
        command.status === 'running' &&
        parseMobileDevServerCommandId(command.id)
      ) {
        runningCount += 1;
      }
    }
  }

  return {
    runningCount,
    isVisible:
      runningCount > 0 ||
      projects.some((project) =>
        isMobilePreviewProjectEnabled(project.mobilePreviewConfig),
      ),
  };
}
