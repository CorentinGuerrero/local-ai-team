import { firstVisit, otherPage, overview, sidebar, topbar } from './dashboard.js';
import { area, detail, discussionRepoField, discussionTeamFields, field, loadPullRequests, modelField, modelOptions, openForm, select, show, toggleManualPullNumber } from './forms.js';
import { memoryPage } from './memory-view.js';
import { detailRoute, discussionDrafts, discussionPage, objectivePage, taskDetail } from './missions.js';
import { api, byId, dialog, esc, heading, icon, isPreview, items, jobAgent, pages, paint, pageGroups, workspaceRoute, workspaceById, hasDev, responseBody, roleScripts, route, testScripts, toast, view } from './ui.js';

const projectKey = 'local-ai-team-project';

let resourceRequest;
function renderResource(path, params, display) {
  const request = new AbortController();
  resourceRequest = request;
  const app = byId('app');
  // A refresh keeps the current page on screen until the new version is ready, then morphs it.
  const morph = view.morph;
  if (!morph) app.innerHTML = '<p class="loading">Chargement…</p>';
  const write = html => {
    const previous = view.morph;
    view.morph = morph;
    try { paint(app, html); } finally { view.morph = previous; }
  };
  fetch(path + '?' + new URLSearchParams(params), { signal: request.signal }).then(responseBody).then(resource => {
    if (resourceRequest === request) write(display(resource));
  }).catch(error => {
    if (resourceRequest === request && error.name !== 'AbortError') write('<p class="loading">' + esc(error.message) + '</p>');
  });
}

function render() {
  resourceRequest?.abort();
  resourceRequest = null;
  if (!pageGroups().some(([, entries]) => entries.some(([key]) => key === view.page))) view.page = 'overview';
  sidebar();
  if (!view.project) {
    paint(byId('topbar'), '<div class="breadcrumbs"><button data-action="menu" class="icon-btn mobile-menu" aria-label="Ouvrir la navigation" aria-expanded="' + view.menuOpen + '">' + icon('menu') + '</button><strong>Projets</strong></div>');
    paint(byId('app'), firstVisit());
    document.title = 'Local AI Team';
    return;
  }
  topbar();
  const [kind, projectId, detailId] = location.hash.slice(1).split('/');
  if (kind === 'discussion' || (hasDev() && ['objectif', 'mission'].includes(kind))) {
    const item = projectId === view.project.id && items(kind === 'mission' ? 'tasks' : 'runs').find(row => row.id === detailId);
    if (kind === 'mission' && item && !isPreview) renderResource('/api/task', { project: view.project.id, id: item.id }, taskDetail);
    else paint(byId('app'), kind === 'mission' && item ? taskDetail(item) : item?.objective ? objectivePage(item)
      : kind === 'discussion' && item?.discussion?.id === detailId ? discussionPage(item) : heading('Élément introuvable', 'Vérifie le projet et le lien.'));
    document.title = (item?.title || 'Introuvable') + ' · Local AI Team';
    return;
  }
  if (view.page === 'memory' && !isPreview) renderResource('/api/memory', { project: view.project.id }, ({ notes }) => memoryPage(notes));
  else paint(byId('app'), view.page === 'overview' ? overview() : otherPage(view.state.memories?.[view.project.id] || ''));
  document.title = (pages.find(item => item[0] === view.page)?.[2] || 'Local AI Team') + ' · ' + view.project.name;
}
function syncProject() {
  const [kind, routeProject] = location.hash.slice(1).split('/');
  const linked = ['objectif', 'mission', 'discussion', 'inbox'].includes(kind) && workspaceById(routeProject);
  if (linked && linked.type !== 'assistant') localStorage.setItem(projectKey, linked.id);
  const previous = localStorage.getItem(projectKey) || localStorage.getItem('atelier-project');
  view.project = linked || (kind === 'assistant' ? view.state.assistant :
    view.state.projects.find(item => item.id === previous) || view.state.projects[0]);
}
function openLinkedProposal() {
  const [kind, project, id] = location.hash.slice(1).split('/');
  if (kind === 'inbox' && project === view.project?.id && id) detail('proposal', id);
}
function showWorkspace() {
  history.replaceState(null, '', '#overview');
  navigate();
}
async function refresh() {
  view.state = await api();
  syncProject();
  render();
}
let locked = false;
function showLogin() {
  if (locked) return;
  locked = true;
  resourceRequest?.abort();
  resourceRequest = null;
  // Nothing read during the previous session stays on screen.
  view.state = null;
  view.project = null;
  if (dialog.open) dialog.close();
  dialog.innerHTML = '';
  byId('sidebar').innerHTML = '';
  byId('topbar').innerHTML = '';
  byId('app').innerHTML = '<form id="login-form" class="panel login" method="post">' + heading('Local AI Team', 'Saisis le mot de passe du serveur.') +
    '<label for="login-password">Mot de passe</label><input id="login-password" name="password" type="password" autocomplete="current-password" required>' +
    '<p class="form-error" role="alert" hidden></p><button class="btn primary" type="submit">Se connecter</button></form>';
  document.title = 'Connexion · Local AI Team';
  byId('login-password').focus();
}
document.addEventListener('session-required', showLogin);
async function sessionRequest(path, payload) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!response.ok) throw new Error((await response.json()).error || 'Action impossible.');
  location.reload();
}
document.addEventListener('submit', async event => {
  if (event.target.id !== 'login-form') return;
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('button[type="submit"]');
  const errorBox = form.querySelector('.form-error');
  submit.disabled = true;
  errorBox.hidden = true;
  try {
    await sessionRequest('/api/login', { password: form.elements.password.value });
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
    submit.disabled = false;
  }
});
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id } = target.dataset;
  try {
    if (['draft-saved', 'draft-launch', 'draft-pending'].includes(action)) {
      const proposalId = target.closest('[data-proposal]').dataset.proposal;
      target.disabled = true;
      let result;
      try {
        result = await api({ action: 'draftDecision', project: view.project.id, id: proposalId, draft: id, status: action.slice(6) });
      } finally {
        await refresh();
        if (dialog.open) detail('proposal', proposalId);
      }
      if (result?.id) location.hash = detailRoute('mission', result.id);
    }
    else if (action === 'resume-engine') {
      target.disabled = true;
      try {
        await api({ action: 'resumeEngine', engine: id });
        await refresh();
      } finally {
        target.disabled = false;
      }
    }
    else if (action === 'refresh-deliveries') {
      target.disabled = true;
      try {
        await api({ action: 'refreshDeliveries', project: view.project.id });
        await refresh();
      } finally {
        target.disabled = false;
      }
    }
    else if (action === 'post-copy') {
      const post = items('posts').find(item => item.id === id);
      await navigator.clipboard.writeText(post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + post.text));
      toast('Texte copié.');
    }
    else if (['post-keep', 'post-dismiss', 'post-retry', 'post-hook'].includes(action)) {
      target.disabled = true;
      const operation = { 'post-keep': 'postKeep', 'post-dismiss': 'postDismiss', 'post-retry': 'postRetry', 'post-hook': 'postEdit' }[action];
      await api({ action: operation, project: view.project.id, id, ...(action === 'post-hook' ? { hook: target.dataset.hook } : {}) });
      await refresh();
      if (action !== 'post-hook') toast({ postKeep: 'Brouillon gardé : il rejoint les exemples de voix.', postDismiss: 'Brouillon écarté.', postRetry: 'Rédaction relancée.' }[operation]);
    }
    else if (action === 'task-announce') {
      target.disabled = true;
      const result = await api({ action: 'taskAnnounce', project: view.project.id, id, announce: target.dataset.announce });
      await refresh();
      if (dialog.open) location.hash = detailRoute('mission', id);
      toast(target.dataset.announce === 'off' ? 'Mission retirée des annonces.' : result.drafts ? 'PR fusionnée : un post et une note de version sont en rédaction.' : 'Mission à annoncer : les brouillons seront préparés quand sa PR sera fusionnée.');
    }
    else if (action === 'google-connect') {
      target.disabled = true;
      const { url } = await api({ action: 'googleConnect', project: view.project.id });
      location.assign(url);
    }
    else if (action === 'google-disconnect') {
      target.disabled = true;
      const { revoked } = await api({ action: 'googleDisconnect', project: view.project.id, account: id });
      await refresh();
      toast(revoked ? 'Compte déconnecté, accès révoqué.' : 'Compte déconnecté. Vérifie la révocation dans ton compte Google.');
    }
    else if (action === 'mail-mark') {
      target.disabled = true;
      await api({ action: 'mailMark', project: view.project.id, message: id, [target.dataset.op]: target.dataset.value });
      await refresh();
    }
    else if (action === 'close') dialog.close();
    else if (action === 'logout') await sessionRequest('/api/logout', {});
    else if (action === 'browse-folder') {
      target.disabled = true;
      try {
        const result = await api({ action: 'chooseFolder' });
        if (result.path && dialog.open) target.form.elements.sourcePath.value = result.path;
      } finally {
        target.disabled = false;
      }
    }
    else if (action === 'apply-agent-template' || action === 'apply-test-template') {
      const form = target.form;
      if (action === 'apply-agent-template') {
        const preset = roleScripts[form.elements.roleTemplate.value];
        if (!preset) return;
        form.elements.role.value = preset.role;
        form.elements.instructions.value = preset.script;
        form.elements.instructions.focus();
      } else {
        const preset = testScripts[form.elements.testTemplate.value];
        if (!preset) return;
        form.elements.image.value = preset.image;
        form.elements.command.value = preset.command;
        form.elements.command.focus();
      }
    } else if (['workflow-now', 'workflow-pause', 'workflow-retry'].includes(action)) {
      target.disabled = true;
      const operation = { 'workflow-now': 'autonomyNow', 'workflow-pause': 'autonomyPause', 'workflow-retry': 'autonomyRetry' }[action];
      await api({ action: operation, id, project: view.project.id });
      await refresh();
      if (action === 'workflow-retry') location.hash = detailRoute('mission', id);
      toast(action === 'workflow-pause' ? 'Workflow mis à jour.' : 'Vérification terminée.');
    }
    else if (action === 'menu') {
      view.menuOpen = !view.menuOpen;
      byId('sidebar').classList.toggle('open', view.menuOpen);
      target.setAttribute('aria-expanded', view.menuOpen);
    } else if (action === 'filter') {
      view.filter = id;
      render();
      document.querySelector('[data-action="filter"][aria-pressed="true"]')?.focus();
    } else if (action === 'proposal' || action === 'run-detail') detail(action, id);
    else if (action === 'first-audit') {
      const agents = items('agents').filter(member => !member.repoIds || member.repoIds.includes(id));
      if (!agents.length) {
        show('Associer un agent au dépôt', 'Configure un agent ayant accès à ce dépôt.', route('agents', 'Configurer les agents'));
        return;
      }
      const suggestion = await api({ action: 'auditSuggestion', project: view.project.id, repo: id });
      const pm = agents.find(member => /product manager/i.test(member.role)) || agents[0];
      show('Examiner le démarrage du dépôt', 'Cette analyse produit une proposition en lecture seule.',
        field('title', 'Mission', suggestion.title) + area('instructions', 'Brief', suggestion.instructions) +
        select('agent', 'Agent', agents.map(member => [member.id, member.name + ' · ' + member.role]), pm.id),
        { action: 'audit', repo: id, submit: 'Lancer l’analyse' });
    }
    else if (action === 'load-models') await loadTeamModels();
    else if (action === 'retry-analysis') {
      await api({ action: 'retryAnalysis', project: view.project.id, id });
      dialog.close();
      await refresh();
      toast('Analyse remise en file.');
    }
    else if (action === 'task-detail') location.hash = detailRoute('mission', id);
    else if (action === 'goal-retry' || action === 'goal-retry-criterion') {
      target.disabled = true;
      await api({ action: action === 'goal-retry' ? 'objectiveRetry' : 'objectiveRetryCriterion', project: view.project.id, id });
      await refresh();
    } else if (action === 'diagnostics') {
      const { results } = await api({ action: 'diagnostics', project: view.project.id });
      show('Diagnostic local', 'Outils disponibles sur cette machine.', '<div class="result">' + esc(results.join('\n')) + '</div>');
    }
    else if (action === 'task-address-review' || action === 'task-request-review') {
      target.disabled = true;
      await api({ action: action === 'task-address-review' ? 'taskAddressReview' : 'taskRequestReview', id, project: view.project.id });
      await refresh();
      toast(action === 'task-address-review' ? 'Remarques envoyées au développeur. Sa correction arrivera sur la PR.' : 'Revue redemandée au tech lead. Elle sera publiée sur la PR.');
    }
    else if (action === 'schedule-now' || action === 'task-retry') {
      target.disabled = true;
      const result = await api({ action: action === 'schedule-now' ? 'scheduleNow' : 'taskRetry', id, project: view.project.id });
      if (dialog.open) dialog.close();
      await refresh();
      if (action === 'schedule-now') location.hash = workspaceRoute('activity');
      toast(missionToast(result.id, action === 'schedule-now' ? 'runs' : 'tasks'));
    }
    else if (action === 'lesson-accept' || action === 'lesson-dismiss') {
      target.disabled = true;
      const draft = byId('memory-text')?.value;
      await api({ action: 'lesson', status: action === 'lesson-accept' ? 'accepted' : 'dismissed', id, project: view.project.id });
      await refresh();
      if (draft !== undefined && byId('memory-text')) byId('memory-text').value = draft;
      toast(action === 'lesson-accept' ? 'Leçon ajoutée à la mémoire.' : 'Leçon écartée.');
    }
    else if (action === 'lesson-restore') {
      target.disabled = true;
      const draft = byId('memory-text')?.value;
      await api({ action: 'lessonRestore', id, project: view.project.id });
      await refresh();
      if (draft !== undefined && byId('memory-text')) byId('memory-text').value = draft;
      toast('Leçon rétablie. Elle attend ta validation.');
    }
    else if (action === 'lesson-confirm' || action === 'lesson-review') {
      target.disabled = true;
      const draft = byId('memory-text')?.value;
      await api({ action: action === 'lesson-confirm' ? 'lessonConfirm' : 'lessonReview', id, project: view.project.id });
      await refresh();
      if (draft !== undefined && byId('memory-text')) byId('memory-text').value = draft;
      toast(action === 'lesson-confirm' ? 'Leçon confirmée.' : 'Leçons comparées à l’historique des dépôts.');
    }
    else if (action === 'accept' || action === 'toggle') {
      target.disabled = true;
      await api({ action: action === 'accept' ? 'decision' : action, status: 'accepted', id, project: view.project.id });
      if (action === 'accept') dialog.close();
      await refresh();
      if (action === 'toggle') [...document.querySelectorAll('[data-action="toggle"]')].find(item => item.dataset.id === id)?.focus();
      toast(action === 'accept' ? 'Proposition retenue.' : 'Planification mise à jour.');
    } else openForm(action, id);
  } catch (error) {
    target.disabled = false;
    toast(error.message, true);
  }
});
async function loadTeamModels() {
  const box = byId('team-model');
  if (!box) return;
  box.innerHTML = '<p role="status">Recherche des modèles sur cette machine…</p>';
  const submit = dialog.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const { models } = await api({ project: view.project.id, action: 'ollamaModels' });
    if (!models.length) throw new Error('Installe un modèle avec ollama pull puis recharge la liste.');
    if (!box.isConnected || dialog.querySelector('[name="cli"]').value !== 'ollama') return;
    box.innerHTML = select('model', 'Modèle installé', models.map(name => [name, name]), models[0]);
    submit.disabled = false;
  } catch (error) {
    if (box.isConnected && dialog.querySelector('[name="cli"]').value === 'ollama')
      box.innerHTML = '<p class="form-error">' + esc(error.message) + '</p><button type="button" class="btn secondary" data-action="load-models">Recharger les modèles</button>';
  }
}
async function saveIssueDecision(control) {
  const id = control.closest('[data-proposal]').dataset.proposal;
  const issue = items('inbox').find(item => item.id === id)?.createdIssues?.find(item => item.url === control.dataset.issueUrl);
  if (!issue) return;
  control.disabled = true;
  try {
    const status = control.value;
    await api({ action: 'issueDecision', project: view.project.id, id, url: issue.url, status });
    issue.status = status;
    toast('Décision enregistrée.');
  } catch (error) {
    control.value = issue.status || 'pending';
    toast(error.message, true);
  } finally {
    control.disabled = false;
  }
}
document.addEventListener('change', async event => {
  if (view.activeForm?.action === 'agent' && event.target.name === 'cli') {
    const development = dialog.querySelector('[data-workspace-development]');
    if (development) development.hidden = !['codex', 'claude'].includes(event.target.value);
  }
  if (view.activeForm?.action === 'repoTest' && event.target.form?.id === 'action-form' && event.target.name === 'mode') {
    const local = event.target.value === 'local';
    event.target.form.querySelector('[data-container-test]').hidden = local;
    event.target.form.querySelector('[data-local-test]').hidden = !local;
  }
  if (view.activeForm?.action === 'discussionSend' && event.target.form?.id === 'action-form' && event.target.name === 'agent') {
    byId('discussion-context').innerHTML = discussionRepoField(jobAgent(event.target.value));
  }
  if (view.activeForm?.action === 'discussionDeliver' && event.target.form?.id === 'action-form' && event.target.name === 'repo') {
    byId('discussion-team').innerHTML = discussionTeamFields(event.target.value);
  }
  if (event.target.matches('[data-issue-url]')) {
    void saveIssueDecision(event.target);
    return;
  }
  const pullForm = event.target.form?.querySelector('[data-pull-requests]') && event.target.form;
  if (pullForm && event.target.name === 'repo') void loadPullRequests(pullForm);
  if (pullForm && event.target.name === 'pullRequest') {
    const manual = event.target.value === 'manual';
    toggleManualPullNumber(pullForm, manual);
    if (manual) pullForm.elements.number.focus();
  }
  if (['prepareTeam', 'prepareAssistant'].includes(view.activeForm?.action) && event.target.name === 'cli') {
    if (event.target.value === 'ollama') void loadTeamModels();
    else {
      byId('team-model').innerHTML = modelField('model', 'Modèle facultatif', '', 'cli', event.target.value, false);
      dialog.querySelector('button[type="submit"]').disabled = false;
    }
    return;
  }
  if (event.target.name === 'module-dev') {
    const form = event.target.form;
    const source = form.querySelector('[data-dev-source]');
    if (source) {
      source.hidden = !event.target.checked;
      const hasSource = event.target.checked && !['none', 'new'].includes(form.elements.source.value);
      form.elements.sourcePath.required = hasSource;
      form.elements.githubUrl.required = hasSource && form.elements.source.value === 'github';
    }
    return;
  }
  if (event.target.name === 'source' && view.activeForm?.action === 'repo') {
    const form = event.target.form;
    const created = event.target.value === 'new';
    form.querySelector('[data-new-repo]').hidden = !created;
    form.elements.name.required = !created;
    form.elements.path.required = !created;
    form.querySelector('[name="name"]').placeholder = created ? 'Par défaut, le nom du projet' : 'organisation / dépôt';
    form.querySelector('[name="path"]').closest('label').firstChild.textContent = created ? 'Dossier parent, ~/LocalAITeam par défaut' : 'Chemin local absolu';
    return;
  }
  if (event.target.name === 'source') {
    const form = event.target.form;
    const github = event.target.value === 'github';
    const hasSource = event.target.value !== 'none';
    form.querySelector('[data-github-source]').hidden = !github;
    form.elements.githubUrl.required = github;
    form.querySelector('[data-source-path]').hidden = !hasSource;
    form.elements.sourcePath.required = hasSource;
    const created = event.target.value === 'new';
    form.querySelector('[data-new-source]').hidden = !created;
    // A new repository goes to ~/LocalAITeam unless another parent folder is given.
    form.elements.sourcePath.required = hasSource && !created;
    form.querySelector('[data-source-path] label').firstChild.textContent = github || created ? 'Dossier parent' : 'Chemin du dossier Git';
    form.querySelector('[data-source-hint]').textContent = github
      ? 'Le dépôt sera cloné dans un nouveau sous-dossier portant son nom.'
      : created ? 'Laisse vide pour le créer dans ~/LocalAITeam. Le dossier du dépôt ne doit pas exister.'
        : 'Choisis un dépôt déjà cloné ou saisis son chemin absolu.';
  }
  if (event.target.name === 'day') {
    dialog.querySelector('[data-fixed-time]').hidden = ['available', 'hourly'].includes(event.target.value);
  }
  if (event.target.name === 'issueSource') {
    dialog.querySelector('[data-workflow-label]').hidden = event.target.value === 'unassigned';
  }
  if (event.target.closest('#action-form')) {
    for (const field of dialog.querySelectorAll('.model-field')) {
      if (field.dataset.from !== event.target.name) continue;
      const agent = field.dataset.agent === 'true' ? jobAgent(event.target.value) : null;
      const input = field.querySelector('input');
      input.placeholder = agent?.model || 'Par défaut du CLI';
      input.value = '';
      field.querySelector('datalist').innerHTML = modelOptions(agent?.cli || event.target.value);
    }
  }
  if (event.target.name === 'repoScope') {
    dialog.querySelector('.repo-choices').hidden = event.target.value !== 'selected';
    return;
  }
  if (event.target.dataset.mailProject) {
    try {
      await api({ action: 'mailMark', project: view.project.id, message: event.target.dataset.mailProject, linkProject: event.target.value });
      await refresh();
      toast('Conversation liée au projet.');
    } catch (error) { toast(error.message, true); }
    return;
  }
  if (event.target.id === 'inbox-scope') {
    view.inboxScope = event.target.value;
    render();
    byId('inbox-scope')?.focus();
    return;
  }
  if (event.target.id !== 'project-switch') return;
  if (event.target.value === 'new') {
    event.target.value = view.project?.type === 'assistant' ? '' : view.project?.id || '';
    openForm('project');
  } else {
    localStorage.setItem(projectKey, event.target.value);
    view.filter = 'pending';
    showWorkspace();
    byId('project-switch')?.focus();
  }
});
document.addEventListener('input', event => {
  if (event.target.id === 'discussion-message') discussionDrafts.set(event.target.form.dataset.id, event.target.value);
});
document.addEventListener('submit', async event => {
  const form = event.target;
  if (!['action-form', 'memory-form', 'discussion-form'].includes(form.id)) return;
  event.preventDefault();
  const config = form.id === 'memory-form' ? { action: 'memory' } :
    form.id === 'discussion-form' ? { action: 'discussionSend', id: form.dataset.id } : view.activeForm;
  if (!config) return;
  const submit = form.querySelector('button[type="submit"]');
  const errorBox = form.querySelector('.form-error');
  submit.disabled = true;
  if (errorBox) errorBox.hidden = true;
  try {
    const { pullRequest, ...values } = Object.fromEntries(new FormData(form));
    if (config.kind === 'pull' && pullRequest && pullRequest !== 'manual') values.number = pullRequest;
    if (config.action === 'project') {
      values.modules = ['dev', 'communication'].filter(module => values['module-' + module] === 'on');
      if (!values.modules.includes('dev')) values.source = 'none';
    }
    const result = await api({ ...values, ...config, project: config.targetProject || view.project?.id });
    if (config.action === 'project') {
      localStorage.setItem(projectKey, result.id);
      if (!config.id) {
        history.replaceState(null, '', '#overview');
        view.page = 'overview';
      }
    }
    if (form.id === 'discussion-form' && discussionDrafts.get(config.id) === values.message) discussionDrafts.delete(config.id);
    if (dialog.open) dialog.close();
    await refresh();
    if (config.action === 'objective' || config.action === 'discussionDeliver') location.hash = detailRoute('objectif', result.id);
    else if (config.action === 'discussionSend') {
      location.hash = detailRoute('discussion', result.id);
      byId('discussion-message')?.focus();
    }
    else if (config.action === 'discussionRemove') { location.hash = workspaceRoute('discussions'); toast('Discussion supprimée.'); }
    else if (config.action === 'recoverDraft') detail('proposal', config.id);
    else if (config.action === 'draftDecision') detail('proposal', config.id);
    else if (config.action === 'taskCompare') toast(missionToast(result.id, 'tasks'));
    else if (config.action === 'objectiveApprove') location.hash = detailRoute('mission', result.id);
    else if (config.action === 'postIdea') { location.hash = 'communication'; toast('Idée notée : le brouillon est en rédaction.'); }
    else if (config.action === 'postRelease') toast('Release publiée sur GitHub.');
    else if (config.action === 'prepareAssistant') {
      location.hash = workspaceRoute(result.routines ? 'schedules' : 'accounts');
      toast(result.routines ? 'Assistante et routines prêtes.' : 'Assistante prête. Connecte ta messagerie pour activer ses routines.');
    }
    else if (config.action === 'prepareTeam') { location.hash = 'agents'; toast(result.added ? 'Équipe préparée.' : 'Les deux rôles sont déjà configurés.'); }
    else if (config.action === 'memoryImport') toast(result.message);
    else if (config.action === 'audit') { location.hash = 'activity'; toast('Analyse confiée à l’équipe.'); }
    else if (['run', 'task', 'taskIssue'].includes(config.action)) {
      location.hash = config.action === 'run' ? workspaceRoute('activity') : 'changes';
      toast(missionToast(result.id, config.action === 'run' ? 'runs' : 'tasks'));
    } else toast(({ decision: 'Proposition écartée.', cancelDecision: 'Annulation enregistrée.', taskPublish: 'Publication terminée.', publishIssue: 'Issue créée sur GitHub.',
      agentRemove: 'Agent supprimé.', lessonAdd: 'Leçon ajoutée à la mémoire.', scheduleRemove: 'Planification supprimée.', projectRemove: 'Projet supprimé.', repoGithub: 'Dépôt relié à GitHub.', repoRemove: 'Dépôt dissocié.' })[config.action] || 'Modifications enregistrées.');
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } else toast(error.message, true);
  } finally {
    submit.disabled = false;
  }
});
function missionToast(id, kind) {
  return items(kind).find(item => item.id === id)?.status === 'queued' ? 'Mission en file d’attente.' : 'Mission lancée.';
}
function navigate() {
  if (dialog.open) dialog.close();
  const route = location.hash.slice(1);
  if (route.startsWith('objectif/')) view.page = 'objectives';
  else if (route.startsWith('discussion/')) view.page = 'discussions';
  else if (route.startsWith('mission/')) view.page = 'changes';
  else if (route.startsWith('inbox/')) { view.page = 'inbox'; view.filter = 'pending'; }
  else if (route === 'assistant' || route.startsWith('assistant/')) view.page = route.split('/')[1] || 'overview';
  else view.page = route === 'communication' || pages.some(([key]) => key === route) ? route : 'overview';
  view.menuOpen = false;
  if (view.state) { syncProject(); render(); openLinkedProposal(); }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', navigate);
navigate();
// The event stream opens only once the state could be read, hence with a valid session.
refresh().then(() => { openLinkedProposal(); follow(); }).catch(error => { if (!locked) byId('app').innerHTML = '<p class="loading">' + esc(error.message) + '</p>'; });
// The service announces each state change on /api/events. A change that arrives while a dialog
// is open or the tab is hidden is applied as soon as the view can be redrawn.
let stale = false;
let refreshing = false;
async function applyRemoteState() {
  if (!stale || refreshing || !view.state || dialog.open || view.page === 'memory' || document.hidden) return;
  stale = false;
  refreshing = true;
  try {
    const next = await api();
    if (JSON.stringify(next) !== JSON.stringify(view.state)) {
      view.state = next;
      syncProject();
      // Morphing keeps focus, selection, open sections and typed text in place.
      view.morph = true;
      try { render(); } finally { view.morph = false; }
    }
  } catch {
    // The stream reconnects after a service restart and marks the view stale again.
    stale = true;
  } finally {
    refreshing = false;
  }
}
const markStale = () => { stale = true; void applyRemoteState(); };
function follow() {
  if (!isPreview && typeof EventSource === 'function') {
    const events = new EventSource('/api/events');
    events.addEventListener('change', markStale);
    events.addEventListener('open', markStale);
    // A refused reconnection gives no status: reading the state reveals an ended session.
    events.addEventListener('error', () => { if (view.state?.serverMode) markStale(); });
    setInterval(applyRemoteState, 1000);
  } else setInterval(markStale, 2500);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) void applyRemoteState(); });
dialog.addEventListener('close', () => { void applyRemoteState(); });
