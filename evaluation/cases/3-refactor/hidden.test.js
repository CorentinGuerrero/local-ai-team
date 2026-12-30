import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { customerRecord } from '../src/customers.js';
import { supplierRecord } from '../src/suppliers.js';
const base = { name: ' Ana  Roy ', email: ' Ana@Example.COM ', phone: '+33 6.12-34 56 78' };
test('les fiches gardent leur forme et leur casse', () => {
  assert.deepEqual(customerRecord({ ...base, vat: 'x' }), { name: 'Ana Roy', email: 'ana@example.com', phone: '+33612345678' });
  assert.deepEqual(supplierRecord({ ...base, vat: ' fr1 ' }), { name: 'Ana Roy', email: 'Ana@Example.COM', phone: '+33612345678', vat: 'FR1' });
});
test('le téléphone reste facultatif pour un fournisseur seulement', () => {
  assert.equal(supplierRecord({ ...base, phone: '' }).phone, '');
  assert.throws(() => customerRecord({ ...base, phone: '' }), /téléphone est invalide/);
  assert.throws(() => supplierRecord({ ...base, phone: '12' }), /téléphone est invalide/);
});
test('les longueurs de nom restent différentes', () => {
  assert.equal(supplierRecord({ ...base, name: 'a'.repeat(120) }).name.length, 120);
  assert.throws(() => supplierRecord({ ...base, name: 'a'.repeat(121) }), /trop long/);
  assert.equal(customerRecord({ ...base, name: 'a'.repeat(80) }).name.length, 80);
  assert.throws(() => customerRecord({ ...base, name: 'a'.repeat(81) }), /trop long/);
});
test('les erreurs gardent leur texte et leur ordre', () => {
  for (const record of [customerRecord, supplierRecord]) {
    assert.throws(() => record({}), { message: 'Le nom est obligatoire.' });
    assert.throws(() => record({ name: 'a', phone: '1' }), { message: 'L’adresse e-mail est invalide.' });
  }
});
test('la validation n’est écrite qu’une fois', () => {
  const files = readdirSync('src').filter(name => name.endsWith('.js')).map(name => readFileSync('src/' + name, 'utf8'));
  for (const text of ['Le nom est obligatoire.', 'adresse e-mail est invalide.', 'Le téléphone est invalide.']) assert.equal(files.join('\n').split(text).length - 1, 1, text);
});
