'use strict';
const { WebContentsView } = require('electron');
/** The little window under an extension's button. It's sized by its own page and closes when it loses focus, as in Chrome. */
class Popup {
  constructor(window, session, url, anchor, onClose) {
    this.window = window; this.anchor = anchor; this.onClose = onClose; const box = window.win.getContentBounds();
    this.view = new WebContentsView({ webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, enablePreferredSizeMode: true, spellcheck: false } }); const { wc } = this; this.view.setBackgroundColor('#FFFFFF'); this.view.setBorderRadius(8);
    this.view.setBounds({ x: box.width, y: 0, width: 25, height: 25 }); window.win.contentView.addChildView(this.view); this.size = { width: 25, height: 25 };
    wc.on('preferred-size-changed', (_e, s) => { this.size = { width: Math.max(25, Math.min(800, s.width)), height: Math.max(25, Math.min(600, s.height)) }; this.place(); });
    wc.on('blur', () => setTimeout(() => { if (!this.closed && !wc.isDestroyed() && !wc.isFocused() && !wc.isDevToolsOpened()) this.close(); }, 120)); wc.on('destroyed', () => this.close());
    wc.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.close(); } else window.browser.actions.handleReserved(e, i, window); });
    const out = (to) => { if (/^(https?|chrome-extension):/.test(to)) window.addTab({ url: to, after: window.active }); }; wc.setWindowOpenHandler((d) => { out(d.url); setImmediate(() => this.close()); return { action: 'deny' }; }); wc.on('will-navigate', (e) => { if (new URL(e.url).origin !== new URL(url).origin) { e.preventDefault(); out(e.url); this.close(); } });
    wc.loadURL(url).then(() => { if (!this.closed) { this.place(); wc.focus(); } }, () => this.close()); window.win.once('resize', this.away = () => this.close());
  }
  get wc() { return this.view.webContents; }
  place() { if (this.closed || this.window.closed) return; const b = this.window.win.getContentBounds(); const width = Math.min(this.size.width, b.width - 8), height = Math.min(this.size.height, b.height - this.anchor.y - 4); this.view.setBounds({ x: Math.round(Math.max(4, Math.min(this.anchor.x - width, b.width - width - 4))), y: Math.round(this.anchor.y), width, height }); }
  close() { if (this.closed) return; this.closed = true; const { win } = this.window; if (!win.isDestroyed()) { win.off('resize', this.away); win.contentView.removeChildView(this.view); } if (this.wc && !this.wc.isDestroyed()) this.wc.close(); this.onClose?.(); }
}
module.exports = { Popup };
