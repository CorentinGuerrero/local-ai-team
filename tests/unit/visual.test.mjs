import test from 'node:test';
import assert from 'node:assert/strict';
import { carouselPdf, coverOf } from '../../dist/apps/web/src/visual.js';
import { contrast, deckScenes, ink, surfaces, wrap } from '../../dist/packages/visuals/deck.js';
import { brandFrom, brandReady, ensureBrand, siteCandidates } from '../../dist/packages/communication/brand.js';
import { designDeck, parseDeck, slidesFrom } from '../../dist/packages/communication/slides.js';
import { slideRequests } from '../../dist/packages/assistant/google.js';

const slide = fields => ({ kicker: '', title: 'Un titre', highlight: '', text: '', value: '', points: [], before: [], after: [], ...fields });
const deck = { slides: [
  slide({ type: 'cover', kicker: 'Sujet', title: 'Une accroche qui donne envie', highlight: 'donne envie', text: 'Une suite.' }),
  slide({ type: 'idea', text: 'Une phrase. '.repeat(18) }),
  slide({ type: 'stat', value: '40 %', text: 'Du temps.' }),
  slide({ type: 'steps', points: Array(4).fill({ title: 'Anticonstitutionnellement formulé ici', text: 'Un texte assez long pour occuper deux lignes pleines dans sa carte, et même un peu plus.' }) }),
  slide({ type: 'list', points: Array(2).fill({ title: 'Point', text: '' }) }),
  slide({ type: 'compare', before: ['Avant un', 'Avant deux'], after: ['Après un'] }),
  slide({ type: 'quote', text: 'Une phrase citée.' }),
  slide({ type: 'cta', value: 'github.com/acme/example' }),
] };
test('long words are cut to the width of their box', () => {
  assert.deepEqual(wrap('abcdef ghij', 908, s => s.length * 220), ['abcd', 'ef', 'ghij']);
});
test('every layout keeps its texts inside the slide, in both formats and on any brand', () => {
  for (const format of ['portrait', 'landscape']) for (const brand of [{}, { background: '#ffffff', accent: '#ffe600', font: 'monospace' }, { background: '#000000', accent: '#000080', font: 'Georgia' }]) {
    for (const scene of deckScenes(deck, { brand, name: 'Projet', format })) {
      for (const shape of scene.shapes.filter(item => item.kind === 'text')) {
        assert.ok(shape.x >= 0 && shape.x + shape.w <= scene.width && shape.y >= 0 && shape.y + shape.h <= scene.height, format + ' · ' + shape.text);
        assert.ok(shape.size >= 24, shape.text);
      }
    }
    for (const tone of Object.values(surfaces(brand))) {
      assert.ok(contrast(tone.fg, tone.bg) >= 4.5 && contrast(tone.accent, tone.bg) >= 4.5 && contrast(tone.muted, tone.bg) >= 4.5, JSON.stringify(tone));
    }
  }
});
test('the plan drops figures, quotes and links absent from the source', () => {
  const answer = slides => JSON.stringify({ slides });
  const source = 'Le service garde 40 leçons. Une leçon validée une fois suffit. Voir acme.dev/docs';
  const { slides } = parseDeck(answer([slide({ type: 'idea', title: '**Accroche**' }), slide({ type: 'stat', value: '40' }), slide({ type: 'stat', value: '97 %' }),
    slide({ type: 'quote', text: 'Une leçon validée une fois suffit.' }), slide({ type: 'quote', text: 'Le meilleur outil du marché.' }),
    slide({ type: 'steps', points: [{ title: 'Seul', text: '' }] }), slide({ type: 'inconnu' }), slide({ type: 'cta', value: 'invente.example' })]), source);
  assert.deepEqual(slides.map(item => item.type), ['cover', 'stat', 'idea', 'quote', 'idea', 'idea', 'cta']);
  assert.equal(slides[0].title, 'Accroche');
  assert.equal(slides[2].value, '');
  assert.equal(slides.at(-1).value, '');
  assert.throws(() => parseDeck(answer([slide({ type: 'cover' })]), ''), /trop court/);
  assert.throws(() => parseDeck('désolé', ''), /format attendu/);
});
test('a correction sends the previous plan and the instruction', async () => {
  let sent;
  const prompt = async (agent, text) => { sent = text; return JSON.stringify(deck); };
  const result = await designDeck({ agent: {}, project: { name: 'Projet' }, title: 'T', text: 'Texte', previous: deck, instruction: 'Raccourcis', prompt });
  assert.equal(result.slides.length, 8);
  const context = JSON.parse(sent.split('\n\n').at(-1));
  assert.equal(context.consigne, 'Raccourcis');
  assert.equal(context.planPrecedent.slides.length, 8);
});
test('Google Slides receives native shapes with the brand and unique identifiers', () => {
  const requests = slideRequests(deck, { brand: { background: '#152239', accent: '#69edc5', font: 'monospace' }, name: 'Projet' });
  assert.equal(requests.filter(request => request.createSlide).length, 8);
  const ids = requests.flatMap(request => request.createShape?.objectId || request.createSlide?.objectId || []);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(requests.filter(request => request.updateTextStyle?.style.weightedFontFamily).every(request => request.updateTextStyle.style.weightedFontFamily.fontFamily === 'Roboto Mono'));
  const highlight = requests.find(request => request.updateTextStyle?.textRange.type === 'FIXED_RANGE').updateTextStyle;
  const { text } = requests.find(request => request.insertText?.objectId === highlight.objectId).insertText;
  assert.equal(text.slice(highlight.textRange.startIndex, highlight.textRange.endIndex), 'donne envie');
  assert.ok(!requests.some(request => request.insertText && !request.insertText.text));
});
test('the single image is a cover made from the hook', () => {
  assert.equal(coverOf({ hooks: ['A', 'B'], hook: 1, text: 'Corps' }).slides[0].title, 'B');
  assert.equal(coverOf({ final: 'Première ligne\n\nCorps' }).slides[0].title, 'Première ligne');
});
test('PDF offsets point to each object even with binary images', async () => {
  const data = Buffer.from(await carouselPdf([Uint8Array.of(255,0,12), Uint8Array.of(128)]).arrayBuffer()).toString('latin1');
  assert.match(data,/\/Count 2/);
  const xref = Number(data.split('startxref\n')[1].split('\n')[0]);
  assert.equal(data.slice(xref,xref+4),'xref');
  data.slice(xref).split('\n').slice(3,10).forEach((row,i) => assert.ok(data.slice(Number(row.slice(0,10))).startsWith((i+1)+' 0 obj')));
});
test('brand contrast follows relative luminance', () => {
  assert.equal(ink('#152239'), '#ffffff');
  assert.equal(ink('#69edc5'), '#000000');
});

test('an answer turns its plan into slides and never leaves a page of code to copy', async () => {
  const base = { source: '40 %', agent: {}, project: { name: 'P' }, title: 'T', request: 'fais des slides' };
  const direct = await slidesFrom({ ...base, answer: 'Voici mon parti pris.\n```slides\n' + JSON.stringify(deck) + '\n```', prompt: async () => assert.fail('aucun appel attendu') });
  assert.equal(direct.text, 'Voici mon parti pris.');
  assert.equal(direct.deck.slides.length, 8);
  const page = '```html\n<style>a{}</style><h1>Mes slides</h1>\n```';
  const rescued = await slidesFrom({ ...base, answer: 'Colle ce code.\n' + page, prompt: async () => JSON.stringify(deck) });
  assert.equal(rescued.text, 'Voici les slides.');
  assert.equal(rescued.deck.slides.length, 8);
  // Code asked for another reason is left alone.
  assert.deepEqual(await slidesFrom({ ...base, request: 'un modèle de mail', answer: page }), { text: page });
  const failed = await slidesFrom({ ...base, answer: 'Ok.\n```slides\n{"slides":[]}\n```', prompt: async () => '{}' });
  assert.match(failed.text, /^Ok\.[\s\S]*n’ont pas pu/);
  assert.equal(failed.deck, undefined);
});
test('an automatic brand comes from the site, then from the agent, and is decided once', async () => {
  const clean = value => String(value ?? '').trim();
  assert.equal(brandReady({ background: '#152239', accent: '#69edc5', font: 'sans-serif' }), false);
  assert.equal(brandReady(brandFrom({ mode: 'manual', background: '#152239', accent: '#69edc5', font: 'sans-serif' }, {}, clean)), true);
  assert.throws(() => brandFrom({ mode: 'manual', background: 'red', accent: '#69edc5', font: 'sans-serif' }, {}, clean), /invalide/);
  assert.deepEqual(siteCandidates('Voir https://github.com/a/b et https://exemple.fr/produit.'), ['https://exemple.fr/produit']);
  const run = async (project, options) => {
    const state = { projects: [project] };
    const result = await ensureBrand({ project, agent: {}, commit: change => change(state), ...options });
    assert.equal(brandReady(state.projects[0].brand), true);
    assert.deepEqual(result.brand, state.projects[0].brand);
    return result.brand;
  };
  const site = await run({ id: 'p', name: 'P', brand: { mode: 'auto', site: 'https://exemple.fr/', tone: 'Direct' } },
    { load: async () => ({ background: '#ffffff', accent: '#aa2200', font: 'Georgia' }), prompt: async () => assert.fail('aucun appel attendu') });
  assert.deepEqual([site.accent, site.origin, site.tone], ['#aa2200', 'exemple.fr', 'Direct']);
  const chosen = await run({ id: 'p', name: 'P' }, { prompt: async () => '{"background":"#101418","accent":"#FFB000","font":"monospace"}' });
  assert.deepEqual([chosen.accent, chosen.font, chosen.origin], ['#ffb000', 'monospace', 'agent']);
  const fallback = await run({ id: 'p', name: 'P' }, { prompt: async () => { throw new Error('indisponible'); } });
  assert.equal(fallback.background, '#152239');
});
