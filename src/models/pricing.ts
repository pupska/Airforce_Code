import type { Model, ModelPricing, PriceTier, UsageReport } from '../agent/types.js';

export type Plan = 'free' | 'paid';

interface PriceComponent {
  mode?: string;
  unit?: string;
  price_micro_usd?: number;
  when?: { kind?: string; max?: number; min_exclusive?: number };
}

const cents = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value / 100 : undefined;
const micro = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value / 1_000_000 : undefined;

/**
 * Builds pricing from api.airforce model metadata.
 *
 * `customer_price_table` holds the price that is actually billed (in micro-USD) and can be
 * above the advertised list price (`pricepermilliontokens`, integer cents). The table wins
 * whenever it is present; list prices are kept for display and as a fallback.
 */
export function parsePricing(raw: Record<string, unknown>): ModelPricing | undefined {
  const list = {
    input: cents(raw.pricepermilliontokens),
    output: cents(raw.output_pricepermilliontokens),
    cacheRead: cents(raw.cache_read_pricepermilliontokens),
    cacheWrite5m: cents(raw.cache_write_5m_pricepermilliontokens),
    cacheWrite1h: cents(raw.cache_write_1h_pricepermilliontokens),
  };
  const official = {
    input: cents(raw.official_pricepermilliontokens),
    output: cents(raw.official_output_pricepermilliontokens),
  };
  const table = raw.customer_price_table as { components?: unknown } | undefined;
  const components = Array.isArray(table?.components)
    ? (table.components as PriceComponent[]).filter(
        (c) => c && typeof c === 'object' && typeof c.price_micro_usd === 'number',
      )
    : [];
  const perMillion = (mode: string, kind?: string) =>
    micro(
      components.find(
        (c) => c.mode === mode && c.unit === 'per_1m_tokens' && (!kind || c.when?.kind === kind),
      )?.price_micro_usd,
    );
  const tiers: PriceTier[] = [];
  for (const c of components) {
    if (c.unit !== 'per_1m_tokens' || c.when?.kind !== 'input_tokens_in_range') continue;
    if (c.mode !== 'input') continue;
    const match = components.find(
      (o) =>
        o.mode === 'output' &&
        o.when?.kind === 'output_tokens_in_range' &&
        o.when.max === c.when?.max &&
        o.when.min_exclusive === c.when?.min_exclusive,
    );
    tiers.push({
      maxInputTokens: c.when.max,
      minInputTokensExclusive: c.when.min_exclusive,
      inputPerMillionUsd: micro(c.price_micro_usd),
      outputPerMillionUsd: micro(match?.price_micro_usd),
    });
  }
  tiers.sort((a, b) => (a.maxInputTokens ?? Infinity) - (b.maxInputTokens ?? Infinity));
  const perRequest = components.find(
    (c) => c.unit === 'per_request' && (c.mode === 'request' || c.mode === 'generation'),
  );
  const tableInput = perMillion('input', 'input_token_count') ?? tiers[0]?.inputPerMillionUsd;
  const tableOutput = perMillion('output', 'output_token_count') ?? tiers[0]?.outputPerMillionUsd;
  const hasTable = tableInput !== undefined || tableOutput !== undefined;
  const pricing: ModelPricing = {
    inputPerMillionUsd: hasTable ? tableInput : list.input,
    outputPerMillionUsd: hasTable ? tableOutput : list.output,
    cacheReadPerMillionUsd: perMillion('cache_read') ?? list.cacheRead,
    cacheWrite5mPerMillionUsd: perMillion('cache_write_5m') ?? list.cacheWrite5m,
    cacheWrite1hPerMillionUsd: perMillion('cache_write_1h') ?? list.cacheWrite1h,
    ...(perRequest ? { perRequestUsd: micro(perRequest.price_micro_usd) } : {}),
    ...(tiers.length > 1 ? { tiers } : {}),
    listInputPerMillionUsd: list.input,
    listOutputPerMillionUsd: list.output,
    officialInputPerMillionUsd: official.input,
    officialOutputPerMillionUsd: official.output,
    source: hasTable ? 'price-table' : 'list',
  };
  if (
    pricing.inputPerMillionUsd === undefined &&
    pricing.outputPerMillionUsd === undefined &&
    pricing.perRequestUsd === undefined
  )
    return undefined;
  return Object.fromEntries(
    Object.entries(pricing).filter(([, value]) => value !== undefined),
  ) as ModelPricing;
}

/** True when requests to this model cost nothing for the given plan. */
export function isFreeFor(model: Model | undefined, plan: Plan): boolean {
  return !!model?.free && plan === 'free';
}

function rates(pricing: ModelPricing, input: number): { input?: number; output?: number } {
  const tier = pricing.tiers?.find(
    (t) =>
      (t.maxInputTokens === undefined || input <= t.maxInputTokens) &&
      (t.minInputTokensExclusive === undefined || input > t.minInputTokensExclusive),
  );
  return {
    input: tier?.inputPerMillionUsd ?? pricing.inputPerMillionUsd,
    output: tier?.outputPerMillionUsd ?? pricing.outputPerMillionUsd,
  };
}

/**
 * Estimates the USD cost of one request. `usage.input` is the total prompt token count,
 * including any cached tokens reported separately in `cacheRead`/`cacheWrite`.
 * Returns undefined when the model's pricing cannot price the reported usage.
 */
export function estimateCost(
  model: Model | undefined,
  usage: UsageReport,
  plan: Plan = 'paid',
): number | undefined {
  if (isFreeFor(model, plan)) return 0;
  const pricing = model?.pricing;
  if (!pricing) return undefined;
  const { input: inputRate, output: outputRate } = rates(pricing, usage.input);
  const cacheRead = Math.min(usage.cacheRead ?? 0, usage.input);
  const cacheWrite = Math.min(usage.cacheWrite ?? 0, usage.input - cacheRead);
  const fresh = usage.input - cacheRead - cacheWrite;
  if ((fresh > 0 && inputRate === undefined) || (usage.output > 0 && outputRate === undefined))
    return undefined;
  const cacheReadRate = pricing.cacheReadPerMillionUsd ?? inputRate ?? 0;
  const cacheWriteRate = pricing.cacheWrite5mPerMillionUsd ?? inputRate ?? 0;
  return (
    (fresh * (inputRate ?? 0) +
      cacheRead * cacheReadRate +
      cacheWrite * cacheWriteRate +
      usage.output * (outputRate ?? 0)) /
      1_000_000 +
    (pricing.perRequestUsd ?? 0)
  );
}

export function formatUsd(value: number): string {
  if (value === 0) return '$0.00';
  if (value < 0.0001) return `$${value.toFixed(6)}`;
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function formatTokens(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

function compactUsd(value: number | undefined): string {
  if (value === undefined) return '—';
  if (value === 0) return '$0';
  if (value < 0.01) return `$${value.toFixed(4).replace(/0+$/, '')}`;
  if (value < 10) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(value < 100 ? 1 : 0)}`;
}

export function formatModelPricing(model: Model, plan: Plan = 'paid'): string {
  if (isFreeFor(model, plan)) return 'Free on your plan';
  const pricing = model.pricing;
  const input = pricing?.inputPerMillionUsd;
  const output = pricing?.outputPerMillionUsd;
  if (input === undefined && output === undefined) {
    if (pricing?.perRequestUsd !== undefined)
      return `${formatUsd(pricing.perRequestUsd)} / request`;
    return 'Pricing unavailable';
  }
  const tiered = pricing?.tiers?.length ? ' (tiered by context)' : '';
  return `Input ${input === undefined ? '—' : formatUsd(input)} · Output ${output === undefined ? '—' : formatUsd(output)} / 1M${tiered}`;
}

/** Short price label used in pickers, e.g. "$0.07/$0.21". */
export function shortModelPrice(model: Model, plan: Plan = 'paid'): string {
  if (isFreeFor(model, plan)) return '$0';
  const p = model.pricing;
  if (!p) return 'n/a';
  if (p.inputPerMillionUsd === undefined && p.outputPerMillionUsd === undefined)
    return p.perRequestUsd === undefined ? 'n/a' : `${compactUsd(p.perRequestUsd)}/req`;
  return `${compactUsd(p.inputPerMillionUsd)}/${compactUsd(p.outputPerMillionUsd)}`;
}

/** Percentage saved against the upstream vendor's published price, when known. */
export function savingsPercent(model: Model): number | undefined {
  const p = model.pricing;
  if (!p?.officialInputPerMillionUsd || !p.officialOutputPerMillionUsd) return undefined;
  if (p.inputPerMillionUsd === undefined || p.outputPerMillionUsd === undefined) return undefined;
  // Weight output 3:1, a typical coding-agent mix where output dominates cost.
  const ours = p.inputPerMillionUsd + 3 * p.outputPerMillionUsd;
  const theirs = p.officialInputPerMillionUsd + 3 * p.officialOutputPerMillionUsd;
  if (theirs <= 0) return undefined;
  const saving = Math.round((1 - ours / theirs) * 100);
  return saving > 0 ? saving : undefined;
}

/** Comparable price used to sort models from cheapest to most expensive. */
export function blendedPrice(model: Model, plan: Plan = 'paid'): number {
  if (isFreeFor(model, plan)) return 0;
  const p = model.pricing;
  if (!p || (p.inputPerMillionUsd === undefined && p.outputPerMillionUsd === undefined))
    return Number.POSITIVE_INFINITY;
  return (p.inputPerMillionUsd ?? 0) + 3 * (p.outputPerMillionUsd ?? 0);
}
