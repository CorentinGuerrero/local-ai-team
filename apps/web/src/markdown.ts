import { h, type VNode } from 'vue';

// Agent output stays in text nodes. Only explicit HTTP(S) links become anchors.
const item = /^( *)([-*+]|\d{1,9}[.)])(?: +|$)/;
const fence = /^ *(`{3,}|~{3,})\s*([\w#+.-]*)/;
const rule = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const heading = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const quote = /^ {0,3}>/;
const divider = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
const indent = (line: string) => line.length - line.replace(/^ */, '').length;
const blank = (line: string) => !line.trim();
const tableStart = (lines: string[], i: number) => lines[i].includes('|') && divider.test(lines[i + 1] || '') && lines[i + 1].includes('-');
const starts = (lines: string[], i: number) => heading.test(lines[i]) || fence.test(lines[i]) || quote.test(lines[i]) || rule.test(lines[i]) ||
  item.test(lines[i]) || tableStart(lines, i);

// The slot delimiter is stripped from input. Markers only refer to nodes
// created here, so emphasis can wrap a link or code without parsing HTML.
function inline(raw: string): (string | VNode)[] {
  const slots: VNode[] = [];
  const keep = (node: VNode) => '\u0000' + (slots.push(node) - 1) + '\u0000';
  const nodes = (text: string) => text.split(/\u0000(\d+)\u0000/g)
    .map((part, i) => i % 2 ? slots[Number(part)] : part).filter(Boolean);
  const wrap = (tag: string) => (_: string, value: string) => keep(h(tag, nodes(value)));
  const emphasis = (text: string) => text
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, wrap('strong'))
    .replace(/(?<!\w)__(?=\S)([^\n]*?\S)__(?!\w)/g, wrap('strong'))
    .replace(/(?<![\w*])\*([^\s*]|[^\s*][^*\n]*?[^\s*])\*(?![\w*])/g, wrap('em'))
    .replace(/(?<!\w)_([^\s_]|[^\s_][^_\n]*?[^\s_])_(?!\w)/g, wrap('em'))
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, wrap('del'));
  const link = (href: string, label: string) =>
    keep(h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, nodes(label)));
  const text = raw.replace(/\u0000/g, '')
    .replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_, ticks, code) => keep(h('code', code.replace(/^ (.+) $/, '$1'))))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)\u0000]+)\)/g, (_, label, url) => link(url, emphasis(label)))
    .replace(/\bhttps?:\/\/[^\s<>"'`\u0000]*[^\s<>"'`.,;:!?)\]\u0000]/g, url => link(url, url));
  return nodes(emphasis(text).replace(/\n/g, () => keep(h('br'))));
}

function cells(line: string) {
  const row = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return row.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}
function table(lines: string[], i: number): [VNode, number] {
  const head = cells(lines[i]);
  const align = cells(lines[i + 1]).map(cell => cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : '');
  const row = (tag: string, values: string[]) => h('tr', head.map((_, index) =>
    h(tag, align[index] ? { class: 'align-' + align[index] } : null, inline(values[index] || ''))));
  let end = i + 2;
  const rows = [];
  while (end < lines.length && !blank(lines[end]) && lines[end].includes('|')) rows.push(cells(lines[end++]));
  const sections = [h('thead', [row('th', head)])];
  if (rows.length) sections.push(h('tbody', rows.map(values => row('td', values))));
  return [h('div', { class: 'table-wrap' }, [h('table', sections)]), end];
}

// A list runs while its lines are items, lines indented under an item, or blank lines followed by either.
function listEnd(lines: string[], i: number) {
  const base = indent(lines[i]);
  const ordered = /\d/.test(item.exec(lines[i])?.[2] ?? '');
  let end = i + 1;
  while (end < lines.length) {
    if (blank(lines[end])) {
      let next = end + 1;
      while (next < lines.length && blank(lines[next])) next++;
      if (next < lines.length && (indent(lines[next]) > base || (item.test(lines[next]) && indent(lines[next]) === base))) { end = next; continue; }
      break;
    }
    const nextItem = item.exec(lines[end]);
    if (nextItem && nextItem[1].length < base + 2 && /\d/.test(nextItem[2]) !== ordered) break;
    if (indent(lines[end]) > base || (item.test(lines[end]) && indent(lines[end]) >= base)) { end++; continue; }
    break;
  }
  return end;
}
function list(lines: string[], depth: number): [VNode, number] {
  const base = indent(lines[0]);
  const ordered = /\d/.test(item.exec(lines[0])?.[2] ?? '');
  const entries: { lines: string[]; width: number }[] = [];
  for (const line of lines) {
    const match = item.exec(line);
    if (match && match[1].length < base + 2) {
      if (/\d/.test(match[2]) !== ordered) break;
      entries.push({ width: match[0].length, lines: [line.slice(match[0].length)] });
    } else {
      const previous = entries.at(-1);
      if (!previous) return [h('p', inline(line)), 1];
      previous.lines.push(line.slice(Math.min(indent(line), previous.width)));
    }
  }
  const used = entries.reduce((total, entry) => total + entry.lines.length, 0);
  const loose = entries.some(entry => entry.lines.slice(0, -1).some(blank));
  const start = ordered ? Number.parseInt(lines[0].trim(), 10) : 1;
  const children = entries.map(entry => {
    const task = /^\[([ xX])\] +/.exec(entry.lines[0]);
    const box = [];
    if (task) {
      entry.lines[0] = entry.lines[0].slice(task[0].length);
      const done = task[1] !== ' ';
      box.push(h('span', { class: done ? 'task-box done' : 'task-box', role: 'img', 'aria-label': done ? 'Fait' : 'À faire' }));
    }
    return h('li', task ? { class: 'task' } : null, [...box, ...blocks(entry.lines, depth + 1, !loose)]);
  });
  return [h(ordered ? 'ol' : 'ul', ordered && start !== 1 ? { start } : null, children), used];
}

function blocks(lines: string[], depth = 0, tight = false): (string | VNode)[] {
  if (depth >= 32) return [h('pre', lines.join('\n'))];
  const result: (string | VNode)[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const open = fence.exec(line);
    if (open) {
      let end = i + 1;
      while (end < lines.length && !new RegExp('^ *' + open[1][0] + '{' + open[1].length + ',}\\s*$').test(lines[end])) end++;
      const attrs = open[2] ? { 'data-language': open[2] } : null;
      result.push(h('pre', attrs, [h('code', lines.slice(i + 1, end).join('\n'))]));
      i = end + 1;
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      const level = Math.min(6, title[1].length + 2);
      result.push(h('h' + level, inline(title[2])));
      i++;
      continue;
    }
    if (rule.test(line)) { result.push(h('hr')); i++; continue; }
    if (quote.test(line)) {
      let end = i;
      while (end < lines.length && quote.test(lines[end])) end++;
      result.push(h('blockquote', blocks(lines.slice(i, end).map(text => text.replace(/^ {0,3}> ?/, '')), depth + 1)));
      i = end;
      continue;
    }
    if (tableStart(lines, i)) {
      const [rendered, end] = table(lines, i);
      result.push(rendered);
      i = end;
      continue;
    }
    if (item.test(line)) {
      const end = listEnd(lines, i);
      const [group, used] = list(lines.slice(i, end), depth);
      result.push(group);
      i += used;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !blank(lines[end]) && !starts(lines, end)) end++;
    const paragraph = inline(lines.slice(i, end).map(text => text.trim()).join('\n'));
    if (tight && !result.length) result.push(...paragraph);
    else result.push(h('p', paragraph));
    i = end;
  }
  return result;
}
export const markdown = (text: unknown) => blocks(String(text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'));
