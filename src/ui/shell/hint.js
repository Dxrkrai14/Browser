import { $, h } from '/lib/dom.js';
const link = $('#link');
window.browser.on('link', (url) => {
  const m = /^(https?:\/\/)([^/?#]+)(.*)$/s.exec(url); link.replaceChildren(...(m ? [m[1], h('b', {}, m[2]), m[3]] : [url]));
  link.style.maxWidth = 'none'; const r = link.getBoundingClientRect(); link.style.maxWidth = ''; window.browser.run('link.size', { width: r.width, height: r.height });
});
link.addEventListener('pointerenter', () => window.browser.run('link.hide')); // never in the way of what's underneath
