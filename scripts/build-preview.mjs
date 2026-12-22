import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';

// Same components and event handlers as the live client. Only the transport
// and its demonstration data differ. The resulting HTML also runs via file://.
const bundles = await build({
  configFile: false, publicDir: false, plugins: [vue()], logLevel: 'error',
  resolve: { alias: { './transport.js': resolve('scripts/preview-adapter.js') } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { write: false, lib: { entry: 'apps/web/main.ts', name: 'LocalTeam', formats: ['iife'] } },
});
const bundle = Array.isArray(bundles) ? bundles[0] : bundles;
if (!('output' in bundle)) throw new Error('Compilation Vue incomplète.');
const entry = bundle.output.find(file => file.type === 'chunk' && file.isEntry);
if (!entry || entry.type !== 'chunk') throw new Error('Entrée Vue introuvable.');
const [html, css, favicon] = await Promise.all(['index.html', 'static/style.css', 'static/favicon.svg']
  .map(path => readFile('apps/web/' + path, 'utf8')));
const font = (await readFile('apps/web/static/vendor/manrope.woff2')).toString('base64');
const inline = entry.code.replace(/<\/script/gi, '<\\/script');
await mkdir('dist', { recursive: true });
await writeFile('dist/Local-AI-Team-apercu.html', html
  .replace('href="/favicon.svg"', () => 'href="data:image/svg+xml,' + encodeURIComponent(favicon) + '"')
  .replace('<link vite-ignore rel="stylesheet" href="/style.css">', () => '<style>\n' +
    css.replace('/vendor/manrope.woff2','data:font/woff2;base64,' + font) + '\n</style>')
  .replace('<script type="module" src="./main.ts"></script>', () => '<script type="module">\n' + inline + '\n</script>'));
