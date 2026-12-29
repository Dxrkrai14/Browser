# Architecture

The browser is deliberately unbranded. Windows needs a program name, so it is installed as "Browser" (`src/shared/brand.js`, `package.json`, `build/installer.nsh`).

## 1. Engine decision

| Option | For | Against |
|---|---|---|
| **Electron 45 (Chromium 156), chosen** | Current Chromium with its sandbox; tabs, sessions, downloads and permissions are controllable from code; proprietary codecs included; one language throughout; realistic for one person to maintain | Extension support is partial; no Widevine DRM; security fixes arrive after Chrome's; about 310 MB installed |
| CEF (C++) | Same engine, smaller overhead in the app layer | Far more code for the same result; its extension support is not better for this purpose |
| WebView2 | Small download; Edge keeps it updated | Microsoft controls the engine, its data collection and its features; Windows only; less control over requests |
| Fork of Chromium (what Brave, Vivaldi and Edge do) | The only route to complete Chrome Web Store compatibility | Tens of GB of source, hours per build, and merging every Chromium security release for ever. A team's job |
| Fork of Firefox | Excellent extension and privacy base | Same maintenance burden; not the Chromium ecosystem |

**What would change this decision:** if complete extension compatibility matters more than being able to maintain the browser alone, the answer is a Chromium fork. The interface (`src/ui`) and stores (`src/main/store`) are kept free of engine calls so they could be carried over.

## 2. How it works

```
main process (src/main)            owns windows, profile, storage, every decision
 ├─ shell page (src/ui/shell)      tabs, toolbar, address bar: one sandboxed page per window
 ├─ overlay page                   suggestions, prompts, find: transparent layer above the website
 └─ one WebContentsView per tab    websites and browser:// pages: each site in its own sandboxed process
```

- **Kept light.** Panels and the link bubble are opened by the shell page, so the whole interface is one process. The blocker's rules are read by the first request that needs them (or 250 ms after the window shows), never after a page has loaded unblocked. The toolbar redraws at most every 40 ms and only when something changed. Extension code is added to pages only once an extension is installed. The browser's own code is kept in compiled form in the data folder (`Compiled`). `node tests/bench/compare.js <older version>` measures any two versions against each other.
- **Sites stay in separate processes.** One process per site for all its tabs saves memory, but a busy tab then freezes the others, so it is a setting (`tabs.share`) and off.
- **Sleeping tabs.** A restored tab is only a title and a Back/Forward list until it is opened. Stage 4 suspension reuses this path (`Tab.snapshot` and `Tab.wake`).
- **Layout.** The shell measures its own space and reports it (`inset`). Side tabs and movable toolbars therefore need only page layout work, not window code.
- **Profile = one object, one folder.** `Profile` owns the engine session, database and settings. More profiles means more instances.
- **Storage.** SQLite built into Electron, with numbered migrations; JSON written by swap so a crash can't leave half a file. The only packages that ship are the blocking engine and its domain list.

## 3. Security rules

1. Every page is sandboxed, with context isolation and no Node access. The sandbox is on in tests too.
2. Websites get nothing from `bridge.js`. Internal pages get one function, and `commands.js` lists which page may call which command. The caller is identified by the engine.
3. Websites can't navigate to, open or frame `browser://` pages.
4. Permissions are refused unless the user allowed them (Electron's own default is to allow).
5. Files that can run code ask before opening. `javascript:` can't be typed or bookmarked.
6. Packaged builds verify their own code and can't be used as a general Node runtime (Electron fuses).

## 4. Extensions
The engine runs Manifest V3 extensions but lacks parts of `chrome.*`. `src/main/extensions/` adds them, and `src/preload/extension.js` puts them in extensions' pages and workers.

- The usual library for this (`electron-chrome-extensions`) was tried and rejected: it doesn't check permissions, so any extension could read every cookie. The matching store installer doesn't check signatures.
- The engine rebuilds its own `chrome.*` while running, so additions are defined as fixed properties, on both `chrome` and `browser`.
- The engine gives requests to this browser's guard and never applies extensions' rules, so `rules.js` applies them after the guard's own decisions.
- What works, what's missing and the safety rules are in [EXTENSIONS.md](EXTENSIONS.md).

## 5. Other limits

- **DRM (Netflix, Disney+, Spotify web):** needs Google's Widevine. Stock Electron doesn't include it. The route is castLabs' Electron build plus their signing service, and each streaming service can still refuse. H.264, AAC, VP9 and AV1 playback work today.
- **Security updates:** the engine is only as new as the last build. Before daily use the browser needs automatic updates and a habit of shipping each Electron security release quickly.
- **Google sign-in** rejects browsers that claim to be Chrome and aren't. `privacy/identity.js` sends the engine's real user agent to `accounts.google.com` only. Google can change this at any time; its published position is that embedded browsers may be refused.
- **Fingerprinting protection** can reduce tracking but never makes anyone anonymous.
- **Cookies and cache** can't be cleared by date range, only completely or per site.
- **Default browser:** Windows requires the user to choose it in Settings. The installer registers the browser so it is listed there.
- **Unsigned installer:** Windows SmartScreen will warn until the installer is signed with a code-signing certificate.

## 6. Blocking and privacy

- `privacy/guard.js` is the only listener on each session's requests; blocking, cookies, HTTPS and headers are decided there. If it fails, the request goes through rather than breaking the page.
- `privacy/blocker.js` holds one engine (`@ghostery/adblocker`) for all windows. Lists are compiled in a worker thread; a compiled copy ships with the app, so blocking works from the first page.
- Lists describe what *other* sites load, so an ordinary rule never stops a page you open yourself. Only the harmful-site lists do.
- Blocked scripts that pages depend on are replaced by harmless stand-ins from `browser-stub://`, whose address changes at every start so sites can't detect it.
- Websites still get no access to the browser. The preload script asks two questions (`page-start`, `page-dom`) in an isolated world the page can't reach.
- A private window is a `PrivateProfile`: in-memory database and session, sharing only settings, bookmarks and the blocking engine.
- Per-site blocking counts are browsing data: cleared with history, never recorded from private windows. Totals name no sites.
- Run `npm run lists` before a release to refresh the shipped lists.

**Licences to settle before giving the browser to anyone else:** EasyList and EasyPrivacy (GPLv3 or CC BY-SA 3.0), uBlock filters and stand-in scripts (GPLv3), URLhaus (see its page), Ghostery engine (MPL 2.0). Personal use is unaffected.

## 7. Customisation, profiles and updates

- `shared/look.js` turns appearance settings into the CSS variables defined in `ui/lib/tokens.css`. A theme can only contain looks, never behaviour. CSS from an imported file is added only after a warning, and custom CSS never reaches the Settings page, so it can always be undone.
- Shortcuts live in one table (`actions.js`); changes are stored as differences from it.
- Each profile is a separate process with its own data folder (`profiles.js`). It costs more memory than sharing one process, but no code path can mix two profiles' data.
- Updates come from this repository's GitHub releases over HTTPS and must match the published SHA-512 checksum. The checksum comes from the same place as the file, so the safety of updates rests on the GitHub account: keep two-factor authentication on. Code signing would add an independent check.
- To release: raise `version` in `package.json`, commit to `main`, then on GitHub choose Actions > Windows > Run workflow. GitHub builds it on Windows, runs every test, installs and uninstalls it, and only then publishes.

## 8. Passwords
`src/main/passwords/` holds the vault, the CSV reader and the code that connects them to pages.

- **On disk.** One file per profile, `passwords.vault`. The whole list, addresses included, is encrypted with AES-256-GCM. Its key is wrapped by Electron's safeStorage, which on Windows uses the signed-in Windows account. With a master password, the key is first wrapped using scrypt.
- **What that protects against.** Without a master password: a copied or stolen file, and other Windows accounts. Not other programs running as the same user. With one: those too, while the vault is locked. Nothing protects an unlocked vault from malware on the computer.
- **Losing access.** A new Windows account or computer can't read the file. Export first, or import again. A forgotten master password can't be recovered.
- **Matching.** A login is offered only on the same site and never on an unencrypted page if it was saved on an encrypted one. Shared hosts such as github.io count each person's address as a separate site.
- **Filling.** The page's script reports that a login field was focused by a person. The offer is drawn in the browser's own panel, which pages can't read or draw on. The password is sent only after a pick, and only to the frame it was offered for, after its address is checked again. Frames from another site get nothing. Nothing is filled on page load.
- **Saving.** What was typed is held in memory until the page moves on. If a login form is still showing, the login is assumed to have failed and nothing is asked.
- **Limits.** Private windows can fill but never save. Copied passwords are cleared from the clipboard after 30 seconds, though Windows clipboard history, if turned on, may keep its own copy.

## 9. Widgets, file types and tags
- **Widgets** (`src/main/widgets.js`) are off until chosen and never appear in private windows. Notes and the to-do list are stored, unencrypted, in the profile's database. To-do changes are sent one at a time, so two open new tabs can't overwrite each other. Notes are saved as one text: if two tabs edit them at the same moment, the last one wins.
- **Weather** comes from Open-Meteo (free for non-commercial use, data under CC BY 4.0, so its link must stay beside the report). Requests go out only with the widget on and a place chosen, carry a position rounded to about a kilometre and no cookies, and happen at most every half hour.
- **File types** (`src/shared/file-kinds.js`) go by the name's last ending, so `invoice.pdf.exe` counts as a program.
- **Tags** are stored on each bookmark in small letters, and written to the `TAGS` attribute that Firefox uses in exported files. `#tag` in the address bar or bookmark search finds that tag alone.

## 10. Page tools
- **Reader view** runs Mozilla's Readability in a separate script world, so the page can't tamper with it. The result is still a website's text, so `reader.js` rebuilds it from a short list of harmless elements and drops every other element and attribute. That page's security policy allows pictures from the web but no scripts except its own, and its pictures are fetched without cookies.
- **Whole-page screenshots** use the engine's debugging interface for a moment, then let go of it.
- **Split view** shows two tab views in one window. The tab that has focus is the active one, so every command acts on it.
