'use strict';
// Convert between what people paste (plain text or Markdown) and Confluence storage format,
// so the browser audit sees exactly what the Forge app sees on a real page.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isRule = (l) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);
const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** Plain text / Markdown → storage HTML. HTML input is passed through. */
function toStorage(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  if (/^\s*</.test(src)) return src;
  const out = [];
  const lines = src.split('\n');
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*```\s*(.*)$/);
    if (fence) {
      flush();
      const body = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      const title = fence[1].trim();
      out.push(
        `<ac:structured-macro ac:name="code">${title ? `<ac:parameter ac:name="title">${esc(title)}</ac:parameter>` : ''}<ac:plain-text-body><![CDATA[${body.join('\n')}]]></ac:plain-text-body></ac:structured-macro>`
      );
      continue;
    }
    if (isRow(line) && i + 1 < lines.length && isRule(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
      i--;
      out.push(
        `<table><tbody><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      );
      continue;
    }
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) {
      flush();
      out.push(`<h${Math.min(6, h[1].length + 1)}>${inline(h[2])}</h${Math.min(6, h[1].length + 1)}>`);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flush();
      out.push(`<p>${inline(bullet[1])}</p>`);
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.join('\n');
}

const decode = (s) =>
  String(s)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/** Storage HTML → readable Markdown, used to show the demo reports in the editor. */
function toText(html) {
  let s = String(html);
  s = s.replace(
    /<ac:structured-macro ac:name="(?:code|noformat)">(?:<ac:parameter ac:name="title">([^<]*)<\/ac:parameter>)?(?:<ac:parameter[^>]*>[^<]*<\/ac:parameter>)*<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body><\/ac:structured-macro>/g,
    (_m, title, body) => `\n\n\`\`\`${title ? ' ' + decode(title) : ''}\n${body}\n\`\`\`\n\n`
  );
  s = s.replace(/<table>[\s\S]*?<\/table>/g, (t) => {
    const rows = [...t.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => decode(c[1])));
    if (!rows.length) return '';
    const [head, ...body] = rows;
    return `\n\n| ${head.join(' | ')} |\n| ${head.map(() => '---').join(' | ')} |\n${body.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n\n`;
  });
  s = s.replace(/<h(\d)>([\s\S]*?)<\/h\1>/g, (_m, n, t) => `\n\n${'#'.repeat(Math.max(1, Number(n) - 1))} ${decode(t)}\n\n`);
  s = s.replace(/<li>([\s\S]*?)<\/li>/g, (_m, t) => `\n- ${decode(t).replace(/\s+/g, ' ')}`);
  s = s.replace(/<p>([\s\S]*?)<\/p>/g, (_m, t) => `\n\n${decode(t.replace(/<strong>([\s\S]*?)<\/strong>/g, '**$1**').replace(/<code>([\s\S]*?)<\/code>/g, '`$1`'))}\n\n`);
  // Keep the bold and code markers that decode() would strip.
  s = s
    .split(/(```[\s\S]*?```)/)
    .map((part, i) => (i % 2 ? part : part.replace(/<(?!\/?(?:strong|code))[^>]+>/g, '')))
    .join('');
  return s.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

module.exports = { toStorage, toText };
