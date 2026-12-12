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
