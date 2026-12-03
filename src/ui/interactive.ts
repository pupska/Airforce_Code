import { basename } from 'node:path';
import { confirm, input, select } from '@inquirer/prompts';
import type { Config } from '../config/config.js';
import { saveConfig, loadUserConfig } from '../config/config.js';
import type { AirforceProvider } from '../providers/airforce.js';
import type { Runtime } from '../agent/runtime.js';
import type { Session } from '../sessions/store.js';
import { newSession } from '../sessions/store.js';
import { slashCommands, parseSlash, commandCategories } from '../cli/commands.js';
import { GIT_NOT_INSTALLED_HELP } from '../tools/git.js';
import { pickModel, modelDetails } from './model-picker.js';
import { Output } from './output.js';
import { estimateTokens } from '../context/manager.js';
import { loadInstructions } from '../instructions/load.js';
import { sanitize, Redactor } from '../security/redact.js';
import { formatError } from '../utils/errors.js';
import type { McpManager } from '../mcp/manager.js';
import { logo, panel } from './brand.js';
import { readAgentInput } from './prompt.js';
import { createTheme } from './theme.js';
import type { AuthMethod } from './setup.js';
import { formatTokens, formatUsd, shortModelPrice } from '../models/pricing.js';
import { checklist, keyValues, relativeTime, table } from './format.js';
import type { Model } from '../agent/types.js';
import { pickSession } from './session-picker.js';
import { renderStatus } from './status.js';
export interface InteractiveOptions {
  config: Config;
  home: string;
  provider: AirforceProvider;
  runtime: Runtime;
  session: Session;
  output: Output;
  redactor: Redactor;
  mcp: McpManager;
  run: (prompt: string) => Promise<void>;
  doctor: () => Promise<unknown>;
  reauthenticate: (method?: AuthMethod) => Promise<void>;
}
export async function interactive(o: InteractiveOptions): Promise<Session | undefined> {
  const { runtime: r, session: s, output: out } = o;
  const colorEnabled =
    o.output.options.color !== false && !process.env.NO_COLOR && !!process.stdout.isTTY;
  const theme = createTheme(colorEnabled);
  const git = sanitize((await r.git.status()).split('\n')[0] || 'Not a Git repository');
  const modelSummary = (model: Model | undefined) => {
    const id = sanitize(o.config.model ?? 'none');
    if (!model) return id;
    const price = sanitize(shortModelPrice(model, o.config.plan));
    return `${theme.accent(id)}${model.free ? ` ${theme.success('FREE')}` : ''} ${theme.muted(`${price} per 1M in/out`)}`;
  };
  const costLabel = () =>
    s.usage.priced
      ? `est. ${formatUsd(s.usage.costUsd)}`
      : s.usage.inputTokens + s.usage.outputTokens
        ? 'price unavailable'
        : '$0.00';
  process.stdout.write(`\n${logo(theme)}\n\n`);
  process.stdout.write(
    `${panel(
      'Workspace',
      [
        `${theme.strong(sanitize(basename(s.root) || s.root))}  ${theme.muted(sanitize(s.root))}`,
        '',
        `${theme.muted('Model  ')} ${modelSummary(o.provider.currentModel)}`,
        `${theme.muted('Plan   ')} ${o.config.plan === 'free' ? 'Free · free-tier models only' : 'Paid / pay-as-you-go'}`,
        `${theme.muted('Mode   ')} ${r.policy.mode}${s.questionFirst ? ' · question-first' : ''}`,
        `${theme.muted('Usage  ')} ${formatTokens(s.usage.inputTokens)} in · ${formatTokens(s.usage.outputTokens)} out · ${costLabel()}`,
        `${theme.muted('Git    ')} ${git}`,
        `${theme.muted('Session')} ${s.messages.length ? `${sanitize(s.title)} · ` : ''}${s.id.slice(0, 8)}`,
      ],
      theme,
    )}\n\n`,
  );
  process.stdout.write(
    `${theme.muted('  Describe a task to get started, or type')} ${theme.accent('/')} ${theme.muted('for commands.')}\n`,
  );
  process.stdout.write(
    `${theme.muted('  /model switch model · /plan free-only · /help all commands · Esc cancels work · Ctrl+C twice exits')}\n`,
  );
  const history = s.requirements.slice(-100).reverse();
  let closed = false;
  while (!closed) {
    const line = await readAgentInput(
      slashCommands,
      history,
      {
        model: `${o.config.model ?? 'No model'}${o.provider.currentModel?.free ? ' (free)' : ''}`,
        mode: `${r.policy.mode}${s.questionFirst ? ' · question-first' : ''}`,
        project: basename(s.root) || s.root,
        cost: costLabel(),
      },
      theme,
    );
    if (line === undefined) break;
    if (!line.trim()) continue;
    history.unshift(line);
    try {
      const command = parseSlash(line);
      if (!command) {
        await o.run(line);
        continue;
      }
      const definition = slashCommands.find((c) => c.name === command.name);
      if (!definition) {
        out.print(`Unknown command /${command.name}. Use /help.`);
        continue;
      }
      if (['git', 'diff', 'branch', 'commit', 'review'].includes(command.name) && !r.gitAvailable) {
        out.print(theme.warning(`  ${GIT_NOT_INSTALLED_HELP}`));
        continue;
      }
      if (definition.prompt) {
        const previous = s.questionFirst;
        if (command.name === 'review') s.questionFirst = true;
        try {
          await o.run(definition.prompt + (command.args ? '\n' + command.args : ''));
        } finally {
          s.questionFirst = previous;
          r.policy.questionFirst = previous;
        }
        continue;
      }
      switch (command.name) {
        case 'help': {
          const sections = commandCategories.map((category) => {
            const commands = slashCommands.filter((c) => (c.category ?? 'Inspect') === category);
            const width =
              Math.max(
                ...slashCommands.map((c) => c.name.length + (c.usage ? c.usage.length + 1 : 0)),
              ) + 1;
            return [
              theme.strong(category),
              ...commands.map(
                (c) =>
                  `  ${theme.accent(`/${c.name}${c.usage ? ` ${c.usage}` : ''}`.padEnd(width + 1))}  ${c.description}`,
              ),
            ].join('\n');
          });
          out.print(
            [
              ...sections,
              [
                theme.strong('Keys'),
                `  ${theme.accent('Enter'.padEnd(14))}  send · ${theme.accent('Ctrl+J')} or trailing ${theme.accent('\\')} adds a new line · paste keeps line breaks`,
                `  ${theme.accent('↑ / ↓'.padEnd(14))}  history, or move through the / command list`,
                `  ${theme.accent('Ctrl+A / E'.padEnd(14))}  start / end of line · ${theme.accent('Ctrl+W')} delete word · ${theme.accent('Ctrl+U / K')} delete to start / end`,
                `  ${theme.accent('Esc'.padEnd(14))}  clear input · while working: cancel the request`,
                `  ${theme.accent('Ctrl+C'.padEnd(14))}  clear input · press again on an empty prompt to exit`,
              ].join('\n'),
            ].join('\n\n'),
          );
          break;
        }
        case 'exit':
          closed = true;
          break;
        case 'auth': {
          const method = command.args || undefined;
          if (method && method !== 'api-key' && method !== 'oauth')
            throw new Error('Usage: /auth [api-key|oauth]');
          await o.reauthenticate(method as AuthMethod | undefined);
          out.print('Authentication updated. Reloading the agent with the new credentials.');
          return s;
        }
        case 'model': {
          const arg = command.args.trim();
          if (arg === 'refresh') o.provider.invalidateModels();
          const models = await o.provider.models();
          const keyword = ['', 'refresh', 'free', 'all'].includes(arg);
          const model = keyword
            ? await pickModel(models, o.config, {
                scope: arg === 'free' ? 'free' : arg === 'all' ? 'all' : undefined,
                color: colorEnabled,
              })
            : models.find((m) => m.id === arg);
          if (!model) throw new Error(`Model ${arg} not found. Use /model to search.`);
          if (model.chat === false)
            throw new Error(`${model.id} is not a chat model and cannot run coding tasks.`);
          if (o.config.plan === 'free' && !model.free)
            out.print(
              theme.warning(
                `  ${model.id} is not a free-tier model; the Free plan cannot use it. Use /plan paid if you have a subscription.`,
              ),
            );
          o.provider.setModel(model);
          o.config.model = model.id;
          o.config.recentModels = [
            model.id,
            ...o.config.recentModels.filter((id) => id !== model.id),
          ].slice(0, 10);
          const user = await loadUserConfig(o.home);
          await saveConfig(o.home, {
            ...user,
            model: model.id,
            recentModels: o.config.recentModels,
          });
          out.print(
            `${theme.success('✓')} Model ${theme.accent(sanitize(model.id))}\n  ${theme.muted(modelDetails(model, o.config.plan))}`,
          );
          if (model.status === 'major_outage')
            out.print(
              theme.warning('  This model currently reports an outage; requests may fail.'),
            );
          if (model.capabilities.tools === false)
            out.print(
              theme.warning(
                '  This model does not support tools, so it can only chat — it cannot read or edit files.',
              ),
            );
          break;
        }
        case 'plan': {
          const arg = command.args.trim();
          const plan =
            arg === 'free' || arg === 'paid'
              ? arg
              : await select({
                  message: 'api.airforce plan',
                  choices: [
                    {
                      name: 'Free · free-tier models only, $0',
                      value: 'free' as const,
                    },
                    { name: 'Paid or pay-as-you-go · all models', value: 'paid' as const },
                  ],
                  default: o.config.plan,
                });
          o.config.plan = plan;
          const user = await loadUserConfig(o.home);
          await saveConfig(o.home, { ...user, plan });
          out.print(
            `${theme.success('✓')} Plan: ${plan === 'free' ? 'Free — the model picker shows free-tier models and costs are $0' : 'Paid — all models, costs estimated from live prices'}`,
          );
          if (plan === 'free' && o.provider.currentModel && !o.provider.currentModel.free)
            out.print(
              theme.warning(
                `  Current model ${sanitize(o.provider.currentModel.id)} is not free. Run /model to pick a free one.`,
              ),
            );
          break;
        }
        case 'cost': {
          const model = o.provider.currentModel;
          out.print(
            keyValues(
              [
                ['Input', `${s.usage.inputTokens.toLocaleString('en-US')} tokens`],
                ['Output', `${s.usage.outputTokens.toLocaleString('en-US')} tokens`],
                ['Estimated', costLabel()],
                [
                  'Model',
                  model ? modelDetails(model, o.config.plan) : sanitize(o.config.model ?? 'none'),
                ],
              ],
              theme,
            ) +
              `\n  ${theme.muted('Estimates use live per-model prices; billed amounts can differ.')}`,
          );
          break;
        }
        case 'permissions': {
          const mode = ['ask', 'edit', 'auto'].includes(command.args)
            ? (command.args as Config['permissionMode'])
            : await select({
                message: 'Permission mode',
                choices: ['ask', 'edit', 'auto'].map((value) => ({
                  name: value,
                  value: value as Config['permissionMode'],
                })),
              });
          r.policy.mode = mode;
          out.print(`Permission mode: ${mode}. Executables still require explicit approval.`);
          break;
        }
        case 'question': {
          s.questionFirst = command.args === 'off' ? false : command.args ? true : !s.questionFirst;
          r.policy.questionFirst = s.questionFirst;
          await r.store.save(s);
          out.print(
            `Question-first mode ${s.questionFirst ? 'enabled (read-only until /question off)' : 'disabled'}.`,
          );
          if (command.args && command.args !== 'off') await o.run(command.args);
          break;
        }
        case 'status':
          out.print(
            renderStatus({
              session: s,
              config: o.config,
              mode: r.policy.mode,
              git: await r.git.status(),
              contextTokens: estimateTokens(r.context.build(await r.system())),
              theme,
              model: o.provider.currentModel,
            }),
          );
          break;
        case 'git':
          out.print(await r.git.status());
          break;
        case 'diff':
          out.print((await r.git.run(['diff', '--no-ext-diff', '--no-textconv'])).stdout);
          break;
        case 'branch':
          if (command.args)
            out.print(
              await r.registry.execute(
                {
                  id: 'ui-branch',
                  name: 'git_branch',
                  arguments: JSON.stringify({ name: command.args }),
                },
                { signal: AbortSignal.timeout(30000), emit: out.event },
              ),
            );
          else out.print((await r.git.run(['branch', '--list'])).stdout);
          break;
        case 'files':
          out.print(
            r.index.accessed.size
              ? [...r.index.accessed].map((file) => `  ${sanitize(file)}`).join('\n')
              : theme.muted('  No files have been read in this session yet.'),
          );
          break;
        case 'tools':
          out.print(
            table(
              ['Tool', 'Description'],
              r.registry
                .definitions()
                .map((t) => [
                  theme.accent(sanitize(t.name)),
                  sanitize(t.description.split('\n')[0] ?? ''),
                ]),
              theme,
            ),
          );
          break;
        case 'instructions':
          out.print(await loadInstructions(r.guard));
          break;
        case 'context': {
          const used = estimateTokens(r.context.build(await r.system()));
          out.print(
            keyValues(
              [
                [
                  'Estimated',
                  `${formatTokens(used)} of ${formatTokens(o.config.contextTokens)} tokens (${Math.round((used / o.config.contextTokens) * 100)}%)`,
                ],
                ['Messages', `${s.messages.length} in history · ${s.compactedUntil} compacted`],
                [
                  'Summary',
                  s.summary
                    ? `${sanitize(s.summary).slice(0, 200)}${s.summary.length > 200 ? '…' : ''}`
                    : 'none',
                ],
              ],
              theme,
            ) +
              `\n  ${theme.muted('Use /compact to summarize older history when the context fills up.')}`,
          );
          break;
        }
        case 'compact': {
          const controller = new AbortController();
          const abort = () => controller.abort();
          process.once('SIGINT', abort);
          try {
            await r.context.compact(o.provider, await r.system(), controller.signal, out.event);
            await r.store.save(s);
          } finally {
            process.off('SIGINT', abort);
          }
          break;
        }
        case 'clear':
          if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
          break;
        case 'undo':
        case 'redo':
          await r.policy.require({
            tool: command.name,
            description: `${command.name} most recent tracked file change`,
            risk: 'destructive',
          });
          out.print(await r.editor.undo(command.name === 'redo'));
          break;
        case 'hooks':
          out.print(
            o.config.hooks.length
              ? table(
                  ['Event', 'Tool', 'Command'],
                  o.config.hooks.map((h) => [
                    h.event,
                    h.tool ?? 'any',
                    sanitize([h.command, ...h.args].join(' ')),
                  ]),
                  theme,
                )
              : theme.muted('  No hooks configured. See README → MCP and hooks.'),
          );
          break;
        case 'history': {
          const recent = s.messages
            .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
            .slice(-20);
          out.print(
            recent.length
              ? recent
                  .map((m) => {
                    const who = m.role === 'user' ? theme.accent('You') : theme.strong('Airforce');
                    const text = sanitize(m.content).replace(/\s+/g, ' ').trim();
                    return `  ${who}  ${text.length > 240 ? `${text.slice(0, 239)}…` : text}`;
                  })
                  .join('\n')
              : theme.muted('  No conversation yet.'),
          );
          break;
        }
        case 'export':
          out.print(o.redactor.value(s));
          break;
        case 'sessions': {
          const sessions = await r.store.list();
          out.print(
            table(
              ['ID', 'Updated', 'Msgs', 'Cost', 'Title'],
              sessions
                .slice(0, 30)
                .map((x) => [
                  x.id === s.id ? theme.accent(x.id.slice(0, 8)) : x.id.slice(0, 8),
                  relativeTime(x.updatedAt),
                  String(x.messages.length),
                  x.usage.priced ? formatUsd(x.usage.costUsd) : '—',
                  `${sanitize(x.title)}${x.root !== s.root ? theme.muted(` · ${sanitize(basename(x.root))}`) : ''}`,
                ]),
              theme,
            ) + `\n  ${theme.muted('Resume one with /resume or airforce resume.')}`,
          );
          break;
        }
        case 'resume': {
          const sessions = (await r.store.list()).filter((x) => x.root === s.root);
          if (!sessions.length) {
            out.print('No sessions for this project.');
            break;
          }
          const id = command.args || (await pickSession(sessions));
          const next = await r.store.load(id);
          if (next.root !== s.root)
            throw new Error('Session belongs to a different project; use --cwd with that project.');
          return next;
        }
        case 'new':
          return newSession(s.root);
        case 'config': {
          const key = await select({
            message: 'Setting',
            choices: [
              { name: 'Inspect all settings', value: 'inspect' },
              { name: 'Default model', value: 'model' },
              { name: 'Default permissions', value: 'permissionMode' },
              { name: 'Plan — free or paid', value: 'plan' },
              { name: 'API endpoint', value: 'baseUrl' },
              {
                name: 'Authentication — API key or OAuth',
                value: 'auth',
              },
            ],
          });
          if (key === 'auth') {
            await o.reauthenticate();
            out.print('Authentication updated. Reloading the agent with the new credentials.');
            return s;
          }
          if (key === 'inspect') {
            out.print(
              keyValues(
                [
                  ['baseUrl', sanitize(o.config.baseUrl)],
                  ['protocol', o.config.protocol],
                  ['model', sanitize(o.config.model ?? 'none')],
                  ['plan', o.config.plan],
                  ['permissionMode', o.config.permissionMode],
                  ['contextTokens', String(o.config.contextTokens)],
                  ['maxOutputTokens', String(o.config.maxOutputTokens)],
                  ['maxTurns', String(o.config.maxTurns)],
                  ['network', String(o.config.network)],
                  ['allowedCommands', String(o.config.allowedCommands.length)],
                  ['mcpServers', String(Object.keys(o.config.mcpServers).length)],
                  ['hooks', String(o.config.hooks.length)],
                ],
                theme,
              ),
            );
            break;
          }
          const user = await loadUserConfig(o.home);
          if (key === 'permissionMode' || key === 'plan') {
            const choices = key === 'plan' ? ['free', 'paid'] : ['ask', 'edit', 'auto'];
            const value = await select({
              message: key,
              choices: choices.map((value) => ({ name: value, value })),
              default: String(user[key]),
            });
            await saveConfig(o.home, { ...user, [key]: value });
            if (key === 'plan') o.config.plan = value as Config['plan'];
            out.print(
              key === 'plan'
                ? 'Saved.'
                : 'Saved. Restart Airforce to apply, or use /permissions now.',
            );
            break;
          }
          if (key === 'model') {
            out.print('Use /model to choose a model; it is saved as the default automatically.');
            break;
          }
          const value = await input({
            message: key,
            default: String(user[key as keyof Config] ?? ''),
          });
          if (
            key === 'baseUrl' &&
            !(await confirm({
              message:
                'This endpoint will receive your API key and repository context after restart. Save?',
              default: false,
            }))
          )
            break;
          await saveConfig(o.home, { ...user, [key]: value });
          out.print('Saved. Restart Airforce to apply.');
          break;
        }
        case 'mcp': {
          if (command.args.startsWith('connect '))
            await o.mcp.connect(command.args.slice(8).trim());
          const servers = o.mcp.status();
          out.print(
            servers.length
              ? table(
                  ['Server', 'Enabled', 'Connected'],
                  servers.map((x) => [
                    sanitize(x.name),
                    x.enabled ? 'yes' : 'no',
                    x.connected ? theme.success('connected') : theme.muted('no'),
                  ]),
                  theme,
                ) + `\n  ${theme.muted('Connect with /mcp connect NAME.')}`
              : theme.muted(
                  '  No MCP servers configured. Add one with: airforce mcp add NAME COMMAND [ARGS...]',
                ),
          );
          break;
        }
        case 'doctor':
          out.print(
            checklist(
              (await o.doctor()) as {
                ok: boolean;
                checks: { name: string; ok: boolean; detail: string }[];
              },
              theme,
            ),
          );
          break;
      }
    } catch (e) {
      if ((e as { name?: string })?.name === 'ExitPromptError') continue;
      out.print(theme.danger(`✗ ${sanitize(o.redactor.text(formatError(e)))}`));
    }
  }
  await r.store.save(s);
  return undefined;
}
