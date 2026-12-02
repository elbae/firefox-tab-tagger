const $ = (s) => document.querySelector(s);
let settings;

function fill() {
  $("#reqIdOn").checked = settings.reqId.enabled;
  $("#reqIdName").value = settings.reqId.name;
  $("#pageOn").checked = settings.page.enabled;
  $("#pageName").value = settings.page.name;
  $("#stepName").value = settings.step.name;
  $("#excludeStatic").checked = settings.excludeStatic;
  $("#exclude").value = settings.exclude;
  showExcludeErrors();
  $("#inherit").checked = settings.inherit;
  $("#ovOn").checked = settings.overlay.enabled;
  $("#ovCorner").value = settings.overlay.corner;
  $("#ovOpacity").value = settings.overlay.opacity;
  $("#ovCompact").checked = settings.overlay.compact;
}

function showExcludeErrors() {
  $("#excludeError").textContent = parseExcludeRules($("#exclude").value).errors.join("\n");
  $("#excludeError").style.whiteSpace = "pre-line";
}

function read() {
  const names = { reqId: $("#reqIdName").value.trim(), page: $("#pageName").value.trim(), step: $("#stepName").value.trim() };
  for (const [k, n] of Object.entries(names)) {
    if (n && !HEADER_NAME_RE.test(n)) {
      $("#nameError").textContent = `Invalid header name: "${n}"`;
      return null;
    }
  }
  $("#nameError").textContent = "";
  return mergeSettings({
    reqId: { enabled: $("#reqIdOn").checked, name: names.reqId || "y-req" },
    page: { enabled: $("#pageOn").checked, name: names.page || "y-page" },
    step: { name: names.step || "y-step" },
    excludeStatic: $("#excludeStatic").checked,
    exclude: $("#exclude").value,
    inherit: $("#inherit").checked,
    overlay: {
      ...settings.overlay, // keeps the dragged position and minimized state
      ...($("#ovCorner").value !== settings.overlay.corner ? { offX: 10, offY: 10 } : {}),
      enabled: $("#ovOn").checked,
      corner: $("#ovCorner").value,
      opacity: Number($("#ovOpacity").value),
      compact: $("#ovCompact").checked,
    },
  });
}

let savedTimer;
async function save() {
  showExcludeErrors(); // invalid lines are shown but still saved (and ignored)
  const s = read();
  if (!s) return;
  settings = s;
  await browser.storage.local.set({ settings });
  $("#saved").textContent = "✓ saved";
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($("#saved").textContent = ""), 1500);
}

document.querySelectorAll("input, select, textarea").forEach((e) => {
  if (e.type === "file") return;
  e.addEventListener(e.type === "range" ? "input" : "change", save);
});

// the overlay can change corner/compact on its own: keep this page in sync
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings && document.activeElement?.type !== "range") {
    settings = mergeSettings(changes.settings.newValue);
    fill();
  }
});

// ---------- export / import ----------
$("#export").onclick = async () => {
  const { presets } = await browser.storage.local.get("presets");
  const data = { app: "tab-headers", format: 1, presets: normalizePresets(presets), settings };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `tab-headers-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

let importMode = "replace";
$("#importReplace").onclick = () => { importMode = "replace"; $("#file").click(); };
$("#importMerge").onclick = () => { importMode = "merge"; $("#file").click(); };

$("#file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  const msg = (t, err) => { $("#importMsg").textContent = t; $("#importMsg").style.color = err ? "var(--error)" : ""; };
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== "tab-headers") throw new Error("not a file exported by Tab Headers");
    // exports from <= 1.5 kept the domains in settings.scope: give them to profiles that have none
    const rawPresets = Array.isArray(data.presets) ? data.presets : [];
    const oldScope = typeof data.settings?.scope === "string" ? data.settings.scope : "";
    const incoming = normalizePresets(rawPresets.map((p) => (p && p.scope === undefined ? { ...p, scope: oldScope } : p))).filter((p) =>
      p.headers.length && p.headers.every((h) => HEADER_NAME_RE.test(h.name) && ASCII_RE.test(h.value)));
    let { presets } = await browser.storage.local.get("presets");
    presets = normalizePresets(presets);
    if (importMode === "replace") presets = incoming;
    else {
      const ids = new Set(presets.map((p) => p.id));
      presets = presets.concat(incoming.map((p) => (ids.has(p.id) ? { ...p, id: crypto.randomUUID() } : p)));
    }
    const update = { presets };
    if (importMode === "replace" && data.settings) {
      settings = mergeSettings(data.settings);
      update.settings = settings;
      fill();
    }
    await browser.storage.local.set(update);
    msg(`Imported ${incoming.length} profile${incoming.length === 1 ? "" : "s"}${importMode === "replace" ? " (profiles and settings replaced)" : ""}.`);
  } catch (err) {
    msg("Import failed: " + err.message, true);
  }
};

(async () => {
  const s = await browser.storage.local.get(["settings", "inherit"]);
  settings = mergeSettings(s.settings || { inherit: s.inherit });
  fill();
})();
$("#exclude").addEventListener("input", showExcludeErrors);
