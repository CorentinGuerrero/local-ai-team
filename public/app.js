import { brandReady, listMatcher } from './ui.js';
import { coverOf, showBrand, showVisual } from './visual.js';
import { firstVisit, otherPage, overview, sidebar, topbar } from './dashboard.js';
import { area, detail, discussionRepoField, discussionTeamFields, field, loadPullRequests, modelField, modelOptions, openForm, select, show, takeoverField, toggleManualPullNumber, videoSceneFields, voiceSample, showVideoEditor } from './forms.js';
import { memoryPage } from './memory-view.js';
import { detailRoute, discussionDrafts, discussionPage, intakeDeclined, intakeField, objectivePage, taskDetail } from './missions.js';
import { api, button, engines, pageAliases, byId, dialog, esc, heading, icon, isPreview, items, jobAgent, pages, paint, pageGroups, workspaceRoute, workspaceById, hasDev, responseBody, roleScripts, route, testScripts, toast, view } from './ui.js';

/** Paints the slides named by "run:<id>:<format>" or "inbox:<id>:<format>". */
async function showDeck(target, key) {
  const [kind, id, format] = key.split(':');
  const item = view.state[kind === 'run' ? 'runs' : 'inbox'].find(entry => entry.id === id);
  if (item) await showVisual(target, workspaceById(item.project) || view.project, item.deck || item.discussion.deck, { format });
}
new MutationObserver(() => {
  for (const panel of document.querySelectorAll('.visual-preview[data-auto]:empty')) {
    panel.textContent = 'Mise en page des slides…';
    showDeck(panel, panel.dataset.auto).catch(error => { panel.textContent = 'Slides non affichées : ' + error.message; });
  }
  const preview = document.querySelector('[data-brand-preview]:empty');
  if (preview) previewBrand(preview.closest('form'));
}).observe(document.body, { childList: true, subtree: true });

function previewBrand(form) {
  const fields = form.elements;
  const auto = fields.mode.value === 'auto';
  form.querySelector('[data-brand]').hidden = auto;
  const panel = form.querySelector('[data-brand-preview]');
  const saved = view.project.brand || {};
  if (auto && !brandReady(saved)) { panel.textContent = 'L’identité sera visible dès le premier visuel.'; return; }
  const detected = fields.useSiteLogo.checked && form.querySelector('[data-brand-logo] img').src;
  const brand = auto ? saved : { background: fields.background.value, accent: fields.accent.value, font: fields.font.value,
    logo: detected || (fields.removeLogo?.checked ? undefined : saved.logo) };
  showBrand(panel, { ...view.project, brand }).catch(error => { panel.textContent = error.message; });
}

const projectKey = 'local-ai-team-project';
// Another tab can change the default project without moving this tab's drafts.
let selectedProject = localStorage.getItem(projectKey) || localStorage.getItem('atelier-project');
function rememberProject(id) {
  selectedProject = id;
  localStorage.setItem(projectKey, id);
}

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

function filterList(input) {
  if (!input) return;
  const matches = listMatcher(input.value);
  let count = 0;
  for (const section of document.querySelectorAll('#app section.panel')) {
    const before = count;
    for (const row of section.querySelectorAll('.data-row')) {
      row.hidden = !matches(row.textContent);
      if (!row.hidden) count++;
    }
    section.hidden = Boolean(input.value.trim()) && before === count;
  }
  input.nextElementSibling.textContent = count ? count + (count > 1 ? ' résultats' : ' résultat') : 'Aucun résultat';
}

function render() {
  resourceRequest?.abort();
  resourceRequest = null;
  if (!pageGroups().some(([, entries]) => entries.some(([key]) => key === view.page))) view.page = 'overview';
  sidebar();
  if (!view.project) {
    paint(byId('topbar'), '<div class="breadcrumbs"><button data-action="menu" class="icon-btn mobile-menu" aria-controls="sidebar" aria-label="Ouvrir la navigation" aria-expanded="' + view.menuOpen + '">' + icon('menu') + '</button><strong>Projets</strong></div>');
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
  filterList(byId('list-search'));
  document.title = (pageGroups().flatMap(([, entries]) => entries).find(item => item[0] === view.page)?.[2] || 'Local AI Team') + ' · ' + view.project.name;
}
function syncProject() {
  const [kind, routeProject] = location.hash.slice(1).split('/');
  // Links from notifications name the project: objectif/<project>/<id>, inbox/<project>/<id>, memory/<project>…
  const linked = (['objectif', 'mission', 'discussion', 'inbox', 'communication', 'accounts', 'mails'].includes(kind) || pages.some(([key]) => key === kind)) && workspaceById(routeProject);
  if (linked && linked.type !== 'assistant') rememberProject(linked.id);
  const previousId = view.project?.id;
  view.project = linked || (kind === 'assistant' ? view.state.assistant :
    view.state.projects.find(item => item.id === selectedProject) || view.state.projects[0]);
  if (previousId !== view.project?.id) {
    view.inboxScope = 'project';
    view.filter = 'pending';
    view.searches.clear();
  }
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
  view.askDrafts.clear();
  discussionDrafts.clear();
  view.searches.clear();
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
async function welcome() {
  localStorage.setItem('lat-welcome', 'seen');
  show('Composer mon équipe', 'Recherche des moteurs disponibles…', button('Passer', 'close', '', 'secondary'));
  const panel = dialog.firstElementChild;
  const { available } = await api({ action:'detectEngines' }).catch(() => ({ available:[] }));
  if (!dialog.open || dialog.firstElementChild !== panel) return;
  const cli = available[0] || 'claude';
  const profiles = [
    ['dev','Développement · dépôts et missions',[['Camille','Développeur'],['Sam','Tech Lead']]],
    ['assistant','Assistant · mails et agenda',[['Iris','Assistante personnelle']]],
    ['communication','Communication · posts et campagnes',[['Léa','Rédactrice']]],
  ];
  show('Composer mon équipe', 'Crée un nouveau projet. Modifie les agents proposés ou décoche ceux dont tu n’as pas besoin.',
    field('name', 'Nom du projet', 'Mon projet') +
    profiles.map(([key,label,team]) => '<fieldset><legend><label class="check-field"><input type="checkbox" name="profiles" value="' + key + '"' +
      (key === 'dev' ? ' checked' : '') + '> ' + label + '</label></legend><div data-team="' + key + '"' + (key === 'dev' ? '' : ' hidden') + '>' +
      team.map(([name,role]) => '<div class="form-grid" data-member><label class="check-field"><input type="checkbox" checked> Inclure</label>' +
        field('member','Nom',name,{required:false}) + field('role','Rôle',role,{required:false}) + '</div>').join('') + '</div></fieldset>').join('') +
    select('cli','Moteur',Object.entries(engines).map(([key,label]) => [key,label + (available.includes(key) ? ' · détecté' : ' · à vérifier')]),cli) +
    '<div id="team-model">' + modelField('model','Modèle facultatif','','cli',cli,false) + '</div>' +
    '<p class="note">Un message de test vérifie la connexion au moteur avant la création.</p>', { action:'welcome', submit:'Tester et créer' });
  dialog.querySelector('[data-action="close"].btn').textContent = 'Passer';
  if (cli === 'ollama') await loadTeamModels();
}

function toggleNavigation(open) {
  view.menuOpen = open;
  byId('sidebar').classList.toggle('open', open);
  const trigger = document.querySelector('[data-action="menu"]');
  trigger?.setAttribute('aria-expanded', String(open));
  if (open) (byId('sidebar').querySelector('a[aria-current="page"]') || byId('project-switch'))?.focus();
  else trigger?.focus();
}
document.addEventListener('click', async event => {
  if (view.menuOpen && event.target.closest('#sidebar a')) toggleNavigation(false);
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id } = target.dataset;
  try {
    if (action === 'welcome') return await welcome();
    if (action === 'video-cancel') {
      await api({ action: 'videoCancel', project: view.project.id, id });
      return await refresh();
    }
    if (action.startsWith('scene-')) {
      const list = dialog.querySelector('.video-scenes');
      const row = target.closest('.video-scene');
      if (action === 'scene-add' && list.childElementCount < 9) {
        list.insertAdjacentHTML('beforeend', videoSceneFields());
        list.lastElementChild.querySelector('input').focus();
      }
      if (action === 'scene-remove' && list.childElementCount > 1) row.remove();
      if (action === 'scene-up' && row.previousElementSibling) row.previousElementSibling.before(row);
      if (action === 'scene-down' && row.nextElementSibling) row.nextElementSibling.after(row);
      dialog.querySelector('[data-action="scene-add"]').disabled = list.childElementCount >= 9;
      return;
    }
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
    else if (action === 'post-image' || action === 'post-carousel') {
      const post = items('posts').find(item => item.id === id);
      await showVisual(target, view.project, action === 'post-image' ? coverOf(post) : post.deck, { single: action === 'post-image' });
    }
    else if (action === 'goal-launch') {
      target.disabled = true;
      const goal = items('runs').find(item => item.id === id).objective;
      try {
        const result = await api({ action: 'objectiveApprove', project: view.project.id, id, plan: goal.plan });
        await refresh();
        location.hash = detailRoute('mission', result.id);
      } finally {
        target.disabled = false;
      }
    }
    else if (action === 'deck-view') await showDeck(target, id);
    else if (action === 'discussion-slides') {
      target.disabled = true;
      const result = await api({ action: 'proposeSlides', project: view.project.id, id });
      await refresh();
      detail('proposal', result.id);
    }
    else if (action === 'post-slides') {
      const instruction = target.closest('.visual-tools').querySelector('[data-slides-instruction]')?.value || '';
      target.disabled = true;
      target.textContent = 'Conception en cours…';
      try {
        const illustrated = target.closest('.visual-tools').querySelector('[data-slides-art]')?.checked;
        await api({ action: 'postSlides', project: view.project.id, id, instruction, illustrated });
      } finally {
        await refresh();
        target.disabled = false;
        target.textContent = 'Refaire les slides';
      }
      const inbox = items('posts').find(item => item.id === id)?.inbox;
      if (dialog.open && inbox) detail('proposal', inbox);
      const scope = dialog.open ? dialog : document;
      const show = [...scope.querySelectorAll('[data-action="post-carousel"]')].find(item => item.dataset.id === id);
      if (show) await showVisual(show, view.project, items('posts').find(item => item.id === id).deck);
      toast('Slides prêtes.');
    }
    else if (action === 'discardPiece' || action === 'removeVisual') {
      const campaign = items('posts').find(p => p.id === id).campaign;
      await api({ action: action === 'discardPiece' ? 'postDismiss' : action, project: view.project.id, id });
      await refresh();
      detail('proposal', campaign);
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
    else if (action === 'forget-documents') {
      await api({ action:'disconnectDocuments', project:view.project.id });
      await refresh();
    }
    else if (['export-doc','export-slides'].includes(action)) {
      target.disabled = true;
      if (action === 'export-slides') target.textContent = 'Conception des slides…';
      const [source, post] = id.split(':');
      const result = await api({ action:'proposeDocument', id:source, post, project:view.project.id, format:action.slice(7) });
      await refresh();
      detail('proposal', result.id);
    }
    else if (action === 'google-connect' || action === 'connect-documents') {
      target.disabled = true;
      const { url } = await api({ action: action === 'google-connect' ? 'googleConnect' : 'connectDocuments', project: view.project.id });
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
    else if (action === 'quick-decision' || action === 'batch-decision') {
      // Decides without opening each proposal; the selection may span several projects in « Tout afficher ».
      const rows = action === 'quick-decision' ? [target.closest('[data-decision]')]
        : [...document.querySelectorAll('[data-decision]')].filter(row => row.querySelector('[data-select]')?.checked);
      if (!rows.length) return;
      target.disabled = true;
      const status = target.dataset.status;
      let done = 0;
      try {
        for (const row of rows) {
          await api({ action: 'decision', status, id: row.dataset.decision, project: row.dataset.project });
          done++;
        }
      } finally {
        await refresh();
        focusDecision(0);
      }
      toast((done > 1 ? done + ' propositions ' : 'Proposition ') + (status === 'accepted' ? 'retenue' : 'écartée') + (done > 1 ? 's.' : '.'));
    }
    else if (action === 'copy-text') {
      await navigator.clipboard.writeText(target.dataset.text);
      toast('Copié.');
    }
    else if (action === 'google-check') {
      target.disabled = true;
      try {
        const { checks } = await api({ action: 'googleCheck', project: view.project.id });
        show('Vérification de la configuration Google', checks.every(check => check.ok) ? 'Tout fonctionne.' : 'Corrige la première étape en échec, puis vérifie à nouveau.',
          '<ul class="check-list">' + checks.map(check => '<li class="' + (check.ok ? 'ok' : 'ko') + '">' + icon(check.ok ? 'check' : 'close') +
            '<span><strong>' + esc(check.label) + '</strong><small>' + esc(check.detail) + '</small></span></li>').join('') + '</ul>');
      } finally {
        target.disabled = false;
      }
    }
    else if (action === 'close') dialog.close();
    else if (action === 'logout') await sessionRequest('/api/logout', {});
    else if (action === 'import-brand') {
      const form = target.form;
      const fields = form.elements;
      const note = form.querySelector('[data-brand-result]');
      target.disabled = true;
      const preview = form.querySelector('[data-brand-logo]');
      preview.hidden = true;
      fields.useSiteLogo.checked = false;
      preview.querySelector('img').removeAttribute('src');
      note.textContent = 'Lecture du site et de ses styles…';
      try {
        const brand = await api({ action: 'importBrand', project: view.project?.id, site: fields.site.value.trim() });
        fields.mode.value = 'manual';
        for (const key of ['background', 'accent', 'font']) if (brand[key]) fields[key].value = brand[key];
        if (brand.logo) {
          preview.querySelector('img').src = brand.logo;
          preview.hidden = false;
        }
        if (brand.logo) fields.useSiteLogo.checked = true;
        form.dataset.topic = brand.siteTopic || '';
        form.dataset.topicSite = fields.site.value.trim();
        previewBrand(form);
        note.textContent = 'Détection indicative · ' + [brand.background, brand.accent, brand.font, brand.logo && 'logo'].filter(Boolean).join(' · ') + '. Vérifie avant d’enregistrer.';
      } catch (error) { note.textContent = error.message; }
      finally { target.disabled = false; }
    }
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
      toggleNavigation(!view.menuOpen);
    } else if (action === 'close-menu') {
      toggleNavigation(false);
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
    else if (action === 'discussion-issue') {
      const { status, issue } = target.dataset;
      const intake = target.closest('.discussion-issue').querySelector('[name="intake"]');
      target.disabled = true;
      try {
        await api({ action: 'discussionIssue', project: view.project.id, id, issue, status,
          ...(status === 'publish' && intake ? { intake: intake.checked ? 'on' : 'off' } : {}) });
      } finally {
        await refresh();
      }
      toast(status === 'publish' ? 'Issue publiée sur GitHub.' : status === 'dismissed' ? 'Issue écartée.' : 'Issue remise à publier.');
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
    else if (action === 'task-stop') {
      target.disabled = true;
      await api({ action: 'taskStop', id, project: view.project.id });
      await refresh();
      toast('Mission arrêtée. Le travail réalisé est conservé.');
    }
    else if (action === 'task-continue') {
      target.disabled = true;
      await api({ action: 'taskContinue', id, project: view.project.id });
      await refresh();
      toast('Nouvelle série lancée : le développeur reprend le travail.');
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
    const { models } = await api({ project: view.project?.id, action: 'ollamaModels' });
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
  const intake = event.target.dataset?.intake;
  if (intake) intakeDeclined[event.target.checked ? 'delete' : 'add'](intake);
  if (view.activeForm?.action === 'publishIssue' && event.target.name === 'repo') {
    event.target.form.querySelector('[data-intake-field]').innerHTML = intakeField(event.target.value, view.activeForm.id);
  }
  if (view.activeForm?.action === 'videoPlan' && ['sourceMode', 'motionMode'].includes(event.target.name)) {
    const form = event.target.form;
    const creative = form.elements.sourceMode?.value === 'creative';
    const directed = form.elements.motionMode.value !== 'auto';
    if (form.elements.sourceMode) {
      form.querySelector('[data-video-text]').hidden = creative;
      form.querySelector('[data-video-creative]').hidden = !creative;
    }
    form.elements.agent.options[0].textContent = creative ? 'Choisi automatiquement' :
      directed ? 'Conserver le texte · agent pour les animations' : 'Découper mon texte · sans modèle';
    form.querySelector('button[type="submit"]').textContent = creative ? 'Proposer une vidéo' : 'Préparer le scénario';
    view.activeForm.submit = form.querySelector('button[type="submit"]').textContent;
  }
  if (view.activeForm?.action === 'videoPlan' && event.target.name === 'agent') {
    dialog.querySelector('[data-video-direction]').hidden = !event.target.value;
  }
  if (view.activeForm?.action === 'videoRender' && event.target.name === 'voice') {
    const sample = dialog.querySelector('audio');
    sample.pause();
    sample.hidden = event.target.value === 'none';
    if (sample.hidden) sample.removeAttribute('src');
    else sample.src = voiceSample(event.target.value);
    sample.load();
    return;
  }
  if (view.activeForm?.action === 'repoTest' && event.target.form?.id === 'action-form' && event.target.name === 'mode') {
    const local = event.target.value === 'local';
    event.target.form.querySelector('[data-container-test]').hidden = local;
    event.target.form.querySelector('[data-local-test]').hidden = !local;
  }
  if (view.activeForm?.action === 'discussionSend' && event.target.form?.id === 'action-form' && event.target.name === 'agent') {
    byId('discussion-context').innerHTML = discussionRepoField(jobAgent(event.target.value));
  }
  if (view.activeForm?.action === 'publishIssue' && event.target.form?.id === 'action-form' && event.target.name === 'repo') {
    byId('takeover-field').innerHTML = takeoverField(view.project.autonomy, event.target.value);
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
  if (view.activeForm?.action === 'setupProject' && event.target.name === 'testMode') {
    event.target.form.querySelector('[data-container-test]').hidden = event.target.value !== 'container';
    return;
  }
  if (event.target.matches('[data-select-all]')) {
    for (const box of document.querySelectorAll('[data-select]')) box.checked = event.target.checked;
  }
  if (event.target.matches('[data-select], [data-select-all]')) {
    const selected = document.querySelectorAll('[data-select]:checked').length;
    for (const control of document.querySelectorAll('[data-action="batch-decision"]')) control.disabled = !selected;
    return;
  }
  if (['prepareTeam', 'prepareAssistant', 'setupProject', 'welcome'].includes(view.activeForm?.action) && event.target.name === 'cli') {
    if (event.target.value === 'ollama') void loadTeamModels();
    else {
      byId('team-model').innerHTML = modelField('model', 'Modèle facultatif', '', 'cli', event.target.value, false);
      dialog.querySelector('button[type="submit"]').disabled = false;
    }
    return;
  }
  if (event.target.name === 'profiles') event.target.closest('fieldset').querySelector('[data-team]').hidden = !event.target.checked;
  if (event.target.form?.querySelector('[data-brand-preview]')) previewBrand(event.target.form);
  if (event.target.name === 'module-dev') {
    const form = event.target.form;
    form.querySelector('[data-dev-mode]')?.toggleAttribute('hidden', !event.target.checked);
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
      const defaultReviewer = field.dataset.from === 'updateReviewer' && !event.target.form.elements.updateReviewer.value;
      if (field.dataset.from !== event.target.name && !(defaultReviewer && event.target.name === 'agent')) continue;
      const selected = defaultReviewer ? event.target.form.elements.agent.value : event.target.value;
      const agent = field.dataset.agent === 'true' ? jobAgent(selected) : null;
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
    rememberProject(event.target.value);
    view.filter = 'pending';
    showWorkspace();
    byId('project-switch')?.focus();
  }
});
document.addEventListener('load-models', () => { void loadTeamModels(); });
// Keyboard triage in « À décider »: j/k move between rows, x selects, a retains, e dismisses, Enter opens.
function decisionRows() {
  return [...document.querySelectorAll('.decision-list > .decision-row, .decision-list > .data-row')];
}
function focusDecision(index) {
  const rows = decisionRows();
  if (!rows.length) return;
  const row = rows[Math.max(0, Math.min(index, rows.length - 1))];
  (row.matches('.data-row') ? row : row.querySelector('.data-row'))?.focus();
}
document.addEventListener('keydown', event => {
  if (dialog.open || event.isComposing) return;
  if (view.menuOpen && event.key === 'Escape') {
    toggleNavigation(false);
    return;
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && event.target.matches('#ask-text, #discussion-message')) {
    event.preventDefault();
    const form = event.target.form;
    if (!event.repeat && !form.querySelector('[type="submit"]').disabled) form.requestSubmit();
    return;
  }
  if (view.page !== 'inbox' || view.menuOpen || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  const rows = decisionRows();
  const current = rows.findIndex(row => row.contains(document.activeElement));
  const row = rows[current];
  if (event.key === 'j' || event.key === 'k') {
    event.preventDefault();
    focusDecision(current < 0 ? 0 : current + (event.key === 'j' ? 1 : -1));
  } else if (event.key === 'x' && row?.querySelector('[data-select]')) {
    const box = row.querySelector('[data-select]');
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  } else if ((event.key === 'a' || event.key === 'e') && row?.querySelector('[data-action="quick-decision"]')) {
    event.preventDefault();
    row.querySelector('[data-action="quick-decision"][data-status="' + (event.key === 'a' ? 'accepted' : 'dismissed') + '"]').click();
  }
});
document.addEventListener('input', event => {
  if (event.target.id === 'list-search') {
    view.searches.set(view.page, event.target.value);
    filterList(event.target);
  }
  const form = event.target.form;
  if (form?.id === 'ask-form') {
    view.askDrafts.set(view.project.id, { text: form.elements.text.value, intent: form.elements.intent?.value });
  }
  if (event.target.id === 'discussion-message') discussionDrafts.set(event.target.form.dataset.id, event.target.value);
});
// The request box of the home page: the service chooses between discussion, objective and mission.
document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'ask-form') return;
  event.preventDefault();
  const submit = form.querySelector('button[type="submit"]');
  const errorBox = form.querySelector('.form-error');
  submit.disabled = true;
  errorBox.hidden = true;
  const project = view.project.id;
  const text = form.elements.text.value;
  const intent = form.elements.intent?.value || 'auto';
  submit.textContent = 'Envoi…';
  try {
    const result = await api({ action: 'ask', project, text, intent });
    const draft = view.askDrafts.get(project);
    if (draft?.text === text && (draft.intent || 'auto') === intent) view.askDrafts.delete(project);
    if (!form.isConnected || project !== view.project?.id) return;
    const origin = location.hash;
    try {
      await refresh();
    } catch {
      if (!locked) {
        if (form.elements.text.value === text) form.elements.text.value = '';
        toast('Demande envoyée. Actualisation impossible, recharge la page pour voir le résultat.', true);
      }
      return;
    }
    if (location.hash !== origin || project !== view.project?.id) return;
    location.hash = detailRoute(result.kind === 'discussion' ? 'discussion' : result.kind === 'objective' ? 'objectif' : 'mission', result.id);
    toast({ discussion: 'Question envoyée : la réponse arrive dans la discussion.', objective: view.project.objectiveMode === 'draft' ? 'Objectif confié : l’équipe prépare le plan et ira jusqu’à la PR brouillon.' : 'Objectif confié : le plan te sera soumis.', mission: missionToast(result.id, 'tasks') }[result.kind]);
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    submit.innerHTML = icon('arrow') + 'Envoyer';
    submit.disabled = false;
  }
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
    if (config.action === 'videoPlan') submit.textContent = 'Préparation en cours…';
    // An unticked box is absent from the form data: publishing without the workflow is an explicit choice.
    if (config.action === 'publishIssue' && form.elements.intake) values.intake = form.elements.intake.checked ? 'on' : 'off';
    if (config.action === 'videoRender') {
      values.scenes = [...form.querySelectorAll('.video-scene')].map(row => {
        const style = row.querySelector('[name="sceneStyle"]').value;
        const title = row.querySelector('[name="sceneTitle"]').value;
        const text = row.querySelector('[name="sceneText"]').value;
        return style === 'motion' ? { title, text, style: row.dataset.style, motion: JSON.parse(row.dataset.motion) }
          : { title, text, style };
      });
      delete values.sceneTitle;
      delete values.sceneText;
      delete values.sceneStyle;
      values.music = values.music === 'on';
    }
    if (config.action === 'welcome') {
      values.modules = new FormData(form).getAll('profiles');
      values.team = [...form.querySelectorAll('[data-team]:not([hidden]) [data-member]')].filter(row => row.querySelector('input').checked)
        .map(row => ({ profile:row.closest('[data-team]').dataset.team, name:row.querySelector('[name="member"]').value, role:row.querySelector('[name="role"]').value }));
    }
    if (config.action === 'agent' && view.project.catalog) values.capabilities = new FormData(form).getAll('capabilities');
    if (config.action === 'campaign') values.formats = new FormData(form).getAll('formats');
    if (config.kind === 'pull' && pullRequest && pullRequest !== 'manual') values.number = pullRequest;
    if (config.action === 'brand') {
      if (form.dataset.topicSite === values.site.trim()) values.siteTopic = form.dataset.topic;
      const siteLogo = values.useSiteLogo && !values.logo?.size && !values.removeLogo
        ? form.querySelector('[data-brand-logo] img') : null;
      delete values.useSiteLogo;
      if (values.logo?.size || siteLogo) {
        if (siteLogo) {
          await siteLogo.decode();
          if (siteLogo.naturalWidth * siteLogo.naturalHeight > 16000000) throw new Error('Logo trop grand.');
        } else if (values.logo.size > 4000000 || !['image/png','image/jpeg'].includes(values.logo.type)) {
          throw new Error('Choisis un PNG ou JPEG de 4 Mo maximum.');
        }
        const bitmap = await createImageBitmap(siteLogo || values.logo);
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, 150 / bitmap.width, 72 / bitmap.height);
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        values.logo = canvas.toDataURL();
      } else delete values.logo;
    }
    if (config.action === 'project') {
      values.modules = ['dev', 'communication', 'assistant'].filter(module => values['module-' + module] === 'on');
      if (!values.modules.includes('dev')) values.source = 'none';
    }
    if (config.action === 'contextDraft') submit.textContent = 'Lecture et analyse en cours…';
    const result = await api({ ...values, ...config, project: config.targetProject || view.project?.id });
    if (config.action === 'videoPlan') {
      if (dialog.open && form.isConnected) showVideoEditor(result);
      return;
    }
    if (config.action === 'contextDraft') {
      await refresh();
      // Closed meanwhile: the sources are kept, the analysis can be started again.
      if (!dialog.open || !form.isConnected) return;
      show('Relis la fiche de contexte', (result.pages ? result.pages + (result.pages > 1 ? ' pages lues. ' : ' page lue. ') : '') + 'Corrige-la si besoin. Elle remplace la fiche précédente et laisse tes autres notes intactes.',
        '<label>Fiche transmise aux agents<textarea name="text" rows="18" maxlength="6000" required>' + esc(result.text) + '</textarea></label>', { action: 'contextSave', submit: 'Ajouter à la mémoire' });
      return;
    }
    if (['project','welcome'].includes(config.action)) {
      rememberProject(result.id);
      if (!config.id) {
        history.replaceState(null, '', '#overview');
        view.page = 'overview';
      }
    }
    if (form.id === 'discussion-form' && discussionDrafts.get(config.id) === values.message) discussionDrafts.delete(config.id);
    if (dialog.open) dialog.close();
    await refresh();
    if (config.action === 'contextSave') toast('Contexte enregistré : tous les agents du projet le recevront.');
    if (config.action === 'welcome') {
      openForm('discussion-new', result.agent);
      const profile = values.team[0].profile;
      const module = dialog.querySelector('[name="module"]');
      if (module) module.value = profile;
      dialog.querySelector('[name="message"]').value = {
        dev:'Quelles questions devons-nous clarifier avant de développer ce projet ?',
        assistant:'Comment organiser ma journée et mes prochaines relances ?',
        communication:'Quels angles proposerais-tu pour présenter notre projet ?'
      }[profile];
      return;
    }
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
    else if (['postIdea','campaign'].includes(config.action)) { location.hash = 'communication'; toast('Idée notée : le brouillon est en rédaction.'); }
    else if (config.action === 'videoRender') toast('Montage lancé. Tu peux suivre son avancement dans Communication.');
    else if (config.action === 'videoRemove') toast('Vidéo supprimée.');
    else if (config.action === 'postRelease') toast('Release publiée sur GitHub.');
    else if (config.action === 'prepareAssistant') {
      location.hash = workspaceRoute(result.routines ? 'schedules' : 'accounts');
      toast(result.routines ? 'Assistante et routines prêtes.' : 'Assistante prête. Connecte ta messagerie pour activer ses routines.');
    }
    else if (config.action === 'prepareTeam') { location.hash = 'agents'; toast(result.added ? 'Équipe préparée.' : 'Les deux rôles sont déjà configurés.'); }
    else if (config.action === 'setupProject') {
      location.hash = 'overview';
      toast('Projet prêt. Écris ta première demande sur l’accueil.');
      byId('ask-text')?.focus();
    }
    else if (config.action === 'memoryImport') toast(result.message);
    else if (config.action === 'audit') { location.hash = 'activity'; toast('Analyse confiée à l’équipe.'); }
    else if (['run', 'task', 'taskIssue'].includes(config.action)) {
      location.hash = config.action === 'run' ? workspaceRoute('activity') : detailRoute('mission', result.id);
      toast(missionToast(result.id, config.action === 'run' ? 'runs' : 'tasks'));
    } else toast(({ decision: 'Proposition écartée.', cancelDecision: 'Annulation enregistrée.', taskPublish: 'Publication terminée.', publishIssue: 'Issue créée sur GitHub.',
      agentRemove: 'Agent supprimé.', lessonAdd: 'Leçon ajoutée à la mémoire.', scheduleRemove: 'Planification supprimée.', projectRemove: 'Projet supprimé.', repoGithub: 'Dépôt relié à GitHub.', repoRemove: 'Dépôt dissocié.' })[config.action] || 'Modifications enregistrées.');
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } else toast(error.message, true);
  } finally {
    if (config.action === 'contextDraft') submit.textContent = 'Analyser';
    if (config.action === 'videoPlan') submit.textContent = config.submit;
    submit.disabled = false;
  }
});
function missionToast(id, kind) {
  return items(kind).find(item => item.id === id)?.status === 'queued' ? 'Mission en file d’attente.' : 'Mission lancée.';
}
function navigate() {
  if (dialog.open) dialog.close();
  const route = location.hash.slice(1);
  if (route.startsWith('objectif/')) view.page = 'work';
  else if (route.startsWith('discussion/')) view.page = 'discussions';
  else if (route.startsWith('mission/')) view.page = 'work';
  else if (route.startsWith('inbox/')) { view.page = 'inbox'; view.filter = 'pending'; }
  else if (route === 'assistant' || route.startsWith('assistant/')) view.page = route.split('/')[1] || 'overview';
  else {
    const key = pageAliases[route.split('/')[0]] || route.split('/')[0];
    view.page = ['communication','accounts','mails'].includes(key) || pages.some(([name]) => name === key) ? key : 'overview';
  }
  view.menuOpen = false;
  if (view.state) { syncProject(); render(); openLinkedProposal(); }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', navigate);
navigate();
// The event stream opens only once the state could be read, hence with a valid session.
refresh().then(() => {
  openLinkedProposal();
  follow();
  if (!isPreview && !view.project && !view.state.projects.length && !localStorage.getItem('lat-welcome')) void welcome();
}).catch(error => { if (!locked) byId('app').innerHTML = '<p class="loading">' + esc(error.message) + '</p>'; });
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
      const oldProject = view.project?.id;
      view.state = next;
      syncProject();
      // Morphing keeps focus, selection, open sections and typed text in place.
      view.morph = oldProject === view.project?.id;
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
    events.addEventListener('open', () => {
      byId('connection-warning').hidden = true;
      markStale();
    });
    // A refused reconnection gives no status: reading the state reveals an ended session.
    events.addEventListener('error', () => {
      byId('connection-warning').hidden = false;
      if (view.state?.serverMode) markStale();
    });
    setInterval(applyRemoteState, 1000);
  } else setInterval(markStale, 2500);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) void applyRemoteState(); });
dialog.addEventListener('close', () => { dialog.querySelector('audio')?.pause(); void applyRemoteState(); });