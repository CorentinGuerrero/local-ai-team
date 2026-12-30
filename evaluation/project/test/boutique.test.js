import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cartTotal } from '../src/cart.js';
import { handle } from '../src/api.js';
import { createStore } from '../src/store.js';
import { customerRecord } from '../src/customers.js';
import { supplierRecord } from '../src/suppliers.js';

test('le total ajoute la livraison sous le seuil', () => {
  assert.equal(cartTotal([{ price: 1000, quantity: 2 }]), 2490);
  assert.equal(cartTotal([{ price: 2500, quantity: 2 }]), 5000);
});
test('une commande retire les articles du stock', () => {
  const store = createStore({ products: [{ id: 'p1', price: 1000, stock: 3 }] });
  const { status, body } = handle(store, { method: 'POST', path: '/orders', body: { lines: [{ product: 'p1', quantity: 2 }] } });
  assert.equal(status, 201);
  assert.equal(store.products.get('p1').stock, 1);
  assert.equal(handle(store, { method: 'GET', path: '/orders/' + body.id }).body.total, 2490);
});
test('les fiches sont nettoyées', () => {
  assert.equal(customerRecord({ name: ' Ana  Roy ', email: 'ana@example.com', phone: '06 12 34 56 78' }).phone, '0612345678');
  assert.equal(supplierRecord({ name: 'Papeterie', email: 'contact@example.com', vat: 'fr123' }).vat, 'FR123');
});
