# firefox-tab-tagger

A Firefox extension that adds HTTP headers to the requests of **a single tab**, picked from a list of profiles shared across all tabs. It can also add global headers: a **unique ID for every request**, the **page the request came from**, and the current **test phase**.

It is built for security testing with **Burp Suite**: each user or session sends a different header (e.g. `y-user: user01` / `y-user: user02`), and the Burp extension **Request Highlighter** (BApp Store) colors the requests in the Proxy history based on that header. Unlike the session cookie, the header does not change when the session is renewed, so the coloring stays stable.

Every request becomes self-describing: whoever analyzes the traffic later — a person or an AI tool reading the proxy history — can tell right away who made it, during which action, from which page and in which order, without reconstructing sessions from cookies.

Example request from a tab with profile `user01` and phase `change-password`:

```
GET /api/v1/profile HTTP/2
Host: target.com
y-user: user01
y-req: 2026-12-02-000123
y-step: change-password
y-page: /account/settings
```

> **Firefox only.** It relies on Firefox-specific APIs (blocking `webRequest`, `sessions`), so it does not work in Chromium-based browsers, including Burp's embedded browser.

## Features

**Per tab**
- **Shared profiles**: each profile has a label, a color (built-in picker with hue, saturation, lightness and hex, plus Burp's highlight colors), one or more headers, the **domains** it tags and an optional blacklist.
- **Domains per profile**: a profile only tags requests to its own domains (subdomains included); `.*` means every domain. A profile needs at least one domain, and tabs without a profile are never tagged.
- **Per-tab selection**, independent of Firefox containers. In split view: right-click the page → *Headers for this tab*, so each side can use a different profile.
- **Phase** (`y-step`): a free-form label per tab, e.g. `login`, `idor-order-55`, set from the overlay, the popup or <kbd>Alt+Shift+S</kbd>. It splits the traffic by action, which also helps when writing the report.
- **On-page overlay**: a semi-transparent box showing the active profile, headers and phase. Drag it by its title bar (the position is remembered), shrink it to a label in the bottom-left corner with «–» and click to restore, click the title to show/hide details, click the phase to edit it.
- **Inheritance**: tabs opened from a tab (link in new tab, `target=_blank`, `window.open`) inherit its profile and phase.
- **Persistence**: per-tab choices survive a Firefox restart and reopening a closed tab.

**Global**
- **Request ID** (`y-req`): `YEAR-MONTH-DAY-NNNNNN`, a browser-wide counter that restarts every day. Redirects keep the same ID with a suffix (`…-000123.1`). Numbers are never reused, even after a restart or a crash — they can only skip.
- **Source page** (`y-page`): the path of the page that issued the request (with the host if it is a different domain). Useful in single-page apps to see which screen each API call comes from.
- **Variables** in profile values: `{seq}` (same ID as `y-req`), `{tab}`, `{step}`, `{label}`. E.g. `x-trace: {label}-{seq}`.
- **Filters**: no headers on images, CSS, fonts and media.
- **Request blacklist**: never tag specific requests, e.g. `POST /api/logout` or `* /telemetry/*`, globally or per profile. See [Request blacklist](#request-blacklist).
- **Global pause** with <kbd>Alt+Shift+P</kbd> (the badge shows `OFF`).
- **Export / import** profiles and settings as JSON.
- Automatic light/dark theme.

Global headers are only added in tabs that have a profile, and only on that profile's domains.

## Installation

### Temporary (to try it out)
1. Open `about:debugging#/runtime/this-firefox`
2. *Load Temporary Add-on…* → select `extension/manifest.json`

It is removed when Firefox closes.

### Permanent (without publishing it on the store)
Release Firefox only installs extensions signed by Mozilla, even offline. Signing as *unlisted* is free and automatic, and the extension does not appear on the store. The signed `.xpi` can then be installed offline on any Firefox.

First change the ID in `extension/manifest.json` (`tab-headers@local`) to one of your own, e.g. `tab-tagger@yourname.dev`.

**From the website**: zip the *contents* of `extension/` (`manifest.json` must be at the root of the zip), go to https://addons.mozilla.org/developers/ → *Submit a New Add-on* → **On your own**, upload the zip and download the signed `.xpi`.

**From the command line**:
```bash
npm install -g web-ext
cd extension
web-ext sign --channel=unlisted --api-key=<JWT issuer> --api-secret=<JWT secret>
```
Generate the keys at https://addons.mozilla.org/developers/addon/api/key/.

Install the `.xpi` by dragging it into Firefox, or from `about:addons` → gear icon → *Install Add-on From File…*. After every change, bump `version` in the manifest and sign again.

Alternatively, on Firefox Developer Edition / Nightly / ESR: `about:config` → `xpinstall.signatures.required = false`, then install the zip renamed to `.xpi`.

## Usage with Burp and Request Highlighter

1. In Burp, install **Request Highlighter** from the BApp Store (*Extensions → BApp Store*).
2. In Firefox, create the profiles (e.g. `user01` red, `user02` blue) with the target's domains, and assign them to the tabs.
3. Browse the site from each tab so the requests show up in *Proxy → HTTP history*.
4. Open a request from the first user and, in the *Request* panel, **select with the mouse the header text to use as the key**, e.g. `y-user: user01`.
5. Right-click the selection → **Request Highlighter - add highlight** → pick the color.
6. Repeat for the other users.

From then on, requests are colored automatically. Request Highlighter only works on text selected in the headers (not in the body).

Tips:
- use the same color in Firefox as in Burp, so badge, overlay and Proxy history rows match;
- search/filter the Proxy history on `y-step: …` or `y-req: …` to find all requests of a phase or one specific request;
- IDs follow the order in which Firefox prepares the requests: with HTTP/2 or parallel connections they may reach Burp slightly out of order.

## Request blacklist

In the settings, under *Filters*, list the requests that must never be tagged by any profile: no profile headers, no `y-req`/`y-step`/`y-page`, and no request ID used up. One rule per line:

```
# [METHOD] pattern  — method is optional (omitted or * = any)
POST /api/logout                 # path only; query string ignored
* /telemetry/*                   # any method, anything under /telemetry/
GET api.target.com/health        # host + path
POST /search?q=*                 # a "?" in the pattern includes the query string
https://cdn.target.com/*.json    # full URL
```

- `*` matches any sequence of characters; matching is case-insensitive.
- A pattern must match the whole value: `/api/logout` does not match `/api/logout/now`; use `/api/logout*`.
- Invalid lines are shown in red under the box and ignored.
- The blacklist applies to all tabs and is included in export/import.

**Per profile**: the profile form in the popup (where you define its headers) has its own blacklist box with the same syntax. Those rules only apply to tabs using that profile, on top of the global list. The profile list shows how many rules a profile has (`· 2 excluded`); hover it to see them. A profile with invalid rules cannot be saved.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| <kbd>Alt+Shift+P</kbd> | pause / resume all headers |
| <kbd>Alt+Shift+S</kbd> | edit the phase of the active tab |
| <kbd>Alt+Shift+O</kbd> | show / hide the overlay |

Change them in `about:addons` → gear icon → *Manage Extension Shortcuts*.

## Known limitations

- Requests made by service workers are not tied to a tab, so they are never tagged.
- A blank new tab opened with Ctrl+T may have no opener tab: in that case it starts without a profile.
- The overlay does not appear on Firefox internal pages (`about:`, Mozilla's add-on store), where extensions cannot run.
- Header values must be ASCII: accented letters in the phase are converted (`unità` → `unita`).
- If you also use ModHeader or similar on the same headers, the extensions overwrite each other.

## Project structure

```
extension/
  manifest.json   # WebExtension manifest (MV2, Firefox)
  common.js       # default settings and shared helpers
  background.js   # header injection, counter, per-tab state, menus, shortcuts
  overlay.js      # on-page overlay (content script)
  popup.html/js   # profiles, active tab profile and phase, pause
  options.html/js # global headers, filters, overlay, export/import
  theme.css       # light/dark theme
  icon.svg
```

## License

MIT with the [Commons Clause](https://commonsclause.com/): free to use, modify and share, including at work and for paid security testing, but you may not sell it or a product or service whose value comes mainly from it. See [LICENSE](LICENSE).
