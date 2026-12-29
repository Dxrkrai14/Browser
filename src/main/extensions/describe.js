'use strict';
// What an extension will be able to do, in words, and which of the things it asks for this browser doesn't have.
const { parse, covers } = require('./match');
const isHost = (p) => p === '<all_urls>' || !!parse(p);
const WORDS = { declarativeNetRequest: 'Block or change requests pages make', declarativeNetRequestWithHostAccess: 'Block or change requests pages make',  tabs: 'See the address and title of every open tab', webNavigation: 'See which pages you open', cookies: 'Read and change cookies, which keep you signed in, on the sites above', downloads: 'Download files', notifications: 'Show notifications', tabCapture: 'Hear and record a tab after you click its button there', geolocation: 'Know where you are', clipboardRead: 'Read what you copy', management: 'See your other extensions, and turn them on or off', identity: 'Open sign-in pages for its own service', idle: 'Know when you’re away from the computer' };
// webRequest: the engine hands every request to the browser's guard, so extensions' listeners never hear of it.
const MISSING = { webRequest: 'watching what pages request', nativeMessaging: 'talking to other programs', sidePanel: 'side panels', debugger: 'debugging tools', proxy: 'proxy settings', history: 'your browsing history', bookmarks: 'your bookmarks', tabGroups: 'tab groups', desktopCapture: 'recording the screen', pageCapture: 'saving pages', userScripts: 'running your own scripts', webRequestBlocking: 'blocking requests', declarativeContent: 'page rules', readingList: 'the reading list', sessions: 'recently closed tabs', topSites: 'most visited sites', search: 'the search engine', browsingData: 'clearing browsing data', contentSettings: 'site settings', privacy: 'privacy settings', ttsEngine: 'speech', gcm: 'push messages' };

const split = (m) => { const all = [...(m.permissions || []), ...(m.host_permissions || [])].filter((p) => typeof p === 'string'); return { names: [...new Set(all.filter((p) => !isHost(p)))], hosts: [...new Set(all.filter(isHost))] }; };
/** Every site it can run on, whether by permission or by a script that's always added there. */
const sites = (m) => [...new Set([...split(m).hosts, ...(m.content_scripts || []).flatMap((c) => (Array.isArray(c.matches) ? c.matches : []))])];
function siteWords(hosts) {
  if (hosts.some((p) => p === '<all_urls>' || parse(p)?.host === '*' || /^\*\.[^.]+$/.test(parse(p)?.host || ''))) return ['Read and change everything on every site you visit, including what you type'];
  const names = [...new Set(hosts.map((p) => parse(p)?.host.replace(/^\*\./, '').replace(/^www\./, '')).filter(Boolean))].sort(); const short = names.filter((n) => !names.some((o) => o !== n && n.endsWith(`.${o}`)));
  return short.length ? [`Read and change what you see and type on ${short.length > 6 ? `${short.slice(0, 5).join(', ')} and ${short.length - 5} other sites` : short.join(', ').replace(/, ([^,]*)$/, ' and $1')}`] : [];
}
const describe = (m) => { const { names } = split(m); return [...siteWords(sites(m)), ...new Set(names.map((n) => WORDS[n]).filter(Boolean))]; };
/** Things it asks for that don't exist here. `needed` ones are more than optional extras. */
const lacking = (m) => { const { names } = split(m); const out = names.filter((n) => MISSING[n]).map((n) => MISSING[n]); if (m.oauth2) out.push('signing in with a Google account'); if (m.side_panel && !names.includes('sidePanel')) out.push(MISSING.sidePanel); if (m.chrome_url_overrides) out.push('replacing the new tab page'); return [...new Set(out)]; };
/** Whether a new version wants more than was agreed to. */
function wantsMore(old, now) { const a = split(old), b = split(now); const had = sites(old); return b.names.some((n) => !a.names.includes(n) && (WORDS[n] || MISSING[n])) || sites(now).some((h) => !had.some((o) => covers(o, h))); }
module.exports = { describe, lacking, wantsMore, split, sites, siteWords, isHost, WORDS };
