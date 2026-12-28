'use strict';
// Offers the freshly built installer as a much newer version, to test updating an installed copy.
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const file = path.resolve(process.argv[2]); const size = fs.statSync(file).size; const sha = crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
http.createServer((q, r) => { console.log(q.method, q.url); if (q.url.startsWith('/latest.yml')) r.end(`version: 99.0.0\nfiles:\n  - url: Setup.exe\n    sha512: ${sha}\n    size: ${size}\npath: Setup.exe\nsha512: ${sha}\nreleaseDate: '2026-12-28T00:00:00.000Z'\n`); else if (/^\/Setup\.exe(\?|$)/.test(q.url)) { r.setHeader('content-length', size); fs.createReadStream(file).pipe(r); } else { r.statusCode = 404; r.end(); } }).listen(8799, '127.0.0.1');
