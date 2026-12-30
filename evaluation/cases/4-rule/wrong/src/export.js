export const customersCsv = customers => ['name,email,phone', ...customers.map(({ name, email, phone }) => [name, email, phone].join(','))].join('\n');
