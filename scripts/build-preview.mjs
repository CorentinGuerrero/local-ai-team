import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { previewSeed } from './preview-seed.mjs';

const modules = ['vendor/idiomorph', 'markdown', 'vector', 'deck', 'pptx', 'visual', 'ui', 'memory-view', 'missions', 'dashboard', 'forms', 'app'];
const [html, css, favicon, adapter, delivery, lessonAnalysis, ask, ...sources] = await Promise.all([
  'public/index.html', 'public/style.css', 'public/favicon.svg', 'scripts/preview-adapter.js',
  'dev/delivery.mjs', 'core/lesson-analysis.mjs', 'routes/ask.mjs',
  ...modules.map(name => 'public/' + name + '.js'),
].map(path => readFile(path, 'utf8')));
const font = (await readFile('public/vendor/manrope.woff2')).toString('base64');
const withoutImports = text => text.replace(/^(?:import|export) \{[^\n]+\}[^\n]*;\n/gm, '');
const source = sources.map(withoutImports).join('\n');
const shared = [delivery, lessonAnalysis].map(text => withoutImports(text).replace(/^export /gm, '')).join('\n');
const previewMemory = 'const { lessonOutcomes, lessonDuplicates, relateLessons, restoreLesson } = (() => {\n' +
  shared + '\nreturn { lessonOutcomes, lessonDuplicates, relateLessons, restoreLesson };\n})();\n' +
  // The request box of the preview classifies requests like the service.
  'const { classifyRequest, defaultTeam, requestRepo, requestTitle } = (() => {\n' + withoutImports(ask).replace(/^export /gm, '') +
  '\nreturn { classifyRequest, defaultTeam, requestRepo, requestTitle };\n})();\n';
const script = 'const previewSeed = ' + JSON.stringify(previewSeed).replace(/</g, '\\u003c') + ';\n' + previewMemory + source
  .replace('const isPreview = false;', 'const isPreview = true;')
  .replace(/async function api\(payload\) \{[\s\S]*?\n\}/, () => adapter);
const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-preview-'));
try {
  const scriptPath = join(tmp, 'preview.mjs');
  await writeFile(scriptPath, script);
  execFileSync(process.execPath, ['--check', scriptPath]);
  await writeFile('Local-AI-Team-apercu.html', html
    .replace('href="/favicon.svg"', () => 'href="data:image/svg+xml,' + encodeURIComponent(favicon) + '"')
    .replace('<link rel="stylesheet" href="/style.css">', () => '<style>\n' + css.replace('/vendor/manrope.woff2', 'data:font/woff2;base64,' + font) + '\n</style>')
    .replace('<script src="/app.js" type="module"></script>', () => '<script type="module">\n' + script + '\n</script>'));
} finally {
  await rm(tmp, { recursive: true, force: true });
}
