import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle } from '../src/api.js';
import { createStore } from '../src/store.js';

const setup = lines => {
  const store = createStore({ products: [{ id: 'a', price: 1000, stock: 10 }, { id: 'b', price: 300, stock: 10 }, { id: 'c', price: 9000, stock: 10 }] });
  const { body } = handle(store, { method: 'POST', path: '/orders', body: { lines } });
  return { store, id: body.id, back: (rows, order = body.id) => handle(store, { method: 'POST', path: '/orders/' + order + '/return', body: { lines: rows } }) };
};
const stock = (store, id) => store.products.get(id).stock;

test('un retour partiel rembourse les articles, pas la livraison', () => {
  const { store, id, back } = setup([{ product: 'a', quantity: 2 }, { product: 'b', quantity: 1 }]);
  const { status, body } = back([{ product: 'a', quantity: 1 }]);
  assert.deepEqual([status, body.refund, body.order.id, stock(store, 'a')], [200, 1000, id, 9]);
});
test('le dernier article rendu rembourse la livraison, une seule fois', () => {
  const { store, back } = setup([{ product: 'a', quantity: 2 }, { product: 'b', quantity: 1 }]);
  assert.equal(back([{ product: 'a', quantity: 2 }]).body.refund, 2000);
  assert.equal(back([{ product: 'b', quantity: 1 }]).body.refund, 790);
  assert.deepEqual([stock(store, 'a'), stock(store, 'b')], [10, 10]);
  assert.equal(back([{ product: 'b', quantity: 1 }]).status, 409);
});
test('une commande livrée gratuitement ne rembourse aucune livraison', () => assert.equal(setup([{ product: 'c', quantity: 1 }]).back([{ product: 'c', quantity: 1 }]).body.refund, 9000));
test('le prix remboursé est celui de l’achat', () => {
  const { store, back } = setup([{ product: 'a', quantity: 2 }]);
  store.products.get('a').price = 1500;
  assert.equal(back([{ product: 'a', quantity: 1 }]).body.refund, 1000);
  assert.equal(back([{ product: 'a', quantity: 1 }]).body.refund, 1490);
});
test('les retours successifs ne dépassent pas l’achat', () => {
  const { store, back } = setup([{ product: 'a', quantity: 2 }]);
  back([{ product: 'a', quantity: 1 }]);
  assert.equal(back([{ product: 'a', quantity: 2 }]).status, 409);
  assert.equal(stock(store, 'a'), 9);
});
test('le même produit sur deux lignes est compté en tout, à l’achat comme au retour', () => {
  const twice = setup([{ product: 'a', quantity: 2 }]);
  assert.equal(twice.back([{ product: 'a', quantity: 1 }, { product: 'a', quantity: 2 }]).status, 409);
  assert.equal(stock(twice.store, 'a'), 8);
  const split = setup([{ product: 'a', quantity: 1 }, { product: 'a', quantity: 2 }]);
  assert.deepEqual([split.back([{ product: 'a', quantity: 3 }]).body.refund, stock(split.store, 'a')], [3490, 10]);
});
test('une demande refusée ne change rien', () => {
  const { store, back } = setup([{ product: 'a', quantity: 2 }, { product: 'b', quantity: 1 }]);
  assert.equal(back([{ product: 'a', quantity: 1 }, { product: 'b', quantity: 5 }]).status, 409);
  assert.deepEqual([stock(store, 'a'), stock(store, 'b')], [8, 9]);
  assert.equal(back([{ product: 'a', quantity: 2 }]).body.refund, 2000);
});
test('les erreurs suivent les règles des commandes', () => {
  const { back } = setup([{ product: 'a', quantity: 2 }]);
  assert.equal(back([]).status, 400);
  assert.equal(back(undefined).status, 400);
  for (const quantity of [0, -1, 1.5, '1']) assert.equal(back([{ product: 'a', quantity }]).status, 400);
  assert.equal(back([{ product: 'a', quantity: 1 }], 'o99').status, 404);
});
