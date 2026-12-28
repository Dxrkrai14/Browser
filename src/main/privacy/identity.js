'use strict';
// Every site is told the browser is Chrome of the same engine version, for compatibility and so it
// doesn't stand out. Google's sign-in page refuses browsers that claim to be Chrome and aren't, but it
// accepts one that says what it is. So that page, and only that page, is told the truth: the engine's
// own user agent, which names Electron. Nothing is imitated or hidden to get past the check.
const HOSTS = new Set(['accounts.google.com']); let trueAgent = '';
const setTrueUserAgent = (ua) => { trueAgent = ua; };
const wantsTruth = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && HOSTS.has(u.hostname); } catch { return false; } };
module.exports = { setTrueUserAgent, wantsTruth, trueUserAgent: () => trueAgent };
