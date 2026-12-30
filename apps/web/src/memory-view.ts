import type { Lesson } from '../../../packages/core/types.js';
import { h } from 'vue';
import { hasDev, button, chip, dateLabel, empty, engines, textValue, isPreview, items, jobAgent, modes, route, section, view } from './ui.js';
import { detailRoute } from './missions.js';

const journalLabels: Record<string, [string, string]> = { analysis: ['Analyse', 'lilac'], decision: ['Décision', ''], issue: ['Issue', 'mint'], mission: ['Mission', 'lilac'], review: ['Revue', 'lilac'],
  publication: ['Publication', 'green'], merge: ['Merge', 'green'], failure: ['Échec', 'rose'], lesson: ['Leçon', 'peach'] };
const staleReason = (review: NonNullable<Lesson['review']>) => review.missing.length && review.commits < 3 ? 'Ses fichiers n’existent plus.'
  : review.commits + ' commits sur ses fichiers depuis sa validation' + (review.missing.length ? ', ' + review.missing.length + ' fichier(s) supprimé(s)' : '') + '.';
function lessonRows(list: Lesson[]) {
  const lessons = items('lessons');
  const byId = new Map(lessons.map(lesson => [lesson.id, lesson]));
  const tasks = new Map(items('tasks').filter(task => !task.confidential).map(task => [task.id, task]));
  const active = lessons.filter(lesson => lesson.status === 'accepted' && !lesson.replacedBy);
  return h('div', { class: 'rows' }, [
      list.map(lesson => {
    const pending = lesson.status === 'pending';
    const duplicates = ((view.state!.lessonDuplicates || []) as string[][]).filter(pair => pair.includes(lesson.id))
      .map(pair => byId.get(pair.find(id => id !== lesson.id)!)).filter(other => other !== undefined);
    const mergeable = duplicates.some(other => (!pending || other.status === 'pending') && (!other.decision || lesson.decision));
    const counts = view.state!.lessonOutcomes?.[lesson.id];
    const countLine = (label: string, row?: { transmissions: number; firstPass: number; corrections: number }) => h('small', null, [
        label,
        ' · ',
        (row?.transmissions || 0),
        ' transmissions · ',
        (row?.firstPass || 0),
        ' fusions au premier passage · ',
        (row?.corrections || 0),
        ' missions avec corrections demandées'
      ]);
    const useLine = (use?: { followed: number; caught: number }) => use && h('small', { class: 'lesson-use' }, [
      use.followed && 'Appliquée dans ' + use.followed + (use.followed > 1 ? ' missions' : ' mission'),
      use.caught && 'Oubli relevé en revue dans ' + use.caught + (use.caught > 1 ? ' missions' : ' mission'),
    ].filter(Boolean).join(' · '));
    const decision = lesson.decision;
    const replaced = lesson.replacedBy;
    return h('div', { class: 'data-row lesson-row' }, [
        h('div', { class: 'row-text' }, [
          h('strong', null, [textValue(lesson.text)]),
          h('small', null, [
            textValue([lesson.manual ? 'Ajoutée par toi' : jobAgent(lesson.agent)?.name, lesson.origin, dateLabel(lesson.date)].filter(Boolean).join(' · '))
          ]),
          (lesson.files?.length ? h('small', null, [textValue('Fichiers · ' + lesson.files.join(', '))]) : ''),
          (lesson.missions || []).filter(id => tasks.has(id)).map(id => route(detailRoute('mission', id), tasks.get(id)!.title)),
          (decision ? h('details', null, [
        h('summary', null, ['Fiche de décision']),
        h('p', null, [textValue(decision.author + ' · ' + dateLabel(decision.date))]),
        h('p', null, ['Raison · ', textValue(decision.reason || 'Non renseignée')]),
        h('p', null, ['Alternatives écartées · ', textValue(decision.alternatives || 'Non renseignées')])
      ]) : ''),
          (replaced ? h('small', null, [
        (replaced.merged ? 'Fusionnée dans · ' : 'Remplacée par · '),
        textValue(byId.get(replaced.id)?.text)
      ]) : ''),
          lessons.filter(other => other.replacedBy?.id === lesson.id)
      .map(other => h('small', null, [(other.replacedBy!.merged ? 'Intègre · ' : 'Remplace · '), textValue(other.text)])),
          (lesson.contradicts || []).map(link => h('small', null, ['Contredit · ', textValue(byId.get(link.id)?.text)])),
          duplicates.map(other => h('small', null, ['Quasi-doublon possible · ', textValue(other.text)])),
          (!pending ? [useLine(counts?.use), counts?.pertinent.transmissions || counts?.recent.transmissions ? [countLine('Pertinent', counts.pertinent), countLine('Récent', counts.recent)] : h('small', 'Pas encore transmise à une mission')] : ''),
          (!replaced && lesson.review?.stale ? h('small', { class: 'form-error' }, [textValue(staleReason(lesson.review))]) : '')
        ]),
        (replaced ? h('div', { class: 'page-actions' }, [button('Rétablir', 'lesson-restore', '', 'secondary', lesson.id)]) : h('div', { class: 'page-actions' }, [
        (mergeable ? button('Fusionner dans cette leçon', 'lesson-merge', '', 'secondary', lesson.id) : ''),
        (pending ? [button('Écarter', 'lesson-dismiss', '', 'secondary', lesson.id), button('Retenir', 'lesson-accept', 'check', 'primary', lesson.id)] :
        [(active.length > 1 ? button('Remplacer une leçon', 'lesson-replace', '', 'secondary', lesson.id) : ''), (active.some(other => other.id !== lesson.id && !lesson.contradicts?.some(link => link.id === other.id)) ?
          button('Signaler une contradiction', 'lesson-contradict', '', 'secondary', lesson.id) : ''), button('Retirer', 'lesson-dismiss', '', 'secondary', lesson.id), (lesson.review?.stale ? button('Toujours valable', 'lesson-confirm', 'check', 'primary', lesson.id) : '')])
      ]))
      ]);
  })
    ]);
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
      ...group, content: list.length ? lessonRows(list) : empty('book', 'Aucune leçon pour le moment', 'Valide celles des agents ou ajoute les tiennes.'),
    })),
    download: !isPreview && !view.project!.sample ? '/api/memory/export?project=' + encodeURIComponent(view.project!.id) : '',
    importable: hasDev() && items('repos').some(repo => repo.path), path: '.data/' + view.project!.id + '-journal.md',
    entries: journal.map(entry => {
      const [label, tone] = journalLabels[entry.kind] || [entry.kind, ''];
      return { id: entry.id, title: entry.title, label, tone, detail: [dateLabel(entry.date), entry.detail].filter(Boolean).join(' · '),
        links: (entry.links || []).filter(url => /^https:\/\/github\.com\//.test(url || '')) };
    }),
  };
}

type EngineRow = { engine: string; today: number; projectToday: number; limitsThisWeek: number; lastLimit: string; paused?: { until: string; detail: string } };
type ModelRow = { agent: string; engine: string; model: string; missions: number; mergedWithoutRetry: number };
function usagePanel() {
  const usage = view.project!.modelUsage;
  const status = view.project!.engineStatus || [];
  const reserved = view.project!.budget?.dailyCalls;
  const time = (date: string) => new Date(date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const engineRows = status.map((item: EngineRow) => h('div', { class: 'data-row' }, [
      h('span', { class: 'row-text' }, [
        h('strong', null, [textValue(engines[item.engine] || item.engine)]),
        h('small', null, [
          textValue(item.engine === 'ollama' ? item.today + ' appels aujourd’hui · local, sans quota'
      : item.today + ' appels aujourd’hui, dont ' + item.projectToday + ' pour ce projet' +
        (item.limitsThisWeek ? ' · limite atteinte ' + item.limitsThisWeek + ' fois en 7 jours, la dernière ' + dateLabel(item.lastLimit) : ' · aucune limite atteinte en 7 jours'))
        ]),
        (item.paused ? h('small', { class: 'form-error' }, [textValue('En pause jusqu’à ' + time(item.paused.until) + ' · ' + item.paused.detail)]) : '')
      ]),
      (item.paused ? (isPreview ? chip('En pause', 'rose') : button('Reprendre maintenant', 'resume-engine', 'play', 'secondary', item.engine)) : chip(item.engine === 'ollama' ? 'Local' : 'Disponible', 'mint'))
    ]));
  const qualityRows = (usage?.models || []).filter((model: ModelRow) => model.missions).map((model: ModelRow) => h('div', { class: 'data-row' }, [
      h('span', { class: 'row-text' }, [
        h('strong', null, [
          textValue([jobAgent(model.agent)?.name, engines[model.engine] || model.engine, model.model].filter(Boolean).join(' · '))
        ]),
        h('small', null, [
          textValue(model.missions + ' mission' + (model.missions > 1 ? 's' : '') + ' · ' + model.mergedWithoutRetry + ' fusionnée' + (model.mergedWithoutRetry > 1 ? 's' : '') + ' au premier passage')
        ])
      ])
    ]));
  return status.length ? section('Abonnements et quotas',
    (reserved ? 'Part réservée à ce projet : ' + reserved + ' appels par jour, ' + (usage?.today ?? 0) + ' utilisés aujourd’hui.' : 'Les missions utilisent tes abonnements, sans part réservée.') +
      ' Quand un CLI atteint sa limite, son moteur se met en pause jusqu’au reset.',
    [
        h('div', { class: 'rows' }, [engineRows]),
        (qualityRows ? [
        h('h3', { class: 'panel-subheading' }, ['Livraison par agent']),
        h('div', { class: 'rows' }, [qualityRows])
      ] : '')
      ],
    hasDev() ? '' : button('Plafond quotidien', 'project-budget', 'edit')) : '';
}

function workflowPage() {
  const settings = view.project!.autonomy;
  const enabled = settings && settings.mode !== 'manual';
  const poll = view.project!.poll;
  const rows = [['Mode', modes[settings?.mode || 'manual'] + (settings?.paused ? ' · En pause' : '')]];
  if (enabled) {
    rows.push(['Issues prises en charge', settings.issueSource === 'unassigned' ? 'Issues ouvertes non assignées' : 'Label ' + settings.label],
      ['Agents', [(settings.developers ?? [settings.developer]).map((id?: string) => jobAgent(id)?.name).filter(Boolean).join(', '),
        jobAgent(settings.reviewer)?.name].filter(Boolean).join(' → ')]);
    if (settings.branches && Object.keys(settings.branches).length) rows.push(['Branche de travail', Object.values(settings.branches).join(', ')]);
    rows.push(['Missions en parallèle', settings.mode === 'merge' ? '1 · merge autonome' : String(settings.parallel ?? 1)]);
  }
  rows.push(['Dernier contrôle', poll ? poll.detail + ' · ' + dateLabel(poll.date) : 'En attente']);
  return { rows, enabled, paused: settings?.paused, preview: isPreview, sample: view.project!.sample, usage: usagePanel() };
}

export { memory, usagePanel, workflowPage };
