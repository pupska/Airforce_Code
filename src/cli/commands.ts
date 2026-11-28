export type CommandCategory = 'Start' | 'Model & account' | 'Work' | 'Git' | 'Sessions' | 'Inspect';
export interface SlashCommand {
  name: string;
  description: string;
  usage?: string;
  prompt?: string;
  category?: CommandCategory;
}
export const commandCategories: CommandCategory[] = [
  'Start',
  'Model & account',
  'Work',
  'Git',
  'Sessions',
  'Inspect',
];
export const slashCommands: SlashCommand[] = [
  { name: 'help', category: 'Start', description: 'Commands, input and shortcuts' },
  {
    name: 'auth',
    category: 'Model & account',
    description: 'Replace API key or sign in again with OAuth',
    usage: '[api-key|oauth]',
  },
  {
    name: 'model',
    category: 'Model & account',
    description: 'Search and pick a model with live prices; "free" lists free models',
    usage: '[free | refresh | model-id]',
  },
  {
    name: 'plan',
    category: 'Model & account',
    description: 'Set your api.airforce plan (free plan = free models at $0)',
    usage: '[free|paid]',
  },
  {
    name: 'cost',
    category: 'Model & account',
    description: 'Show token usage and estimated cost for this session',
  },
  {
    name: 'init',
    category: 'Start',
    description: 'Inspect project and draft a concise AIRFORCE.md',
    prompt:
      'Inspect this project and create a concise AIRFORCE.md with verified architecture, commands, conventions, tests and directories to avoid. Read any existing instructions first. Do not overwrite existing guidance without preserving it.',
  },
  {
    name: 'compact',
    category: 'Work',
    description: 'Summarize context; keep full history on disk',
  },
  { name: 'clear', category: 'Start', description: 'Clear terminal display (history retained)' },
  {
    name: 'review',
    category: 'Work',
    description: 'Review changes for concrete correctness/security issues',
    prompt:
      'Review the current Git diff. Focus on concrete bugs, regressions, security, edge cases, compatibility and missing tests. Include file and line references and severity. Do not edit files.',
  },
  { name: 'diff', category: 'Git', description: 'Show current unstaged diff' },
  {
    name: 'permissions',
    category: 'Model & account',
    description: 'Inspect or select permission mode',
    usage: '[ask|edit|auto]',
  },
  {
    name: 'status',
    category: 'Inspect',
    description: 'Session, model, repository, Git and permissions',
  },
  { name: 'resume', category: 'Sessions', description: 'Resume a saved session', usage: '[id]' },
  { name: 'sessions', category: 'Sessions', description: 'List saved sessions' },
  { name: 'new', category: 'Sessions', description: 'Start a new conversation' },
  {
    name: 'config',
    category: 'Model & account',
    description: 'Inspect or change ordinary user settings',
  },
  {
    name: 'instructions',
    category: 'Inspect',
    description: 'Show loaded project instructions and precedence',
  },
  {
    name: 'question',
    category: 'Work',
    description: 'Toggle clarification-first mode; all mutations blocked',
    usage: '[off | request]',
  },
  {
    name: 'undo',
    category: 'Work',
    description: 'Undo last tracked file edit if content still matches',
  },
  {
    name: 'redo',
    category: 'Work',
    description: 'Redo a previously undone edit if content still matches',
  },
  { name: 'files', category: 'Inspect', description: 'Show files read for context' },
  { name: 'context', category: 'Inspect', description: 'Show estimated context usage' },
  { name: 'git', category: 'Git', description: 'Show Git status' },
  {
    name: 'commit',
    category: 'Git',
    description: 'Review tracked changes and propose/create a commit with approval',
    prompt:
      'Inspect Git status and diff, identify changes exclusively made in this Airforce session, summarize exactly what would be committed, and propose a commit message. Use git_commit only for tracked paths. It will request approval. Never include pre-existing user work.',
  },
  {
    name: 'branch',
    category: 'Git',
    description: 'Inspect branches or create a branch with approval',
    usage: '[name]',
  },
  { name: 'tools', category: 'Inspect', description: 'List registered tools' },
  {
    name: 'mcp',
    category: 'Inspect',
    description: 'List or explicitly connect configured MCP servers',
    usage: '[connect name]',
  },
  { name: 'hooks', category: 'Inspect', description: 'Inspect configured permission-aware hooks' },
  { name: 'history', category: 'Sessions', description: 'Show recent conversation' },
  {
    name: 'export',
    category: 'Sessions',
    description: 'Export the current session as JSON to stdout',
  },
  {
    name: 'doctor',
    category: 'Start',
    description: 'Check configuration, API and local environment',
  },
  { name: 'exit', category: 'Start', description: 'Save and exit' },
];
export function parseSlash(value: string): { name: string; args: string } | undefined {
  if (!value.startsWith('/')) return undefined;
  const match = /^\/([^\s]+)\s*([\s\S]*)$/.exec(value.trim());
  return match ? { name: match[1]!, args: match[2] ?? '' } : { name: 'help', args: '' };
}
