import type { Brand, Deck, Slide } from '../core/types.js';
import { vectorShapes } from './vector.js';

// Slides: a structured plan written by an agent, laid out here into simple shapes. The same shapes are painted
// on a canvas by the interface and sent as native, editable elements to Google Slides by the service.
type Measure = (text: string, font: { size: number, weight: number, family: string }) => number;
type Tone = ReturnType<typeof surfaces>['paper'];
interface Box { x: number; y: number; w: number; h: number }
/** What a laid out slide is made of. */
export type Shape = Box & (
  | { kind: 'rect'; fill: string; radius: number; stroke?: undefined }
  | { kind: 'ellipse'; fill: string; stroke: number; radius?: undefined }
  | { kind: 'path'; points: number[][]; fill?: string; outline?: string; thickness: number }
  | { kind: 'logo' }
  | { kind: 'text'; text: string; lines: string[]; size: number; weight: number; color: string; align: string; leading: number;
      family: string; fitWidth: number; highlight: string; highlightColor: string; role: string });

const slideTypes = ['cover', 'idea', 'stat', 'steps', 'list', 'compare', 'quote', 'cta'];
const formats = { portrait: [1080, 1350], landscape: [1920, 1080] };
// `office` is a font present with PowerPoint: a missing one would be replaced by a serif.
const fonts = {
  'sans-serif': { css: 'Manrope, sans-serif', google: 'Manrope', office: 'Arial' },
  Georgia: { css: 'Georgia, serif', google: 'Georgia', office: 'Georgia' },
  monospace: { css: 'ui-monospace, Menlo, Consolas, monospace', google: 'Roboto Mono', office: 'Courier New' },
};
const fontNames = Object.keys(fonts);
const deckFont = (brand: Brand | undefined) => fonts[brand?.font as keyof typeof fonts] || fonts['sans-serif'];

const channels = (hex: string) => hex.slice(1).match(/../g)!.map(part => parseInt(part, 16));
const mix = (a: string, b: string, share: number) => '#' + channels(a).map((value, i) => Math.round(value + (channels(b)[i] - value) * share).toString(16).padStart(2, '0')).join('');
function luminance(hex: string) {
  const [r, g, b] = channels(hex).map(value => value / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ink = (background: string) => luminance(background) > 0.179 ? '#000000' : '#ffffff';
function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
/** Moves a color toward the ink of its background until it is readable on it. */
function readable(color: string, background: string, ratio: number) {
  for (let share = 0; share < 1; share += 0.05) {
    const candidate = mix(color, ink(background), share);
    if (contrast(candidate, background) >= ratio) return candidate;
  }
  return ink(background);
}
/** Three surfaces drawn from the two brand colors: the background, its opposite tint, and the accent. */
function surfaces({ background = '#152239', accent = '#69edc5' } = {}) {
  const dark = ink(background) === '#ffffff';
  const deep = dark ? background : mix(mix(accent, '#000000', 0.8), '#0c0e12', 0.5);
  const paper = dark ? mix(background, '#ffffff', 0.94) : background;
  const surface = (bg: string) => {
    const tone = ink(bg);
    const fg = tone === '#ffffff' ? '#ffffff' : contrast(deep, bg) >= 7 ? deep : '#000000';
    const accented = bg === accent ? fg : readable(accent, bg, 4.5);
    return { bg, fg, accent: accented, bright: bg === accent ? fg : readable(accent, bg, 3), muted: readable(mix(fg, bg, 0.32), bg, 4.5), panel: mix(bg, fg, 0.07), line: mix(bg, fg, 0.16), decor: mix(bg, bg === accent ? fg : accent, 0.16) };
  };
  return { deep: surface(deep), paper: surface(paper), accent: surface(accent) };
}

// Widths of Manrope ExtraBold, in thousandths of the size: the service has no canvas to measure a text.
const narrow = /[iljI.,:;'’|!]/, wide = /[mwMW@%—…]/, capital = /[A-ZÀ-Ý0-9&+=?#]/;
const estimate = (text: string, { size, family }: { size: number; family: string }) => size * (family === fonts.monospace.css ? text.length * 0.62
  : Array.from(text).reduce((sum, char) => sum + (char === ' ' || char === ' ' ? 0.28 : narrow.test(char) ? 0.32 : wide.test(char) ? 0.95 : capital.test(char) ? 0.72 : 0.6), 0));

const tidy = (text: string) => text.replace(/ ([?!:;»%])/g, ' $1').replace(/« /g, '« ');
/** Cuts a text into lines. A word wider than the box is cut too, so that nothing leaves the slide. */
function wrap(text: string, width: number, measure: (text: string) => number) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/[ \t]+/).filter(Boolean)) {
      if (line && measure(line + ' ' + word) > width) { lines.push(line); line = ''; }
      if (line) line += ' ';
      for (const char of word) {
        if (line && measure(line + char) > width) { lines.push(line); line = ''; }
        line += char;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}
/** The largest size at which the text fits its box, with lines of similar length for titles. */
function fit(text: string, { w, h, max, min = 24, leading = 1.3, weight = 500, family, balance = false, whole = false }: { w: number; h: number; max: number; min?: number; leading?: number; weight?: number; family: string; balance?: boolean; whole?: boolean }, measure: Measure) {
  const value = tidy(text);
  for (let size = max; ; size = Math.max(min, size - 2)) {
    const width = (part: string) => measure(part, { size, weight, family });
    const lines = wrap(value, w, width);
    const split = value.split(/\s+/).some(word => width(word) > w);
    if (size > min && (lines.length * size * leading > h || split || (whole && lines.length > 1))) continue;
    const room = Math.max(1, Math.floor(h / (size * leading)));
    if (lines.length > room) {
      lines.length = room;
      while (lines[room - 1] && width(lines[room - 1] + '…') > w) lines[room - 1] = lines[room - 1].slice(0, -1);
      lines[room - 1] = lines[room - 1].trimEnd() + '…';
    } else if (balance && lines.length > 1) {
      let low = w / 2, high = w;
      while (high - low > 8) {
        const middle = (low + high) / 2;
        if (value.split(/\s+/).every(word => width(word) <= middle) && wrap(value, middle, width).length <= lines.length) high = middle; else low = middle;
      }
      return { size, lines: wrap(value, high, width), width: high };
    }
    return { size, lines, width: w };
  }
}

/**
 * Lays a plan out. Each scene has a background and shapes: rect, ellipse, text and logo.
 */
function deckScenes(deck: Deck, { brand = {}, name = '', format = 'portrait', fontFamily = '', measure = estimate }: { brand?: Brand, name?: string, format?: string, fontFamily?: string, measure?: Measure } = {}) {
  const [W, H] = formats[format as keyof typeof formats];
  const landscape = format === 'landscape';
  const M = landscape ? 120 : 88;
  const family = fontFamily || deckFont(brand).css;
  const tones = surfaces(brand);
  const count = deck.slides.length;
  let papers = 0;

  return deck.slides.map((slide, index) => {
    // The accent is kept for the figure and the last slide; the others alternate.
    const tone = ['stat', 'cta'].includes(slide.type) ? tones.accent : ['cover', 'quote'].includes(slide.type) ? tones.deep
      : papers++ % 2 ? tones.deep : tones.paper;
    const shapes: Shape[] = [];
    const art = vectorShapes(slide.svg);
    const illustrated = art.length && ['idea','cover','cta','quote','stat'].includes(slide.type);
    const drawArt = (x: number,y: number,size: number) => {
      for (const { points, fill, stroke, width } of art) {
        shapes.push({ kind: 'path', x, y, w: size, h: size, points,
          fill: fill.startsWith('#') ? fill : tone[fill as keyof Tone], outline: stroke.startsWith('#') ? stroke : tone[stroke as keyof Tone], thickness: size*width/100 });
      }
    };
    const rect = (x: number, y: number, w: number, h: number, fill: string, radius = 0) => shapes.push({ kind: 'rect', x, y, w, h, fill, radius });
    const circle = (x: number, y: number, r: number, fill: string, stroke = 0) => shapes.push({ kind: 'ellipse', x: x - r, y: y - r, w: 2 * r, h: 2 * r, fill, stroke });
    /** Adds a text and returns the height it takes. `anchor: 'bottom'` grows it upward from y + h. */
    const write = (text: string, x: number, y: number, w: number, h: number, options: { max?: number, weight?: number, color?: string, align?: string, anchor?: string, leading?: number, highlight?: string, role?: string, min?: number, balance?: boolean, whole?: boolean } = {}) => {
      if (!text) return 0;
      const { max = 40, weight = 500, color = tone.fg, align = 'left', anchor = 'top', leading = 1.36, highlight = '', role = '' } = options;
      const set = fit(text, { w, h, max, weight, leading, family, min: options.min, balance: options.balance, whole: options.whole }, measure);
      const height = set.lines.length * set.size * leading;
      const top = anchor === 'bottom' ? y + h - height : anchor === 'middle' ? y + (h - height) / 2 : y;
      shapes.push({ kind: 'text', x, y: top, w, h: height, text: set.lines.join(' '), lines: set.lines, size: set.size, weight, color, align, leading, family, fitWidth: set.width,
        highlight: highlight && tidy(highlight), highlightColor: tone.bright, role });
      return height;
    };
    const title = (text: string, x: number, y: number, w: number, h: number, max: number, options = {}) =>
      write(text, x, y, w, h, { max, min: 40, weight: 800, leading: 1.12, balance: true, highlight: slide.highlight, role: 'title', ...options });
    const label = (text: string, x: number, y: number, options = {}) => write(text, x, y, W - x - M, 40, { max: 27, weight: 700, color: tone.accent, ...options });

    // A ring straddles every other page break: swiping the carousel completes it.
    const pair = Math.floor(index / 2);
    const left = index % 2 === 1;
    if (!art.length && (left || index < count - 1)) {
      const ringY = H * (pair % 2 ? 0.2 : 0.72);
      for (const r of [H * 0.3, H * 0.21, H * 0.12]) circle(left ? 0 : W, ringY, r, tone.decor, 3);
    }

    const top = M - 22;
    let x = M;
    if (brand.logo) { shapes.push({ kind: 'logo', x, y: top - 14, w: 170, h: 60 }); x += 190; }
    else { circle(x + 11, top + 18, 11, tone.accent); x += 38; }
    const badge = art.length && !illustrated ? 100 : 0;
    write(name, x, top, W - x - M - 140 - badge, 40, { max: 27, weight: 700 });
    if (badge) drawArt(W-M-220, top-22, 86);
    if (count > 1) write((index + 1) + ' / ' + count, W - M - 140, top, 140, 40, { max: 27, weight: 600, color: tone.muted, align: 'right' });
    if (count > 1) {
      const gap = 10, width = (W - 2 * M - gap * (count - 1)) / count;
      for (let i = 0; i < count; i++) rect(M + i * (width + gap), H - M + 18, width, 6, i <= index ? tone.accent : tone.line, 3);
    }

    const y0 = M + 84, y1 = H - M - 44, inner = W - 2 * M;
    const points = slide.points || [];
    if (illustrated) {
      // Keep artwork separate from text in both aspect ratios, including links and citations.
      const size = landscape ? Math.min(inner*.41, y1-y0) : (y1-y0)*.41;
      const column = landscape ? inner-size-64 : inner;
      const start = landscape ? y0 : y0+size+26;
      drawArt(landscape ? W-M-size : (W-size)/2, landscape ? (y0+y1-size)/2 : y0, size);
      const quote = slide.type === 'quote', stat = slide.type === 'stat';
      const heading = quote ? '« ' + slide.text + ' »' : slide.title;
      const body = quote ? slide.title : slide.text;
      const link = slide.type === 'cta' && slide.value;
      const topSpace = slide.kicker ? 54 : 0;
      const low = y1-(link ? 80 : 0);
      const available = low-start-topSpace;
      const numberH = stat ? available*.32 : 0;
      const headingH = (available-numberH)*(body ? .54 : 1);
      const headY = start+topSpace+numberH;
      if (slide.kicker) write(slide.kicker,M,start,column,42,{max:28,weight:700,color:tone.accent});
      if (stat) title(slide.value!,M,start+topSpace,column,numberH,190,{whole:true,highlight:''});
      title(heading,M,headY,column,headingH,landscape ? 108 : 88,
        {anchor:body ? 'bottom' : 'middle',min:quote ? 25 : 36});
      if (body) write(body,M,headY+headingH+20,column,low-headY-headingH-20,{max:42,color:tone.muted});
      if (link) write(link,M,low+16,column,64,{max:36,weight:800,whole:true});
    } else if (slide.type === 'cover') {
      const support = slide.text ? landscape ? 150 : 190 : 0;
      const width = landscape ? inner * 0.78 : inner;
      const space = y1 - y0 - support - (slide.kicker ? 100 : 0);
      const height = title(slide.title, M, y1 - support - space, width, space, landscape ? 148 : 128, { anchor: 'bottom' });
      write(slide.text!, M, y1 - support + 36, landscape ? inner * 0.62 : inner, support - 36, { max: landscape ? 42 : 40, color: tone.muted });
      if (slide.kicker) {
        const pill = Math.min(inner, measure(slide.kicker, { size: 28, weight: 700, family }) * 1.06 + 60);
        const pillY = y1 - support - height - 100;
        rect(M, pillY, pill, 62, tones.accent.bg, 31);
        write(slide.kicker, M + 10, pillY + 12, pill - 20, 40, { max: 28, weight: 700, color: tones.accent.fg, align: 'center' });
      }
    } else if (slide.type === 'stat') {
      const below = (landscape ? 0.46 : 0.42) * (y1 - y0);
      const split = y1 - below;
      label(slide.kicker, M, y0);
      title(slide.value!, M, y0 + 50, inner, split - y0 - 50, landscape ? 420 : 380, { anchor: 'bottom', leading: 1.2, whole: true, highlight: '' });
      const height = title(slide.title, M, split + 28, landscape ? inner * 0.7 : inner, below * 0.52, landscape ? 72 : 68);
      write(slide.text!, M, split + 28 + height + 24, landscape ? inner * 0.6 : inner, below - height - 60, { max: 38, color: tone.muted });
    } else if (slide.type === 'quote') {
      const width = landscape ? inner * 0.84 : inner, high = y1 - y0 - 310;
      const set = fit(slide.text!, { w: width, h: high, max: 96, min: 40, weight: 800, leading: 1.2, family, balance: true }, measure);
      const height = set.lines.length * set.size * 1.2;
      // The mark, the sentence and its author are centered as one block.
      const start = y0 + Math.max(0, (high - height) / 2);
      title('“', M - 8, start - 10, 300, 300, 300, { color: tone.accent, leading: 1, highlight: '' });
      title(slide.text!, M, start + 190, width, height + 1, set.size, { leading: 1.2 });
      rect(M, start + 190 + height + 44, 72, 8, tone.accent, 4);
      write(slide.title, M, start + 190 + height + 72, inner, 60, { max: 34, weight: 600, color: tone.muted });
    } else if (slide.type === 'cta') {
      const link = slide.value ? 150 : 0;
      const support = slide.text ? 190 : 0;
      const space = y1 - y0 - link - support - 60;
      label(slide.kicker, M, y0);
      title(slide.title, M, y0 + 60, landscape ? inner * 0.8 : inner, space, landscape ? 148 : 124, { anchor: 'bottom', highlight: '' });
      write(slide.text!, M, y1 - link - support + 34, landscape ? inner * 0.62 : inner, support - 34, { max: 40, color: tone.fg });
      if (link) {
        const width = Math.min(inner, measure(slide.value!, { size: 36, weight: 700, family }) * 1.08 + 90);
        rect(M, y1 - 96, width, 96, tone.fg, 48);
        write(slide.value!, M + 30, y1 - 73, width - 60, 50, { max: 36, weight: 700, color: ink(tone.fg), align: 'center', whole: true });
      }
    } else if (slide.type === 'idea') {
      label(slide.kicker, M, y0);
      if (landscape) {
        title(slide.title, M, y0 + 70, inner * 0.56, y1 - y0 - 70, 104);
        write(slide.text!, M + inner * 0.64, y0 + 70, inner * 0.36, y1 - y0 - 70, { max: 44, color: tone.muted, anchor: 'bottom' });
      } else {
        const height = title(slide.title, M, y0 + 70, inner, (y1 - y0) * 0.58, 104);
        const bodyY = y0 + 70 + height + 56;
        rect(M, bodyY, 72, 8, tone.accent, 4);
        write(slide.text!, M, bodyY + 48, inner * 0.94, y1 - bodyY - 48, { max: 46, color: tone.muted });
      }
    } else {
      label(slide.kicker, M, y0);
      const height = title(slide.title, M, y0 + 58, landscape ? inner * 0.8 : inner, landscape ? 190 : 240, landscape ? 80 : 76);
      const blockY = y0 + 58 + height + 52, room = y1 - blockY;
      const gap = 24;
      if (slide.type === 'compare') {
        const sides: [string, string[], string, string, string][] = [['Avant', slide.before, tone.panel, tone.fg, tone.muted], ['Après', slide.after, tones.accent.bg, tones.accent.fg, tones.accent.fg]];
        sides.forEach(([side, lines, fill, color, soft], i) => {
          const w = landscape ? (inner - gap) / 2 : inner, h = landscape ? room : (room - gap) / 2;
          const px = M + (landscape ? i * (w + gap) : 0), py = blockY + (landscape ? 0 : i * (h + gap));
          rect(px, py, w, h, fill, 32);
          write(side, px + 44, py + 34, w - 88, 44, { max: 30, weight: 700, color: soft });
          const row = (h - 120) / lines.length;
          lines.forEach((line, n) => {
            circle(px + 53, py + 96 + row * (n + 0.5), 8, i ? color : soft);
            write(line, px + 84, py + 96 + row * n, w - 128, row, { max: landscape ? 42 : 38, weight: 600, color, anchor: 'middle', leading: 1.25 });
          });
        });
      } else if (landscape) {
        const w = (inner - gap * (points.length - 1)) / points.length, h = Math.min(room, 480);
        points.forEach((point, i) => {
          const px = M + i * (w + gap), py = y1 - h;
          rect(px, py, w, h, tone.panel, 32);
          if (slide.type === 'steps') {
            circle(px + 76, py + 80, 36, tones.accent.bg);
            write(String(i + 1), px + 40, py + 58, 72, 44, { max: 34, weight: 800, color: tones.accent.fg, align: 'center', leading: 1.3 });
          } else rect(px + 40, py + 56, 56, 10, tone.accent, 5);
          const used = write(point.title, px + 40, py + 150, w - 72, 130, { max: 44, weight: 800, leading: 1.18 });
          write(point.text, px + 40, py + 150 + used + 18, w - 72, h - 200 - used, { max: 36, color: tone.muted });
        });
      } else {
        const steps = slide.type === 'steps';
        const h = Math.min(250, (room - gap * (points.length - 1)) / points.length);
        if (steps && points.length > 1) rect(M + 38, blockY + h / 2, 4, (h + gap) * (points.length - 1), tone.line);
        points.forEach((point, i) => {
          const py = blockY + i * (h + gap);
          const px = steps ? M + 112 : M;
          rect(px, py, W - M - px, h, tone.panel, 28);
          if (steps) {
            circle(M + 40, py + h / 2, 40, tones.accent.bg);
            write(String(i + 1), M, py + h / 2 - 24, 80, 48, { max: 36, weight: 800, color: tones.accent.fg, align: 'center', leading: 1.3 });
          } else circle(px + 46, py + h / 2, 10, tone.accent);
          const tx = px + (steps ? 40 : 82), tw = W - M - tx - 36;
          const box = { w: tw, family }, half = h - 40;
          const head = fit(point.title, { ...box, h: point.text ? half * 0.5 : half, max: 44, weight: 800, leading: 1.16 }, measure);
          const headH = head.lines.length * head.size * 1.16;
          const body = point.text ? fit(point.text, { ...box, h: half - headH - 8, max: 36, min: 24, weight: 500, leading: 1.34 }, measure) : null;
          const bodyH = body ? body.lines.length * body.size * 1.34 + 8 : 0;
          const start = py + (h - headH - bodyH) / 2;
          write(point.title, tx, start, tw, headH + 1, { max: head.size, weight: 800, leading: 1.16 });
          if (body) write(point.text, tx, start + headH + 8, tw, bodyH, { max: body.size, min: 24, color: tone.muted, leading: 1.34 });
        });
      }
    }
    return { width: W, height: H, background: tone.bg, shapes, label: slideText(slide) };
  });
}

const slideText = (slide: Slide) => [slide.type === 'stat' && slide.value, slide.title, slide.text, ...(slide.points || []).map(point => [point.title, point.text].filter(Boolean).join(' : ')),
  slide.before?.length && 'Avant : ' + slide.before.join(', '), slide.after?.length && 'Après : ' + slide.after.join(', '), slide.type === 'cta' && slide.value].filter(Boolean).join('\n');
/** The readable content of a plan, shown where a person validates it. */
const deckText = (deck: Deck) => deck.slides.map((slide, i) => '**Slide ' + (i + 1) + '**\n\n' + slideText(slide)).join('\n\n');

export { fontNames, slideTypes, formats, deckFont, ink, contrast, surfaces, wrap, fit, deckScenes, deckText };
