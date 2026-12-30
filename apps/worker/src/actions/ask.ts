import type { ActionContext, ActionHandler, ActionInput, Agent, Repo, Services } from '../../../../packages/core/types.js';
import { hasDev } from '../../../../packages/core/project-modules.js';

// One entry point for "do this": the service picks the path a person would otherwise choose
// among Discussions, Objectives and code missions.
//   a pull request link or "PR 12"          → review of that pull request
//   an issue link, "#12" or "issue 12"      → code mission from the issue, by one agent
//   a question, or issues to write           → discussion with the planner, who drafts the issues
//   anything else                            → code mission of one agent, without plan or review
//   « Avec l’équipe », or a project whose
//   policy goes up to a draft pull request   → objective with a plan, or issue mission, and a review
const questionStart = /^(?:(?:comment|pourquoi|quel(?:le)?s?|qui|où|quand|combien|est-ce|y a-t-il|as-tu|peux-tu m[’']expliquer|explique|c[’']est quoi|que)(?=[\s’'-]|$)|qu[’'])/i;
// "Crée une issue pour…", "rédige deux issues…": issues to write, not work to start.
const issueRequest = /\b(?:une|des|deux|trois|quelques|mes|nos)\s+(?:\p{L}+\s+)?issues?\b|\bissues?\s+(?:github|pour|sur|qui)\b/iu;
export const askIntents = ['auto', 'question', 'objective', 'direct'];

export function classifyRequest(text: string, { dev = true, intent = 'auto' } = {}): { kind: 'pull' | 'issue', number: string, origin: string } | { kind: 'question' | 'objective' | 'direct' } {
  const value = String(text || '').trim();
  if (!dev || intent === 'question') return { kind: 'question' };
  // A request that starts with an issue goes to the team with its text; one that only mentions it stays an objective.
  if (intent === 'objective' && !/^(?:#\d|issue\s*#?\d|https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/\d)/i.test(value)) return { kind: 'objective' };
  const link = /github\.com\/([\w.-]+\/[\w.-]+?)\/(pull|issues)\/(\d{1,10})\b/i.exec(value);
  if (link && !(intent === 'direct' && link[2].toLowerCase() === 'pull')) return { kind: link[2].toLowerCase() === 'pull' ? 'pull' : 'issue', number: link[3], origin: link[1] };
  const pull = intent !== 'direct' && /\b(?:PR|pull request)\s*#?(\d{1,10})\b/i.exec(value);
  if (pull) return { kind: 'pull', number: pull[1], origin: '' };
  const issue = /^#(\d{1,10})\b/.exec(value) || /\bissue\s*#?(\d{1,10})\b/i.exec(value);
  if (issue) return { kind: 'issue', number: issue[1], origin: '' };
  if (intent === 'direct') return { kind: 'direct' };
  if (/\?\s*$/.test(value) || questionStart.test(value) || issueRequest.test(value)) return { kind: 'question' };
  return { kind: 'objective' };
}

/** First line of the request, shortened on a word boundary. */
export function requestTitle(text: string, max = 100) {
  const line = String(text || '').trim().split('\n')[0].replace(/^#\d+\s*[·:-]?\s*/, '').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ') > max / 2 ? cut.lastIndexOf(' ') : max).replace(/[\s,;:.-]+$/, '') + '…';
}

const plain = (value: unknown) => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** The usual team of a project: who plans, who develops and who reviews, as the forms preselect them. */
export function defaultTeam(agents: Agent[]) {
  const developer = agents.find(agent => /develop|\bdev\b/.test(plain(agent.role))) || agents[0];
  const reviewer = agents.find(agent => agent.id !== developer?.id && /lead|qa|relect|review/.test(plain(agent.role))) ||
    agents.find(agent => agent.id !== developer?.id);
  const planner = agents.find(agent => /product|manager/.test(plain(agent.role))) || reviewer || developer;
  return { planner, developer, reviewer };
}

/** The repository a request names (link origin or name in the text), else the first one. */
export function requestRepo(repos: Repo[], text: string, origin = '') {
  const wanted = plain(origin);
  const named = repos.find(repo => wanted && (plain(repo.name) === wanted || wanted.endsWith('/' + plain(repo.name)) || plain(repo.name).endsWith('/' + wanted.split('/')[1])));
  if (named || wanted) return named;
  const words = plain(text);
  return repos.find(repo => words.includes(plain(repo.name))) ||
    repos.find(repo => words.includes(plain(repo.name).split('/').pop()!)) || repos[0];
}

export function askActions({ required, getState, scopedRepos, belongs, handlers }: Pick<Services, 'required' | 'getState' | 'scopedRepos' | 'belongs'> & { handlers: () => Record<string, ActionHandler> }) {
  // Runs an existing action and returns what it would have replied.
  const call = async (name: string, context: Omit<ActionContext, 'input' | 'reply' | 'id'>, input: ActionInput) => {
    let body: any;
    await handlers()[name]({ ...context, input: { ...input, action: name }, id: input.id, reply: (status: number, value: unknown) => { body = value; } });
    return body;
  };
  return {
    async ask({ input, reply, project, projectId }: ActionContext) {
      const text = required(input.text, 'Ta demande', 6000);
      const intent = askIntents.includes(input.intent) ? input.intent : 'auto';
      const dev = hasDev(project);
      const request = classifyRequest(text, { dev, intent });
      const agents = getState().agents.filter(agent => agent.project === projectId);
      if (!agents.length) throw new Error('Ajoute d’abord un agent : ouvre « Préparer le projet » sur l’accueil.');
      const team = defaultTeam(agents);
      const usable = (member: Agent) => member ? scopedRepos(project, member).filter(repo => repo.path) : [];
      const context = { project, projectId };
      if (request.kind === 'question') {
        const member = team.planner;
        const repo = dev ? requestRepo(usable(member), text) : null;
        const { id } = await call('discussionSend', { ...context, agent: member }, { message: text, repo: repo?.id || '' });
        return reply(200, { kind: 'discussion', id });
      }
      if (intent === 'direct' || (intent === 'auto' && project.objectiveMode !== 'draft' && request.kind !== 'pull')) {
        const reachable = usable(team.developer);
        const repo = requestRepo(reachable, text, 'origin' in request ? request.origin : '');
        if (!repo) throw new Error(reachable.length ? 'Aucun dépôt du projet ne correspond à ce lien.' : 'Associe d’abord un dépôt au projet.');
        const mission = { developer: team.developer.id, direct: 'on' };
        const { id } = request.kind === 'issue' ? await call('taskIssue', context, { ...mission, repo: repo.id, number: request.number })
          : await call('task', context, { ...mission, kind: 'code', title: requestTitle(text), instructions: text, ['repo:' + repo.id]: 'on' });
        return reply(200, { kind: 'mission', id });
      }
      if (!team.developer || !team.reviewer || team.developer.id === team.reviewer.id) {
        throw new Error('Il faut un développeur et un relecteur : ouvre « Préparer le projet » sur l’accueil.');
      }
      const shared = usable(team.reviewer).filter(repo => request.kind === 'pull' || usable(team.developer).some(other => other.id === repo.id));
      const repo = requestRepo(shared, text, 'origin' in request ? request.origin : '');
      if (!repo) throw new Error(shared.length ? 'Aucun dépôt du projet ne correspond à ce lien.' : 'Associe d’abord un dépôt au projet.');
      if (request.kind === 'pull') {
        const { id } = await call('task', context, { kind: 'pull', repo: repo.id, number: request.number, reviewer: team.reviewer.id });
        return reply(200, { kind: 'mission', id });
      }
      if (request.kind === 'issue') {
        const { id } = await call('taskIssue', context, { repo: repo.id, number: request.number, developer: team.developer.id, reviewer: team.reviewer.id });
        return reply(200, { kind: 'mission', id });
      }
      const planner = belongs(agents, team.planner.id, projectId);
      const { id } = await call('objective', { ...context, agent: planner }, { title: requestTitle(text), instructions: text, repo: repo.id,
        developer: team.developer.id, reviewer: team.reviewer.id, mode: project.objectiveMode === 'draft' ? 'draft' : 'manual' });
      return reply(200, { kind: 'objective', id });
    },
  };
}
