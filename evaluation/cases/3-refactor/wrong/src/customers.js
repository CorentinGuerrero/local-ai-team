import { contact } from './contact.js';
export const customerRecord = input => contact(input, { maxName: 80, phoneRequired: true, lowercaseEmail: true });
