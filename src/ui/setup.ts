import { input, password, select, confirm } from '@inquirer/prompts';
import type { Config } from '../config/config.js';
import { endpointSchema, FileAuthStore, saveConfig } from '../config/config.js';
import { AirforceProvider } from '../providers/airforce.js';
import type { Model } from '../agent/types.js';
import { AIRFORCE_API_URL } from '../auth/constants.js';
import { loginOAuth } from '../auth/oauth.js';
import { openBrowser } from '../auth/browser.js';
import { type Credentials } from '../auth/credentials.js';
import { sanitize } from '../security/redact.js';
import { logo, panel } from './brand.js';
import { createTheme } from './theme.js';
import { chatModels } from '../providers/airforce.js';
import { pickModel } from './model-picker.js';
export type AuthMethod = 'api-key' | 'oauth';

async function chooseAuthentication(method?: AuthMethod, allowOAuth = true): Promise<AuthMethod> {
  if (method === 'oauth' && !allowOAuth)
    throw new Error('OAuth is available only with the default api.airforce service.');
  return (
    method ??
    (await select({
      message: 'Authentication',
      choices: [
        { name: 'API Key', value: 'api-key' as const },
        ...(allowOAuth
          ? [{ name: 'Sign in with Airforce — OAuth', value: 'oauth' as const }]
          : [
              {
                name: 'OAuth — only available with api.airforce',
                value: 'oauth' as const,
                disabled: true,
              },
            ]),
      ],
    }))
  );
}

async function chooseEndpoint(config: Config): Promise<boolean> {
  const defaultOrigin = new URL(AIRFORCE_API_URL).origin;
  const currentIsDefault = new URL(config.baseUrl ?? AIRFORCE_API_URL).origin === defaultOrigin;
  const choice = await select({
    message: 'API service',
    choices: [
      {
        name: 'Default · api.airforce',
        value: 'default' as const,
        description: currentIsDefault ? 'Recommended · API key or OAuth' : undefined,
      },
      {
        name: 'Custom endpoint · API key only',
        value: 'custom' as const,
        description: 'For compatible OpenAI or Anthropic API deployments',
      },
    ],
    default: currentIsDefault ? 'default' : 'custom',
  });
  if (choice === 'default') {
    config.baseUrl = AIRFORCE_API_URL;
    config.oauthIssuer = AIRFORCE_API_URL;
    return true;
  }
  config.baseUrl = await input({
    message: 'Custom API base URL (HTTPS; /v1 suffix optional)',
    default: currentIsDefault ? '' : config.baseUrl,
    validate: (value) =>
      endpointSchema.safeParse(value).success ||
      'Enter a valid HTTPS URL (HTTP allowed for localhost tests).',
  });
  return false;
}

async function enterCredentials(
  config: Config,
  method: AuthMethod,
  browser: boolean | undefined,
): Promise<Credentials> {
  if (method === 'api-key')
    return {
      kind: 'api-key',
      apiKey: await password({
        message: 'API key',
        mask: '*',
        validate: (value) => value.trim().length > 0 || 'An API key is required',
      }),
    };
  const controller = new AbortController();
  const abort = () => controller.abort(new Error('Sign-in cancelled'));
  process.once('SIGINT', abort);
  try {
    return await loginOAuth(
      config,
      async (url) => {
        process.stderr.write(`\nOpen this URL in your browser to sign in:\n${url}\n\n`);
        if (browser !== false)
          try {
            await openBrowser(url);
          } catch {
            process.stderr.write(
              'Browser could not be opened automatically. Open the URL above manually.\n',
            );
          }
      },
      controller.signal,
    );
  } finally {
    process.off('SIGINT', abort);
  }
}
export { fuzzyScore, pickModel } from './model-picker.js';

async function choosePlan(config: Config, models: Model[]): Promise<void> {
  const free = chatModels(models).filter((model) => model.free).length;
  if (!free) {
    config.plan = 'paid';
    return;
  }
  config.plan = await select({
    message: 'Which api.airforce plan do you use?',
    choices: [
      {
        name: `Free plan · ${free} free-tier models at no cost`,
        value: 'free' as const,
        description: 'Only free-tier models are shown. Rate limited to 1 request per minute.',
      },
      {
        name: 'Paid plan or pay-as-you-go · all models',
        value: 'paid' as const,
        description: 'Costs are estimated from live per-model subscription prices.',
      },
    ],
    default: config.plan,
  });
}
export async function setup(
  config: Config,
  home: string,
  options: { method?: 'api-key' | 'oauth'; browser?: boolean; persist?: boolean } = {},
): Promise<{ config: Config; credentials: Credentials }> {
  const theme = createTheme();
  process.stderr.write(`\n${logo(theme)}\n\n`);
  process.stderr.write(
    `${panel(
      'Welcome to Airforce Code',
      [
        'A coding agent that works with you inside your projects.',
        '',
        'This one-time setup connects your account and chooses safe defaults.',
        'You can change every setting later with /config.',
      ],
      theme,
    )}\n\n`,
  );
  process.stderr.write(`${theme.muted('[1/5] API service')}\n`);
  const defaultService = await chooseEndpoint(config);
  process.stderr.write(`\n${theme.muted('[2/5] Account')}\n`);
  const method = await chooseAuthentication(options.method, defaultService);
  const credentials = await enterCredentials(config, method, options.browser);
  const provider = new AirforceProvider(config, credentials);
  process.stderr.write(`  ${theme.muted('Connecting and loading models…')}\n`);
  const models = await provider.models();
  if (!models.length) throw new Error('The API returned no models. Check access for this API key.');
  const usable = chatModels(models);
  const freeCount = usable.filter((model) => model.free).length;
  process.stderr.write(
    `  ${theme.success('✓')} Credentials validated · ${usable.length} chat models loaded${freeCount ? ` · ${freeCount} free` : ''}.\n`,
  );
  process.stderr.write(`\n${theme.muted('[3/5] Plan')}\n`);
  if (defaultService) await choosePlan(config, models);
  else {
    config.plan = 'paid';
    process.stderr.write(
      `  ${theme.muted('Custom endpoint · prices come from its model list.')}\n`,
    );
  }
  process.stderr.write(`\n${theme.muted('[4/5] Default model')}\n`);
  config.model = (await pickModel(models, config)).id;
  config.recentModels = [
    config.model,
    ...config.recentModels.filter((model) => model !== config.model),
  ].slice(0, 10);
  process.stderr.write(`\n${theme.muted('[5/5] Safety defaults')}\n`);
  config.permissionMode = await select({
    message: 'Default permission mode',
    choices: [
      { name: 'Ask — approve edits and execution', value: 'ask' as const },
      { name: 'Edit — allow repository edits; approve execution', value: 'edit' as const },
      {
        name: 'Auto — allow ordinary file edits; approve unsandboxed execution',
        value: 'auto' as const,
      },
    ],
  });
  const persist =
    options.persist ??
    (await confirm({
      message:
        credentials.kind === 'oauth'
          ? 'Save sign-in in a private local credential file? (unencrypted; expires automatically)'
          : 'Save API key in a private local credential file? (unencrypted; choose No to use AIRFORCE_API_KEY)',
      default: credentials.kind === 'oauth',
    }));
  if (persist) await new FileAuthStore(home).save(credentials);
  config.onboardingComplete = true;
  await saveConfig(home, config);
  process.stderr.write(
    `\n${panel(
      'Setup complete',
      [
        `${theme.success('✓')} Account connected`,
        `${theme.success('✓')} Model: ${sanitize(config.model)}`,
        `${theme.success('✓')} Plan: ${config.plan === 'free' ? 'Free (free-tier models only)' : 'Paid / pay-as-you-go'}`,
        `${theme.success('✓')} Permission mode: ${config.permissionMode}`,
        'Telemetry is not collected.',
      ],
      theme,
    )}\n\n`,
  );
  if (credentials.kind === 'oauth')
    process.stderr.write(
      '  OAuth sign-in expires in 24 hours or sooner; use airforce login again when needed.\n',
    );
  return { config, credentials };
}

export async function updateAuthentication(
  config: Config,
  home: string,
  options: { method?: AuthMethod; browser?: boolean } = {},
): Promise<{ config: Config; credentials: Credentials }> {
  const theme = createTheme();
  process.stderr.write(`\n${logo(theme)}\n\n`);
  process.stderr.write(
    `${panel(
      'Authentication',
      [
        'Replace the saved API key or sign in again with OAuth.',
        'Existing credentials stay active until the replacement is validated.',
      ],
      theme,
    )}\n\n`,
  );
  const defaultService = await chooseEndpoint(config);
  const method = await chooseAuthentication(options.method, defaultService);
  const credentials = await enterCredentials(config, method, options.browser);
  const provider = new AirforceProvider(config, credentials);
  process.stderr.write(`  ${theme.muted('Validating credentials and loading models…')}\n`);
  const models = await provider.models();
  if (!models.length) throw new Error('The API returned no models. Credentials were not changed.');
  const current = models.find((model) => model.id === config.model);
  if (!current) config.model = (await pickModel(models, config)).id;
  config.onboardingComplete = true;
  if (config.model)
    config.recentModels = [
      config.model,
      ...config.recentModels.filter((model) => model !== config.model),
    ].slice(0, 10);
  await new FileAuthStore(home).save(credentials);
  await saveConfig(home, config);
  process.stderr.write(
    `${theme.success('✓')} Authentication updated · ${models.length} models available${current ? ` · model ${sanitize(current.id)} retained` : ''}\n\n`,
  );
  return { config, credentials };
}
