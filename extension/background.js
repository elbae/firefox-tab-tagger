// Tab Headers - background (loaded after common.js)
//
// presets  (storage.local): [{ id, label, color, headers: [{ name, value }] }]
// settings (storage.local): see DEFAULT_SETTINGS in common.js
// paused   (storage.local): bool
// seq      (storage.local): { date, reserved }  daily counter
// per-tab state: { presetId, step } in memory + sessions.setTabValue

let presets = [];
let settings = mergeSettings({});
let excludeRules = [];
const presetRules = new Map(); // presetId -> { scope, rules }: parsed domains and blacklist
let paused = false;
let ready = false;
let readyPromise = null;

const tabState = new Map();  // tabId -> { presetId, step }
const reqIds = new Map();    // requestId -> { id, hops }  (redirect = same id + .1, .2…)
const STATIC_TYPES = new Set(["image", "imageset", "stylesheet", "font", "media"]);

const getPreset = (id) => presets.find((p) => p.id === id);
const stateOf = (tabId) => tabState.get(tabId) || { presetId: "", step: "" };

// ---------- YEAR-MONTH-DAY-NNNNNN counter ----------
// Blocks of numbers are reserved in storage: after a restart/crash counting resumes
// from the end of the last block, so numbers are never reused (at most they skip).
const RESERVE = 100;
const pad = (n, l) => String(n).padStart(l, "0");
let seq = { date: "", n: 0, reserved: 0 };

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
}

function nextSeq() {
  const t = today();
  if (seq.date !== t) seq = { date: t, n: 0, reserved: 0 };
  seq.n++;
  if (seq.n > seq.reserved) {
    seq.reserved = seq.n + RESERVE;
    browser.storage.local.set({ seq: { date: t, reserved: seq.reserved } });
  }
  return `${t}-${pad(seq.n, 6)}`;
}

// ---------- header injection ----------
function pageOf(d) {
  const src = d.type === "main_frame" ? d.url : d.documentUrl || d.originUrl;
  if (!src) return "";
  try {
    const u = new URL(src);
    const r = new URL(d.url);
    return u.host === r.host ? u.pathname : u.host + u.pathname;
  } catch { return ""; }
}

function renderValue(tpl, ctx) {
  return tpl.replace(/\{(seq|tab|step|label)\}/g, (_, k) => (k === "seq" ? ctx.seq() : ctx[k] || ""));
}

function handle(d) {
  if (paused || d.tabId < 0) return {};
  if (settings.excludeStatic && STATIC_TYPES.has(d.type)) return {};

  // Only tabs with a profile are tagged, and only on that profile's domains
  const st = stateOf(d.tabId);
  const p = getPreset(st.presetId);
  const compiled = p && presetRules.get(p.id);
  if (!compiled || !inScope(compiled.scope, d.url)) return {};
  if (matchExcludeRule(excludeRules, d.method, d.url)) return {};
  if (matchExcludeRule(compiled.rules, d.method, d.url)) return {};

  let seqVal = null;
  const getSeq = () => {
    if (seqVal) return seqVal;
    const prev = reqIds.get(d.requestId);
    if (prev) seqVal = `${prev.id}.${++prev.hops}`;
    else {
      seqVal = nextSeq();
      reqIds.set(d.requestId, { id: seqVal, hops: 0 });
    }
    return seqVal;
  };
  const ctx = { seq: getSeq, tab: String(d.tabId), step: st.step, label: p.label };

  const add = [];
  for (const h of p.headers) add.push([h.name, renderValue(h.value, ctx)]);
  if (settings.reqId.enabled && settings.reqId.name) add.push([settings.reqId.name, getSeq()]);
  if (st.step && settings.step.name) add.push([settings.step.name, st.step]);
  if (settings.page.enabled && settings.page.name) {
    const pg = pageOf(d);
    if (pg) add.push([settings.page.name, pg]);
  }
  if (!add.length) return {};

  const names = new Set(add.map(([n]) => n.toLowerCase()));
  const headers = d.requestHeaders.filter((h) => !names.has(h.name.toLowerCase()));
  for (const [name, value] of add) headers.push({ name, value: asciiSafe(value) });
  return { requestHeaders: headers };
}

// Firefox accepts a Promise from blocking listeners: requests sent at startup
// wait until the configuration has been loaded.
browser.webRequest.onBeforeSendHeaders.addListener(
  (d) => (ready ? handle(d) : readyPromise.then(() => handle(d))),
  { urls: ["<all_urls>"] },
  ["blocking", "requestHeaders"]
);
const forget = (d) => reqIds.delete(d.requestId);
browser.webRequest.onCompleted.addListener(forget, { urls: ["<all_urls>"] });
browser.webRequest.onErrorOccurred.addListener(forget, { urls: ["<all_urls>"] });

// ---------- per-tab state ----------
function stateFor(tabId) {
  const st = stateOf(tabId);
  const p = getPreset(st.presetId);
  const globals = [];
  if (settings.reqId.enabled && settings.reqId.name) globals.push(settings.reqId.name);
  if (settings.page.enabled && settings.page.name) globals.push(settings.page.name);
  return {
    presetId: p ? p.id : "",
    label: p ? p.label : "",
    color: p ? p.color : "",
    headers: p ? p.headers : [],
    step: st.step,
    stepName: settings.step.name,
    globals: p ? globals : [],
    paused,
    noScope: !!p && scopeIsEmpty(presetRules.get(p.id)?.scope || parseScope("")),
    scope: p ? p.scope : "",
    overlay: settings.overlay,
  };
}

function updateBadge(tabId) {
  const p = getPreset(stateOf(tabId).presetId);
  const text = paused ? "OFF" : p ? p.label.slice(0, 4) : "";
  const bg = paused ? "#777777" : p ? p.color : "#777777";
  browser.browserAction.setBadgeText({ tabId, text }).catch(() => {});
  browser.browserAction.setBadgeBackgroundColor({ tabId, color: bg }).catch(() => {});
  browser.browserAction.setBadgeTextColor?.({ tabId, color: textColorFor(bg) })?.catch(() => {});
}

function pushState(tabId) {
  browser.tabs.sendMessage(tabId, { type: "state", state: stateFor(tabId) }).catch(() => {});
}

function refreshTab(tabId) {
  updateBadge(tabId);
  pushState(tabId);
}

async function refreshAll() {
  const tabs = await browser.tabs.query({});
  tabs.forEach((t) => refreshTab(t.id));
}

async function setTabState(tabId, patch) {
  const st = { ...stateOf(tabId), ...patch };
  if (st.presetId && !getPreset(st.presetId)) st.presetId = "";
  st.step = asciiSafe(st.step).slice(0, 120);
  if (!st.presetId && !st.step) tabState.delete(tabId);
  else tabState.set(tabId, st);
  try { await browser.sessions.setTabValue(tabId, "state", st); } catch {}
  refreshTab(tabId);
}

async function restoreTab(tabId) {
  let st = await browser.sessions.getTabValue(tabId, "state").catch(() => null);
  if (!st) {
    const old = await browser.sessions.getTabValue(tabId, "presetId").catch(() => null); // v1.x
    if (old) st = { presetId: old, step: "" };
  }
  return st && (st.presetId || st.step) ? st : null;
}

browser.tabs.onCreated.addListener(async (tab) => {
  await readyPromise;
  // 1) restored tab (reopened closed tab / restart)  2) tab opened from another tab
  let st = await restoreTab(tab.id);
  if (!st && settings.inherit && tab.openerTabId != null && tabState.has(tab.openerTabId)) {
    st = { ...tabState.get(tab.openerTabId) };
  }
  if (st) await setTabState(tab.id, st);
});

browser.tabs.onRemoved.addListener((tabId) => tabState.delete(tabId));
browser.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading") updateBadge(tabId);
});

async function setPaused(v) {
  paused = !!v;
  await browser.storage.local.set({ paused });
}

// ---------- context menu (works in split view too) ----------
const CONTEXTS = ["page", "frame", "selection", "link", "image", "editable", "tab"];

async function buildMenus() {
  await browser.menus.removeAll();
  browser.menus.create({ id: "root", title: "Headers for this tab", contexts: CONTEXTS });
  browser.menus.create({ id: "preset:", parentId: "root", type: "radio", title: "None", contexts: CONTEXTS });
  for (const p of presets) {
    browser.menus.create({
      id: "preset:" + p.id, parentId: "root", type: "radio",
      title: `${p.label}   (${describePreset(p)})`, contexts: CONTEXTS,
    });
  }
  browser.menus.create({ id: "sep1", parentId: "root", type: "separator", contexts: CONTEXTS });
  browser.menus.create({ id: "step", parentId: "root", title: "Edit phase…", contexts: CONTEXTS });
  browser.menus.create({ id: "pause", parentId: "root", type: "checkbox", title: "Pause (all tabs)", contexts: CONTEXTS });
}

browser.menus.onShown.addListener(async (info, tab) => {
  if (!tab || !info.menuIds.includes("root")) return;
  const cur = stateOf(tab.id).presetId;
  await browser.menus.update("preset:", { checked: !cur });
  for (const p of presets) await browser.menus.update("preset:" + p.id, { checked: p.id === cur });
  await browser.menus.update("pause", { checked: paused });
  browser.menus.refresh();
});

browser.menus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  const mid = String(info.menuItemId);
  if (mid.startsWith("preset:")) setTabState(tab.id, { presetId: mid.slice(7) });
  else if (mid === "pause") setPaused(info.checked);
  else if (mid === "step") browser.tabs.sendMessage(tab.id, { type: "editStep" }).catch(() => {});
});

// ---------- keyboard shortcuts ----------
browser.commands.onCommand.addListener(async (cmd) => {
  if (cmd === "toggle-pause") return setPaused(!paused);
  if (cmd === "toggle-overlay") {
    settings.overlay.enabled = !settings.overlay.enabled;
    return browser.storage.local.set({ settings });
  }
  if (cmd === "edit-step") {
    const [t] = await browser.tabs.query({ active: true, currentWindow: true });
    if (t) browser.tabs.sendMessage(t.id, { type: "editStep" }).catch(() => {});
  }
});

// ---------- messages from popup and overlay ----------
browser.runtime.onMessage.addListener((msg, sender) => {
  const tabId = msg.tabId ?? sender.tab?.id;
  return readyPromise.then(() => {
    switch (msg.type) {
      case "getState": return stateFor(tabId);
      case "setPreset": return setTabState(tabId, { presetId: msg.presetId || "" });
      case "setStep": return setTabState(tabId, { step: msg.step || "" });
      case "setPaused": return setPaused(msg.paused);
      case "overlayPrefs":
        settings.overlay = { ...settings.overlay, ...msg.prefs };
        return browser.storage.local.set({ settings });
    }
  });
});

// ---------- configuration ----------
async function loadConfig() {
  const s = await browser.storage.local.get(["presets", "settings", "paused", "scope", "inherit"]);
  presets = normalizePresets(s.presets);
  presetRules.clear();
  for (const p of presets) presetRules.set(p.id, { scope: parseScope(p.scope), rules: parseExcludeRules(p.exclude).rules });
  settings = mergeSettings(s.settings || { inherit: s.inherit }); // v1.x migration
  excludeRules = parseExcludeRules(settings.exclude).rules; // invalid lines are skipped
  paused = !!s.paused;
}

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !Object.keys(changes).some((k) => k !== "seq")) return;
  await loadConfig();
  if (changes.presets) {
    for (const st of tabState.values()) if (st.presetId && !getPreset(st.presetId)) st.presetId = "";
    await buildMenus();
  }
  refreshAll();
});

browser.runtime.onInstalled.addListener(async () => {
  const { presets: p } = await browser.storage.local.get("presets");
  if (!p) {
    await browser.storage.local.set({
      presets: [
        { id: crypto.randomUUID(), label: "user01", color: "#e53935", headers: [{ name: "y-user", value: "user01" }], scope: "" },
        { id: crypto.randomUUID(), label: "user02", color: "#1e88e5", headers: [{ name: "y-user", value: "user02" }], scope: "" },
      ],
    });
    return;
  }
  // <= 1.5: the domain list was global (settings.scope, or top-level scope in v1.x).
  // Copy it into profiles that predate per-profile domains, then drop it.
  const raw = await browser.storage.local.get(["settings", "scope"]);
  const oldScope = raw.settings?.scope ?? raw.scope;
  const needsScope = p.some((x) => x && x.scope === undefined);
  if (needsScope || p.some((x) => !Array.isArray(x.headers))) {
    const migrated = normalizePresets(p.map((x) => (x && x.scope === undefined ? { ...x, scope: oldScope || "" } : x)));
    await browser.storage.local.set({ presets: migrated });
  }
  if (oldScope !== undefined) {
    if (raw.settings) {
      const { scope, globalsEverywhere, ...rest } = raw.settings;
      await browser.storage.local.set({ settings: rest });
    }
    await browser.storage.local.remove("scope");
  }
});

async function init() {
  await loadConfig();
  const { seq: saved } = await browser.storage.local.get("seq");
  if (saved && saved.date === today()) seq = { date: saved.date, n: saved.reserved, reserved: saved.reserved };
  ready = true;
  await buildMenus();
  const tabs = await browser.tabs.query({});
  for (const t of tabs) {
    const st = await restoreTab(t.id);
    if (st) tabState.set(t.id, { presetId: getPreset(st.presetId) ? st.presetId : "", step: st.step || "" });
    refreshTab(t.id);
  }
}

readyPromise = init();
