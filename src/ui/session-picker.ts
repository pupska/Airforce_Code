import { search } from '@inquirer/prompts';
import type { Session } from '../sessions/store.js';
import { sanitize } from '../security/redact.js';
import { formatTokens, formatUsd } from '../models/pricing.js';
import { relativeTime } from './format.js';

export async function pickSession(sessions: Session[]): Promise<string> {
  const id = await search({
    message: 'Resume a session · search by title or ID',
    pageSize: 10,
    source: async (term) => {
      const query = (term ?? '').toLowerCase();
      return sessions
        .filter(
          (session) =>
            !query ||
            session.title.toLowerCase().includes(query) ||
            session.id.toLowerCase().includes(query),
        )
        .map((session) => ({
          name: sanitize(session.title),
          value: session.id,
          description: sanitize(
            `${relativeTime(session.updatedAt)} · ${session.messages.length} messages · ${formatTokens(session.usage.inputTokens + session.usage.outputTokens)} tokens · ${session.usage.priced ? `est. ${formatUsd(session.usage.costUsd)}` : 'price unavailable'} · ${session.id.slice(0, 8)}`,
          ),
        }));
    },
  });
  return id;
}
