// Code mode: instead of receiving every piece of data in its context, the agent writes a short script that
// reads the capabilities API, filters and summarizes in the sandbox, and returns only what the task needs.
// A failed script goes back to the agent with its error, within a bounded number of attempts.
import type { AnyCapabilities } from '../capabilities/capabilities.js';
import type { ScriptRecord } from '../core/types.js';
import { asError } from '../core/errors.js';
import { readFileSync } from 'node:fs';
import { type EngineAgent, runPrompt } from './runner.js';
import { type Limits, capabilityMethods, runScript, sandboxLimits } from './sandbox.js';

const capabilityTypes = readFileSync(new URL('../capabilities/capabilities.d.ts', import.meta.url), 'utf8');
export const noScript = 'SANS_SCRIPT';

/** Returns the script of an answer, null when the agent needs no data, or undefined when the answer has no script. */
export function extractScript(answer: string) {
  const fenced = /```(?:js|javascript|mjs)?[ \t]*\r?\n([\s\S]*?)```/i.exec(answer);
  if (fenced) return fenced[1].trim() || undefined;
  return answer.trim() === noScript ? null : undefined;
}

export function scriptPrompt({ task, context, methods, history }: { task: { title: string; brief?: string }; context: object | undefined; methods: string[]; history: { code: string; error: string; logs?: string[] }[] }) {
  return [
    'Code mode. Prépare les données utiles à la tâche ci-dessous en écrivant un script JavaScript. Il s’exécute dans un bac à sable sans réseau ni accès aux fichiers : JavaScript standard seulement, sans `fetch`, `require`, `import`, `process` ni minuteries.',
    'Le script est le corps d’une fonction async qui reçoit `api`. Utilise uniquement les fonctions listées : dans le script, chacune renvoie une promesse, appelle-la toujours avec `await`. Filtre, regroupe et résume dans le script, puis renvoie avec `return` seulement ce qui sert à la tâche : un objet JSON ou un texte de moins de ' + sandboxLimits.maxResult + ' caractères.',
    'Lire est libre. Les fonctions `propose…` créent des propositions que la personne devra valider : ne les appelle que si la tâche le demande. ' +
      'Aucune fonction n’envoie ni ne publie.',
    'Réponds uniquement par un bloc ```js```. Si la tâche ne demande aucune donnée de l’API, réponds exactement ' + noScript + '.',
    'Fonctions disponibles : ' + (methods.join(', ') || 'aucune') + '.',
    'Types de l’API :\n' + capabilityTypes,
    JSON.stringify({ task, context, previousAttempts: history }),
  ].join('\n\n');
}

/**
 * Asks the agent for a script and runs it. Returns the script result, or { skipped } when the agent needs
 * no data. Throws after the last failed attempt, with the record of the script.
 */
export async function gatherWithScript({ agent, task, context, capabilities, attempts = 3, env, limits, prompt = runPrompt }: { agent: EngineAgent, task: { title: string; brief?: string }, context?: object, capabilities: AnyCapabilities, attempts?: number, env?: NodeJS.ProcessEnv, limits?: Partial<Limits>, prompt?: (agent: EngineAgent, text: string) => Promise<string> }) {
  const methods = capabilityMethods(capabilities);
  const history: { code: string; error: string; logs?: string[] }[] = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const answer = await prompt(agent, scriptPrompt({ task, context, methods, history }));
    const code = extractScript(answer);
    if (code === null) return { skipped: true, attempts: attempt };
    if (!code) {
      history.push({ code: answer.slice(0, 2000), error: 'Réponse sans bloc ```js```. Réponds uniquement par le script, ou par ' + noScript + '.' });
      continue;
    }
    try {
      return { code, attempts: attempt, ...await runScript(code, capabilities, { env, limits }) };
    } catch (caught) {
      const error = asError(caught);
      if (/^Code mode indisponible|LOCAL_AI_TEAM_SANDBOX/.test(error.message)) throw error;
      history.push({ code: code.slice(0, 6000), error: error.message, logs: error.logs?.slice(-20) });
    }
  }
  const last = history.at(-1)!;
  throw Object.assign(new Error('Le script n’a pas abouti après ' + attempts + ' essais : ' + last.error),
    { script: { code: last.code, attempts, error: last.error } });
}

// What a discussion may call: reading, plus issue and event proposals, which only queue an item the person validates
// in the inbox. Labels, drafts and other proposals belong to missions.
const writing = /^(propose(?!(Issue|Event)$)|label$|draft)/;

/** The same capabilities without the functions that label, draft or propose, except issue and event proposals. */
export function readOnlyCapabilities(capabilities: AnyCapabilities) {
  return Object.fromEntries(Object.entries(capabilities || {}).map(([module, methods]) => [module, methods && typeof methods === 'object'
    ? Object.fromEntries(Object.entries(methods).filter(([name, value]) => typeof value !== 'function' || !writing.test(name))) : methods])
    .filter(([, methods]) => methods && typeof methods === 'object' && Object.values(methods).some(value => typeof value === 'function')));
}

/** What the interface and the journal keep of a script run. */
export type Gathered = Awaited<ReturnType<typeof gatherWithScript>>;
export function scriptRecord(gathered: Gathered | undefined): ScriptRecord | undefined {
  if (!gathered) return undefined;
  if ('skipped' in gathered) return { skipped: true, attempts: gathered.attempts };
  return { code: gathered.code.slice(0, 8000), attempts: gathered.attempts, calls: gathered.calls, durationMs: gathered.durationMs,
    readChars: gathered.readChars, resultChars: gathered.text.length, backend: gathered.backend, networkIsolated: gathered.networkIsolated,
    logs: gathered.logs.slice(-20) };
}
