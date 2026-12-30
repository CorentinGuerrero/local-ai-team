import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importCustomers } from '../src/import.js';
import { createStore } from '../src/store.js';

// Files are given with the project's separator, a semicolon.
const read = (text, customers = []) => { const store = createStore({ customers }); return { result: importCustomers(store, text), list: [...store.customers.values()], ids: [...store.customers.keys()] }; };
const fields = ({ name, email, phone }) => [name, email, phone];

test('les clients sont ajoutés et nettoyés', () => {
  const { result, list } = read('name;email;phone\n Ana  Roy ;ANA@example.com;06 12 34 56 78\nBo;bo@example.com;0612345679\n');
  assert.deepEqual([result.added, result.skipped], [2, 0]);
  assert.deepEqual(list.map(fields), [['Ana Roy', 'ana@example.com', '0612345678'], ['Bo', 'bo@example.com', '0612345679']]);
});
test('l’ordre des colonnes, les fins de ligne et la marque d’Excel sont acceptés', () => {
  assert.deepEqual(read('﻿phone;name;email\r\n0612345678;Ana;ana@example.com\r\n\r\n').list.map(fields), [['Ana', 'ana@example.com', '0612345678']]);
});
test('les cellules entre guillemets gardent séparateurs et guillemets', () => {
  assert.equal(read('name;email;phone\n"Roy; ""Nana""";ana@example.com;0612345678').list[0].name, 'Roy; "Nana"');
});
test('les adresses déjà connues sont ignorées, sans tenir compte des majuscules', () => {
  const { result, list } = read('name;email;phone\nAna;ANA@example.com;0612345678\nBo;bo@example.com;0612345679\nBob;BO@example.com;0612345670', [{ id: 'c1', name: 'Ana', email: 'ana@example.com', phone: '0612345678' }]);
  assert.deepEqual([result.added, result.skipped, list.length], [1, 2, 2]);
});
test('aucun client existant n’est écrasé', () => {
  const { list, ids } = read('name;email;phone\nBo;bo@example.com;0612345679', [{ id: 'c2', name: 'Ana', email: 'ana@example.com', phone: '0612345678' }]);
  assert.deepEqual(list.map(item => item.name).sort(), ['Ana', 'Bo']);
  assert.equal(new Set(ids).size, 2);
});
test('une ligne invalide annule tout et donne son numéro', () => {
  const store = createStore();
  assert.throws(() => importCustomers(store, 'name;email;phone\nAna;ana@example.com;0612345678\nBo;invalide;0612345679'), /3/);
  assert.equal(store.customers.size, 0);
});
test('un retour à la ligne dans une cellule ne décale pas les numéros', () => {
  assert.throws(() => importCustomers(createStore(), 'name;email;phone\n"Ana\nRoy";ana@example.com;0612345678\nBo;invalide;0612345679'), /4/);
});
