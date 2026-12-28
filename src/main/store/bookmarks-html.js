'use strict';
// The "Netscape bookmark file" that Chrome, Edge, Firefox, Safari, Brave and Vivaldi all read and write.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? m;
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
const encode = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function parseBookmarksHtml(html) {
  const root = []; const stack = [root]; let folder = null;
  const token = /<h3([^>]*)>([\s\S]*?)<\/h3>|<a\s([^>]*)>([\s\S]*?)<\/a>|<dl[^>]*>|<\/dl>/gi;
  const strip = (s) => decode(s.replace(/<[^>]*>/g, '')).trim();
  const date = (attrs) => { const m = /add_date="?(\d+)/i.exec(attrs); return m ? Number(m[1]) * 1000 : Date.now(); };
  for (let m; (m = token.exec(html));) {
    if (m[2] !== undefined) {
      folder = { title: strip(m[2]), added: date(m[1]), children: [] };
      stack.at(-1).push(folder);
    } else if (m[4] !== undefined) {
      const tags = /\stags="([^"]*)"/i.exec(m[3]); const href = /href="([^"]*)"/i.exec(m[3]) || /href='([^']*)'/i.exec(m[3]);
      if (href) stack.at(-1).push({ title: strip(m[4]) || decode(href[1]), url: decode(href[1]), added: date(m[3]), tags: tags ? decode(tags[1]) : '' });
    } else if (m[0][1] === '/') { if (stack.length > 1) stack.pop(); } else { stack.push(folder ? folder.children : stack.at(-1)); folder = null; }
  }
  return root;
}
function toBookmarksHtml(tree) {
  const line = (n, d) => {
    const pad = '    '.repeat(d); const at = Math.floor(n.added / 1000);
    return n.url === null
      ? `${pad}<DT><H3 ADD_DATE="${at}"${n.id === 1 ? ' PERSONAL_TOOLBAR_FOLDER="true"' : ''}>${encode(n.title)}</H3>\n${pad}<DL><p>\n${n.children.map((c) => line(c, d + 1)).join('')}${pad}</DL><p>\n`
      : `${pad}<DT><A HREF="${encode(n.url)}" ADD_DATE="${at}"${n.tags ? ` TAGS="${encode(n.tags)}"` : ''}>${encode(n.title)}</A>\n`;
  };
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${tree.map((n) => line(n, 1)).join('')}</DL><p>\n`;
}
module.exports = { parseBookmarksHtml, toBookmarksHtml };
