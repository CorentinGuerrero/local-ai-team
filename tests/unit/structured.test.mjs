import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { analysisLessons, analysisProposals, claudeConversation, discussionIssues, cliEnvelope, runPrompt, structuredAnalysis } from '../../dist/packages/agents/runner.js';
import { startUsage, withUsage } from '../../dist/packages/core/usage.js';

test('the Claude envelope gives the structured answer, every input token and the reported cost', () => {
  const envelope = cliEnvelope('claude', JSON.stringify({ type: 'result', is_error: false, result: '{"ok":true}', structured_output: { ok: true },
    total_cost_usd: 0.0012, usage: { input_tokens: 2, cache_creation_input_tokens: 3000, cache_read_input_tokens: 600, output_tokens: 40 } }));
  assert.deepEqual(envelope, { text: '{"ok":true}', usage: { input: 3602, output: 40, cached: 600, usd: 0.0012 }, error: '' });
  assert.equal(cliEnvelope('claude', 'Réponse en texte libre'), null);
  assert.equal(cliEnvelope('claude', '{"verdict":"ready"}'), null);
  assert.match(cliEnvelope('claude', JSON.stringify({ type: 'result', is_error: true, result: 'Claude AI usage limit reached' })).error, /usage limit/);
});

test('the Codex events give the last agent message and the summed turn usage', () => {
  const events = [{ type: 'thread.started' }, { type: 'item.completed', item: { type: 'reasoning', text: 'pensée' } },
    { type: 'item.completed', item: { type: 'agent_message', text: '{"ok":true}' } },
    { type: 'turn.completed', usage: { input_tokens: 1500, cached_input_tokens: 1000, output_tokens: 15 } }];
  assert.deepEqual(cliEnvelope('codex', events.map(event => JSON.stringify(event)).join('\n')),
    { text: '{"ok":true}', usage: { input: 1500, output: 15, cached: 1000 }, error: '' });
  assert.equal(cliEnvelope('codex', 'Voici :\n{"files":[]}'), null);
  assert.equal(cliEnvelope('codex', [{ type: 'thread.started' }, { type: 'turn.failed', error: { message: 'Quota exceeded' } }]
    .map(event => JSON.stringify(event)).join('\n')).error, 'Quota exceeded');
});

test('a structured analysis renders the Markdown read by proposals, issue drafts and lessons', () => {
  const text = structuredAnalysis(JSON.stringify({ summary: '# Synthèse\nDeux pistes.', lessons: ['Toujours tester le cas vide.', ' '],
    proposals: [{ title: 'Planning\nvide', repo: 'web', body: '## Constat\nLe planning vide plante.' }, { title: 'Docs', repo: '', body: 'README.' },
      { title: 'Ignorée', repo: 'web', body: '' }, { title: 'Hors limite', repo: 'api', body: 'Trop.' }] }), { proposalLimit: 2 });
  assert.deepEqual(analysisProposals(text).map(({ number, title, repo }) => [number, title, repo]), [['1', 'Planning vide', 'web'], ['2', 'Docs', undefined]]);
  assert.match(analysisProposals(text)[0].body, /### Constat/);
  assert.deepEqual(analysisLessons(text), ['Toujours tester le cas vide.']);
  assert.equal(structuredAnalysis(JSON.stringify({ plan: '1. Tester\nQUESTION: ancienne', question: 'Garder l’API ?\nOui.' }), { objective: true }),
    '1. Tester\n\nQUESTION: Garder l’API ? Oui.');
  assert.equal(structuredAnalysis('## Proposition 1 : Texte libre'), null);
  assert.equal(structuredAnalysis('{"summary":"x"}'), null);
});

test('runPrompt sends the schema to Claude Code and records its measured usage and cost', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-structured-'));
  const originalPath = process.env.PATH;
  try {
    await writeFile(join(dir, 'claude'), `#!/bin/sh
printf '%s\\n' "$@" > '${join(dir, 'args')}'
cat > /dev/null
echo '{"type":"result","is_error":false,"result":"","structured_output":{"ok":true},"total_cost_usd":0.5,"usage":{"input_tokens":10,"output_tokens":4}}'
`);
    await chmod(join(dir, 'claude'), 0o700);
    process.env.PATH = dir + delimiter + originalPath;
    let state = { projects: [{ id: 'p' }], usage: [] };
    const context = { getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; },
      project: 'p', id: 'm', now: () => new Date().toISOString() };
    const agent = { id: 'a', cli: 'claude' };
    const schema = { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } };
    const answer = await withUsage(context, () => runPrompt(agent, 'Réponds.', { schema }));
    assert.equal(answer, '{"ok":true}');
    const args = (await readFile(join(dir, 'args'), 'utf8')).trim().split('\n');
    assert.equal(args[args.indexOf('--output-format') + 1], 'json');
    assert.deepEqual(JSON.parse(args[args.indexOf('--json-schema') + 1]), schema);
    assert.deepEqual(state.usage.map(({ estimated, input, output, usd, reportedCost }) => ({ estimated, input, output, usd, reportedCost })),
      [{ estimated: false, input: 10, output: 4, usd: 0.5, reportedCost: true }]);
    // A continued conversation reports the session's total cost: each call records only its own share.
    await writeFile(join(dir, 'claude'), `#!/bin/sh
cat > /dev/null
case " $* " in *" --resume "*) cost=0.7 ;; *) cost=0.5 ;; esac
echo '{"type":"result","is_error":false,"result":"","structured_output":{"ok":true},"total_cost_usd":'$cost',"usage":{"input_tokens":10,"output_tokens":4}}'
`);
    const conversation = await claudeConversation();
    await withUsage(context, async () => {
      await runPrompt(agent, 'Réponds.', { schema, conversation });
      await runPrompt(agent, 'Encore.', { schema, conversation });
    });
    await conversation.close();
    assert.deepEqual(state.usage.slice(1).map(entry => Math.round(entry.usd * 100) / 100), [0.5, 0.2]);
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test('discussion replies turn ```issue blocks into at most three issues and keep only the text', () => {
  const one = discussionIssues('Voici.\n\n```issue\n{"repo":"web","title":"  Titre\\n court ","body":"Corps"}\n```');
  assert.deepEqual(one, { text: 'Voici.', issues: [{ repo: 'web', title: 'Titre court', text: 'Corps' }] });
  const list = JSON.stringify(Array.from({ length: 5 }, (_, index) => ({ title: 'T' + index, body: 'B' })));
  assert.equal(discussionIssues('```issue\n' + list + '\n```').issues.length, 3);
  assert.deepEqual(discussionIssues('```issue\nnot json\n```\n```issue\n{"title":"","body":"x"}\n```').issues, []);
  assert.deepEqual(discussionIssues('Sans bloc.'), { text: 'Sans bloc.', issues: [] });
});

test('a single Claude prompt leaves no folder behind, and touches no other', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-folders-'));
  const { PATH, CLAUDE_CONFIG_DIR } = process.env;
  t.after(async () => {
    process.env.PATH = PATH;
    if (CLAUDE_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = CLAUDE_CONFIG_DIR;
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(join(dir, 'projects', '-Users-me-web'), { recursive: true });
  await writeFile(join(dir, 'claude'), `#!/bin/sh
cat > /dev/null
mkdir -p "$CLAUDE_CONFIG_DIR/projects/$(pwd | sed 's/[^a-zA-Z0-9]/-/g')/memory"
touch "$CLAUDE_CONFIG_DIR/called"
echo OK
`, { mode: 0o700 });
  process.env.PATH = dir + delimiter + PATH;
  process.env.CLAUDE_CONFIG_DIR = dir;
  assert.equal(await runPrompt({ cli: 'claude' }, 'Réponds.'), 'OK');
  assert.deepEqual((await readdir(dir)).sort(), ['called', 'claude', 'projects']);
  assert.deepEqual(await readdir(join(dir, 'projects')), ['-Users-me-web']);
});
