import { customerRecord } from './customers.js';

export function importCustomers(store, text) {
  const [header, ...lines] = text.trim().split(/\r?\n/).map(line => line.split(';').map(cell => cell.replace(/^"|"$/g, '').trim()));
  let added = 0, skipped = 0;
  lines.forEach((cells, index) => {
    const input = Object.fromEntries(header.map((name, column) => [name, cells[column]]));
    let record;
    try { record = customerRecord(input); } catch (error) { throw new Error('Ligne ' + (index + 2) + ' : ' + error.message); }
    if ([...store.customers.values()].some(customer => customer.email === record.email)) { skipped++; return; }
    const id = 'c' + (store.customers.size + 1);
    store.customers.set(id, { id, ...record });
    added++;
  });
  return { added, skipped };
}
