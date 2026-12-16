import { hasDev, button, chip, dateLabel, empty, engines, esc, heading, icon, isPreview, items, jobAgent, modes, route, section, view } from './ui.js';
import { detailRoute } from './missions.js';

const journalLabels = { analysis: ['Analyse', 'lilac'], decision: ['Décision', ''], issue: ['Issue', 'mint'], mission: ['Mission', 'lilac'], review: ['Revue', 'lilac'],
  publication: ['Publication', 'green'], merge: ['Merge', 'green'], failure: ['Échec', 'rose'], lesson: ['Leçon', 'peach'] };
const staleReason = review => review.missing.length && review.commits < 3 ? 'Ses fichiers n’existent plus.'
  : review.commits + ' commits sur ses fichiers depuis sa validation' + (review.missing.length ? ', ' + review.missing.length + ' fichier(s) supprimé(s)' : '') + '.';
function lessonRows(list) {
  const lessons = items('lessons');
  const byId = new Map(lessons.map(lesson => [lesson.id, lesson]));
  const tasks = new Map(items('tasks').filter(task => !task.confidential).map(task => [task.id, task]));
  const active = lessons.filter(lesson => lesson.status === 'accepted' && !lesson.replacedBy);
  return '<div class="rows">' + list.map(lesson => {
    const pending = lesson.status === 'pending';
    const duplicates = (view.state.lessonDuplicates || []).filter(pair => pair.includes(lesson.id))
      .map(pair => byId.get(pair.find(id => id !== lesson.id))).filter(Boolean);
    const mergeable = duplicates.some(other => (!pending || other.status === 'pending') && (!other.decision || lesson.decision));
    const counts = view.state.lessonOutcomes?.[lesson.id];
    const countLine = (label, row) => '<small>' + label + ' · ' + (row?.transmissions || 0) + ' transmissions · ' +
      (row?.firstPass || 0) + ' fusions au premier passage · ' + (row?.corrections || 0) + ' missions avec corrections demandées</small>';
    const decision = lesson.decision;
    const replaced = lesson.replacedBy;
    return '<div class="data-row lesson-row"><div class="row-text"><strong>' + esc(lesson.text) + '</strong><small>' +
    esc([lesson.manual ? 'Ajoutée par toi' : jobAgent(lesson.agent)?.name, lesson.origin, dateLabel(lesson.date)].filter(Boolean).join(' · ')) + '</small>' +
    (lesson.files?.length ? '<small>' + esc('Fichiers · ' + lesson.files.join(', ')) + '</small>' : '') +
    (lesson.missions || []).filter(id => tasks.has(id)).map(id => route(detailRoute('mission', id), tasks.get(id).title)).join('') +
    (decision ? '<details><summary>Fiche de décision</summary><p>' + esc(decision.author + ' · ' + dateLabel(decision.date)) +
      '</p><p>Raison · ' + esc(decision.reason || 'Non renseignée') +
      '</p><p>Alternatives écartées · ' + esc(decision.alternatives || 'Non renseignées') + '</p></details>' : '') +
    (replaced ? '<small>' + (replaced.merged ? 'Fusionnée dans · ' : 'Remplacée par · ') +
      esc(byId.get(replaced.id)?.text) + '</small>' : '') +
    lessons.filter(other => other.replacedBy?.id === lesson.id)
      .map(other => '<small>' + (other.replacedBy.merged ? 'Intègre · ' : 'Remplace · ') + esc(other.text) + '</small>').join('') +
    (lesson.contradicts || []).map(link => '<small>Contredit · ' + esc(byId.get(link.id)?.text) + '</small>').join('') +
    duplicates.map(other => '<small>Quasi-doublon possible · ' + esc(other.text) + '</small>').join('') +
    (!pending ? countLine('Pertinent', counts?.pertinent) + countLine('Récent', counts?.recent) : '') +
    (!replaced && lesson.review?.stale ? '<small class="form-error">' + esc(staleReason(lesson.review)) + '</small>' : '') + '</div>' +
    (replaced ? '<div class="page-actions">' + button('Rétablir', 'lesson-restore', '', 'secondary', lesson.id) + '</div>' : '<div class="page-actions">' +
      (mergeable ? button('Fusionner dans cette leçon', 'lesson-merge', '', 'secondary', lesson.id) : '') +
      (pending ? button('Écarter', 'lesson-dismiss', '', 'secondary', lesson.id) + button('Retenir', 'lesson-accept', 'check', 'primary', lesson.id) :
        (active.length > 1 ? button('Remplacer une leçon', 'lesson-replace', '', 'secondary', lesson.id) : '') +
        (active.some(other => other.id !== lesson.id && !lesson.contradicts?.some(link => link.id === other.id)) ?
          button('Signaler une contradiction', 'lesson-contradict', '', 'secondary', lesson.id) : '') +
        button('Retirer', 'lesson-dismiss', '', 'secondary', lesson.id) +
        (lesson.review?.stale ? button('Toujours valable', 'lesson-confirm', 'check', 'primary', lesson.id) : '')) + '</div>') + '</div>';
  }).join('') + '</div>';
}
function memoryPage(notes) {
  const pending = items('lessons').filter(item => item.status === 'pending' && !item.replacedBy);
  const accepted = items('lessons').filter(item => item.status === 'accepted' && !item.replacedBy && !item.review?.stale);
  const stale = items('lessons').filter(item => item.status === 'accepted' && !item.replacedBy && item.review?.stale);
  const replaced = items('lessons').filter(item => item.replacedBy);
  const journal = items('journal').slice(0, 60);
  return heading('Mémoire du projet', 'Ce que l’équipe sait du projet. Les agents reçoivent des extraits des notes, des leçons retenues et du journal selon leur mission.', isPreview || !items('agents').length ? '' : button('Contexte du projet', 'context', 'book', 'primary')) +
    (pending.length ? section('Leçons à valider', 'Elles entrent en mémoire après ta validation.', lessonRows(pending)) : '') +
    (stale.length ? section('Leçons à revalider', 'Leurs fichiers ont beaucoup changé depuis leur validation. Les agents les reçoivent avec cet avertissement jusqu’à ta décision.', lessonRows(stale)) : '') +
    section('Leçons retenues', 'Les chiffres décrivent une corrélation entre les transmissions et les résultats des missions. Chaque mission compte une fois par leçon.',
      accepted.length ? lessonRows(accepted) : empty('book', 'Aucune leçon pour le moment', 'Valide celles des agents ou ajoute les tiennes.'),
      '<div class="page-actions">' + (hasDev() && !isPreview && accepted.some(item => item.files?.length) ? button('Vérifier maintenant', 'lesson-review', 'clock', 'secondary') : '') +
        button('Ajouter', 'lesson-add', 'plus', 'secondary') + '</div>') +
    (replaced.length ? section('Leçons remplacées et fusionnées', 'Historique des leçons retirées de la transmission.', lessonRows(replaced)) : '') +
    (!isPreview && !view.project.sample ? section('Partager la mémoire', hasDev() ? 'Exporte les notes et les leçons retenues, puis versionne le fichier dans .local-ai-team/memoire.md. Une autre installation l’importe depuis le dépôt : les leçons y attendent une validation.' : 'Télécharge les notes et les leçons retenues au format Markdown.',
      '<div class="page-actions"><a class="btn secondary" href="/api/memory/export?project=' + encodeURIComponent(view.project.id) + '" download>' + icon('arrow') + 'Exporter</a>' +
      (hasDev() && items('repos').some(repo => repo.path) ? button('Importer depuis un dépôt', 'memory-import', 'branch', 'secondary') : '') + '</div>') : '') +
    '<form class="panel memory" id="memory-form"><label for="memory-text">Notes partagées · Markdown</label><textarea id="memory-text" name="text" rows="12" maxlength="24000" placeholder="Contexte, architecture, glossaire, décisions de fond.">' +
    esc(notes) + '</textarea>' +
    '<div class="form-actions"><button class="btn primary" type="submit">' + icon('check') + 'Enregistrer</button></div></form>' +
    section('Journal de l’équipe', 'Les événements du projet, conservés en intégralité dans .data/' + esc(view.project.id) + '-journal.md.',
      journal.length ? '<div class="rows">' + journal.map(entry => {
        const [label, tone] = journalLabels[entry.kind] || [entry.kind, ''];
        return '<div class="data-row"><span class="row-text"><strong>' + esc(entry.title) + '</strong><small>' + esc([dateLabel(entry.date), entry.detail].filter(Boolean).join(' · ')) + '</small>' +
          (entry.links || []).filter(url => /^https:\/\/github\.com\//.test(url || '')).map(url => '<a class="text-link" href="' + esc(url) + '" target="_blank" rel="noreferrer">' +
            esc(url.replace('https://github.com/', '')) + icon('arrow') + '</a>').join('') + '</span>' + chip(label, tone) + '</div>';
      }).join('') + '</div>' : empty('activity', 'Le journal est vide', 'Les analyses, décisions, missions et publications s’y inscriront.'));
}

function usagePanel() {
  const usage = view.project.modelUsage;
  const status = view.project.engineStatus || [];
  const reserved = view.project.budget?.dailyCalls;
  const time = date => new Date(date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const engineRows = status.map(item => '<div class="data-row"><span class="row-text"><strong>' + esc(engines[item.engine] || item.engine) + '</strong><small>' +
    esc(item.engine === 'ollama' ? item.today + ' appels aujourd’hui · local, sans quota'
      : item.today + ' appels aujourd’hui, dont ' + item.projectToday + ' pour ce projet' +
        (item.limitsThisWeek ? ' · limite atteinte ' + item.limitsThisWeek + ' fois en 7 jours, la dernière ' + dateLabel(item.lastLimit) : ' · aucune limite atteinte en 7 jours')) +
    '</small>' + (item.paused ? '<small class="form-error">' + esc('En pause jusqu’à ' + time(item.paused.until) + ' · ' + item.paused.detail) + '</small>' : '') + '</span>' +
    (item.paused ? (isPreview ? chip('En pause', 'rose') : button('Reprendre maintenant', 'resume-engine', 'play', 'secondary', item.engine)) : chip(item.engine === 'ollama' ? 'Local' : 'Disponible', 'mint')) +
    '</div>').join('');
  const qualityRows = (usage?.models || []).filter(model => model.missions).map(model => '<div class="data-row"><span class="row-text"><strong>' +
    esc([jobAgent(model.agent)?.name, engines[model.engine] || model.engine, model.model].filter(Boolean).join(' · ')) + '</strong><small>' +
    esc(model.missions + ' mission' + (model.missions > 1 ? 's' : '') + ' · ' + model.mergedWithoutRetry + ' fusionnée' + (model.mergedWithoutRetry > 1 ? 's' : '') + ' au premier passage') +
    '</small></span></div>').join('');
  return status.length ? section('Abonnements et quotas',
    (reserved ? 'Part réservée à ce projet : ' + reserved + ' appels par jour, ' + (usage?.today ?? 0) + ' utilisés aujourd’hui.' : 'Les missions utilisent tes abonnements, sans part réservée.') +
      ' Quand un CLI atteint sa limite, son moteur se met en pause jusqu’au reset.',
    '<div class="rows">' + engineRows + '</div>' + (qualityRows ? '<h3 class="panel-subheading">Livraison par agent</h3><div class="rows">' + qualityRows + '</div>' : ''),
    hasDev() ? '' : button('Plafond quotidien', 'project-budget', 'edit')) : '';
}

function workflowPage() {
  const settings = view.project.autonomy;
  const enabled = settings && settings.mode !== 'manual';
  const poll = view.project.poll;
  return heading('Workflow GitHub', 'Définis jusqu’où l’équipe peut aller après la prise en charge d’une issue.') +
    (view.project.sample ? '<section class="panel standalone">' + empty('branch', 'Configure un projet réel', isPreview ?
      'Lance le service local avec npm start pour activer ce workflow.' : 'Associe un clone GitHub pour activer ce workflow.') +
      (!isPreview ? '<div class="panel-cta">' + button('Créer un projet réel', 'project', 'plus', 'primary') + '</div>' : '') + '</section>' : '') +
    section('Niveau d’autonomie', 'Les agents prennent en charge les issues des dépôts sélectionnés.',
      '<div class="workflow-body"><div class="workflow-steps">' + ['Issue', 'Développement', 'Tests', 'Revue', 'PR', 'CI et merge'].map(label =>
        '<span>' + esc(label) + '</span>').join('') + '</div>' + '<dl><div><dt>Mode</dt><dd>' +
        esc(modes[settings?.mode || 'manual']) + (settings?.paused ? ' · En pause' : '') + '</dd></div>' +
        (enabled ? '<div><dt>Issues prises en charge</dt><dd>' + esc(settings.issueSource === 'unassigned' ? 'Issues ouvertes non assignées' : 'Label ' + settings.label) + '</dd></div><div><dt>Agents</dt><dd>' +
          esc([(settings.developers ?? [settings.developer]).map(id => jobAgent(id)?.name).filter(Boolean).join(', '), jobAgent(settings.reviewer)?.name].filter(Boolean).join(' → ')) + '</dd></div>' +
          (settings.branches && Object.keys(settings.branches).length ? '<div><dt>Branche de travail</dt><dd>' + esc(Object.values(settings.branches).join(', ')) + '</dd></div>' : '') +
          '<div><dt>Missions en parallèle</dt><dd>' + esc(settings.mode === 'merge' ? '1 · merge autonome' : String(settings.parallel ?? 1)) + '</dd></div>' : '') +
        '<div><dt>Dernier contrôle</dt><dd>' + esc(poll ? poll.detail + ' · ' + dateLabel(poll.date) : 'En attente') + '</dd></div></dl>' +
        (!view.project.sample ? '<div class="page-actions">' + button('Configurer', 'autonomy', 'edit', 'primary') +
          (enabled ? button(settings.paused ? 'Reprendre' : 'Mettre en pause', 'workflow-pause', 'clock') +
            (!settings.paused ? button('Vérifier maintenant', 'workflow-now', 'play') : '') : '') + '</div>' : '') + '</div>') + usagePanel();
}

export { memoryPage, usagePanel, workflowPage };
