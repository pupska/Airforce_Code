import { it, expect, vi, afterEach } from 'vitest';
import { AirforceProvider, chatModels, parseModels } from '../src/providers/airforce.js';
import { configSchema } from '../src/config/config.js';
import { estimateCost, formatModelPricing, shortModelPrice } from '../src/models/pricing.js';
import { rankModels } from '../src/ui/model-picker.js';
afterEach(() => vi.unstubAllGlobals());

const component = (mode: string, micro: number, when: Record<string, unknown> = {}) => ({
  mode,
  unit: 'per_1m_tokens',
  price_micro_usd: micro,
  when: { kind: `${mode}_token_count`, ...when },
});
const catalog = {
  data: [
    {
      id: 'free-coder',
      tier: 'free',
      status: 'operational',
      supports_chat: true,
      supports_tools: true,
      max_output_tokens: 2048,
      pricepermilliontokens: 11,
      output_pricepermilliontokens: 11,
      customer_price_table: {
        components: [component('input', 200000), component('output', 200000)],
      },
    },
    {
      id: 'paid-pro',
      tier: 'paid',
      status: 'major_outage',
      supports_chat: true,
      pricepermilliontokens: 300,
      output_pricepermilliontokens: 1500,
      official_pricepermilliontokens: 600,
      official_output_pricepermilliontokens: 3000,
      cache_read_pricepermilliontokens: 30,
    },
    {
      id: 'tiered',
      tier: 'paid',
      supports_chat: true,
      customer_price_table: {
        components: [
          {
            ...component('input', 1_000_000),
            when: { kind: 'input_tokens_in_range', max: 200000 },
          },
          {
            ...component('output', 4_000_000),
            when: { kind: 'output_tokens_in_range', max: 200000 },
          },
          {
            ...component('input', 2_000_000),
            when: { kind: 'input_tokens_in_range', min_exclusive: 200000 },
          },
          {
            ...component('output', 8_000_000),
            when: { kind: 'output_tokens_in_range', min_exclusive: 200000 },
          },
        ],
      },
    },
    { id: 'image-model', tier: 'paid', supports_chat: false, pricepermilliontokens: 100 },
    { id: 42 },
  ],
};

it('prefers the billed price table over list prices and keeps list/official prices', () => {
  const models = parseModels(catalog);
  expect(models.map((m) => m.id)).toEqual(['free-coder', 'paid-pro', 'tiered', 'image-model']);
  const free = models[0]!;
  expect(free).toMatchObject({ free: true, tier: 'free', maxOutputTokens: 2048, chat: true });
  expect(free.pricing).toMatchObject({
    inputPerMillionUsd: 0.2,
    outputPerMillionUsd: 0.2,
    listInputPerMillionUsd: 0.11,
    source: 'price-table',
  });
  expect(models[1]!.pricing).toMatchObject({
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadPerMillionUsd: 0.3,
    officialInputPerMillionUsd: 6,
    source: 'list',
  });
  expect(chatModels(models).map((m) => m.id)).not.toContain('image-model');
});

it('estimates costs with free plans, cache reads and context tiers', () => {
  const [free, paid, tiered] = parseModels(catalog);
  expect(estimateCost(free, { input: 1_000_000, output: 0 }, 'free')).toBe(0);
  expect(estimateCost(free, { input: 1_000_000, output: 0 }, 'paid')).toBeCloseTo(0.2);
  // 1M prompt tokens, half cached: 0.5 * $3 + 0.5 * $0.30 + 0.1M * $15
  expect(estimateCost(paid, { input: 1_000_000, cacheRead: 500_000, output: 100_000 })).toBeCloseTo(
    3.15,
  );
  expect(estimateCost(tiered, { input: 100_000, output: 100_000 })).toBeCloseTo(0.5);
  expect(estimateCost(tiered, { input: 300_000, output: 100_000 })).toBeCloseTo(1.4);
  expect(estimateCost({ id: 'x', capabilities: {} }, { input: 1, output: 1 })).toBeUndefined();
  expect(formatModelPricing(free!, 'free')).toBe('Free on your plan');
  expect(shortModelPrice(paid!)).toBe('$3.00/$15.0');
});

it('ranks available, free and recent models and supports keyword filters', () => {
  const models = parseModels(catalog);
  expect(rankModels(models, 'free').map((m) => m.id)).toEqual(['free-coder']);
  expect(rankModels(models, '', { scope: 'free' }).map((m) => m.id)).toEqual(['free-coder']);
  expect(rankModels(models, '').map((m) => m.id)).toEqual(['free-coder', 'tiered', 'paid-pro']);
  expect(rankModels(models, '', { current: 'paid-pro' })[0]!.id).toBe('paid-pro');
  expect(rankModels(models, 'online').map((m) => m.id)).not.toContain('paid-pro');
  expect(rankModels(models, 'cheap')[0]!.id).toBe('free-coder');
});

it('requests streamed usage, caps output tokens and prices cached prompts', async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(
        [
          { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 1_000_000,
              completion_tokens: 0,
              prompt_tokens_details: { cached_tokens: 1_000_000 },
            },
          },
        ]
          .map((e) => `data: ${JSON.stringify(e)}\n\n`)
          .join(''),
      );
    }),
  );
  const [, paid] = parseModels(catalog);
  const config = configSchema.parse({
    baseUrl: 'https://api.test',
    model: 'paid-pro',
    maxOutputTokens: 8000,
  });
  const provider = new AirforceProvider(config, 'key', { ...paid!, maxOutputTokens: 1000 });
  const events = [];
  for await (const e of provider.complete(
    [{ role: 'user', content: 'hi' }],
    [],
    new AbortController().signal,
  ))
    events.push(e);
  expect(bodies[0]).toMatchObject({ stream_options: { include_usage: true }, max_tokens: 1000 });
  expect(events.at(-1)).toMatchObject({ type: 'usage', cacheRead: 1_000_000 });
  expect((events.at(-1) as { costUsd: number }).costUsd).toBeCloseTo(0.3);
});

it('surfaces structured provider error messages but never raw bodies', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: 'Model requires a paid plan' } }), {
          status: 403,
        }),
    ),
  );
  const config = configSchema.parse({ baseUrl: 'https://api.test', model: 'x' });
  const run = async () => {
    for await (const _ of new AirforceProvider(config, 'key').complete(
      [{ role: 'user', content: 'hi' }],
      [],
      new AbortController().signal,
    ));
  };
  await expect(run()).rejects.toThrow('Model requires a paid plan');
});
