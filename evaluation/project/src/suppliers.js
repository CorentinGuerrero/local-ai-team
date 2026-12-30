/** Vérifie et nettoie la fiche d’un fournisseur. Lève une erreur si elle est invalide. */
export function supplierRecord(input) {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Le nom est obligatoire.');
  if (name.length > 120) throw new Error('Le nom est trop long.');
  const email = String(input.email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('L’adresse e-mail est invalide.');
  const phone = String(input.phone ?? '').replace(/[\s.-]/g, '');
  if (phone && !/^\+?\d{9,15}$/.test(phone)) throw new Error('Le téléphone est invalide.');
  return { name, email, phone, vat: String(input.vat ?? '').trim().toUpperCase() };
}
