import { search } from '@inquirer/prompts';
import type { Model } from '../agent/types.js';
import type { Config } from '../config/config.js';
import { chatModels } from '../providers/airforce.js';
import { sanitize } from '../security/redact.js';
import {
  blendedPrice,
  formatModelPricing,
  formatTokens,
  savingsPercent,
  shortModelPrice,
  type Plan,
} from '../models/pricing.js';
import { createTheme, type Theme } from './theme.js';

export type ModelScope = 'all' | 'free';

export function fuzzyScore(query: string, value: string): number {
  const q = query.toLowerCase();
  const v = value.toLowerCase();
  if (!q) return 0;
  if (v.includes(q)) return 1000 - v.indexOf(q);
  let pos = -1;
  let score = 0;
  for (const char of q) {
    const next = v.indexOf(char, pos + 1);
    if (next < 0) return -1;
    score += next === pos + 1 ? 5 : 1;
    pos = next;
  }
  return score;
}

const statusRank = (model: Model): number =>
  !model.status || model.status === 'operational' ? 0 : model.status === 'degraded' ? 1 : 2;

export function isAvailable(model: Model): boolean {
  return statusRank(model) < 2;
}

/** Keywords that act as filters in the model search box instead of fuzzy terms. */
const FILTERS: Record<string, (model: Model) => boolean> = {
  free: (m) => !!m.free,
  paid: (m) => !m.free,
  tools: (m) => m.capabilities.tools === true,
  vision: (m) => m.capabilities.vision === true,
  reasoning: (m) => m.capabilities.reasoning === true,
  online: isAvailable,
};
const SORTS = new Set(['cheap', 'cheapest']);

export interface RankOptions {
  current?: string;
  recent?: string[];
  scope?: ModelScope;
  plan?: Plan;
}

/**
 * Filters and ranks chat models for the picker. Words such as `free`, `tools`, `vision`,
 * `reasoning` or `online` narrow the list; `cheap` sorts by price; other words fuzzy-match
 * the model name, ID and owner.
 */
export function rankModels(models: Model[], term: string, options: RankOptions = {}): Model[] {
  const recent = options.recent ?? [];
  const words = term.toLowerCase().split(/\s+/).filter(Boolean);
  const filters = words.filter((w) => FILTERS[w]).map((w) => FILTERS[w]!);
  if (options.scope === 'free') filters.push(FILTERS.free!);
  const cheap = words.some((w) => SORTS.has(w));
  const query = words.filter((w) => !FILTERS[w] && !SORTS.has(w)).join(' ');
  const order = new Map(models.map((model, index) => [model.id, index]));
  const rank = (model: Model) => {
    if (model.id === options.current) return -2;
    const index = recent.indexOf(model.id);
    return index < 0 ? 1000 : index;
  };
  return chatModels(models)
    .filter((model) => filters.every((filter) => filter(model)))
    .map((model) => ({
      model,
      score: query
        ? fuzzyScore(query, `${model.name ?? ''} ${model.id} ${model.ownedBy ?? ''}`)
        : 0,
    }))
    .filter((entry) => entry.score >= 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (cheap
          ? blendedPrice(a.model, options.plan) - blendedPrice(b.model, options.plan)
          : rank(a.model) - rank(b.model)) ||
        statusRank(a.model) - statusRank(b.model) ||
        Number(!!b.model.free) - Number(!!a.model.free) ||
        order.get(a.model.id)! - order.get(b.model.id)!,
    )
    .map((entry) => entry.model);
}

function statusDot(model: Model, theme: Theme): string {
  const rank = statusRank(model);
  return rank === 0 ? theme.success('●') : rank === 1 ? theme.warning('◐') : theme.danger('○');
}

export function modelRow(
  model: Model,
  options: { current?: string; recent?: string[]; plan?: Plan; width?: number },
  theme: Theme,
): string {
  const width = Math.max(24, Math.min(44, (options.width ?? 80) - 40));
  const rawName = sanitize(model.id);
  const name =
    [...rawName].length > width ? `${[...rawName].slice(0, width - 1).join('')}…` : rawName;
  const badge = model.free ? theme.success(' FREE ') : '      ';
  const price = sanitize(shortModelPrice(model, options.plan)).padStart(13);
  const tags = [
    model.id === options.current ? theme.accent('current') : '',
    model.id !== options.current && options.recent?.includes(model.id) ? theme.muted('recent') : '',
    statusRank(model) === 2
      ? theme.danger('outage')
      : statusRank(model) === 1
        ? theme.warning('degraded')
        : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `${statusDot(model, theme)} ${name.padEnd(width)} ${badge} ${price}${tags ? `  ${tags}` : ''}`;
}

export function modelDetails(model: Model, plan: Plan = 'paid'): string {
  const savings = savingsPercent(model);
  const parts = [
    model.name && model.name !== model.id ? model.name : '',
    model.ownedBy ? `by ${model.ownedBy}` : '',
    formatModelPricing(model, plan),
    savings ? `${savings}% below official price` : '',
    model.contextWindow ? `${formatTokens(model.contextWindow)} context` : '',
    model.capabilities.tools === true
      ? 'tools ✓'
      : model.capabilities.tools === false
        ? 'no tools (chat only)'
        : '',
    model.capabilities.vision ? 'vision' : '',
    model.capabilities.reasoning ? 'reasoning' : '',
    model.free
      ? plan === 'free'
        ? 'free tier · $0 on your plan'
        : 'free tier · $0 on the Free plan'
      : '',
    model.status && model.status !== 'operational'
      ? `status: ${model.status.replace(/_/g, ' ')}`
      : '',
  ];
  return sanitize(parts.filter(Boolean).join(' · '));
}

export async function pickModel(
  models: Model[],
  config: Config,
  options: { scope?: ModelScope; color?: boolean } = {},
): Promise<Model> {
  const theme = createTheme(options.color);
  const scope: ModelScope = options.scope ?? (config.plan === 'free' ? 'free' : 'all');
  const available = chatModels(models);
  const free = available.filter((model) => model.free).length;
  const scopeLabel =
    scope === 'free'
      ? `${free} free models`
      : `${available.length} models${free ? ` · ${free} free` : ''}`;
  const id = await search({
    message: `Model · ${scopeLabel} · type to search (try: free, tools, cheap)`,
    pageSize: Math.max(6, Math.min(14, (process.stdout.rows ?? 24) - 8)),
    source: async (term) => {
      const ranked = rankModels(models, term ?? '', {
        current: config.model,
        recent: config.recentModels,
        scope,
        plan: config.plan,
      });
      if (!ranked.length)
        return [
          {
            name: theme.muted(
              scope === 'free' ? 'No free models match. Clear the search.' : 'No models match.',
            ),
            value: '',
            disabled: true,
          },
        ];
      return ranked.map((model) => ({
        value: model.id,
        short: sanitize(model.id),
        name: modelRow(
          model,
          {
            current: config.model,
            recent: config.recentModels,
            plan: config.plan,
            width: process.stdout.columns,
          },
          theme,
        ),
        description: modelDetails(model, config.plan),
      }));
    },
  });
  return models.find((m) => m.id === id)!;
}
