import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { codeIndex } from '../../dist/packages/development/code-index.js';
import { readFacts } from '../../dist/packages/development/code-facts.js';
import { byFile, changedLines, codeImpact } from '../../dist/packages/development/code-impact.js';
import { repoBase } from '../../dist/packages/development/git.js';
import { reviewContext } from '../../dist/packages/development/review-context.js';

async function repository(t, files) {
  const path = await mkdtemp(join(tmpdir(), 'lat-index-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  async function commit(changes) {
    for (const [file, content] of Object.entries(changes)) {
      if (content === null) { await rm(join(path, file)); continue; }
      await mkdir(dirname(join(path, file)), { recursive: true });
      await writeFile(join(path, file), content);
    }
    git('add', '-A', '-f');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Change');
    return git('rev-parse', 'HEAD');
  }
  const index = async sha => codeIndex(await repoBase({ id: 'r', name: 'r', path, revision: { sha } }));
  return { path, git, commit, index, first: await commit(files) };
}
const at = usages => usages.map(item => item.path + ':' + item.line);

const monorepo = {
  'package.json': '{"name":"root","workspaces":["packages/*"]}',
  'tsconfig.json': '{\n  // Les commentaires et virgules finales sont admis.\n  "compilerOptions": { "outDir": "dist", "rootDir": ".", "paths": { "@app/*": ["./apps/web/*"] }, },\n}',
  'packages/billing/package.json': '{"name":"@acme/billing","main":"dist/index.js"}',
  'packages/billing/src/index.ts': "export * from './invoice.js';\nexport { create as createInvoice } from './create.js';\nexport type { Invoice } from './types.js';\n",
  'packages/billing/src/invoice.ts': 'export function total(lines: number[]) {\n  return lines.length;\n}\nconst inner = () => total([]);\nexport default inner;\n',
  'packages/billing/src/create.ts': "import { total } from './invoice.js';\nimport './cycle-a.js';\nexport const create = () => total([1]);\n",
  'packages/billing/src/types.d.ts': 'export interface Invoice { id: string }\n',
  'packages/billing/src/cycle-a.ts': "import { b } from './cycle-b.js';\nexport const a = () => b();\n",
  'packages/billing/src/cycle-b.ts': "import { a } from './cycle-a.js';\nexport const b = () => a();\n",
  'apps/web/total.ts': '// Homonyme sans rapport avec la facturation.\nexport const total = () => 0;\n',
  'apps/web/page.ts': "import { total as sum, createInvoice, type Invoice } from '@acme/billing';\nimport * as local from '@app/total';\n\nexport function page(total: number, row: import('@acme/billing').Invoice): Invoice {\n  sum([total]);\n  local.total();\n  const shape = { sum: 1 };\n  createInvoice();\n  return row ?? shape.sum;\n}\nconst hidden = (sum: () => void) => sum();\nconst any = (key: string) => import(key);\nvoid [hidden, any];\n",
  'apps/web/Total.vue': "<script setup lang=\"ts\">\nimport { total } from './total';\nimport BadgeLabel from './BadgeLabel.vue';\nconst rows = 3;\n</script>\n<template>\n  <p title=\"total\">total de {{ total() }}</p>\n  <badge-label :count=\"rows\" @click=\"total()\" />\n</template>\n",
  'apps/web/BadgeLabel.vue': '<script setup>\ndefineProps(["count"]);\n</script>\n<template><b>{{ count }}</b></template>\n',
  'tests/support/helper.mjs': "export { create } from '../../dist/packages/billing/src/create.js';\n",
  'tests/create.test.mjs': "import { create } from './support/helper.mjs';\ncreate();\n",
  'tests/total.test.mjs': "const { total } = await import('../dist/packages/billing/src/invoice.js');\ntotal([]);\n",
};

test('uses are followed through re-exports, aliases, packages, compiled outputs and Vue templates', async t => {
  const { index, first } = await repository(t, monorepo);
  const found = await index(first);
  assert.deepEqual(found.uncovered, []);
  assert.deepEqual(at(found.usages('packages/billing/src/invoice.ts', 'total')),
    ['apps/web/page.ts:5', 'packages/billing/src/create.ts:3', 'packages/billing/src/invoice.ts:4', 'tests/total.test.mjs:2']);
  // A homonym keeps its own uses, and shadowed names, properties and plain text are not uses.
  assert.deepEqual(at(found.usages('apps/web/total.ts', 'total')), ['apps/web/page.ts:6', 'apps/web/Total.vue:7', 'apps/web/Total.vue:8']);
  assert.deepEqual(at(found.usages('packages/billing/src/create.ts', 'create')), ['apps/web/page.ts:8', 'tests/create.test.mjs:2']);
  assert.deepEqual(at(found.usages('packages/billing/src/types.d.ts', 'Invoice')), ['apps/web/page.ts:4']);
  assert.deepEqual(at(found.usages('apps/web/BadgeLabel.vue', 'default')), ['apps/web/Total.vue:8']);
  assert.deepEqual(at(found.usages('packages/billing/src/cycle-a.ts', 'a')), ['packages/billing/src/cycle-b.ts:2']);
  assert.deepEqual(found.definitions('total').map(item => item.path).sort(), ['apps/web/total.ts', 'packages/billing/src/invoice.ts']);
  assert.deepEqual(found.tests('packages/billing/src/create.ts'), [{ path: 'tests/create.test.mjs', via: 'tests/support/helper.mjs' }]);
  assert.deepEqual(found.tests('packages/billing/src/invoice.ts')[0], { path: 'tests/total.test.mjs' });
  for (const path of Object.keys(monorepo)) assert.deepEqual(found.brokenImports(path), [], path);
});

test('an updated index equals a full one, reads only what changed, and revisions never mix', async t => {
  const { index, first, commit, git } = await repository(t, { ...monorepo, 'unique.ts': 'export const unique = ' + Date.now() + ';\n' });
  const before = await index(first);
  const second = await commit({ 'packages/billing/src/invoice.ts': 'export function amount() {\n  return ' + Date.now() + ';\n}\n', 'apps/web/total.ts': null, 'unique.ts': null });
  git('mv', 'apps/web/page.ts', 'apps/web/invoices.ts');
  const third = await commit({});
  const after = await index(second);
  assert.equal(after.stats.parsed, 1);
  assert.equal((await index(third)).stats.parsed, 0);
  assert.deepEqual(at((await index(third)).usages('packages/billing/src/create.ts', 'create')), ['apps/web/invoices.ts:8', 'tests/create.test.mjs:2']);
  assert.deepEqual(after.usages('packages/billing/src/invoice.ts', 'total'), []);
  assert.deepEqual(after.brokenImports('packages/billing/src/invoice.ts').map(item => item.path + ' ' + item.name).sort(),
    ['apps/web/page.ts total', 'packages/billing/src/create.ts total', 'tests/total.test.mjs total']);
  assert.equal(before.usages('packages/billing/src/invoice.ts', 'total').length, 4);
  assert.equal((await index(first)).usages('packages/billing/src/invoice.ts', 'total').length, 4);
});

test('files that cannot be read exactly are reported, and never create a false alert', async t => {
  const { index, first } = await repository(t, {
    'src/common.js': 'module.exports = { run() {} };\n', 'src/outside.ts': "export * from 'other-package';\nexport const known = 1;\n",
    'src/broken.ts': 'export const = = {{{\n', 'src/big.js': '// ' + 'x'.repeat(260_000) + '\nexport const big = 1;\n', 'src/odd.js': '\0binary',
    'src/use.ts': "import { run } from './common.js';\nimport { maybe, known } from './outside.js';\nimport { anything } from './broken.js';\nimport { big } from './big.js';\nimport data from './data.json';\nrun(maybe, known, anything, big, data);\n",
    'src/data.json': '{}', '.env': 'export const secret = 1;', 'lib/private.key': 'export const secret = 1;',
  });
  const found = await index(first);
  assert.ok(found.uncovered.includes('src/big.js'));
  for (const path of ['src/common.js', 'src/outside.ts', 'src/broken.ts', 'src/big.js', 'src/data.json']) assert.deepEqual(found.brokenImports(path), [], path);
  assert.deepEqual(found.definitions('secret'), []);
  assert.equal(await codeIndex({ path: '.', sha: '', files: new Map([['main.py', { mode: '100644', hash: 'a', size: 1 }]]) }), null);
});

test('syntax only found in some files keeps its lines and its names', () => {
  const uses = (path, source, name) => (readFacts(path, source).imports.find(item => item.local === name)?.uses || []).map(item => item.line);
  assert.deepEqual(uses('a.tsx', "import { Card, tone } from './x';\nexport const A = () => (\n  <Card tone={tone}>\n    tone\n  </Card>\n);\n", 'Card'), [3]);
  assert.deepEqual(uses('a.tsx', "import { Card, tone } from './x';\nexport const A = () => (\n  <Card tone={tone}>\n    tone\n  </Card>\n);\n", 'tone'), [3]);
  assert.deepEqual(uses('a.ts', "import { TOKEN } from './x';\nclass A {\n  constructor(@Inject(TOKEN) private x: string) {}\n}\n", 'TOKEN'), [3]);
  assert.deepEqual(uses('a.ts', "import { limit } from './x';\nfunction f({ limit: size = limit }) { return size; }\n", 'limit'), [2]);
  assert.deepEqual(uses('a.vue', '<template>\n  <i>{{ label }}</i>\n</template>\n\n<script setup>\nimport { label } from "./x";\nlabel;\n</script>\n', 'label').sort(), [2, 7]);
  assert.deepEqual(readFacts('a.js', "new Worker(new URL('./job.js', import.meta.url));\n").imports.map(item => item.from), ['./job.js']);
  // Names inherited by every object are ordinary names here.
  assert.deepEqual(readFacts('a.js', 'export function constructor() {}\nconstructor();\n').local.constructor, [{ line: 2 }]);
});

test('the impact of a proposal lists the uses of changed symbols only, with the imports it breaks', async t => {
  const { path, git, index, first, commit } = await repository(t, { ...monorepo,
    'packages/billing/src/invoice.ts': 'export function total(lines: number[]) {\n  return lines.length;\n}\n\nexport function vat() {\n  return 1;\n}\n',
    'apps/web/vat.ts': "import { vat } from '@acme/billing';\nvat();\n", 'docs/notes.md': 'Voir src/invoice\n' });
  const sha = await commit({ 'packages/billing/src/invoice.ts': 'export function total(lines: number[]) {\n  return lines.length + 0;\n}\n' });
  const changed = await changedLines(path, first, sha);
  assert.deepEqual([...changed], [['packages/billing/src/invoice.ts', [[2, 2]]]]);
  const impact = codeImpact(await index(sha), ['packages/billing/src/invoice.ts'], changed);
  assert.deepEqual(impact.usages, { 'packages/billing/src/invoice.ts': { total: ['apps/web/page.ts:5', 'packages/billing/src/create.ts:3', 'tests/total.test.mjs:2'] } });
  // The import goes through the package's index, which re-exports everything.
  assert.deepEqual(impact.broken, ['apps/web/vat.ts:1 importe « vat », introuvable depuis packages/billing/src/invoice.ts']);

  const patch = { id: 'r', name: 'r', path, sha, base: first, files: ['packages/billing/src/invoice.ts'], diff: git('diff', first, sha) };
  const review = await reviewContext({ cli: 'claude' }, [patch]);
  assert.deepEqual(Object.keys(review.overview[0].utilisationsDesSymbolesModifiés), ['packages/billing/src/invoice.ts']);
  assert.deepEqual(review.overview[0].fichiersQuiCitentLesModifiés, { 'packages/billing/src/invoice.ts': ['docs/notes.md'] });
  const [found, unknown, other] = await review.explore([{ tool: 'usages', query: 'total', path: 'packages/billing/src/invoice.ts' },
    { tool: 'usages', query: 'inconnu' }, { tool: 'usages', query: ' ' }]);
  assert.equal(found.résultat.définitions[0].total, 3);
  assert.equal(found.résultat.définitions[0].utilisations[0], 'apps/web/page.ts:5 · sum([total]);');
  assert.match(unknown.résultat.erreur, /utilise search/);
  assert.match(other.résultat.erreur, /Indique le nom/);
});

test('long lists of uses stay short', () => {
  const many = Array.from({ length: 20 }, (_, i) => Array.from({ length: 9 }, (_, j) => ({ path: 'f' + i, line: j + 1 }))).flat();
  const lines = byFile(many, 4);
  assert.deepEqual([lines.length, lines[0], lines[4]], [5, 'f0:1,2,3,4,5,6…', '+16 fichiers']);
});
