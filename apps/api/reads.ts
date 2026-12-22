import { isAssistant } from '../../packages/core/project-modules.js';
import { canCompareTask, comparisonResults } from '../../packages/development/missions.js';
import { missionBoard } from './missions.js';

const result = (status, body) => ({ status, body });
const missing = () => result(404, { error: 'Projet introuvable.' });

// Always read the current immutable snapshot. Never retain one across commits.
export function createReads({ getState, usageHistory, projectNotes, auth }) {
  return {
    session(cookie) {
      const authenticated = !auth.serverMode || auth.check({ headers: { cookie } }).ok;
      return result(200, { mode: auth.serverMode ? 'server' : 'local', authenticated });
    },
    projects() {
      const state = getState();
      return result(200, { projects: state.projects.filter(p => !p.sample && !isAssistant(p))
        .map(({ id, name, description, modules }) => ({ id, name, description, modules,
          repos: state.repos.filter(repo => repo.project === id)
            .map(({ id, name, path }) => ({ id, name, path })) })) });
    },
    missions(project) {
      return missionBoard(getState(), project, result);
    },
    task(project, id) {
      const state = getState();
      const task = state.tasks.find(item => item.id === id && item.project === project);
      return task ? result(200, { ...task, canCompare: canCompareTask(task),
        comparisonResults: comparisonResults(task, { ...state, usage: [...usageHistory(), ...(state.usage || [])] }) })
        : result(404, { error: 'Mission introuvable.' });
    },
    memory(project) {
      return getState().projects.some(item => item.id === project)
        ? result(200, { notes: projectNotes(project) }) : missing();
    },
  };
}

export function acceptsHost(auth, port, host) {
  return auth.serverMode || ['127.0.0.1:' + port, 'localhost:' + port].includes(host);
}

export function responseHeaders(type = 'application/json') {
  return {
    'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
  };
}

export function refusal(retryAfter, message) {
  return retryAfter
    ? result(429, { error: 'Trop de tentatives. Réessaie dans ' + Math.ceil(retryAfter / 60) + ' min.' })
    : result(401, { error: message });
}
