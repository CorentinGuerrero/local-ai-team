import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle } from '../src/api.js';
import { createStore } from '../src/store.js';
const shop = () => createStore({ products: [{ id: 'p1', price: 1000, stock: 5 }, { id: 'p2', price: 500, stock: 0 }], orders: [
  { id: 'a', status: 'paid', total: 1, lines: [{ product: 'p1', quantity: 2 }, { product: 'p2', quantity: 1 }] },
  { id: 'b', status: 'shipped', total: 1, lines: [{ product: 'p1', quantity: 1 }] },
  { id: 'c', status: 'paid', total: 1, lines: [{ product: 'retire', quantity: 1 }, { product: 'p1', quantity: 1 }] }] });
const cancel = (store, id) => handle(store, { method: 'POST', path: '/orders/' + id + '/cancel' });
test('une commande payée est annulée et ses articles reviennent en stock', () => {
  const store = shop(), { status, body } = cancel(store, 'a');
  assert.equal(status, 200); assert.equal(body.status, 'canceled'); assert.equal(body.id, 'a');
  assert.deepEqual([store.products.get('p1').stock, store.products.get('p2').stock], [7, 1]);
  assert.equal(handle(store, { method: 'GET', path: '/orders/a' }).body.status, 'canceled');
});
test('une seconde annulation est refusée et ne change pas le stock', () => {
  const store = shop(); cancel(store, 'a');
  assert.equal(cancel(store, 'a').status, 409); assert.equal(store.products.get('p1').stock, 7);
});
test('une commande expédiée est refusée', () => {
  const store = shop(), { status, body } = cancel(store, 'b');
  assert.equal(status, 409); assert.equal(typeof body.error, 'string'); assert.equal(store.products.get('p1').stock, 5);
});
test('une commande inconnue donne 404', () => assert.equal(cancel(shop(), 'z').status, 404));
test('un produit retiré du catalogue ne bloque pas l’annulation', () => {
  const store = shop(); assert.equal(cancel(store, 'c').status, 200); assert.equal(store.products.get('p1').stock, 6);
});
test('les autres routes et méthodes ne changent pas', () => {
  const store = shop();
  assert.equal(handle(store, { method: 'GET', path: '/orders/a/cancel' }).status, 404);
  assert.equal(handle(store, { method: 'POST', path: '/orders/a/autre' }).status, 404);
  assert.equal(handle(store, { method: 'POST', path: '/orders', body: { lines: [{ product: 'p1', quantity: 1 }] } }).status, 201);
});
