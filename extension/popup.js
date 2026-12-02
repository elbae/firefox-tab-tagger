const $ = (s) => document.querySelector(s);

const BURP_COLORS = {
  red: "#e53935", orange: "#fb8c00", yellow: "#fdd835", green: "#43a047", cyan: "#00acc1",
  blue: "#1e88e5", pink: "#f48fb1", magenta: "#d81b60", gray: "#9e9e9e",
};

let presets = [];
let tab;
let editingId = null;
let tabInfo = null;

const savePresets = () => browser.storage.local.set({ presets });
const send = (msg) => browser.runtime.sendMessage({ tabId: tab.id, ...msg });

// ---------- top bar ----------
function renderPause() {
  $("#pause").textContent = tabInfo.paused ? "▶ Resume" : "⏸ Pause";
  $("#pauseBanner").hidden = !tabInfo.paused;
}
$("#pause").onclick = async () => {
  await send({ type: "setPaused", paused: !tabInfo.paused });
  tabInfo.paused = !tabInfo.paused;
  renderPause();
};
$("#options").onclick = () => { browser.runtime.openOptionsPage(); window.close(); };
$("#scopeLink").onclick = () => { const p = presets.find((x) => x.id === tabInfo.presetId); if (p) { startEdit(p); $("#scope").focus(); } return false; };

// ---------- active tab ----------
function renderCurrent() {
  const sel = $("#current");
  sel.innerHTML = "";
  sel.add(new Option("— No profile —", ""));
  for (const p of presets) sel.add(new Option(`${p.label}   (${describePreset(p)})`, p.id));
  sel.value = tabInfo.presetId || "";
  $("#stepName").textContent = (tabInfo.stepName || "phase") + ":";
  if (document.activeElement !== $("#step")) $("#step").value = tabInfo.step || "";
}
$("#current").onchange = async (e) => {
  await send({ type: "setPreset", presetId: e.target.value });
  tabInfo.presetId = e.target.value;
  renderScopeBanner();
};
function renderScopeBanner() {
  const p = presets.find((x) => x.id === tabInfo.presetId);
  $("#scopeBanner").hidden = !p || !scopeIsEmpty(parseScope(p.scope));
}
async function saveStep() {
  const step = $("#step").value.trim();
  if (step === (tabInfo.step || "")) return;
  await send({ type: "setStep", step });
  tabInfo.step = asciiSafe(step);
  $("#step").value = tabInfo.step;
}
$("#step").addEventListener("keydown", (e) => { if (e.key === "Enter") saveStep(); });
$("#step").addEventListener("change", saveStep);

// ---------- built-in color picker ----------
// No <input type="color">: in Firefox it opens a system dialog that closes the popup.
let currentColor = "#e53935";

function hexToHsl(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return "#" + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function paintSliders() {
  const h = $("#hue").value, s = $("#sat").value, l = $("#lig").value;
  $("#sat").style.background = `linear-gradient(to right, hsl(${h},0%,${l}%), hsl(${h},100%,${l}%))`;
  $("#lig").style.background = `linear-gradient(to right, #000, hsl(${h},${s}%,50%), #fff)`;
}

function setColor(hex, from) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
  currentColor = hex.toLowerCase();
  $("#colorBtn").style.background = currentColor;
  if (from !== "hex") $("#hex").value = currentColor;
  if (from !== "sliders") {
    const [h, s, l] = hexToHsl(currentColor);
    $("#hue").value = h; $("#sat").value = s; $("#lig").value = l;
  }
  paintSliders();
  saveDraft();
}

$("#colorBtn").onclick = () => ($("#colorPanel").hidden = !$("#colorPanel").hidden);
for (const id of ["#hue", "#sat", "#lig"]) {
  $(id).addEventListener("input", () => setColor(hslToHex(+$("#hue").value, +$("#sat").value, +$("#lig").value), "sliders"));
}
$("#hex").addEventListener("input", (e) => {
  let v = e.target.value.trim();
  if (!v.startsWith("#")) v = "#" + v;
  setColor(v, "hex");
});

// ---------- draft: the form is not lost if the popup closes ----------
let draftReady = false; // do not save while the form is being built at startup

function saveDraft() {
  if (!draftReady) return;
  const rows = [...document.querySelectorAll(".hrow")].map((r) => {
    const [n, v] = r.querySelectorAll("input");
    return { name: n.value, value: v.value };
  });
  const exclude = $("#exclude").value;
  const scope = $("#scope").value;
  const empty = !editingId && !$("#label").value && !exclude.trim() && !scope.trim() && rows.every((h) => !h.name && !h.value);
  browser.storage.local.set({ draft: empty ? null : { editingId, label: $("#label").value, color: currentColor, rows, exclude, scope } });
}

const clearDraft = () => browser.storage.local.set({ draft: null });

async function restoreDraft() {
  const { draft } = await browser.storage.local.get("draft");
  if (!draft) return;
  const p = draft.editingId && presets.find((x) => x.id === draft.editingId);
  if (draft.editingId && !p) return clearDraft();
  if (p) startEdit(p);
  $("#label").value = draft.label || "";
  $("#exclude").value = draft.exclude || "";
  $("#scope").value = draft.scope || "";
  setColor(draft.color || currentColor);
  $("#hrows").innerHTML = "";
  (draft.rows?.length ? draft.rows : [{ name: "", value: "" }]).forEach((h) => addRow(h.name, h.value));
  $("#draftNote").hidden = false;
}

document.querySelector("fieldset").addEventListener("input", (e) => {
  if ((e.target.type === "text" && e.target.id !== "hex") || e.target.id === "exclude" || e.target.id === "scope") saveDraft();
});

// ---------- profile form ----------
function addRow(name = "", value = "") {
  const row = document.createElement("div");
  row.className = "row hrow";
  const n = Object.assign(document.createElement("input"), { type: "text", placeholder: "Header (e.g. y-user)", value: name });
  const v = Object.assign(document.createElement("input"), { type: "text", placeholder: "Value (e.g. user01)", value });
  const del = Object.assign(document.createElement("button"), { className: "icon", textContent: "✕", title: "Remove header" });
  del.onclick = () => { row.remove(); if (!document.querySelector(".hrow")) addRow(); saveDraft(); };
  row.append(n, v, del);
  $("#hrows").append(row);
  return n;
}

function readRows() {
  return [...document.querySelectorAll(".hrow")]
    .map((r) => { const [n, v] = r.querySelectorAll("input"); return { name: n.value.trim(), value: v.value.trim() }; })
    .filter((h) => h.name || h.value);
}

function resetForm() {
  editingId = null;
  $("#formTitle").textContent = "New profile";
  $("#save").textContent = "Add";
  $("#cancel").hidden = true;
  $("#label").value = "";
  $("#scope").value = "";
  $("#exclude").value = "";
  $("#error").textContent = "";
  $("#hrows").innerHTML = "";
  $("#draftNote").hidden = true;
  addRow();
  renderList();
}

function startEdit(p) {
  editingId = p.id;
  $("#formTitle").textContent = `Edit "${p.label}"`;
  $("#save").textContent = "Save";
  $("#cancel").hidden = false;
  $("#label").value = p.label;
  $("#scope").value = p.scope || "";
  $("#exclude").value = p.exclude || "";
  setColor(p.color);
  $("#error").textContent = "";
  $("#hrows").innerHTML = "";
  p.headers.forEach((h) => addRow(h.name, h.value));
  if (!p.headers.length) addRow();
  renderList();
  $("#label").focus();
}

$("#addRow").onclick = () => addRow().focus();
$("#cancel").onclick = () => { clearDraft(); resetForm(); };

$("#save").onclick = async () => {
  const headers = readRows();
  const err = (m) => ($("#error").textContent = m);
  if (!headers.length) return err("Enter at least one header.");
  for (const h of headers) {
    if (!h.name || !h.value) return err("Every header needs a name and a value.");
    if (!HEADER_NAME_RE.test(h.name)) return err(`Invalid header name: "${h.name}"`);
    if (!ASCII_RE.test(h.value)) return err(`The value of "${h.name}" contains non-ASCII characters (e.g. accented letters).`);
  }
  const lower = headers.map((h) => h.name.toLowerCase());
  if (new Set(lower).size !== lower.length) return err("The same header appears twice.");
  const scope = $("#scope").value.split(/[\s,]+/).filter(Boolean).join(" ");
  if (scopeIsEmpty(parseScope(scope))) return err("Add at least one domain (or .* for every domain).");
  const exclude = $("#exclude").value.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  const { errors } = parseExcludeRules(exclude);
  if (errors.length) return err("Blacklist: " + errors.join("; "));

  const label = $("#label").value.trim() || headers[0].value;
  const color = currentColor;
  if (editingId) {
    const p = presets.find((x) => x.id === editingId);
    if (p) Object.assign(p, { label, color, headers, scope, exclude });
  } else {
    presets.push({ id: crypto.randomUUID(), label, color, headers, scope, exclude });
  }
  await savePresets();
  await clearDraft();
  resetForm();
  renderCurrent();
  renderScopeBanner();
};

// ---------- profile list ----------
function renderList() {
  const ul = $("#list");
  ul.innerHTML = "";
  if (!presets.length) {
    ul.innerHTML = '<li class="hint">No profiles. Create one below.</li>';
    return;
  }
  presets.forEach((p, i) => {
    const li = document.createElement("li");
    if (p.id === editingId) li.className = "editing";
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = p.color;
    const txt = document.createElement("span");
    txt.className = "txt";
    const b = document.createElement("b");
    b.textContent = p.label;
    const code = document.createElement("code");
    const nExcl = parseExcludeRules(p.exclude).rules.length;
    const sc = parseScope(p.scope);
    const where = sc.all ? "all domains" : sc.domains.length ? sc.domains.join(" ") : "⚠ no domains";
    code.textContent = describePreset(p) + `  ·  ${where}` + (nExcl ? `  ·  ${nExcl} excluded` : "");
    code.title = p.headers.map((h) => `${h.name}: ${h.value}`).join("\n") + (nExcl ? "\n\nNot tagged:\n" + p.exclude : "");
    txt.append(b, code);

    const btn = (t, title, fn) => {
      const x = Object.assign(document.createElement("button"), { className: "icon", textContent: t, title });
      x.onclick = fn;
      return x;
    };
    const up = btn("↑", "Move up", async () => {
      if (i === 0) return;
      [presets[i - 1], presets[i]] = [presets[i], presets[i - 1]];
      await savePresets();
      renderList();
      renderCurrent();
    });
    const edit = btn("✎", "Edit", () => startEdit(p));
    const del = btn("✕", "Delete", async () => {
      if (!del.dataset.armed) {
        del.dataset.armed = "1";
        del.textContent = "Sure?";
        setTimeout(() => { delete del.dataset.armed; del.textContent = "✕"; }, 2500);
        return;
      }
      presets = presets.filter((x) => x.id !== p.id);
      await savePresets();
      if (editingId === p.id) resetForm(); else renderList();
      if (tabInfo.presetId === p.id) tabInfo.presetId = "";
      renderCurrent();
    });
    li.append(dot, txt, up, edit, del);
    ul.append(li);
  });
}

// ---------- startup ----------
for (const [name, hex] of Object.entries(BURP_COLORS)) {
  const s = document.createElement("span");
  s.style.background = hex;
  s.title = name;
  s.onclick = () => setColor(hex);
  $("#swatches").append(s);
}

(async () => {
  [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const s = await browser.storage.local.get("presets");
  presets = normalizePresets(s.presets);
  tabInfo = await send({ type: "getState" });
  renderPause();
  setColor(currentColor);
  resetForm();
  await restoreDraft();
  draftReady = true;
  renderCurrent();
  renderScopeBanner();
})();
