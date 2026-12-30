import test from 'node:test';
import assert from 'node:assert/strict';
import { welcomeActions } from '../../dist/apps/worker/src/actions/welcome.js';
test('welcome verifies the engine before creating the project and its custom team together', async () => {
  const state = {projects:[],agents:[]};
  let offline = true;
  const api = welcomeActions({commit:fn=>fn(state), agentModels:{codex:'Codex'}, required:x=>x,modelName:()=>'',detect:async()=>['Codex · disponible'],
    probe:async()=>{if(offline) throw new Error('offline');}});
  assert.deepEqual(await api.detectEngines({reply:(_,body)=>body}),{available:['codex']});
  const input = {name:'Test',modules:['assistant','dev'],cli:'codex',team:[{profile:'assistant',name:'Ana',role:'Juridique'}]};
  const ctx = {input, reply(){}};
  await assert.rejects(api.welcome(ctx),/offline/);
  assert.equal(state.projects.length,0);
  offline = false;
  await api.welcome(ctx);
  assert.equal(state.agents[0].role,'Juridique');
  assert.equal(state.agents[0].project,state.projects[0].id);
  assert.ok(!state.agents[0].capabilities.includes('github'));
  assert.equal(state.agents[0].skills, undefined);
  await api.welcome({ ...ctx, input: { ...input, team: [{ profile: 'dev', name: 'Alex', role: 'Développeur' }] } });
  assert.deepEqual(state.agents[1].skills, ['tests-et-cas-limites']);
});
