import type { ActionContext, MessageTurn, Services } from '../../../../packages/core/types.js';
import { hasClosedPull, isMerged } from '../../../../packages/development/delivery.js';
import { openPullRequests, remoteGithub, readIssue } from '../../../../packages/development/github.js';

export function missionsActions({ addressReview, requestReview, reviewDirect, allowSecrets, allowDependencies, continueCorrections, newCycle, stopLoop, clean, required, commit, belongs, getState, drainQueue, nextQueueOrder, releaseRevisions, now, automationPolls, activeTask, scopedRepos, launch, discussionTurns, discussionBusy, discussionMessages, dispatchObjective, addJournal, criterionChecks, checkObjective, recordObjectiveResult, refreshOutcomes, startTask, compareTask, taskFromIssue, sendTask }: Pick<Services, 'addressReview' | 'requestReview' | 'reviewDirect' | 'allowSecrets' | 'allowDependencies' | 'continueCorrections' | 'newCycle' | 'stopLoop' | 'clean' | 'required' | 'commit' | 'belongs' | 'getState' | 'drainQueue' | 'nextQueueOrder' | 'releaseRevisions' | 'now' | 'automationPolls' | 'activeTask' | 'scopedRepos' | 'launch' | 'discussionTurns' | 'discussionBusy' | 'discussionMessages' | 'dispatchObjective' | 'addJournal' | 'criterionChecks' | 'checkObjective' | 'recordObjectiveResult' | 'refreshOutcomes' | 'startTask' | 'compareTask' | 'taskFromIssue' | 'sendTask'>) {
  return {
    objective({ input, reply, project, projectId, id, agent }: ActionContext) {
      const fromDiscussion = input.action === 'discussionDeliver';
      const first = fromDiscussion ? belongs(getState().runs, id, projectId) : null;
      if (fromDiscussion && first?.discussion?.id !== id) throw new Error('Discussion introuvable.');
      const turns = first ? discussionTurns(projectId, id) : [];
      if (first && (discussionBusy(turns) || !turns.some(turn => turn.status === 'done'))) {
        throw new Error('Attends une réponse de l’agent avant de préparer la livraison.');
      }
      const existing = first && getState().runs.find(run => run.project === projectId && run.objective?.discussionId === id);
      if (existing) return reply(200, { id: existing.id });
      const planner = first ? belongs(getState().agents, first.agent, projectId) : agent;
      const team = [planner, belongs(getState().agents, input.developer, projectId), belongs(getState().agents, input.reviewer, projectId)];
      if (team.some(member => !member || !scopedRepos(project, member).some(repo => repo.id === input.repo)) ||
        input.developer === input.reviewer) throw new Error('Choisis une équipe ayant accès au dépôt et un relecteur distinct du développeur.');
      if (!['manual', 'draft'].includes(input.mode)) throw new Error('Mode inconnu.');
      const instructions = first
        ? clean(input.instructions, 6000) || 'Livre l’évolution définie dans la discussion. Reprends les décisions validées et demande un arbitrage si le périmètre reste ambigu.'
        : required(input.instructions, 'Le brief', 6000);
      const criterion = clean(input.criterion, 1200);
      const objective = { discussionContext: undefined as MessageTurn[] | undefined, repo: input.repo, developer: input.developer, reviewer: input.reviewer, mode: input.mode,
        criterion, criterionCommand: criterion ? clean(input.criterionCommand, 1000) : '', discussionId: first?.id };
      if (first) objective.discussionContext = discussionMessages(turns.filter(turn => turn.status === 'done'));
      return reply(200, { id: launch(project, planner!, required(input.title, 'Le titre'), instructions,
        null, null, null, null, objective) });
    },
    objectiveApprove({ input, reply, project, projectId, id }: ActionContext) {
      const run = belongs(getState().runs, id, projectId);
      if (!run?.objective) throw new Error('Objectif introuvable.');
      return reply(200, { id: dispatchObjective(project, run, input.plan, input.answer, input.remember === 'on', true,
        { author: input.decisionAuthor, reason: input.decisionReason, alternatives: input.decisionAlternatives }) });
    },
    cancelDecision({ input, projectId, id }: ActionContext) {
      const run = input.kind === 'objectif' ? belongs(getState().runs, id, projectId) : null;
      const task = input.kind === 'mission' ? belongs(getState().tasks, id, projectId) : belongs(getState().tasks, run?.objective?.task, projectId);
      if ((!run?.objective && (!task || task.objectiveId)) || run?.objective?.completedAt || run?.objective?.canceledAt ||
        task?.status === 'canceled' || (task && !run && (isMerged(task) || task.automatic?.stage === 'merged'))) {
        throw new Error('Cet élément ne peut plus être annulé.');
      }
      // Automatic correction loops can be stopped at any time: the running step's result is discarded.
      const running = Boolean(task && activeTask(task) && task.status !== 'queued');
      const looping = running && task!.autoFix && task!.fixRounds! > 0 && task!.publication?.state !== 'sending';
      if (run?.status === 'running' || (task && ((running && !looping) ||
        (task.automatic && automationPolls.has(projectId)))) || (run && criterionChecks.has(run.id))) {
        throw new Error('Une opération est en cours. Réessaie quand elle est terminée.');
      }
      const cancelTask = task && !isMerged(task) && task.automatic?.stage !== 'merged';
      const date = now();
      commit(next => {
        if (run) {
          const current = belongs(next.runs, run.id, projectId)!;
          current.status = 'canceled';
          current.objective.canceledAt = date;
        }
        if (cancelTask) {
          const current = belongs(next.tasks, task.id, projectId)!;
          Object.assign(current, { status: 'canceled', blockedSince: null, candidate: null });
          if (current.comparison) delete current.comparison.seed;
          (current.events ||= []).push({ date, label: 'Annulée' });
        }
        addJournal(next, projectId, { kind: 'decision', title: 'Annulation · ' + (run?.title || task!.title) });
      });
      // A running mission releases its revisions itself once its current step ends.
      if (cancelTask && !running) releaseRevisions([...(task.patches || []), task.comparison?.seed].filter(item => item !== undefined));
      drainQueue();
    },
    objectiveVerify({ input, projectId, id }: ActionContext) {
      const run = belongs(getState().runs, id, projectId);
      const goal = run?.objective;
      const task = belongs(getState().tasks, goal?.task, projectId);
      if (!goal?.criterion || goal.completedAt || goal.canceledAt || task?.id !== input.task || task?.status !== 'ready' ||
        !task.patches?.length || (task.patches.some(patch => patch.origin) && !isMerged(task))) {
        throw new Error('Attends la fusion de la PR ou applique la livraison du dépôt local avant de vérifier le résultat.');
      }
      if (!['met', 'continue'].includes(input.result)) throw new Error('Choisis le résultat de la vérification.');
      const verification = required(input.verification, 'Le résultat observé', 2000);
      recordObjectiveResult(run!, task, input.result, verification);
    },
    objectiveReplaceDelivery({ input, projectId, id }: ActionContext) {
      const run = belongs(getState().runs, id, projectId);
      const task = belongs(getState().tasks, run?.objective?.task, projectId);
      if (!run?.objective || run.objective.completedAt || run.objective.canceledAt || !task || task.id !== input.task || !hasClosedPull(task)) {
        throw new Error('La livraison en cours doit avoir une PR fermée sans fusion.');
      }
      recordObjectiveResult(run, task, 'closed', 'PR fermée sans fusion. ' + clean(input.reason, 1800));
    },
    objectiveRetryCriterion({ projectId, id }: ActionContext) {
      const run = belongs(getState().runs, id, projectId);
      const task = belongs(getState().tasks, run?.objective?.task, projectId)!;
      if (!run?.objective?.criterionCommand || run.objective.completedAt || run.objective.canceledAt || !run.objective.criterionCheck ||
        !isMerged(task) || criterionChecks.has(run.id)) throw new Error('Aucune vérification à relancer.');
      commit(next => { belongs(next.runs, id, projectId)!.objective.criterionCheck = null; });
      void checkObjective(run, task).catch(error => console.error(error.message));
    },
    async refreshDeliveries({ projectId }: ActionContext) {
      await refreshOutcomes(projectId, true);
    },
    objectiveRetry({ projectId, id }: ActionContext) {
      const run = belongs(getState().runs, id, projectId);
      if (!run?.objective || run.status !== 'failed' || run.objective.task) throw new Error('Objectif indisponible.');
      commit(next => Object.assign(belongs(next.runs, id, projectId)!, { status: 'queued', order: nextQueueOrder(next) }));
      drainQueue();
    },
    task({ input, reply, project }: ActionContext) {
      return reply(200, { id: startTask(project, input) });
    },
    async openPullRequests({ input, reply, project, projectId }: ActionContext) {
      const repo = belongs(getState().repos, input.repo, projectId);
      if (!repo?.path || project.sample) throw new Error('Choisis un dépôt GitHub dans un projet réel.');
      return reply(200, { pulls: await openPullRequests(repo) });
    },
    async taskIssue({ input, reply, project, projectId }: ActionContext) {
      const number = required(input.number, 'Numéro d’issue', 10);
      if (!/^[1-9]\d{0,9}$/.test(number)) throw new Error('Numéro d’issue GitHub invalide.');
      const repo = belongs(getState().repos, input.repo, projectId);
      if (!repo?.path || project.sample) throw new Error('Choisis un dépôt GitHub dans un projet réel.');
      const issue = await readIssue(await remoteGithub(repo), number);
      if (issue.state !== 'open') throw new Error('L’issue GitHub est fermée.');
      return reply(200, { id: taskFromIssue(project, input, issue) });
    },
    taskCompare({ input, reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: compareTask(project, belongs(getState().tasks, id, projectId), input) });
    },
    taskRetry({ input, reply, project, projectId, id }: ActionContext) {
      const task = belongs(getState().tasks, id, projectId);
      if (!task) throw new Error('Mission introuvable.');
      // Sending refused work back by hand is one more round trip, with a fresh budget.
      const sentBack = task.status === 'changes' && !task.retryTests;
      return reply(200, { id: startTask(project, input, { ...task, fixRounds: 0, manualRetries: (task.manualRetries || 0) + Number(!task.retryTests),
        ...(sentBack ? { correctionRounds: (task.correctionRounds || 0) + 1 } : {}),
        interventions: (task.interventions || 0) + 1 }) });
    },
    taskContinue({ reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: continueCorrections(project, belongs(getState().tasks, id, projectId)) });
    },
    taskAddressReview({ reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: addressReview(project, belongs(getState().tasks, id, projectId)) });
    },
    taskRequestReview({ reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: requestReview(project, belongs(getState().tasks, id, projectId)) });
    },
    taskReviewDirect({ input, reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: reviewDirect(project, belongs(getState().tasks, id, projectId)!, input.reviewer) });
    },
    taskAllowSecrets({ input, reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: allowSecrets(project, belongs(getState().tasks, id, projectId), String(input.check || '')) });
    },
    taskAllowDependencies({ input, reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: allowDependencies(project, belongs(getState().tasks, id, projectId), String(input.check || '')) });
    },
    taskNewCycle({ input, reply, project, projectId, id }: ActionContext) {
      return reply(200, { id: newCycle(project, belongs(getState().tasks, id, projectId), clean(input.instructions, 2000)) });
    },
    taskStop({ project, projectId, id }: ActionContext) {
      stopLoop(project, belongs(getState().tasks, id, projectId));
    },
    async taskPublish({ input, project, projectId, id }: ActionContext) {
      const task = belongs(getState().tasks, id, projectId);
      if (!task) throw new Error('Mission introuvable.');
      await sendTask(project, task, input, { human: true });
    },
    discussionDeliver(context: ActionContext) { return this.objective(context); },
  };
}