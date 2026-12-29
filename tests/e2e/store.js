'use strict';
// Installs real extensions from the real Chrome Web Store and reports what each one does here. It depends on other
// people's servers, so it informs and never fails a release. The findings are kept in docs/EXTENSIONS.md.
const { app } = require('electron'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); process.env.BROWSER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-store-')); const running = require('../../src/main/index.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); async function until(fn, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await wait(250); } return null; } const quick = (p, ms = 60000) => Promise.race([p, wait(ms).then(() => { throw new Error('took too long'); })]);
const text = (n) => `(document.body.innerText||'').replace(/\\s+/g,' ').slice(0,${n})`;
const LIST = [
  ['Return YouTube Dislike', 'gebbhagfogifgggkldgodflihgfeippi', 'https://www.youtube.com/watch?v=jNQXAC9IVRw', `(()=>{const all=[...document.querySelectorAll('dislike-button-view-model,#segmented-dislike-button,#top-level-buttons-computed')];return JSON.stringify({page:document.title,buttons:all.map(b=>[b.localName,b.offsetWidth,b.textContent.replace(/\\s+/g,' ').trim().slice(0,60)]),tip:document.querySelector('#ryd-dislike-tooltip,.ryd-tooltip')?.textContent.replace(/\\s+/g,' ').trim().slice(0,60),bar:!!document.querySelector('#return-youtube-dislike-bar-container,.ryd-tooltip')})})()`],
  ['RoPro', 'adbacgifemdbhdkfppmeilbgppmhaobf', 'https://www.roblox.com/games/920587237/Adopt-Me', `JSON.stringify({page:document.title,signs:[...new Set([...document.querySelectorAll('[class*=ropro i],[id*=ropro i],[src*="${'adbacgifemdbhdkfppmeilbgppmhaobf'}"]')].map(e=>e.id||String(e.className).slice(0,40)))].slice(0,12),n:document.querySelectorAll('[class*=ropro i],[id*=ropro i]').length})`],
  ['BTRoblox', 'hbkpclpemjeibhioopcebchdmohaieln', 'https://www.roblox.com/games/920587237/Adopt-Me', `JSON.stringify({page:document.title,n:document.querySelectorAll('[class*=btr i],[id*=btr i]').length})`],
  ['Dark Reader', 'eimadpbcbfnmbkopoojfekhnkhdbieeh', 'https://en.wikipedia.org/wiki/Harbour', `JSON.stringify({mode:document.documentElement.getAttribute('data-darkreader-mode'),back:getComputedStyle(document.body).backgroundColor})`],
  ['SponsorBlock', 'mnjggcdmjocbbbhaepdhchncahnbgone', 'https://www.youtube.com/watch?v=jNQXAC9IVRw', `JSON.stringify({page:document.title,n:document.querySelectorAll('[class*=sponsorSkip i],[id*=sponsorblock i],#previewbar').length})`],
  ['uBlock Origin Lite', 'ddkjiahejlhfcafbddmgiahcphecmpfh', 'https://example.com/', `document.title`],
  ['Bitwarden', 'nngceckbapebfimnlniiiahkandclblb', 'https://example.com/', `document.title`],
];
app.whenReady().then(async () => {
  const b = await until(() => running.browser); const w = await until(() => b.windows[0]); await w.ready; const X = b.extensions; X.ask = async (_w, d) => { console.log(`     asks: ${d.words.join('; ') || 'nothing'}${d.lacking?.length ? `. Not here: ${d.lacking.join(', ')}` : ''}`); return true; };
  // The store's own page, where its greyed-out button should be replaced; then a volume booster chosen by a person.
  try {
    console.log('\nThe store page'); const t = w.addTab({ url: 'https://chromewebstore.google.com/search/Volume%20Booster%20Smax' }); const js = (c) => quick(t.wc.executeJavaScript(c), 9000); await until(() => !t.loading && t.wc.getURL().startsWith('http')); await wait(5000);
    const links = await js('[...new Map([...document.querySelectorAll("a[href*=\\/detail\\/]")].map(a=>[a.href,(a.closest("[class]")?.parentElement?.innerText||"").replace(/\\s+/g," ").slice(0,70)])).entries()]'); console.log(`     found: ${JSON.stringify(links.slice(0, 5))}`);
    const smax = links.find(([h, n]) => /smax/i.test(h + n))?.[0]; if (smax) { t.load(smax); await wait(1500); await until(() => !t.loading); await wait(5000); }
    console.log(`     ours: ${await js('(()=>{const b=document.querySelector("#add-to-this-browser");const r=b?.getBoundingClientRect();return b?JSON.stringify([b.textContent,r.x,r.y,r.width,r.height,getComputedStyle(b).backgroundColor]):"missing"})()')}`);
    console.log(`     buttons: ${await js('JSON.stringify([...document.querySelectorAll("button,a[href*=chrome]")].filter(b=>b.getBoundingClientRect().top<500).map(b=>[b.localName,b.disabled,b.textContent.trim().slice(0,40),b.href||"",b.offsetWidth]))')}`);
    console.log(`     banner: ${await js('(()=>{const e=[...document.querySelectorAll("*")].filter(x=>/^switch to chrome/i.test((x.textContent||"").trim())).at(-1);let p=e;const out=[];for(let i=0;i<5&&p;i++,p=p.parentElement)out.push(p.cloneNode(false).outerHTML.slice(0,220));return out.join(" < ")})()')}`);
    const smaxId = /[a-p]{32}/.exec(smax || '')?.[0]; if (smaxId) LIST.unshift(['Volume Booster Smax', smaxId, 'https://www.youtube.com/watch?v=jNQXAC9IVRw', 'document.title']); t.close();
  } catch (e) { console.log(`     not checked: ${e.message}`); }
  for (const [name, id, url, look] of LIST) {
    console.log(`\n${name}`); try {
      await quick(X.install(w, id)); const e = X.get(id); console.log(`     version ${e.version}, running: ${X.on(id)}, permissions: ${[...(e.manifest.permissions || [])].join(' ')} | optional: ${(e.manifest.optional_permissions || []).join(' ')} | sites: ${[...(e.manifest.host_permissions || [])].slice(0, 8).join(' ')}`); if (/Smax/.test(name)) for (const f of fs.readdirSync(e.dir, { recursive: true }).filter((x) => /\.(js|json|html)$/.test(x) && !/_locales|_metadata/.test(x))) console.log(`     file ${f}: ${fs.readFileSync(path.join(e.dir, f), 'utf8').replace(/\s+/g, ' ').slice(0, 1800)}`);
      for (const r of e.manifest.declarative_net_request?.rule_resources || []) { const all = JSON.parse(fs.readFileSync(path.join(e.dir, r.path))); console.log(`     blocking rules ${r.id}: ${all.length}, such as ${JSON.stringify(all.slice(0, 2)).slice(0, 700)}`); if (all.length > 50) break; }
      await wait(3000); const t = w.addTab({ url }); await until(() => !t.loading && t.wc.getURL().startsWith('http')); await wait(9000); console.log(`     page: ${await quick(t.wc.executeJavaScript(look), 9000)}`);
      if (X.api.action(id).on) { X.press(w, id, null); const p = X.popup; const seen = p && await until(async () => { await wait(2500); const s = await p.wc.executeJavaScript(text(160)); return s.trim().length > 3 && !/^loading, please wait/i.test(s.trim()) && s; }, 12000) || `STUCK: ${await p.wc.executeJavaScript(text(300)).catch((e) => e.message)}`; console.log(`     button: ${p ? `opens ${p.closed ? 'and closes itself' : JSON.stringify(p.view.getBounds())} ${seen || '(no words)'}` : 'acts without a popup'}`); X.popup?.close(); }
      const own = X.rules.all.get(id); if (own) console.log(`     rules it made: ${own.dynamic.length} kept, ${own.session.length} for now ${JSON.stringify([...own.dynamic, ...own.session].slice(0, 3)).slice(0, 900)}`);
      console.log(`     problems: ${(X.errors.get(id) || []).map((m) => m.slice(0, 260)).join(' || ') || 'none reported'}`); console.log(`     tabs it opened: ${w.tabs.filter((x) => x !== t && !x.url.startsWith('browser:')).map((x) => x.url.slice(0, 90)).join(' ') || 'none'}`);
      for (const x of [...w.tabs]) if (!x.url.startsWith('browser:')) x.close(); await wait(400); await X.remove(id);
    } catch (e) { console.log(`     not checked: ${e.message}`); if (X.get(id)) await X.remove(id).catch(() => {}); }
  }
  process.exit(0);
}).catch((e) => { console.error(e); process.exit(0); });
