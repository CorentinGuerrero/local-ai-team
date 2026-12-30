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

function cancelOrder(store, id) {
  const order = store.orders.get(id);
  if (!order) return problem(404, 'Commande introuvable.');
  if (order.status === 'shipped') return problem(409, 'Annulation impossible.');
  for (const { product, quantity } of order.lines) {
    const item = store.products.get(product);
    if (item) item.stock += quantity;
  }
  order.status = 'canceled';
  return reply(200, order);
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
  if (resource === 'orders' && method === 'POST' && rest.length === 1 && rest[0] === 'cancel') return cancelOrder(store, id);
  return problem(404, 'Route introuvable.');
}
