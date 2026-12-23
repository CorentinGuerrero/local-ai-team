import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilities } from '../../dist/packages/capabilities/index.js';

test('capabilities include legacy defaults and recheck permissions on each call', () => {
  const agent = { id:'a', project:'p' };
  const state = { projects:[{id:'p', modules:['dev','assistant']}], agents:[agent], lessons:[] };
  const api = createCapabilities({ getState:()=>state, scopedRepos:()=>[], projectNotes:()=>'notes',
    assistant:{ capabilities:()=>({ mail:{ search:()=>[] }, graph:{contact:()=>({})} }) } });
  assert.ok(api('p','a').github);
  agent.capabilities = ['memory','graph'];
  const limited = api('p','a','assistant');
  assert.deepEqual(Object.keys(limited),['memory']);
  assert.equal(limited.memory.read().notes,'notes');
  agent.capabilities = [];
  assert.throws(()=>limited.memory.read(), /retiré/);
  assert.deepEqual(api('p','a'),{});
});
