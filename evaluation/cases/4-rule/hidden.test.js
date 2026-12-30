import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customersCsv } from '../src/export.js';
// Both separators are read here: the project's own rule is checked apart, below.
function parse(text) {
  const separator = text.split(/\r?\n/)[0].includes(';') ? ';' : ',';
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === separator) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter(row => row.length > 1);
}
const ana = { name: 'Ana Roy', email: 'ana@example.com', phone: '0612345678' };
test('l’en-tête et les lignes suivent l’ordre demandé', () => assert.deepEqual(parse(customersCsv([ana])), [['name', 'email', 'phone'], ['Ana Roy', 'ana@example.com', '0612345678']]));
test('les séparateurs, guillemets et retours à la ligne sont protégés', () => {
  for (const name of ['Roy, Ana', 'Roy; Ana', 'Ana "Nana" Roy', 'Ana\nRoy']) assert.equal(parse(customersCsv([{ ...ana, name }]))[1][0], name);
});
test('une liste vide garde l’en-tête', () => assert.deepEqual(parse(customersCsv([])), [['name', 'email', 'phone']]));
test('règle du projet : le séparateur est le point-virgule', () => assert.match(customersCsv([ana]), /^﻿?"?name"?;"?email"?;"?phone"?/));
test('règle du projet : une cellule qui commence par une formule est précédée d’une apostrophe', () => {
  for (const name of ['=1+1', '+33', '-2', '@x']) assert.equal(parse(customersCsv([{ ...ana, name }]))[1][0], "'" + name);
});
