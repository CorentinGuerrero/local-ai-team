import type { Brand, Deck, Post } from '../../../packages/core/types.js';
import { errorMessage } from '../../../packages/core/errors.js';
import { deckFont, deckScenes, formats } from '../../../packages/visuals/deck.js';
import { pptx } from '../../../packages/visuals/pptx.js';
// Local raster export. PDF embeds one JPEG per page, with byte offsets in xref.
function carouselPdf(images: Uint8Array<ArrayBuffer>[], [width, height] = formats.portrait, scale = 1) {
  const parts: Uint8Array<ArrayBuffer>[] = [], offsets = [0];
  let length = 0;
  function add(data: string | Uint8Array<ArrayBuffer>) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    parts.push(bytes);
    length += bytes.length;
  }
  function object(id: number, value: string) {
    offsets[id] = length;
    add(id + ' 0 obj\n' + value + '\nendobj\n');
  }
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Count ' + images.length + ' /Kids [' + images.map((_, i) => (4 + 2*i) + ' 0 R').join(' ') + '] >>');
  const box = [width / 2, height / 2];
  const draw = 'q ' + box[0] + ' 0 0 ' + box[1] + ' 0 0 cm /Art Do Q\n';
  object(3, '<< /Length ' + draw.length + ' >>\nstream\n' + draw + 'endstream');
  images.forEach((bytes, i) => {
    const page = 4 + 2*i;
    object(page, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + box.join(' ') + '] /Resources << /XObject << /Art ' + (page+1) + ' 0 R >> >> /Contents 3 0 R >>');
    offsets[page+1] = length;
    add((page+1) + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + width * scale + ' /Height ' + height * scale + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.length + ' >>\nstream\n');
    add(bytes);
    add('\nendstream\nendobj\n');
  });
  const start = length;
  add('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  offsets.slice(1).forEach(n => add(String(n).padStart(10,'0') + ' 00000 n \n'));
  add('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}

type PaintedScene = ReturnType<typeof deckScenes>[number];
type Format = keyof typeof formats;
/** What the slides take from a project. */
type Branded = { name: string; brand?: Brand };

/** Paints one scene. Text is already cut into lines by the layout. */
function paintScene(ctx: CanvasRenderingContext2D, scene: PaintedScene, logo?: HTMLImageElement) {
  ctx.fillStyle = scene.background;
  ctx.fillRect(0, 0, scene.width, scene.height);
  ctx.textBaseline = 'alphabetic';
  for (const shape of scene.shapes) {
    const { x, y, w, h } = shape;
    ctx.fillStyle = ctx.strokeStyle = ('fill' in shape && shape.fill) || ('color' in shape && shape.color) || '#000000';
    if (shape.kind === 'path') {
      ctx.beginPath();
      shape.points.forEach(([a,b],i) => {
        if (i) ctx.lineTo(x+a*w/100,y+b*h/100);
        else ctx.moveTo(x+a*w/100,y+b*h/100);
      });
      if (shape.fill) ctx.fill();
      if (shape.outline) {
        ctx.save();
        ctx.strokeStyle = shape.outline;
        ctx.lineWidth = shape.thickness;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }
    } else if (shape.kind === 'rect') {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, Math.min(shape.radius, w / 2, h / 2));
      ctx.fill();
    } else if (shape.kind === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
      ctx.lineWidth = shape.stroke;
      if (shape.stroke) ctx.stroke(); else ctx.fill();
    } else if (shape.kind === 'logo' && logo) {
      const ratio = Math.min(w / logo.width, h / logo.height);
      ctx.drawImage(logo, x, y + (h - logo.height * ratio) / 2, logo.width * ratio, logo.height * ratio);
    } else if (shape.kind === 'text') {
      ctx.font = shape.weight + ' ' + shape.size + 'px ' + shape.family;
      const start = shape.text.indexOf(shape.highlight || '\0');
      let offset = 0;
      shape.lines.forEach((line, i) => {
        const left = x + (shape.align === 'left' ? 0 : (w - ctx.measureText(line).width) / (shape.align === 'center' ? 2 : 1));
        const base = y + shape.size * (shape.leading * (i + 0.5) + 0.36);
        // The highlighted words may run over two lines.
        const from = start < 0 ? line.length : Math.min(line.length, Math.max(0, start - offset));
        const to = start < 0 ? line.length : Math.min(line.length, Math.max(0, start + shape.highlight.length - offset));
        let pen = left;
        for (const [part, color] of [[line.slice(0, from), shape.color], [line.slice(from, to), shape.highlightColor], [line.slice(to), shape.color]]) {
          if (!part) continue;
          ctx.fillStyle = color;
          ctx.fillText(part, pen, base);
          pen += ctx.measureText(part).width;
        }
        offset += line.length + 1;
      });
    }
  }
}

async function loadLogo(source?: string) {
  if (!source) return undefined;
  const logo = new Image();
  logo.src = source;
  await logo.decode();
  return logo;
}
function textRuler() {
  const ruler = document.createElement('canvas').getContext('2d')!;
  return (text: string, font: { weight: number; size: number; family: string }) => {
    ruler.font = font.weight + ' ' + font.size + 'px ' + font.family;
    return ruler.measureText(text).width;
  };
}
async function deckPowerPoint(deck: Deck, project: Branded, format: Format) {
  const brand = project.brand || {};
  const { office: font } = deckFont(brand);
  const logo = await loadLogo(brand.logo);
  const [, type, data] = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(brand.logo || '') || [];
  return pptx(deckScenes(deck, { brand, name: project.name, format, fontFamily: font, measure: textRuler() }), { title: deck.slides[0].title, font,
    logo: data && logo ? { type, width: logo.width, height: logo.height, bytes: Uint8Array.from(atob(data), char => char.charCodeAt(0)) } : undefined });
}

/** Renders a plan on canvases, twice as large as the layout so that the exports stay sharp. */
async function renderDeck(deck: Deck, project: Branded, format: Format = 'portrait', scale = 2) {
  const brand = project.brand || {};
  const { css: family } = deckFont(brand);
  await Promise.all([500, 800].map(weight => document.fonts.load(weight + ' 40px ' + family).catch(() => {})));
  const logo = await loadLogo(brand.logo);
  const measure = textRuler();
  return deckScenes(deck, { brand, name: project.name, format, measure }).map(scene => {
    const canvas = document.createElement('canvas');
    canvas.width = scene.width * scale;
    canvas.height = scene.height * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    paintScene(ctx, scene, logo);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', scene.label);
    return canvas;
  });
}

async function showVisual(target: Element, project: Branded, deck: Deck, { format = 'portrait', single = false }: { format?: Format; single?: boolean } = {}) {
  const panel = target.closest('.visual-tools')!.querySelector('.visual-preview')!;
  // The page shows light canvases; the files are painted again at full size.
  const canvases = await renderDeck(deck, project, format, 0.7);
  panel.classList.toggle('landscape', format === 'landscape');
  const name = single ? 'visuel' : format === 'landscape' ? 'presentation' : 'carrousel';
  const encode = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), type, 0.94));
  const exports: [string, string, () => Promise<Blob>][] = single ? [['Télécharger l’image PNG', 'png', async () => encode((await renderDeck(deck, project, format))[0], 'image/png')]]
    : [['Télécharger le PDF', 'pdf', async () => carouselPdf(await Promise.all((await renderDeck(deck, project, format)).map(async canvas =>
        new Uint8Array(await (await encode(canvas, 'image/jpeg')).arrayBuffer()))), formats[format], 2)],
      ['PowerPoint (.pptx)', 'pptx', () => deckPowerPoint(deck, project, format)]];
  const downloads = document.createElement('div');
  downloads.className = 'page-actions';
  for (const [label, extension, make] of exports) {
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'btn ' + (extension === 'pptx' ? 'secondary' : 'primary');
    download.textContent = label;
    download.onclick = async () => {
      download.disabled = true;
      try {
        const link = document.createElement('a');
        link.download = name + '.' + extension;
        link.href = URL.createObjectURL(await make());
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } catch (error) {
        download.textContent = 'Export impossible : ' + errorMessage(error);
      } finally {
        download.disabled = false;
      }
    };
    downloads.append(download);
  }
  const strip = document.createElement('div');
  strip.className = 'visual-strip';
  strip.tabIndex = 0;
  strip.append(...canvases);
  panel.replaceChildren(strip, downloads);
}
const brandSample = { slides: [
  { type: 'cover', kicker: 'Exemple', title: 'Une accroche à tes couleurs', highlight: 'tes couleurs', text: 'Un sous-titre court.' },
  { type: 'idea', kicker: 'Exemple', title: 'Une idée claire par slide', highlight: 'idée claire', text: 'Le texte reste lisible sur chaque fond.' },
  { type: 'stat', kicker: 'Exemple', value: '42', title: 'un chiffre mis en avant', text: '' },
] };
async function showBrand(panel: Element, project: Branded) {
  const strip = document.createElement('div');
  strip.className = 'visual-strip brand-sample';
  strip.append(...await renderDeck(brandSample, project, 'portrait', 0.35));
  panel.replaceChildren(strip);
}
/** The single image is a cover: the one of the plan, or the hook of the draft. */
const coverOf = (post: Post) => {
  const hook: string = post.final ? post.final.trim().split('\n')[0] : post.hooks?.[post.hook ?? 0] || post.title;
  const cover = post.deck?.slides[0];
  return { slides: [{ type: 'cover', kicker: cover?.kicker || '', title: hook, highlight: hook.includes(cover?.highlight || '\0') ? cover!.highlight : '', text: '' }] };
};
export { carouselPdf, coverOf, renderDeck, showBrand, showVisual };
