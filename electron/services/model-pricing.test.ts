import { describe, expect, it } from 'vitest';

import { estimateAiUsageCost } from './model-pricing';

describe('estimateAiUsageCost', () => {
  it.each([
    ['gpt-6.2-astra', 8, 40, 0.4, 10],
    ['gpt-6.2-sol', 2, 10, 0.1, 2.5],
    ['gpt-6.1-sol', 2, 10, 0.1, 2.5],
    ['gpt-6.1-terra', 1, 5, 0.05, 1.25],
    ['gpt-6-astra', 10, 50, 1, 12.5],
    ['gpt-6-sol', 2, 10, 0.2, 2.5],
    ['gpt-6-luna', 0.1, 0.5, 0.01, 0.125],
  ] as const)('prices each token category for %s', (model, input, output, read, write) => {
    const rates = {
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: read,
      cacheCreationTokens: write,
    };
    for (const [tokenCategory, rate] of Object.entries(rates)) {
      const result = estimateAiUsageCost({
        model: `opencode/openai/${model}`,
        usage: { [tokenCategory]: 1_000_000 },
      });
      expect(result.pricingStatus).toBe('priced');
      expect(result.estimatedCostUsd).toBeCloseTo(rate, 10);
    }
  });

  it.each([
    ['openai/gpt-5.6-sol', 41.75],
    ['openai/gpt-5.6-terra', 20.875],
    ['openai/gpt-5.6-luna', 8.35],
  ])('prices Codex model %s', (model, estimatedCostUsd) => {
    expect(
      estimateAiUsageCost({
        model,
        usage: {
          inputTokens: 1_000_000,
          outputTokens: 1_000_000,
          cacheReadTokens: 1_000_000,
          cacheCreationTokens: 1_000_000,
        },
      }),
    ).toEqual({ estimatedCostUsd, pricingStatus: 'priced' });
  });

  it('prices Codex GPT-5 models by provider-qualified model id', () => {
    expect(
      estimateAiUsageCost({
        model: 'openai/gpt-5.3-codex',
        usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      }),
    ).toEqual({ estimatedCostUsd: 17.5, pricingStatus: 'priced' });
  });

  it('prices OpenCode GPT-5.4 mini by provider-qualified model id', () => {
    for (const model of [
      'opencode/openai/gpt-5.4-mini',
      'opencode/github-copilot/gpt-5.4-mini',
    ]) {
      expect(
        estimateAiUsageCost({
          model,
          usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
        }),
      ).toEqual({ estimatedCostUsd: 5.25, pricingStatus: 'priced' });
    }
  });
});
