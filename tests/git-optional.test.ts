import { it, expect, afterEach } from 'vitest';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { workspace, FakeProvider } from './helpers.js';
import { createRuntime } from '../src/agent/runtime.js';
import { configSchema } from '../src/config/config.js';
import { newSession } from '../src/sessions/store.js';
import { Redactor } from '../src/security/redact.js';
import { Git, GIT_NOT_INSTALLED } from '../src/tools/git.js';
import { LocalExecutor, type Executor } from '../src/tools/process.js';
import { AirforceError } from '../src/utils/errors.js';
import { renderStatus } from '../src/ui/status.js';
import { createTheme } from '../src/ui/theme.js';

const originalPath = process.env.PATH;
afterEach(() => {
  process.env.PATH = originalPath;
});

const missingGit: Executor = {
  run: async (command) => {
    throw new AirforceError(
      `Cannot execute ${command}: it is not installed or not on PATH.`,
      'COMMAND_NOT_FOUND',
    );
  },
};

it('treats a missing git executable as optional instead of failing', async () => {
  const git = new Git('/project', missingGit);
  expect(await git.available()).toBe(false);
  expect(await git.status()).toBe(GIT_NOT_INSTALLED);
  await expect(git.run(['status'])).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE' });
});

it('reports a clear error when any executable is missing', async () => {
  const w = await workspace();
  try {
    await expect(
      new LocalExecutor().run(
        'airforce-missing-executable',
        [],
        w.root,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_FOUND' });
  } finally {
    await w.cleanup();
  }
});

it('starts a session without Git on PATH and hides Git tools', async () => {
  const w = await workspace();
  try {
    const empty = join(w.base, 'empty-bin');
    await mkdir(empty);
    process.env.PATH = empty;
    const session = newSession(w.root);
    const runtime = await createRuntime(
      configSchema.parse({}),
      w.home,
      session,
      new FakeProvider([]),
      async () => true,
      () => {},
      new Redactor(),
    );
    expect(runtime.gitAvailable).toBe(false);
    const tools = runtime.registry.definitions().map((tool) => tool.name);
    expect(tools).toContain('read_file');
    expect(tools.some((name) => name.startsWith('git_'))).toBe(false);
    expect(await runtime.system()).toContain('Git is not installed');
    expect(
      renderStatus({
        session,
        config: configSchema.parse({}),
        mode: 'ask',
        git: await runtime.git.status(),
        contextTokens: 100,
        theme: createTheme(false),
      }),
    ).toContain('Git not installed');
  } finally {
    await w.cleanup();
  }
});
