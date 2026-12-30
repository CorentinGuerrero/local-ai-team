// Persisted state shared by the API and worker. Unlisted fields stay allowed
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
  budget?: { dailyCalls?: number | null };
  /** Automatic returns to the developer before a mission pauses for a decision; 3 when unset. */
  maxCorrections?: number;
  /** Objectives started from the request box: validate the plan first, or go straight to a draft PR. */
  objectiveMode?: 'manual' | 'draft';
  brand?: Brand;
  videos?: Video[];
  autonomy?: { id: string; mode: 'manual' | 'draft' | 'merge'; label: string; issueSource?: 'unassigned'; repos: string[]; branches?: Record<string, string>; developer?: string;
    /** The team of developers; a workflow saved before has only `developer`. */ developers?: string[];
    /** Missions of the workflow in progress at once, 1 to 4; always 1 in autonomous merge. */ parallel?: number;
    /** Absent, like the developer, from a manual workflow without a team. */ reviewer?: string; polish?: boolean; repairGithub?: boolean; paused?: boolean };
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
  /** Fingerprints of values a person declared harmless. */
  allowedSecrets?: string[];
  allowedDependencies?: string[];
  /** Turned off, no package name is sent to the public registries or OSV.dev. */
  dependencyCheck?: 'off';
  [key: string]: any;
}

export interface Agent {
  capabilities?: string[];
  id: string;
  project?: string;
  name?: string;
  role?: string;
  cli: Engine;
  model?: string;
  instructions?: string;
  timeoutMinutes?: number | null;
  createIssues?: boolean;
  agenticDevelopment?: boolean;
  workspaceDevelopment?: boolean;
  /** Chosen by the service in auto; agents saved before keep their two flags (development.ts). */
  developmentMode?: 'auto' | 'workspace' | 'agentic' | 'files';
  /** Skill ids from skills.ts, added to its prompt at the development or review step. */
  skills?: string[];
  githubBacklog?: boolean;
  security?: boolean;
  /** Outside Dev, reads data through a sandboxed script (code-mode.ts). */
  codeMode?: boolean;
  [key: string]: any;
}

export interface Patch {
  id: string;
  name: string;
  /** Frozen commit, and the bare copy that keeps it. */
  sha: string;
  path: string;
  diff?: string;
  origin?: string;
  [key: string]: any;
}

/** Why the worker stopped and what to do, in plain words. */
export interface WorkerDiagnostic { reason: string; advice: string; detail?: string; seconds: number; attempts: number; retrySeconds?: number }

/** A possible secret in an added line. Its value is never kept, only a fingerprint. */
export interface SecretFinding { repo: string; path: string; line: number; kind: string; fingerprint: string }
/** Last search for secrets in a proposal. « failed » means it could not be read completely. */
export interface SecretCheck { state: 'clean' | 'found' | 'failed'; date: string; findings: SecretFinding[]; error?: string }

/** A package a proposal adds or changes that does not exist, or has a known vulnerability. */
export interface DependencyFinding { repo: string; file: string; name: string; version: string; kind: 'missing' | 'version' | 'vulnerable'; detail: string; id?: string; fingerprint: string }
/** Last check of the changed dependencies. `notes` do not block, `unverified` could not be checked. */
export interface DependencyCheck { state: 'clean' | 'found' | 'failed'; date: string; checked: number; findings: DependencyFinding[]; notes: DependencyFinding[]; unverified: string[]; error?: string }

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
  waiting?: Waiting;
  id: string;
  project: string;
  kind: 'code' | 'pull';
  title: string;
  status: 'queued' | 'building' | 'testing' | 'reviewing' | 'ready' | 'changes' | 'failed' | 'canceled';
  developer?: string;
  /** Empty for a direct mission. */
  reviewer: string;
  /** One agent develops, no tech lead reviews. Removed once a person asks for a review. */
  direct?: boolean;
  /** Codex and Claude Code develop in one native session, whatever the later passes are. */
  singleSession?: boolean;
  repos: string[];
  patches?: Patch[];
  comparison?: { peer: string; original: string; base: string; diff?: { files: number; added: number; removed: number }; seed?: { path: string; sha: string; origin?: string; branch?: string } };
  tests?: (TestResult & { repo?: string; sha?: string; source?: string })[];
  secretCheck?: SecretCheck | null;
  dependencyCheck?: DependencyCheck | null;
  review?: { verdict: 'ready' | 'changes'; comment: string; comments?: { path?: string; line?: number; body: string }[]; suggestions?: string[] } | null;
  correctionsRequested?: boolean;
  /** Round trips since the current cycle began, and since the mission was created. */
  fixRounds?: number;
  correctionRounds?: number;
  blockers?: { id: string; text: string; status: string }[];
  loop?: { state: 'paused' | 'stopped'; date?: string; rounds?: number; limit?: number } | null;
  reviewRemarks?: string[];
  /** Lessons its reviews found applied or missed, one entry per lesson. */
  memoryUse?: MemoryUse[];
  /** Remarks of past reviews with their file, kept when a new review replaces the previous one. */
  fileRemarks?: FileRemark[];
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

export type Waiting = { daily: true; until: string } | { daily?: false; engine: Engine; until: string };

export interface Run {
  waiting?: Waiting;
  module?: WorkContext;
  id: string;
  project: string;
  agent: string;
  title: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  date: string;
  script?: ScriptRecord;
  [key: string]: any;
}

export interface FileRemark {
  repo: string;
  path: string;
  text: string;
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
  schedules: Schedule[];
  runs: Run[];
  inbox: InboxEntry[];
  tasks: Task[];
  journal: JournalEntry[];
  lessons: Lesson[];
  posts: Post[];
  usage?: UsageEntry[];
  engineQuota?: Record<string, { until: string; detail: string; date: string }>;
  /** Limits reached by each engine, most recent first. */
  quotaHistory?: { engine: Engine; date: string; until: string }[];
  [key: string]: any;
}

/** Recurring or one-off work of an agent. */
export interface Schedule {
  id: string;
  project: string;
  agent: string;
  title: string;
  instructions: string;
  module?: WorkContext;
  model?: string;
  day: string;
  time: string | null;
  active: boolean;
  changed: string;
  lastSlot: string | null;
  [key: string]: any;
}

/** An issue prepared from a proposal, and what became of it. */
export interface IssueDraft {
  id: string;
  repo: string;
  title: string;
  text: string;
  date: string;
  origin?: string;
  number?: string;
  /** Publication on GitHub. */
  state?: 'sending' | 'done' | 'failed';
  /** Decision of the person. */
  status?: string;
  url?: string;
  task?: string;
  error?: string | null;
  [key: string]: any;
}

/** A decision waiting in the inbox, or already taken. */
export interface InboxEntry {
  id: string;
  project: string;
  title: string;
  text: string;
  status: 'pending' | 'accepted' | 'dismissed';
  agent?: string;
  date?: string;
  module?: WorkContext;
  kind?: string;
  confidential?: boolean;
  issueDrafts?: IssueDraft[];
  [key: string]: any;
}

/** A publication of the Communication module. */
export interface Post {
  id: string;
  project: string;
  format: 'post' | 'release' | 'long';
  status: string;
  date: string;
  agent?: string;
  title?: string;
  text?: string;
  hooks?: string[];
  [key: string]: any;
}

/** Slides as the agents write them; every field was checked by parseDeck. */
export interface Slide {
  type: string;
  title: string;
  text?: string;
  value?: string;
  points?: { title: string; text: string }[];
  [key: string]: any;
}
export interface Deck {
  slides: Slide[];
  [key: string]: any;
}

export interface MessageTurn {
  role: string;
  text: string;
}

/** Visual and editorial identity of a project (brand.ts). */
export interface Brand {
  mode?: string;
  site?: string;
  background?: string;
  accent?: string;
  font?: string;
  tone?: string;
  avoid?: string;
  logo?: string;
  siteTopic?: string;
  videoTheme?: string;
  [key: string]: any;
}

/** One spoken scene of a video, with its animation and its optional composition. */
export interface Scene {
  title: string;
  text: string;
  style?: string;
  kind?: string;
  value?: string;
  motion?: Motion;
}
/** Drawn element of a composition. The advanced mode also places it and times it. */
export interface MotionLayer {
  type: string;
  label: string;
  entry: string;
  tone: string;
  svg?: string;
  x?: number; y?: number; toX?: number; toY?: number;
  width?: number; start?: number; end?: number; scale?: number; rotation?: number;
}
export interface Motion {
  layers: MotionLayer[];
  transition: string;
  layout: string;
}

/** Rendered video of a project; its files are in the data folder, under its id. */
export interface Video {
  id: string;
  title: string;
  status: string;
  theme: string;
  voice: string;
  music: boolean;
  motionMode: string;
  date: string;
  scenes: Scene[];
  error?: string;
}

/** Line remark of a review, on the new version of a file. */
export interface ReviewComment {
  path: string;
  line: number;
  body: string;
}

/** Conclusion of the tech lead on a proposal. */
export interface ReviewResult {
  verdict: 'ready' | 'changes';
  comment: string;
  comments: ReviewComment[];
  suggestions: string[];
  blockers: { id: string; status: string; text: string }[];
  lessons: string[];
  consulted: string[];
  memoryUse?: MemoryUse[];
}

/** What a review said of a lesson the mission received. */
export interface MemoryUse {
  id: string;
  text: string;
  /** The change applies the lesson, or goes against it. */
  status: 'followed' | 'missed';
  /** An earlier version went against it, and a correction fixed that. */
  caught?: boolean;
  path?: string;
  note: string;
  date: string;
}

/** Last review and tests handed to the developer for a correction. */
export interface Feedback {
  verdict?: 'ready' | 'changes';
  review?: string;
  remarksByLine?: ReviewComment[];
  suggestions?: string[];
  [key: string]: any;
}

/** Open issues of a repository, or the reason they could not be read. */
export interface Backlog {
  repo: string;
  issues?: { number: number; title: string; labels: string[] }[];
  unavailable?: string;
}

/** Public pages and repository a draft or a project sheet relies on. */
export interface SourceSelection {
  repo: string;
  pages: string[];
  explore: boolean;
}

/** Adds a proposal of an agent to the inbox. `decorate` completes the entry before it is saved. */
export type Enqueue = (kind: import('../capabilities/capabilities.js').InboxItem['kind'], proposal: { title: string; text: string }, decorate?: (item: InboxEntry) => void) => { id: string };

/** Fields of a form or of an API call. Each action validates the ones it reads. */
export type ActionInput = Record<string, any>;

export interface ActionReply {
  status: number;
  body: any;
}

/** What the worker hands to an action once the project is found. */
export interface ActionContext {
  input: ActionInput;
  reply(status: number, body?: unknown): ActionReply | void;
  project: Project;
  projectId: string;
  id: string;
  /** The agent named by the request, when it belongs to the project. */
  agent?: Agent;
}
export type ActionHandler = (context: ActionContext) => unknown;

export interface IssueRef {
  origin: string;
  number: number;
  version?: string;
}

/** Objective whose validated plan starts a mission. */
export interface ObjectiveLaunch {
  id: string;
  plan: string;
  decision: string;
  decisionDetails: { author: string; reason: string; alternatives: string };
  remember?: boolean;
  manual?: boolean;
}

export interface DecisionDetails {
  reason?: string;
  alternatives?: string;
  author?: string;
}

type Memory = ReturnType<typeof import('./memory.js').createMemory>;
type ProjectMemory = ReturnType<typeof import('./project-memory.js').createProjectMemory>;
type ReviewQueue = ReturnType<typeof import('../development/review-queue.js').createReviewQueue>;
type GithubAccess = Awaited<ReturnType<typeof import('../development/github.js').correctionFeedback>>;

/** Services without a dependency on another factory. */
export interface CoreServices {
  getState(): State;
  commit(update: (next: State) => void): void;
  belongs<T extends { id: string; project?: string }>(items: T[], id: string | null | undefined, project: string): T | undefined;
  now(): string;
  clean(value: unknown, max?: number): string;
  required(value: unknown, label: string, max?: number): string;
  modelName(value: unknown): string;
  scopedRepos(project: Project, agent: Agent): Repo[];
  activeTask(task: Task): boolean;
  issueVersion(issue: { title: string; body: string }): string;
  nextQueueOrder(next: State): number;
  drainQueue(): void;
  tick(): void;
  taskUpdate(id: string, changes: Record<string, any>): void;
  releaseRevisions(patches?: { path?: string }[]): void;
  notify: ReturnType<typeof import('./notify.js').createNotifier>;
  memory: Memory;
  memoryPath(project: string): string;
  journalPath(project: string): string;
  clearMemory(project: string): void;
  agentModels: Record<string, string>;

  missionDir: string;
  revisionsDir: string;
  intakeDir: string;
  testDir: string;
}

/**
 * Services shared by the factories of the worker (createMissions, createObjectives…). Each factory
 * picks the ones it uses, so a missing dependency is reported where the worker assembles them.
 */
export interface Services extends CoreServices,
  Pick<ProjectMemory, 'projectNotes' | 'memoryContext' | 'mergeTrace' | 'addJournal' | 'addLessons' | 'journalEntry' | 'reviewLessons'>,
  Pick<ReviewQueue, 'lazyReviewer' | 'reserveReviewer' | 'releaseReviewer' | 'awaitedReviewers' | 'wakeReviews'> {
  startTask(project: Project, input: ActionInput, previous?: Task | null, sourceIssue?: IssueRef | null, automatic?: Record<string, any> | null,
    objective?: ObjectiveLaunch | null, draftRef?: { id: string; draft: string } | null, original?: Task | null, securityUpdate?: Record<string, any>): string;
  compareTask(project: Project, original: Task | undefined, input: ActionInput): string;
  executeTask(task: Task): Promise<void>;
  sendTask(project: Project, task: Task, input: ActionInput, options?: { mayWrite?: () => boolean; human?: boolean }): Promise<void>;
  addressReview(project: Project, task: Task | undefined): string;
  requestReview(project: Project, task: Task | undefined): string;
  reviewDirect(project: Project, task: Task | undefined, reviewer: string): string;
  allowSecrets(project: Project, task: Task | undefined, shown: string): string;
  allowDependencies(project: Project, task: Task | undefined, shown: string): string;
  continueCorrections(project: Project, task: Task | undefined): string;
  newCycle(project: Project, task: Task | undefined, guidance?: string): string;
  stopLoop(project: Project, task: Task | undefined): void;

  dispatchObjective(project: Project, run: Run, editedPlan?: string, answer?: string, remember?: boolean, manual?: boolean, details?: DecisionDetails): string;
  sendIssue(project: Project, proposal: InboxEntry, input: ActionInput): Promise<void>;
  taskFromIssue(project: Project, input: ActionInput, issue: IssueRef & { title: string }, automatic?: Record<string, any> | null): string;
  launchingDrafts: Set<string>;
  launchDraft(project: Project, proposal: InboxEntry, draft: IssueDraft): Promise<string>;
  criterionChecks: Set<string>;
  recordObjectiveResult(run: Run, task: Task, result: string, verification: string): void;
  checkObjective(run: Run, task: Task): Promise<void>;
  refreshOutcomes(projectId: string, includeClosed?: boolean): Promise<void>;

  launch(project: Project, agent: Agent, title: string, instructions: string, schedule?: Schedule | null, slot?: string | null, source?: InboxEntry | null,
    modelOverride?: string | null, objective?: Record<string, any> | null, auditRepo?: string | null, discussion?: { id?: string; repo?: string } | null,
    requestedModule?: ProjectModule): string;
  executeRun(run: Run): Promise<void>;
  discussionTurns(project: string, id: string): Run[];
  discussionBusy(turns: Run[]): boolean;
  discussionMessages(turns: Run[]): MessageTurn[];
  issueDraft(repo: Pick<Repo, 'id'>, origin: string, proposal: { number?: string; title: string; body: string }): IssueDraft;
  recoverableProposals(source: InboxEntry | undefined): { number: string; title: string; body: string; repo?: string }[];
  capabilitiesFor(projectId: string, agentId: string, module?: ProjectModule): import('../capabilities/capabilities.js').AnyCapabilities;

  automationPolls: Set<string>;
  automationAllowed(task: Task, mode: string): boolean;
  configureAutomation(project: Project, input: ActionInput): void;
  pollAutomation(projectId: string, options?: { ignoreInterval?: boolean }): Promise<void>;
  engineBlocked(cli: Engine): boolean;
  runCorrection(task: Task, repo: Repo, access: GithubAccess, feedback: Awaited<ReturnType<GithubAccess['collect']>>, claim: () => void): Promise<{ patch: Patch; tests: TestResult[]; review: NonNullable<Task['review']> } | undefined>;
}
