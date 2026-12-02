// Tab Headers - on-page overlay (top frame only)
// Styles are set via CSSOM (el.style) inside a closed Shadow DOM: no clashes
// with the site's CSS and no blocking by the page's Content-Security-Policy.
//
// - draggable by its title bar (the position is saved as nearest corner +
//   distance, so it stays in place when the window is resized)
// - "–" collapses it to a label in the bottom-left corner, click to reopen
(() => {
  if (window.top !== window || window.__tabHeadersOverlay) return;
  window.__tabHeadersOverlay = true;

  let state = null;
  let editing = false;
  let hiddenHere = false;
  let dragging = false;
  let host = null;
  let box = null;

  const css = (el, s) => (Object.assign(el.style, s), el);
  const el = (tag, s, text) => {
    const e = document.createElement(tag);
    if (s) css(e, s);
    if (text != null) e.textContent = text;
    return e;
  };
  const send = (msg) => browser.runtime.sendMessage(msg).catch(() => {});
  const setPrefs = (prefs) => {
    Object.assign(state.overlay, prefs); // update immediately, the background confirms later
    send({ type: "overlayPrefs", prefs });
  };

  function button(text, title, onClick) {
    const b = el("button", {
      all: "unset", cursor: "pointer", padding: "0 5px", borderRadius: "3px",
      color: "#fff", opacity: "0.75", font: "inherit", lineHeight: "16px",
    }, text);
    b.title = title;
    b.addEventListener("mouseenter", () => (b.style.opacity = "1"));
    b.addEventListener("mouseleave", () => (b.style.opacity = "0.75"));
    b.addEventListener("pointerdown", (e) => e.stopPropagation()); // do not start a drag
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  function ensure() {
    if (!host) {
      host = document.createElement("tab-headers-overlay");
      css(host, { all: "initial", position: "fixed", zIndex: "2147483647", display: "block" });
      const root = host.attachShadow({ mode: "closed" });
      box = el("div", {
        boxSizing: "border-box", color: "#fff", background: "rgba(20,20,26,0.92)", borderRadius: "6px",
        font: "12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        boxShadow: "0 2px 10px rgba(0,0,0,.35)", wordBreak: "break-all", transition: "opacity .15s",
        pointerEvents: "auto", textAlign: "left", userSelect: "none",
      });
      box.addEventListener("mouseenter", () => (box.style.opacity = "1"));
      box.addEventListener("mouseleave", () => {
        if (!editing && !dragging) box.style.opacity = String(state?.overlay.opacity ?? 0.6);
      });
      for (const t of ["keydown", "keyup", "keypress"]) box.addEventListener(t, (e) => e.stopPropagation());
      root.append(box);
      window.addEventListener("resize", () => host.isConnected && place());
    }
    if (!host.isConnected) (document.body || document.documentElement).append(host);
  }

  const shouldShow = () =>
    state && (editing || (state.overlay.enabled && !hiddenHere && (state.label || state.step || state.paused)));

  // position relative to the saved corner, always keeping it inside the window
  function place() {
    const ov = state.overlay;
    const minimized = ov.minimized && !editing;
    const corner = minimized ? "bottom-left" : ov.corner || "bottom-right";
    let offX = minimized ? 10 : ov.offX ?? 10;
    let offY = minimized ? 10 : ov.offY ?? 10;
    const w = host.offsetWidth || 240;
    const h = host.offsetHeight || 60;
    offX = Math.max(0, Math.min(offX, window.innerWidth - w));
    offY = Math.max(0, Math.min(offY, window.innerHeight - h));
    css(host, { top: "auto", bottom: "auto", left: "auto", right: "auto" });
    host.style[corner.startsWith("top") ? "top" : "bottom"] = offY + "px";
    host.style[corner.endsWith("left") ? "left" : "right"] = offX + "px";
  }

  // dragging: pointer events on the title bar
  function makeDraggable(handle, onClick) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const r = host.getBoundingClientRect();
      const dx = e.clientX - r.left;
      const dy = e.clientY - r.top;
      const sx = e.clientX;
      const sy = e.clientY;
      let moved = false;
      handle.setPointerCapture(e.pointerId);

      const move = (ev) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        moved = dragging = true;
        handle.style.cursor = "grabbing";
        const x = Math.max(0, Math.min(ev.clientX - dx, window.innerWidth - r.width));
        const y = Math.max(0, Math.min(ev.clientY - dy, window.innerHeight - r.height));
        css(host, { left: x + "px", top: y + "px", right: "auto", bottom: "auto" });
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        handle.style.cursor = "grab";
        dragging = false;
        if (!moved) return onClick && onClick();
        // save as nearest corner + distance from that corner
        const b = host.getBoundingClientRect();
        const left = b.left + b.width / 2 < window.innerWidth / 2;
        const top = b.top + b.height / 2 < window.innerHeight / 2;
        setPrefs({
          corner: `${top ? "top" : "bottom"}-${left ? "left" : "right"}`,
          offX: Math.round(left ? b.left : window.innerWidth - b.right),
          offY: Math.round(top ? b.top : window.innerHeight - b.bottom),
        });
        place();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  function renderMinimized(accent) {
    css(box, {
      display: "flex", alignItems: "center", gap: "6px", padding: "3px 10px 3px 8px",
      minWidth: "0", maxWidth: "220px", borderLeft: `5px solid ${accent}`, borderRadius: "12px", cursor: "pointer",
    });
    box.append(
      el("span", { width: "9px", height: "9px", borderRadius: "50%", background: accent, flex: "none" }),
      el("b", { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
        (state.paused ? "⏸ " : "") + (state.label || "—") + (state.step ? " · " + state.step : ""))
    );
    box.title = "Tab Headers: click to open";
    box.onclick = () => setPrefs({ minimized: false }) || render();
  }

  function render() {
    if (!shouldShow()) { host?.remove(); return; }
    ensure();
    const ov = state.overlay;
    const accent = state.paused ? "#777" : state.color || "#777";
    box.textContent = "";
    box.onclick = null;
    box.title = "";
    css(box, { opacity: editing ? "1" : String(ov.opacity), borderLeft: `5px solid ${accent}` });

    if (ov.minimized && !editing) {
      renderMinimized(accent);
      place();
      return;
    }
    css(box, {
      display: "block", padding: "6px 8px", minWidth: "240px", maxWidth: "380px", borderRadius: "6px", cursor: "default",
    });

    // title bar: drag to move, click to toggle details
    const top = el("div", { display: "flex", alignItems: "center", gap: "4px", cursor: "grab" });
    top.title = "Drag to move · click to show/hide details";
    const dot = el("span", { width: "9px", height: "9px", borderRadius: "50%", background: accent, flex: "none", marginRight: "2px" });
    const title = el("span", { flex: "1", fontWeight: "bold" },
      (state.paused ? "⏸ PAUSED · " : "") + (state.label || "no profile") + (state.noScope ? " · ⚠ no domains" : ""));
    const min = button("–", "Minimize (bottom-left corner)", () => { setPrefs({ minimized: true }); render(); });
    const hide = button("×", "Hide on this page (Alt+Shift+O: everywhere)", () => { hiddenHere = true; render(); });
    top.append(dot, title, min, hide);
    makeDraggable(top, () => { setPrefs({ compact: !ov.compact }); render(); });
    box.append(top);

    // header details
    if (!ov.compact) {
      const details = el("div", { marginTop: "3px", opacity: "0.9", userSelect: "text" });
      for (const h of state.headers) details.append(el("div", null, `${h.name}: ${h.value}`));
      if (state.globals.length) details.append(el("div", { opacity: "0.65" }, "+ " + state.globals.join(", ")));
      box.append(details);
    }

    // phase
    const stepRow = el("div", { marginTop: "4px", display: "flex", alignItems: "center", gap: "6px" });
    stepRow.append(el("span", { opacity: "0.65", flex: "none" }, (state.stepName || "phase") + ":"));
    if (editing) {
      const input = el("input", {
        all: "unset", flex: "1", minWidth: "0", background: "rgba(255,255,255,.12)", color: "#fff",
        padding: "1px 4px", borderRadius: "3px", font: "inherit", userSelect: "text",
      });
      input.value = state.step || "";
      input.placeholder = "e.g. login, idor-order-55";
      let cancelled = false;
      const finish = () => {
        if (!editing) return;
        editing = false;
        if (!cancelled) {
          state.step = input.value.trim();
          send({ type: "setStep", step: state.step });
        }
        render();
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") finish();
        if (e.key === "Escape") { cancelled = true; finish(); }
      });
      input.addEventListener("blur", finish);
      stepRow.append(input);
      setTimeout(() => { input.focus(); input.select(); }, 0);
    } else {
      const val = el("span", { flex: "1", cursor: "text", opacity: state.step ? "1" : "0.6" },
        state.step || "(none) click to set");
      val.title = "Click to edit (Alt+Shift+S)";
      val.addEventListener("click", startEdit);
      stepRow.append(val);
      if (state.step) stepRow.append(button("✕", "Clear phase", () => send({ type: "setStep", step: "" })));
    }
    box.append(stepRow);
    place();
  }

  function startEdit() {
    if (!state) return;
    editing = true;
    hiddenHere = false;
    render();
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "state") {
      state = msg.state;
      if (!editing && !dragging) render();
    } else if (msg.type === "editStep") startEdit();
  });

  browser.runtime.sendMessage({ type: "getState" }).then((s) => { state = s; render(); }).catch(() => {});

  // some single-page apps recreate the body: if the overlay disappears, put it back
  setInterval(() => { if (host && !host.isConnected && shouldShow()) render(); }, 2000);
})();
