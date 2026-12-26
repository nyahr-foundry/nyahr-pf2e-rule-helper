/**
 * NYAHR PF2e Rule Element Helper — Grouped Settings Panel Spec & Standalone Fallback.
 *
 * Keeps Foundry's native Module Settings lean (3 core `config: true` toggles + 1 `registerMenu`)
 * while surfacing all 6 client settings across 2 grouped tabs.
 *
 * Soft-reuses `nyahr-hub`'s shared grouped settings panel (`openGroupedSettingsPanel`) when
 * `nyahr-hub` is active, and falls back to a lightweight zero-dependency FVTT v14 `ApplicationV2`
 * panel when `nyahr-hub` is absent or inactive.
 */

import { MODULE_ID, SETTINGS } from "./constants.js";

export const SETTINGS_PANEL_ID = "nyahr-pf2e-rule-helper-settings";
export const SETTINGS_MENU_KEY = "settingsMenu";

export const SETTINGS_DEFAULTS = Object.freeze({
  [SETTINGS.ENABLED]: true,
  [SETTINGS.BILINGUAL_RULE_SELECT]: true,
  [SETTINGS.ENABLE_JSON_ASSIST]: true,
  [SETTINGS.ENABLE_WORKSHOP_BAR]: true,
  [SETTINGS.ENABLE_LIVE_ACTOR_SCAN]: true,
  [SETTINGS.MAX_SUGGESTIONS]: 24,
});

function loc(key, fallback, i18nRef = null) {
  const i18n = i18nRef || globalThis.game?.i18n;
  if (i18n && typeof i18n.localize === "function") {
    try {
      const val = i18n.localize(key);
      if (val && val !== key) return val;
    } catch {
      /* fall back to plain string */
    }
  }
  return fallback;
}

export const SETTINGS_PANEL_TABS = Object.freeze([
  Object.freeze({
    id: "editing",
    label: "NYAHR_RULE_HELPER.SettingsPanel.Tabs.Editing",
    icon: "fa-solid fa-code",
    description: "NYAHR_RULE_HELPER.SettingsPanel.TabDesc.Editing",
    columns: 1,
    sections: Object.freeze([
      Object.freeze({
        id: "core-assist",
        title: "NYAHR_RULE_HELPER.SettingsPanel.Sections.CoreAssist",
        items: Object.freeze([
          { key: SETTINGS.ENABLED },
          { key: SETTINGS.BILINGUAL_RULE_SELECT },
          { key: SETTINGS.ENABLE_JSON_ASSIST },
          { key: SETTINGS.ENABLE_WORKSHOP_BAR },
        ]),
      }),
    ]),
  }),
  Object.freeze({
    id: "suggestions",
    label: "NYAHR_RULE_HELPER.SettingsPanel.Tabs.Suggestions",
    icon: "fa-solid fa-magnifying-glass",
    description: "NYAHR_RULE_HELPER.SettingsPanel.TabDesc.Suggestions",
    columns: 1,
    sections: Object.freeze([
      Object.freeze({
        id: "catalog-scan",
        title: "NYAHR_RULE_HELPER.SettingsPanel.Sections.CatalogScan",
        items: Object.freeze([
          { key: SETTINGS.ENABLE_LIVE_ACTOR_SCAN },
          { key: SETTINGS.MAX_SUGGESTIONS },
        ]),
      }),
    ]),
  }),
]);

/**
 * Build the grouped settings panel specification consumed by `nyahr-hub` and local fallback.
 *
 * @param {object} [options]
 * @returns {object}
 */
export function buildRuleHelperSettingsPanelSpec(options = {}) {
  const i18nRef = options.gameRef?.i18n || globalThis.game?.i18n;
  return {
    id: SETTINGS_PANEL_ID,
    moduleId: MODULE_ID,
    title: loc("NYAHR_RULE_HELPER.SettingsMenu.WindowTitle", "Rule Element Helper Settings", i18nRef),
    subtitle: loc(
      "NYAHR_RULE_HELPER.SettingsMenu.WindowSubtitle",
      "Configure autocomplete, rule selector, JSON assist, and live catalog scanning.",
      i18nRef
    ),
    icon: "fa-solid fa-sliders",
    layout: "sidebar",
    columns: 1,
    width: 720,
    height: 480,
    initialTab: options.initialTab || "editing",
    gameRef: options.gameRef || undefined,
    onSettingChanged: options.onSettingChanged || undefined,
    tabs: SETTINGS_PANEL_TABS,
  };
}

/**
 * Return every setting key managed by the grouped settings panel.
 *
 * @returns {string[]}
 */
export function getPanelCoveredSettingKeys() {
  const keys = [];
  for (const tab of SETTINGS_PANEL_TABS) {
    for (const sec of tab.sections || []) {
      for (const item of sec.items || []) {
        if (item?.key) keys.push(item.key);
      }
    }
  }
  return keys;
}

/* ---------- Lightweight Standalone ApplicationV2 Fallback ---------- */

class FallbackApplicationV2 {
  constructor(options = {}) {
    this.options = options;
    this.rendered = false;
    this.element = null;
  }

  render() {
    this.rendered = true;
    return this;
  }

  async close() {
    this.rendered = false;
    this.element = null;
    return this;
  }

  bringToFront() {}
}

let activeFallbackPanel = null;

function readSettingConfig(gameRef, key) {
  const map = gameRef?.settings?.settings;
  if (!map) return null;
  const fullKey = `${MODULE_ID}.${key}`;
  return typeof map.get === "function" ? (map.get(fullKey) || null) : (map[fullKey] || null);
}

function readSettingValue(gameRef, key, fallback) {
  try {
    if (typeof gameRef?.settings?.get === "function") {
      const val = gameRef.settings.get(MODULE_ID, key);
      if (val !== undefined) return val;
    }
  } catch {
    /* ignore unregistered setting during early read */
  }
  return fallback;
}

function canEditSetting(cfg, gameRef) {
  const scope = cfg?.scope ?? "client";
  if (scope === "world") return Boolean(gameRef?.user?.isGM);
  return true;
}

function isSettingValueDifferent(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) > 1e-6;
  }
  return !Object.is(a, b);
}

/**
 * Render the standalone zero-dependency grouped settings UI into `containerEl`.
 *
 * @param {HTMLElement} containerEl
 * @param {object} [spec]
 * @param {object} [options]
 * @returns {HTMLElement}
 */
export function renderStandaloneSettingsDOM(
  containerEl,
  spec = buildRuleHelperSettingsPanelSpec(),
  options = {}
) {
  const doc = options.doc || containerEl?.ownerDocument || globalThis.document;
  const gameRef = options.gameRef || spec.gameRef || globalThis.game;
  const i18nRef = gameRef?.i18n;
  const tabs = Array.isArray(spec.tabs) && spec.tabs.length > 0 ? spec.tabs : SETTINGS_PANEL_TABS;
  const state = options.state || {
    activeTab: spec.initialTab || tabs[0].id,
    isResetting: false,
  };
  if (!tabs.some((t) => t.id === state.activeTab)) {
    state.activeTab = tabs[0].id;
  }

  const el = (tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const shell = el("div", "nyahr-rh-gsp-shell");
  shell.dataset.moduleId = MODULE_ID;

  const header = el("header", "nyahr-rh-gsp-header");
  header.appendChild(
    el("div", "nyahr-rh-gsp-title", loc(spec.title, "Rule Element Helper Settings", i18nRef))
  );
  if (spec.subtitle) {
    header.appendChild(el("p", "nyahr-rh-gsp-subtitle", loc(spec.subtitle, spec.subtitle, i18nRef)));
  }
  shell.appendChild(header);

  const nav = el("nav", "nyahr-rh-gsp-nav");
  nav.setAttribute?.("role", "tablist");
  for (const tab of tabs) {
    const btn = el("button", "nyahr-rh-gsp-tab");
    btn.type = "button";
    btn.dataset.tabId = tab.id;
    if (tab.id === state.activeTab) {
      btn.classList.add("is-active");
      btn.setAttribute?.("aria-selected", "true");
    } else {
      btn.setAttribute?.("aria-selected", "false");
    }
    if (tab.icon) {
      const icon = el("i", tab.icon);
      icon.setAttribute?.("aria-hidden", "true");
      btn.appendChild(icon);
    }
    btn.appendChild(el("span", "nyahr-rh-gsp-tab-label", loc(tab.label, tab.id, i18nRef)));
    btn.addEventListener("click", () => {
      if (state.activeTab === tab.id) return;
      state.activeTab = tab.id;
      renderStandaloneSettingsDOM(containerEl, spec, { ...options, doc, gameRef, state });
    });
    nav.appendChild(btn);
  }

  const pane = el("section", "nyahr-rh-gsp-pane");
  const activeTab = tabs.find((t) => t.id === state.activeTab) || tabs[0];
  if (activeTab.description) {
    pane.appendChild(
      el("p", "nyahr-rh-gsp-tab-desc", loc(activeTab.description, activeTab.description, i18nRef))
    );
  }

  const controlBindings = new Map();
  const syncControlsInPlace = (keys) => {
    for (const key of keys) {
      const binding = controlBindings.get(key);
      if (!binding) continue;
      const val = readSettingValue(gameRef, key, binding.defaultVal);
      if (binding.kind === "boolean") {
        binding.input.checked = Boolean(val);
        if (binding.stateEl) {
          binding.stateEl.textContent = Boolean(val)
            ? loc("NYAHR_RULE_HELPER.SettingsPanel.StateOn", "ON", i18nRef)
            : loc("NYAHR_RULE_HELPER.SettingsPanel.StateOff", "OFF", i18nRef);
        }
      } else if (binding.kind === "range" || binding.kind === "number") {
        const num = Number(val ?? binding.defaultVal);
        binding.input.value = String(num);
        if (binding.out) binding.out.textContent = String(num);
      } else {
        binding.input.value = String(val ?? "");
      }
    }
  };

  for (const sec of activeTab.sections || []) {
    const secEl = el("div", "nyahr-rh-gsp-section");
    secEl.dataset.sectionId = sec.id;
    if (sec.title) {
      secEl.appendChild(el("h3", "nyahr-rh-gsp-section-title", loc(sec.title, sec.id, i18nRef)));
    }
    const list = el("div", "nyahr-rh-gsp-list");

    for (const item of sec.items || []) {
      const cfg = readSettingConfig(gameRef, item.key);
      const defaultVal = cfg?.default !== undefined ? cfg.default : SETTINGS_DEFAULTS[item.key];
      const currentVal = readSettingValue(gameRef, item.key, defaultVal);
      const editable = canEditSetting(cfg, gameRef);

      const row = el("div", "nyahr-rh-gsp-row");
      row.dataset.settingKey = item.key;

      const meta = el("div", "nyahr-rh-gsp-meta");
      const labelText = loc(item.label || cfg?.name || item.key, item.key, i18nRef);
      const hintText = loc(item.hint || cfg?.hint || "", "", i18nRef);
      const inputId = `${SETTINGS_PANEL_ID}-${item.key}`;

      const labelEl = el("label", "nyahr-rh-gsp-label", labelText);
      labelEl.htmlFor = inputId;
      meta.appendChild(labelEl);
      if (hintText) {
        meta.appendChild(el("p", "nyahr-rh-gsp-hint", hintText));
      }
      if (!editable) {
        meta.appendChild(
          el("span", "nyahr-rh-gsp-lock", loc("NYAHR_RULE_HELPER.SettingsPanel.GmOnly", "GM Only", i18nRef))
        );
      }
      row.appendChild(meta);

      const control = el("div", "nyahr-rh-gsp-control");
      const write = async (nextVal) => {
        if (!editable || typeof gameRef?.settings?.set !== "function") return;
        await gameRef.settings.set(MODULE_ID, item.key, nextVal);
        spec.onSettingChanged?.(item.key, nextVal);
      };

      const isBoolean = cfg?.type === Boolean || typeof defaultVal === "boolean";
      const isNumber = cfg?.type === Number || typeof defaultVal === "number";
      const choices = item.choices || cfg?.choices;

      if (choices && typeof choices === "object") {
        const select = el("select", "nyahr-rh-gsp-select");
        select.id = inputId;
        select.name = item.key;
        select.disabled = !editable;
        for (const [valKey, choiceLabel] of Object.entries(choices)) {
          const opt = el("option", "", loc(choiceLabel, String(choiceLabel), i18nRef));
          opt.value = valKey;
          if (String(currentVal) === String(valKey)) opt.selected = true;
          select.appendChild(opt);
        }
        select.addEventListener("change", () => write(select.value));
        controlBindings.set(item.key, { kind: "select", input: select, defaultVal });
        control.appendChild(select);
      } else if (isBoolean) {
        const wrap = el("label", "nyahr-rh-gsp-toggle");
        const input = el("input", "nyahr-rh-gsp-checkbox");
        input.id = inputId;
        input.name = item.key;
        input.type = "checkbox";
        input.checked = Boolean(currentVal);
        input.disabled = !editable;
        const stateEl = el(
          "span",
          "nyahr-rh-gsp-state",
          Boolean(currentVal)
            ? loc("NYAHR_RULE_HELPER.SettingsPanel.StateOn", "ON", i18nRef)
            : loc("NYAHR_RULE_HELPER.SettingsPanel.StateOff", "OFF", i18nRef)
        );
        input.addEventListener("change", () => {
          stateEl.textContent = input.checked
            ? loc("NYAHR_RULE_HELPER.SettingsPanel.StateOn", "ON", i18nRef)
            : loc("NYAHR_RULE_HELPER.SettingsPanel.StateOff", "OFF", i18nRef);
          return write(Boolean(input.checked));
        });
        wrap.appendChild(input);
        wrap.appendChild(stateEl);
        controlBindings.set(item.key, { kind: "boolean", input, stateEl, defaultVal });
        control.appendChild(wrap);
      } else if (isNumber && (item.range || cfg?.range)) {
        const range = item.range || cfg.range;
        const wrap = el("div", "nyahr-rh-gsp-range-wrap");
        const input = el("input", "nyahr-rh-gsp-range");
        input.id = inputId;
        input.name = item.key;
        input.type = "range";
        input.min = String(range.min ?? 8);
        input.max = String(range.max ?? 60);
        input.step = String(range.step ?? 1);
        input.value = String(Number(currentVal ?? defaultVal));
        input.disabled = !editable;
        const out = el("span", "nyahr-rh-gsp-range-val", input.value);
        input.addEventListener("input", () => {
          out.textContent = input.value;
        });
        input.addEventListener("change", () => {
          const parsed = Number(input.value);
          out.textContent = String(parsed);
          return write(parsed);
        });
        wrap.appendChild(input);
        wrap.appendChild(out);
        controlBindings.set(item.key, { kind: "range", input, out, defaultVal });
        control.appendChild(wrap);
      } else if (isNumber) {
        const input = el("input", "nyahr-rh-gsp-input");
        input.id = inputId;
        input.name = item.key;
        input.type = "number";
        input.value = String(Number(currentVal ?? defaultVal));
        input.disabled = !editable;
        input.addEventListener("change", () => write(Number(input.value)));
        controlBindings.set(item.key, { kind: "number", input, defaultVal });
        control.appendChild(input);
      } else {
        const input = el("input", "nyahr-rh-gsp-input");
        input.id = inputId;
        input.name = item.key;
        input.type = "text";
        input.value = String(currentVal ?? "");
        input.disabled = !editable;
        input.addEventListener("change", () => write(input.value.trim()));
        controlBindings.set(item.key, { kind: "text", input, defaultVal });
        control.appendChild(input);
      }

      row.appendChild(control);
      list.appendChild(row);
    }

    secEl.appendChild(list);
    pane.appendChild(secEl);
  }

  const body = el("div", "nyahr-rh-gsp-body");
  body.appendChild(nav);
  body.appendChild(pane);
  shell.appendChild(body);

  const footer = el("footer", "nyahr-rh-gsp-footer");
  footer.appendChild(
    el(
      "span",
      "nyahr-rh-gsp-note",
      loc("NYAHR_RULE_HELPER.SettingsPanel.AutoSaveNote", "Changes save immediately.", i18nRef)
    )
  );

  const actions = el("div", "nyahr-rh-gsp-actions");
  const resetTabBtn = el(
    "button",
    "nyahr-rh-gsp-btn",
    loc("NYAHR_RULE_HELPER.SettingsPanel.ResetTab", "Reset Tab", i18nRef)
  );
  resetTabBtn.type = "button";
  resetTabBtn.dataset.action = "reset-tab";

  const resetAllBtn = el(
    "button",
    "nyahr-rh-gsp-btn",
    loc("NYAHR_RULE_HELPER.SettingsPanel.ResetAll", "Reset All", i18nRef)
  );
  resetAllBtn.type = "button";
  resetAllBtn.dataset.action = "reset-all";

  const runReset = async (targetKeys) => {
    if (state.isResetting || typeof gameRef?.settings?.set !== "function") return;
    state.isResetting = true;
    resetTabBtn.disabled = true;
    resetAllBtn.disabled = true;
    const changed = [];
    try {
      for (const key of targetKeys) {
        const cfg = readSettingConfig(gameRef, key);
        if (!canEditSetting(cfg, gameRef)) continue;
        const def = cfg?.default !== undefined ? cfg.default : SETTINGS_DEFAULTS[key];
        if (def === undefined) continue;
        const cur = readSettingValue(gameRef, key, def);
        if (!isSettingValueDifferent(cur, def)) continue;
        await gameRef.settings.set(MODULE_ID, key, def);
        spec.onSettingChanged?.(key, def);
        changed.push(key);
      }
      if (changed.length > 0) syncControlsInPlace(changed);
    } finally {
      state.isResetting = false;
      resetTabBtn.disabled = false;
      resetAllBtn.disabled = false;
    }
  };

  resetTabBtn.addEventListener("click", () => {
    const keys = [];
    for (const sec of activeTab.sections || []) {
      for (const item of sec.items || []) {
        if (item?.key) keys.push(item.key);
      }
    }
    return runReset(keys);
  });

  resetAllBtn.addEventListener("click", () => runReset(getPanelCoveredSettingKeys()));

  actions.appendChild(resetTabBtn);
  actions.appendChild(resetAllBtn);

  if (typeof options.onClose === "function") {
    const doneBtn = el(
      "button",
      "nyahr-rh-gsp-btn is-primary",
      loc("NYAHR_RULE_HELPER.SettingsPanel.Done", "Done", i18nRef)
    );
    doneBtn.type = "button";
    doneBtn.dataset.action = "done";
    doneBtn.addEventListener("click", () => options.onClose());
    actions.appendChild(doneBtn);
  }

  footer.appendChild(actions);
  shell.appendChild(footer);

  containerEl.replaceChildren(shell);
  return shell;
}

/**
 * Build a lightweight FVTT v14 `ApplicationV2` subclass for standalone fallback mode.
 *
 * @param {object} [spec]
 */
export function createStandaloneSettingsAppClass(spec = buildRuleHelperSettingsPanelSpec()) {
  const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? FallbackApplicationV2;
  return class NyahrRuleHelperStandaloneSettingsApp extends Base {
    static DEFAULT_OPTIONS = {
      id: `${SETTINGS_PANEL_ID}-standalone`,
      classes: ["nyahr-rh-gsp-app"],
      tag: "div",
      position: { width: spec.width || 720, height: spec.height || 480 },
      window: {
        resizable: true,
        minimizable: true,
        icon: spec.icon || "fa-solid fa-sliders",
        title: spec.title || "Rule Element Helper Settings",
      },
    };

    constructor(options = {}) {
      super(options);
      this.spec = spec;
      this.uiState = { activeTab: options.tab || spec.initialTab || "editing", isResetting: false };
    }

    get title() {
      return loc(this.spec.title, "Rule Element Helper Settings", this.spec.gameRef?.i18n);
    }

    async _prepareContext() {
      return { spec: this.spec, uiState: this.uiState };
    }

    async _renderHTML() {
      const doc = this.element?.ownerDocument || globalThis.document;
      const host = doc.createElement("div");
      host.className = "nyahr-rh-gsp-root";
      renderStandaloneSettingsDOM(host, this.spec, {
        doc,
        state: this.uiState,
        gameRef: this.spec.gameRef,
        onClose: () => this.close(),
      });
      return host;
    }

    _replaceHTML(result, content) {
      content.replaceChildren(result);
    }

    async close(options) {
      if (activeFallbackPanel === this) activeFallbackPanel = null;
      return super.close(options);
    }
  };
}

/**
 * Create the `registerMenu` launcher `ApplicationV2` subclass that routes clicks directly
 * to `openRuleHelperSettingsPanel` (reusing `nyahr-hub` when active, else standalone fallback).
 *
 * @param {object} [launcherOptions]
 */
export function createSettingsMenuLauncherClass(launcherOptions = {}) {
  const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? FallbackApplicationV2;
  return class NyahrRuleHelperSettingsMenuLauncher extends Base {
    static DEFAULT_OPTIONS = {
      id: `${SETTINGS_PANEL_ID}-launcher`,
      classes: ["nyahr-rh-gsp-launcher"],
      tag: "div",
    };

    render() {
      openRuleHelperSettingsPanel(null, {
        gameRef: launcherOptions.gameRef || globalThis.game,
        onSettingChanged: launcherOptions.onSettingChanged,
      });
      return this;
    }
  };
}

/**
 * Open the grouped Rule Element Helper settings panel.
 * Delegates to `nyahr-hub`'s shared `openGroupedSettingsPanel` when active,
 * otherwise opens the self-contained zero-dependency FVTT v14 `ApplicationV2` fallback.
 *
 * @param {string | null} [tabId=null]
 * @param {object} [options={}]
 */
export function openRuleHelperSettingsPanel(tabId = null, options = {}) {
  const gameRef = options.gameRef || globalThis.game;
  const hasExplicitTab = typeof tabId === "string" && tabId.length > 0;
  const preservedTab = activeFallbackPanel?.uiState?.activeTab || "editing";
  const spec = buildRuleHelperSettingsPanelSpec({
    initialTab: hasExplicitTab ? tabId : preservedTab,
    gameRef,
    onSettingChanged: options.onSettingChanged,
  });

  const hubMod = gameRef?.modules?.get?.("nyahr-hub");
  const hubOpen = hubMod?.active ? hubMod?.api?.openGroupedSettingsPanel : null;
  if (typeof hubOpen === "function") {
    return hubOpen(spec, { tab: hasExplicitTab ? tabId : undefined });
  }

  if (!activeFallbackPanel) {
    const AppClass = createStandaloneSettingsAppClass(spec);
    activeFallbackPanel = new AppClass({ tab: spec.initialTab });
  } else {
    activeFallbackPanel.spec = spec;
    if (hasExplicitTab) {
      activeFallbackPanel.uiState.activeTab = tabId;
    }
  }

  try {
    activeFallbackPanel.render({ force: true });
  } catch {
    activeFallbackPanel.render(true);
  }
  activeFallbackPanel.bringToFront?.();
  return activeFallbackPanel;
}

/**
 * Reset singleton fallback reference (for clean multi-harness unit tests).
 */
export function resetFallbackSettingsPanelState() {
  activeFallbackPanel = null;
}
