import { contact } from './contact.js';
export const supplierRecord = input => ({ ...contact(input, { maxName: 120, phoneRequired: false, lowercaseEmail: false }), vat: String(input.vat ?? '').trim().toUpperCase() });
