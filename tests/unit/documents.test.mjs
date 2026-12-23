import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleFile } from '../../dist/packages/assistant/google.js';
import { documentActions } from '../../dist/apps/worker/src/actions/documents.js';

test('Docs and Slides only create then update their own file', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push({url,method:opts.method,body:JSON.parse(opts.body)});
    return Response.json({documentId:'doc1',presentationId:'deck1',slides:[{objectId:'vide'}]});
  });
  for (const format of ['doc','slides']) {
    const link = await createGoogleFile('token',{format,title:'Titre',text:'bonjour',deck:{slides:['cover','idea','cta'].map(type=>({type,title:'Titre'}))}});
    assert.ok(link.includes(format === 'doc' ? 'doc1' : 'deck1'));
  }
  assert.equal(calls.length,4);
  assert.ok(calls.every(c=>c.method === 'POST'));
  assert.ok(calls[1].url.endsWith('doc1:batchUpdate'));
  assert.ok(calls[3].body.requests.filter(r=>r.createSlide).length === 3);
  assert.equal(calls[3].body.requests.at(-1).deleteObject.objectId,'vide');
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

test('slides are designed before the validation and exported with the brand', async () => {
  const project = { id:'p', name:'Projet', modules:['communication'], brand:{ accent:'#69edc5' } };
  const agent = { id:'a', project:'p', capabilities:['documents'] };
  const deck = { slides:[{ type:'cover', title:'Accroche' }, { type:'cta', title:'Essaie' }] };
  const post = { id:'post', project:'p', inbox:'s', status:'kept', agent:'a', title:'Titre', final:'Texte' };
  const state = { agents:[agent], posts:[post], inbox:[{ project:'p', id:'s', post:'post', module:'communication', status:'accepted', agent:'a', title:'Titre', text:'' }] };
  let designs = 0, sent;
  const actions = documentActions({ getState:()=>state, now:()=>'', commit:fn=>fn(state), belongs:(list,id,p)=>list.find(i=>i.id===id && i.project===p),
    design: async () => { designs++; return deck; }, brandOf: async ({ project }) => project,
    assistantFor:()=>({ documentsEnabled:()=>true, exportDocument:async content=>{ sent = content; return 'link'; } }) });
  const ctx = { project, projectId:'p', input:{ format:'slides' }, id:'s', reply(){} };
  await actions.proposeDocument(ctx);
  assert.match(state.inbox[0].text, /Slide 1[\s\S]*Accroche[\s\S]*Essaie/);
  // Slides already designed from the same text are reused.
  Object.assign(post, { deck, deckText:'Texte' });
  await actions.proposeDocument(ctx);
  assert.equal(designs, 1);
  await actions.decision({ ...ctx, id:state.inbox[0].id, input:{ status:'accepted' } });
  assert.deepEqual([sent.deck, sent.brand, sent.name], [deck, project.brand, 'Projet']);
});
