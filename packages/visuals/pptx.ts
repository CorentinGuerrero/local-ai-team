import type { Shape, deckScenes } from './deck.js';

type LaidOutSlide = ReturnType<typeof deckScenes>[number];
interface Logo { bytes: Uint8Array<ArrayBuffer>; type: string; width: number; height: number }
interface PptxOptions { title?: string; font?: string; logo?: Logo }

// PowerPoint export: the laid out slides become native shapes and texts, in an Office Open XML file written here.
// Keynote, LibreOffice and Google Slides open it too.
const EMU = 6350; // One layout pixel: 1920 pixels are the 13.33 inches of a wide slide.
const emu = (value: number) => Math.round(value * EMU);
const xml = (value: unknown) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[<>&"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[char]!);
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const spaces = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const links = (list: string[][]) => head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  list.map(([type, target], i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + office + type + '" Target="' + target + '"/>').join('') + '</Relationships>';
const solid = (color: string) => '<a:solidFill><a:srgbClr val="' + color.slice(1).toUpperCase() + '"/></a:solidFill>';
const groupRoot = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
/** A ZIP archive without compression: the parts of a presentation are small. */
function zip(files: [string, string | Uint8Array<ArrayBuffer>][]) {
  const parts = [], directory = [];
  let offset = 0;
  const record = (signature: number, fields: number[][]) => {
    const bytes = new Uint8Array(4 + fields.reduce((sum, [size]) => sum + size, 0));
    const data = new DataView(bytes.buffer);
    data.setUint32(0, signature, true);
    let at = 4;
    for (const [size, value] of fields) {
      if (size === 2) data.setUint16(at, value, true); else data.setUint32(at, value, true);
      at += size;
    }
    return bytes;
  };
  for (const [path, content] of files) {
    const name = new TextEncoder().encode(path);
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    // Version, UTF-8 names, stored, 1 January 1980.
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, name.length], [2, 0]];
    const local = record(0x04034b50, common);
    parts.push(local, name, bytes);
    directory.push(record(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += local.length + name.length + bytes.length;
  }
  const size = directory.reduce((sum, bytes) => sum + bytes.length, 0);
  return [...parts, ...directory, record(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])];
}

function shapeXml(shape: Shape, id: number, font: string, logo?: Logo) {
  const box = (x: number, y: number, w: number, h: number) => '<a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm>';
  const { x, y, w, h } = shape;
  if (shape.kind === 'logo') {
    if (!logo) return '';
    const ratio = Math.min(w / logo.width, h / logo.height);
    const height = logo.height * ratio;
    return '<p:pic><p:nvPicPr><p:cNvPr id="' + id + '" name="Logo" descr="Logo"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
      '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>' + box(x, y + (h - height) / 2, logo.width * ratio, height) + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
  }
  const name = { path: 'Illustration', text: 'Texte', ellipse: 'Cercle', rect: 'Forme' }[shape.kind] + ' ' + id;
  const open = '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + name + '"/><p:cNvSpPr' + (shape.kind === 'text' ? ' txBox="1"' : '') + '/><p:nvPr/></p:nvSpPr><p:spPr>';
  if (shape.kind === 'path') {
    const points = shape.points.map(([u,v],i) => {
      const tag = i ? 'lnTo' : 'moveTo';
      return '<a:' + tag + '><a:pt x="' + Math.round(1000*u) + '" y="' + Math.round(1000*v) + '"/></a:' + tag + '>';
    }).join('');
    const geometry = '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>' +
      '<a:pathLst><a:path w="100000" h="100000">' + points + '</a:path></a:pathLst></a:custGeom>';
    const outline = shape.outline ? '<a:ln w="' + emu(shape.thickness) + '">' + solid(shape.outline) + '<a:round/></a:ln>' : '<a:ln><a:noFill/></a:ln>';
    return open + box(x,y,w,h) + geometry + (shape.fill ? solid(shape.fill) : '<a:noFill/>') + outline + '</p:spPr></p:sp>';
  }
  if (shape.kind !== 'text') {
    const round = shape.kind === 'rect' && shape.radius;
    const geometry = shape.kind === 'ellipse' ? '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>' : round
      ? '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ' + Math.min(50000, Math.round(shape.radius / Math.min(w, h) * 100000)) + '"/></a:avLst></a:prstGeom>'
      : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
    return open + box(x, y, w, h) + geometry + (shape.stroke ? '<a:noFill/><a:ln w="' + emu(shape.stroke) + '">' + solid(shape.fill) + '</a:ln>' : solid(shape.fill) + '<a:ln><a:noFill/></a:ln>') + '</p:spPr></p:sp>';
  }
  const start = shape.highlight ? shape.text.indexOf(shape.highlight) : -1;
  const end = start + (shape.highlight || '').length;
  const runs = start < 0 ? [[shape.text, shape.color]] : [[shape.text.slice(0, start), shape.color], [shape.text.slice(start, end), shape.highlightColor], [shape.text.slice(end), shape.color]];
  // A balanced title keeps its line breaks through the width of its box; the margin absorbs small font differences.
  const width = shape.align === 'left' ? Math.min(w, (shape.fitWidth || w) * 1.015 + 6) : w;
  return open + box(x, y, width, h) + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>' +
    '<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="' + { left: 'l', center: 'ctr', right: 'r' }[shape.align as 'left'] +
    '"><a:lnSpc><a:spcPts val="' + Math.round(shape.size * shape.leading * 50) + '"/></a:lnSpc></a:pPr>' +
    runs.filter(([text]) => text).map(([text, color]) => '<a:r><a:rPr lang="fr-FR" sz="' + Math.round(shape.size * 50) + '" b="' + (shape.weight >= 700 ? 1 : 0) + '" dirty="0">' + solid(color) +
      '<a:latin typeface="' + xml(font) + '"/><a:cs typeface="' + xml(font) + '"/></a:rPr><a:t>' + xml(text) + '</a:t></a:r>').join('') + '</a:p></p:txBody></p:sp>';
}

function presentationParts(scenes: LaidOutSlide[], { title = '', font = 'Arial', logo }: PptxOptions = {}): [string, string | Uint8Array<ArrayBuffer>][] {
  const [{ width, height }] = scenes;
  const extension = logo?.type === 'image/jpeg' ? 'jpeg' : 'png';
  const clrs = [['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '222222'], ['lt2', 'EEEEEE'], ['accent1', '4472C4'], ['accent2', 'ED7D31'], ['accent3', 'A5A5A5'], ['accent4', 'FFC000'], ['accent5', '5B9BD5'], ['accent6', '70AD47'], ['hlink', '0563C1'], ['folHlink', '954F72']];
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = '<a:ln w="6350">' + fill + '</a:ln>';
  const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  const face = (key: string) => '<a:' + key + '><a:latin typeface="' + xml(font) + '"/><a:ea typeface=""/><a:cs typeface=""/></a:' + key + '>';
  const type = (part: string, kind: string) => '<Override PartName="' + part + '" ContentType="application/vnd.openxmlformats-' + kind + '+xml"/>';
  const deck = 'officedocument.presentationml.';
  return [
    ['[Content_Types].xml', head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      (logo ? '<Default Extension="' + extension + '" ContentType="image/' + extension + '"/>' : '') + type('/ppt/presentation.xml', deck + 'presentation.main') + type('/ppt/slideMasters/slideMaster1.xml', deck + 'slideMaster') +
      type('/ppt/slideLayouts/slideLayout1.xml', deck + 'slideLayout') + type('/ppt/theme/theme1.xml', 'officedocument.theme') + type('/docProps/core.xml', 'package.core-properties') +
      scenes.map((_, i) => type('/ppt/slides/slide' + (i + 1) + '.xml', deck + 'slide')).join('') + '</Types>'],
    ['_rels/.rels', links([['officeDocument', 'ppt/presentation.xml']]).replace('</Relationships>',
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')],
    ['docProps/core.xml', head + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + xml(title) + '</dc:title></cp:coreProperties>'],
    ['ppt/presentation.xml', head + '<p:presentation ' + spaces + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' +
      scenes.map((_, i) => '<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 3) + '"/>').join('') + '</p:sldIdLst><p:sldSz cx="' + emu(width) + '" cy="' + emu(height) + '"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'],
    ['ppt/_rels/presentation.xml.rels', links([['slideMaster', 'slideMasters/slideMaster1.xml'], ['theme', 'theme/theme1.xml'], ...scenes.map((_, i) => ['slide', 'slides/slide' + (i + 1) + '.xml'])])],
    ['ppt/slideMasters/slideMaster1.xml', head + '<p:sldMaster ' + spaces + '><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>' + groupRoot + '</p:spTree></p:cSld>' +
      '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', links([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', head + '<p:sldLayout ' + spaces + ' type="blank"><p:cSld name="Vide"><p:spTree>' + groupRoot + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', links([['slideMaster', '../slideMasters/slideMaster1.xml']])],
    ['ppt/theme/theme1.xml', head + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Charte"><a:themeElements><a:clrScheme name="Charte">' +
      clrs.map(([key, value]) => '<a:' + key + '><a:srgbClr val="' + value + '"/></a:' + key + '>').join('') + '</a:clrScheme><a:fontScheme name="Charte">' + face('majorFont') + face('minorFont') + '</a:fontScheme>' +
      '<a:fmtScheme name="Charte"><a:fillStyleLst>' + fill.repeat(3) + '</a:fillStyleLst><a:lnStyleLst>' + line.repeat(3) + '</a:lnStyleLst><a:effectStyleLst>' + effect.repeat(3) + '</a:effectStyleLst><a:bgFillStyleLst>' + fill.repeat(3) + '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'],
    ...(logo ? [['ppt/media/logo.' + extension, logo.bytes] as [string, Uint8Array<ArrayBuffer>]] : []),
    ...scenes.flatMap((scene, i): [string, string][] => [
      ['ppt/slides/slide' + (i + 1) + '.xml', head + '<p:sld ' + spaces + '><p:cSld><p:bg><p:bgPr>' + solid(scene.background) + '<a:effectLst/></p:bgPr></p:bg><p:spTree>' + groupRoot +
        scene.shapes.map((shape, n) => shapeXml(shape, n + 2, font, logo)).join('') + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'],
      ['ppt/slides/_rels/slide' + (i + 1) + '.xml.rels', links([['slideLayout', '../slideLayouts/slideLayout1.xml'], ...(logo ? [['image', '../media/logo.' + extension]] : [])])],
    ]),
  ];
}
const pptx = (scenes: LaidOutSlide[], options?: PptxOptions) => new Blob(zip(presentationParts(scenes, options)), { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });

export { pptx };
