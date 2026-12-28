'use strict';
// Site icons are fetched once with the profile's own session and stored as small data URLs, so
// opening history or bookmarks never contacts the sites listed there.
const MAX = 96 * 1024;
class Favicons {
  constructor(db, ses) {
    this.ses = ses;
    this.read = db.prepare('SELECT data, at FROM favicons WHERE origin=?');
    this.write = db.prepare('INSERT INTO favicons(origin,data,at) VALUES(?,?,?) ON CONFLICT(origin) DO UPDATE SET data=excluded.data, at=excluded.at');
  }
  get(url) { try { return this.read.get(new URL(url).origin)?.data || this.parent?.get(url) || ''; } catch { return ''; } }
  async load(pageUrl, iconUrls) {
    const usable = iconUrls.filter((u) => /^(https?|data):/.test(u));
    if (!usable.length || !/^https?:/.test(pageUrl)) return '';
    const pick = usable.find((u) => /\.svg(\?|$)/i.test(u)) || usable.find((u) => /32|48|64|96/.test(u)) || usable[0];
    let data = '';
    if (pick.startsWith('data:image/')) data = pick.length <= MAX ? pick : '';
    else {
      try {
        const res = await this.ses.fetch(pick, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
        const type = (res.headers.get('content-type') || '').split(';')[0].trim();
        const body = Buffer.from(await res.arrayBuffer());
        if (res.ok && body.length && body.length <= MAX && (type.startsWith('image/') || (!type.startsWith('text/') && /\.ico$/i.test(new URL(pick).pathname)))) {
          data = `data:${type.startsWith('image/') ? type : 'image/x-icon'};base64,${body.toString('base64')}`;
        }
      } catch { /* a missing icon is not an error worth showing */ }
    }
    if (data) { try { this.write.run(new URL(pageUrl).origin, data, Date.now()); } catch { /* closing */ } }
    return data;
  }
}
module.exports = { Favicons };
