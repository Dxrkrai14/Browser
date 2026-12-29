# Roadmap

## Stage 1: Core browser 
Done: windows, tabs (reorder, duplicate, mute, reopen, move to a new window), address bar with local suggestions and completion, six search engines plus custom ones with shortcuts, navigation, find, zoom, print, save page, history, nested bookmarks with import and export, settings with search, light and dark, accent colour, tabs on top or down the side, new tab page, session restore, error and crash pages, permission prompts, downloads with pause and resume, per-site data clearing, Windows installer.

Known gaps in Stage 1:
- Closing a whole window doesn't trigger a page's "unsaved changes" question (closing a tab does).
- Screen sharing, USB and serial devices are refused; there is no chooser yet.
- Going Back counts as a visit in history.

## Stage 2: Privacy
Done: ad, tracker and harmful-site blocking with EasyList, EasyPrivacy, uBlock and URLhaus lists; optional and custom lists; own rules; hiding of advert spaces; per-site switches; counts and a statistics page; pop-up blocking; third-party cookie blocking; stored cookie viewer; tracking codes removed from links; HTTPS upgrades and encrypted-only mode; secure DNS; WebRTC address protection; fingerprint reduction; Global Privacy Control; private windows; clear on exit; permission defaults.

Known gaps in Stage 2:
- Rules that use procedural selectors (such as `:has-text()`) and rules that rewrite page HTML are skipped.
- Fingerprint reduction doesn't reach web workers.
- Requests from service workers are blocked only when the page they belong to can be determined.
- No element picker yet: hiding something by hand means writing a rule.

## Stage 3: Customisation
Done: themes (built in, saved, imported, exported), colours for light and dark, corners, spacing, text size, font, custom CSS, see-through frame on Windows 11, toolbar order and buttons, sidebar width, status bar, link preview, right-click menu choices, new tab colour or picture, editable shortcuts, mouse gestures, separate profiles, settings backup and restore. Automatic updates were moved up from Stage 5.

Known gaps in Stage 3:
- The see-through frame, colour picker and separate taskbar buttons for profiles have not been seen running on Windows yet.
- Bookmarks can't yet be copied from one profile to another except by export and import.

## Stage 4: Advanced
Done in 0.5.0: tab groups with names, colours and folding; pinned and locked tabs; tab search with recently closed; duplicate finder; sleeping tabs; import of bookmarks and history from Chrome, Edge, Brave, Vivaldi, Opera and Firefox.

Done in 0.6.0: password manager with saving, filling, strong password suggestions, a check for weak and reused passwords, an optional master password, and CSV import and export.

Done in 0.7.0: new tab widgets (clock, weather, to-do, notes), all off until chosen; downloads grouped by type, with an optional folder for each; bookmark tags, kept through import and export.

Done in 0.8.0: extensions from the Chrome Web Store, with permission checks and a tested list in EXTENSIONS.md. That completes Stage 4.

Known gaps:
- Passwords and cookies can't be read from other browsers, which encrypt them for themselves alone. Passwords come over through an exported CSV file.
- Passkeys are not stored by this browser. Passwords aren't checked against lists of known leaks, and don't sync between computers.
- Login fields inside closed shadow roots, and unusual forms, may not be recognised. The passwords page can copy a login by hand.
- A sleeping tab restores its address, Back list, scroll position and form fields. Web apps that keep unsaved work only in memory, without warning about it, start fresh.

## Stage 5: Polish (in progress)
Done in 0.9.0: reader view, screenshots (visible part, whole page, chosen area), split view, video pop-out, performance page, tabs by keyboard, screen reader labels, high-contrast and reduced-motion support.
Done in 0.10.0: quicker start, less memory and processor use, unused tabs sleep after 30 minutes by default and sooner when memory is short, optional sharing of processes between tabs of a site, optional head start on typed addresses.

Left: code signing (needs a certificate in the owner's name), an outside security review, and testing by hand on Windows 10 and 11.

Known gaps:
- Most of the memory in use is the Chromium engine itself. Going below that would mean a different engine, and many sites and extensions wouldn't work.
- A sleeping tab can't show notifications or finish work in the background. Sites that should are listed in Settings > Tabs, or the tab is locked.
- Split view holds two tabs and isn't remembered after a restart.
- Whole-page screenshots stop at 16,000 pixels, and pages that load as you scroll are captured only as far as they've loaded.
- The accessibility check is automatic. Nobody has yet used the browser with a screen reader.
