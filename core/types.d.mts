// Shapes of the persisted state, shared by the server modules through JSDoc
// (`@param {import('./types').Task} task`). Fields not listed yet stay allowed
// through the index signatures, so the types can be tightened gradually.

export type ProjectModule = 'dev' | 'communication' | 'assistant';
export type WorkContext = ProjectModule | 'assistant';

export type Engine = 'claude' | 'codex' | 'copilot' | 'ollama';

export interface CommandOptions {
  input?: string;
  timeout?: number;
  maxBytes?: number;
  env?: Record<string, string>;
  includeOutputOnError?: boolean;
  cwd?: string;
  processGroup?: boolean;
}

export interface Project {
  id: string;
  type?: 'assistant';
  modules: ProjectModule[];
  name: string;
  description?: string;
  sample?: boolean;
  /** Calls per local day this project may use, reserving the rest of the subscription quota. */
  budget?: { dailyCalls?: number };
  /** Automatic returns to the developer before a mission pauses for a decision; 3 when unset. */
  maxCorrections?: number;
  /** Objectives started from the request box: validate the plan first, or go straight to a draft PR. */
  objectiveMode?: 'manual' | 'draft';
  autonomy?: { id: string; mode: 'manual' | 'draft' | 'merge'; label: string; issueSource?: 'unassigned'; repos: string[]; branches?: Record<string, string>; developer: string;
    /** The team of developers; a workflow saved before has only `developer`. */ developers?: string[];
    /** Missions of the workflow in progress at once, 1 to 4; always 1 in autonomous merge. */ parallel?: number;
    reviewer: string; paused?: boolean };
  [key: string]: any;
}

export interface TestConfig {
  mode?: 'container' | 'local';
  command?: string;
  image?: string;
  requiredChecks?: string[];
  /** Run before the tests, with network: `auto` reads it from the commit's manifests. */
  install?: string;
  /** The person allowed Local AI Team to download this official image. */
  pull?: boolean;
  /** The tool missing on this machine that sent the tests to a container. */
  missing?: string;
  /** The file the test command was detected from, until the person edits it. */
  detected?: string;
}

export interface Repo {
  id: string;
  project: string;
  name: string;
  path: string;
  tests?: TestConfig;
  /** Created by Local AI Team without GitHub: validated missions are delivered into its branch. */
  local?: boolean;
  /** Created by Local AI Team: detected tests may run on this machine. */
  created?: boolean;
  [key: string]: any;
}

export interface Agent {
  id: string;
  project?: string;
  name?: string;
  role?: string;
  cli: Engine;
  model?: string;
  instructions?: string;
  timeoutMinutes?: number;
  createIssues?: boolean;
  agenticDevelopment?: boolean;
  workspaceDevelopment?: boolean;
  /** Chosen by the service in auto; agents saved before keep their two flags (development.mjs). */
  developmentMode?: 'auto' | 'workspace' | 'agentic' | 'files';
  /** Skill ids from skills.mjs, added to its prompt at the development or review step. */
  skills?: string[];
  githubBacklog?: boolean;
  security?: boolean;
  /** Outside Dev, reads data through a sandboxed script (code-mode.mjs). */
  codeMode?: boolean;
  [key: string]: any;
}

export interface Patch {
  id: string;
  name?: string;
  sha?: string;
  diff?: string;
  path?: string;
  origin?: string;
  [key: string]: any;
}

export interface TestResult {
  state: 'passed' | 'failed' | 'skipped';
  note?: string;
  output?: string;
  infrastructure?: boolean;
  mode?: string;
  command?: string;
  image?: string;
}

export interface Task {
  id: string;
  project: string;
  kind: 'code' | 'pull';
  title: string;
  status: 'queued' | 'building' | 'testing' | 'reviewing' | 'ready' | 'changes' | 'failed' | 'canceled';
  developer?: string;
  reviewer: string;
  repos: string[];
  patches?: Patch[];
  comparison?: { peer: string; original: string; base: string; diff?: { files: number; added: number; removed: number }; seed?: { path: string; sha: string; origin?: string; branch?: string } };
  tests?: (TestResult & { repo?: string; sha?: string })[];
  review?: { verdict: 'ready' | 'changes'; comment: string; comments?: { body: string }[]; suggestions?: string[] };
  correctionsRequested?: boolean;
  /** Round trips since the current cycle began, and since the mission was created. */
  fixRounds?: number;
  correctionRounds?: number;
  blockers?: { id: string; text: string; status: string }[];
  loop?: { state: 'paused' | 'stopped'; date: string; rounds: number; limit: number } | null;
  reviewRemarks?: string[];
  /** Multiplies the developer's call timeout after a retry that follows a timeout. */
  timeoutBoost?: number;
  [key: string]: any;
}

export interface ScriptRecord {
  code?: string;
  attempts: number;
  calls?: number;
  durationMs?: number;
  readChars?: number;
  resultChars?: number;
  backend?: 'quickjs' | 'container' | 'process';
  networkIsolated?: boolean;
  logs?: string[];
  error?: string;
  skipped?: boolean;
  unavailable?: string;
}

export interface Run {
  module?: WorkContext;
  id: string;
  project: string;
  agent: string;
  title: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  date: string;
  script?: ScriptRecord;
  [key: string]: any;
}

export interface Lesson {
  id: string;
  project: string;
  text: string;
  status: 'pending' | 'accepted' | 'dismissed';
  repo?: string;
  agent?: string;
  origin?: string;
  date: string;
  decided?: string;
  manual?: boolean;
  missions?: string[];
  recurringRemark?: string;
  replacedBy?: { id: string; date: string; merged?: boolean };
  contradicts?: { id: string; date: string }[];
  decision?: { author: string; date: string; reason: string; alternatives: string };
  /** Paths the lesson concerns, named in its text or changed by the mission that produced it. */
  files?: string[];
  /** Last comparison with the history of those files since the lesson was accepted. */
  review?: { checked: string; commits: number; missing: string[]; stale: boolean };
}

export interface JournalEntry {
  id: string;
  project: string;
  date: string;
  kind: string;
  title: string;
  detail?: string;
  agent?: string;
  repo?: string;
  links?: string[];
}

export interface UsageEntry {
  id: string;
  project: string;
  date: string;
  mission: string;
  agent: string;
  engine: Engine;
  model: string;
  estimated: boolean;
  input: number;
  output: number;
  /** Part of input read from the provider's cache. */
  cached?: number;
  usd: number | null;
  reportedCost?: boolean;
  pending: boolean;
  /** Number of calls a daily aggregate stands for. */
  calls?: number;
}

export interface State {
  projects: Project[];
  repos: Repo[];
  agents: Agent[];
  schedules: any[];
  runs: Run[];
  inbox: any[];
  tasks: Task[];
  journal: JournalEntry[];
  lessons: Lesson[];
  usage?: UsageEntry[];
  engineQuota?: Record<string, { until: string; detail: string; date: string }>;
  /** Limits reached by each engine, most recent first. */
  quotaHistory?: { engine: Engine; date: string; until: string }[];
  [key: string]: any;
}

// Services every factory (createMissions, createObjectives…) receives from server.mjs.
export interface ServiceContext {
  getState(): State;
  commit(update: (next: State) => void): void;
  belongs?<T extends { id: string; project?: string }>(items: T[], id: string, project: string): T | undefined;
  now(): string;
  [service: string]: any;
}
