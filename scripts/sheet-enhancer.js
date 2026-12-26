import {
  FIELD_MODES,
  getEntryDesc,
  getEntryLabel,
  isChineseLocale,
  loc,
  locFmt,
} from "./constants.js";
import { findCodeMirrorView } from "./autocomplete-popover.js";
import { mapFieldNameToMode, searchEntries, validateRuleElement } from "./search-engine.js";

/**
 * Extract the leaf field name from a PF2e rule form input `name` attribute.
 * Example: `"system.rules.0.selector"` -> `"selector"`.
 * @param {string | null | undefined} nameAttr
 * @returns {{ index: number | null, fieldName: string | null, isRawRuleJson: boolean }}
 */
export function parseRuleInputName(nameAttr) {
  if (!nameAttr || typeof nameAttr !== "string") {
    return { index: null, fieldName: null, isRawRuleJson: false };
  }
  const rawMatch = nameAttr.match(/^system\.rules\.(\d+)$/);
  if (rawMatch) {
    return { index: Number(rawMatch[1]), fieldName: null, isRawRuleJson: true };
  }
  const fieldMatch = nameAttr.match(/^system\.rules\.(\d+)\.(.+)$/);
  if (fieldMatch) {
    const rest = fieldMatch[2];
    const parts = rest.split(".");
    return {
      index: Number(fieldMatch[1]),
      fieldName: parts[parts.length - 1],
      isRawRuleJson: false,
    };
  }
  return { index: null, fieldName: null, isRawRuleJson: false };
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Attach a subtle inline quick-trigger button cleanly next to an input or inside a Tagify host.
 * @param {HTMLElement} targetOrHost
 * @param {string} title
 * @param {() => void} onClick
 * @param {"after" | "inside"} [placement]
 */
function attachFieldTriggerButton(targetOrHost, title, onClick, placement = "inside") {
  if (!targetOrHost) return;
  if (placement === "after") {
    if (targetOrHost.nextElementSibling?.classList?.contains("nyahr-rh-field-trigger")) return;
  } else {
    if (targetOrHost.querySelector(":scope > .nyahr-rh-field-trigger")) return;
    const computed = window.getComputedStyle(targetOrHost);
    if (computed.position === "static") {
      targetOrHost.classList.add("nyahr-rh-rel-host");
    }
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "nyahr-rh-field-trigger";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.innerHTML = '<i class="fa-solid fa-sparkles" inert></i>';
  btn.addEventListener("mousedown", (e) => {
    e.preventDefault();
  });
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  if (placement === "after") {
    targetOrHost.insertAdjacentElement("afterend", btn);
  } else {
    targetOrHost.appendChild(btn);
  }
}

/**
 * Enhance PF2e ItemSheet Rules tabs with:
 *  - Bilingual Tagify / Input / Textarea / CodeMirror 6 autocomplete
 *  - Bilingual searchable Add-Rule-Element picker
 *  - Live JSON schema validation bar
 *  - Rule Workshop toolbar (Templates, Dictionary, One-click Lint)
 */
export class SheetEnhancer {
  /**
   * @param {import("./runtime-catalog.js").RuntimeCatalog} catalog
   * @param {import("./autocomplete-popover.js").AutocompletePopover} popover
   * @param {import("./workshop-modal.js").WorkshopModal} workshop
   * @param {() => Record<string, any>} getConfig
   */
  constructor(catalog, popover, workshop, getConfig) {
    this.catalog = catalog;
    this.popover = popover;
    this.workshop = workshop;
    this.getConfig = getConfig;
  }

  /**
   * Main entry point called from Foundry `renderItemSheet` / `renderItemSheetPF2e` hooks.
   * Supports both v1 jQuery `html` and v2 raw `HTMLElement`.
   * @param {any} app
   * @param {any} html
   */
  enhanceItemSheet(app, html) {
    const cfg = this.getConfig();
    if (!cfg.enabled && !cfg.bilingualRuleSelect && !cfg.enableWorkshopBar && !cfg.enableJsonAssist) {
      return;
    }

    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root || !(root instanceof HTMLElement)) return;

    const item = app?.item || app?.document;
    if (!item) return;

    const rulesTab = root.querySelector('.tab[data-tab="rules"], section.tab.rules, .tab.rules');
    if (!rulesTab) return;

    // 1. Full-rule CodeMirror 6 editor mode (`section.rule-editing`)
    const ruleEditing = rulesTab.querySelector("section.rule-editing");
    if (ruleEditing) {
      if (cfg.enableJsonAssist) {
        this._enhanceCodeMirrorEditor(ruleEditing, item, app);
      }
      return;
    }

    // 2. Workshop Toolbar (Templates / Dictionary / Lint)
    if (cfg.enableWorkshopBar) {
      this._injectWorkshopBar(rulesTab, item, app);
    }

    // 3. Individual Rule Forms (Tagify, Inputs, Textareas)
    if (cfg.enabled || cfg.enableJsonAssist) {
      const ruleForms = rulesTab.querySelectorAll("section.rule-form");
      for (const formEl of ruleForms) {
        this._enhanceRuleForm(formEl, item, cfg);
      }
    }

    // 4. Bilingual Searchable Add-Rule-Element Picker
    if (cfg.bilingualRuleSelect) {
      this._enhanceAddRulePicker(rulesTab, item, app);
    }
  }

  /**
   * Enhance all inputs inside a single `<section class="rule-form" data-key="..." data-idx="...">`.
   */
  _enhanceRuleForm(formEl, item, cfg) {
    const ruleKey = formEl.dataset?.key || "";

    // A. Tagify hosts (`<tagify-tags>` and `input.pf2e-tagify` with live `__tagify`)
    const tagifyHosts = formEl.querySelectorAll("tagify-tags");
    for (const host of tagifyHosts) {
      this._bindTagifyHost(host, ruleKey, item, cfg);
    }

    // Also catch standalone `input.pf2e-tagify` not inside `<tagify-tags>`
    const standaloneTagifyInputs = formEl.querySelectorAll("input.pf2e-tagify");
    for (const inp of standaloneTagifyInputs) {
      if (inp.closest("tagify-tags")) continue;
      const tagify = inp.__tagify || inp._tagify || inp.tagify;
      if (tagify?.DOM?.input) {
        this._bindTagifyInstance(inp, tagify, ruleKey, item, cfg);
      }
    }

    // B. Standard <input> and <textarea> fields
    const fields = formEl.querySelectorAll('input[type="text"], input:not([type]), textarea');
    for (const fieldEl of fields) {
      // Skip Tagify's hidden backing input
      if (fieldEl.closest("tagify-tags") || fieldEl.__tagify || fieldEl._tagify) continue;
      if (fieldEl.readOnly || fieldEl.disabled) continue;

      const nameAttr = fieldEl.getAttribute("name") || "";
      const parsed = parseRuleInputName(nameAttr);

      // Raw JSON textarea mode (`<textarea name="system.rules.0">`)
      if (fieldEl.tagName === "TEXTAREA" && parsed.isRawRuleJson) {
        if (cfg.enableJsonAssist) {
          this._enhanceRawJsonTextarea(fieldEl, ruleKey, item);
        }
        continue;
      }

      if (!cfg.enabled) continue;

      let mode = mapFieldNameToMode(parsed.fieldName, ruleKey);
      if (!mode) {
        // Fallback detection by CSS classes PF2e uses
        if (fieldEl.classList.contains("selector-list")) mode = FIELD_MODES.SELECTOR;
        else if (fieldEl.classList.contains("damage-type")) mode = FIELD_MODES.DAMAGE_TYPE;
        else mode = FIELD_MODES.STRING_INJECTION;
      }

      const isTriggerOnly =
        mode === FIELD_MODES.FORMULA ||
        mode === FIELD_MODES.NOTE_TEXT ||
        mode === FIELD_MODES.STRING_INJECTION;

      const descriptor = {
        targetEl: fieldEl,
        containerEl: fieldEl,
        editorKind: fieldEl.tagName === "TEXTAREA" ? "textarea" : "input",
        mode,
        ruleKey,
        item,
        triggerOnly: isTriggerOnly,
      };

      this.popover.bindField(descriptor);

      // Add subtle visual indicator & quick-browse trigger on high-value fields
      const highValueModes = new Set([
        FIELD_MODES.SELECTOR,
        FIELD_MODES.BASE_SPEED_SELECTOR,
        FIELD_MODES.SENSE_SELECTOR,
        FIELD_MODES.FORMULA,
        FIELD_MODES.PREDICATE,
        FIELD_MODES.DAMAGE_TYPE,
        FIELD_MODES.IWR_TYPE,
        FIELD_MODES.AEL_PATH,
        FIELD_MODES.ITEM_ALT_PROPERTY,
        FIELD_MODES.DAMAGE_ALT_PROPERTY,
        FIELD_MODES.ADJUST_STRIKE_PROPERTY,
        FIELD_MODES.UUID,
        FIELD_MODES.NOTE_TEXT,
      ]);

      if (highValueModes.has(mode)) {
        fieldEl.classList.add("nyahr-rh-enhanced-input");
        const hint =
          mode === FIELD_MODES.FORMULA
            ? loc("NYAHR_RULE_HELPER.UI.FieldHintFormula", "Browse @ variables and formulas (or type @ / {, Ctrl+Space)")
            : mode === FIELD_MODES.PREDICATE
              ? loc("NYAHR_RULE_HELPER.UI.FieldHintPredicate", "Browse predicates and live actor RollOptions (Ctrl+Space)")
              : loc("NYAHR_RULE_HELPER.UI.FieldHintGeneric", "Browse autocomplete suggestions (Ctrl+Space)");
        const parentHost = fieldEl.parentElement;
        if (parentHost?.classList?.contains("attached-input")) {
          attachFieldTriggerButton(parentHost, hint, () => this.popover.triggerManually(descriptor), "inside");
        } else if (
          parentHost &&
          (parentHost.classList.contains("form-fields") || parentHost.classList.contains("form-group"))
        ) {
          attachFieldTriggerButton(fieldEl, hint, () => this.popover.triggerManually(descriptor), "after");
        }
      }
    }
  }

  /**
   * Bind a `<tagify-tags>` custom element (retrying one frame if Tagify initializes asynchronously).
   */
  _bindTagifyHost(host, ruleKey, item, cfg, attempt = 0) {
    if (!cfg.enabled) return;
    const innerInput = host.querySelector("input");
    const tagify = innerInput?.__tagify || innerInput?._tagify || innerInput?.tagify;
    if (!tagify?.DOM?.input) {
      if (attempt < 4) {
        requestAnimationFrame(() => this._bindTagifyHost(host, ruleKey, item, cfg, attempt + 1));
      }
      return;
    }
    this._bindTagifyInstance(host, tagify, ruleKey, item, cfg);
  }

  _bindTagifyInstance(hostEl, tagify, ruleKey, item, cfg) {
    if (!cfg.enabled) return;
    const nameAttr = hostEl.getAttribute("name") || tagify.DOM?.originalInput?.getAttribute("name") || "";
    const parsed = parseRuleInputName(nameAttr);
    let mode = mapFieldNameToMode(parsed.fieldName, ruleKey);
    if (!mode) {
      if (hostEl.classList.contains("selector-list")) mode = FIELD_MODES.SELECTOR;
      else if (hostEl.classList.contains("damage-type")) mode = FIELD_MODES.DAMAGE_TYPE;
      else mode = FIELD_MODES.SELECTOR;
    }

    const descriptor = {
      targetEl: tagify.DOM.input,
      containerEl: tagify.DOM.scope || hostEl,
      editorKind: "tagify",
      tagify,
      mode,
      ruleKey,
      item,
      triggerOnly: false,
    };

    this.popover.bindField(descriptor);
    tagify.DOM.scope?.classList.add("nyahr-rh-enhanced-tagify");

    const wrapper = hostEl.closest(".attached-input, .form-fields") || hostEl.parentElement;
    if (wrapper) {
      attachFieldTriggerButton(
        wrapper,
        loc("NYAHR_RULE_HELPER.UI.FieldHintTagify", "Browse all available suggestions (or type directly / press Ctrl+Space)"),
        () => this.popover.triggerManually(descriptor)
      );
    }
  }

  /**
   * Enhance raw JSON `<textarea name="system.rules.N">` with autocomplete + live schema validation.
   */
  _enhanceRawJsonTextarea(textarea, ruleKey, item) {
    if (textarea.dataset.nyahrRhJsonBound) return;
    textarea.dataset.nyahrRhJsonBound = "1";
    const statusEl = document.createElement("div");
    statusEl.className = "nyahr-rh-json-status";

    const updateStatus = () => {
      const meta = this.catalog.getBaseCatalog().ruleElements;
      const res = validateRuleElement(textarea.value, meta);
      this._renderValidationBar(statusEl, res);
    };

    const descriptor = {
      targetEl: textarea,
      containerEl: textarea,
      editorKind: "textarea",
      mode: FIELD_MODES.JSON_CODE,
      ruleKey,
      item,
      triggerOnly: false,
      onAfterInsert: updateStatus,
    };

    this.popover.bindField(descriptor);
    textarea.addEventListener("input", updateStatus);
    textarea.classList.add("nyahr-rh-json-textarea");

    if (!textarea.nextElementSibling?.classList?.contains("nyahr-rh-json-status")) {
      textarea.insertAdjacentElement("afterend", statusEl);
    }
    updateStatus();
  }

  /**
   * Enhance PF2e 8.7.1 CodeMirror 6 full-rule JSON editor (`section.rule-editing`).
   */
  _enhanceCodeMirrorEditor(sectionEl, item, app, attempt = 0) {
    const cmEditor = sectionEl.querySelector(".cm-editor");
    const cmContent = cmEditor?.querySelector(".cm-content");
    const view = findCodeMirrorView(cmEditor);

    if (!cmContent || !view) {
      if (attempt < 6) {
        requestAnimationFrame(() => this._enhanceCodeMirrorEditor(sectionEl, item, app, attempt + 1));
      }
      return;
    }

    if (sectionEl.dataset.nyahrRhCmBound) return;
    sectionEl.dataset.nyahrRhCmBound = "1";

    const editingRule = app?.editingRuleElement;
    const ruleKey = editingRule?.key || "";

    // Validation & quick-action bar
    let bar = sectionEl.querySelector(".nyahr-rh-cm-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "nyahr-rh-cm-bar";
      bar.innerHTML = `
        <div class="nyahr-rh-json-status"></div>
        <div class="nyahr-rh-cm-actions">
          <button type="button" class="nyahr-rh-mini-btn" data-act="suggest" title="${esc(loc("NYAHR_RULE_HELPER.UI.CmSuggestTitle", "Open autocomplete suggestions (Ctrl+Space)"))}">
            <i class="fa-solid fa-sparkles" inert></i> ${esc(loc("NYAHR_RULE_HELPER.UI.CmSuggestBtn", "Suggest"))}
          </button>
          <button type="button" class="nyahr-rh-mini-btn" data-act="format" title="${esc(loc("NYAHR_RULE_HELPER.UI.CmFormatTitle", "Format and indent JSON"))}">
            <i class="fa-solid fa-wand-magic-sparkles" inert></i> ${esc(loc("NYAHR_RULE_HELPER.UI.CmFormatBtn", "Format"))}
          </button>
          <button type="button" class="nyahr-rh-mini-btn" data-act="dict" title="${esc(loc("NYAHR_RULE_HELPER.UI.CmDictTitle", "Open PF2e Rule Element Reference"))}">
            <i class="fa-solid fa-book-open" inert></i> ${esc(loc("NYAHR_RULE_HELPER.UI.CmDictBtn", "Dictionary"))}
          </button>
        </div>
      `;
      const controls = sectionEl.querySelector(".item-controls");
      if (controls) controls.insertAdjacentElement("beforebegin", bar);
      else sectionEl.appendChild(bar);
    }

    const statusEl = bar.querySelector(".nyahr-rh-json-status");
    const updateStatus = () => {
      const text = view.state.doc.toString();
      const meta = this.catalog.getBaseCatalog().ruleElements;
      const res = validateRuleElement(text, meta);
      this._renderValidationBar(statusEl, res);
    };

    const descriptor = {
      targetEl: cmContent,
      containerEl: cmEditor,
      editorKind: "codemirror",
      mode: FIELD_MODES.JSON_CODE,
      ruleKey,
      item,
      triggerOnly: false,
      onAfterInsert: updateStatus,
    };

    this.popover.bindField(descriptor);

    // Re-validate on edits inside CM6
    if (!cmContent.dataset.nyahrRhLintBound) {
      cmContent.dataset.nyahrRhLintBound = "1";
      let timer = null;
      const scheduleValidate = () => {
        clearTimeout(timer);
        timer = setTimeout(updateStatus, 120);
      };
      cmContent.addEventListener("input", scheduleValidate);
      cmContent.addEventListener("keyup", scheduleValidate);
    }

    // Bind bar actions
    bar.querySelector('[data-act="suggest"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      this.popover.triggerManually(descriptor);
    });
    bar.querySelector('[data-act="format"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      const raw = view.state.doc.toString();
      try {
        const pretty = JSON.stringify(JSON.parse(raw), null, 2);
        view.dispatch({ changes: { from: 0, to: raw.length, insert: pretty } });
        updateStatus();
      } catch (err) {
        globalThis.ui?.notifications?.warn?.(
          locFmt(
            "NYAHR_RULE_HELPER.UI.CmFormatError",
            { error: err instanceof Error ? err.message : String(err) },
            "Cannot format: invalid JSON syntax ({error})"
          )
        );
      }
    });
    bar.querySelector('[data-act="dict"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      this.workshop.open({ item, app, initialTab: "dict" });
    });

    updateStatus();
  }

  _renderValidationBar(statusEl, res) {
    if (!statusEl) return;
    if (res.ok && res.warnings.length === 0) {
      statusEl.className = "nyahr-rh-json-status is-ok";
      const okMsg = locFmt(
        "NYAHR_RULE_HELPER.UI.SchemaValidBar",
        { ruleSuffix: res.ruleKey ? ` (${res.ruleKey})` : "" },
        "Schema valid{ruleSuffix} · Type inside quotes or @ / { to autocomplete, Ctrl+Space to open"
      );
      statusEl.innerHTML = `<i class="fa-solid fa-circle-check" inert></i> <span>${esc(okMsg)}</span>`;
      return;
    }

    const items = [
      ...res.errors.map((e) => `<span class="nyahr-rh-err-line"><i class="fa-solid fa-circle-xmark" inert></i> ${esc(e)}</span>`),
      ...res.warnings.map((w) => `<span class="nyahr-rh-warn-line"><i class="fa-solid fa-triangle-exclamation" inert></i> ${esc(w)}</span>`),
    ];
    statusEl.className = `nyahr-rh-json-status ${res.errors.length ? "is-error" : "is-warn"}`;
    statusEl.innerHTML = items.join("");
  }

  /**
   * Upgrade bottom `.create-rule-element` dropdown with localized labels (`Label · EnglishKey`)
   * plus a fast inline searchable picker with descriptions and one-click add.
   */
  _enhanceAddRulePicker(rulesTab, item, app) {
    const createBox = rulesTab.querySelector(".create-rule-element");
    const selectEl = createBox?.querySelector('select[data-action="select-rule-element"]');
    if (!createBox || !selectEl) return;

    const base = this.catalog.getBaseCatalog();
    const ruleMeta = base.ruleElements;
    const isZh = isChineseLocale();

    // 1. Annotate all <option> entries according to active locale
    const allRuleEntries = [];
    for (const opt of selectEl.options) {
      const key = opt.value;
      if (!key) continue;
      const meta = ruleMeta[key];
      const origText = (opt.dataset.nyahrOrigLabel || opt.textContent || "").trim();
      if (!opt.dataset.nyahrOrigLabel) opt.dataset.nyahrOrigLabel = origText;

      const zh = meta?.zh || origText || key;
      const en = meta?.en || origText || key;
      const primary = isZh ? zh : en;
      const display = primary.toLowerCase() === key.toLowerCase() ? key : `${primary} · ${key}`;
      opt.textContent = display;

      allRuleEntries.push({
        value: key,
        zh,
        en,
        category: meta?.isCustom ? "live" : "core",
        desc: meta?.summary || display,
        descEn: meta?.summaryEn || en,
        aliases: meta?.aliases || [zh, en, key],
      });
    }

    // 2. Add inline quick-search bar (idempotent guard)
    if (createBox.previousElementSibling?.classList?.contains("nyahr-rh-rule-picker-bar")) return;

    const searchPlaceholder = loc(
      "NYAHR_RULE_HELPER.UI.SearchRulePlaceholder",
      "Search rule element (e.g. FlatModifier, DamageDice, Resistance)..."
    );
    const pickerBar = document.createElement("div");
    pickerBar.className = "nyahr-rh-rule-picker-bar";
    pickerBar.innerHTML = `
      <div class="nyahr-rh-rule-search-wrap">
        <i class="fa-solid fa-magnifying-glass nyahr-rh-search-ico" inert></i>
        <input type="text" class="nyahr-rh-rule-search-input"
               placeholder="${esc(searchPlaceholder)}"
               autocomplete="off" spellcheck="false" />
        <div class="nyahr-rh-rule-search-dropdown" style="display:none;"></div>
      </div>
    `;
    createBox.insertAdjacentElement("beforebegin", pickerBar);

    const searchInput = pickerBar.querySelector(".nyahr-rh-rule-search-input");
    const dropdown = pickerBar.querySelector(".nyahr-rh-rule-search-dropdown");
    let composing = false;
    let activeIdx = 0;
    let currentMatches = [];

    const selectKeyInNativeDropdown = (key) => {
      selectEl.value = key;
      // Critical: notify PF2e ItemSheetPF2e listener so its private `#e` updates!
      selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    };

    const addRuleDirectly = async (key) => {
      selectKeyInNativeDropdown(key);
      if (item && (app?.isEditable !== false) && item.isOwner) {
        const rawRules = item.toObject?.()?.system?.rules ?? item._source?.system?.rules ?? [];
        const curRules = foundry.utils.deepClone(rawRules);
        curRules.push({ key });
        await item.update({ "system.rules": curRules });
      }
    };

    const formatChosenText = (chosen) => {
      const label = getEntryLabel(chosen);
      return label.toLowerCase() === chosen.value.toLowerCase() ? chosen.value : `${label} · ${chosen.value}`;
    };

    const renderMatches = (query) => {
      currentMatches = searchEntries(allRuleEntries, query, { limit: 12 });
      activeIdx = 0;
      if (!currentMatches.length) {
        const emptyMsg = locFmt(
          "NYAHR_RULE_HELPER.UI.NoMatchingRulesQuery",
          { query },
          'No rule elements matching "{query}"'
        );
        dropdown.innerHTML = `<div class="nyahr-rh-empty">${esc(emptyMsg)}</div>`;
      } else {
        const addBtnLabel = loc("NYAHR_RULE_HELPER.UI.AddRuleBtn", "Add");
        const addBtnTitle = loc(
          "NYAHR_RULE_HELPER.UI.AddRuleBtnTitle",
          "Add this Rule Element directly to the current item"
        );
        dropdown.innerHTML = currentMatches
          .map((m, i) => {
            const rowLabel = getEntryLabel(m);
            const rowDesc = getEntryDesc(m);
            return `
            <div class="nyahr-rh-picker-row ${i === 0 ? "is-selected" : ""}" data-idx="${i}">
              <div class="nyahr-rh-picker-main">
                <span class="nyahr-rh-picker-zh">${esc(rowLabel)}</span>
                <code class="nyahr-rh-slug">${esc(m.value)}</code>
                <button type="button" class="nyahr-rh-picker-add-btn" data-add-key="${esc(m.value)}" title="${esc(addBtnTitle)}">
                  <i class="fa-solid fa-plus" inert></i> ${esc(addBtnLabel)}
                </button>
              </div>
              ${rowDesc ? `<div class="nyahr-rh-desc">${esc(rowDesc)}</div>` : ""}
            </div>
          `;
          })
          .join("");

        for (const row of dropdown.querySelectorAll(".nyahr-rh-picker-row")) {
          row.addEventListener("mousedown", (e) => e.preventDefault());
          row.addEventListener("mouseenter", () => {
            activeIdx = Number(row.dataset.idx) || 0;
            dropdown.querySelectorAll(".nyahr-rh-picker-row").forEach((r, idx) => {
              r.classList.toggle("is-selected", idx === activeIdx);
            });
          });
          row.addEventListener("click", (e) => {
            const addBtn = e.target.closest(".nyahr-rh-picker-add-btn");
            const idx = Number(row.dataset.idx);
            const chosen = currentMatches[idx];
            if (!chosen) return;
            if (addBtn) {
              e.preventDefault();
              e.stopPropagation();
              dropdown.style.display = "none";
              searchInput.value = "";
              void addRuleDirectly(chosen.value);
              return;
            }
            selectKeyInNativeDropdown(chosen.value);
            searchInput.value = formatChosenText(chosen);
            dropdown.style.display = "none";
          });
        }
      }
      dropdown.style.display = "block";
    };

    searchInput.addEventListener("compositionstart", () => {
      composing = true;
    });
    searchInput.addEventListener("compositionend", () => {
      composing = false;
      renderMatches(searchInput.value);
    });
    searchInput.addEventListener("input", () => {
      if (composing) return;
      if (!searchInput.value.trim()) {
        renderMatches("");
        return;
      }
      renderMatches(searchInput.value);
    });
    searchInput.addEventListener("focus", () => {
      renderMatches(searchInput.value);
    });
    searchInput.addEventListener("blur", () => {
      setTimeout(() => {
        dropdown.style.display = "none";
      }, 150);
    });
    searchInput.addEventListener("keydown", (e) => {
      if (composing || e.isComposing || e.keyCode === 229) return;
      if (dropdown.style.display === "none") return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % Math.max(1, currentMatches.length);
        dropdown.querySelectorAll(".nyahr-rh-picker-row").forEach((r, idx) => {
          r.classList.toggle("is-selected", idx === activeIdx);
          if (idx === activeIdx) r.scrollIntoView({ block: "nearest" });
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + Math.max(1, currentMatches.length)) % Math.max(1, currentMatches.length);
        dropdown.querySelectorAll(".nyahr-rh-picker-row").forEach((r, idx) => {
          r.classList.toggle("is-selected", idx === activeIdx);
          if (idx === activeIdx) r.scrollIntoView({ block: "nearest" });
        });
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = currentMatches[activeIdx];
        if (chosen) {
          selectKeyInNativeDropdown(chosen.value);
          searchInput.value = formatChosenText(chosen);
          dropdown.style.display = "none";
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        dropdown.style.display = "none";
      }
    });
  }

  /**
   * Inject the compact Rule Workshop toolbar (Templates / Dictionary / Lint) into the Rules tab.
   */
  _injectWorkshopBar(rulesTab, item, app) {
    const formsContainer = rulesTab.querySelector(".rule-element-forms");
    if (!formsContainer) return;
    if (rulesTab.querySelector(".nyahr-rh-toolbar")) return;

    const cfg = this.getConfig();
    const live = this.catalog.collectLiveContext(item, {
      enableLiveActorScan: cfg.enableLiveActorScan,
    });
    const ctxText = live.actorName
      ? locFmt("NYAHR_RULE_HELPER.UI.LiveLinked", { actor: live.actorName }, "Live: {actor}")
      : loc("NYAHR_RULE_HELPER.UI.AutocompleteReady", "Smart autocomplete ready");

    const bar = document.createElement("div");
    bar.className = "nyahr-rh-toolbar";
    bar.innerHTML = `
      <div class="nyahr-rh-toolbar-left">
        <span class="nyahr-rh-brand-pill">
          <i class="fa-solid fa-sparkles" inert></i>
          <span>${esc(loc("NYAHR_RULE_HELPER.UI.BrandPill", "Rule Helper"))}</span>
        </span>
        <span class="nyahr-rh-ctx-chip" title="${esc(loc("NYAHR_RULE_HELPER.UI.CtxChipTitle", "Type keywords or @ / { inside fields for autocomplete, or press Ctrl+Space"))}">${esc(ctxText)}</span>
      </div>
      <div class="nyahr-rh-toolbar-actions">
        <button type="button" class="nyahr-rh-tool-btn" data-rh-action="templates" title="${esc(loc("NYAHR_RULE_HELPER.UI.WorkshopBtnTitle", "Open PF2e Rule Element templates and insert in one click"))}">
          <i class="fa-solid fa-bolt" inert></i> ${esc(loc("NYAHR_RULE_HELPER.UI.WorkshopBtn", "Templates"))}
        </button>
        <button type="button" class="nyahr-rh-tool-btn" data-rh-action="dict" title="${esc(loc("NYAHR_RULE_HELPER.UI.DictBtnTitle", "Browse PF2e selectors, @ variables, {} injections, predicates, and 40+ rule schemas"))}">
          <i class="fa-solid fa-book-open" inert></i> ${esc(loc("NYAHR_RULE_HELPER.UI.DictBtn", "Dictionary"))}
        </button>
        <button type="button" class="nyahr-rh-tool-btn" data-rh-action="lint" title="${esc(loc("NYAHR_RULE_HELPER.UI.LintBtnTitle", "Validate all Rule Elements on this item"))}">
          <i class="fa-solid fa-stethoscope" inert></i> ${esc(loc("NYAHR_RULE_HELPER.UI.LintBtn", "Validate Rules"))}
        </button>
      </div>
    `;

    const lintBox = document.createElement("div");
    lintBox.className = "nyahr-rh-lint-report";
    lintBox.style.display = "none";

    formsContainer.insertAdjacentElement("beforebegin", bar);
    bar.insertAdjacentElement("afterend", lintBox);

    bar.querySelector('[data-rh-action="templates"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      this.workshop.open({ item, app, initialTab: "templates" });
    });

    bar.querySelector('[data-rh-action="dict"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      this.workshop.open({ item, app, initialTab: "dict" });
    });

    bar.querySelector('[data-rh-action="lint"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      this._runItemRuleLint(item, lintBox);
    });
  }

  /**
   * Run full Schema & semantic validation over every rule on the current item.
   */
  _runItemRuleLint(item, reportEl) {
    const rules = item?._source?.system?.rules || item?.system?.rules || [];
    const meta = this.catalog.getBaseCatalog().ruleElements;
    const closeLabel = loc("NYAHR_RULE_HELPER.UI.CloseBtn", "Close");

    if (!Array.isArray(rules) || rules.length === 0) {
      reportEl.className = "nyahr-rh-lint-report is-ok";
      const noRulesMsg = loc(
        "NYAHR_RULE_HELPER.UI.LintNoRules",
        "This item has no Rule Elements yet. Open Templates to insert one quickly."
      );
      reportEl.innerHTML = `
        <div class="nyahr-rh-lint-head">
          <span><i class="fa-solid fa-circle-info" inert></i> ${esc(noRulesMsg)}</span>
          <button type="button" class="nyahr-rh-lint-close" aria-label="${esc(closeLabel)}">&times;</button>
        </div>
      `;
      reportEl.style.display = "block";
      reportEl.querySelector(".nyahr-rh-lint-close")?.addEventListener("click", () => {
        reportEl.style.display = "none";
      });
      return;
    }

    let totalErr = 0;
    let totalWarn = 0;
    const rows = [];
    const errTag = loc("NYAHR_RULE_HELPER.UI.LintErrorTag", "[Error]");
    const warnTag = loc("NYAHR_RULE_HELPER.UI.LintWarningTag", "[Warn]");
    const unnamedLabel = loc("NYAHR_RULE_HELPER.UI.UnnamedRule", "Unnamed Rule");
    rules.forEach((rule, idx) => {
      const res = validateRuleElement(rule, meta);
      totalErr += res.errors.length;
      totalWarn += res.warnings.length;
      if (res.errors.length || res.warnings.length) {
        const lines = [
          ...res.errors.map((m) => `<div class="nyahr-rh-err-line">• ${esc(errTag)} ${esc(m)}</div>`),
          ...res.warnings.map((m) => `<div class="nyahr-rh-warn-line">• ${esc(warnTag)} ${esc(m)}</div>`),
        ].join("");
        rows.push(`<div class="nyahr-rh-lint-row"><strong>#${idx + 1} ${esc(rule?.key || unnamedLabel)}</strong>${lines}</div>`);
      }
    });

    const summary =
      totalErr === 0 && totalWarn === 0
        ? locFmt(
            "NYAHR_RULE_HELPER.UI.LintAllOk",
            { count: rules.length },
            "Checked {count} rule element(s): no syntax or schema issues found."
          )
        : locFmt(
            "NYAHR_RULE_HELPER.UI.LintSummary",
            { count: rules.length, errors: totalErr, warnings: totalWarn },
            "Checked {count} rule(s): {errors} error(s), {warnings} warning(s)"
          );

    reportEl.className = `nyahr-rh-lint-report ${totalErr ? "is-error" : totalWarn ? "is-warn" : "is-ok"}`;
    reportEl.innerHTML = `
      <div class="nyahr-rh-lint-head">
        <span><i class="fa-solid ${totalErr ? "fa-circle-xmark" : totalWarn ? "fa-triangle-exclamation" : "fa-circle-check"}" inert></i> ${esc(summary)}</span>
        <button type="button" class="nyahr-rh-lint-close" aria-label="${esc(closeLabel)}">&times;</button>
      </div>
      ${rows.length ? `<div class="nyahr-rh-lint-body">${rows.join("")}</div>` : ""}
    `;
    reportEl.style.display = "block";
    reportEl.querySelector(".nyahr-rh-lint-close")?.addEventListener("click", () => {
      reportEl.style.display = "none";
    });
  }
}
