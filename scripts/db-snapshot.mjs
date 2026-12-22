import { resolve } from 'node:path';
import { snapshotDatabase } from '../dist/packages/database/snapshot.js';

const [source, directory] = process.argv.slice(2);
if (!source || !directory || process.argv.length !== 4) {
  console.error('Usage : npm run db:snapshot -- <base.sqlite> <nouveau-dossier>');
  process.exitCode = 1;
} else {
  console.log(snapshotDatabase(resolve(source), resolve(directory)));
}
