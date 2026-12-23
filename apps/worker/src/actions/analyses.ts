import type { ActionContext, InboxEntry, IssueDraft, Services, State } from '../../../../packages/core/types.js';
import { errorMessage } from '../../../../packages/core/errors.js';
import { remoteGithub, ensureLabel, proposalLabel, publishIssue, publishWithIntake } from '../../../../packages/development/github.js';
import { command } from '../../../../packages/core/process.js';
import { hasDev } from '../../../../packages/core/project-modules.js';

export function analysesActions({ clean, required, commit, belongs, getState, drainQueue, nextQueueOrder, scopedRepos, launch, discussionTurns, discussionBusy, addJournal, sendIssue, recoverableProposals, issueDraft, launchingDrafts, launchDraft, onDecision = undefined }: Pick<Services, 'clean' | 'required' | 'commit' | 'belongs' | 'getState' | 'drainQueue' | 'nextQueueOrder' | 'scopedRepos' | 'launch' | 'discussionTurns' | 'discussionBusy' | 'addJournal' | 'sendIssue' | 'recoverableProposals' | 'issueDraft' | 'launchingDrafts' | 'launchDraft'> & { onDecision?: (item: InboxEntry, status: 'accepted' | 'dismissed', next: State) => void }) {
  return {
    async auditSuggestion({ input, reply, projectId }: ActionContext) {
      const repo = belongs(getState().repos, input.repo, projectId);
      if (!repo) throw new Error('Dépôt introuvable.');
      let npmTest = false;
      try {
        const manifest = await command('git', ['-C', repo.path, 'show', 'HEAD:package.json'], { maxBytes: 200000 });
        npmTest = typeof JSON.parse(manifest).scripts?.test === 'string';
      } catch { /* The repository may use a different build system. */ }
      return reply(200, { title: 'Examiner le démarrage de ' + repo.name,
        instructions: 'Examine le README et le parcours d’installation. Identifie un seul obstacle pour un nouvel utilisateur. Cite le fichier concerné et propose une amélioration avec un critère vérifiable.' +
          (npmTest ? ' Le dépôt déclare npm test. Indique quel test pourrait couvrir cette amélioration.' : '') });
    },
    audit({ input, reply, project, agent }: ActionContext) {
      if (!agent || !scopedRepos(project, agent).some(repo => repo.id === input.repo)) throw new Error('Choisis un agent ayant accès à ce dépôt.');
      return reply(200, { id: launch(project, agent, required(input.title, 'Le titre'), required(input.instructions, 'Le brief', 6000),
        null, null, null, null, null, input.repo) });
    },
    discussionSend({ input, reply, project, projectId, id, agent }: ActionContext) {
      if (project.sample) throw new Error('Ouvre un projet réel pour discuter avec un agent.');
      const first = input.id ? belongs(getState().runs, id, projectId) : null;
      if (input.id && first?.discussion?.id !== id) throw new Error('Discussion introuvable.');
      if (first && discussionBusy(discussionTurns(projectId, id))) throw new Error('L’agent répond déjà à cette discussion.');
      const member = first ? belongs(getState().agents, first.agent, projectId) : agent;
      if (!member) throw new Error('Choisis un agent disponible.');
      const repo = first ? first.discussion.repo : clean(input.repo);
      if (repo && !hasDev(project)) throw new Error('Le contexte de dépôt requiert le module Dev.');
      if (repo && !scopedRepos(project, member).some(item => item.id === repo)) throw new Error('Ce dépôt est inaccessible à l’agent.');
      const message = required(input.message, 'Le message', 6000);
      const turn = launch(project, member, first?.title || clean(message.split('\n')[0]), message,
        null, null, null, null, null, null, { id: first?.id, repo }, first?.module ?? input.module);
      return reply(200, { id: first?.id || turn });
    },
    // Publishes on GitHub, or sets aside, an issue the agent prepared in a discussion. Nothing is published before this click.
    async discussionIssue({ input, project, projectId, id }: ActionContext) {
      const turn = belongs(getState().runs, id, projectId);
      const issue = turn?.discussion?.issues?.find((item: IssueDraft) => item.id === input.issue);
      if (!issue || project.sample || !hasDev(project)) throw new Error('Issue introuvable.');
      const update = (changes: Record<string, any>) => commit(next => Object.assign(belongs(next.runs, id, projectId)!.discussion.issues.find((item: IssueDraft) => item.id === issue.id), changes));
      if (issue.status === 'done' || issue.status === 'sending') throw new Error('Cette issue est déjà publiée ou en cours de publication.');
      if (input.status === 'dismissed' || input.status === 'draft') return update({ status: input.status, error: null });
      if (input.status !== 'publish' || issue.status === 'dismissed' || !issue.origin) throw new Error('Décision invalide.');
      const repo = belongs(getState().repos, issue.repo, projectId);
      if (!repo?.path) throw new Error('Le dépôt n’est plus associé au projet.');
      update({ status: 'sending', error: null });
      try {
        if (await remoteGithub(repo) !== issue.origin) throw new Error('Le remote GitHub du dépôt a changé.');
        const url = await publishWithIntake(project, repo.id, issue, issue, input.intake, [proposalLabel]);
        commit(next => {
          Object.assign(belongs(next.runs, id, projectId)!.discussion.issues.find((item: IssueDraft) => item.id === issue.id), { status: 'done', url, intake: input.intake === 'on' });
          addJournal(next, projectId, { kind: 'decision', title: 'Issue « ' + issue.title + ' » publiée depuis une discussion', detail: url });
        });
      } catch (error) {
        update({ status: 'failed', error: errorMessage(error).slice(0, 300) });
        throw error;
      }
    },
    // Removes every message of a discussion. An objective prepared from it keeps its own copy of the exchange.
    discussionRemove({ projectId, id }: ActionContext) {
      const first = belongs(getState().runs, id, projectId);
      if (first?.discussion?.id !== id) throw new Error('Discussion introuvable.');
      if (discussionBusy(discussionTurns(projectId, id))) throw new Error('L’agent répond encore à cette discussion. Attends sa réponse pour la supprimer.');
      commit(next => {
        next.runs = next.runs.filter(run => run.project !== projectId || run.discussion?.id !== id);
        for (const run of next.runs) if (run.project === projectId && run.objective?.discussionId === id) delete run.objective.discussionId;
      });
    },
    retryAnalysis({ reply, projectId, id }: ActionContext) {
      const run = belongs(getState().runs, id, projectId);
      if (!run || run.objective || run.status !== 'failed') throw new Error('Cette analyse ne peut pas être relancée.');
      if (run.discussion && discussionTurns(projectId, run.discussion.id)[0]?.id !== run.id) {
        throw new Error('Seul le dernier message de la discussion peut être relancé.');
      }
      const member = belongs(getState().agents, run.agent, projectId);
      if (!member) throw new Error('L’agent a été supprimé. Crée une nouvelle analyse.');
      commit(next => Object.assign(belongs(next.runs, id, projectId)!, { status: 'queued', error: null,
        order: nextQueueOrder(next), model: member.model || '', cli: member.cli, scheduleId: null }));
      drainQueue();
      return reply(200, { id });
    },
    async publishIssue({ input, project, projectId, id }: ActionContext) {
      const proposal = belongs(getState().inbox, id, projectId);
      if (!proposal) throw new Error('Proposition introuvable.');
      await sendIssue(project, proposal, input);
    },
    async recoverDraft({ input, project, projectId, id }: ActionContext) {
      const proposal = belongs(getState().inbox, id, projectId);
      const number = clean(input.number);
      if (project.sample || !recoverableProposals(proposal).some(item => item.number === number)) throw new Error('Brouillon indisponible.');
      const repo = belongs(getState().repos, input.repo, projectId);
      if (!repo?.path) throw new Error('Sélectionne un dépôt GitHub associé au projet.');
      const origin = await remoteGithub(repo);
      commit(next => {
        const item = belongs(next.inbox, id, projectId)!;
        const candidate = recoverableProposals(item).find(entry => entry.number === number);
        if (!candidate || !belongs(next.repos, repo.id, projectId)) throw new Error('Brouillon indisponible.');
        (item.issueDrafts ||= []).push(issueDraft(repo, origin, candidate));
        if (!recoverableProposals(item).length) delete item.issueError;
      });
    },
    async draftDecision({ input, reply, project, projectId, id }: ActionContext) {
      const proposal = belongs(getState().inbox, id, projectId);
      const draft = proposal?.issueDrafts?.find(item => item.id === input.draft);
      if (!draft || project.sample || proposal!.confidential) throw new Error('Cette proposition n’est plus disponible pour cette action.');
      if (input.status === 'launch') {
        if (draft.status === 'dismissed') throw new Error('Remets la proposition à examiner avant de la lancer.');
        return reply(200, { id: await launchDraft(project, proposal!, draft) });
      }
      if (launchingDrafts.has(draft.id) || draft.state === 'sending' || draft.task) throw new Error('Cette proposition n’est plus disponible pour cette action.');
      const update = (changes: Record<string, any>) => commit(next => {
        Object.assign(belongs(next.inbox, id, projectId)!.issueDrafts!.find(item => item.id === draft.id)!, changes);
      });
      if (['dismissed', 'pending', 'saved'].includes(input.status)) {
        update({ status: input.status, reason: input.status === 'dismissed' ? clean(input.reason, 1000) : '' });
        return;
      }
      if (input.status !== 'accepted' || draft.state === 'done') throw new Error('Décision invalide.');
      const repo = belongs(getState().repos, draft.repo, projectId);
      if (!repo?.path) throw new Error('Le dépôt n’est plus associé au projet.');
      update({ state: 'sending', error: null });
      try {
        if (await remoteGithub(repo) !== draft.origin) throw new Error('Le remote GitHub du dépôt a changé.');
        await ensureLabel(draft.origin, proposalLabel, 'Proposition retenue dans Local AI Team.');
        const url = await publishIssue(draft, draft, [proposalLabel]);
        update({ state: 'done', status: 'accepted', url });
      } catch (error) {
        update({ state: 'failed', error: errorMessage(error).slice(0, 300) });
        throw error;
      }
    },
    issueDecision({ input, projectId, id }: ActionContext) {
      if (!['pending', 'accepted', 'dismissed'].includes(input.status)) throw new Error('Décision invalide.');
      commit(next => {
        const item = belongs(next.inbox, id, projectId);
        const issue = item?.createdIssues?.find((entry: { url: string }) => entry.url === input.url);
        if (!issue) throw new Error('Issue introuvable dans cette analyse.');
        if (input.status === 'pending') delete issue.status;
        else issue.status = input.status;
      });
    },
    decision({ input, projectId, id }: ActionContext) {
      commit(next => {
        const item = belongs(next.inbox, id, projectId);
        if (!item || !['accepted', 'dismissed'].includes(input.status)) throw new Error('Décision invalide.');
        // Proposals with their own effect (graph links, post drafts) follow the decision.
        if (item.status === 'pending') onDecision?.(item, input.status, next);
        Object.assign(item, { status: input.status, reason: clean(input.reason, 1000) });
        addJournal(next, projectId, { kind: 'decision', title: 'Proposition « ' + item.title + ' » ' + (input.status === 'accepted' ? 'retenue' : 'écartée'), detail: item.reason || undefined });
      });
    },
  };
}
