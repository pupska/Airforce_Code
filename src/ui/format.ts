import type { Theme } from './theme.js';

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
export const visibleLength = (value: string): number => [...value.replace(ANSI, '')].length;

function fit(value: string, width: number): string {
  const plain = value.replace(ANSI, '');
  if ([...plain].length <= width) return value + ' '.repeat(width - [...plain].length);
  return `${[...plain].slice(0, Math.max(1, width - 1)).join('')}…`;
}

/**
 * Renders a compact, terminal-width aware table. The last column absorbs the remaining
 * width and is truncated when necessary. Callers must sanitize untrusted cell text; theme
 * colors are allowed.
 */
export function table(
  headers: string[],
  rows: string[][],
  theme: Theme,
  width = process.stdout.columns ?? 100,
): string {
  if (!rows.length) return theme.muted('  (none)');
  const columns = headers.length;
  const widths = headers.map((header, index) =>
    Math.max(visibleLength(header), ...rows.map((row) => visibleLength(row[index] ?? ''))),
  );
  const fixed = widths.slice(0, -1).reduce((sum, value) => sum + value + 2, 2);
  widths[columns - 1] = Math.max(10, Math.min(widths[columns - 1]!, width - fixed - 1));
  const line = (cells: string[]) =>
    '  ' +
    cells
      .map((cell, index) => fit(cell, widths[index]!))
      .join('  ')
      .trimEnd();
  return [
    theme.muted(line(headers.map((h) => h.toUpperCase()))),
    ...rows.map((row) => line(row)),
  ].join('\n');
}

/** Renders aligned `label  value` lines. */
export function keyValues(entries: [string, string][], theme: Theme): string {
  const width = Math.max(...entries.map(([key]) => key.length), 4);
  return entries.map(([key, value]) => `  ${theme.muted(key.padEnd(width))}  ${value}`).join('\n');
}

export function heading(title: string, theme: Theme): string {
  return `\n${theme.strong(title)}`;
}

export function relativeTime(value: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(value).toLocaleDateString();
}

/** Renders doctor-style checks as a readable checklist. */
export function checklist(
  result: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] },
  theme: Theme,
): string {
  const width = Math.max(...result.checks.map((check) => check.name.length));
  return [
    ...result.checks.map(
      (check) =>
        `  ${check.ok ? theme.success('✓') : theme.danger('✗')} ${check.name.padEnd(width)}  ${theme.muted(check.detail)}`,
    ),
    '',
    result.ok
      ? theme.success('  All checks passed.')
      : theme.warning('  Some checks failed. Fix the items marked ✗ above.'),
  ].join('\n');
}
