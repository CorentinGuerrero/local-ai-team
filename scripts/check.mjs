import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const sources = readdirSync('.').filter(file => file.endsWith('.mjs')).sort();
for (const directory of ['capabilities', 'agents', 'core', 'dev', 'communication', 'assistant', 'public', 'routes', 'scripts', 'test']) {
  sources.push(...readdirSync(directory, { recursive: true, encoding: 'utf8' }).filter(file => /\.m?js$/.test(file)).sort().map(file => join(directory, file)));
}
for (const source of sources) {
  const result = spawnSync(process.execPath, ['--check', source], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
