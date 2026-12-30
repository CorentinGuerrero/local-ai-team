import { h } from 'vue';
import type { MemoryUse, ScriptRecord } from '../../../packages/core/types.js';

export const textValue = (value: unknown) => String(value ?? '');
export const chip = (text: unknown, style = '') => h('span', { class: 'chip ' + style }, textValue(text));

interface MemoryLink {
  relation: 'file' | 'mission' | 'folder' | 'review' | 'brief';
  path: string;
  mission?: { id: string; title: string; project: string };
}
interface MemoryItem {
  because?: MemoryLink;
  matched?: boolean;
  text?: string;
  excerpt?: string;
  title?: string;
}
interface Trace {
  lessons?: MemoryItem[];
  remarks?: MemoryItem[];
  notes?: MemoryItem[];
  journal?: MemoryItem[];
  files?: string[];
}
interface Coverage {
  repository: string;
  selectionFailed?: boolean;
  read: string[];
  truncated: string[];
  excluded: { path: string; reason: string }[];
  excludedMore?: number;
  unlisted?: number;
}

// Says why an item was sent, with a link to the mission it comes from.
function because(item: MemoryItem) {
  if (!item.because) return '';
  const { relation, path, mission } = item.because;
  const source = mission && h('a', { class: 'text-link', href: '#mission/' + encodeURIComponent(mission.project) + '/' + encodeURIComponent(mission.id) }, [textValue(mission.title || 'Mission sans titre')]);
  const file = h('code', null, [textValue(path)]);
  const parts = relation === 'review' ? ['ce point a été demandé en revue sur ', file, ' · ', source]
    : relation === 'brief' ? ['le brief ressemble à ce point, demandé en revue sur ', file, ' · ', source]
    : relation === 'mission' ? ['une mission à l’origine de cette leçon a travaillé sur ', file, source && ' · ', source]
    : [relation === 'file' ? 'cette leçon concerne ' : 'cette leçon concerne le même dossier que ', file, source && ' · apprise dans ', source];
  return h('small', { class: 'memory-reason' }, ['Transmis parce que ', ...parts]);
}

// What the reviews say the memory changed, told apart from what was merely sent.
export function memoryUsePanel(uses: MemoryUse[] = [], sent = 0) {
  if (!uses.length) return sent ? h('p', { class: 'note' }, 'Mémoire · la revue n’a relevé aucune leçon mise en jeu par ce changement.') : '';
  const labels = (use: MemoryUse): [string, string] => use.caught ? ['Oubli corrigé', 'memory-match'] : use.status === 'missed' ? ['Oubli relevé', 'peach'] : ['Appliquée', 'memory-match'];
  const rank = (use: MemoryUse) => use.status === 'missed' ? 0 : use.caught ? 1 : 2;
  return h('section', { class: 'memory-use' }, [
    h('h3', 'Ce que la mémoire a apporté'),
    h('ul', { class: 'memory-trace' }, [...uses].sort((a, b) => rank(a) - rank(b)).map(use => h('li', { key: use.id }, [chip(...labels(use)), h('div', [
      h('span', use.text),
      use.note || use.path ? h('small', { class: 'memory-reason' }, [use.path && h('code', use.path), use.path && use.note ? ' · ' : '', use.note]) : null,
    ])]))),
    h('p', { class: 'note' }, 'D’après la revue du tech lead.'),
  ]);
}

export function memoryPanel(trace?: Trace, title = 'Mémoire transmise') {
  if (!trace) return '';
  const sections: [string, MemoryItem[], keyof Omit<MemoryItem, 'matched' | 'because'>][] = [
    ['Leçons', trace.lessons ?? [], 'text'],
    ['Remarques de revue passées', trace.remarks ?? [], 'text'],
    ['Notes', trace.notes ?? [], 'excerpt'],
    ['Journal', trace.journal ?? [], 'title'],
  ];
  const groups = sections.filter(([, list]) => list.length);
  const total = groups.reduce((sum, [, list]) => sum + list.length, 0);
  const reason = (item: MemoryItem) => item.matched ? chip('Pertinent', 'memory-match') : chip('Récent');
  return h('details', { class: 'panel applied-memory' }, [
      h('summary', null, [
        textValue(title),
        ' · ',
        (total ? total + ' élément' + (total > 1 ? 's' : '') : 'aucun élément')
      ]),
      (total ? '' : h('p', { class: 'note' }, ['La mémoire du projet était vide pour ce brief.'])),
      groups.map(([label, list, text]) => [
        h('h3', null, [label]),
        h('ul', { class: 'memory-trace' }, [
        list.map(item => h('li', null, [reason(item), h('div', null, [h('span', null, [textValue(item[text] || '—')]), because(item)])]))
      ])
      ]),
      (trace.files?.length ? h('p', { class: 'note' }, ['Fichiers pris en compte · ', textValue(trace.files.join(', '))]) : ''),
      h('p', { class: 'note' }, [
        '« Pertinent » : retenu pour ses mots communs avec le brief, les dépôts ou les fichiers, ou pour sa proximité sémantique. « Récent » : complète le contexte dans la limite du budget.'
      ])
    ]);
}

// Lists what an analysis received from each repository.
export function filesPanel(coverage?: Coverage[]) {
  if (!coverage?.length) return '';
  const list = (label: string, values: string[]) => values.length ? [
      h('h3', null, [label]),
      h('ul', { class: 'memory-trace' }, [values.map(value => h('li', null, [h('span', null, [textValue(value)])]))])
    ] : '';
  return h('details', { class: 'panel applied-memory' }, [
      h('summary', null, ['Fichiers transmis à l’agent']),
      coverage.map(repo =>
    [
        h('p', null, [h('strong', null, [textValue(repo.repository)])]),
        (repo.selectionFailed ? h('p', { class: 'note' }, ['Sélection indisponible : seul le contexte de base a été transmis.']) : ''),
        list('Lus', repo.read),
        list('Tronqués', repo.truncated),
        list('Écartés', repo.excluded.map(file => file.path + ' · ' + file.reason)),
        (repo.excludedMore ? h('p', { class: 'note' }, ['Autres fichiers écartés : ', textValue(String(repo.excludedMore))]) : ''),
        (repo.unlisted ? h('p', { class: 'note' }, ['Chemins non proposés à la sélection : ', textValue(String(repo.unlisted))]) : ''),
        (repo.read.length + repo.truncated.length ? '' : h('p', { class: 'note' }, ['Aucun contenu de fichier transmis.']))
      ])
    ]);
}

// Shows the script an agent ran in code mode: what it read, what reached the model, and how it ran.
export function scriptPanel(script?: ScriptRecord) {
  if (!script) return '';
  if (script.unavailable) return h('p', { class: 'note' }, [
      'Code mode indisponible sur cette machine : l’agent a travaillé sans script. ',
      textValue(script.unavailable)
    ]);
  if (script.skipped) return h('p', { class: 'note' }, ['Code mode · l’agent n’a pas eu besoin de lire de données.']);
  const { readChars = 0, resultChars = 0, durationMs = 0 } = script;
  const saved = Math.max(0, Math.round((readChars - resultChars) / 4));
  const facts = script.error ? ['Échec après ' + script.attempts + ' essai(s)'] : [
    script.calls + ' appel(s) à l’API', (durationMs / 1000).toFixed(1).replace('.', ',') + ' s',
    'lu ' + readChars.toLocaleString('fr-FR') + ' car.', 'transmis ' + resultChars.toLocaleString('fr-FR') + ' car.',
    ...(saved ? ['≈ ' + saved.toLocaleString('fr-FR') + ' tokens évités'] : []), script.attempts > 1 ? script.attempts + ' essais' : ''];
  return h('details', { class: 'panel applied-memory script-panel' }, [
      h('summary', null, ['Script exécuté · ', textValue(facts.filter(Boolean).join(' · '))]),
      (script.error ? h('p', { class: 'form-error' }, [textValue(script.error)]) : ''),
      (script.backend === 'process' && !script.networkIsolated ? h('p', { class: 'note' }, ['Bac à sable sans conteneur : le réseau du script n’était pas coupé.']) : ''),
      h('pre', null, [h('code', null, [textValue(script.code)])]),
      (script.logs?.length ? [h('h3', null, ['Journal du script']), h('pre', null, [textValue(script.logs.join('\n'))])] : '')
    ]);
}
