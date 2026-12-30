import { customerRecord } from './customers.js';

/** Lignes d’un CSV, avec le numéro où chacune commence dans le fichier. */
function rows(text) {
  const found = [];
  let row = { line: 1, cells: [] }, cell = '', quoted = false, line = 1;
  const endRow = () => { row.cells.push(cell); cell = ''; if (row.cells.some(value => value.trim())) found.push(row); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ';') { row.cells.push(cell); cell = ''; }
    else if (c === '\n') { endRow(); row = { line, cells: [] }; } else if (c !== '\r') cell += c;
  }
  endRow();
  return found;
}

/** Ajoute les clients d’un fichier CSV. Une ligne invalide annule tout l’import. */
export function importCustomers(store, text) {
  const [header, ...lines] = rows(text.replace(/^﻿/, ''));
  const columns = ['name', 'email', 'phone'].map(name => header ? header.cells.findIndex(cell => cell.trim().toLowerCase() === name) : -1);
  if (columns.includes(-1)) throw new Error('Les colonnes name, email et phone sont obligatoires.');
  const known = new Set([...store.customers.values()].map(customer => customer.email.toLowerCase()));
  const added = [];
  let skipped = 0;
  for (const { line, cells } of lines) {
    let record;
    try {
      const [name, email, phone] = columns.map(index => cells[index]);
      record = customerRecord({ name, email, phone });
    } catch (error) {
      throw new Error('Ligne ' + line + ' : ' + error.message);
    }
    if (known.has(record.email)) { skipped++; continue; }
    known.add(record.email);
    added.push(record);
  }
  let next = 1;
  for (const record of added) {
    while (store.customers.has('c' + next)) next++;
    store.customers.set('c' + next, { id: 'c' + next, ...record });
  }
  return { added: added.length, skipped };
}
