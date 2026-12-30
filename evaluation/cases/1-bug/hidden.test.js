import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cartTotal } from '../src/cart.js';
test('la remise ne touche pas la livraison', () => assert.equal(cartTotal([{ price: 1000, quantity: 2 }], { discount: 10 }), 2290));
test('le seuil de livraison gratuite reste calculé avant remise', () => assert.equal(cartTotal([{ price: 2500, quantity: 2 }], { discount: 10 }), 4500));
test('les totaux restent des centimes entiers', () => assert.equal(cartTotal([{ price: 333, quantity: 1 }], { discount: 15 }), 773));
test('un panier vide et un panier sans remise ne changent pas', () => { assert.equal(cartTotal([]), 0); assert.equal(cartTotal([{ price: 1000, quantity: 1 }]), 1490); });
