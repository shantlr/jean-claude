import type {
  AiUsagePricingStatus,
  AiUsageTokenInput,
} from '@shared/ai-usage-types';

export const AI_USAGE_PRICING_VERSION = '2026-12-22';

type ModelPricing = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  // Claude Haiku 5.5 is priced by prompt length: a request whose total input
  // (including cache reads/writes) exceeds 100k tokens pays 5x. When set, this
  // replaces every rate above for such requests.
  over100kInputTokens?: Omit<ModelPricing, 'over100kInputTokens'>;
};

// USD per 1M tokens. Rates verified against provider pricing docs.
// Keep conservative; unknown models cost $0 and are flagged.
const PRICING_BY_MODEL: Record<string, ModelPricing> = {
  haiku: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  sonnet: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  opus: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-3-haiku': {
    input: 0.25,
    output: 1.25,
    cacheRead: 0.025,
    cacheWrite: 0.3125,
  },
  'claude-3-haiku-20240307': {
    input: 0.25,
    output: 1.25,
    cacheRead: 0.025,
    cacheWrite: 0.3125,
  },
  'claude-3-sonnet': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-3-sonnet-20240229': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-3-opus': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-3-opus-20240229': {
    input: 15,
    output: 75,
    cacheRead: 1.5,
    cacheWrite: 18.75,
  },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'claude-haiku-4.5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'claude-haiku-4-5-20251001': {
    input: 1,
    output: 5,
    cacheRead: 0.1,
    cacheWrite: 1.25,
  },
  // Fable/Mythos 5.1 and 5.2 price cache hits at 0.025x base input, unlike
  // Fable 5 (flat $1). Keep these before any 'fable-5'/'mythos-5' fallback.
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-fable-5.2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-mythos-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-mythos-5.2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-fable-5.1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-mythos-5.1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'claude-mythos-5': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  // Sonnet 5.5 cache hits are 0.05x base input (not 0.1x).
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5.6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5.5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  // Sonnet 5's $2/$10 launch pricing became the standard price; the increase to
  // $3/$15 once scheduled for 2026-09-01 never took effect.
  'claude-sonnet-5': {
    input: 2,
    output: 10,
    cacheRead: 0.2,
    cacheWrite: 2.5,
  },
  // Haiku 5.5 is priced by prompt length; see over100kInputTokens.
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    over100kInputTokens: {
      input: 0.5,
      output: 2.5,
      cacheRead: 0.05,
      cacheWrite: 0.625,
    },
  },
  'claude-sonnet-4-6': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-sonnet-4.6': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-sonnet-4-5': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-sonnet-4.5': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  // Opus 5.6 / 5.5 are cheaper than Opus 5, and its cache hits are 0.05x base input
  // (not the usual 0.1x). Keep these before any 'opus-5' substring fallback.
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5.6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5.5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4.8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4.7': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4.6': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4.5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-3-5-haiku-latest': {
    input: 0.8,
    output: 4,
    cacheRead: 0.08,
    cacheWrite: 1,
  },
  'claude-3-5-haiku-20241022': {
    input: 0.8,
    output: 4,
    cacheRead: 0.08,
    cacheWrite: 1,
  },
  'claude-3-5-sonnet-latest': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-3-5-sonnet-20241022': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-3-5-sonnet-20240620': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-3-7-sonnet-latest': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-3-7-sonnet-20250219': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-sonnet-4-0': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-sonnet-4-20250514': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  'claude-opus-4-0': {
    input: 15,
    output: 75,
    cacheRead: 1.5,
    cacheWrite: 18.75,
  },
  'claude-opus-4-20250514': {
    input: 15,
    output: 75,
    cacheRead: 1.5,
    cacheWrite: 18.75,
  },
  'claude-opus-4-1': {
    input: 15,
    output: 75,
    cacheRead: 1.5,
    cacheWrite: 18.75,
  },
  'claude-opus-4-1-20250805': {
    input: 15,
    output: 75,
    cacheRead: 1.5,
    cacheWrite: 18.75,
  },
  // OpenAI Standard short-context rates with 30-minute cache writes.
  'gpt-6.3-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  'gpt-6.2-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'gpt-6.1-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'gpt-6.1-terra': { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 },
  'gpt-6-astra': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'gpt-6-sol': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'gpt-5.6-sol': { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25 },
  'gpt-5.6-terra': {
    input: 2.5,
    output: 15,
    cacheRead: 0.25,
    cacheWrite: 3.125,
  },
  'gpt-5.6-luna': { input: 1, output: 6, cacheRead: 0.1, cacheWrite: 1.25 },
  'gpt-5.5': { input: 5, output: 30, cacheRead: 0.5 },
  'gpt-5.5-codex': { input: 5, output: 30, cacheRead: 0.5 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: 0.25 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cacheRead: 0.075 },
  'opencode/openai/gpt-5.4-mini': {
    input: 0.75,
    output: 4.5,
    cacheRead: 0.075,
  },
  'opencode/github-copilot/gpt-5.4-mini': {
    input: 0.75,
    output: 4.5,
    cacheRead: 0.075,
  },
  'gpt-5.4-codex': { input: 2.5, output: 15, cacheRead: 0.25 },
  'gpt-5.3-codex': { input: 2.5, output: 15, cacheRead: 0.25 },
  'gpt-5-codex': { input: 2.5, output: 15, cacheRead: 0.25 },
  'gpt-4.1': { input: 2, output: 8 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  o3: { input: 2, output: 8 },
  'o4-mini': { input: 1.1, output: 4.4 },
  'codestral-latest': { input: 0.3, output: 0.9 },
};

function normalizeModel(model: string): string {
  return model.trim().toLowerCase();
}

function getPricingForModel(model: string): ModelPricing | undefined {
  const normalized = normalizeModel(model);
  const providerModel = normalized.split('/').pop() ?? normalized;
  return (
    PRICING_BY_MODEL[normalized] ??
    PRICING_BY_MODEL[providerModel] ??
    // NOTE: ordering is load-bearing. A '*-5-6' / '*-5-5' / '*-5-2' / '*-5-1' id contains
    // the '*-5' substring, so the more specific branch must come first or the
    // newer model is silently priced as its predecessor.
    (normalized.includes('fable-5-2') || normalized.includes('fable-5.2')
      ? PRICING_BY_MODEL['claude-fable-5-2']
      : undefined) ??
    (normalized.includes('fable-5-1') || normalized.includes('fable-5.1')
      ? PRICING_BY_MODEL['claude-fable-5-1']
      : undefined) ??
    (normalized.includes('fable-5')
      ? PRICING_BY_MODEL['claude-fable-5']
      : undefined) ??
    (normalized.includes('mythos-5-2') || normalized.includes('mythos-5.2')
      ? PRICING_BY_MODEL['claude-mythos-5-2']
      : undefined) ??
    (normalized.includes('mythos-5-1') || normalized.includes('mythos-5.1')
      ? PRICING_BY_MODEL['claude-mythos-5-1']
      : undefined) ??
    (normalized.includes('mythos-5')
      ? PRICING_BY_MODEL['claude-mythos-5']
      : undefined) ??
    (normalized.includes('opus-5-6') || normalized.includes('opus-5.6')
      ? PRICING_BY_MODEL['claude-opus-5-6']
      : undefined) ??
    (normalized.includes('opus-5-5') || normalized.includes('opus-5.5')
      ? PRICING_BY_MODEL['claude-opus-5-5']
      : undefined) ??
    (normalized.includes('opus-5')
      ? PRICING_BY_MODEL['claude-opus-5']
      : undefined) ??
    (normalized.includes('sonnet-5-6') || normalized.includes('sonnet-5.6')
      ? PRICING_BY_MODEL['claude-sonnet-5-6']
      : undefined) ??
    (normalized.includes('sonnet-5-5') || normalized.includes('sonnet-5.5')
      ? PRICING_BY_MODEL['claude-sonnet-5-5']
      : undefined) ??
    (normalized.includes('sonnet-5')
      ? PRICING_BY_MODEL['claude-sonnet-5']
      : undefined) ??
    (normalized.includes('haiku-5-5') || normalized.includes('haiku-5.5')
      ? PRICING_BY_MODEL['claude-haiku-5-5']
      : undefined) ??
    (normalized.includes('haiku-4-5') || normalized.includes('haiku-4.5')
      ? PRICING_BY_MODEL['claude-haiku-4-5']
      : undefined) ??
    (normalized.includes('3-5-haiku') || normalized.includes('3.5-haiku')
      ? PRICING_BY_MODEL['claude-3-5-haiku-latest']
      : undefined) ??
    (normalized.includes('3-haiku') || normalized.includes('haiku-3')
      ? PRICING_BY_MODEL['claude-3-haiku']
      : undefined) ??
    (normalized.includes('sonnet-4-6') || normalized.includes('sonnet-4.6')
      ? PRICING_BY_MODEL['claude-sonnet-4-6']
      : undefined) ??
    (normalized.includes('sonnet-4-5') || normalized.includes('sonnet-4.5')
      ? PRICING_BY_MODEL['claude-sonnet-4-5']
      : undefined) ??
    (normalized.includes('sonnet-4')
      ? PRICING_BY_MODEL['claude-sonnet-4-0']
      : undefined) ??
    (normalized.includes('3-7-sonnet') || normalized.includes('3.7-sonnet')
      ? PRICING_BY_MODEL['claude-3-7-sonnet-latest']
      : undefined) ??
    (normalized.includes('3-5-sonnet') || normalized.includes('3.5-sonnet')
      ? PRICING_BY_MODEL['claude-3-5-sonnet-latest']
      : undefined) ??
    (normalized.includes('3-sonnet') || normalized.includes('sonnet-3')
      ? PRICING_BY_MODEL['claude-3-sonnet']
      : undefined) ??
    (normalized.includes('opus-4-8') || normalized.includes('opus-4.8')
      ? PRICING_BY_MODEL['claude-opus-4-8']
      : undefined) ??
    (normalized.includes('opus-4-7') || normalized.includes('opus-4.7')
      ? PRICING_BY_MODEL['claude-opus-4-7']
      : undefined) ??
    (normalized.includes('opus-4-6') || normalized.includes('opus-4.6')
      ? PRICING_BY_MODEL['claude-opus-4-6']
      : undefined) ??
    (normalized.includes('opus-4-5') || normalized.includes('opus-4.5')
      ? PRICING_BY_MODEL['claude-opus-4-5']
      : undefined) ??
    (normalized.includes('opus-4')
      ? PRICING_BY_MODEL['claude-opus-4-0']
      : undefined) ??
    (normalized.includes('3-opus') || normalized.includes('opus-3')
      ? PRICING_BY_MODEL['claude-3-opus']
      : undefined) ??
    (normalized.includes('gpt-5.5-codex')
      ? PRICING_BY_MODEL['gpt-5.5-codex']
      : undefined) ??
    (normalized.includes('gpt-5.4-codex')
      ? PRICING_BY_MODEL['gpt-5.4-codex']
      : undefined) ??
    (normalized.includes('gpt-5.3-codex')
      ? PRICING_BY_MODEL['gpt-5.3-codex']
      : undefined) ??
    (normalized.includes('gpt-5') && normalized.includes('codex')
      ? PRICING_BY_MODEL['gpt-5-codex']
      : undefined)
  );
}

export function estimateAiUsageCost({
  model,
  usage,
}: {
  model: string;
  usage: AiUsageTokenInput;
}): { estimatedCostUsd: number; pricingStatus: AiUsagePricingStatus } {
  const basePricing = getPricingForModel(model);
  if (!basePricing) {
    return { estimatedCostUsd: 0, pricingStatus: 'unknown' };
  }

  const inputTokens = usage.inputTokens ?? 0;
  const cacheReadTokens = usage.cacheReadTokens ?? 0;
  const cacheCreationTokens = usage.cacheCreationTokens ?? 0;

  // A request's prompt length counts all of its input tokens, including cache
  // reads and cache writes. Only Haiku 5.5 currently tiers on this.
  const promptTokens = inputTokens + cacheReadTokens + cacheCreationTokens;
  const pricing =
    basePricing.over100kInputTokens && promptTokens > 100_000
      ? basePricing.over100kInputTokens
      : basePricing;

  const estimatedCostUsd =
    (inputTokens * pricing.input +
      (usage.outputTokens ?? 0) * pricing.output +
      cacheReadTokens * (pricing.cacheRead ?? pricing.input) +
      cacheCreationTokens * (pricing.cacheWrite ?? pricing.input)) /
    1_000_000;

  return { estimatedCostUsd, pricingStatus: 'priced' };
}
