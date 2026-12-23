import type { ActionContext, ActionHandler, Services } from '../../../../packages/core/types.js';
import { diagnostics as defaultDiagnostics } from '../../../../packages/development/diagnostics.js';
import { detectTests as defaultDetectTests } from '../../../../packages/development/test-detection.js';
import { localGit } from '../../../../packages/development/git.js';

// The first setup of a Dev project in one dialog: the engines found on this machine, the team, and the
// test command read from the repository. It replaces three trips through Agents, Dépôts and the doctor.
const engineChecks = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', ollama: 'Ollama' };

export function setupActions({ getState, belongs, prepareTeam, repoTest, diagnostics = defaultDiagnostics, detectTests = defaultDetectTests }: { getState: Services['getState']; belongs: Services['belongs']; prepareTeam: ActionHandler; repoTest: ActionHandler; diagnostics?: typeof defaultDiagnostics; detectTests?: typeof defaultDetectTests }) {
  return {
    async setupSuggestion({ reply, projectId }: ActionContext) {
      const results = await diagnostics();
      const available = Object.entries(engineChecks).filter(([, title]) => results.includes(title + ' · disponible')).map(([cli]) => cli);
      const repo = getState().repos.find(item => item.project === projectId && item.path);
      let test = repo?.test?.command ? { ...repo.test, configured: true } : null;
      if (repo && !test) {
        try {
          const sha = (await localGit(repo.path, ['rev-parse', 'HEAD'])).trim();
          test = await detectTests(repo.path, sha, { trusted: Boolean(repo.created) });
        } catch { /* An empty repository has no commit to read yet. */ }
      }
      const agents = getState().agents.filter(agent => agent.project === projectId);
      return reply(200, { results, available, repo: repo ? { id: repo.id, name: repo.name } : null, test, agents: agents.length });
    },
    async setupProject(context: ActionContext) {
      const { input, reply, projectId } = context;
      let added = 0;
      if (input.cli) await prepareTeam({ ...context, reply: (status: number, body?: any) => { added = body.added; } });
      const repo = input.testRepo && belongs(getState().repos, input.testRepo, projectId);
      if (repo && input.command?.trim()) {
        repoTest({ ...context, id: repo.id, input: { mode: input.testMode, image: input.image, command: input.command,
          checks: (repo.test?.checks || []).join('\n'), install: input.install ?? repo.test?.install ?? '', ...(repo.test?.pull ? { pull: 'on' } : {}) } });
      }
      return reply(200, { added, repo: repo?.id || null });
    },
  };
}
