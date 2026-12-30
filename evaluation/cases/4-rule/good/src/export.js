const cell = value => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? "'" + text : text;
  return /[;,"\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
};
export const customersCsv = customers => [['name', 'email', 'phone'], ...customers.map(({ name, email, phone }) => [name, email, phone])]
  .map(row => row.map(cell).join(';')).join('\n') + '\n';
