'use strict';
// Content helpers: HTML sanitising (allow-list) and plain-text / Markdown import.

const ALLOWED = ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'div', 'span', 'blockquote'];
const ALLOWED_SET = new Set(ALLOWED);

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Keeps only allow-listed tags and drops every attribute, so scripts, event
// handlers and links cannot survive a save.
function sanitizeHtml(input) {
  let s = String(input == null ? '' : input);
  s = s.replace(/<(script|style|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (m, name) => {
    name = name.toLowerCase();
    if (!ALLOWED_SET.has(name)) return '';
    if (m.startsWith('</')) return `</${name}>`;
    return name === 'br' ? '<br>' : `<${name}>`;
  });
  // Any '<' that is not part of a clean allow-listed tag becomes text.
  const clean = new RegExp(`<(?!/?(?:${ALLOWED.join('|')})>)`, 'g');
  return s.replace(clean, '&lt;');
}

function inline(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>');
}

function textToHtml(text) {
  const blocks = String(text).replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return blocks
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => `<p>${escapeHtml(b).replace(/\n/g, '<br>')}</p>`)
    .join('') || '<p><br></p>';
}

// Small Markdown subset: #, ##, ### headings, - / * bullets, 1. lists,
// **bold**, *italic*, paragraphs. Anything else is shown as plain text.
function markdownToHtml(md) {
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol'
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) {
      flushPara();
      closeList();
    } else if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
      flushPara();
      closeList();
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    } else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) {
      flushPara();
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) {
      flushPara();
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else {
      closeList();
      para.push(line);
    }
  }
  flushPara();
  closeList();
  return out.join('') || '<p><br></p>';
}

module.exports = { sanitizeHtml, textToHtml, markdownToHtml, escapeHtml };
