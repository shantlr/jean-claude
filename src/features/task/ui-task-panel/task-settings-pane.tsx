import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Pencil,
  RotateCcw,
  Shield,
  Wand2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';



import { isPrReviewChatStepMeta, type TaskStep } from '@shared/types';
import {
  useSetTaskBranchName,
  useSetTaskSourceBranch,
} from '@/hooks/use-tasks';
import { BranchSelect } from '@/common/ui/branch-select';
import { Button } from '@/common/ui/button';
import { cleanIpcError } from '@/lib/ipc-error';
import { IconButton } from '@/common/ui/icon-button';
import { Input } from '@/common/ui/input';
import { Separator } from '@/common/ui/separator';
import type { Skill } from '@shared/skill-types';
import { useProjectBranches } from '@/hooks/use-projects';
import { useSkills } from '@/hooks/use-skills';
import { api } from '@/lib/api';
import { useTaskMessagesStore } from '@/stores/task-messages';


import { TASK_PANEL_HEADER_HEIGHT_CLS } from './constants';

function SkillItem({ skill }: { skill: Skill }) {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <div
      className="hover:bg-glass-light cursor-pointer rounded px-2 py-1"
      onClick={() => setIsExpanded(!isExpanded)}
    >
      <div className="flex items-center gap-1.5">
        {isExpanded ? (
          <ChevronDown className="text-ink-3 h-3 w-3 shrink-0" />
        ) : (
          <ChevronRight className="text-ink-3 h-3 w-3 shrink-0" />
        )}
        <Wand2 className="text-acc-ink h-3 w-3 shrink-0" />
        <span className="text-ink-1 min-w-0 flex-1 truncate text-xs">
          {skill.name}
        </span>
      </div>
      {isExpanded && (
        <p className="text-ink-3 mt-1 mr-2 ml-[30px] text-[11px] leading-relaxed">
          {skill.description || 'No description available.'}
        </p>
      )}
    </div>
  );
}

interface SkillGroup {
  key: string;
  label: string;
  className: string;
  skills: Skill[];
}

function groupSkills(skills: Skill[]): SkillGroup[] {
  const groups: SkillGroup[] = [];

  // Group by source, with plugins further grouped by pluginName
  const projectSkills = skills.filter((s) => s.source === 'project');
  const userSkills = skills.filter((s) => s.source === 'user');
  const pluginSkills = skills.filter((s) => s.source === 'plugin');

  // Group plugin skills by pluginName
  const pluginsByName = new Map<string, Skill[]>();
  for (const skill of pluginSkills) {
    const name = skill.pluginName ?? 'plugin';
    const existing = pluginsByName.get(name) ?? [];
    existing.push(skill);
    pluginsByName.set(name, existing);
  }

  // Add groups in priority order: project > user > plugins
  if (projectSkills.length > 0) {
    groups.push({
      key: 'project',
      label: 'Project',
      className: 'text-status-done',
      skills: projectSkills,
    });
  }

  if (userSkills.length > 0) {
    groups.push({
      key: 'user',
      label: 'User',
      className: 'text-acc-ink',
      skills: userSkills,
    });
  }

  for (const [pluginName, skills] of pluginsByName) {
    groups.push({
      key: `plugin-${pluginName}`,
      label: pluginName,
      className: 'text-status-run',
      skills,
    });
  }

  return groups;
}

function SkillGroupSection({ group }: { group: SkillGroup }) {
  return (
    <div>
      <div className="mb-1 px-2">
        <span
          className={`text-[10px] font-medium uppercase ${group.className}`}
        >
          {group.label}
        </span>
      </div>
      <div className="space-y-0.5">
        {group.skills.map((skill) => (
          <SkillItem key={`${skill.source}-${skill.name}`} skill={skill} />
        ))}
      </div>
    </div>
  );
}

function SkillsList({ taskId, stepId }: { taskId: string; stepId?: string }) {
  const { data: skills, isLoading, error } = useSkills({ taskId, stepId });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-2">
        <Loader2 className="text-ink-3 h-3 w-3 animate-spin" />
      </div>
    );
  }

  if (error) {
    return <p className="text-status-fail text-xs">Failed to load skills</p>;
  }

  if (!skills || skills.length === 0) {
    return <p className="text-ink-4 text-xs">No skills available.</p>;
  }

  const groups = groupSkills(skills);

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <SkillGroupSection key={group.key} group={group} />
      ))}
    </div>
  );
}

function TaskBranchEditor({
  taskId,
  taskBranchName,
}: {
  taskId: string;
  taskBranchName: string;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [value, setValue] = useState(taskBranchName);
  const [error, setError] = useState<string | null>(null);
  const setBranchName = useSetTaskBranchName();

  const startEditing = () => {
    setValue(taskBranchName);
    setError(null);
    setIsEditing(true);
  };

  const cancel = () => {
    setIsEditing(false);
    setError(null);
  };

  const submit = () => {
    const next = value.trim();
    if (!next || next === taskBranchName) {
      cancel();
      return;
    }
    setBranchName.mutate(
      { taskId, branchName: next },
      {
        onSuccess: () => {
          setError(null);
          setIsEditing(false);
        },
        onError: (mutationError) =>
          setError(cleanIpcError(mutationError) || 'Failed to rename branch'),
      },
    );
  };

  if (!isEditing) {
    return (
      <div className="bg-bg-1 flex items-center gap-2 rounded-md px-3 py-2.5">
        <GitBranch className="text-ink-3 h-4 w-4 shrink-0" />
        <span className="text-ink-1 min-w-0 flex-1 truncate text-sm">
          {taskBranchName}
        </span>
        <IconButton
          onClick={startEditing}
          size="sm"
          icon={<Pencil />}
          tooltip="Rename task branch"
        />
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Input
          size="sm"
          autoFocus
          value={value}
          error={Boolean(error)}
          disabled={setBranchName.isPending}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit();
            if (event.key === 'Escape') cancel();
          }}
          className="min-w-0 flex-1"
          placeholder="Task branch name..."
        />
        <IconButton
          onClick={submit}
          size="sm"
          disabled={setBranchName.isPending}
          icon={setBranchName.isPending ? <Loader2 /> : <Check />}
          tooltip="Rename branch"
        />
        <IconButton
          onClick={cancel}
          size="sm"
          disabled={setBranchName.isPending}
          icon={<X />}
          tooltip="Cancel"
        />
      </div>
      {error && <p className="text-status-fail text-[11px]">{error}</p>}
    </div>
  );
}

type RestartStatus =
  | { kind: 'idle' }
  | { kind: 'confirming' }
  | { kind: 'pending' }
  | { kind: 'done'; stoppedLiveProcess: boolean }
  | { kind: 'error'; message: string };

function RestartSessionSection({ step }: { step: TaskStep | null }) {
  const [status, setStatus] = useState<RestartStatus>({ kind: 'idle' });
  const [prevStepStatus, setPrevStepStatus] = useState(step?.status);
  const queryClient = useQueryClient();
  const stepId = step?.id;
  const backgroundTaskCount = useTaskMessagesStore((state) =>
    stepId ? (state.backgroundTasksByStepId[stepId]?.length ?? 0) : 0,
  );
  const queuedPromptCount = useTaskMessagesStore((state) =>
    stepId ? (state.steps[stepId]?.queuedPrompts.length ?? 0) : 0,
  );
  const isRunning = step?.status === 'running';

  // A new run started since the restart: the "next message" hint is stale.
  if (step?.status !== prevStepStatus) {
    setPrevStepStatus(step?.status);
    if (isRunning && status.kind === 'done') setStatus({ kind: 'idle' });
  }

  // Everything the restart is about to kill, so it never happens silently.
  const sideEffects = [
    isRunning && 'interrupt the current turn',
    backgroundTaskCount > 0 &&
      `kill ${backgroundTaskCount} background job${backgroundTaskCount > 1 ? 's' : ''}`,
    queuedPromptCount > 0 &&
      `drop ${queuedPromptCount} queued prompt${queuedPromptCount > 1 ? 's' : ''}`,
  ].filter((effect): effect is string => Boolean(effect));

  const restart = async () => {
    if (!step) return;
    setStatus({ kind: 'pending' });
    try {
      const result = await api.agent.restartSession(step.id);
      setStatus({ kind: 'done', ...result });
    } catch (error) {
      setStatus({
        kind: 'error',
        message: cleanIpcError(error) || 'Failed to restart session',
      });
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['tasks', step.taskId] });
    }
  };

  const handleClick = () => {
    if (sideEffects.length > 0 && status.kind !== 'confirming') {
      setStatus({ kind: 'confirming' });
      return;
    }
    void restart();
  };

  const isConfirming = status.kind === 'confirming';

  return (
    <section>
      <h4 className="text-ink-3 mb-3 text-xs font-medium tracking-wide uppercase">
        Session
      </h4>
      <div className="flex items-center gap-1">
        <Button
          onClick={handleClick}
          variant={isConfirming ? 'danger' : 'secondary'}
          size="md"
          disabled={!step || status.kind === 'pending'}
          icon={
            status.kind === 'pending' ? (
              <Loader2 className="animate-spin" />
            ) : (
              <RotateCcw />
            )
          }
          className="min-w-0 flex-1 justify-start"
        >
          {isConfirming ? 'Confirm Restart' : 'Restart Session'}
        </Button>
        {isConfirming && (
          <IconButton
            onClick={() => setStatus({ kind: 'idle' })}
            size="sm"
            icon={<X />}
            tooltip="Cancel"
          />
        )}
      </div>
      <p className="text-ink-4 mt-2 text-[11px] leading-relaxed">
        {status.kind === 'done'
          ? status.stoppedLiveProcess
            ? 'Agent process stopped. Your next message starts a fresh process with the same conversation.'
            : 'No live agent process. Your next message already starts a fresh process.'
          : 'Restarts the agent process for the active step so MCP servers, skills and settings reload. Conversation context is kept.'}
      </p>
      {sideEffects.length > 0 && status.kind !== 'done' && (
        <p className="text-status-run mt-1 text-[11px] leading-relaxed">
          This will {sideEffects.join(', ')}.
        </p>
      )}
      {status.kind === 'error' && (
        <p className="text-status-fail mt-1 text-[11px]">{status.message}</p>
      )}
    </section>
  );
}

export function TaskSettingsPane({
  activeStep,
  sourceBranch,
  sourceCommit,
  taskId,
  projectId,
  taskBranchName,
  canEditSourceBranch = false,
  onRemoveTool,
  onClose,
  onOpenDebugMessages,
}: {
  activeStep: TaskStep | null;
  sourceBranch: string | null;
  sourceCommit: string | null;
  taskId: string;
  projectId?: string;
  taskBranchName?: string | null;
  canEditSourceBranch?: boolean;
  onRemoveTool: ({
    toolName,
    pattern,
  }: {
    toolName: string;
    pattern?: string;
  }) => void | Promise<void>;
  onClose: () => void;
  onOpenDebugMessages: () => void;
}) {
  const [copiedCommit, setCopiedCommit] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);
  const { data: branches, isLoading: branchesLoading } = useProjectBranches(
    canEditSourceBranch ? (projectId ?? null) : null,
  );
  const setSourceBranch = useSetTaskSourceBranch();
  const selectableBranches = useMemo(
    () => (branches ?? []).filter((branch) => branch.name !== taskBranchName),
    [branches, taskBranchName],
  );

  const handleSourceBranchChange = (branch: string) => {
    if (branch === sourceBranch) return;
    setBranchError(null);
    setSourceBranch.mutate(
      { taskId, sourceBranch: branch },
      {
        onSuccess: () => setBranchError(null),
        onError: (error) =>
          setBranchError(cleanIpcError(error) || 'Failed to update branch'),
      },
    );
  };

  const isReviewChat = isPrReviewChatStepMeta(activeStep?.meta);
  const sessionRules = activeStep?.sessionRules ?? {};

  const handleCopyCommit = async () => {
    if (sourceCommit) {
      await navigator.clipboard.writeText(sourceCommit);
      setCopiedCommit(true);
      setTimeout(() => setCopiedCommit(false), 2000);
    }
  };

  return (
    <div className="panel-edge-shadow bg-bg-0 flex h-full w-80 flex-col">
      {/* Header */}
      <div
        className={clsx(
          'flex shrink-0 items-center justify-between px-4 py-2',
          TASK_PANEL_HEADER_HEIGHT_CLS,
        )}
      >
        <h3 className="text-ink-1 text-sm font-medium">Task Settings</h3>
        <IconButton onClick={onClose} size="sm" icon={<X />} tooltip="Close" />
      </div>
      <Separator />

      {/* Content */}
      <div className="flex-1 space-y-6 overflow-auto p-4">
        {/* Source Info Section */}
        {(sourceBranch || sourceCommit || canEditSourceBranch) && (
          <section>
            <h4 className="text-ink-3 mb-3 text-xs font-medium tracking-wide uppercase">
              Source
            </h4>
            <div className="space-y-2">
              {canEditSourceBranch && taskBranchName && (
                <div className="space-y-1">
                  <span className="text-ink-4 block text-[10px] font-medium tracking-wide uppercase">
                    Task branch
                  </span>
                  <TaskBranchEditor
                    key={taskBranchName}
                    taskId={taskId}
                    taskBranchName={taskBranchName}
                  />
                </div>
              )}
              {canEditSourceBranch ? (
                <div className="space-y-1">
                  <span className="text-ink-4 block pt-1 text-[10px] font-medium tracking-wide uppercase">
                    Source branch
                  </span>
                  <BranchSelect
                    branches={selectableBranches}
                    branchesLoading={branchesLoading}
                    value={sourceBranch ?? undefined}
                    onChange={handleSourceBranchChange}
                    disabled={setSourceBranch.isPending}
                    placeholder="Select source branch..."
                    size="sm"
                  />
                  {branchError && (
                    <p className="text-status-fail text-[11px]">{branchError}</p>
                  )}
                </div>
              ) : (
                sourceBranch && (
                  <div className="bg-bg-1 flex items-center gap-2 rounded-md px-3 py-2.5">
                    <GitBranch className="text-ink-3 h-4 w-4" />
                    <span className="text-ink-1 text-sm">{sourceBranch}</span>
                  </div>
                )
              )}
              {sourceCommit && (
                <div className="bg-bg-1 flex items-center gap-2 rounded-md px-3 py-2.5">
                  <GitCommitHorizontal className="text-ink-3 h-4 w-4" />
                  <span className="text-ink-1 flex-1 truncate font-mono text-sm">
                    {sourceCommit.slice(0, 8)}
                  </span>
                  <IconButton
                    onClick={handleCopyCommit}
                    size="sm"
                    icon={
                      copiedCommit ? (
                        <Check className="text-status-done" />
                      ) : (
                        <Copy />
                      )
                    }
                    tooltip="Copy full commit hash"
                  />
                </div>
              )}
            </div>
          </section>
        )}

        {/* Active-step session permissions */}
        <section>
          <h4 className="text-ink-3 mb-3 text-xs font-medium tracking-wide uppercase">
            Active Session Permissions
          </h4>
          {!activeStep ? (
            <p className="text-ink-4 text-xs">
              Add or select a step to view its session permissions.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="bg-bg-1 flex items-center gap-2 rounded-md px-3 py-2">
                <span className="text-ink-1 min-w-0 flex-1 truncate text-sm">
                  {activeStep.name}
                </span>
                <span className="text-ink-3 shrink-0 text-[10px] font-medium uppercase">
                  {isReviewChat ? 'Review chat' : 'Step'}
                </span>
              </div>
              {isReviewChat && (
                <p className="text-ink-4 text-xs leading-relaxed">
                  Review chat permissions are read-only to keep pull request
                  review conversations safely scoped.
                </p>
              )}
              {Object.keys(sessionRules).length === 0 ? (
            <p className="text-ink-4 text-xs">
              No tools are currently allowed for this session. Tools will appear
              here when you use &quot;Allow for Session&quot; on a permission
              request.
            </p>
          ) : (
            <div className="space-y-1">
              {Object.entries(sessionRules).map(([tool, config]) => {
                const patterns =
                  typeof config === 'object' && config !== null
                    ? Object.keys(config as Record<string, string>)
                    : null;
                const entries = patterns
                  ? patterns.map((p) => ({
                      label: `${tool}: ${p}`,
                      tool,
                      pattern: p,
                    }))
                  : [{ label: tool, tool, pattern: undefined }];
                return entries.map(({ label, tool: toolKey, pattern }) => (
                  <div
                    key={label}
                    className="bg-bg-1 flex items-center justify-between rounded-md px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Shield className="text-acc-ink h-3.5 w-3.5 shrink-0" />
                      <span className="text-ink-1 truncate text-sm">
                        {label}
                      </span>
                    </div>
                    {!isReviewChat && (
                      <IconButton
                        onClick={() =>
                          onRemoveTool({ toolName: toolKey, pattern })
                        }
                        size="sm"
                        icon={<X />}
                        tooltip={`Remove ${label}`}
                      />
                    )}
                  </div>
                ));
              })}
            </div>
              )}
            </div>
          )}
        </section>

        <RestartSessionSection key={activeStep?.id} step={activeStep} />

        {/* Skills Section */}
        <section>
          <h4 className="text-ink-3 mb-2 text-xs font-medium tracking-wide uppercase">
            Available Skills
          </h4>
          <SkillsList taskId={taskId} stepId={activeStep?.id} />
        </section>

        {/* Debug Section */}
        <section>
          <h4 className="text-ink-3 mb-3 text-xs font-medium tracking-wide uppercase">
            Debug
          </h4>
          <Button
            onClick={onOpenDebugMessages}
            variant="secondary"
            size="md"
            icon={<Bug className="text-status-run" />}
            className="w-full justify-start"
          >
            Raw Messages
          </Button>
        </section>
      </div>
    </div>
  );
}
