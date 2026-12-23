import type { Repository } from '../development/git.js';
import type { Agent, Backlog, Deck, InboxEntry, IssueDraft, MessageTurn, Project, ProjectModule, Repo, Run, Schedule, Services, WorkContext } from '../core/types.js';
import { asError, errorMessage } from '../core/errors.js';
import { planUpdates } from '../development/security-updates.js';
import { isMerged } from '../development/delivery.js';
import { pendingItem } from '../capabilities/inbox.js';
import { allowed, isAssistant, workContext } from '../core/project-modules.js';
import { ensureBrand } from '../communication/brand.js';
import { slidesBrief, slidesFrom } from '../communication/slides.js';
import { runSpaceAnalysis } from './space-analysis.js';
import { type Gathered, gatherWithScript, readOnlyCapabilities, scriptRecord } from './code-mode.js';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { discussionEvidence, draftIssues } from '../development/development.js';
import { checkoutBranch } from '../development/git.js';
import { openBacklogs, remoteGithub, scheduledGithubContext } from '../development/github.js';
import { analysisLessons, analysisProposals, discussionIssues, limitAnalysisProposals, runAnalysis, runDiscussion, scheduledSnapshot } from './runner.js';

export function createAnalysisRuns({ startTask, notify, getState, commit, belongs, now, memory, missionDir, intakeDir, scopedRepos, drainQueue, nextQueueOrder, memoryContext, addJournal, addLessons, capabilitiesFor, dispatchObjective }: Pick<Services, 'startTask' | 'notify' | 'getState' | 'commit' | 'belongs' | 'now' | 'memory' | 'missionDir' | 'intakeDir' | 'scopedRepos' | 'drainQueue' | 'nextQueueOrder' | 'memoryContext' | 'addJournal' | 'addLessons' | 'capabilitiesFor' | 'dispatchObjective'>) {
  function analysisRepos(project: Project, agent: Agent) {
    const repos = scopedRepos(project, agent);
    if (!project.sample && !repos.length) throw new Error('Associe au moins un dépôt Git local accessible à cet agent.');
    if (!project.sample && repos.length > 12) throw new Error('Sélectionne au maximum 12 dépôts pour cet agent.');
    return repos;
  }
  function launch(project: Project, agent: Agent, title: string, instructions: string, schedule?: Schedule | null, slot?: string | null, source?: InboxEntry | null, modelOverride?: string | null, objective?: Record<string, any> | null, auditRepo?: string | null, discussion?: { id?: string; repo?: string } | null, requestedModule?: ProjectModule) {
    if (source?.confidential) throw new Error('Prépare une correction locale depuis ce constat confidentiel.');
    const module = workContext(project, objective || auditRepo || discussion?.repo ? 'dev' : requestedModule ?? schedule?.module ?? source?.module);
    if (module === 'dev' && !objective && !auditRepo && !discussion) analysisRepos(project, agent);
    const id = randomUUID();
    commit(next => {
      if (schedule && slot !== undefined) next.schedules.find(item => item.id === schedule.id)!.lastSlot = slot;
      next.runs.unshift({
        id, project: project.id, module, agent: agent.id, title, order: nextQueueOrder(next),
        model: modelOverride || schedule?.model || agent.model || '', cli: agent.cli, date: now(),
        trigger: slot === 'available' ? 'À la disponibilité' : slot !== undefined && slot !== null ? 'Planifié' : 'Manuel',
        status: 'queued', instructions, objective, auditRepo, sourceId: source?.id, scheduleId: schedule?.id,
        externalSecurity: agent.externalSecurity === true && (!schedule || schedule.externalSecurity === true),
        manualScheduleRun: Boolean(schedule && slot === undefined) || undefined,
        discussion: discussion && { ...discussion, id: discussion.id || id },
      });
    });
    drainQueue();
    return id;
  }
  const discussionTurns = (project: string, id: string) => getState().runs.filter(run => run.project === project && run.discussion?.id === id);
  function discussionMessages(turns: Run[]) {
    const context = turns.length > 4 ? [...turns.slice(0, 3), turns.at(-1)] : [...turns];
    const shown = turns.find(turn => turn.discussion.deck);
    return context.reverse().flatMap(turn => [
      { role: 'user', text: turn!.instructions },
      ...(turn!.discussion.reply ? [{ role: 'assistant', text: (turn!.discussion.reply.slice(0, 4500) + (turn!.discussion.issues || []).map((issue: IssueDraft) =>
        '\n[Issue « ' + issue.title + ' » : ' + (({ done: 'publiée ' + issue.url, dismissed: 'écartée', failed: 'non publiée' } as Record<string, string>)[issue.status!] || 'en attente de publication') + ']').join('')) +
        (turn === shown ? '\n[Slides affichées : ' + JSON.stringify(turn!.discussion.deck) + ']' : '') }] : []),
    ]);
  }
  function pendingProposals(project: string, agent: string) {
    return getState().inbox.filter(item => item.project === project && item.agent === agent && item.status === 'pending' && !item.confidential)
      .reduce((total, item) => {
        const proposals = analysisProposals(item.text);
        if (!proposals.length) return total + 1;
        const decided = new Set((item.issueDrafts || []).filter(draft => draft.status && draft.status !== 'pending').map(draft => draft.number));
        return total + proposals.filter(proposal => !decided.has(proposal.number)).length;
      }, 0);
  }
  // Outside Dev, a discussion reads the mail, the calendar and the memory like a mission does: the agent writes a
  // script for the last message, run in the sandbox on a read-only API, and answers from its result. A failure
  // never stops the answer: the agent is told what it could not read, and why.
  async function discussionData(project: Project, agent: Agent, selected: Agent, module: WorkContext, messages: MessageTurn[]) {
    const capabilities = readOnlyCapabilities(capabilitiesFor(project.id, agent.id, module));
    const mail = Boolean(capabilities.mail);
    if (!agent.codeMode) return { access: mail ? 'codeModeOff' : 'none' };
    const last = messages.at(-1)?.text || '';
    const earlier = messages.slice(0, -1).slice(-6).map(({ role, text }) => (role === 'user' ? 'Personne : ' : 'Agent : ') + text.slice(0, 600)).join('\n');
    try {
      const gathered = await gatherWithScript({ agent: selected, capabilities,
        task: { title: 'Discussion', brief: 'Rassemble les données utiles pour répondre au dernier message de la personne : ' + last + (earlier ? '\n\nDébut du fil :\n' + earlier : '') },
        context: { module, project: project.name, description: project.description, discussion: true } });
      return { access: !mail ? 'none' : gathered.skipped ? 'skipped' : 'read', script: scriptRecord(gathered), scriptResult: 'text' in gathered ? gathered.text : undefined };
    } catch (caught) {
      const error = asError(caught);
      const unavailable = /^Code mode (indisponible|est désactivé)|LOCAL_AI_TEAM_SANDBOX=off/.test(error.message);
      return { access: mail ? 'failed' : 'none', failure: error.message,
        script: error.script || (unavailable ? { attempts: 0, skipped: true, unavailable: error.message } : { code: '', attempts: 0, error: error.message }),
      };
    }
  }

  // Turns the ```issue blocks of a Dev discussion reply into drafts shown in the thread: the person publishes
  // each one on GitHub from the discussion, or sets it aside. The reply keeps only the text.
  async function discussionIssueDrafts(answer: string, issueRepos: Repo[], fallbackRepo: Repo | undefined) {
    const { text, issues } = discussionIssues(answer);
    const drafts = [];
    for (const issue of issues) {
      const repo = issueRepos.find(item => item.id === issue.repo) || (!issue.repo || issue.repo === fallbackRepo?.name ? fallbackRepo : undefined);
      const draft = { id: randomUUID(), repo: repo?.id || '', title: issue.title, text: issue.text, date: now(), status: 'draft' };
      try {
        if (!repo) throw new Error('Dépôt « ' + (issue.repo || 'non précisé') + ' » inaccessible à cet agent.');
        Object.assign(draft, { origin: await remoteGithub(repo) });
      } catch (error) {
        Object.assign(draft, { status: 'failed', error: errorMessage(error).slice(0, 300) });
      }
      drafts.push(draft);
    }
    return { reply: issues.length ? text || 'Voici l’issue préparée.' : answer, drafts };
  }

  /** Slides written by a Communication agent, with the visual identity of the project. */
  async function withSlides({ project, agent, title, answer, request, source, urls, previous = undefined }: { project: Project; agent: Agent; title: string; answer: string; request: string; source: string; urls: string[]; previous?: Deck }) {
    const { text, deck } = await slidesFrom({ answer, source, agent, project, title, request, previous });
    if (deck) await ensureBrand({ project, agent, commit, urls });
    return { text, deck };
  }

  async function executeRun(run: Run) {
    const { id, title, instructions } = run;
    const temporaryBases: string[] = [];
    try {
      const project = getState().projects.find(item => item.id === run.project);
      const agent = belongs(getState().agents, run.agent, run.project);
      if (!project || !agent) throw new Error('Le projet ou l’agent de la mission est introuvable.');
      const module = workContext(project, run.module ?? 'dev');
      const dev = module === 'dev';
      const repoId = run.objective?.repo || run.auditRepo || run.discussion?.repo;
      const repos = repoId ? scopedRepos(project, agent).filter(repo => repo.id === repoId) : !dev || run.discussion ? [] : analysisRepos(project, agent);
      if (!repos.length && repoId) throw new Error('Ce dépôt est inaccessible à l’agent.');
      const selected = { ...agent, model: run.model };
      const security = dev && (agent.security || /^s[eé]curit[eé]$/i.test(agent.role!));
      const externalSecurity = security && agent.externalSecurity === true && run.externalSecurity === true;
      if (security && ((!externalSecurity && selected.cli !== 'ollama') || run.discussion || run.objective)) {
        throw new Error('Le rôle Sécurité est réservé aux analyses. En mode strict, utilise Ollama ou reconfigure la planification.');
      }
      const schedule = belongs(getState().schedules, run.scheduleId, run.project);
      const useDelta = Boolean(dev && schedule && !project.sample);
      const scheduled = Boolean(schedule && !project.sample) && !security && (schedule!.proposalMode ?? /^(product manager|pm)$/i.test(agent.role!));
      const remaining = () => scheduled ? Math.max(0, (schedule!.pendingLimit ?? 9) - pendingProposals(project.id, agent.id)) : 3;
      const proposalLimit = Math.min(schedule?.proposalLimit ?? 3, remaining());
      commit(next => {
        Object.assign(next.runs.find(item => item.id === id)!, { status: 'running', error: null, waiting: null, cli: selected.cli, startedAt: now() });
        const schedule = belongs(next.schedules, run.scheduleId, run.project);
        if (schedule?.day === 'available' && !run.manualScheduleRun) schedule.active = false;
      });
      if (scheduled && !proposalLimit) {
        commit(next => Object.assign(belongs(next.runs, id, run.project)!, { status: 'done',
          skipped: 'Plafond des propositions en attente atteint.' }));
        return;
      }
      if (run.discussion) {
        const turns = discussionTurns(project.id, run.discussion.id).filter(turn => turn.status === 'done' || turn.id === id);
        const messages = discussionMessages(turns);
        const evidence = repos[0] ? await discussionEvidence(repos[0], selected, messages) : undefined;
        const memory = await memoryContext(project.id, instructions, repos, evidence?.fichiers.map(file => file.path), false, [agent]);
        const { access, script, scriptResult, failure } = !dev && !project.sample ? await discussionData(project, agent, selected, module, messages) : {};
        const issueRepos = dev && !project.sample ? scopedRepos(project, agent).filter(repo => repo.path) : [];
        // The product manager presents the project too; the other Dev agents keep to the code.
        const presents = !project.sample && (module === 'communication' || (dev && /^(product manager|pm)$/i.test(agent.role?.trim() ?? '')));
        const answer = await runDiscussion({ agent: selected, project, memory, messages, evidence, module, access, scriptResult, failure,
          repos: issueRepos.map(repo => ({ id: repo.id, name: repo.name })), guide: presents ? slidesBrief(project) : '' });
        const slides: Partial<Awaited<ReturnType<typeof withSlides>>> = !presents ? {} : await withSlides({ project, agent: selected, title, answer, request: instructions,
          source: JSON.stringify([project.name, project.description, messages, memory, scriptResult, evidence]), previous: turns.find(turn => turn.discussion.deck)?.discussion.deck,
          urls: messages.filter(message => message.role === 'user').map(message => message.text) });
        const { reply, drafts } = issueRepos.length
          ? await discussionIssueDrafts(slides.text ?? answer, issueRepos, repos[0] || (issueRepos.length === 1 ? issueRepos[0] : undefined))
          : { reply: slides.text ?? answer, drafts: [] };
        commit(next => {
          const current = belongs(next.runs, id, project.id)!;
          current.status = 'done';
          current.discussion.reply = reply;
          if (drafts.length) current.discussion.issues = drafts;
          if (slides.deck) current.discussion.deck = slides.deck;
          current.memoryUsed = memory.trace;
          if (script) current.script = script;
        });
        return;
      }
      const memory = await memoryContext(project.id, [title, instructions].join(' '), repos, [], false, [agent]);
      if (run.objective) commit(next => { next.runs.find(item => item.id === id)!.objective.lessons = memory.leçons; });
      const prior = !allowed(agent, 'inbox') ? [] : getState().inbox.filter(item => item.project === project.id && !item.confidential).sort((a, b) => Number(b.status === 'dismissed') - Number(a.status === 'dismissed')).slice(0, 12).flatMap(({ title, status, reason, issueDrafts }) =>
        [{ title, status, reason }, ...(issueDrafts || []).filter(draft => draft.status && draft.status !== 'pending')
          .map(({ title, status, reason }) => ({ title, status, reason }))]);
      const source = allowed(agent, 'inbox') && belongs(getState().inbox, run.sourceId, project.id);
      const brief = [instructions, run.objective?.criterion && 'Critère de réussite : ' + run.objective.criterion,
        run.objective?.verification && 'Dernière vérification et résultat constaté : ' + run.objective.verification,
        source ? 'Proposition à étudier : ' + source.text.slice(0, 8000) : ''].filter(Boolean).join('\n\n');
      const backlog = dev && !project.sample && !security && selected.githubBacklog ? await openBacklogs(repos) : undefined;
      const planningRepos: Repository[] = [];
      for (const repo of repos) {
        const base = run.objective?.criterion && !project.sample ? await checkoutBranch(repo, intakeDir) : repo;
        if (base.path !== repo.path) temporaryBases.push(base.path);
        planningRepos.push(base);
      }
      const cursor = schedule?.analysisCursor || (security ? agent.securityCursor : null) || {};
      const evidenceDate = now();
      const evidence = dev && !project.sample && (useDelta || security) ? await Promise.all(planningRepos.map(async repo =>
        scheduledSnapshot(repo, cursor[repo.id]?.sha, await scheduledGithubContext(repo, cursor[repo.id]?.date, security), security))) : undefined;
      const projects = module === 'assistant' ? getState().projects
        .filter(project => !project.sample && !isAssistant(project)).slice(0, 40)
        .map(({ name, description }) => ({ name, description })) : undefined;
      const activity = allowed(agent, 'journal') && allowed(agent, 'github') && module === 'communication' ? {
        repositories: getState().repos.filter(repo => repo.project === project.id).map(({ name }) => name),
        deliveries: getState().tasks.filter(task => task.project === project.id && !task.confidential && task.publication?.state === 'done')
          .slice(0, 20).map(task => ({ title: task.title, status: task.status, date: task.date, merged: Boolean(isMerged(task)) })),
      } : undefined;
      let files: object[] | undefined;
      // Code mode: outside Dev, an agent that opts in reads the API through a script and receives only its result.
      let gathered: Gathered | { unavailable: string } | undefined;
      if (!dev && !project.sample && agent.codeMode) {
        const capabilities = capabilitiesFor(project.id, agent.id, module);
        try {
          gathered = await gatherWithScript({ agent: selected, task: { title, brief }, context: { module, project: project.name, description: project.description }, capabilities });
        } catch (caught) {
          const error = asError(caught);
          if (error.script) commit(next => { belongs(next.runs, id, run.project)!.script = error.script; });
          // Without a sandbox, an agent that has no mail to read works as before; mail is only reachable by script.
          if (!/^Code mode (indisponible|est désactivé)|LOCAL_AI_TEAM_SANDBOX=off/.test(error.message) || capabilities.mail) throw error;
          gathered = { unavailable: error.message };
        }
        commit(next => { belongs(next.runs, id, run.project)!.script = 'unavailable' in gathered! ? { attempts: 0, skipped: true, unavailable: gathered.unavailable } : scriptRecord(gathered!); });
      }
      const scriptResult = gathered && 'text' in gathered ? gathered.text : undefined;
      const guide = module === 'communication' && !project.sample ? slidesBrief(project) : '';
      const answer = project.sample
        ? await new Promise<string>(resolveText => setTimeout(() => resolveText('Exemple · Dans une mission réelle, ' + agent.name + ' synthétise ici ses observations, les fichiers examinés et les prochaines actions proposées.\n\nAjoute un projet et des dépôts Git locaux pour lancer une analyse réelle.'), 650))
        : !dev ? await runSpaceAnalysis({ project, agent: selected, module, title, brief, memory, prior, scheduled, proposalLimit, guide,
          ...(scriptResult === undefined ? { activity, projects } : { scriptResult }) })
        : await runAnalysis({ project, agent: selected, repos: planningRepos, title, instructions: brief, prior, memory,
          objective: run.objective, backlog, evidence, scheduled, security, delta: useDelta, proposalLimit, onCoverage: coverage => { files = coverage; } });
      const { text: rawText, deck } = guide ? await withSlides({ project, agent: selected, title, answer, request: title + '\n' + brief,
        source: JSON.stringify([project.name, project.description, title, brief, memory, scriptResult, activity]), urls: [brief] }) : { text: answer, deck: undefined };
      const updates = security && evidence && schedule?.updatePolicy && schedule.agent === agent.id
        ? await planUpdates({ repos, evidence, schedule, externalSecurity, project, getState, startTask }) : '';
      const text = scheduled ? limitAnalysisProposals(rawText, Math.min(proposalLimit, remaining())) :
        updates ? rawText + '\n\n## Mises à jour Dependabot\n' + updates : rawText;
      writeFileSync(join(missionDir, id + '.md'), '# ' + title + '\n\n' + text + '\n', { mode: 0o600 });
      let issueError: string | undefined;
      const issueDrafts: IssueDraft[] = [];
      if (dev && !project.sample && !security && !run.objective && !run.auditRepo && selected.createIssues && (!scheduled || analysisProposals(text).length)) {
        try {
          const prepared = await prepareIssueDrafts(selected, repos, text, title, backlog, proposalLimit);
          issueDrafts.push(...prepared.drafts);
          issueError = prepared.error;
        } catch (error) {
          issueError = errorMessage(error).slice(0, 300);
        }
      }
      commit(next => {
        const current = belongs(next.runs, id, run.project)!;
        current.status = 'done';
        current.memoryUsed = memory.trace;
        current.files = files;
        const acceptedLimit = scheduled ? Math.min(proposalLimit, remaining()) : proposalLimit;
        const finalText = scheduled ? limitAnalysisProposals(text, acceptedLimit) : text;
        const finalProposals = scheduled ? analysisProposals(finalText) : [];
        const latestSchedule = belongs(next.schedules, run.scheduleId, run.project);
        if (evidence && (!scheduled || acceptedLimit >= analysisProposals(rawText).slice(0, proposalLimit).length)) {
          const nextCursor = Object.fromEntries(planningRepos.map((repo, index) => {
            const github = evidence[index].github;
            const date = github?.issues?.items && github?.pulls?.items ? evidenceDate : cursor[repo.id]?.date;
            return [repo.id, { sha: evidence[index].sha, date }];
          }));
          if (latestSchedule?.agent === agent.id) latestSchedule.analysisCursor = nextCursor;
          else if (security) belongs(next.agents, agent.id, project.id)!.securityCursor = nextCursor;
        }
        if (scheduled && !finalProposals.length) current.skipped = 'Aucune nouvelle proposition à mettre en attente.';
        const result = pendingItem(project.id, agent.id, now(), module, 'analysis', { title, text: finalText });
        if (run.objective) {
          const goal = next.runs.find(item => item.id === id)!.objective;
          goal.plan = text.replace(/^QUESTION\s*:\s*.+$/im, '').trim().slice(0, 6000) || run.instructions;
          goal.question = /^QUESTION\s*:\s*(.+)$/im.exec(text)?.[1] || '';
        } else if (!scheduled || finalProposals.length) next.inbox.unshift({ ...result, run: id, ...(deck ? { deck } : {}), repoIds: repos.map(repo => repo.id), confidential: security || undefined, externalSecurity,
          issueDrafts: scheduled ? issueDrafts.filter(draft => finalProposals.some(proposal => proposal.number === draft.number)).slice(0, acceptedLimit) : issueDrafts,
          issueError });
        const question = run.objective && next.runs.find(item => item.id === id)!.objective.question;
        if (question) notify({ project: project.name, title: 'Arbitrage attendu · ' + title, detail: question, path: 'objectif/' + project.id + '/' + id });
        else if (security && (!scheduled || finalProposals.length)) notify({ project: project.name, title: 'Rapport de sécurité dans la boîte de réception', path: 'inbox/' + project.id + '/' + result.id });
        if (!security) addJournal(next, project.id, { kind: 'analysis', agent: agent.id, title: '« ' + title + ' » rendue par ' + agent.name,
          attention: !run.objective && (!scheduled || finalProposals.length > 0), path: 'inbox/' + project.id + '/' + result.id,
          detail: issueDrafts.length ? issueDrafts.length + ' proposition(s) d’issue' : issueError, repo: repos.length === 1 ? repos[0].id : undefined });
        if (!security && allowed(agent, 'memory')) addLessons(next, project.id, analysisLessons(text), { agent: agent.id, origin: title, repo: repos.length === 1 ? repos[0].id : undefined });
      });
      if (run.objective?.mode === 'draft' && !getState().runs.find(item => item.id === id)!.objective.question) {
        dispatchObjective(project, getState().runs.find(item => item.id === id)!);
      }
    } catch (caught) {
      const error = asError(caught);
      const waiting = error.quota || error.daily;
      commit(next => Object.assign(next.runs.find(item => item.id === id)!, waiting ?
        { status: 'queued', error: null, waiting } : { status: 'failed', error: error.message }));
    } finally {
      await Promise.all(temporaryBases.map(path => rm(path, { recursive: true, force: true }).catch(() => {})));
    }
  }
  async function prepareIssueDrafts(agent: Agent, repos: Repo[], text: string, title: string, backlog: Backlog[] | undefined, limit = 3) {
    const remotes = (await Promise.all(repos.map(async repo => ({ ...repo, origin: await remoteGithub(repo).catch(() => '') })))).filter(repo => repo.origin);
    if (!remotes.length) throw new Error('Associe un dépôt GitHub pour préparer des issues.');
    const open = backlog || await openBacklogs(remotes);
    const proposals = analysisProposals(text).slice(0, limit);
    if (proposals.length) {
      const drafts = [];
      const unresolved = [];
      for (const proposal of proposals) {
        const targets = proposal.repo ? remotes.filter(repo => [repo.name, repo.origin].includes(proposal.repo!)) : remotes;
        if (targets.length !== 1) {
          unresolved.push(proposal.number);
          continue;
        }
        const [repo] = targets;
        const draft = issueDraft(repo, repo.origin, proposal);
        const existing = open.find(item => item.repo?.toLowerCase() === repo.origin.toLowerCase())?.issues
          ?.find(issue => issue.title?.trim().toLowerCase() === proposal.title.toLowerCase() && Number.isSafeInteger(issue.number));
        if (existing) Object.assign(draft, { state: 'done', url: 'https://github.com/' + repo.origin + '/issues/' + existing.number, existing: true });
        drafts.push(draft);
      }
      return { drafts, error: unresolved.length ? 'Dépôt GitHub à sélectionner pour les propositions ' + unresolved.join(', ') + '.' : undefined };
    }
    const drafts = await draftIssues(agent, { title, analysis: text, repos: remotes, backlog: open });
    return { drafts: drafts.slice(0, limit).filter((draft: { repo: string; title: string }) => {
      const repo = remotes.find(item => item.id === draft.repo)!;
      const existing = open.find(item => item.repo?.toLowerCase() === repo.origin.toLowerCase())?.issues;
      return !existing?.some(issue => String(issue.title).toLowerCase() === draft.title.toLowerCase());
    }).map((draft: { repo: string; title: string; body: string }) => {
      const repo = remotes.find(item => item.id === draft.repo)!;
      return issueDraft(repo, repo.origin, draft);
    }) };
  }
  function issueDraft(repo: Pick<Repo, 'id'>, origin: string, { number, title, body }: { number?: string; title: string; body: string }) {
    return { id: randomUUID(), repo: repo.id, origin, number, title, text: body, date: now() };
  }
  function recoverableProposals(source: InboxEntry | null | undefined) {
    if (source?.confidential) return [];
    if (!source?.createdIssues?.length && !source?.issueError) return [];
    const drafts = source.issueDrafts || [];
    const issues = source.createdIssues || [];
    const proposals = analysisProposals(source.text);
    if (drafts.length + issues.length >= proposals.length) return [];
    const titles = new Set([...drafts, ...issues].map(item => item.title?.trim().toLowerCase()));
    return proposals.filter(proposal => !titles.has(proposal.title.toLowerCase()) && !drafts.some(draft => draft.number === proposal.number));
  }

  return { launch, discussionTurns, discussionMessages, executeRun, issueDraft, recoverableProposals };
}
