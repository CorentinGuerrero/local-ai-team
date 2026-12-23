import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderNodes } from '../support/web.mjs';
import { markdown as nodes } from '../../dist/apps/web/src/markdown.js';

// Strip the test host only, retaining the exact markup Vue would render.
const markdown = async text => (await renderNodes(nodes(text))).slice('<div>'.length, -'</div>'.length);

test('agent Markdown never injects HTML and only links http(s) addresses', async () => {
  const html = await markdown('<img src=x onerror=alert(1)> **<b>gras</b>** [piège](javascript:alert(1)) [ok](https://a.example/x?a=1&b="2")\n' +
    '```\n<script>alert(1)</script>\n```\n| <i>a</i> | b |\n| - | - |\n| `<x>` | [l](data:text/html,x) |');
  assert.doesNotMatch(html, /<(?:img|script|b|i|x)\b/);
  assert.doesNotMatch(html, /href="(?!https:\/\/)/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<strong>&lt;b&gt;gras&lt;\/b&gt;<\/strong>/);
  assert.match(html, /\[piège\]\(javascript:alert\(1\)\)/);
  assert.match(html, /<a href="https:\/\/a\.example\/x\?a=1&amp;b=&quot;2&quot;" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(html, /<pre><code>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/code><\/pre>/);
  assert.doesNotMatch(html, /style=/, 'the page CSP blocks inline styles');
});

test('headings, emphasis, code, quotes and rules render as in an agent report', async () => {
  const html = await markdown('## Synthèse\n\n**Constat.** Voir `server.mjs` et *la suite* ; snake_case_name et 2 * 3 * 4 restent tels quels.\n' +
    'Deuxième ligne.\n\n> Citation\n\n---\n\n```js\nconst a = 1;\n```');
  assert.match(html, /^<h4>Synthèse<\/h4>/, 'agent headings sit below the page headings');
  assert.match(html, /<p><strong>Constat\.<\/strong> Voir <code>server\.mjs<\/code> et <em>la suite<\/em> ; snake_case_name et 2 \* 3 \* 4 restent tels quels\.<br>Deuxième ligne\.<\/p>/);
  assert.match(html, /<blockquote><p>Citation<\/p><\/blockquote><hr>/);
  assert.match(html, /<pre data-language="js"><code>const a = 1;<\/code><\/pre>$/);
});

test('lists nest, number from their start and show task boxes', async () => {
  const html = await markdown('- Un\n- **Deux**\n  - imbriqué\n- [x] fait\n- [ ] à faire\n\n3. trois\n4. quatre\n\nFin.');
  assert.equal(html, '<ul><li>Un</li><li><strong>Deux</strong><ul><li>imbriqué</li></ul></li>' +
    '<li class="task"><span class="task-box done" role="img" aria-label="Fait"></span>fait</li>' +
    '<li class="task"><span class="task-box" role="img" aria-label="À faire"></span>à faire</li></ul>' +
    '<ol start="3"><li>trois</li><li>quatre</li></ol><p>Fin.</p>');
});

test('tables keep their alignment and escaped pipes', async () => {
  const html = await markdown('| Fichier | Rôle |\n| :-- | :-: |\n| `server.mjs` | a \\| b |\n| seul |');
  assert.equal(html, '<div class="table-wrap"><table><thead><tr><th>Fichier</th><th class="align-center">Rôle</th></tr></thead><tbody>' +
    '<tr><td><code>server.mjs</code></td><td class="align-center">a | b</td></tr><tr><td>seul</td><td class="align-center"></td></tr></tbody></table></div>');
});

test('plain text keeps its paragraphs and line breaks', async () => {
  assert.equal(await markdown('Ligne 1\nLigne 2\n\nParagraphe'), '<p>Ligne 1<br>Ligne 2</p><p>Paragraphe</p>');
  assert.equal(await markdown(''), '');
  assert.equal(await markdown(undefined), '');
});

test('agent Markdown preserves nested code and bounds deeply nested quotes', async () => {
  const html = await markdown('**Voir `<script>` et [ce lien](https://example.org)**\n\n' +
    '> '.repeat(1000) + '<img src=x>');
  assert.match(html, /<strong>Voir <code>&lt;script&gt;<\/code> et <a href="https:\/\/example.org"/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<script|<img/);
  assert.ok(html.split('<blockquote>').length <= 33);
});
