import test from 'node:test';
import assert from 'node:assert/strict';
import { draftContext, withContext } from '../../dist/packages/agents/project-context.js';

test('the context sheet opens the notes and replaces only the previous sheet', () => {
  const first = withContext('# Mes notes\n\nGarder ceci.\n\n## Glossaire\n\nLot = mission', '## Contexte du projet\n\n## Public\nDéveloppeurs, 5 $& par mois');
  assert.match(first, /^## Contexte du projet\n\n### Public\nDéveloppeurs, 5 \$& par mois\n\n# Mes notes/);
  const second = withContext(first, 'Nouvelle fiche');
  assert.equal(second, '## Contexte du projet\n\nNouvelle fiche\n\n# Mes notes\n\nGarder ceci.\n\n## Glossaire\n\nLot = mission');
  assert.equal(withContext('', 'Fiche'), '## Contexte du projet\n\nFiche');
  assert.equal(withContext(withContext('', 'A'), 'B'), '## Contexte du projet\n\nB');
});
test('the analysis gives the sources as data and refuses an empty sheet', async () => {
  let sent;
  const options = { project: { name: 'P' }, agent: {}, repos: [], about: 'Pour les équipes', sources: { pages: ['https://exemple.fr/'] },
    collect: async () => ({ git: undefined, pages: [{ href: 'https://exemple.fr/', text: 'Accueil' }] }) };
  const result = await draftContext({ ...options, prompt: async (agent, text) => { sent = text; return '```markdown\n### Public\nÉquipes\n```'; } });
  assert.deepEqual(result, { text: '### Public\nÉquipes', pages: 1 });
  const data = JSON.parse(sent.split('\n\n').at(-1));
  assert.deepEqual([data.explications, data.references.pages[0].text], ['Pour les équipes', 'Accueil']);
  await assert.rejects(draftContext({ ...options, prompt: async () => ' ' }), /vide/);
});
