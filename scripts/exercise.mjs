import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const path = await mkdtemp(join(tmpdir(), 'agence-exercice-'));
const git = (...args) => execFileSync('git', ['-C', path, ...args]);
git('init', '-q', '-b', 'main');
await writeFile(join(path, 'README.md'), '# Planning de course\n\nObjectif : afficher « Jour de repos » quand le planning est vide. Conserver le nom de la première séance sinon.\n');
await writeFile(join(path, 'planning.mjs'), 'export function prochaine(seances) {\n  return seances[0];\n}\n');
await writeFile(join(path, 'planning.test.mjs'), `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prochaine } from './planning.mjs';
test('planning vide', () => assert.equal(prochaine([]), 'Jour de repos'));
test('séance prévue', () => assert.equal(prochaine(['Footing']), 'Footing'));
`);
git('add', '.');
git('-c', 'user.name=Local AI Team', '-c', 'user.email=exercise@example.invalid', 'commit', '-qm', 'Planning initial');
console.log('Dépôt d’exercice : ' + path + '\nBrief : afficher « Jour de repos » quand le planning est vide.\nTests : node --test');
