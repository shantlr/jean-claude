import { describe, expect, it } from 'vitest';

import { estimateAiUsageCost } from './model-pricing';

describe('estimateAiUsageCost', () => {
  it.each([
    ['gpt-6.3-astra', 8, 40, 0.4, 10],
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

describe('Claude 5.6 / 5.5 / 5.2 / 5.1 generation pricing', () => {
  it.each([
    ['claude-opus-5-6', 4, 20, 0.2, 5],
    ['claude-sonnet-5-6', 2, 10, 0.1, 2.5],
    ['claude-opus-5-5', 4, 20, 0.2, 5],
    ['claude-sonnet-5-5', 2, 10, 0.1, 2.5],
    ['claude-fable-5-2', 8, 40, 0.2, 10],
    ['claude-mythos-5-2', 8, 40, 0.2, 10],
    ['claude-fable-5-1', 10, 50, 0.25, 12.5],
    ['claude-mythos-5-1', 10, 50, 0.25, 12.5],
  ] as const)(
    'prices each token category for %s',
    (model, input, output, read, write) => {
      for (const [category, rate] of [
        ['inputTokens', input],
        ['outputTokens', output],
        ['cacheReadTokens', read],
        ['cacheCreationTokens', write],
      ] as const) {
        expect(
          estimateAiUsageCost({ model, usage: { [category]: 1_000_000 } }),
        ).toEqual({ estimatedCostUsd: rate, pricingStatus: 'priced' });
      }
    },
  );

  // Regression: each of these ids contains its predecessor's id as a substring,
  // so a generic-before-specific fallback silently prices them as the older,
  // differently-priced model instead of flagging them as unknown.
  it.each([
    ['claude-opus-5-6', 'claude-opus-5', 4, 5],
    ['claude-sonnet-5-6', 'claude-sonnet-5', 2, 2],
    ['claude-opus-5-5', 'claude-opus-5', 4, 5],
    ['claude-fable-5-2', 'claude-fable-5', 8, 10],
    ['claude-fable-5-1', 'claude-fable-5', 10, 10],
  ] as const)(
    'does not price %s as %s',
    (newer, older, newerRate, olderRate) => {
      const rate = (model: string) =>
        estimateAiUsageCost({ model, usage: { inputTokens: 1_000_000 } })
          .estimatedCostUsd;
      expect(rate(newer)).toBe(newerRate);
      expect(rate(older)).toBe(olderRate);
      // Cache reads differ even where base input matches (Fable 5.1 vs 5).
      const cacheRate = (model: string) =>
        estimateAiUsageCost({ model, usage: { cacheReadTokens: 1_000_000 } })
          .estimatedCostUsd;
      expect(cacheRate(newer)).not.toBe(cacheRate(older));
    },
  );

  it.each([
    'claude-opus-5-5-20261101',
    'anthropic/claude-opus-5-5',
    'claude-opus-5.5',
    'CLAUDE-OPUS-5-5',
  ])('resolves the Opus 5.5 rate for the id variant %s', (model) => {
    expect(
      estimateAiUsageCost({ model, usage: { inputTokens: 1_000_000 } }),
    ).toEqual({ estimatedCostUsd: 4, pricingStatus: 'priced' });
  });

  it.each([
    'claude-opus-5-6-20261221',
    'anthropic/claude-opus-5-6',
    'claude-opus-5.6',
    'CLAUDE-OPUS-5-6',
  ])('resolves the Opus 5.6 rate for the id variant %s', (model) => {
    expect(
      estimateAiUsageCost({ model, usage: { inputTokens: 1_000_000 } }),
    ).toEqual({ estimatedCostUsd: 4, pricingStatus: 'priced' });
  });

  it('tiers Claude Haiku 5.5 on total prompt length', () => {
    const at = (usage: Parameters<typeof estimateAiUsageCost>[0]['usage']) =>
      estimateAiUsageCost({ model: 'claude-haiku-5-5', usage })
        .estimatedCostUsd;

    expect(at({ inputTokens: 50_000 })).toBeCloseTo(0.005, 9);
    expect(at({ inputTokens: 150_000 })).toBeCloseTo(0.075, 9);
    // Cache reads count toward prompt length, so this crosses the threshold
    // even though inputTokens alone would not.
    expect(at({ inputTokens: 10_000, cacheReadTokens: 95_000 })).toBeCloseTo(
      10_000 * 0.5e-6 + 95_000 * 0.05e-6,
      9,
    );
  });
});
