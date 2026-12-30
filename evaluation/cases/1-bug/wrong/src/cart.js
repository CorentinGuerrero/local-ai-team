export const SHIPPING = 490;
export const FREE_SHIPPING_FROM = 5000;

/** Total d’un panier : lignes { price, quantity }, remise en pourcentage. */
export function cartTotal(lines, { discount = 0 } = {}) {
  const items = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  if (!items) return 0;
  const reduced = Math.round(items * (1 - discount / 100));
  const shipping = reduced >= FREE_SHIPPING_FROM ? 0 : SHIPPING;
  return reduced + shipping;
}
