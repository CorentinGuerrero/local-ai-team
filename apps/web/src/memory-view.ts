import { hasDev, button, chip, dateLabel, empty, engines, esc, isPreview, items, jobAgent, modes, route, section, view } from './ui.js';
import { detailRoute } from './missions.js';

const journalLabels = { analysis: ['Analyse', 'lilac'], decision: ['Décision', ''], issue: ['Issue', 'mint'], mission: ['Mission', 'lilac'], review: ['Revue', 'lilac'],
  publication: ['Publication', 'green'], merge: ['Merge', 'green'], failure: ['Échec', 'rose'], lesson: ['Leçon', 'peach'] };
const staleReason = review => review.missing.length && review.commits < 3 ? 'Ses fichiers n’existent plus.'
  : review.commits + ' commits sur ses fichiers depuis sa validation' + (review.missing.length ? ', ' + review.missing.length + ' fichier(s) supprimé(s)' : '') + '.';
function lessonRows(list) {
  const lessons = items('lessons');
  const byId = new Map<string, { text: string }>(lessons.map(lesson => [lesson.id, lesson]));
  const tasks = new Map<string, { title: string }>(items('tasks').filter(task => !task.confidential).map(task => [task.id, task]));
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
function memory() {
  const pending = items('lessons').filter(item => item.status === 'pending' && !item.replacedBy);
  const accepted = items('lessons').filter(item => item.status === 'accepted' && !item.replacedBy && !item.review?.stale);
  const stale = items('lessons').filter(item => item.status === 'accepted' && !item.replacedBy && item.review?.stale);
  const replaced = items('lessons').filter(item => item.replacedBy);
  const journal = items('journal').slice(0, 60);
  const groups = [
    { name: 'Leçons à valider', info: 'Elles entrent en mémoire après ta validation.', list: pending },
    { name: 'Leçons à revalider', info: 'Les fichiers ont beaucoup changé. Les agents sont avertis jusqu’à ta décision.', list: stale },
    { name: 'Leçons retenues', info: 'Les chiffres décrivent une corrélation entre les transmissions et les résultats des missions. Chaque mission compte une fois par leçon.', list: accepted, current: true },
    { name: 'Leçons remplacées et fusionnées', info: 'Historique des leçons retirées de la transmission.', list: replaced },
  ];
  return {
    context: !isPreview && items('agents').length > 0, review: hasDev() && !isPreview && accepted.some(item => item.files?.length),
    groups: groups.filter(group => group.current || group.list.length).map(({ list, ...group }) => ({
      ...group, html: list.length ? lessonRows(list) : empty('book', 'Aucune leçon pour le moment', 'Valide celles des agents ou ajoute les tiennes.'),
    })),
    download: !isPreview && !view.project.sample ? '/api/memory/export?project=' + encodeURIComponent(view.project.id) : '',
    importable: hasDev() && items('repos').some(repo => repo.path), path: '.data/' + view.project.id + '-journal.md',
    entries: journal.map(entry => {
      const [label, tone] = journalLabels[entry.kind] || [entry.kind, ''];
      return { id: entry.id, title: entry.title, label, tone, detail: [dateLabel(entry.date), entry.detail].filter(Boolean).join(' · '),
        links: (entry.links || []).filter(url => /^https:\/\/github\.com\//.test(url || '')) };
    }),
  };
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
  const rows = [['Mode', modes[settings?.mode || 'manual'] + (settings?.paused ? ' · En pause' : '')]];
  if (enabled) {
    rows.push(['Issues prises en charge', settings.issueSource === 'unassigned' ? 'Issues ouvertes non assignées' : 'Label ' + settings.label],
      ['Agents', [(settings.developers ?? [settings.developer]).map(id => jobAgent(id)?.name).filter(Boolean).join(', '),
        jobAgent(settings.reviewer)?.name].filter(Boolean).join(' → ')]);
    if (settings.branches && Object.keys(settings.branches).length) rows.push(['Branche de travail', Object.values(settings.branches).join(', ')]);
    rows.push(['Missions en parallèle', settings.mode === 'merge' ? '1 · merge autonome' : String(settings.parallel ?? 1)]);
  }
  rows.push(['Dernier contrôle', poll ? poll.detail + ' · ' + dateLabel(poll.date) : 'En attente']);
  return { rows, enabled, paused: settings?.paused, preview: isPreview, sample: view.project.sample, usage: usagePanel() };
}

export { memory, usagePanel, workflowPage };
