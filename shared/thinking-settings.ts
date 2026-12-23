import type { ModelPreference, ThinkingEffort } from './types';
import type { AgentBackendType } from './agent-backend-types';


export interface ThinkingEffortOption {
  value: ThinkingEffort;
  label: string;
  description: string;
}

export type ThinkingModelCapabilities = {
  supportsThinking?: boolean;
  thinkingEfforts?: ThinkingEffort[];
};

export const DEFAULT_THINKING_EFFORT_OPTION: ThinkingEffortOption = {
  value: 'default',
  label: 'Default',
  description: 'Backend or model default',
};

export const THINKING_EFFORT_OPTIONS: ThinkingEffortOption[] = [
  DEFAULT_THINKING_EFFORT_OPTION,
  { value: 'minimal', label: 'Minimal', description: 'Minimum reasoning' },
  { value: 'none', label: 'None', description: 'Disable reasoning effort' },
  { value: 'low', label: 'Low', description: 'Fastest reasoning' },
  { value: 'medium', label: 'Medium', description: 'Balanced reasoning' },
  { value: 'high', label: 'High', description: 'Deeper reasoning' },
  { value: 'max', label: 'Max', description: 'Maximum supported effort' },
  { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning' },
];

const COPILOT_REASONING_EFFORTS: ThinkingEffort[] = [
  'low',
  'medium',
  'high',
  'xhigh',
];

const CLAUDE_THINKING_EFFORTS: ThinkingEffort[] = [
  'default',
  'low',
  'medium',
  'high',
  'max',
];

/**
 * Claude models are static, so their efforts are known without a capability
 * lookup. Main-process callers have none, and would otherwise drop `xhigh`.
 */
export const CLAUDE_MODEL_THINKING_EFFORTS = {
  opus: ['low', 'medium', 'high', 'xhigh', 'max'],
  sonnet: ['low', 'medium', 'high', 'max'],
  haiku: ['low', 'medium', 'high'],
} satisfies Record<string, ThinkingEffort[]>;

const OPENCODE_THINKING_EFFORTS: ThinkingEffort[] = [
  'default',
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
];

const CODEX_THINKING_EFFORTS: ThinkingEffort[] = [
  'default',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
];

export function getThinkingEffortOptions({
  backend,
  model,
  capabilities,
}: {
  backend: AgentBackendType | null;
  model: ModelPreference;
  capabilities?: ThinkingModelCapabilities | null;
}): ThinkingEffortOption[] {
  if (!backend) {
    return [DEFAULT_THINKING_EFFORT_OPTION];
  }

  if (backend === 'claude-code') {
    const efforts =
      capabilities?.thinkingEfforts ??
      new Map<string, ThinkingEffort[]>(
        Object.entries(CLAUDE_MODEL_THINKING_EFFORTS),
      ).get(model);
    return optionsForEfforts(
      efforts ? ['default', ...efforts] : CLAUDE_THINKING_EFFORTS,
    );
  }

  if (backend === 'opencode') {
    if (capabilities?.supportsThinking === false) {
      return [DEFAULT_THINKING_EFFORT_OPTION];
    }

    if (
      capabilities?.supportsThinking &&
      capabilities.thinkingEfforts?.length
    ) {
      return optionsForEfforts(['default', ...capabilities.thinkingEfforts]);
    }

    return optionsForEfforts(OPENCODE_THINKING_EFFORTS);
  }

  if (backend === 'codex') {
    if (capabilities?.supportsThinking === false) {
      return [DEFAULT_THINKING_EFFORT_OPTION];
    }

    if (
      capabilities?.supportsThinking &&
      capabilities.thinkingEfforts?.length
    ) {
      return optionsForEfforts(['default', ...capabilities.thinkingEfforts]);
    }

    return model === 'default'
      ? [DEFAULT_THINKING_EFFORT_OPTION]
      : optionsForEfforts(CODEX_THINKING_EFFORTS);
  }

  if (backend === 'copilot') {
    if (capabilities?.supportsThinking === false) {
      return [DEFAULT_THINKING_EFFORT_OPTION];
    }

    if (
      capabilities?.supportsThinking &&
      capabilities.thinkingEfforts?.length
    ) {
      return optionsForEfforts(['default', ...capabilities.thinkingEfforts]);
    }

    return [DEFAULT_THINKING_EFFORT_OPTION];
  }

  void model;
  return [DEFAULT_THINKING_EFFORT_OPTION];
}

export function normalizeThinkingEffortForModel({
  backend,
  model,
  effort,
  capabilities,
  allowCopilotEffortWithoutCapabilities,
}: {
  backend: AgentBackendType | null;
  model: ModelPreference;
  effort: ThinkingEffort | null | undefined;
  capabilities?: ThinkingModelCapabilities | null;
  allowCopilotEffortWithoutCapabilities?: boolean;
}): ThinkingEffort {
  const value = effort ?? 'default';
  if (
    backend === 'copilot' &&
    allowCopilotEffortWithoutCapabilities &&
    capabilities == null &&
    COPILOT_REASONING_EFFORTS.includes(value)
  ) {
    return value;
  }

  const options = getThinkingEffortOptions({ backend, model, capabilities });
  return options.some((option) => option.value === value) ? value : 'default';
}

function optionsForEfforts(efforts: ThinkingEffort[]): ThinkingEffortOption[] {
  const uniqueEfforts = [...new Set(efforts)];
  return THINKING_EFFORT_OPTIONS.filter((option) =>
    uniqueEfforts.includes(option.value),
  );
}
