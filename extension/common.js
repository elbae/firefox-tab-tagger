// Tab Headers - shared code (background, popup, options)

const DEFAULT_SETTINGS = {
  inherit: true,             // tabs opened from a tab inherit its profile and phase
  excludeStatic: true,       // no headers on images, CSS, fonts, media
  exclude: "",               // blacklist, one rule per line: "[METHOD] pattern" (see parseExcludeRules)
  reqId: { enabled: true, name: "y-req" },   // 2026-12-02-000123
  page: { enabled: true, name: "y-page" },   // page that issued the request
  step: { name: "y-step" },                  // phase, set per tab
  // corner + offX/offY = position (distance in px from the corner), minimized = collapsed to a label
  overlay: { enabled: true, corner: "bottom-right", offX: 10, offY: 10, opacity: 0.6, compact: false, minimized: false },
};

const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const ASCII_RE = /^[\x20-\x7e]*$/;

function mergeSettings(s) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const [k, v] of Object.entries(s || {})) {
    if (v === undefined || !(k in out)) continue;
    if (out[k] && typeof out[k] === "object") {
      for (const [k2, v2] of Object.entries(v || {})) if (v2 !== undefined && k2 in out[k]) out[k][k2] = v2;
    } else out[k] = v;
  }
  return out;
}

// Converts the v1.0 format (a single header name/value) to the current format
function normalizePresets(list) {
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p === "object")
    .map((p) => ({
      id: String(p.id || crypto.randomUUID()),
      label: String(p.label || "profile"),
      color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : "#e53935",
      headers: Array.isArray(p.headers)
        ? p.headers.filter((h) => h && h.name).map((h) => ({ name: String(h.name), value: String(h.value ?? "") }))
        : p.name ? [{ name: String(p.name), value: String(p.value ?? "") }] : [],
      scope: String(p.scope ?? ""),     // domains this profile tags, see parseScope
      exclude: String(p.exclude ?? ""), // per-profile blacklist, same syntax as settings.exclude
    }));
}

const describePreset = (p) => p.headers.map((h) => `${h.name}: ${h.value}`).join(", ");

// Header values must be printable ASCII: "unità" -> "unita"
function asciiSafe(v) {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim();
}

// ---------- profile domains ----------
// Domains separated by spaces, commas or newlines; subdomains are included.
// ".*" or "*" = every domain. Empty = no domain, so the profile tags nothing.
function parseScope(text) {
  const tokens = String(text || "").split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  return {
    all: tokens.some((x) => x === ".*" || x === "*"),
    domains: tokens.filter((x) => x !== ".*" && x !== "*").map((x) => x.replace(/^\*?\./, "")), // "*.a.com" / ".a.com" -> "a.com"
  };
}

const scopeIsEmpty = (scope) => !scope.all && !scope.domains.length;

function inScope(scope, url) {
  if (scope.all) return true;
  if (!scope.domains.length) return false;
  let host;
  try { host = new URL(url).hostname; } catch { return false; }
  return scope.domains.some((d) => host === d || host.endsWith("." + d));
}

// ---------- request blacklist ----------
// One rule per line: "[METHOD] pattern". Blank lines and lines starting with # are ignored.
//   METHOD   optional, e.g. POST; omitted or "*" = any method
//   pattern  "*" matches any sequence of characters; matching is case-insensitive
//            /path...          matched against the path (plus the query string if the pattern has "?")
//            host/path...      matched against host + path (e.g. api.target.com/logout)
//            scheme://...      matched against the full URL
// Patterns match the whole value: "/api/logout" does not match "/api/logout/now", use "/api/logout*".
const METHOD_RE = /^([A-Za-z]+|\*)$/;

function parseExcludeRules(text) {
  const rules = [];
  const errors = [];
  String(text || "").split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const parts = line.split(/\s+/);
    if (parts.length > 2) return errors.push(`Line ${i + 1}: expected "[METHOD] pattern", got "${line}"`);
    const [method, pattern] = parts.length === 2 ? parts : ["*", parts[0]];
    if (!METHOD_RE.test(method)) return errors.push(`Line ${i + 1}: invalid method "${method}"`);
    const target = pattern.includes("://") ? "url" : pattern.startsWith("/") ? (pattern.includes("?") ? "pathQuery" : "path") : "hostPath";
    const re = new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
    rules.push({ method: method.toUpperCase(), target, re, text: line });
  });
  return { rules, errors };
}

// Returns the first rule matching the request, or null
function matchExcludeRule(rules, method, url) {
  if (!rules.length) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  const values = {
    url: u.href,
    path: u.pathname,
    pathQuery: u.pathname + u.search,
    hostPath: u.host + u.pathname,
  };
  const m = String(method || "").toUpperCase();
  return rules.find((r) => (r.method === "*" || r.method === m) && r.re.test(values[r.target])) || null;
}

// Readable text color (black/white) on a background color
function textColorFor(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
  if (!m) return "#ffffff";
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "#000000" : "#ffffff";
}
