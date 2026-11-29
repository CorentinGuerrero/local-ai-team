import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerEngine } from '../containers.mjs';
import { command } from '../process.mjs';

/** @type {[title: string, file: string, args: string[], next: string][]} */
const checks = [
  ['Git', 'git', ['--version'], 'Installe Git.'],
  ['Claude Code', 'claude', ['--version'], 'Installe Claude Code et connecte ton compte pour utiliser ce CLI.'],
  ['Codex', 'codex', ['--version'], 'Installe Codex et connecte ton compte pour utiliser ce CLI.'],
  ['Copilot', 'copilot', ['--version'], 'Installe Copilot et connecte ton compte pour utiliser ce CLI.'],
  ['Ollama', 'ollama', ['list'], 'Démarre Ollama et installe le modèle choisi.'],
  ['GitHub', 'gh', ['auth', 'status', '--hostname', 'github.com'], 'Vérifie GitHub CLI et connecte ton compte avec gh auth login.'],
];
export async function diagnostics() {
  const results = await Promise.all(checks.map(async ([title, file, args, next]) => {
    try {
      await command(file, args, { timeout: 5000 });
      return title + ' · disponible';
    } catch {
      return title + ' · à vérifier. ' + next;
    }
  }));
  try {
    results.push('Conteneurs · disponible (' + await containerEngine() + ')');
  } catch (error) {
    results.push('Conteneurs · à vérifier. ' + error.message);
  }
  return results;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log((await diagnostics()).join('\n'));
