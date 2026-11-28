import { readFile } from 'node:fs/promises';
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
if (process.env.GITHUB_REF_NAME !== `v${pkg.version}`)
  throw new Error('Release tag must match package.json version');
const changelog = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
if (!changelog.includes(`[${pkg.version}]`))
  throw new Error('Add a versioned changelog entry before release');
// npm provenance rejects packages whose repository URL differs from the building repository.
if (process.env.GITHUB_REPOSITORY) {
  const url = String(pkg.repository?.url ?? '').toLowerCase();
  if (!url.includes(`github.com/${process.env.GITHUB_REPOSITORY.toLowerCase()}`))
    throw new Error(
      `package.json repository.url (${pkg.repository?.url}) must point to ${process.env.GITHUB_REPOSITORY}`,
    );
}
console.log(`Release v${pkg.version} checks passed.`);
