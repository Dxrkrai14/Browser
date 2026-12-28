'use strict';
// Filter lists the browser knows about. `kind` decides how a blocked request is counted.
const UBO = 'https://raw.githubusercontent.com/uBlockOrigin/uAssetsCDN/main';
const LISTS = [
  { id: 'easylist', title: 'EasyList', about: 'Adverts on most websites', url: `${UBO}/thirdparties/easylist.txt`, kind: 'ad', on: true },
  { id: 'easyprivacy', title: 'EasyPrivacy', about: 'Trackers and analytics', url: `${UBO}/thirdparties/easyprivacy.txt`, kind: 'tracker', on: true },
  { id: 'ubo', title: 'uBlock filters: Ads', about: 'Stubborn adverts, including video sites', url: `${UBO}/filters/filters.min.txt`, kind: 'ad', on: true },
  { id: 'ubo-privacy', title: 'uBlock filters: Privacy', about: 'More trackers', url: `${UBO}/filters/privacy.min.txt`, kind: 'tracker', on: true },
  { id: 'ubo-badware', title: 'uBlock filters: Harmful sites', about: 'Malware, scams and phishing', url: `${UBO}/filters/badware.min.txt`, kind: 'threat', on: true },
  { id: 'urlhaus', title: 'URLhaus', about: 'Sites currently spreading malware', url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/thirdparties/urlhaus-filter/urlhaus-filter-online.txt', kind: 'threat', on: true, hours: 12 },
  { id: 'ubo-quick', title: 'uBlock filters: Quick fixes', about: 'Urgent corrections', url: `${UBO}/filters/quick-fixes.min.txt`, kind: 'ad', on: true, hours: 12 },
  { id: 'ubo-unbreak', title: 'uBlock filters: Unbreak', about: 'Keeps websites working while blocking', url: `${UBO}/filters/unbreak.min.txt`, kind: 'ad', on: true },
  { id: 'cookies', title: 'EasyList: Cookie notices', about: 'Hides cookie banners. Some sites may misbehave', url: `${UBO}/thirdparties/easylist-cookies.txt`, kind: 'ad', on: false },
  { id: 'annoyances', title: 'EasyList: Annoyances', about: 'Newsletter pop-ups and similar clutter', url: `${UBO}/thirdparties/easylist-annoyances.txt`, kind: 'ad', on: false },
];
// Tracking codes that carry no meaning for the page itself.
const CLEAN_LINKS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid', 'twclid', 'ttclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'vero_id', 'oly_anon_id', 'oly_enc_id']
  .map((p) => `*$removeparam=${p}`).join('\n');
module.exports = { LISTS, CLEAN_LINKS };
