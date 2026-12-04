import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { extractScript, gatherWithScript, scriptRecord } from '../code-mode.mjs';
import { capabilityMethods, processNetworkIsolation, runScript, sandboxBackend } from '../sandbox.mjs';

const processEnv = { ...process.env, LOCAL_AI_TEAM_SANDBOX: 'process' };
// The container backend runs when an engine and a Node image are available locally; otherwise it is skipped.
function containerImage() {
  for (const engine of ['docker', 'podman']) {
    try {
      const images = execFileSync(engine, ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}'], { encoding: 'utf8', timeout: 5000 });
      const image = process.env.LOCAL_AI_TEAM_SANDBOX_IMAGE || images.split('\n').find(line => /^(docker\.io\/library\/)?node:2\d[\w.-]*$/.test(line.trim()));
      if (image) return { engine, image: image.trim() };
    } catch { /* No engine here. */ }
  }
  return null;
}
const container = containerImage();
const backends = [['process', processEnv],
  ...(container ? [['container', { ...process.env, LOCAL_AI_TEAM_SANDBOX: 'container', LOCAL_AI_TEAM_CONTAINER_ENGINE: container.engine, LOCAL_AI_TEAM_SANDBOX_IMAGE: container.image }]] : [])];

const proposals = [];
const mails = Array.from({ length: 200 }, (_, index) => ({ id: 'm' + index, from: 'contact' + index + '@example.test',
  subject: 'Sujet ' + index, urgent: index % 40 === 0, body: 'Texte du mail. '.repeat(40) }));
const capabilities = {
  inbox: { list: () => mails, propose: input => { proposals.push(input); return { id: 'p' + proposals.length }; } },
  memory: { read: () => ({ notes: 'Notes', lessons: [] }) },
};

for (const [backend, env] of backends) {
  test('the ' + backend + ' sandbox keeps scripts away from the service files, processes and secrets', async () => {
    process.env.LOCAL_AI_TEAM_TEST_SECRET = 'ne-doit-pas-fuir';
    const run = code => runScript(code, capabilities, { env });
    await assert.rejects(run("return process.getBuiltinModule('fs').readFileSync(" + JSON.stringify(import.meta.filename) + ", 'utf8');"), /restricted|ERR_ACCESS_DENIED/);
    await assert.rejects(run("return process.getBuiltinModule('child_process').execSync('id').toString();"), /restricted|ERR_ACCESS_DENIED/);
    const { result: keys } = await run('return Object.keys(process.env);');
    assert.ok(!keys.includes('LOCAL_AI_TEAM_TEST_SECRET') && !keys.some(key => /TOKEN|PASSWORD|KEY/.test(key)), keys.join(','));
    const { result, networkIsolated } = await run('return "ok";');
    assert.equal(result, 'ok');
    if (backend === 'container') {
      assert.equal(networkIsolated, true);
      await assert.rejects(run("const response = await fetch('https://example.com'); return response.status;"), /fetch failed|ENOTFOUND|EAI_AGAIN|ENETUNREACH/);
    } else assert.equal(networkIsolated, processNetworkIsolation());
  });

  test('the ' + backend + ' sandbox stops scripts that exceed their limits', async () => {
    const run = (code, limits) => runScript(code, capabilities, { env, limits });
    await assert.rejects(run('while (true) {}', { timeoutMs: 1500 }), /Délai dépassé/);
    await assert.rejects(run("const kept = []; while (true) kept.push('x'.repeat(1e6));", { memoryMb: 64, timeoutMs: 20_000 }), /Mémoire dépassée/);
    await assert.rejects(run('for (let index = 0; index < 20; index++) await api.inbox.list(); return 1;', { maxCalls: 5 }), /Trop d’appels/);
    await assert.rejects(run("for (;;) process.stdout.write('x'.repeat(1000) + '\\n');", { maxOutput: 50_000, timeoutMs: 10_000 }), /Sortie trop volumineuse/);
    // Logs are kept inside the sandbox, bounded: an endless logger only runs out of time.
    await assert.rejects(run("for (;;) console.log('x'.repeat(1000));", { timeoutMs: 1500 }), /Délai dépassé/);
    await assert.rejects(run('return (;'), /Erreur de syntaxe/);
    await assert.rejects(run("return api.mail.send('x');"), /api\.mail n’existe pas dans ce contexte\. Modules disponibles : inbox, memory/);
  });
}

test('a script reaches only the listed API functions, and writes go through proposals', async () => {
  assert.deepEqual(capabilityMethods(capabilities), ['inbox.list', 'inbox.propose', 'memory.read']);
  proposals.length = 0;
  const run = await runScript("return await api.inbox.propose({ title: 'Relancer Paul', text: 'Brouillon' });", capabilities, { env: processEnv });
  assert.deepEqual(run.result, { id: 'p1' });
  assert.deepEqual(proposals, [{ title: 'Relancer Paul', text: 'Brouillon' }]);
  await assert.rejects(runScript("return api.inbox.constructor('return process')();", capabilities, { env: processEnv }), /n’existe pas/);
  assert.equal(await sandboxBackend({ LOCAL_AI_TEAM_SANDBOX: 'off' }).catch(error => error.message), 'Le code mode est désactivé (LOCAL_AI_TEAM_SANDBOX=off).');
});

test('the agent gets its script error back and sorts 200 items with far fewer characters than reading them all', async () => {
  const prompts = [];
  const answers = [
    'Voici mon idée sans script.',
    '```js\nconst all = await api.inbox.list();\nreturn all.filter(mail => mail.urgnet).length.toFixed(;\n```',
    '```js\nconst all = await api.inbox.list();\nconsole.log(all.length + " mails");\nreturn all.filter(mail => mail.urgent).map(({ from, subject }) => ({ from, subject }));\n```',
  ];
  const prompt = async (agent, text) => { prompts.push(text); return answers[prompts.length - 1]; };
  const gathered = await gatherWithScript({ agent: { cli: 'ollama' }, task: { title: 'Trier les mails' }, capabilities, prompt, env: processEnv });
  assert.equal(gathered.attempts, 3);
  assert.match(prompts[1], /Réponse sans bloc/);
  assert.match(prompts[2], /Erreur de syntaxe/);
  assert.deepEqual(gathered.result, mails.filter(mail => mail.urgent).map(({ from, subject }) => ({ from, subject })));
  assert.deepEqual(gathered.logs, ['200 mails']);
  const everything = JSON.stringify(mails).length;
  assert.equal(gathered.readChars, everything);
  assert.ok(gathered.text.length * 50 < everything, gathered.text.length + ' caractères transmis pour ' + everything + ' lus');
  const record = scriptRecord(gathered);
  assert.equal(record.calls, 1);
  assert.equal(record.resultChars, gathered.text.length);

  await assert.rejects(gatherWithScript({ agent: { cli: 'ollama' }, task: {}, capabilities, env: processEnv, attempts: 2,
    prompt: async () => '```js\nthrow new Error("boum");\n```' }), error => error.script?.error === 'boum' && /après 2 essais/.test(error.message));
  assert.deepEqual(await gatherWithScript({ agent: { cli: 'ollama' }, task: {}, capabilities, env: processEnv, prompt: async () => 'SANS_SCRIPT' }),
    { skipped: true, attempts: 1 });
  assert.equal(extractScript('```javascript\nreturn 1;\n```'), 'return 1;');
});
