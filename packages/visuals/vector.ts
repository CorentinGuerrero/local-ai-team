// A deliberately small SVG grammar. No XML interpreter, external resources or DOM insertion.
// Emit only bounded coordinates and palette roles for all rendering backends.
function vectorPath(source: string) {
  const tokens = source.match(/[MLHVQCZ]|-?(?:\d+(?:\.\d+)?|\.\d+)/g) || [];
  if (tokens.join('') !== source.replace(/[\s,]/g, '') || tokens.length > 200 || tokens[0] !== 'M') return;
  let i = 1, command = 'L';
  const coord = () => {
    const n = Number(tokens[i++]);
    if (!(n >= 0 && n <= 100)) throw new Error('coordinate');
    return n;
  };
  const points = [[coord(), coord()]];
  while (i < tokens.length) {
    if (tokens[i] === 'Z' && i === tokens.length - 1) {
      points.push(points[0]);
      break;
    }
    if (/^[LHVQC]$/.test(tokens[i])) command = tokens[i++];
    const [x, y] = points.at(-1)!;
    if (command === 'L') points.push([coord(), coord()]);
    else if (command === 'H') points.push([coord(), y]);
    else if (command === 'V') points.push([x, coord()]);
    else {
      const curve = [[x,y], [coord(),coord()], [coord(),coord()]];
      if (command === 'C') curve.push([coord(),coord()]);
      for (let k = 1; k <= 16; k++) {
        const t = k / 16;
        let row = curve;
        while (row.length > 1) row = row.slice(1).map((p,j) => p.map((v,a) => row[j][a]*(1-t)+v*t));
        points.push(row[0]);
      }
    }
  }
  return points;
}

function vectorShapes(svg: string) {
  if (typeof svg !== 'string' || svg.length > 3000) return [];
  const root = /^\s*<svg(?:\s+xmlns=["']http:\/\/www.w3.org\/2000\/svg["'])?(?:\s+viewBox=["']0 0 100 100["'])?\s*>([^]*)<\/svg>\s*$/.exec(svg);
  if (!root) return [];
  const result = [];
  let body = root[1].trim(), budget = 1200;
  try {
    while (body) {
      const tag = /^<(path|circle|rect|ellipse|polygon|polyline|line)\s+([^<>]*)\/>/.exec(body);
      if (!tag || result.length >= 24) return [];
      const kind = tag[1], attrs = Object.create(null);
      const keys = { path: ['d'], circle: ['cx','cy','r'], rect: ['x','y','width','height'],
        ellipse: ['cx','cy','rx','ry'], line: ['x1','y1','x2','y2'], polygon: ['points'], polyline: ['points'] }[kind]!;
      let rest = tag[2].trim();
      while (rest) {
        const field = /^([\w-]+)\s*=\s*(["'])([^"']*)\2(?:\s+|$)/.exec(rest);
        if (!field || ![...keys,'fill','stroke','stroke-width'].includes(field[1]) || field[1] in attrs) return [];
        attrs[field[1]] = field[3];
        rest = rest.slice(field[0].length);
      }
      const fill = attrs.fill ?? (kind === 'line' || kind === 'polyline' ? 'none' : 'accent');
      const stroke = attrs.stroke ?? 'none', width = Number(attrs['stroke-width'] ?? 2);
      if (![fill,stroke].every(c => ['fg','bg','accent','muted','panel','none'].includes(c) || /^#[0-9a-f]{6}$/i.test(c)) ||
          (fill === 'none' && stroke === 'none') || !(width >= .25 && width <= 12)) return [];
      let points;
      if (kind === 'path') points = vectorPath(attrs.d);
      else if (kind === 'polygon' || kind === 'polyline') points = vectorPath('M' + attrs.points + (kind === 'polygon' ? 'Z' : ''));
      else {
        if (keys.some(key => !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(attrs[key]))) return [];
        const [x,y,a,b] = keys.map(key => Number(attrs[key]));
        if (kind === 'rect') points = [[x,y],[x+a,y],[x+a,y+b],[x,y+b],[x,y]];
        else if (kind === 'line') points = [[x,y],[a,b]];
        else {
          const ry = kind === 'circle' ? a : b;
          if (!(a > 0 && ry > 0)) return [];
          points = Array.from({ length: 49 }, (_,j) => [x+a*Math.cos(j*Math.PI/24),y+ry*Math.sin(j*Math.PI/24)]);
        }
      }
      if (!points || (budget -= points.length) < 0 || points.length < 2 ||
          points.some(p => p.some(n => !(n >= 0 && n <= 100)))) return [];
      if (kind === 'rect' && !(+attrs.width > 0 && +attrs.height > 0)) return [];
      const [x0,y0] = points[0];
      const next = points.find(([x,y]) => x !== x0 || y !== y0);
      if (!next || (stroke === 'none' && !points.some(([x,y]) =>
        (x-x0)*(next[1]-y0) !== (y-y0)*(next[0]-x0)))) return [];
      result.push({ points, fill, stroke, width });
      body = body.slice(tag[0].length).trim();
    }
  } catch { return []; }
  return result;
}

export { vectorShapes };
