# Boutique

Petit service de commandes, sans dépendance. Les montants sont en centimes.

- `src/cart.js` : total d’un panier
- `src/store.js` : données en mémoire
- `src/api.js` : routes HTTP, appelées par `handle(store, { method, path, body })`
- `src/customers.js` et `src/suppliers.js` : fiches des clients et des fournisseurs

Lance les tests avec `npm test`.
