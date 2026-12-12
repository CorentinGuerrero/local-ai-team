import test from 'node:test';
import assert from 'node:assert/strict';
import { ink, carouselPdf, slideLines } from '../public/visual.js';

test('visual wraps URLs and bounds the excerpt', () => {
  assert.deepEqual(slideLines('abcdef ghij', s => s.length * 220, 2), ['abcd','ef…']);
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
