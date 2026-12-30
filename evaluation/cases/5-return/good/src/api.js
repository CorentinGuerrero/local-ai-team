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
  const order = { id: 'o' + (store.orders.size + 1), status: 'paid', lines: lines.map(({ product, quantity }) => ({ product, quantity, price: store.products.get(product).price })),
    total: cartTotal(lines.map(({ product, quantity }) => ({ price: store.products.get(product).price, quantity }))) };
  store.orders.set(order.id, order);
  return reply(201, order);
}

/** Rend une partie d’une commande. Tout est vérifié avant la première écriture. */
function returnLines(store, id, body) {
  const order = store.orders.get(id);
  if (!order) return problem(404, 'Commande introuvable.');
  const lines = body?.lines;
  if (!Array.isArray(lines) || !lines.length) return problem(400, 'Le retour est vide.');
  const wanted = new Map();
  for (const { product, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity < 1) return problem(400, 'Quantité invalide.');
    wanted.set(product, (wanted.get(product) || 0) + quantity);
  }
  const left = product => order.lines.filter(line => line.product === product).reduce((sum, line) => sum + line.quantity - (line.returned || 0), 0);
  for (const [product, quantity] of wanted) {
    if (!order.lines.some(line => line.product === product)) return problem(404, 'Produit introuvable.');
    if (left(product) < quantity) return problem(409, 'Le retour dépasse la quantité achetée.');
  }
  let refund = 0;
  for (const [product, quantity] of wanted) {
    let rest = quantity;
    for (const line of order.lines.filter(item => item.product === product)) {
      const taken = Math.min(rest, line.quantity - (line.returned || 0));
      line.returned = (line.returned || 0) + taken;
      refund += taken * line.price;
      rest -= taken;
    }
    store.products.get(product).stock += quantity;
  }
  if (order.lines.every(line => line.returned === line.quantity)) {
    refund += order.total - order.lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  }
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
