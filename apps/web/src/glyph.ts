import { h, type FunctionalComponent, type VNode } from 'vue';

const shapes: Record<string, () => VNode[]> = {
  layers: () => [h('path', { d: 'm12 3 9 5-9 5-9-5 9-5Z M3 12l9 5 9-5M3 16l9 5 9-5' })],
  grid: () => [h('rect', { x: '3', y: '3', width: '7', height: '7', rx: '1.5' }), h('rect', { x: '14', y: '3', width: '7', height: '7', rx: '1.5' }), h('rect', { x: '3', y: '14', width: '7', height: '7', rx: '1.5' }), h('rect', { x: '14', y: '14', width: '7', height: '7', rx: '1.5' })],
  users: () => [h('circle', { cx: '9', cy: '8', r: '3' }), h('path', { d: 'M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m2-7a5 5 0 0 1 4 5v2M16 5a3 3 0 0 1 0 6' })],
  branch: () => [h('circle', { cx: '6', cy: '6', r: '2' }), h('circle', { cx: '18', cy: '6', r: '2' }), h('circle', { cx: '6', cy: '18', r: '2' }), h('path', { d: 'M6 8v8m12-8c0 5-5 5-12 5' })],
  calendar: () => [h('rect', { x: '3', y: '5', width: '18', height: '16', rx: '2' }), h('path', { d: 'M16 3v4M8 3v4M3 10h18m-13 5h2m4 0h2' })],
  mail: () => [h('rect', { x: '3', y: '5', width: '18', height: '14', rx: '2' }), h('path', { d: 'm3 7 9 6 9-6' })],
  key: () => [h('circle', { cx: '8', cy: '15', r: '4' }), h('path', { d: 'm11 12 9-9m-3 3 3 3m-6 0 2 2' })],
  inbox: () => [h('path', { d: 'M4 4h16l2 11v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4L4 4Zm-2 11h6l2 3h4l2-3h6' })],
  book: () => [h('path', { d: 'M12 6v14m0-13C9 4 5 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-2-1-6-1-9 2Z' })],
  chat: () => [h('path', { d: 'M20 15a3 3 0 0 1-3 3H9l-5 3V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3Z M8 8h8m-8 5h6' })],
  activity: () => [h('path', { d: 'M3 12h4l3-7 4 14 3-7h4' })],
  plus: () => [h('path', { d: 'M12 5v14M5 12h14' })],
  play: () => [h('path', { d: 'm8 5 12 7-12 7V5Z' })],
  arrow: () => [h('path', { d: 'M4 12h15m-6-6 6 6-6 6' })],
  chevron: () => [h('path', { d: 'm9 6 6 6-6 6' })],
  down: () => [h('path', { d: 'm6 9 6 6 6-6' })],
  close: () => [h('path', { d: 'm6 6 12 12M18 6 6 18' })],
  check: () => [h('path', { d: 'm5 12 4 4L19 6' })],
  clock: () => [h('circle', { cx: '12', cy: '12', r: '9' }), h('path', { d: 'M12 7v5l3 2' })],
  spark: () => [h('path', { d: 'M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z' })],
  menu: () => [h('path', { d: 'M4 6h16M4 12h16M4 18h16' })],
  folder: () => [h('path', { d: 'M3 6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z' })],
  edit: () => [h('path', { d: 'm14 5 5 5M5 19l4-1L20 7l-4-4L5 14l-1 6Z' })],
  changes: () => [h('rect', { x: '4', y: '3', width: '16', height: '18', rx: '2' }), h('path', { d: 'm9 8-2 2 2 2m6-4 2 2-2 2M8 16h8' })],
};

const Glyph: FunctionalComponent<{ name: string }> = ({ name }) =>
  h('svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  }, Object.hasOwn(shapes, name) ? shapes[name]() : []);

Glyph.props = ['name'];
export default Glyph;
export const glyph = (name: string) => h(Glyph, { name });
