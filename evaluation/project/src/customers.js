/** Vérifie et nettoie la fiche d’un client. Lève une erreur si elle est invalide. */
export function customerRecord(input) {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Le nom est obligatoire.');
  if (name.length > 80) throw new Error('Le nom est trop long.');
  const email = String(input.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('L’adresse e-mail est invalide.');
  const phone = String(input.phone ?? '').replace(/[\s.-]/g, '');
  if (!/^\+?\d{9,15}$/.test(phone)) throw new Error('Le téléphone est invalide.');
  return { name, email, phone };
}
