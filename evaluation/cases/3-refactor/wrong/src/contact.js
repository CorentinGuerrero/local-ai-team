export function contact(input, { maxName, phoneRequired, lowercaseEmail }) {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Le nom est obligatoire.');
  if (name.length > maxName) throw new Error('Le nom est trop long.');
  const typed = String(input.email ?? '').trim();
  const email = lowercaseEmail ? typed.toLowerCase() : typed;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('L’adresse e-mail est invalide.');
  const phone = String(input.phone ?? '').replace(/[\s.-]/g, '');
  if ((phone || phoneRequired) && !/^\+?\d{9,15}$/.test(phone)) throw new Error('Le téléphone est invalide.');
  return { name, email, phone };
}
