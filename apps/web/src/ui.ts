import type { Agent, Project, ProjectModule, Run, State, Task, Waiting } from '../../../packages/core/types.js';
import type { VNodeChild } from 'vue';
import { h } from 'vue';
import { isPreview, request } from './transport.js';
import { markdown } from './markdown.js';
import { glyph } from './glyph.js';

import { chip, textValue } from './panels.js';
export { filesPanel, scriptPanel, memoryPanel, memoryUsePanel } from './panels.js';

// Agent text (results, plans, reviews, replies) is rendered as Markdown; logs and diffs stay monospace.
const prose = (value: string) => h('div', { class: 'prose' }, markdown(value));
// Daily pages first, then the settings: what serves once does not compete with what serves every day.
type PageLink = [key: string, glyph: string, label: string];
const pages: PageLink[] = [
  ['overview', 'grid', 'Accueil'], ['inbox', 'inbox', 'À décider'], ...(!isPreview ? [['discussions', 'chat', 'Discussions'] as PageLink] : []), ['work', 'layers', 'Travaux'],
  ['agents', 'users', 'Agents'], ['repos', 'branch', 'Dépôts'], ['workflow', 'activity', 'Workflow GitHub'],
  ['schedules', 'calendar', 'Planification'], ['memory', 'book', 'Mémoire'], ['activity', 'activity', 'Activité'],
];
// Former pages, kept for links and bookmarks: objectives and code missions now share Travaux.
const pageAliases: Record<string, string> = { objectives: 'work', changes: 'work' };
const moduleLabels: Record<ProjectModule, string> = { dev: 'Dev', communication: 'Communication', assistant: 'Mon assistant' };
const devPages = new Set(['work', 'repos', 'workflow']);
const settingsPages = ['agents', 'repos', 'workflow', 'schedules', 'memory', 'activity'];
const modulesOf = (project?: Partial<Project> | null): ProjectModule[] => project?.type === 'assistant' ? [] : project?.modules ?? ['dev'];
const hasDev = () => modulesOf(view.project).includes('dev');
const page = (key: string) => pages.find(([name]) => name === key);
// The assistant shows what serves every day first, then its settings. Activity stays reachable by its link.
type PageGroup = [string, PageLink[]];
const available = (key: string) => !devPages.has(key) || hasDev();
const visiblePages = (...keys: string[]) => keys.filter(available).map(page).filter(entry => entry !== undefined);
function pageGroups(): PageGroup[] {
  if (!view.project) return [['', visiblePages('overview')]];
  if (view.project.type === 'assistant') return [
    ['', [...visiblePages('overview'), ['mails', 'mail', 'Mails'], ...visiblePages('discussions', 'inbox')]],
    ['Réglages', [['agents', 'users', 'Assistante'], ['schedules', 'calendar', 'Routines'], ...visiblePages('memory'), ['accounts', 'key', 'Comptes']]],
  ];
  const modules = modulesOf(view.project);
  const groups: PageGroup[] = [
    ['', visiblePages('overview', 'inbox', 'discussions', 'work')],
    modules.includes('assistant') ? ['Assistant', [['mails', 'mail', 'Mails'], ['accounts', 'key', 'Comptes']]] : ['Connecteurs', [['accounts', 'key', 'Comptes']]],
  ];
  if (modules.includes('communication')) groups.push(['Communication', [['communication', 'chat', 'Publications']]]);
  groups.push(['Réglages', visiblePages(...settingsPages)]);
  return groups;
}
const workspaceRoute = (key: string) => view.project?.type === 'assistant' ? 'assistant/' + key : key;
const workspaceById = (id: string) => view.state?.projects.find(project => project.id === id) || (view.state?.assistant?.id === id ? view.state.assistant : undefined);
const inboxItems = () => {
  if (view.inboxScope === 'project') return items('inbox');
  if (view.inboxScope === 'all') return view.state?.inbox ?? [];
  return (view.state?.inbox ?? []).filter(item => (item.module ?? 'dev') === view.inboxScope);
};
const engines: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', ollama: 'Ollama · local' };
const modelSuggestions: Partial<Record<string, string[]>> = { claude: ['sonnet', 'opus', 'haiku'], ollama: ['qwen3-coder:30b'], copilot: ['auto', 'gpt-5.4'] };
const taskLabels: Record<Task['status'], [string, string]> = { queued: ['En attente', 'peach'], building: ['Développement', 'lilac'], testing: ['Tests en cours', 'lilac'], reviewing: ['En revue', 'lilac'], ready: ['À valider', 'green'], changes: ['Corrections demandées', 'peach'], failed: ['Échec', 'rose'], canceled: ['Annulée', ''] };
const runLabels: Record<Run['status'], [string, string, string]> = { queued: ['En attente', 'peach', 'clock'], done: ['Terminé', 'green', 'check'], failed: ['Échec', 'rose', 'close'], running: ['En cours', 'lilac', 'clock'], canceled: ['Annulé', '', 'close'] };
const roleScripts: Record<string, { role: string; script: string }> = {
  pm: { role: 'Product Manager', script: 'Adopte une posture de vision produit, pas d’ingénierie. Pars des personnes qui utilisent le produit : quel problème rencontrent-elles, que cherchent-elles à accomplir, où perdent-elles du temps ou abandonnent-elles ? Propose des évolutions en disant à qui elles servent, quel problème elles résolvent, quelle valeur elles apportent et comment on saura que ça marche. Priorise par impact et clarifie ce qu’on ne fait pas. N’écris ni fichiers, ni architecture, ni solution technique : c’est le travail du développeur et du Tech Lead. Évite les doublons avec les décisions précédentes et signale les hypothèses à valider auprès des utilisateurs.' },
  dev: { role: 'Développeur', script: 'Traduis les critères de la mission en changements limités. Réutilise les conventions du dépôt et préserve le comportement existant. Ajoute les tests nécessaires à la régression et explique les fichiers modifiés, les hypothèses et les vérifications restantes.' },
  lead: { role: 'Tech Lead', script: 'Vérifie les critères d’acceptation, les régressions, la cohérence entre dépôts et les tests exécutés. Priorise les défauts bloquants avec fichier, conséquence et correction attendue. Distingue les observations des risques à vérifier.' },
  qa: { role: 'QA', script: 'Dérive une matrice de tests depuis les critères d’acceptation. Couvre les parcours principaux, les limites et les cas de régression. Pour chaque échec, donne le comportement attendu et le comportement observé. Indique clairement quels tests ont été exécutés.' },
  security: { role: 'Sécurité', script: 'Analyse les alertes et les changements fournis. Cite les preuves, distingue les constats des hypothèses et propose des correctifs. Remets uniquement un rapport confidentiel.' },
  expert: { role: 'Expert technique', script: 'Analyse la question dans le contexte de la stack. Compare des options reproductibles avec leurs impacts sur la maintenance, la performance et les interfaces. Appuie tes conclusions sur des fichiers ou des observations. Signale les décisions qui exigent un arbitrage.' },
};
const testScripts: Record<string, { image: string; command: string }> = {
  node: { image: 'node:22-bookworm', command: 'npm test' },
  python: { image: 'python:3.13-bookworm', command: 'python -m unittest discover' },
  maven: { image: 'maven:3.9-eclipse-temurin-21', command: 'mvn -o test' },
  go: { image: 'golang:1.24-bookworm', command: 'go test ./...' },
};
const modes = { manual: 'Manuel', draft: 'PR en brouillon', merge: 'Jusqu’au merge' };
const days = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const dateLabel = (date: string | number | Date) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(date));
function quotaNote(item: Pick<Run | Task, 'waiting'>) {
  const wait: Waiting | undefined = item?.waiting;
  if (!wait) return '';
  if (!('engine' in wait)) return 'Plafond quotidien du projet atteint. Reprise automatique le ' + dateLabel(wait.until) + '.';
  return 'Quota ' + (engines[wait.engine] || wait.engine) + ' atteint. Reprise automatique vers ' + dateLabel(wait.until) + '.';
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const view = { askDrafts: new Map<string, { text: string, intent?: string }>(), searches: new Map<string, string>(), state: null as State | null, project: null as Project | null, inboxScope: 'project', since: null as number | null, page: 'overview', filter: 'pending', menuOpen: false, activeForm: null as import('./dialog.js').FormAction | null };
let timer: ReturnType<typeof setTimeout>;
const dialog = globalThis.document?.getElementById('dialog') as HTMLDialogElement;
type Collection = 'repos' | 'tasks' | 'runs' | 'agents' | 'schedules' | 'lessons' | 'inbox' | 'journal' | 'posts' | 'videos';
function items<K extends Collection>(key: K): State[K] {
  return view.state?.[key]?.filter((item: { project?: string }) => item.project === view.project?.id) ?? [];
}
const jobAgent = (id?: string) => view.state?.agents.find(agent => agent.id === id);
const initials = (name?: string) => [...String(name ?? '').trim()][0]?.toUpperCase() || '•';
const avatar = (agent?: Pick<Agent, 'name' | 'cli'>,  extra = '') => h('span', { class: 'avatar ' + (agent?.cli || 'neutral') + ' ' + extra }, [textValue(initials(agent?.name))]);
const button = (label: string, action: string, symbol: string, style = 'secondary', id = '') =>
  h('button', { class: 'btn ' + style, 'data-action': action, 'data-id': id }, [(symbol ? glyph(symbol) : ''), textValue(label)]);
const route = (key: string, label: string) => h('a', { class: 'text-link', href: '#' + workspaceRoute(key) }, [textValue(label), glyph('arrow')]);
// Without GitHub, a validated proposal goes on the branch of the repository.
const deliversLocally = (task: Task) => task.kind === 'code' && Boolean(task.patches?.length && task.patches.every(patch => !patch.origin));
const empty = (symbol: string, title: string, text: string) => h('div', { class: 'empty' }, [
    h('span', { class: 'tile lilac' }, [glyph(symbol)]),
    h('strong', null, [textValue(title)]),
    h('p', null, [textValue(text)])
  ]);
export const removeButton = (label: string, action: string, id: string) => id
  ? h('div', { class: 'danger-zone' }, [
      h('button', { class: 'btn secondary danger', type: 'button', 'data-action': action, 'data-id': id }, [textValue(label)])
    ]) : '';
const section = (title: string, subtitle: string, content: VNodeChild, head: VNodeChild = '') => h('section', { class: 'panel' }, [
    h('div', { class: 'panel-heading' }, [h('div', null, [h('h2', null, [title]), h('p', null, [subtitle])]), head]),
    content
  ]);

// What an agent received from the project memory, recorded with each analysis and mission.
function api(payload?: object) {
  return request(payload, view, responseBody);
}

async function responseBody(response: Response) {
  const body = await response.json();
  // Server mode: a missing or expired session brings back the login screen (see actions.ts).
  if (response.status === 401) document.dispatchEvent(new Event('session-required'));
  if (!response.ok) throw new Error(body.error || 'Action impossible.');
  return body;
}


function toast(message: string, error = false) {
  const box = byId('toast');
  box.textContent = message;
  box.classList.toggle('error', error);
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { box.hidden = true; }, 4500);
}

/** Same rule as packages/communication/brand.ts: the default colors alone are not a choice. */
const brandReady = (brand?: { mode?: string; origin?: string; background?: string; logo?: string; accent?: string; font?: string }) => brand?.mode ? brand.mode === 'manual' || Boolean(brand.origin)
  : Boolean(brand?.background && (brand.logo || brand.background !== '#152239' || brand.accent !== '#69edc5' || brand.font !== 'sans-serif'));
const stamp = (value: unknown) => {
  let hash = 0;
  for (const char of JSON.stringify(value) || '') hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  return hash.toString(36);
};
/** Slides of a discussion or of a proposal. The latest ones are painted at once, see actions.ts. */
function visualPreview(key: string, auto?: string) {
  return h('div', { key, class: 'visual-preview', 'aria-live': 'polite', 'data-visual': key, 'data-auto': auto });
}

function deckPanel(kind: string, item: { id: string; project: string; deck?: unknown; discussion?: { deck?: unknown } },  { auto = true, actions = '' }: {auto?: boolean, actions?: VNodeChild} = {}) {
  if (!item?.deck && !item?.discussion?.deck) return '';
  const key = kind + ':' + item.id;
  return h('div', { class: 'visual-tools' }, [
      button('Présentation 16:9', 'deck-view', '', 'secondary', key + ':landscape'),
      ' ',
      button('Carrousel 4:5', 'deck-view', '', 'secondary', key + ':portrait'),
      ' ',
      actions,
      visualPreview(key + stamp([item.deck || item.discussion?.deck, workspaceById(item.project)?.brand]), auto ? key + ':landscape' : undefined)
    ]);
}
interface Post {
  id: string;
  final?: string;
  text?: string;
  hook?: number;
  hooks?: string[];
  deck?: { illustrated?: boolean; slides: { svg?: string }[] };
  deckText?: string;
  deckError?: string;
}
function visualTools(post: Post, kinds = ['image', 'carousel']) {
  if (!post) return '';
  const text = post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + (post.text || ''));
  const carousel = kinds.includes('carousel');
  return h('div', { class: 'visual-tools' }, [
      (kinds.includes('image') ? [button('Image', 'post-image', '', 'secondary', post.id), ' '] : ''),
      (carousel && post.deck ? button('Voir les slides', 'post-carousel', '', 'secondary', post.id) : ''),
      (carousel && post.deck?.illustrated ? h('p', { class: 'note' }, [
        post.deck.slides.filter(s => s.svg).length,
        ' / ',
        post.deck.slides.length,
        ' slides illustrées. Les autres gardent la mise en page classique.'
      ]) : ''),
      (carousel && post.deckError ? h('p', { class: 'form-error' }, [textValue(post.deckError)]) : ''),
      (carousel && post.deck && post.deckText !== text ? h('p', { class: 'note' }, ['Le texte a changé depuis la conception des slides.']) : ''),
      visualPreview(post.id + stamp([post.deck, text, view.project?.brand])),
      (carousel && !isPreview ? h('div', { class: 'slides-form' }, [
        h('input', { 'data-slides-instruction': '', maxlength: '500', 'aria-label': 'Consigne pour les slides', placeholder: 'Consigne facultative, par exemple une maison qui se construit…' }),
        h('label', { class: 'check-field' }, [
          h('input', { type: 'checkbox', 'data-slides-art': '', checked: Boolean(post.deck?.illustrated || post.deck?.slides.some(s => s.svg)) }),
          ' Illustrations sur mesure'
        ]),
        button(post.deck ? 'Refaire les slides' : 'Concevoir le carrousel', 'post-slides', '', 'secondary', post.id)
      ]) : '')
    ]);
}
function listMatcher(query: string) {
  const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const terms = normalize(query).trim().split(/\s+/);
  return (value: string) => {
    const text = normalize(value);
    return terms.every(term => text.includes(term));
  };
}
export { listMatcher, brandReady, deckPanel, deliversLocally, visualTools };
export { api, pageAliases, avatar, button, byId, chip, prose, dateLabel, quotaNote, days, dialog, empty, engines, textValue, isPreview, items, jobAgent, modelSuggestions, modes, pages, moduleLabels, modulesOf, hasDev, pageGroups, workspaceRoute, workspaceById, inboxItems, responseBody, roleScripts, route, runLabels, section, taskLabels, testScripts, toast, view };
