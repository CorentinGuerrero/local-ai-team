import test from 'node:test';
import assert from 'node:assert/strict';
import { vectorShapes } from '../../dist/packages/visuals/vector.js';
import { deckScenes } from '../../dist/packages/visuals/deck.js';
import { pptx } from '../../dist/packages/visuals/pptx.js';
import { slideRequests } from '../../dist/packages/assistant/google.js';
import { designDeck, slidesFrom } from '../../dist/packages/communication/slides.js';
import { directMotion, validateMotion } from '../../dist/packages/communication/video/motion.js';
import { drawingPayload, storyboard } from '../../dist/packages/communication/video.js';

const svg = '<svg viewBox="0 0 100 100"><path d="M5 45 L50 8 L95 45 Z" fill="accent"/><rect x="14" y="46" width="72" height="46" fill="#326082"/><circle cx="50" cy="68" r="12" fill="bg"/></svg>';
const project = { name: 'Habitat', description: 'Architecture', brand: { accent: '#eb8759' } };
const scenes = ['Fondations', 'La maison', 'Le quartier'].map(title => ({ title, text: title + ' en terre crue.' }));
const slides = scenes.map((s,i) => ({ ...s, type: ['cover','idea','cta'][i] }));
const drawing = { type: 'svg', svg, x: 50, y: 50, width: 70 };
const agent = { id: 'writer' };

test('only bounded SVG geometry survives, including curves and typed palette colours', () => {
  assert.equal(vectorShapes(svg).length, 3);
  const curve = vectorShapes('<svg><path d="M10 50 Q30 5 50 50 C70 80 80 30 90 50" fill="none" stroke="fg"/></svg>');
  assert.equal(curve[0].points.length, 33);
  for (const unsafe of ['<script/>', '<image href="x"/>', '<path d="M1 1L2 2" onclick="x"/>',
    '<path d="M1 1L2 2" stroke="url(#x)"/>', '<path d="M1 1 L101 20"/>', '<circle cx="2" cy="1" r="60"/>',
    '<rect x="0" y="0" width="0" height="88"/>', '<path d="M1 1 X0 4"/>', '<path d="M1 1L4 2" fill="bg" fill="fg"/>',
    '<line x1="5" x2="95" y1="5" y2="95" stroke="fg"/>'.repeat(25)]) {
    assert.deepEqual(vectorShapes(svg.replace('</svg>', unsafe + '</svg>')), []);
  }
  assert.deepEqual(vectorShapes(' '.repeat(4000) + svg), []);
});

test('advanced motion inspects the actual plan, repairs only flagged scenes and strips markup from worker input', async () => {
  let calls = 0, checks = 0;
  const plans = await directMotion({ mode: 'advanced', agent, project, scenes, theme: 'abstract', instruction: 'Dessine une maison.',
    prompt: async (_,message,{schema}) => {
      assert.match(message, /#eb8759/);
      if (++calls === 1) return JSON.stringify({ scenes: scenes.map((_,i) => ({ layers: [{ ...drawing, x: i === 1 ? 99 : 50 }] })) });
      assert.match(message, /coupé/);
      assert.equal(schema.properties.scenes.maxItems, 1);
      return JSON.stringify({ scenes: [{ layers: [drawing] }] });
    },
    inspect: async plans => { checks++; return plans.map(s => s.motion.layers[0].x > 80 ? 'Dessin coupé' : ''); },
  });
  assert.equal(calls, 2);
  assert.equal(checks, 2);
  const frames = drawingPayload(storyboard(plans,'abstract','advanced'));
  assert.ok(frames.every(s => s.motion.layers[0].geometry.length === 3 && s.motion.layers[0].x === 50));
  assert.doesNotMatch(JSON.stringify(frames), /<svg/);
  assert.equal(storyboard(plans,'abstract','creative')[0].motion, undefined);
  assert.equal(validateMotion({ layers: [{ ...drawing, svg: '<svg><script/></svg>' }] }, scenes[0], 'abstract','advanced'), undefined);
});

test('carousel keeps copy on invalid art, retries once and exports editable shapes in both formats', async () => {
  let calls = 0;
  const deck = await designDeck({ project, agent, title: 'Construire', text: 'Maison', illustrated: true,
    prompt: async (_,message,{schema}) => {
      if (++calls === 1) return JSON.stringify({ slides });
      assert.match(message, /Architecture/);
      if (calls === 2) return JSON.stringify({ drawings: [svg,'bad',svg] });
      assert.equal(schema.properties.drawings.maxItems, 1);
      return JSON.stringify({ drawings: ['bad'] });
    } });
  assert.equal(calls, 3);
  assert.equal(deck.slides[1].svg, undefined);
  assert.equal(deck.slides[1].text, slides[1].text);
  for (const format of ['landscape','portrait']) {
    const pages = deckScenes(deck, { format });
    assert.equal(pages[0].shapes.filter(s => s.kind === 'path').length, 3);
    const art = pages[0].shapes.find(s => s.kind === 'path');
    for (const s of pages[0].shapes.filter(s => s.kind === 'text')) {
      assert.ok(s.x+s.w <= art.x || s.y+s.h <= art.y || s.y >= art.y+art.h || s.x >= art.x+art.w);
    }
    const data = await pptx(pages, { title:'Architecture', font:'Arial' }).text();
    assert.match(data, /<a:custGeom>/);
    assert.match(data, /<a:t>Fondations<\/a:t>/);
    assert.doesNotMatch(data, /<svg/);
  }
  assert.deepEqual(slideRequests(deck), slideRequests({ slides: deck.slides.map(({svg,...s}) => s) }));
});

test('discussion uses supplied drawings and requests missing ones on an illustrated carousel', async () => {
  const block = JSON.stringify({ slides: slides.map((s,i) => i ? s : { ...s, svg }) });
  const result = await slidesFrom({ answer: 'Voici.\n```slides\n'+block+'\n```', source:'Habitat', project, agent, title:'Maison',
    request:'Un carrousel illustré', prompt:async (_,message,{schema}) => {
      assert.equal(schema.properties.drawings.maxItems, 2);
      return JSON.stringify({ drawings:[svg,svg] });
    } });
  assert.ok(result.deck.slides.every(s => s.svg === svg));
});

test('a failed correction keeps healthy scenes and restores classic animation for an invisible plan', async () => {
  let calls = 0;
  const result = await directMotion({ mode:'advanced', scenes, agent, project, theme:'abstract', instruction:'',
    prompt: async () => {
      if (++calls > 1) throw new Error('unavailable');
      return JSON.stringify({ scenes: scenes.map(() => ({ layers:[drawing] })) });
    }, inspect: async () => ['', 'Invisible', ''] });
  assert.equal(calls, 2);
  assert.equal(result[1].motion, undefined);
  assert.equal(result[0].motion.layers[0].svg, svg);
  assert.equal(result[2].motion.layers[0].svg, svg);
});
