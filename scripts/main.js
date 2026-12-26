import { AutocompletePopover } from "./autocomplete-popover.js";
import { MODULE_ID, SETTINGS } from "./constants.js";
import { RuntimeCatalog } from "./runtime-catalog.js";
import {
  SETTINGS_MENU_KEY,
  createSettingsMenuLauncherClass,
  openRuleHelperSettingsPanel,
} from "./settings-panel.js";
import { SheetEnhancer } from "./sheet-enhancer.js";
import { WorkshopModal } from "./workshop-modal.js";

let catalog = null;
let popover = null;
let workshop = null;
let enhancer = null;

export function readSettings(gameRef = globalThis.game) {
  const get = (key, fallback) => {
    try {
      if (typeof gameRef?.settings?.get !== "function") return fallback;
      const val = gameRef.settings.get(MODULE_ID, key);
      return val === undefined ? fallback : val;
    } catch {
      return fallback;
    }
  };
  return {
    enabled: Boolean(get(SETTINGS.ENABLED, true)),
    bilingualRuleSelect: Boolean(get(SETTINGS.BILINGUAL_RULE_SELECT, true)),
    enableJsonAssist: Boolean(get(SETTINGS.ENABLE_JSON_ASSIST, true)),
    enableWorkshopBar: Boolean(get(SETTINGS.ENABLE_WORKSHOP_BAR, true)),
    enableLiveActorScan: Boolean(get(SETTINGS.ENABLE_LIVE_ACTOR_SCAN, true)),
    maxSuggestions: Math.max(8, Math.min(80, Number(get(SETTINGS.MAX_SUGGESTIONS, 24)) || 24)),
  };
}

export function registerModuleSettings(gameRef = globalThis.game) {
  const settingsApi = gameRef?.settings;
  if (!settingsApi || typeof settingsApi.register !== "function") return;

  // Core native settings (`config: true` kept to 3 essential toggles; all 6 keys preserved intact)
  settingsApi.register(MODULE_ID, SETTINGS.ENABLED, {
    name: "NYAHR_RULE_HELPER.Settings.Enabled.Name",
    hint: "NYAHR_RULE_HELPER.Settings.Enabled.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  settingsApi.register(MODULE_ID, SETTINGS.ENABLE_WORKSHOP_BAR, {
    name: "NYAHR_RULE_HELPER.Settings.EnableWorkshopBar.Name",
    hint: "NYAHR_RULE_HELPER.Settings.EnableWorkshopBar.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  settingsApi.register(MODULE_ID, SETTINGS.ENABLE_JSON_ASSIST, {
    name: "NYAHR_RULE_HELPER.Settings.EnableJsonAssist.Name",
    hint: "NYAHR_RULE_HELPER.Settings.EnableJsonAssist.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  // Secondary settings managed inside the grouped settings panel (`config: false`, keys unchanged)
  settingsApi.register(MODULE_ID, SETTINGS.BILINGUAL_RULE_SELECT, {
    name: "NYAHR_RULE_HELPER.Settings.BilingualRuleSelect.Name",
    hint: "NYAHR_RULE_HELPER.Settings.BilingualRuleSelect.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: true,
  });

  settingsApi.register(MODULE_ID, SETTINGS.ENABLE_LIVE_ACTOR_SCAN, {
    name: "NYAHR_RULE_HELPER.Settings.EnableLiveActorScan.Name",
    hint: "NYAHR_RULE_HELPER.Settings.EnableLiveActorScan.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: true,
  });

  settingsApi.register(MODULE_ID, SETTINGS.MAX_SUGGESTIONS, {
    name: "NYAHR_RULE_HELPER.Settings.MaxSuggestions.Name",
    hint: "NYAHR_RULE_HELPER.Settings.MaxSuggestions.Hint",
    scope: "client",
    config: false,
    type: Number,
    range: { min: 8, max: 60, step: 2 },
    default: 24,
  });

  if (typeof settingsApi.registerMenu === "function") {
    settingsApi.registerMenu(MODULE_ID, SETTINGS_MENU_KEY, {
      name: "NYAHR_RULE_HELPER.SettingsMenu.Name",
      label: "NYAHR_RULE_HELPER.SettingsMenu.Label",
      hint: "NYAHR_RULE_HELPER.SettingsMenu.Hint",
      icon: "fa-solid fa-sliders",
      type: createSettingsMenuLauncherClass({ gameRef }),
      restricted: false,
    });
  }
}

if (typeof globalThis.Hooks?.once === "function") {
  globalThis.Hooks.once("init", () => {
    if (globalThis.game?.system?.id !== "pf2e") return;
    registerModuleSettings(globalThis.game);
  });

  globalThis.Hooks.once("ready", () => {
    if (globalThis.game?.system?.id !== "pf2e") return;

    catalog = new RuntimeCatalog();
    popover = new AutocompletePopover(catalog, readSettings);
    workshop = new WorkshopModal(catalog, readSettings);
    enhancer = new SheetEnhancer(catalog, popover, workshop, readSettings);

    // Warm base bilingual catalog lazily after game ready
    try {
      catalog.getBaseCatalog();
    } catch (err) {
      console.warn(`[${MODULE_ID}] Failed to warm base catalog:`, err);
    }

    // Expose public module API for macros/debugging
    const mod = globalThis.game?.modules?.get?.(MODULE_ID);
    if (mod) {
      const healthCheck = () => ({
        ok: true,
        moduleId: MODULE_ID,
        version: String(mod.version || "1.0.1"),
        activeTickers: 0,
        webglContexts: 0,
        warnings: [],
      });
      mod.api = {
        catalog,
        popover,
        workshop,
        enhancer,
        openWorkshop: (item = null) => workshop.open({ item, initialTab: "templates" }),
        openDictionary: (item = null) => workshop.open({ item, initialTab: "dict" }),
        openSettingsPanel: (tab = null) =>
          openRuleHelperSettingsPanel(tab, { gameRef: globalThis.game }),
        refreshCatalog: () => catalog.invalidate(),
        healthCheck,
        mcp: Object.freeze({ healthCheck }),
      };
    }

    // Enhance any item sheets that may already be open at ready time
    for (const win of Object.values(globalThis.ui?.windows || {})) {
      if (win?.document?.documentName === "Item" && win.element) {
        enhancer.enhanceItemSheet(win, win.element);
      }
    }
    for (const app of globalThis.foundry?.applications?.instances?.values?.() || []) {
      if (app?.document?.documentName === "Item" && app.element) {
        enhancer.enhanceItemSheet(app, app.element);
      }
    }

    console.log(
      `[${MODULE_ID}] PF2e Rule Element Bilingual Helper ready (Foundry ${globalThis.game.version}, PF2e ${globalThis.game.system.version}).`
    );
  });
}

if (typeof globalThis.Hooks?.on === "function") {
  // Foundry v14 PF2e ItemSheetPF2e (Application v1) fires `renderItemSheet` & `renderItemSheetPF2e`
  globalThis.Hooks.on("renderItemSheet", (app, html) => {
    enhancer?.enhanceItemSheet(app, html);
  });

  // Forward compatibility if future PF2e migrates ItemSheetPF2e to ApplicationV2
  globalThis.Hooks.on("renderItemSheetPF2e", (app, html) => {
    enhancer?.enhanceItemSheet(app, html);
  });

  globalThis.Hooks.on("closeItemSheet", () => {
    popover?.close();
  });
}
