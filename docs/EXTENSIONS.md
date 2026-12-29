# Extensions: what works here

Last tested on 29 December 2026 with version 0.11.0, on Windows, installed from the Chrome Web Store by `tests/e2e/store.js`. That check runs with every build, so the build log holds newer results. "Works" means what's described was seen happening, without signing in to anything.

| Extension | Result | What was seen |
|---|---|---|
| Return YouTube Dislike 4.1.7 | Works | Real dislike counts on a real video, popup. Voting and paid logins not tested |
| RoPro 1.7.3 | Works signed out | Adds its features to Roblox game pages, options page opens. Signed-in features (trading, playtime, profiles) not tested |
| BTRoblox 3.7.1 | Works signed out | Changes Roblox game pages. Signed-in features not tested |
| Dark Reader 4.9.138 | Works | Pages turn dark. Its list of fonts is missing |
| SponsorBlock 6.1.6 | Loads | Adds its controls and popup. Skipping not tested |
| uBlock Origin Lite 2026.1228 | Loads | Popup works and its rules are in use. Custom scripts don't work. The built-in blocker already does this job |
| Bitwarden 2026.11.2 | Partly | Starts and shows its welcome page. Signing in and filling not tested; side panel missing |
| Volume Booster Smax 2.0.3 | Loads | Installs from the store page's own button, slider opens. It changes only the first video on a page |

## What extensions can use
Pages and page scripts, storage, tabs, windows, scripting, alarms, cookies, right-click menus, toolbar buttons, popups, notifications, downloads, shortcuts, page-load events, sign-in windows, offscreen pages, the sound and picture of a tab (`tabCapture`) and their own request rules (`declarativeNetRequest`).

## What's missing
Side panels, talking to other programs, watching requests (`webRequest`), history, bookmarks, tab groups, proxy settings, debugging tools, recording the screen, user scripts and Google-account sign-in. The browser lists these before installing. Extensions don't run in private windows. `activeTab` gives access to the page's address and picture, but not to running scripts there, so some small click-to-run tools won't work.

## How they're kept in check
- A package must carry a valid signature from the key its id is made from. Downloads come over HTTPS from Google's update service. The store's own extra signature isn't checked separately.
- Every feature this browser adds checks the extension's permissions in the main process, and identifies the extension by what the engine says about the sender.
- Extensions can't open or read `browser://` pages, including saved passwords. They can see a password once it's filled into a site they have access to, as in any browser.
- An extension can capture a tab only after its button, menu item or shortcut is used there, and only until the tab moves to another site. It gets a ticket that works once, in its own pages. The tab's own sound stops while it's captured.
- On the Chrome Web Store, the greyed-out button is replaced by a working one. The page can't press it, and the question about what the extension may do still comes first.
- An update that asks for more access waits until it's agreed to.
