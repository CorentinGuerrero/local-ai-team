import type { Repository } from './git.js';
import type { Backlog, CommandOptions, Patch, Project, Repo, ReviewComment, Task } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { command } from '../core/process.js';
import { githubOrigin, localGit, maxDiffBytes, namePattern, repoBase, revisionPattern } from './git.js';

/** Decoded answer of the GitHub API: only the fields read here are relied upon, with a fallback. */
type GithubPayload = Record<string, any>;
export type GithubIssue = ReturnType<typeof issueDetails>;
interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  details_url?: string;
  output?: { summary?: string | null };
}
/** Issue about to be created: `date` bounds the search for one already published. */
interface PendingIssue {
  origin?: string;
  title: string;
  text: string;
  date: string;
}

function gh(args: string[], options: CommandOptions = {}) {
  return command('gh', args, { ...options, env: { GH_HOST: 'github.com' } });
}

async function githubJson(endpoint: string, { input, method = 'POST', paginate = false }: { input?: unknown, method?: string, paginate?: boolean } = {}) {
  const output = await gh(['api', '--hostname', 'github.com', ...(paginate ? ['--paginate', '--slurp'] : []),
    ...(input ? ['--method', method, '--input', '-'] : []), endpoint], { input: input ? JSON.stringify(input) : undefined });
  return JSON.parse(output);
}

export async function openPullRequests(repo: Repo) {
  const origin = await remoteGithub(repo);
  const output = await gh(['pr', 'list', '--repo', origin, '--state', 'open', '--limit', '100',
    '--json', 'number,title,isDraft'], { timeout: 10_000 });
  return JSON.parse(output);
}

export async function fetchPullRequest(repo: Repo, number: number | string) {
  const base = await repoBase(repo);
  if (!base.origin) throw new Error('Ce dépôt doit avoir un remote origin sur github.com.');
  const endpoint = 'repos/' + base.origin + '/pulls/' + number;
  const pull = await githubJson(endpoint);
  const { head, title, body, html_url: url, state } = pull;
  if (state !== 'open' || !revisionPattern.test(head?.sha || '')) throw new Error('Cette PR est fermée ou son commit est indisponible.');
  const diff = await gh(['api', '--hostname', 'github.com', '-H', 'Accept: application/vnd.github.diff', endpoint], { maxBytes: maxDiffBytes });
  const current = await githubJson(endpoint);
  if (current.head.sha !== head.sha) throw new Error('La PR a changé pendant sa lecture. Relance la revue.');
  if (!diff.trim()) throw new Error('Cette PR est sans diff.');
  const files = [...new Set([...diff.matchAll(/^(?:\+\+\+ b|--- a)\/([^\t\r\n]+)/gm)].map(match => match[1]))];
  return { endpoint, number, origin: base.origin, name: repo.name, sha: head.sha, diff, files, title, body: String(body || '').slice(0, 6000), url };
}

export async function remoteGithub(repo: Pick<Repo, 'name' | 'path'>) {
  const origin = await localGit(repo.path, ['config', '--get', 'remote.origin.url']).then(githubOrigin).catch(() => '');
  if (!origin) throw new Error('Aucun remote origin sur github.com pour ' + repo.name + '.');
  return origin;
}

export async function eligibleIssues(repo: Repo, label?: string | null) {
  const origin = await remoteGithub(repo);
  const query = new URLSearchParams({ state: 'open', sort: 'created', direction: 'asc', per_page: '100' });
  if (label) query.set('labels', label);
  else query.set('assignee', 'none');
  const issues = (await githubJson('repos/' + origin + '/issues?' + query, { paginate: true })).flat();
  return issues.filter((issue: GithubPayload) => !issue.pull_request).map((issue: GithubPayload) => issueDetails(origin, issue))
    .filter((issue: GithubIssue) => matchesWorkflowIssue(issue, label)).map((issue: GithubIssue) => ({ ...issue, title: String(issue.title).slice(0, 145) }));
}

export async function readIssue(origin: string, number: number | string) {
  const issue = await githubJson('repos/' + origin + '/issues/' + number);
  if (issue.pull_request) throw new Error('Ce numéro désigne une pull request.');
  return issueDetails(origin, issue);
}

function issueDetails(origin: string, issue: GithubPayload) {
  return { origin, number: issue.number, title: issue.title, body: String(issue.body || '').slice(0, 8000), state: issue.state,
    labels: (issue.labels || []).map((label: { name: string }) => label.name) as string[], assigned: Boolean(issue.assignee || issue.assignees?.length), locked: Boolean(issue.locked),
    association: String(issue.author_association || 'NONE') };
}

// Authors with rights on the repository. On a public repository anyone can open an issue, and its text
// reaches the agents' prompts: without a label, which only people with rights can add, only these
// authors may start the agents.
const trustedAuthors = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export function matchesWorkflowIssue(issue: GithubIssue, label?: string | null) {
  if (issue.state !== 'open' || issue.locked) return false;
  const labels = issue.labels.map(name => name.toLowerCase());
  return label ? labels.includes(label.toLowerCase()) : !issue.assigned && !labels.includes(proposalLabel) && trustedAuthors.has(issue.association);
}

export async function labelIssue(origin: string, number: number | string, label: string) {
  await ensureLabel(origin, label, 'Issue prise en charge par Local AI Team.');
  await githubJson('repos/' + origin + '/issues/' + number + '/labels', { input: { labels: [label] } });
}

export async function pullOutcome(url: string, { includeReviews = false } = {}) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)$/.exec(url);
  if (!match || !namePattern.test(match[1])) throw new Error('URL de PR GitHub invalide.');
  const pull = await githubJson('repos/' + match[1] + '/pulls/' + match[2]);
  const reviews = includeReviews ? await githubJson('repos/' + match[1] + '/pulls/' + match[2] + '/reviews?per_page=50').catch(() => []) : [];
  const review = Array.isArray(reviews) && reviews.findLast(item => item.user?.type === 'User' &&
    ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(item.author_association) && item.body && item.submitted_at);
  const signal = review ? { humanReview: { id: review.id, text: String(review.body).slice(0, 600) } } : {};
  if (pull.merged_at) return { ...signal, state: 'merged', date: pull.merged_at, head: pull.head?.sha, sha: pull.merge_commit_sha };
  if (pull.state !== 'closed') return { ...signal, state: 'open' };
  const comments = await githubJson('repos/' + match[1] + '/issues/' + match[2] + '/comments?per_page=30').catch(() => []);
  const note = Array.isArray(comments) && comments.findLast(comment => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(comment.author_association) &&
    comment.user?.type !== 'Bot' && comment.body && (!pull.closed_at || comment.created_at <= pull.closed_at));
  return { ...signal, state: 'closed', reason: note ? 'Dernier commentaire de l’équipe : ' + note.body.slice(0, 500) : 'Fermée sans fusion.' };
}

export async function checkoutIssue(repo: Repo, issue: { origin: string }, baseDirectory: string, branch = '') {
  if (!branch?.trim()) throw new Error('Choisis la branche de travail de ' + repo.name + ' dans le workflow avant de lancer une mission depuis une issue GitHub.');
  const origin = await remoteGithub(repo);
  if (origin.toLowerCase() !== issue.origin.toLowerCase()) throw new Error('Le remote GitHub de l’issue a changé.');
  const found = await githubJson('repos/' + origin + '/branches/' + encodeURIComponent(branch)).catch(error => {
    if (/\b404\b|Not Found/i.test(String(error?.message))) return null;
    throw new Error('Impossible de vérifier la branche de travail « ' + branch + ' » sur GitHub pour ' + origin + ' : ' + String(error?.message || error).slice(0, 300));
  });
  if (!found) throw new Error('La branche de travail « ' + branch + ' » n’existe pas sur GitHub pour ' + origin + '. La mission est arrêtée : crée la branche ou change le réglage du workflow.');
  await mkdir(baseDirectory, { recursive: true, mode: 0o700 });
  const path = await mkdtemp(join(baseDirectory, 'base-'));
  try {
    await localGit(path, ['init', '--bare', '--quiet']);
    await localGit(path, ['check-ref-format', 'refs/heads/' + branch]);
    await localGit(path, ['remote', 'add', 'origin', 'https://github.com/' + origin + '.git']);
    await localGit(path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'fetch', '--quiet', '--no-tags', 'origin',
      'refs/heads/' + branch + ':refs/heads/' + branch], { timeout: 90_000 });
    await localGit(path, ['symbolic-ref', 'HEAD', 'refs/heads/' + branch]);
    return { ...repo, path };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

export async function openBacklogs(repos: Repo[]): Promise<Backlog[]> {
  return Promise.all(repos.map(async repo => {
    try {
      const origin = await remoteGithub(repo);
      const issues = await githubJson('repos/' + origin + '/issues?state=open&per_page=50');
      return { repo: origin, issues: issues.filter((issue: GithubPayload) => !issue.pull_request).slice(0, 30)
        .map((issue: GithubPayload) => ({ number: issue.number, title: issue.title, labels: issue.labels.map((label: { name: string }) => label.name) })) };
    } catch (error) {
      return { repo: repo.name, unavailable: errorMessage(error).slice(0, 250) };
    }
  }));
}

export const proposalLabel = 'atelier-proposal';

export async function ensureLabel(origin: string, name: string, description: string) {
  const endpoint = 'repos/' + origin + '/labels';
  const lookup = endpoint + '/' + encodeURIComponent(name);
  if (await githubJson(lookup).catch(() => null)) return;
  try {
    await githubJson(endpoint, { input: { name, color: 'c5def5', description } });
  } catch (error) {
    if (!await githubJson(lookup).catch(() => null)) throw error;
  }
}

/** Label that hands an issue to the team once published, or null when the project is manual, paused or does not cover the repo. */
export function takeoverLabel(project: Project, repoId: string) {
  const config = project?.autonomy;
  if (!config || !['draft', 'merge'].includes(config.mode) || config.paused || !config.repos?.includes(repoId)) return null;
  const label = typeof config.label === 'string' ? config.label.trim() : '';
  return label && label.toLowerCase() !== proposalLabel ? label : null;
}

/** Issue number of a GitHub issue URL belonging to `origin`; throws otherwise. */
export function issueNumber(url: string, origin: string) {
  const parsed = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/.exec(String(url));
  if (!parsed || parsed[1].toLowerCase() !== String(origin).toLowerCase()) throw new Error('L’URL de l’issue ne correspond pas au dépôt.');
  return Number(parsed[2]);
}

export async function publishIssue(proposal: { id: string }, pending: PendingIssue, labels: string[] = []) {
  const { origin } = pending;
  const user = await githubJson('user');
  const endpoint = 'repos/' + origin + '/issues';
  const marker = '<!-- atelier-issue:' + proposal.id + ' -->';
  const since = new Date(Date.parse(pending.date) - 60_000).toISOString();
  const query = new URLSearchParams({ state: 'all', creator: user.login, since, per_page: '100' });
  const issues = (await githubJson(endpoint + '?' + query, { paginate: true })).flat();
  const existing = issues.find((issue: GithubPayload) => issue.body?.includes(marker));
  if (existing) return existing.html_url;
  const result = await githubJson(endpoint, { input: { title: pending.title, body: pending.text + '\n\n' + marker, ...(labels.length ? { labels } : {}) } });
  return result.html_url;
}

/**
 * How the project's workflow would take an issue of this repository, or null when it would not.
 * A null label means the workflow takes open, unassigned issues instead of labelled ones.
 */
export function issueIntake(project: Project, repoId: string) {
  const config = project.autonomy;
  if (!['draft', 'merge'].includes(config?.mode!) || !config!.repos.includes(repoId)) return null;
  return { label: config!.issueSource === 'unassigned' ? null : config!.label };
}

/**
 * Publishes an issue the person validated. `choice` is 'on' to hand it to the team, 'off' to keep it out
 * of the workflow, and absent for clients that do not offer the choice.
 */
export async function publishWithIntake(project: Project, repoId: string, proposal: { id: string }, pending: PendingIssue, choice: string | undefined, labels: string[] = []) {
  const available = issueIntake(project, repoId);
  const intake = choice === 'on' ? available : null;
  if (choice === 'on' && !intake) throw new Error('La prise en charge automatique n’est plus disponible pour ce dépôt.');
  // Without a required label, only the proposal label keeps an open, unassigned issue out of the workflow.
  if (available && !available.label) labels = choice === 'on' ? [] : choice === 'off' ? [proposalLabel] : labels;
  if (labels.includes(proposalLabel)) await ensureLabel(pending.origin!, proposalLabel, 'Proposition retenue dans Local AI Team.');
  const url = await publishIssue(proposal, pending, labels);
  // Added after creation, so that a retry which finds the issue already published still labels it.
  if (intake?.label) await labelIssue(pending.origin!, Number(url.split('/').pop()), intake.label);
  return url;
}

/** Creates a GitHub release; the tag is created on the default branch when it does not exist yet. */
export async function createRelease(origin: string, { tag, name, body }: { tag: string; name: string; body: string }) {
  const result = await githubJson('repos/' + origin + '/releases', { input: { tag_name: tag, name, body } });
  return result.html_url;
}

export async function publishReview(task: Task, approvedComment: string) {
  const { endpoint, sha } = task.pull;
  const marker = '<!-- atelier:' + task.id + ':' + sha + ' -->';
  const existing = (await githubJson(endpoint + '/reviews', { paginate: true })).flat().find((item: GithubPayload) => item.commit_id === sha && item.body?.includes(marker));
  if (existing) return existing.html_url;
  const current = await githubJson(endpoint);
  if (current.state !== 'open' || current.head.sha !== sha) throw new Error('Le commit de la PR a changé. Demande une nouvelle revue.');
  const result = await githubJson(endpoint + '/reviews', { input: { commit_id: sha, event: 'COMMENT', body: approvedComment + '\n\n' + marker } });
  return result.html_url;
}

export async function requirePrivateGithubRepo(origin: string) {
  if (!namePattern.test(origin || '')) throw new Error('Dépôt GitHub invalide.');
  const repo = await githubJson('repos/' + origin);
  if (repo.visibility !== 'private' || repo.private !== true) {
    throw new Error('Une correction confidentielle reste locale tant que le dépôt cible n’est pas privé.');
  }
}

export async function publishDraft(task: Task, patch: Patch, body: string,  { draft = true, mayWrite = () => true, workBranch = '' }: { draft?: boolean, mayWrite?: () => boolean, workBranch?: string } = {}) {
  if (!namePattern.test(patch.origin || '') || !patch.branch || !revisionPattern.test(patch.sha) || !revisionPattern.test(patch.base)) {
    throw new Error('Configure un remote GitHub origin et place le dépôt sur sa branche de base.');
  }
  // The main branch only receives a proposal once the workflow names it as the work branch.
  if (workBranch && patch.branch !== workBranch) {
    throw new Error('La branche de travail du workflow est « ' + workBranch + ' », mais la mission part de « ' + patch.branch + ' ». Relance la mission depuis la branche configurée.');
  }
  if (!workBranch) {
    const details = await githubJson('repos/' + patch.origin);
    if (['main', 'master', details.default_branch].includes(patch.branch)) {
      throw new Error('Aucune proposition ne vise la branche principale « ' + patch.branch + ' » sans choix explicite : choisis la branche de travail dans le workflow.');
    }
  }
  const branch = pullBranch(task, patch.sha);
  const endpoint = 'repos/' + patch.origin + '/pulls';
  const owner = patch.origin!.split('/')[0];
  const query = new URLSearchParams({ state: 'all', head: owner + ':' + branch, base: patch.branch });
  const existing = (await githubJson(endpoint + '?' + query)).find((pull: GithubPayload) => pull.head?.sha === patch.sha);
  if (existing) return existing.html_url;
  const base = await githubJson('repos/' + patch.origin + '/branches/' + encodeURIComponent(patch.branch));
  if (base.commit?.sha !== patch.base) throw new Error('La branche de base sur GitHub diffère du commit revu. Synchronise le clone et relance la mission.');
  if (task.confidential) await requirePrivateGithubRepo(patch.origin!);
  if (!mayWrite()) throw new Error('Le workflow a été mis en pause.');
  // A retry after a successful push can reuse its exact commit.
  await localGit(patch.path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
    'push', '--force-with-lease=refs/heads/' + branch + ':', 'https://github.com/' + patch.origin + '.git', patch.sha + ':refs/heads/' + branch],
    { timeout: 90_000 });
  if (!mayWrite()) throw new Error('Le workflow a été mis en pause après l’envoi de la branche.');
  if (task.confidential) await requirePrivateGithubRepo(patch.origin!);
  const result = await githubJson(endpoint, { input: { title: task.title, body, head: branch, base: patch.branch, draft } });
  return result.html_url;
}

// Branch of the pull request opened for a mission, named after its first published commit.
export const pullBranch = (task: Task, sha: string) => 'atelier/' + task.id + '/' + sha.slice(0, 12);

const pullEndpoint = (url: string) => {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(url || '');
  if (!match || !namePattern.test(match[1])) throw new Error('Lien de PR invalide.');
  return 'repos/' + match[1] + '/pulls/' + match[2];
};

// Head of an open pull request when someone pushed on top of the commit the team published there,
// e.g. a merge of the base branch from GitHub. The commits are fetched into the revision repository at
// `path`, so a correction can be built on that head and diffed against its merge base with the base branch.
// Returns null when the PR is still at the published commit.
export async function pullHeadAfter(path: string, url: string, published: string) {
  if (!revisionPattern.test(published || '')) throw new Error('Correction de PR invalide.');
  const endpoint = pullEndpoint(url);
  const pull = await githubJson(endpoint);
  if (pull.state !== 'open') throw new Error('La PR n’est plus ouverte.');
  const head = pull.head?.sha;
  if (head === published) return null;
  const origin = pull.head?.repo?.full_name || endpoint.split('/').slice(1, 3).join('/');
  if (!revisionPattern.test(head || '') || !namePattern.test(origin) || !pull.head?.ref || !pull.base?.ref) throw new Error('La PR sur GitHub est illisible.');
  await localGit(path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'fetch', '--no-tags', '--quiet',
    'https://github.com/' + origin + '.git', '+refs/heads/' + pull.head.ref + ':refs/pull/head', '+refs/heads/' + pull.base.ref + ':refs/pull/base'], { timeout: 120_000 });
  if ((await localGit(path, ['rev-parse', 'refs/pull/head'])).trim() !== head) throw new Error('La PR a changé pendant sa lecture. Relance la mission.');
  const extends_ = await localGit(path, ['merge-base', '--is-ancestor', published, head]).then(() => true, () => false);
  if (!extends_) throw new Error('La branche de la PR a été réécrite sur GitHub : le commit publié par l’équipe n’y figure plus.');
  const base = (await localGit(path, ['merge-base', head, 'refs/pull/base'])).trim();
  return { sha: head, base };
}

// Pushes a follow-up commit to the branch of an open pull request, only as a fast-forward of the
// commit already published there, so nothing pushed by someone else is overwritten.
export async function updatePullBranch(patch: Patch, branch: string, previousSha: string, mayWrite: () => boolean) {
  if (!namePattern.test(patch.origin || '') || !revisionPattern.test(patch.sha) || !revisionPattern.test(previousSha || '')) {
    throw new Error('Correction de PR invalide.');
  }
  if ((await localGit(patch.path, ['rev-parse', patch.sha + '^'])).trim() !== previousSha) throw new Error('La correction ne prolonge plus le commit publié sur la PR.');
  if (!mayWrite()) throw new Error('Le workflow a été mis en pause.');
  await localGit(patch.path, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
    'push', '--force-with-lease=refs/heads/' + branch + ':' + previousSha, 'https://github.com/' + patch.origin + '.git', patch.sha + ':refs/heads/' + branch],
  { timeout: 90_000 });
}

// Lines of the new version GitHub accepts review comments on: added and context lines of each hunk.
export function commentableLines(diff: string | undefined) {
  const lines = new Map();
  let path = null;
  let line = 0;
  for (const text of String(diff ?? '').split('\n')) {
    if (text.startsWith('+++ ')) {
      path = text === '+++ /dev/null' ? null : text.slice(4).replace(/^b\//, '');
      if (path) lines.set(path, lines.get(path) || new Set());
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) { line = Number(hunk[1]); continue; }
    if (!path || !line || text.startsWith('diff --git') || text.startsWith('--- ') || text.startsWith('\\')) continue;
    if (text.startsWith('+') || text.startsWith(' ')) lines.get(path).add(line++);
  }
  return lines;
}

const remarks = (list: ReviewComment[]) => list.map(item => '- `' + item.path + ':' + item.line + '` — ' + item.body.replace(/\s+/g, ' ')).join('\n');

// Posts the tech lead's review on the pull request at the reviewed commit, with its line remarks
// attached to the diff where GitHub accepts them. GitHub does not let an account approve its own
// pull request, so the verdict is written in a comment review. Remarks outside the diff, or all
// of them if GitHub rejects the lines, stay in the review text so the trace is never lost.
export async function postPullReview(url: string, sha: string, body: string, marker: string, comments: ReviewComment[] = [], diff = '') {
  const endpoint = pullEndpoint(url);
  const existing = (await githubJson(endpoint + '/reviews', { paginate: true })).flat().find((item: GithubPayload) => item.commit_id === sha && item.body?.includes(marker));
  if (existing) return existing.html_url;
  const current = await githubJson(endpoint);
  if (current.state !== 'open' || current.head?.sha !== sha) throw new Error('Le commit de la PR a changé. La revue n’est pas publiée.');
  const allowed = commentableLines(diff);
  const inline = comments.filter(item => allowed.get(item.path)?.has(item.line));
  const outside = comments.filter(item => !inline.includes(item));
  const text = (extra: ReviewComment[], title: string) => [body, extra.length ? '**' + title + '**\n\n' + remarks(extra) : '', marker].filter(Boolean).join('\n\n');
  if (inline.length) {
    try {
      return (await githubJson(endpoint + '/reviews', { input: { commit_id: sha, event: 'COMMENT', body: text(outside, 'Autres remarques'),
        comments: inline.map(item => ({ path: item.path, line: item.line, side: 'RIGHT', body: item.body })) } })).html_url;
    } catch {
      // GitHub refuses a line it cannot place: the whole review goes in the text instead.
    }
  }
  return (await githubJson(endpoint + '/reviews', { input: { commit_id: sha, event: 'COMMENT', body: text(comments, inline.length ? 'Remarques par ligne' : 'Autres remarques') } })).html_url;
}

// Posts a comment in the pull request conversation once, identified by its marker.
export async function commentOnPull(url: string, body: string, marker: string) {
  const endpoint = pullEndpoint(url).replace('/pulls/', '/issues/') + '/comments';
  const existing = (await githubJson(endpoint, { paginate: true })).flat().find((item: GithubPayload) => item.body?.includes(marker));
  if (existing) return existing.html_url;
  return (await githubJson(endpoint, { input: { body: body + '\n\n' + marker } })).html_url;
}

// Takes a draft pull request out of draft once the tech lead approves it.
export async function markPullReady(url: string) {
  const current = await githubJson(pullEndpoint(url));
  if (current.state !== 'open') throw new Error('La PR n’est plus ouverte.');
  if (!current.draft) return;
  await githubJson('graphql', { input: { query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }',
    variables: { id: current.node_id } } });
}

export async function mergeCheckedPull(url: string, patch: Patch, requiredChecks: string[], mayWrite: () => boolean) {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(url || '');
  if (!match || match[1].toLowerCase() !== patch.origin!.toLowerCase()) throw new Error('La PR ne correspond pas au dépôt du commit validé.');
  const endpoint = 'repos/' + patch.origin + '/pulls/' + match[2];
  const pull = await githubJson(endpoint);
  if (pull.head.sha !== patch.sha || pull.base.ref !== patch.branch || pull.head.repo?.full_name?.toLowerCase() !== patch.origin!.toLowerCase()) {
    throw new Error('La tête ou la branche cible de la PR a changé.');
  }
  if (pull.merged) return { state: 'merged', sha: pull.merge_commit_sha };
  if (pull.state !== 'open' || pull.draft) throw new Error('La PR doit être ouverte et prête pour la revue.');
  const protectedBase = await githubJson('repos/' + patch.origin + '/branches/' + encodeURIComponent(patch.branch));
  if (!protectedBase.protected) throw new Error('La branche cible doit être protégée sur GitHub pour autoriser le merge autonome.');
  const [status, suites] = await Promise.all([
    gh(['pr', 'view', match[2], '--repo', patch.origin!, '--json', 'headRefOid,mergeStateStatus,reviewDecision']).then(JSON.parse),
    githubJson('repos/' + patch.origin + '/commits/' + patch.sha + '/check-runs?per_page=100', { paginate: true }),
  ]);
  if (status.headRefOid !== patch.sha) throw new Error('La tête de la PR a changé pendant les vérifications.');
  const checks = suites.flatMap((item: GithubPayload) => item.check_runs || []);
  const verdicts = requiredChecks.map(name => {
    const matching = checks.filter((check: CheckRun) => check.name === name);
    return matching.length && matching.every((check: CheckRun) => check.status === 'completed') ? (matching.every((check: CheckRun) => check.conclusion === 'success') ? 'passed' : 'failed') : 'pending';
  });
  if (verdicts.includes('failed')) return { state: 'blocked', reason: 'Un contrôle CI configuré a échoué.', repair: true,
    failedChecks: checks.filter((check: CheckRun) => requiredChecks.includes(check.name) && check.conclusion !== 'success' && check.status === 'completed') };
  if (status.reviewDecision === 'CHANGES_REQUESTED') return { state: 'blocked', reason: 'Une revue GitHub demande des corrections.', repair: true };
  if (verdicts.includes('pending') || status.mergeStateStatus !== 'CLEAN' || (status.reviewDecision && status.reviewDecision !== 'APPROVED')) {
    return { state: 'waiting', reason: 'En attente des contrôles CI et des règles GitHub.' };
  }
  if (!mayWrite()) return { state: 'waiting', reason: 'Workflow mis en pause.' };
  const result = await githubJson(endpoint + '/merge', { method: 'PUT', input: { sha: patch.sha, merge_method: 'squash' } });
  if (!result.merged) throw new Error(result.message || 'GitHub a refusé le merge.');
  return { state: 'merged', sha: result.sha };
}

// End of the failed steps' log of a GitHub Actions job, with secrets masked.
async function checkLog(origin: string, check: CheckRun, size = 1800) {
  const prefix = 'https://github.com/' + origin + '/actions/runs/';
  const path = check.details_url?.startsWith(prefix) ? check.details_url.slice(prefix.length) : '';
  const match = /^\d+\/job\/(\d+)$/.exec(path);
  if (!match) return '';
  const output = await gh(['run', 'view', '--repo', origin, '--job', match[1], '--log-failed'],
    { maxBytes: 250_000, timeout: 15_000 }).catch(() => '');
  return output.slice(-size)
    .replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|sk-[\w-]{12,})\b/g, '[masqué]')
    .replace(/(authorization|password|secret|token|api[_-]?key)\s*[:=]\s*[^\r\n]+/gi, '$1=[masqué]');
}

// State of the configured GitHub checks on a pushed commit: passed, failed (with the end of their logs) or
// pending while one of them has not reported or completed yet.

export async function commitChecks(origin: string, sha: string, names: string[]): Promise<{ state: 'passed' | 'failed' | 'pending', names?: string[], output?: string }> {
  if (!namePattern.test(origin) || !revisionPattern.test(sha)) throw new Error('Commit GitHub invalide.');
  const suites = await githubJson('repos/' + origin + '/commits/' + sha + '/check-runs?per_page=100', { paginate: true });
  const runs: CheckRun[] = suites.flatMap((item: GithubPayload) => item.check_runs || []).filter((run: CheckRun) => names.includes(run.name));
  const verdicts = names.map(name => {
    const matching = runs.filter(run => run.name === name);
    return matching.length && matching.every(run => run.status === 'completed') ? (matching.every(run => run.conclusion === 'success') ? 'passed' : 'failed') : 'pending';
  });
  if (verdicts.includes('failed')) {
    const failed = runs.filter(run => run.status === 'completed' && run.conclusion !== 'success').slice(0, 3);
    const logs = await Promise.all(failed.map(async run => '## ' + run.name + '\n' + (await checkLog(origin, run, 5000) || String(run.output?.summary || '').slice(0, 1000))));
    return { state: 'failed', names: failed.map(run => run.name), output: logs.join('\n\n') };
  }
  return { state: verdicts.includes('pending') ? 'pending' : 'passed' };
}

export async function correctionFeedback(task: Task, patch: Patch, failedChecks?: CheckRun[]) {
  const url = task.publication.links[patch.id];
  const prefix = 'https://github.com/' + patch.origin + '/pull/';
  const number = url?.startsWith(prefix) ? url.slice(prefix.length) : '';
  if (!namePattern.test(patch.origin!) || !/^[1-9]\d*$/.test(number)) throw new Error('PR de correction invalide.');
  const endpoint = 'repos/' + patch.origin + '/pulls/' + number;
  const ref = 'atelier/' + task.id + '/' + (task.githubRepair?.originalSha || patch.sha).slice(0, 12);
  const inspect = async () => {
    const pull = await githubJson(endpoint);
    if (pull.state !== 'open' || pull.draft || pull.head?.ref !== ref || pull.base?.ref !== patch.branch ||
        pull.head?.repo?.full_name?.toLowerCase() !== patch.origin!.toLowerCase()) throw new Error('La branche de la PR a changé.');
    return pull.head.sha;
  };
  const firstHead = await inspect();
  if (firstHead !== patch.sha && firstHead !== task.githubRepair?.result?.patch?.sha) throw new Error('La PR contient un autre commit.');
  const gitOptions = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
  const remote = 'https://github.com/' + patch.origin + '.git';
  return {
    async collect() {
      const [reviews, comments, checks] = await Promise.all([
        githubJson(endpoint + '/reviews?per_page=50').catch(() => []),
        githubJson(endpoint + '/comments?per_page=50').catch(() => []),
        Promise.all((failedChecks || []).slice(0, 4).map(async check => ({
          name: check.name, summary: String(check.output?.summary || '').slice(0, 500), log: await checkLog(patch.origin!, check),
          annotations: (await githubJson('repos/' + patch.origin + '/check-runs/' + check.id + '/annotations?per_page=5').catch(() => []))
            .map((note: GithubPayload) => ({ path: note.path, message: String(note.message || '').slice(0, 350) })),
        }))),
      ]);
      // Only people with rights on the repository steer a correction: on a public repository anyone can
      // review or comment a pull request, and this text reaches the developer's prompt.
      const trusted = (item: GithubPayload) => trustedAuthors.has(item.author_association) && item.user?.type !== 'Bot';
      return { reviews: [...reviews.filter((item: GithubPayload) => item.state === 'CHANGES_REQUESTED' && trusted(item)).slice(-8), ...comments.filter(trusted).slice(-12)]
        .map(item => ({ path: item.path, author: item.user?.login, text: String(item.body || '').slice(0, 500) })).filter(item => item.text), checks };
    },
    async checkout(path: string, repo: Repo) {
      await localGit(path, ['init', '--bare', '--quiet']);
      await localGit(path, [...gitOptions, 'fetch', '--quiet', '--no-tags', remote, 'refs/heads/' + ref]);
      if ((await localGit(path, ['rev-parse', 'FETCH_HEAD'])).trim() !== patch.sha) throw new Error('La PR a changé pendant la récupération.');
      await localGit(path, ['merge-base', '--is-ancestor', patch.base, patch.sha]);
      await localGit(path, ['update-ref', 'refs/heads/correction-base', patch.sha]);
      return { ...repo, path, originalBase: patch.base, commitParent: patch.sha,
        revision: { sha: patch.sha, origin: patch.origin, branch: patch.branch } };
    },
    async push(result: Patch, mayWrite: () => boolean) {
      const head = await inspect();
      if (head === result.sha) return true;
      if (head !== patch.sha || (await localGit(result.path, ['rev-parse', result.sha + '^'])).trim() !== patch.sha) {
        throw new Error('La correction ne prolonge plus le commit publié.');
      }
      if (!mayWrite()) return false;
      const target = 'refs/heads/' + ref;
      await localGit(result.path, [...gitOptions, 'push', '--force-with-lease=' + target + ':' + patch.sha, remote, result.sha + ':' + target]);
      return true;
    },
  };
}

export async function scheduledGithubContext(repo: Repository, since: string | undefined, security = false) {
  const origin = await remoteGithub(repo).catch(() => '');
  if (!origin) return { unavailable: 'Aucun remote GitHub compatible pour ce dépôt.' };
  const prefix = 'repos/' + origin;
  const read = async (path: string, format: (item: GithubPayload) => object | null | false) => {
    try {
      const items = await githubJson(prefix + '/' + path);
      if (!Array.isArray(items)) throw new Error('Réponse inattendue');
      return { items: items.map(format).filter(Boolean).slice(0, 25) };
    } catch {
      return { unavailable: 'Source GitHub indisponible, désactivée ou accès insuffisant.' };
    }
  };
  if (security) {
    const [dependabot, codeScanning] = await Promise.all([
      read('dependabot/alerts?state=open&per_page=25', item => ({
        number: item.number, manifest: item.dependency?.manifest_path, package: item.dependency?.package?.name,
        ecosystem: item.dependency?.package?.ecosystem, severity: item.security_advisory?.severity,
        advisory: item.security_advisory?.ghsa_id, affected: item.security_vulnerability?.vulnerable_version_range,
        patched: item.security_vulnerability?.first_patched_version?.identifier, url: item.html_url,
      })),
      read('code-scanning/alerts?state=open&per_page=25', item => ({
        number: item.number, rule: item.rule?.id, severity: item.rule?.security_severity_level,
        description: String(item.rule?.description || '').slice(0, 220), url: item.html_url,
        path: item.most_recent_instance?.location?.path, line: item.most_recent_instance?.location?.start_line,
        commit: item.most_recent_instance?.commit_sha,
      })),
    ]);
    return { origin, dependabot, codeScanning };
  }
  const [issues, pulls] = await Promise.all([
    read('issues?state=open&sort=updated&direction=desc&per_page=50' + (since ? '&since=' + encodeURIComponent(since) : ''),
      item => item.pull_request ? null : ({ number: item.number, title: item.title, updated: item.updated_at })),
    read('pulls?state=closed&sort=updated&direction=desc&per_page=50',
      item => item.merged_at && (!since || item.merged_at >= since) ? ({ number: item.number, title: item.title, merged: item.merged_at }) : null),
  ]);
  return { origin, issues, pulls };
}
