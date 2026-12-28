'use strict';
// When a page can't load, the engine leaves an empty document at the failed address. We draw the
// explanation into that document, so the address, Back and Reload all keep working normally.
const { searchUrl, isPrivateHost } = require('./address');

function explain(code, name, url, { engine, terms, guessed, threat, needsHttp, dns }) {
  let u; try { u = new URL(url); } catch { u = { host: url, hostname: url, protocol: '' }; }
  const host = u.host || 'this file'; const links = [];
  const search = () => { if (guessed && terms) links.push({ text: `Search for “${terms}”`, href: searchUrl(engine, terms) }); };
  const http = () => { if (guessed && u.protocol === 'https:' && !isPrivateHost(u.hostname)) links.push({ text: 'Try the unencrypted version', href: url.replace(/^https:/, 'http:') }); };
  let title, body;
  if (threat) { title = `${host} was blocked`; body = 'This site is on a list of places that spread malware or scams. If you’re sure it’s safe, choose “Harmful” in the address bar to open it anyway.'; }
  else if (needsHttp) { title = `${needsHttp.host} has no secure version`; body = 'You’ve chosen to open encrypted pages only. Anything you send to this site could be read by others on the network. To open it anyway, choose “No encryption” in the address bar.'; }
  else if (code === -105 || code === -137) { title = `Can’t find ${host}`; body = 'No site answers to that name. Check the spelling.' + (dns ? ' It could also mean the secure DNS service chosen in Settings can’t be reached.' : ''); search(); }
  else if (code === -106) { title = 'You’re offline'; body = 'Check your network cable or Wi-Fi, then try again.'; }
  else if (code === -102 || code === -109) { title = `${host} refused the connection`; body = 'The site may be down, or it may not run a web server at this address.'; http(); }
  else if (code === -118 || code === -7) { title = `${host} took too long to answer`; body = 'It may be overloaded or temporarily down.'; http(); }
  else if (code <= -200 && code > -300) { title = `The connection to ${host} isn’t private`; body = 'The site’s security certificate can’t be trusted, so someone could be reading or changing what you send. If this is your own device or server, choose “Not private” in the address bar to continue anyway.'; }
  else if (code === -107 || code === -113) { title = `${host} can’t make a secure connection`; body = 'The site uses encryption settings this browser doesn’t accept.'; http(); }
  else if (code === -310) { title = `${host} keeps redirecting`; body = 'The site sent the browser in a circle. Clearing its cookies often fixes this: choose the icon at the start of the address bar.'; }
  else if (code === -6) { title = 'File not found'; body = 'It may have been moved, renamed or deleted.'; }
  else { title = `${host} didn’t load`; body = 'Something interrupted the connection.'; http(); }
  return { title, body, links, code: name || String(code) };
}

/** Runs inside the failed page. */
function draw({ title, body, links, code }) {
  const el = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
  document.title = title;
  const css = new CSSStyleSheet();
  css.replaceSync(`:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;align-items:center;font:16px/1.55 "Segoe UI",system-ui,sans-serif;background:light-dark(#FFFFFF,#242424);color:light-dark(#1B1B1B,#EDEDED)}
main{max-width:34rem;padding:2rem;margin-left:max(1rem,14vw)}h1{font-size:1.75rem;line-height:1.2;font-weight:600;margin:0 0 .75rem;overflow-wrap:anywhere}p{margin:0 0 1.5rem}
button,a{font:inherit;font-weight:500;display:inline-block;margin:0 .5rem .5rem 0;padding:.5rem 1rem;border-radius:8px;border:1px solid light-dark(#D4D4D4,#4A4A4A);cursor:pointer;text-decoration:none;color:inherit;background:none}
button{background:light-dark(#1F1F1F,#EDEDED);color:light-dark(#fff,#1B1B1B)}button:focus-visible,a:focus-visible{outline:2px solid light-dark(#777,#999);outline-offset:2px}small{display:block;margin-top:1.5rem;color:light-dark(#6B6B6B,#A0A0A0)}`);
  document.adoptedStyleSheets = [css];
  const main = el('main'); const again = el('button', 'Try again'); again.onclick = () => location.reload();
  main.append(el('h1', title), el('p', body), again);
  for (const l of links) { const a = el('a', l.text); a.href = l.href; main.append(a); }
  main.append(el('small', code)); document.body.replaceChildren(main);
}
const script = (info) => `(${draw})(${JSON.stringify(info)})`;
module.exports = { explain, script };
