// Local raster export. PDF embeds one JPEG per page, with byte offsets in xref.
function carouselPdf(images) {
  const parts = [], offsets = [0];
  let length = 0;
  function add(data) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    parts.push(bytes);
    length += bytes.length;
  }
  function object(id, value) {
    offsets[id] = length;
    add(id + ' 0 obj\n' + value + '\nendobj\n');
  }
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Count ' + images.length + ' /Kids [' + images.map((_, i) => (4 + 2*i) + ' 0 R').join(' ') + '] >>');
  const draw = 'q 540 0 0 675 0 0 cm /Art Do Q\n';
  object(3, '<< /Length ' + draw.length + ' >>\nstream\n' + draw + 'endstream');
  images.forEach((bytes, i) => {
    const page = 4 + 2*i;
    object(page, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 540 675] /Resources << /XObject << /Art ' + (page+1) + ' 0 R >> >> /Contents 3 0 R >>');
    offsets[page+1] = length;
    add((page+1) + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width 1080 /Height 1350 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.length + ' >>\nstream\n');
    add(bytes);
    add('\nendstream\nendobj\n');
  });
  const start = length;
  add('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  offsets.slice(1).forEach(n => add(String(n).padStart(10,'0') + ' 00000 n \n'));
  add('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}

function slideLines(text, measure, count) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && measure(line + ' ' + word) > 908) {
      lines.push(line);
      line = '';
    }
    if (line) line += ' ';
    for (const char of word) {
      if (measure(line + char) > 908) {
        lines.push(line);
        line = '';
      }
      line += char;
      if (lines.length === count) {
        const last = Array.from(lines.pop());
        while (last.length && measure(last.join('') + '…') > 908) last.pop();
        return [...lines, last.join('') + '…'];
      }
    }
  }
  return line ? [...lines, line] : lines;
}

function ink(background) {
  const [r,g,b] = background.slice(1).match(/../g).map(hex => parseInt(hex,16)/255)
    .map(c => c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
  return 0.2126*r + 0.7152*g + 0.0722*b > 0.179 ? '#000000' : '#ffffff';
}

async function previewVisual(target, project, post, multi) {
  const content = post.final ?? [post.hooks?.[post.hook ?? 0], post.text].filter(Boolean).join('\n');
  const panel = target.closest('.visual-tools').querySelector('.visual-preview');
  const context = document.createElement('canvas').getContext('2d');
  const size = multi ? 54 : 68;
  const { font: family = 'sans-serif', background = '#152239', accent = '#69edc5', logo } = project.brand || {};
  const image = new Image();
  if (logo) {
    image.src = logo;
    await image.decode();
  }
  const font = 'bold ' + size + 'px ' + family;
  context.font = font;
  const per = multi ? 12 : 9;
  const lines = slideLines(content, s => context.measureText(s).width, per * (multi ? 8 : 1));
  const pages = [];
  while (lines.length) pages.push(lines.splice(0, per));
  const canvases = pages.map((rows, index) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = accent;
    ctx.fillRect(86, 200, 150, 16);
    ctx.fillRect(86, 1230, 908 * (index+1) / pages.length, 8);
    ctx.fillStyle = ink(background);
    ctx.font = 'bold 42px ' + family;
    if (logo) ctx.drawImage(image, 86, 74, image.width, image.height);
    ctx.fillText(project.name, logo ? 260 : 86, 128, logo ? 510 : 690);
    if (multi) ctx.fillText((index+1) + ' / ' + pages.length, 870, 128);
    ctx.font = font;
    rows.forEach((row, i) => ctx.fillText(row, 86, 330 + i * size * 1.38));
    canvas.setAttribute('aria-label', rows.join(' '));
    return canvas;
  });
  const download = document.createElement('button');
  download.type = 'button';
  download.className = 'btn primary';
  download.textContent = multi ? 'Télécharger le carrousel PDF' : 'Télécharger l’image PNG';
  download.onclick = async () => {
    const encode = (canvas, type) => new Promise(resolve => canvas.toBlob(resolve, type, 0.94));
    const blob = multi ? carouselPdf(await Promise.all(canvases.map(async c => new Uint8Array(await (await encode(c, 'image/jpeg')).arrayBuffer())))) : await encode(canvases[0], 'image/png');
    const link = document.createElement('a');
    link.download = multi ? 'carrousel.pdf' : 'visuel.png';
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  };
  panel.replaceChildren(...canvases, download);
}
export { ink, carouselPdf, slideLines, previewVisual };
