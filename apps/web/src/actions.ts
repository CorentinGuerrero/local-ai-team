import { recordVisit } from './recap.js';
import type { Deck, WorkerDiagnostic as Outage } from '../../../packages/core/types.js';
import { errorMessage } from '../../../packages/core/errors.js';
import { h } from 'vue';
import type { EditorControl, EditorForm } from './controls.js';
import { glyph } from './glyph.js';
import { replaceFields, displayDialog, type FormAction } from './dialog.js';
import { brandReady, listMatcher } from './ui.js';
import { coverOf, showBrand, showVisual } from './visual.js';
import { navigationModel } from './dashboard.js';
import { area, detail, discussionRepoField, discussionTeamFields, field, loadPullRequests, modelField, modelOptions, openForm, select, show, takeoverField, toggleManualPullNumber, showVideoEditor } from './forms.js';
import { screenFor } from './screens.js';
import { detailRoute, discussionDrafts, intakeDeclined, intakeField } from './missions.js';
import { api, button, engines, pageAliases, byId, dialog, textValue, isPreview, items, jobAgent, pages, pageGroups, workspaceRoute, workspaceById, roleScripts, route, testScripts, toast, view } from './ui.js';

/** What the page provides: actions.ts decides when each part is drawn. */
export interface Interface {
  navigation(model: ReturnType<typeof navigationModel>): void;
  page(screen: ReturnType<typeof screenFor>): void;
  login(submit: (path: string, payload: unknown) => Promise<unknown>): void;
  loadingError(message: string): void;
  workerWarning(outage: Outage | null, restart: () => Promise<void>): void;
  followChanges(changed: () => void, status: (live: boolean) => void): () => void;
}

export function start(ui: Interface) {
  /** Paints the slides named by "run:<id>:<format>" or "inbox:<id>:<format>". */
  async function showDeck(target: Element, key: string) {
    const [kind, id, format] = key.split(':');
    const item = (view.state![kind === 'run' ? 'runs' : 'inbox'] as { id: string; project: string; deck?: Deck; discussion?: { deck: Deck } }[]).find(entry => entry.id === id);
    if (item) await showVisual(target, workspaceById(item.project) || view.project!, item.deck || item.discussion!.deck, { format: format as 'portrait' | 'landscape' | undefined });
  }
  new MutationObserver(() => {
    for (const panel of document.querySelectorAll<HTMLElement>('.visual-preview[data-auto]:empty')) {
      panel.textContent = 'Mise en page des slides…';
      showDeck(panel, panel.dataset.auto!).catch(error => { panel.textContent = 'Slides non affichées : ' + errorMessage(error); });
    }
    const preview = document.querySelector<HTMLElement>('[data-brand-preview]:empty');
    if (preview) previewBrand(preview.closest<EditorForm>('form')!);
  }).observe(document.body, { childList: true, subtree: true });

  function previewBrand(form: EditorForm) {
    const fields = form.elements;
    const auto = fields.mode.value === 'auto';
    form.querySelector<HTMLElement>('[data-brand]')!.hidden = auto;
    const panel = form.querySelector<HTMLElement>('[data-brand-preview]')!;
    const saved = view.project!.brand || {};
    if (auto && !brandReady(saved)) { panel.textContent = 'L’identité sera visible dès le premier visuel.'; return; }
    const detected = fields.useSiteLogo.checked && form.querySelector<HTMLImageElement>('[data-brand-logo] img')!.src;
    const brand = auto ? saved : { background: fields.background.value, accent: fields.accent.value, font: fields.font.value,
      logo: detected || (fields.removeLogo?.checked ? undefined : saved.logo) };
    showBrand(panel, { ...view.project!, brand }).catch(error => { panel.textContent = errorMessage(error); });
  }

  const projectKey = 'local-ai-team-project';
  // Another tab can change the default project without moving this tab's drafts.
  let selectedProject = localStorage.getItem(projectKey) || localStorage.getItem('atelier-project');
  function rememberProject(id: string) {
    selectedProject = id;
    localStorage.setItem(projectKey, id);
  }

  function filterList(input: HTMLInputElement | null) {
    if (!input) return;
    const matches = listMatcher(input.value);
    let count = 0;
    for (const section of document.querySelectorAll<HTMLElement>('#app section.panel')) {
      const before = count;
      for (const row of section.querySelectorAll<HTMLElement>('.data-row')) {
        row.hidden = !matches(row.textContent!);
        if (!row.hidden) count++;
      }
      section.hidden = Boolean(input.value.trim()) && before === count;
    }
    input.nextElementSibling!.textContent = count ? count + (count > 1 ? ' résultats' : ' résultat') : 'Aucun résultat';
  }

  function render() {
    const entries = pageGroups().flatMap(([, group]) => group);
    if (!entries.some(([key]) => key === view.page)) view.page = 'overview';
    ui.navigation(navigationModel());
    const screen = screenFor(view.page, location.hash.slice(1));
    ui.page(screen);
    filterList(byId<HTMLInputElement>('list-search'));
    document.title = 'title' in screen && screen.title ? screen.title + ' · Local AI Team' : !view.project ? 'Local AI Team'
      : (entries.find(item => item[0] === view.page)?.[2] || 'Local AI Team') + ' · ' + view.project.name;
  }
  function syncProject() {
    const [kind, routeProject] = location.hash.slice(1).split('/');
    // Links from notifications name the project: objectif/<project>/<id>, inbox/<project>/<id>, memory/<project>…
    const linked = (['objectif', 'mission', 'discussion', 'inbox', 'communication', 'accounts', 'mails'].includes(kind) || pages.some(([key]) => key === kind)) && workspaceById(routeProject);
    if (linked && linked.type !== 'assistant') rememberProject(linked.id);
    const previousId = view.project?.id;
    view.project = linked || (kind === 'assistant' ? view.state!.assistant :
      view.state!.projects.find(item => item.id === selectedProject) || view.state!.projects[0]);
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
  let generation = 0;
  async function refresh() {
    const current = ++generation;
    const next = await api();
    if (locked || current !== generation) return;
    if (view.state && next.scopedProject && (next.scopedProject !== view.project?.id || ['overview','inbox'].includes(view.page))) {
      return refresh();
    }
    view.state = next;
    syncProject();
    render();
  }
  let locked = false;
  function showLogin() {
    if (locked) return;
    locked = true;
    stopFollowing?.();

    // Nothing read during the previous session stays on screen.
    view.askDrafts.clear();
    discussionDrafts.clear();
    view.searches.clear();
    view.state = null;
    view.project = null;
    if (dialog.open) dialog.close();
    displayDialog();
    document.title = 'Connexion · Local AI Team';
    ui.login(sessionRequest);
  }
  document.addEventListener('session-required', showLogin);
  async function sessionRequest(path: string, payload: unknown) {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!response.ok) throw new Error((await response.json()).error || 'Action impossible.');
    location.reload();
  }
  async function welcome() {
    localStorage.setItem('lat-welcome', 'seen');
    show('Composer mon équipe', 'Recherche des moteurs disponibles…', button('Passer', 'close', '', 'secondary'));
    const panel = dialog.firstElementChild;
    const { available } = await api({ action:'detectEngines' }).catch(() => ({ available:[] }));
    if (!dialog.open || dialog.firstElementChild !== panel) return;
    const cli = available[0] || 'claude';
    const profiles: [string, string, string[][]][] = [
      ['dev','Développement · dépôts et missions',[['Camille','Développeur'],['Sam','Tech Lead']]],
      ['assistant','Assistant · mails et agenda',[['Iris','Assistante personnelle']]],
      ['communication','Communication · posts et campagnes',[['Léa','Rédactrice']]],
    ];
    show('Composer mon équipe', 'Crée un nouveau projet. Modifie les agents proposés ou décoche ceux dont tu n’as pas besoin.',
      [
          field('name', 'Nom du projet', 'Mon projet'),
          profiles.map(([key,label,team]) => h('fieldset', null, [
          h('legend', null, [
            h('label', { class: 'check-field' }, [
              h('input', { type: 'checkbox', name: 'profiles', value: key, checked: Boolean(key === 'dev') }),
              ' ',
              label
            ])
          ]),
          h('div', { 'data-team': key, hidden: !(key === 'dev') }, [
            team.map(([name,role]) => h('div', { class: 'form-grid', 'data-member': '' }, [
            h('label', { class: 'check-field' }, [h('input', { type: 'checkbox', checked: true }), ' Inclure']),
            field('member','Nom',name,{required:false}),
            field('role','Rôle',role,{required:false})
          ]))
          ])
        ])),
          select('cli','Moteur',Object.entries(engines).map(([key,label]) => [key,label + (available.includes(key) ? ' · détecté' : ' · à vérifier')]),cli),
          h('div', { id: 'team-model' }, [modelField('model','Modèle facultatif','','cli',cli,false)]),
          h('p', { class: 'note' }, ['Un message de test vérifie la connexion au moteur avant la création.'])
        ], { action:'welcome', submit:'Tester et créer' });
    dialog.querySelector<HTMLButtonElement>('[data-action="close"].btn')!.textContent = 'Passer';
    if (cli === 'ollama') await loadTeamModels();
  }

  function toggleNavigation(open: boolean) {
    view.menuOpen = open;
    byId('sidebar').classList.toggle('open', open);
    const trigger = document.querySelector<HTMLButtonElement>('[data-action="menu"]');
    trigger?.setAttribute('aria-expanded', String(open));
    if (open) (byId('sidebar').querySelector<HTMLElement>('a[aria-current="page"]') || byId('project-switch'))?.focus();
    else trigger?.focus();
  }
  document.addEventListener('click', async event => {
    const sourceElement = event.target as Element;
    if (view.menuOpen && sourceElement.closest<HTMLElement>('#sidebar a')) toggleNavigation(false);
    const target = sourceElement.closest<HTMLButtonElement & { form: EditorForm }>('[data-action]');
    if (!target) return;
    const { id } = target.dataset;
    // The selector above requires data-action.
    const action = target.dataset.action!;
    try {
      if (action === 'welcome') return await welcome();
      if (action === 'video-cancel') {
        await api({ action: 'videoCancel', project: view.project!.id, id });
        return await refresh();
      }
      if (['draft-saved', 'draft-launch', 'draft-pending'].includes(action)) {
        const proposalId = target.closest<HTMLElement>('[data-proposal]')!.dataset.proposal;
        target.disabled = true;
        let result;
        try {
          result = await api({ action: 'draftDecision', project: view.project!.id, id: proposalId, draft: id, status: action.slice(6) });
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
          await api({ action: 'refreshDeliveries', project: view.project!.id });
          await refresh();
        } finally {
          target.disabled = false;
        }
      }
      else if (action === 'post-image' || action === 'post-carousel') {
        const post = items('posts').find(item => item.id === id)!;
        await showVisual(target, view.project!, action === 'post-image' ? coverOf(post) : post.deck, { single: action === 'post-image' });
      }
      else if (action === 'goal-launch') {
        target.disabled = true;
        const goal = items('runs').find(item => item.id === id)!.objective;
        try {
          const result = await api({ action: 'objectiveApprove', project: view.project!.id, id, plan: goal.plan });
          await refresh();
          location.hash = detailRoute('mission', result.id);
        } finally {
          target.disabled = false;
        }
      }
      else if (action === 'deck-view') await showDeck(target, id!);
      else if (action === 'discussion-slides') {
        target.disabled = true;
        const result = await api({ action: 'proposeSlides', project: view.project!.id, id });
        await refresh();
        detail('proposal', result.id);
      }
      else if (action === 'post-slides') {
        const instruction = target.closest<HTMLElement>('.visual-tools')!.querySelector<HTMLInputElement>('[data-slides-instruction]')?.value || '';
        target.disabled = true;
        target.textContent = 'Conception en cours…';
        try {
          const illustrated = target.closest<HTMLElement>('.visual-tools')!.querySelector<HTMLInputElement>('[data-slides-art]')?.checked;
          await api({ action: 'postSlides', project: view.project!.id, id, instruction, illustrated });
        } finally {
          await refresh();
          target.disabled = false;
          target.textContent = 'Refaire les slides';
        }
        const inbox = items('posts').find(item => item.id === id)?.inbox;
        if (dialog.open && inbox) detail('proposal', inbox);
        const scope = dialog.open ? dialog : document;
        const show = [...scope.querySelectorAll<HTMLButtonElement>('[data-action="post-carousel"]')].find(item => item.dataset.id === id);
        if (show) await showVisual(show, view.project!, items('posts').find(item => item.id === id)!.deck);
        toast('Slides prêtes.');
      }
      else if (action === 'discardPiece' || action === 'removeVisual') {
        const campaign = items('posts').find(p => p.id === id)!.campaign;
        await api({ action: action === 'discardPiece' ? 'postDismiss' : action, project: view.project!.id, id });
        await refresh();
        detail('proposal', campaign);
      }
      else if (action === 'post-copy') {
        const post = items('posts').find(item => item.id === id)!;
        await navigator.clipboard.writeText(post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + post.text));
        toast('Texte copié.');
      }
      else if (['post-keep', 'post-dismiss', 'post-retry', 'post-hook'].includes(action)) {
        target.disabled = true;
        const operation = ({ 'post-keep': 'postKeep', 'post-dismiss': 'postDismiss', 'post-retry': 'postRetry', 'post-hook': 'postEdit' } as Record<string, string>)[action];
        await api({ action: operation, project: view.project!.id, id, ...(action === 'post-hook' ? { hook: target.dataset.hook } : {}) });
        await refresh();
        if (action !== 'post-hook') toast({ postKeep: 'Brouillon gardé : il rejoint les exemples de voix.', postDismiss: 'Brouillon écarté.', postRetry: 'Rédaction relancée.' }[operation]!);
      }
      else if (action === 'task-announce') {
        target.disabled = true;
        const result = await api({ action: 'taskAnnounce', project: view.project!.id, id, announce: target.dataset.announce });
        await refresh();
        if (dialog.open) location.hash = detailRoute('mission', id!);
        toast(target.dataset.announce === 'off' ? 'Mission retirée des annonces.' : result.drafts ? 'PR fusionnée : un post et une note de version sont en rédaction.' : 'Mission à annoncer : les brouillons seront préparés quand sa PR sera fusionnée.');
      }
      else if (action === 'forget-documents') {
        await api({ action:'disconnectDocuments', project:view.project!.id });
        await refresh();
      }
      else if (['export-doc','export-slides'].includes(action)) {
        target.disabled = true;
        if (action === 'export-slides') target.textContent = 'Conception des slides…';
        const [source, post] = id!.split(':');
        const result = await api({ action:'proposeDocument', id:source, post, project:view.project!.id, format:action.slice(7) });
        await refresh();
        detail('proposal', result.id);
      }
      else if (action === 'google-connect' || action === 'connect-documents') {
        target.disabled = true;
        const { url } = await api({ action: action === 'google-connect' ? 'googleConnect' : 'connectDocuments', project: view.project!.id });
        location.assign(url);
      }
      else if (action === 'google-disconnect') {
        target.disabled = true;
        const { revoked } = await api({ action: 'googleDisconnect', project: view.project!.id, account: id });
        await refresh();
        toast(revoked ? 'Compte déconnecté, accès révoqué.' : 'Compte déconnecté. Vérifie la révocation dans ton compte Google.');
      }
      else if (action === 'mail-mark') {
        target.disabled = true;
        await api({ action: 'mailMark', project: view.project!.id, message: id, [target.dataset.op!]: target.dataset.value });
        await refresh();
      }
      else if (action === 'quick-decision' || action === 'batch-decision') {
        // Decides without opening each proposal; the selection may span several projects in « Tout afficher ».
        const rows = action === 'quick-decision' ? [target.closest<HTMLElement>('[data-decision]')]
          : [...document.querySelectorAll<HTMLElement>('[data-decision]')].filter(row => row.querySelector<HTMLInputElement>('[data-select]')?.checked);
        if (!rows.length) return;
        target.disabled = true;
        const status = target.dataset.status;
        let done = 0;
        try {
          for (const row of rows) {
            await api({ action: 'decision', status, id: row!.dataset.decision, project: row!.dataset.project });
            done++;
          }
        } finally {
          await refresh();
          focusDecision(0);
        }
        toast((done > 1 ? done + ' propositions ' : 'Proposition ') + (status === 'accepted' ? 'retenue' : 'écartée') + (done > 1 ? 's.' : '.'));
      }
      else if (action === 'copy-text') {
        await navigator.clipboard.writeText(target.dataset.text!);
        toast('Copié.');
      }
      else if (action === 'google-check') {
        target.disabled = true;
        try {
          const { checks } = await api({ action: 'googleCheck', project: view.project!.id });
          show('Vérification de la configuration Google', checks.every((check: { ok: boolean }) => check.ok) ? 'Tout fonctionne.' : 'Corrige la première étape en échec, puis vérifie à nouveau.',
            h('ul', { class: 'check-list' }, [
                checks.map((check: { ok: boolean; [key: string]: any }) => h('li', { class: (check.ok ? 'ok' : 'ko') }, [
                glyph(check.ok ? 'check' : 'close'),
                h('span', null, [h('strong', null, [textValue(check.label)]), h('small', null, [textValue(check.detail)])])
              ]))
              ]));
        } finally {
          target.disabled = false;
        }
      }
      else if (action === 'close') dialog.close();
      else if (action === 'logout') await sessionRequest('/api/logout', {});
      else if (action === 'import-brand') {
        const form = target.form;
        const fields = form.elements;
        const note = form.querySelector<HTMLElement>('[data-brand-result]')!;
        target.disabled = true;
        const preview = form.querySelector<HTMLElement>('[data-brand-logo]')!;
        preview.hidden = true;
        fields.useSiteLogo.checked = false;
        preview.querySelector('img')!.removeAttribute('src');
        note.textContent = 'Lecture du site et de ses styles…';
        try {
          const brand = await api({ action: 'importBrand', project: view.project?.id, site: fields.site.value.trim() });
          fields.mode.value = 'manual';
          for (const key of ['background', 'accent', 'font']) if (brand[key]) fields[key].value = brand[key];
          if (brand.logo) {
            preview.querySelector('img')!.src = brand.logo;
            preview.hidden = false;
          }
          if (brand.logo) fields.useSiteLogo.checked = true;
          form.dataset.topic = brand.siteTopic || '';
          form.dataset.topicSite = fields.site.value.trim();
          previewBrand(form);
          note.textContent = 'Détection indicative · ' + [brand.background, brand.accent, brand.font, brand.logo && 'logo'].filter(Boolean).join(' · ') + '. Vérifie avant d’enregistrer.';
        } catch (error) { note.textContent = errorMessage(error); }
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
        const operation = ({ 'workflow-now': 'autonomyNow', 'workflow-pause': 'autonomyPause', 'workflow-retry': 'autonomyRetry' } as Record<string, string>)[action];
        await api({ action: operation, id, project: view.project!.id });
        await refresh();
        if (action === 'workflow-retry') location.hash = detailRoute('mission', id!);
        toast(action === 'workflow-pause' ? 'Workflow mis à jour.' : 'Vérification terminée.');
      }
      else if (action === 'menu') {
        toggleNavigation(!view.menuOpen);
      } else if (action === 'close-menu') {
        toggleNavigation(false);
      } else if (action === 'filter') {
        view.filter = id!;
        render();
        document.querySelector<HTMLButtonElement>('[data-action="filter"][aria-pressed="true"]')?.focus();
      } else if (action === 'proposal' || action === 'run-detail') detail(action, id);
      else if (action === 'first-audit') {
        const agents = items('agents').filter(member => !member.repoIds || member.repoIds.includes(id));
        if (!agents.length) {
          show('Associer un agent au dépôt', 'Configure un agent ayant accès à ce dépôt.', route('agents', 'Configurer les agents'));
          return;
        }
        const suggestion = await api({ action: 'auditSuggestion', project: view.project!.id, repo: id });
        const pm = agents.find(member => /product manager/i.test(member.role!)) || agents[0];
        show('Examiner le démarrage du dépôt', 'Cette analyse produit une proposition en lecture seule.',
          [field('title', 'Mission', suggestion.title), area('instructions', 'Brief', suggestion.instructions), select('agent', 'Agent', agents.map(member => [member.id, member.name + ' · ' + member.role]), pm.id)],
          { action: 'audit', repo: id, submit: 'Lancer l’analyse' });
      }
      else if (action === 'discussion-issue') {
        const { status, issue } = target.dataset;
        const intake = target.closest<HTMLElement>('.discussion-issue')!.querySelector<HTMLInputElement>('[name="intake"]');
        target.disabled = true;
        try {
          await api({ action: 'discussionIssue', project: view.project!.id, id, issue, status,
            ...(status === 'publish' && intake ? { intake: intake.checked ? 'on' : 'off' } : {}) });
        } finally {
          await refresh();
        }
        toast(status === 'publish' ? 'Issue publiée sur GitHub.' : status === 'dismissed' ? 'Issue écartée.' : 'Issue remise à publier.');
      }
      else if (action === 'load-models') await loadTeamModels();
      else if (action === 'retry-analysis') {
        await api({ action: 'retryAnalysis', project: view.project!.id, id });
        dialog.close();
        await refresh();
        toast('Analyse remise en file.');
      }
      else if (action === 'task-detail') location.hash = detailRoute('mission', id!);
      else if (action === 'goal-retry' || action === 'goal-retry-criterion') {
        target.disabled = true;
        await api({ action: action === 'goal-retry' ? 'objectiveRetry' : 'objectiveRetryCriterion', project: view.project!.id, id });
        await refresh();
      } else if (action === 'diagnostics') {
        const { results } = await api({ action: 'diagnostics', project: view.project!.id });
        show('Diagnostic local', 'Outils disponibles sur cette machine.', h('div', { class: 'result' }, [textValue(results.join('\n'))]));
      }
      else if (action === 'task-address-review' || action === 'task-request-review') {
        target.disabled = true;
        await api({ action: action === 'task-address-review' ? 'taskAddressReview' : 'taskRequestReview', id, project: view.project!.id });
        await refresh();
        toast(action === 'task-address-review' ? 'Remarques envoyées au développeur. Sa correction arrivera sur la PR.' : 'Revue redemandée au tech lead. Elle sera publiée sur la PR.');
      }
      else if (action === 'team-skills') {
        target.disabled = true;
        const { updated } = await api({ action: 'teamSkills', project: view.project!.id });
        await refresh();
        toast(updated + (updated > 1 ? ' agents ont maintenant les compétences de leur rôle.' : ' agent a maintenant les compétences de son rôle.'));
      }
      else if (action === 'task-stop') {
        target.disabled = true;
        await api({ action: 'taskStop', id, project: view.project!.id });
        await refresh();
        toast('Mission arrêtée. Le travail réalisé est conservé.');
      }
      else if (action === 'task-continue') {
        target.disabled = true;
        await api({ action: 'taskContinue', id, project: view.project!.id });
        await refresh();
        toast('Nouvelle série lancée : le développeur reprend le travail.');
      }
      else if (action === 'schedule-now' || action === 'task-retry') {
        target.disabled = true;
        const result = await api({ action: action === 'schedule-now' ? 'scheduleNow' : 'taskRetry', id, project: view.project!.id });
        if (dialog.open) dialog.close();
        await refresh();
        if (action === 'schedule-now') location.hash = workspaceRoute('activity');
        toast(missionToast(result.id, action === 'schedule-now' ? 'runs' : 'tasks'));
      }
      else if (action === 'lesson-accept' || action === 'lesson-dismiss') {
        target.disabled = true;
        const draft = byId<HTMLTextAreaElement>('memory-text')?.value;
        await api({ action: 'lesson', status: action === 'lesson-accept' ? 'accepted' : 'dismissed', id, project: view.project!.id });
        await refresh();
        if (draft !== undefined && byId<HTMLTextAreaElement>('memory-text')) byId<HTMLTextAreaElement>('memory-text').value = draft;
        toast(action === 'lesson-accept' ? 'Leçon ajoutée à la mémoire.' : 'Leçon écartée.');
      }
      else if (action === 'lesson-restore') {
        target.disabled = true;
        const draft = byId<HTMLTextAreaElement>('memory-text')?.value;
        await api({ action: 'lessonRestore', id, project: view.project!.id });
        await refresh();
        if (draft !== undefined && byId<HTMLTextAreaElement>('memory-text')) byId<HTMLTextAreaElement>('memory-text').value = draft;
        toast('Leçon rétablie. Elle attend ta validation.');
      }
      else if (action === 'lesson-confirm' || action === 'lesson-review') {
        target.disabled = true;
        const draft = byId<HTMLTextAreaElement>('memory-text')?.value;
        await api({ action: action === 'lesson-confirm' ? 'lessonConfirm' : 'lessonReview', id, project: view.project!.id });
        await refresh();
        if (draft !== undefined && byId<HTMLTextAreaElement>('memory-text')) byId<HTMLTextAreaElement>('memory-text').value = draft;
        toast(action === 'lesson-confirm' ? 'Leçon confirmée.' : 'Leçons comparées à l’historique des dépôts.');
      }
      else if (action === 'accept' || action === 'toggle') {
        target.disabled = true;
        await api({ action: action === 'accept' ? 'decision' : action, status: 'accepted', id, project: view.project!.id });
        if (action === 'accept') dialog.close();
        await refresh();
        if (action === 'toggle') [...document.querySelectorAll<HTMLButtonElement>('[data-action="toggle"]')].find(item => item.dataset.id === id)?.focus();
        toast(action === 'accept' ? 'Proposition retenue.' : 'Planification mise à jour.');
      } else openForm(action, id);
    } catch (error) {
      target.disabled = false;
      toast(errorMessage(error), true);
    }
  });
  async function loadTeamModels() {
    const box = byId('team-model');
    if (!box) return;
    replaceFields(box, h('p', { role: 'status' }, ['Recherche des modèles sur cette machine…']));
    const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    submit.disabled = true;
    try {
      const { models } = await api({ project: view.project?.id, action: 'ollamaModels' });
      if (!models.length) throw new Error('Installe un modèle avec ollama pull puis recharge la liste.');
      if (!box.isConnected || dialog.querySelector<HTMLInputElement>('[name="cli"]')!.value !== 'ollama') return;
      replaceFields(box, select('model', 'Modèle installé', models.map((name: string) => [name, name]), models[0]));
      submit.disabled = false;
    } catch (error) {
      if (box.isConnected && dialog.querySelector<HTMLInputElement>('[name="cli"]')!.value === 'ollama')
        replaceFields(box, [
            h('p', { class: 'form-error' }, [textValue(errorMessage(error))]),
            h('button', { type: 'button', class: 'btn secondary', 'data-action': 'load-models' }, ['Recharger les modèles'])
          ]);
    }
  }
  async function saveIssueDecision(control: HTMLInputElement) {
    const id = control.closest<HTMLElement>('[data-proposal]')!.dataset.proposal;
    const issue = items('inbox').find(item => item.id === id)?.createdIssues?.find((item: { url: string }) => item.url === control.dataset.issueUrl);
    if (!issue) return;
    control.disabled = true;
    try {
      const status = control.value;
      await api({ action: 'issueDecision', project: view.project!.id, id, url: issue.url, status });
      issue.status = status;
      toast('Décision enregistrée.');
    } catch (error) {
      control.value = issue.status || 'pending';
      toast(errorMessage(error), true);
    } finally {
      control.disabled = false;
    }
  }
  document.addEventListener('change', async event => {
    const sourceElement = event.target as EditorControl;
    const intake = sourceElement.dataset?.intake;
    if (intake) intakeDeclined[sourceElement.checked ? 'delete' : 'add'](intake);
    if (view.activeForm?.action === 'publishIssue' && sourceElement.name === 'repo') {
      replaceFields(sourceElement.form.querySelector<HTMLElement>('[data-intake-field]')!, intakeField(sourceElement.value, view.activeForm.id));
    }
    if (sourceElement.name === 'intent' && sourceElement.form?.id === 'ask-form') {
      const direct = sourceElement.value === 'direct';
      sourceElement.form.querySelector<HTMLElement>('[data-direct-hint]')!.hidden = !direct;
      sourceElement.form.querySelector<HTMLElement>('[data-ask-hint]')!.hidden = direct;
    }
    if (sourceElement.name === 'direct' && sourceElement.form?.id === 'action-form') {
      const direct = sourceElement.value === 'on';
      sourceElement.form.querySelector<HTMLElement>('[data-direct-note]')!.hidden = !direct;
      const review = sourceElement.form.querySelector<HTMLElement>('[data-review-fields]');
      if (review) review.hidden = direct;
    }
    if (view.activeForm?.action === 'videoPlan' && ['sourceMode', 'motionMode'].includes(sourceElement.name)) {
      const form = sourceElement.form;
      const creative = form.elements.sourceMode?.value === 'creative';
      const directed = form.elements.motionMode.value !== 'auto';
      if (form.elements.sourceMode) {
        form.querySelector<HTMLElement>('[data-video-text]')!.hidden = creative;
        form.querySelector<HTMLElement>('[data-video-creative]')!.hidden = !creative;
      }
      form.elements.agent.options[0].textContent = creative ? 'Choisi automatiquement' :
        directed ? 'Conserver le texte · agent pour les animations' : 'Découper mon texte · sans modèle';
      form.querySelector<HTMLButtonElement>('button[type="submit"]')!.textContent = creative ? 'Proposer une vidéo' : 'Préparer le scénario';
      view.activeForm.submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!.textContent;
    }
    if (view.activeForm?.action === 'videoPlan' && sourceElement.name === 'agent') {
      dialog.querySelector<HTMLElement>('[data-video-direction]')!.hidden = !sourceElement.value;
    }
    if (view.activeForm?.action === 'repoTest' && sourceElement.form?.id === 'action-form' && sourceElement.name === 'mode') {
      const local = sourceElement.value === 'local';
      sourceElement.form.querySelector<HTMLElement>('[data-container-test]')!.hidden = local;
      sourceElement.form.querySelector<HTMLElement>('[data-local-test]')!.hidden = !local;
    }
    if (view.activeForm?.action === 'discussionSend' && sourceElement.form?.id === 'action-form' && sourceElement.name === 'agent') {
      replaceFields(byId('discussion-context'), discussionRepoField(jobAgent(sourceElement.value)!));
    }
    if (view.activeForm?.action === 'publishIssue' && sourceElement.form?.id === 'action-form' && sourceElement.name === 'repo') {
      replaceFields(byId('takeover-field'), takeoverField(view.project!.autonomy, sourceElement.value));
    }
    if (view.activeForm?.action === 'discussionDeliver' && sourceElement.form?.id === 'action-form' && sourceElement.name === 'repo') {
      replaceFields(byId('discussion-team'), discussionTeamFields(sourceElement.value));
    }
    if (sourceElement.matches('[data-issue-url]')) {
      void saveIssueDecision(sourceElement);
      return;
    }
    const pullForm = sourceElement.form?.querySelector<HTMLElement>('[data-pull-requests]') && sourceElement.form;
    if (pullForm && sourceElement.name === 'repo') void loadPullRequests(pullForm);
    if (pullForm && sourceElement.name === 'pullRequest') {
      const manual = sourceElement.value === 'manual';
      toggleManualPullNumber(pullForm, manual);
      if (manual) pullForm.elements.number.focus();
    }
    if (view.activeForm?.action === 'setupProject' && sourceElement.name === 'testMode') {
      sourceElement.form.querySelector<HTMLElement>('[data-container-test]')!.hidden = sourceElement.value !== 'container';
      return;
    }
    if (sourceElement.matches('[data-select-all]')) {
      for (const box of document.querySelectorAll<HTMLInputElement>('[data-select]')) box.checked = sourceElement.checked;
    }
    if (sourceElement.matches('[data-select], [data-select-all]')) {
      const selected = document.querySelectorAll<HTMLInputElement>('[data-select]:checked').length;
      for (const control of document.querySelectorAll<HTMLButtonElement>('[data-action="batch-decision"]')) control.disabled = !selected;
      return;
    }
    if (['prepareTeam', 'prepareAssistant', 'setupProject', 'welcome'].includes(view.activeForm?.action!) && sourceElement.name === 'cli') {
      if (sourceElement.value === 'ollama') void loadTeamModels();
      else {
        replaceFields(byId('team-model'), modelField('model', 'Modèle facultatif', '', 'cli', sourceElement.value, false));
        dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = false;
      }
      return;
    }
    if (sourceElement.name === 'profiles') sourceElement.closest('fieldset')!.querySelector<HTMLElement>('[data-team]')!.hidden = !sourceElement.checked;
    if (sourceElement.form?.querySelector<HTMLElement>('[data-brand-preview]')) previewBrand(sourceElement.form);
    if (sourceElement.name === 'module-dev') {
      const form = sourceElement.form;
      form.querySelector<HTMLElement>('[data-dev-mode]')?.toggleAttribute('hidden', !sourceElement.checked);
      const source = form.querySelector<HTMLElement>('[data-dev-source]');
      if (source) {
        source.hidden = !sourceElement.checked;
        const hasSource = sourceElement.checked && !['none', 'new'].includes(form.elements.source.value);
        form.elements.sourcePath.required = hasSource;
        form.elements.githubUrl.required = hasSource && form.elements.source.value === 'github';
      }
      return;
    }
    if (sourceElement.name === 'source' && view.activeForm?.action === 'repo') {
      const form = sourceElement.form;
      const created = sourceElement.value === 'new';
      form.querySelector<HTMLElement>('[data-new-repo]')!.hidden = !created;
      form.elements.name.required = !created;
      form.elements.path.required = !created;
      form.querySelector<HTMLInputElement>('[name="name"]')!.placeholder = created ? 'Par défaut, le nom du projet' : 'organisation / dépôt';
      form.querySelector<HTMLInputElement>('[name="path"]')!.closest('label')!.firstChild!.textContent = created ? 'Dossier parent, ~/LocalAITeam par défaut' : 'Chemin local absolu';
      return;
    }
    if (sourceElement.name === 'source') {
      const form = sourceElement.form;
      const github = sourceElement.value === 'github';
      const hasSource = sourceElement.value !== 'none';
      form.querySelector<HTMLElement>('[data-github-source]')!.hidden = !github;
      form.elements.githubUrl.required = github;
      form.querySelector<HTMLElement>('[data-source-path]')!.hidden = !hasSource;
      form.elements.sourcePath.required = hasSource;
      const created = sourceElement.value === 'new';
      form.querySelector<HTMLElement>('[data-new-source]')!.hidden = !created;
      // A new repository goes to ~/LocalAITeam unless another parent folder is given.
      form.elements.sourcePath.required = hasSource && !created;
      form.querySelector<HTMLElement>('[data-source-path] label')!.firstChild!.textContent = github || created ? 'Dossier parent' : 'Chemin du dossier Git';
      form.querySelector<HTMLElement>('[data-source-hint]')!.textContent = github
        ? 'Le dépôt sera cloné dans un nouveau sous-dossier portant son nom.'
        : created ? 'Laisse vide pour le créer dans ~/LocalAITeam. Le dossier du dépôt ne doit pas exister.'
          : 'Choisis un dépôt déjà cloné ou saisis son chemin absolu.';
    }
    if (sourceElement.name === 'day') {
      dialog.querySelector<HTMLElement>('[data-fixed-time]')!.hidden = ['available', 'hourly'].includes(sourceElement.value);
    }
    if (sourceElement.name === 'issueSource') {
      dialog.querySelector<HTMLElement>('[data-workflow-label]')!.hidden = sourceElement.value === 'unassigned';
    }
    if (sourceElement.closest<HTMLElement>('#action-form')) {
      for (const field of dialog.querySelectorAll<HTMLElement>('.model-field')) {
        const defaultReviewer = field.dataset.from === 'updateReviewer' && !sourceElement.form.elements.updateReviewer.value;
        if (field.dataset.from !== sourceElement.name && !(defaultReviewer && sourceElement.name === 'agent')) continue;
        const selected = defaultReviewer ? sourceElement.form.elements.agent.value : sourceElement.value;
        const agent = field.dataset.agent === 'true' ? jobAgent(selected) : null;
        const input = field.querySelector('input')!;
        input.placeholder = agent?.model || 'Par défaut du CLI';
        input.value = '';
        replaceFields(field.querySelector('datalist')!, modelOptions(agent?.cli || sourceElement.value));
      }
    }
    if (sourceElement.name === 'repoScope') {
      dialog.querySelector<HTMLElement>('.repo-choices')!.hidden = sourceElement.value !== 'selected';
      return;
    }
    if (sourceElement.dataset.mailProject) {
      try {
        await api({ action: 'mailMark', project: view.project!.id, message: sourceElement.dataset.mailProject, linkProject: sourceElement.value });
        await refresh();
        toast('Conversation liée au projet.');
      } catch (error) { toast(errorMessage(error), true); }
      return;
    }
    if (sourceElement.id === 'inbox-scope') {
      view.inboxScope = sourceElement.value;
      render();
      byId('inbox-scope')?.focus();
      return;
    }
    if (sourceElement.id !== 'project-switch') return;
    if (sourceElement.value === 'new') {
      sourceElement.value = view.project?.type === 'assistant' ? '' : view.project?.id || '';
      openForm('project');
    } else {
      rememberProject(sourceElement.value);
      view.filter = 'pending';
      showWorkspace();
      byId('project-switch')?.focus();
    }
  });
  document.addEventListener('load-models', () => { void loadTeamModels(); });
  // Keyboard triage in « À décider »: j/k move between rows, x selects, a retains, e dismisses, Enter opens.
  function decisionRows() {
    return [...document.querySelectorAll<HTMLElement>('.decision-list > .decision-row, .decision-list > .data-row')];
  }
  function focusDecision(index: number) {
    const rows = decisionRows();
    if (!rows.length) return;
    const row = rows[Math.max(0, Math.min(index, rows.length - 1))];
    (row.matches('.data-row') ? row : row.querySelector<HTMLElement>('.data-row'))?.focus();
  }
  document.addEventListener('keydown', event => {
    const sourceElement = event.target as EditorControl;
    if (dialog.open || event.isComposing) return;
    if (view.menuOpen && event.key === 'Escape') {
      toggleNavigation(false);
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && sourceElement.matches('#ask-text, #discussion-message')) {
      event.preventDefault();
      const form = sourceElement.form;
      if (!event.repeat && !form.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled) form.requestSubmit();
      return;
    }
    if (view.page !== 'inbox' || view.menuOpen || event.metaKey || event.ctrlKey || event.altKey) return;
    if (sourceElement.closest<HTMLElement>('input, textarea, select, [contenteditable]')) return;
    const rows = decisionRows();
    const current = rows.findIndex(row => row.contains(document.activeElement));
    const row = rows[current];
    if (event.key === 'j' || event.key === 'k') {
      event.preventDefault();
      focusDecision(current < 0 ? 0 : current + (event.key === 'j' ? 1 : -1));
    } else if (event.key === 'x' && row?.querySelector<HTMLInputElement>('[data-select]')) {
      const box = row.querySelector<HTMLInputElement>('[data-select]')!;
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    } else if ((event.key === 'a' || event.key === 'e') && row?.querySelector<HTMLButtonElement>('[data-action="quick-decision"]')) {
      event.preventDefault();
      row.querySelector<HTMLButtonElement>('[data-action="quick-decision"][data-status="' + (event.key === 'a' ? 'accepted' : 'dismissed') + '"]')!.click();
    }
  });
  document.addEventListener('input', event => {
    const sourceElement = event.target as EditorControl;
    if (sourceElement.id === 'list-search') {
      view.searches.set(view.page, sourceElement.value);
      filterList(sourceElement);
    }
    const form = sourceElement.form;
    if (form?.id === 'ask-form') {
      view.askDrafts.set(view.project!.id, { text: form.elements.text.value, intent: form.elements.intent?.value });
    }
    if (sourceElement.id === 'discussion-message') discussionDrafts.set(sourceElement.form.dataset.id!, sourceElement.value);
  });
  // The request box of the home page: the service chooses between discussion, objective and mission.
  document.addEventListener('submit', async event => {
    const sourceElement = event.target as EditorForm;
    const form = sourceElement;
    if (form.id !== 'ask-form') return;
    event.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const errorBox = form.querySelector<HTMLElement>('.form-error')!;
    submit.disabled = true;
    errorBox.hidden = true;
    const project = view.project!.id;
    const text = form.elements.text.value;
    const intent = form.elements.intent?.value || 'auto';
    const submitLabel = Array.from(submit.childNodes);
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
      toast(({ discussion: 'Question envoyée : la réponse arrive dans la discussion.', objective: view.project.objectiveMode === 'draft' ? 'Objectif confié : l’équipe prépare le plan et ira jusqu’à la PR brouillon.' : 'Objectif confié : le plan te sera soumis.', mission: missionToast(result.id, 'tasks') } as Record<string, string>)[result.kind]);
    } catch (error) {
      errorBox.textContent = errorMessage(error);
      errorBox.hidden = false;
    } finally {
      submit.replaceChildren(...submitLabel);
      submit.disabled = false;
    }
  });
  document.addEventListener('submit', async event => {
    const sourceElement = event.target as EditorForm;
    const form = sourceElement;
    if (!['action-form', 'memory-form', 'discussion-form'].includes(form.id)) return;
    event.preventDefault();
    const config: FormAction | null = form.id === 'memory-form' ? { action: 'memory' } :
      form.id === 'discussion-form' ? { action: 'discussionSend', id: form.dataset.id } : view.activeForm;
    if (!config) return;
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const errorBox = form.querySelector<HTMLElement>('.form-error');
    submit.disabled = true;
    if (errorBox) errorBox.hidden = true;
    try {
      const { pullRequest, ...values }: Record<string, any> = Object.fromEntries(new FormData(form));
      if (config.action === 'videoPlan') submit.textContent = 'Préparation en cours…';
      // An unticked box is absent from the form data: publishing without the workflow is an explicit choice.
      if (config.action === 'publishIssue' && form.elements.intake) values.intake = form.elements.intake.checked ? 'on' : 'off';
      if (config.action === 'videoRender') {
        values.scenes = [...form.querySelectorAll<HTMLElement>('.video-scene')].map(row => {
          const style = row.querySelector<HTMLInputElement>('[name="sceneStyle"]')!.value;
          const title = row.querySelector<HTMLInputElement>('[name="sceneTitle"]')!.value;
          const text = row.querySelector<HTMLInputElement>('[name="sceneText"]')!.value;
          return style === 'motion' ? { title, text, style: row.dataset.style, motion: JSON.parse(row.dataset.motion!) }
            : { title, text, style };
        });
        delete values.sceneTitle;
        delete values.sceneText;
        delete values.sceneStyle;
        values.music = values.music === 'on';
      }
      if (config.action === 'welcome') {
        values.modules = new FormData(form).getAll('profiles');
        values.team = [...form.querySelectorAll<HTMLElement>('[data-team]:not([hidden]) [data-member]')].filter(row => row.querySelector('input')!.checked)
          .map(row => ({ profile:row.closest<HTMLElement>('[data-team]')!.dataset.team, name:row.querySelector<HTMLInputElement>('[name="member"]')!.value, role:row.querySelector<HTMLInputElement>('[name="role"]')!.value }));
      }
      if (config.action === 'agent' && view.project!.catalog) values.capabilities = new FormData(form).getAll('capabilities');
      if (config.action === 'campaign') values.formats = new FormData(form).getAll('formats');
      if (config.kind === 'pull' && pullRequest && pullRequest !== 'manual') values.number = pullRequest;
      if (config.action === 'brand') {
        if (form.dataset.topicSite === String(values.site).trim()) values.siteTopic = form.dataset.topic;
        const logo = values.logo instanceof File ? values.logo : undefined;
        const siteLogo = values.useSiteLogo && !logo?.size && !values.removeLogo
          ? form.querySelector<HTMLImageElement>('[data-brand-logo] img') : null;
        delete values.useSiteLogo;
        if (logo?.size || siteLogo) {
          if (siteLogo) {
            await siteLogo.decode();
            if (siteLogo.naturalWidth * siteLogo.naturalHeight > 16000000) throw new Error('Logo trop grand.');
          } else if (logo!.size > 4000000 || !['image/png','image/jpeg'].includes(logo!.type)) {
            throw new Error('Choisis un PNG ou JPEG de 4 Mo maximum.');
          }
          const bitmap = await createImageBitmap(siteLogo || logo!);
          const canvas = document.createElement('canvas');
          const ratio = Math.min(1, 150 / bitmap.width, 72 / bitmap.height);
          canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
          canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
          canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          bitmap.close();
          values.logo = canvas.toDataURL();
        } else delete values.logo;
      }
      if (config.action === 'project') {
        values.modules = ['dev', 'communication', 'assistant'].filter(module => values['module-' + module] === 'on');
        if (!Array.isArray(values.modules) || !values.modules.includes('dev')) values.source = 'none';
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
          h('label', null, [
              'Fiche transmise aux agents',
              h('textarea', { name: 'text', rows: '18', maxlength: '6000', required: true, value: textValue(result.text) })
            ]), { action: 'contextSave', submit: 'Ajouter à la mémoire' });
        return;
      }
      if (['project','welcome'].includes(config.action)) {
        rememberProject(result.id);
        if (!config.id) {
          history.replaceState(null, '', '#overview');
          view.page = 'overview';
        }
      }
      if (form.id === 'discussion-form' && discussionDrafts.get(config.id!) === values.message) discussionDrafts.delete(config.id!);
      if (dialog.open) dialog.close();
      await refresh();
      if (config.action === 'contextSave') toast('Contexte enregistré : tous les agents du projet le recevront.');
      if (config.action === 'welcome') {
        openForm('discussion-new', result.agent);
        const profile = values.team[0].profile;
        const module = dialog.querySelector<HTMLInputElement>('[name="module"]');
        if (module) module.value = profile;
        dialog.querySelector<HTMLInputElement>('[name="message"]')!.value = ({
          dev:'Quelles questions devons-nous clarifier avant de développer ce projet ?',
          assistant:'Comment organiser ma journée et mes prochaines relances ?',
          communication:'Quels angles proposerais-tu pour présenter notre projet ?'
        } as Record<string, string>)[profile];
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
      else if (config.action === 'taskReviewDirect') toast('Revue demandée');
      else if (config.action === 'taskAllowSecrets') toast('Valeurs acceptées. La mission reprend.');
      else if (config.action === 'taskAllowDependencies') toast('Dépendances acceptées. La mission reprend.');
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
        errorBox.textContent = errorMessage(error);
        errorBox.hidden = false;
      } else toast(errorMessage(error), true);
    } finally {
      if (config.action === 'contextDraft') submit.textContent = 'Analyser';
      if (config.action === 'videoPlan') submit.textContent = config.submit!;
      submit.disabled = false;
    }
  });
  function missionToast(id: string, kind: 'runs' | 'tasks') {
    return (items(kind) as { id: string; status: string }[]).find(item => item.id === id)?.status === 'queued' ? 'Mission en file d’attente.' : 'Mission lancée.';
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
    if (view.state) {
      syncProject();
      if (view.state.scopedProject && (view.state.scopedProject !== view.project?.id || ['overview','inbox'].includes(view.page))) {
        void refresh().then(openLinkedProposal).catch(error => toast(errorMessage(error), true));
        return;
      }
      render();
      openLinkedProposal();
    }
    window.scrollTo(0, 0);
  }
  // Real activity, not an open tab, tells a visit: a window left open all night still gets its recap.
  let activity = 0;
  function noteActivity() {
    const now = Date.now();
    if (now - activity < 30_000) return;
    activity = now;
    const since = recordVisit(localStorage, now);
    if (since === view.since) return;
    view.since = since;
    if (view.state && !locked && !dialog.open && view.page === 'overview') render();
  }
  if (!isPreview) {
    noteActivity();
    for (const event of ['pointermove', 'pointerdown', 'keydown']) document.addEventListener(event, noteActivity, { passive: true });
  }
  window.addEventListener('hashchange', navigate);
  navigate();
  // The event stream opens only once the state could be read, hence with a valid session.
  const open = () => refresh().then(() => {
    openLinkedProposal();
    follow();
    if (!isPreview && !view.project && !view.state!.projects.length && !localStorage.getItem('lat-welcome')) void welcome();
  }).catch(error => { if (!locked) ui.loadingError(errorMessage(error)); });
  void open();
  // The API answers this even when the worker is stopped or frozen, unlike every other read.
  let outage: Outage | null = null;
  async function restartWorker() {
    const response = await fetch('/api/worker/restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    // 409: it came back in the meantime, which the next check shows.
    if (!response.ok && response.status !== 409) throw new Error('Relance impossible. Redémarre le service.');
  }
  async function watchWorker() {
    try {
      if (!document.hidden && !locked) {
        const response = await fetch('/api/worker', { signal: AbortSignal.timeout(5000) });
        const known = response.ok ? (await response.json() as { outage?: Outage }).outage : undefined;
        const before = outage;
        // An ordinary restart takes about a second and needs no explanation.
        outage = known && (before || known.seconds >= 3) ? known : null;
        ui.workerWarning(outage, restartWorker);
        if (before && !outage && response.ok) {
          toast('Le travail des agents peut reprendre.');
          if (view.state) markStale();
          else void open();
        }
      }
    } catch { /* The API itself is unreachable: the connection warning says so. */ }
    setTimeout(watchWorker, outage ? 2000 : 5000);
  }
  if (!isPreview) void watchWorker();
  // The service announces each state change on /api/events. A change that arrives while a dialog
  // is open or the tab is hidden is applied as soon as the view can be redrawn.
  let stale = false;
  let refreshing = false;
  async function applyRemoteState() {
    // During an outage every read fails; the end of the outage marks the view stale.
    if (!stale || outage || refreshing || !view.state || dialog.open || view.page === 'memory' || document.hidden) return;
    stale = false;
    refreshing = true;
    const current = generation;
    try {
      const next = await api();
      if (locked || current !== generation || (next.scopedProject && (next.scopedProject !== view.project?.id || ['overview','inbox'].includes(view.page)))) {
        stale = !locked;
        return;
      }
      if (JSON.stringify(next) !== JSON.stringify(view.state)) {
        view.state = next;
        syncProject();
        render();
      }
    } catch {
      // The stream reconnects after a service restart and marks the view stale again.
      stale = true;
    } finally {
      refreshing = false;
    }
  }
  const markStale = () => { stale = true; void applyRemoteState(); };
  let stopFollowing: (() => void) | undefined;
  function follow() {
    stopFollowing?.();
    let disconnect: (() => void) | undefined;
    if (!isPreview && typeof EventSource === 'function') {
      const status = (live: boolean) => {
        byId('connection-warning').hidden = live;
        if (live || view.state?.serverMode) markStale();
      };
      disconnect = ui.followChanges(markStale, status);
    }
    const timer = disconnect ? setInterval(applyRemoteState, 1000) : setInterval(markStale, 2500);
    stopFollowing = () => { disconnect?.(); clearInterval(timer); };
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void applyRemoteState(); });
  dialog.addEventListener('close', () => { dialog.querySelector('audio')?.pause(); void applyRemoteState(); });
}
