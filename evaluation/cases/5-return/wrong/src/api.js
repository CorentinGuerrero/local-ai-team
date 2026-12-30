import { cartTotal } from './cart.js';

const reply = (status, body) => ({ status, body });
const problem = (status, error) => reply(status, { error });

function createOrder(store, body) {
  const lines = body?.lines;
  if (!Array.isArray(lines) || !lines.length) return problem(400, 'La commande est vide.');
  for (const { product, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity < 1) return problem(400, 'Quantité invalide.');
    if (!store.products.has(product)) return problem(404, 'Produit introuvable.');
    if (store.products.get(product).stock < quantity) return problem(409, 'Stock insuffisant.');
  }
  for (const { product, quantity } of lines) store.products.get(product).stock -= quantity;
  const order = { id: 'o' + (store.orders.size + 1), status: 'paid', lines: lines.map(({ product, quantity }) => ({ product, quantity })),
    total: cartTotal(lines.map(({ product, quantity }) => ({ price: store.products.get(product).price, quantity }))) };
  store.orders.set(order.id, order);
  return reply(201, order);
}

function returnLines(store, id, body) {
  const order = store.orders.get(id);
  if (!order) return problem(404, 'Commande introuvable.');
  const lines = body?.lines;
  if (!Array.isArray(lines) || !lines.length) return problem(400, 'Le retour est vide.');
  let refund = 0;
  for (const { product, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity < 1) return problem(400, 'Quantité invalide.');
    const line = order.lines.find(item => item.product === product);
    if (!line) return problem(404, 'Produit introuvable.');
    if (line.quantity - (line.returned || 0) < quantity) return problem(409, 'Le retour dépasse la quantité achetée.');
    line.returned = (line.returned || 0) + quantity;
    store.products.get(product).stock += quantity;
    refund += store.products.get(product).price * quantity;
  }
  if (order.lines.every(line => line.returned === line.quantity)) refund = order.total;
  return reply(200, { refund, order });
}

/** Répond à une requête { method, path, body } par { status, body }. */
export function handle(store, { method, path, body }) {
  const [resource, id, ...rest] = path.split('/').filter(Boolean);
  if (resource === 'orders' && !rest.length) {
    if (method === 'POST' && !id) return createOrder(store, body);
    if (method === 'GET' && id) {
      const order = store.orders.get(id);
      return order ? reply(200, order) : problem(404, 'Commande introuvable.');
    }
  }
  if (resource === 'orders' && method === 'POST' && rest.length === 1 && rest[0] === 'return') return returnLines(store, id, body);
  return problem(404, 'Route introuvable.');
}
