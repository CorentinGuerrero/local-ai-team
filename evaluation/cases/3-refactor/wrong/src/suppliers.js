import { contact } from './contact.js';
export const supplierRecord = input => ({ ...contact(input, { maxName: 80, phoneRequired: true, lowercaseEmail: true }), vat: String(input.vat ?? '').trim().toUpperCase() });
