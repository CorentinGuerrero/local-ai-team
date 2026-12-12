import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleFile } from '../assistant/google.mjs';
import { documentActions } from '../routes/documents.mjs';

test('Docs and Slides only create then update their own file', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push({url,method:opts.method,body:JSON.parse(opts.body)});
    return Response.json({documentId:'doc1',presentationId:'deck1'});
  });
  for (const format of ['doc','slides']) {
    const link = await createGoogleFile('token',{format,title:'Titre',text:'bonjour '.repeat(100)});
    assert.ok(link.includes(format === 'doc' ? 'doc1' : 'deck1'));
  }
  assert.equal(calls.length,4);
  assert.ok(calls.every(c=>c.method === 'POST'));
  assert.ok(calls[1].url.endsWith('doc1:batchUpdate'));
  assert.ok(calls[3].body.requests.filter(r=>r.createSlide).length > 2);
});

test('export checks the grant again on approval and avoids duplicate files', async () => {
  const project = {id:'p',modules:['dev']};
  const agent = {id:'a',project:'p',capabilities:[]};
  const state = { agents:[agent], inbox:[{project:'p',id:'s',status:'accepted',agent:'a',title:'Spec',text:'Corps'}] };
  let writes = 0;
  const actions = documentActions({getState:()=>state, now:()=>'', commit:fn=>fn(state),
    belongs:(items,id,p)=>items.find(i=>i.id===id && i.project===p),
    assistantFor:()=>({documentsEnabled:()=>true,exportDocument:async()=>{writes++;return 'link';}})});
  const ctx = {project,projectId:'p',input:{format:'doc'},id:'s',reply(){}};
  assert.throws(()=>actions.proposeDocument(ctx),/accès/);
  agent.capabilities.push('documents');
  actions.proposeDocument(ctx);
  assert.equal(writes,0);
  const accept = {...ctx,id:state.inbox[0].id,input:{status:'accepted'}};
  agent.capabilities = [];
  await assert.rejects(actions.decision(accept),/accès/);
  agent.capabilities.push('documents');
  await actions.decision(accept);
  await assert.rejects(actions.decision(accept),/déjà/);
  assert.equal(writes,1);
  assert.equal(state.inbox[0].fileUrl,'link');
});
