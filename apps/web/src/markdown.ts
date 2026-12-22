// Renders the Markdown that agents write: headings, emphasis, code, lists and task boxes, quotes, tables,
// rules and links. Every piece of text is escaped before it is formatted, so no HTML written by an agent
// reaches the page, and only http(s) links become clickable. Plain text keeps its line breaks.
// Wrapped in one function: the offline preview concatenates the modules into a single script.
const markdown = (() => {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const item = /^( *)([-*+]|\d{1,9}[.)])(?: +|$)/;
  const fence = /^ *(`{3,}|~{3,})\s*([\w#+.-]*)/;
  const rule = /^ {0,3}([-*_])(?: *\1){2,} *$/;
  const heading = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
  const quote = /^ {0,3}>/;
  const divider = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
  const indent = line => /^ */.exec(line)[0].length;
  const blank = line => !line.trim();
  const tableStart = (lines, i) => lines[i].includes('|') && divider.test(lines[i + 1] || '') && lines[i + 1].includes('-');
  const starts = (lines, i) => heading.test(lines[i]) || fence.test(lines[i]) || quote.test(lines[i]) || rule.test(lines[i]) ||
    item.test(lines[i]) || tableStart(lines, i);

  function link(url, label) {
    return '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  }
  function emphasis(html) {
    return html
      .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^\w*])\*([^\s*]|[^\s*][^*\n]*?[^\s*])\*(?![\w*])/g, '$1<em>$2</em>')
      .replace(/(^|[^\w])_([^\s_]|[^\s_][^_\n]*?[^\s_])_(?!\w)/g, '$1<em>$2</em>')
      .replace(/~~(?=\S)([^\n]*?\S)~~/g, '<del>$1</del>');
  }
  function inline(raw) {
    const slots = [];
    const keep = html => '\u0000' + (slots.push(html) - 1) + '\u0000';
    let text = String(raw).replace(/\u0000/g, '');
    text = text.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (all, ticks, code) => keep('<code>' + escapeHtml(code.replace(/^ (.+) $/, '$1')) + '</code>'));
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (all, label, url) => keep(link(url, emphasis(escapeHtml(label)))));
    text = text.replace(/\bhttps?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]]/g, url => keep(link(url, escapeHtml(url))));
    const restore = html => html.replace(/\u0000(\d+)\u0000/g, (all, index) => restore(slots[Number(index)]));
    return restore(emphasis(escapeHtml(text)).replace(/\n/g, '<br>'));
  }
  function cells(line) {
    const row = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
    return row.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
  }
  function table(lines, i) {
    const head = cells(lines[i]);
    const align = cells(lines[i + 1]).map(cell => cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : '');
    const cell = (tag, text, index) => '<' + tag + (align[index] ? ' class="align-' + align[index] + '"' : '') + '>' + inline(text) + '</' + tag + '>';
    let end = i + 2;
    const rows = [];
    while (end < lines.length && !blank(lines[end]) && lines[end].includes('|')) rows.push(cells(lines[end++]));
    const html = '<div class="table-wrap"><table><thead><tr>' + head.map((text, index) => cell('th', text, index)).join('') + '</tr></thead>' +
      (rows.length ? '<tbody>' + rows.map(row => '<tr>' + head.map((x, index) => cell('td', row[index] || '', index)).join('') + '</tr>').join('') + '</tbody>' : '') +
      '</table></div>';
    return [html, end];
  }
  // A list runs while its lines are items, lines indented under an item, or blank lines followed by either.
  function listEnd(lines, i) {
    const base = indent(lines[i]);
    let end = i + 1;
    while (end < lines.length) {
      if (blank(lines[end])) {
        let next = end + 1;
        while (next < lines.length && blank(lines[next])) next++;
        if (next < lines.length && (indent(lines[next]) > base || (item.test(lines[next]) && indent(lines[next]) === base))) { end = next; continue; }
        break;
      }
      if (indent(lines[end]) > base || (item.test(lines[end]) && indent(lines[end]) >= base)) { end++; continue; }
      break;
    }
    return end;
  }
  function list(lines) {
    const base = indent(lines[0]);
    const ordered = /\d/.test(item.exec(lines[0])[2]);
    const entries = [];
    for (const line of lines) {
      const match = item.exec(line);
      if (match && match[1].length < base + 2) {
        if (/\d/.test(match[2]) !== ordered) break;
        entries.push({ width: match[0].length, lines: [line.slice(match[0].length)] });
      } else entries.at(-1).lines.push(line.slice(Math.min(indent(line), entries.at(-1).width)));
    }
    const used = entries.reduce((total, entry) => total + entry.lines.length, 0);
    const loose = entries.some(entry => entry.lines.slice(0, -1).some(blank));
    const start = ordered ? Number.parseInt(lines[0].trim(), 10) : 1;
    const html = '<' + (ordered ? 'ol' + (start !== 1 ? ' start="' + start + '"' : '') : 'ul') + '>' + entries.map(entry => {
      const task = /^\[([ xX])\] +/.exec(entry.lines[0]);
      if (task) entry.lines[0] = entry.lines[0].slice(task[0].length);
      let body = blocks(entry.lines);
      if (!loose) body = body.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
      const box = task ? '<span class="task-box' + (task[1] === ' ' ? '' : ' done') + '" role="img" aria-label="' + (task[1] === ' ' ? 'À faire' : 'Fait') + '"></span>' : '';
      return '<li' + (task ? ' class="task"' : '') + '>' + box + body + '</li>';
    }).join('') + '</' + (ordered ? 'ol' : 'ul') + '>';
    return used < lines.length ? html + list(lines.slice(used)) : html;
  }
  function blocks(lines) {
    let html = '';
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (blank(line)) { i++; continue; }
      const open = fence.exec(line);
      if (open) {
        let end = i + 1;
        while (end < lines.length && !new RegExp('^ *' + open[1][0] + '{' + open[1].length + ',}\\s*$').test(lines[end])) end++;
        const language = open[2] ? ' data-language="' + escapeHtml(open[2]) + '"' : '';
        html += '<pre' + language + '><code>' + escapeHtml(lines.slice(i + 1, end).join('\n')) + '</code></pre>';
        i = end + 1;
        continue;
      }
      const title = heading.exec(line);
      if (title) {
        const level = Math.min(6, title[1].length + 2);
        html += '<h' + level + '>' + inline(title[2]) + '</h' + level + '>';
        i++;
        continue;
      }
      if (rule.test(line)) { html += '<hr>'; i++; continue; }
      if (quote.test(line)) {
        let end = i;
        while (end < lines.length && quote.test(lines[end])) end++;
        html += '<blockquote>' + blocks(lines.slice(i, end).map(text => text.replace(/^ {0,3}> ?/, ''))) + '</blockquote>';
        i = end;
        continue;
      }
      if (tableStart(lines, i)) {
        const [rendered, end] = table(lines, i);
        html += rendered;
        i = end;
        continue;
      }
      if (item.test(line)) {
        const end = listEnd(lines, i);
        html += list(lines.slice(i, end));
        i = end;
        continue;
      }
      let end = i + 1;
      while (end < lines.length && !blank(lines[end]) && !starts(lines, end)) end++;
      html += '<p>' + inline(lines.slice(i, end).map(text => text.trim()).join('\n')) + '</p>';
      i = end;
    }
    return html;
  }
  return text => blocks(String(text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'));
})();

export { markdown };
