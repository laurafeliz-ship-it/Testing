(function () {
  "use strict";

  const NO_FILL = "no-fill";
  const KRAFT_SUBSTRATE = "#d1b492"; // raw kraft paper — exposed when NO ink is deposited at all,
                                      // punching through every ink layer (including the yellow circle)

  // Exact swatch hex values read from the Figma file's Color Swatch Grid instances.
  // "No color" is no longer part of the Preset colors grid — it now lives as its own
  // standalone control next to the hex field (see #noFillBtn).
  const PRESET_ROWS = [
    ["#e6e6e6", "#b3e2f2", "#c3f0be", "#fef3bd", "#fad6ab", "#f9beb8", "#e1d9fd"],
    ["#aaaaaa", "#6ac5e6", "#89e282", "#fce77f", "#f6ad5d", "#f57c75", "#9077e7"],
    ["#555554", "#2ba8db", "#55d54d", "#fcdb4c", "#f28626", "#f33e36", "#6b4adf"],
    ["#000000", "#1c7092", "#378e32", "#a89331", "#a25917", "#a22723", "#2500ad"],
  ];
  const PRESET_COLUMNS = 7;
  const MAX_RECENT = 7;

  const state = {
    // "pending" is whatever is live-previewed on the design right now (drives ink + swatch
    // highlighting immediately). It only gets written into `recent` when the user deselects.
    // Default state: no ink applied — the logo is exposed as raw kraft substrate.
    pending: NO_FILL,
    committed: NO_FILL, // last color that was actually recorded as "current" via a commit
    recent: [],
    hue: 0, sat: 0, val: 0,
    selectedTarget: true, // whether the design element (BAS/circle) is currently selected
  };

  // ---------- DOM refs ----------
  const recentRow = document.getElementById("recentRow");
  const presetGrid = document.getElementById("presetGrid");
  const hexField = document.getElementById("hexField");
  const colorSelect = document.getElementById("colorSelect");
  const colorCursor = document.getElementById("colorCursor");
  const hueSlider = document.getElementById("hueSlider");
  const hueDragger = document.getElementById("hueDragger");
  const bas2d = document.getElementById("bas2d");
  const bas3d = document.getElementById("bas3d");
  const eyedropperBtn = document.getElementById("eyedropperBtn");
  const noFillBtn = document.getElementById("noFillBtn");
  const toast = document.getElementById("toast");
  const toastDot = document.getElementById("toastDot");
  const toastText = document.getElementById("toastText");
  const tabs = document.querySelectorAll(".tab");
  const colorPanel = document.getElementById("colorPanel");
  const selectionBox = document.getElementById("selectionBox");
  const circle2d = document.getElementById("circle2d");

  // ---------- Color math ----------
  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  function hsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const v = max, d = max - min;
    let h = 0;
    const s = max === 0 ? 0 : d / max;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, s, v];
  }

  function hexToRgb(hex) {
    hex = hex.replace("#", "").trim();
    if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
    const num = parseInt(hex, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  function rgbToHex(r, g, b) {
    return "#" + [r, g, b].map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")).join("");
  }

  function isValidHex(hex) { return /^#?[0-9a-fA-F]{6}$/.test(hex); }

  function isSame(a, b) {
    if (!a || !b) return false;
    return a.toString().toLowerCase() === b.toString().toLowerCase();
  }

  // ---------- Rendering ----------
  function makeSwatchCell(value) {
    const cell = document.createElement("div");
    cell.className = "swatch-cell";
    const btn = document.createElement("div");
    btn.className = "swatch" + (value === NO_FILL ? " no-fill" : "");
    if (value !== NO_FILL) btn.style.background = value;
    cell.dataset.value = value;
    if (isSame(value, state.pending)) cell.classList.add("selected");
    cell.appendChild(btn);
    cell.addEventListener("click", (e) => { e.stopPropagation(); pickValue(value); });
    return cell;
  }

  function render() {
    // Recent colors row (padded to 7 slots)
    recentRow.innerHTML = "";
    state.recent.forEach((v) => recentRow.appendChild(makeSwatchCell(v)));
    for (let i = state.recent.length; i < MAX_RECENT; i++) {
      const empty = document.createElement("div");
      empty.className = "swatch-cell empty";
      recentRow.appendChild(empty);
    }

    // Preset colors grid (each row padded to PRESET_COLUMNS so rows stay aligned
    // now that "No color" no longer occupies the first slot)
    presetGrid.innerHTML = "";
    PRESET_ROWS.forEach((row) => {
      row.forEach((v) => presetGrid.appendChild(makeSwatchCell(v)));
      for (let i = row.length; i < PRESET_COLUMNS; i++) {
        const empty = document.createElement("div");
        empty.className = "swatch-cell empty";
        presetGrid.appendChild(empty);
      }
    });

    // Standalone "No color" control (next to the hex field)
    noFillBtn.classList.toggle("selected", state.pending === NO_FILL);

    // Hex field
    hexField.value = state.pending === NO_FILL ? "No color" : state.pending.toUpperCase();

    // Reflect ink on the design (2D canvas + 3D preview).
    // "No ink" exposes the raw kraft substrate — it punches through every ink layer,
    // including the yellow circle ink, not just whatever sits directly behind it.
    const inkColor = state.pending === NO_FILL ? KRAFT_SUBSTRATE : state.pending;
    bas2d.style.color = inkColor;
    bas3d.style.color = inkColor;

    updateColorSelectUI();
    updateHueUI();

    // Selection / panel visibility
    colorPanel.classList.toggle("hidden", !state.selectedTarget);
    selectionBox.classList.toggle("visible", state.selectedTarget);
  }

  function updateColorSelectUI() {
    const hueColor = rgbToHex(...hsvToRgb(state.hue, 1, 1));
    colorSelect.style.background =
      `linear-gradient(56.64deg, rgba(255,0,0,0) 28%, ${hueColor} 100%),` +
      `linear-gradient(179.4deg, rgb(255,255,255) 3.67%, rgb(0,0,0) 97.99%)`;
    colorSelect.style.backgroundBlendMode = "multiply, normal";
    const left = clamp(state.sat, 0, 1) * 100;
    const top = clamp(1 - state.val, 0, 1) * 100;
    colorCursor.style.left = left + "%";
    colorCursor.style.top = top + "%";
  }

  function updateHueUI() {
    const pct = (state.hue / 360) * 100;
    hueDragger.style.left = pct + "%";
  }

  // ---------- Live picking (no commit yet) ----------
  function pickValue(v) {
    state.pending = v;
    if (v !== NO_FILL) {
      const rgb = hexToRgb(v);
      if (rgb) {
        const [h, s, val] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
        state.hue = h; state.sat = s; state.val = val;
      }
    }
    if (!state.selectedTarget) selectTarget();
    render();
  }

  // ---------- Selecting / deselecting the design element ----------
  function selectTarget() {
    state.selectedTarget = true;
    render();
  }

  function deselectAndCommit() {
    if (!state.selectedTarget) return;
    if (!isSame(state.pending, state.committed)) {
      // Only NOW does the picked color get recorded into Recent colors.
      state.recent = [state.pending, ...state.recent.filter((c) => !isSame(c, state.pending))].slice(0, MAX_RECENT);
      state.committed = state.pending;
      showToast(state.pending);
    }
    state.selectedTarget = false;
    render();
  }

  function showToast(value) {
    if (value === NO_FILL) {
      toastDot.style.background = "repeating-linear-gradient(45deg, #fff 0 3px, #ccc 3px 6px)";
      toastText.textContent = "No color added to Recently used — ink absence exposes the kraft substrate";
    } else {
      toastDot.style.background = value;
      toastText.textContent = value.toUpperCase() + " added to Recently used";
    }
    toast.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toast.classList.remove("show"), 1800);
  }

  // Clicking the design element (re)selects it without committing/deselecting.
  circle2d.addEventListener("click", (e) => { e.stopPropagation(); selectTarget(); });
  selectionBox.addEventListener("click", (e) => { e.stopPropagation(); selectTarget(); });

  // Clicking the color panel itself must never trigger a commit.
  colorPanel.addEventListener("click", (e) => e.stopPropagation());

  // Any other click in the app (canvas background, toolbar, sidebar, 3D preview, etc.)
  // commits the pending color into Recent colors and deselects — matching the reference flow.
  document.addEventListener("click", () => { deselectAndCommit(); });

  // ---------- Color Select (gradient square) drag ----------
  let draggingSquare = false;
  function handleSquarePointer(e) {
    const rect = colorSelect.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left, 0, rect.width);
    const y = clamp(e.clientY - rect.top, 0, rect.height);
    state.sat = rect.width ? x / rect.width : 0;
    state.val = rect.height ? 1 - y / rect.height : 0;
    const [r, g, b] = hsvToRgb(state.hue, state.sat, state.val);
    pickValue(rgbToHex(r, g, b));
  }
  colorSelect.addEventListener("mousedown", (e) => { e.stopPropagation(); draggingSquare = true; handleSquarePointer(e); });
  window.addEventListener("mousemove", (e) => { if (draggingSquare) handleSquarePointer(e); });
  window.addEventListener("mouseup", () => { draggingSquare = false; });

  // ---------- Hue slider drag ----------
  let draggingHue = false;
  function handleHuePointer(e) {
    const rect = hueSlider.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left, 0, rect.width);
    state.hue = rect.width ? (x / rect.width) * 360 : 0;
    const [r, g, b] = hsvToRgb(state.hue, state.sat || 1, state.val || 1);
    pickValue(rgbToHex(r, g, b));
  }
  hueSlider.addEventListener("mousedown", (e) => { e.stopPropagation(); draggingHue = true; handleHuePointer(e); });
  window.addEventListener("mousemove", (e) => { if (draggingHue) handleHuePointer(e); });
  window.addEventListener("mouseup", () => { draggingHue = false; });

  // ---------- Hex field ----------
  hexField.addEventListener("click", (e) => e.stopPropagation());
  hexField.addEventListener("input", () => {
    const v = hexField.value.trim();
    if (isValidHex(v)) pickValue(v.startsWith("#") ? v : "#" + v);
  });

  // ---------- No color (standalone toggle) ----------
  noFillBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    pickValue(NO_FILL);
  });

  // ---------- Eyedropper ----------
  eyedropperBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if ("EyeDropper" in window) {
      try {
        const ed = new window.EyeDropper();
        const result = await ed.open();
        if (result && result.sRGBHex) pickValue(result.sRGBHex);
      } catch (err) { /* user cancelled */ }
    } else {
      toastDot.style.background = "#999";
      toastText.textContent = "Eyedropper not supported in this browser";
      toast.classList.add("show");
      clearTimeout(toast._t);
      toast._t = setTimeout(() => toast.classList.remove("show"), 1600);
    }
  });

  // ---------- Tabs ----------
  tabs.forEach((tab) => {
    tab.addEventListener("click", (e) => {
      e.stopPropagation();
      tabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
    });
  });

  // ---------- Init ----------
  render();
})();
