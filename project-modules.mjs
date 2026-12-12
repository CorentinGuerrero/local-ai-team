/** @type {import('./types.mjs').ProjectModule[]} */
const projectModules = ['dev', 'communication', 'assistant'];

export const assistantId = 'personal-assistant';
export const isAssistant = project => project?.type === 'assistant';

export function hasDev(project) {
  return !isAssistant(project) && (project?.modules?.includes('dev') ?? true);
}

export function parseModules(value) {
  if (!Array.isArray(value) || !value.length || value.some(module => !projectModules.includes(module))) {
    throw new Error('Choisis au moins un module valide pour le projet.');
  }
  return projectModules.filter(module => value.includes(module));
}

export function moduleEnabled(project, context) {
  return isAssistant(project) ? context === 'assistant' : (project?.modules ?? ['dev']).includes(context);
}

/** @returns {import('./types.mjs').WorkContext} */
export function workContext(project, requested) {
  const available = isAssistant(project) ? ['assistant'] : project?.modules ?? ['dev'];
  const context = requested ?? available[0];
  if (!available.includes(context)) throw new Error('Ce module est désactivé pour ce projet.');
  return context;
}

const permissions = {
  documents: ['Google Docs et Slides · exporter après validation'],
  memory: ['Mémoire · lire les notes et les leçons'],
  journal: ['Journal · consulter l’activité'],
  inbox: ['Boîte de réception · consulter et proposer'],
  github: ['Développement · dépôts et propositions GitHub', 'dev'],
  posts: ['Communication · lire et préparer des publications', 'communication'],
  mail: ['Mails · lire, classer et préparer des brouillons Gmail', 'assistant'],
  calendar: ['Agenda · lire et proposer des événements', 'assistant'],
  graph: ['Contacts · nécessite Mails et Agenda', 'assistant'],
};
export function catalog(project) {
  return Object.entries(permissions).filter(([, [, profile]]) => !profile || moduleEnabled(project, profile))
    .map(([key, [label]]) => ({ key, label }));
}
export function allowed(agent, key) {
  return agent?.capabilities == null || agent.capabilities.includes(key);
}
