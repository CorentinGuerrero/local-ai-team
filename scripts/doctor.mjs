import { diagnostics } from '../dist/packages/development/diagnostics.js';
console.log((await diagnostics()).join('\n'));
