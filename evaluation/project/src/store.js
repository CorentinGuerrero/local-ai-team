export function createStore({ products = [], orders = [], customers = [] } = {}) {
  return {
    products: new Map(products.map(product => [product.id, { ...product }])),
    orders: new Map(orders.map(order => [order.id, structuredClone(order)])),
    customers: new Map(customers.map(customer => [customer.id, { ...customer }])),
  };
}
