import {
  CATEGORY_META,
  FIELD_MODES,
  getCategoryLabel,
  getEntryDesc,
  getEntryLabel,
  getEntryValue,
  loc,
  locFmt,
  resolveRuleHelperTheme,
} from "./constants.js";
import {
  analyzeJsonCursorContext,
  applyPredicateInsertion,
  extractInlineTriggerToken,
  extractPredicateToken,
  searchEntries,
} from "./search-engine.js";

/**
 * Escape HTML special chars for safe rendering.
 * @param {string} s
 */
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Highlight matched query tokens inside text (returns safe HTML).
 * @param {string} text
 * @param {string} query
 */
function highlightMatch(text, query) {
  const safe = esc(text);
  const q = String(query || "").trim();
  if (!q) return safe;
  const tokens = q
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!tokens.length) return safe;
  try {
    const re = new RegExp(`(${tokens.join("|")})`, "gi");
    return safe.replace(re, '<mark class="nyahr-rh-mark">$1</mark>');
  } catch {
    return safe;
  }
}

/**
 * Locate the live CodeMirror 6 EditorView from a `.cm-editor` or `.cm-content` DOM element.
 * @param {HTMLElement | null} el
 */
export function findCodeMirrorView(el) {
  if (!el) return null;
  const editor = el.closest?.(".cm-editor") || el;
  const content = editor.querySelector?.(".cm-content") || el;
  return (
    content?.cmView?.rootView?.view ||
    content?.cmView?.view ||
    editor?.cmView?.view ||
    editor?.cmTile?.view ||
    null
  );
}

/**
 * Localization keys and English fallbacks for each active completion mode header.
 */
const MODE_TITLE_KEYS = {
  [FIELD_MODES.SELECTOR]: { key: "NYAHR_RULE_HELPER.Modes.Selector", fallback: "Selector" },
  [FIELD_MODES.BASE_SPEED_SELECTOR]: {
    key: "NYAHR_RULE_HELPER.Modes.BaseSpeedSelector",
    fallback: "Base Speed Type (BaseSpeed)",
  },
  [FIELD_MODES.SENSE_SELECTOR]: { key: "NYAHR_RULE_HELPER.Modes.SenseSelector", fallback: "Sense Type (Sense)" },
  [FIELD_MODES.FORMULA]: { key: "NYAHR_RULE_HELPER.Modes.Formula", fallback: "Variables & Formulas (@ / {})" },
  [FIELD_MODES.PREDICATE]: { key: "NYAHR_RULE_HELPER.Modes.Predicate", fallback: "Predicates & Logic (Predicate)" },
  [FIELD_MODES.DAMAGE_TYPE]: { key: "NYAHR_RULE_HELPER.Modes.DamageType", fallback: "Damage Type" },
  [FIELD_MODES.IWR_TYPE]: {
    key: "NYAHR_RULE_HELPER.Modes.IwrType",
    fallback: "Resistance / Weakness / Immunity (IWR)",
  },
  [FIELD_MODES.AEL_PATH]: {
    key: "NYAHR_RULE_HELPER.Modes.AelPath",
    fallback: "Actor Data Path (ActiveEffectLike)",
  },
  [FIELD_MODES.ITEM_ALT_PROPERTY]: {
    key: "NYAHR_RULE_HELPER.Modes.ItemAltProperty",
    fallback: "Item Alteration Property",
  },
  [FIELD_MODES.DAMAGE_ALT_PROPERTY]: {
    key: "NYAHR_RULE_HELPER.Modes.DamageAltProperty",
    fallback: "Damage Alteration Property",
  },
  [FIELD_MODES.ADJUST_STRIKE_PROPERTY]: {
    key: "NYAHR_RULE_HELPER.Modes.AdjustStrikeProperty",
    fallback: "Adjust Strike Property",
  },
  [FIELD_MODES.ITEM_TYPE]: { key: "NYAHR_RULE_HELPER.Modes.ItemType", fallback: "Item Type (itemType)" },
  [FIELD_MODES.AEL_MODE]: { key: "NYAHR_RULE_HELPER.Modes.AelMode", fallback: "Modification Mode (mode)" },
  [FIELD_MODES.PHASE]: { key: "NYAHR_RULE_HELPER.Modes.Phase", fallback: "Execution Phase (phase)" },
  [FIELD_MODES.MODIFIER_TYPE]: { key: "NYAHR_RULE_HELPER.Modes.ModifierType", fallback: "Modifier Type (type)" },
  [FIELD_MODES.UUID]: { key: "NYAHR_RULE_HELPER.Modes.Uuid", fallback: "World & Compendium UUID" },
  [FIELD_MODES.TRAIT]: { key: "NYAHR_RULE_HELPER.Modes.Trait", fallback: "PF2e Trait" },
  [FIELD_MODES.NOTE_TEXT]: { key: "NYAHR_RULE_HELPER.Modes.NoteText", fallback: "Note Inline & Injection" },
  [FIELD_MODES.STRING_INJECTION]: {
    key: "NYAHR_RULE_HELPER.Modes.StringInjection",
    fallback: "Dynamic String Injection ({...})",
  },
  [FIELD_MODES.JSON_CODE]: { key: "NYAHR_RULE_HELPER.Modes.JsonCode", fallback: "Rule JSON Fields (Schema)" },
};

/**
 * Floating singleton autocomplete popover attached to `document.body`.
 * Handles Tagify (`<tagify-tags>`), standard `<input>` / `<textarea>`, and CodeMirror 6 `.cm-content`
 * with full Windows Chinese IME composition protection.
 */
export class AutocompletePopover {
  /**
   * @param {import("./runtime-catalog.js").RuntimeCatalog} catalog
   * @param {() => { enabled: boolean, enableLiveActorScan: boolean, maxSuggestions: number }} getConfig
   */
  constructor(catalog, getConfig) {
    this.catalog = catalog;
    this.getConfig = getConfig;
    this.el = null;
    this.isOpen = false;
    this.activeSession = null;
    this.items = [];
    this.allPool = [];
    this.selectedIndex = 0;
    this.activeCategory = "";
    this._composingTargets = new WeakSet();
    this._boundTargets = new WeakSet();
    this._repositionBound = () => this.reposition();
    this._docPointerDownBound = (e) => {
      if (!this.isOpen || !this.el) return;
      if (this.el.contains(e.target)) return;
      if (e.target?.closest?.(".nyahr-rh-field-trigger")) return;
      if (this.activeSession?.targetEl && this.activeSession.targetEl.contains?.(e.target)) return;
      if (this.activeSession?.containerEl && this.activeSession.containerEl.contains?.(e.target)) return;
      this.close();
    };
  }

  _ensureDom() {
    if (this.el && document.body.contains(this.el)) return this.el;
    const el = document.createElement("div");
    el.className = "nyahr-rh-popover";
    el.setAttribute("role", "listbox");
    el.style.display = "none";

    // Prevent stealing focus from the input/Tagify/CodeMirror on click
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
    });

    el.innerHTML = `
      <div class="nyahr-rh-pop-header">
        <span class="nyahr-rh-pop-title"></span>
        <span class="nyahr-rh-pop-count"></span>
      </div>
      <div class="nyahr-rh-pop-cats"></div>
      <div class="nyahr-rh-pop-list"></div>
      <div class="nyahr-rh-pop-footer"></div>
    `;

    document.body.appendChild(el);
    this.el = el;

    window.addEventListener("resize", this._repositionBound, { passive: true });
    window.addEventListener("scroll", this._repositionBound, { passive: true, capture: true });
    document.addEventListener("pointerdown", this._docPointerDownBound, true);
    return el;
  }

  destroy() {
    this.close();
    window.removeEventListener("resize", this._repositionBound);
    window.removeEventListener("scroll", this._repositionBound, true);
    document.removeEventListener("pointerdown", this._docPointerDownBound, true);
    this.el?.remove();
    this.el = null;
  }

  /**
   * Bind a Tagify (`<tagify-tags>` or `input.__tagify`), `<input>`, `<textarea>`, or CodeMirror 6 editor.
   * @param {{
   *   targetEl: HTMLElement,
   *   containerEl?: HTMLElement,
   *   editorKind: "tagify" | "input" | "textarea" | "codemirror",
   *   tagify?: any,
   *   mode: string,
   *   ruleKey?: string,
   *   item?: any,
   *   triggerOnly?: boolean,
   *   onAfterInsert?: () => void
   * }} descriptor
   */
  bindField(descriptor) {
    const target = descriptor.targetEl;
    if (!target || this._boundTargets.has(target)) return;
    this._boundTargets.add(target);

    const onCompositionStart = () => {
      this._composingTargets.add(target);
    };

    const onCompositionEnd = () => {
      this._composingTargets.delete(target);
      // Immediately evaluate synchronously after IME commits Chinese or English text,
      // plus a microtask check for inputs whose value updates after compositionend.
      this._evaluate(descriptor, { forceOpen: false });
      queueMicrotask(() => {
        if (document.activeElement === target) {
          this._evaluate(descriptor, { forceOpen: false });
        }
      });
    };

    const onInput = () => {
      if (this._composingTargets.has(target)) return;
      this._evaluate(descriptor, { forceOpen: false });
    };

    const onKeyUp = (e) => {
      if (this._composingTargets.has(target) || e.isComposing) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
        if (this.isOpen && this.activeSession?.targetEl === target) {
          this._evaluate(descriptor, { forceOpen: false });
        }
      }
    };

    const onKeyDown = (e) => {
      const composing = this._composingTargets.has(target) || e.isComposing || e.keyCode === 229;

      // Ctrl+Space manually opens/refreshes suggestions at any time
      if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
        e.preventDefault();
        e.stopPropagation();
        this._evaluate(descriptor, { forceOpen: true });
        return;
      }

      if (composing) return;
      if (!this.isOpen || this.activeSession?.targetEl !== target) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this._moveSelection(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this._moveSelection(-1);
      } else if (e.key === "Enter" || e.key === "Tab") {
        if (this.items.length > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.accept(this.selectedIndex);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
      }
    };

    const onFocus = () => {
      // For selector / damage-type / enum fields / empty predicate, optionally show on non-empty or keep ready;
      // If user clicks into an empty enum or selector input with no text, only pop on typing or Ctrl+Space/trigger button
      // EXCEPT if there is already a `@`/`{` token right at cursor!
      if (descriptor.editorKind === "input" || descriptor.editorKind === "textarea") {
        const text = target.value || "";
        const pos = target.selectionStart ?? text.length;
        if (extractInlineTriggerToken(text, pos)) {
          this._evaluate(descriptor, { forceOpen: false });
        }
      }
    };

    const onBlur = () => {
      setTimeout(() => {
        if (this.activeSession?.targetEl === target) {
          this.close();
        }
      }, 140);
    };

    target.addEventListener("compositionstart", onCompositionStart);
    target.addEventListener("compositionend", onCompositionEnd);
    target.addEventListener("input", onInput);
    target.addEventListener("keyup", onKeyUp);
    // Capture phase is essential so Enter/Tab/Arrows intercept BEFORE Tagify or CodeMirror consumes them!
    target.addEventListener("keydown", onKeyDown, true);
    target.addEventListener("focus", onFocus);
    target.addEventListener("blur", onBlur);
  }

  /**
   * Programmatically toggle/open autocomplete for a bound field (used by the inline quick-trigger button).
   * @param {any} descriptor
   */
  triggerManually(descriptor) {
    if (this.isOpen && this.activeSession?.targetEl === descriptor.targetEl) {
      this.close();
      return;
    }
    descriptor.targetEl?.focus?.();
    this._evaluate(descriptor, { forceOpen: true });
  }

  /**
   * Resolve active text, cursor, mode, triggerChar, and candidate list, then show or hide popover.
   * @param {any} descriptor
   * @param {{ forceOpen: boolean }} opts
   */
  _evaluate(descriptor, opts) {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      this.close();
      return;
    }

    const session = this._resolveSession(descriptor, opts.forceOpen);
    if (!session) {
      this.close();
      return;
    }

    const candidates = this._loadCandidates(session, cfg);
    if (!candidates.length) {
      this.close();
      return;
    }

    // Reset category filter if target or mode changed
    if (
      !this.activeSession ||
      this.activeSession.targetEl !== session.targetEl ||
      this.activeSession.effectiveMode !== session.effectiveMode ||
      this.activeSession.triggerChar !== session.triggerChar
    ) {
      this.activeCategory = "";
    }

    this.activeSession = session;
    this.allPool = candidates;
    const matches = searchEntries(candidates, session.query, {
      limit: cfg.maxSuggestions || 24,
      categoryFilter: this.activeCategory,
    });

    // If user typed something with 0 matches and did NOT forceOpen, keep showing empty hint only when triggered by @/{ or Tagify selector
    if (matches.length === 0 && !opts.forceOpen && !session.triggerChar && session.editorKind !== "tagify") {
      this.close();
      return;
    }

    this.items = matches;
    this.selectedIndex = 0;
    this._render(session);
  }

  /**
   * Compute editing context (query, replace range, effective mode) for Tagify / Input / Textarea / CM6.
   */
  _resolveSession(descriptor, forceOpen) {
    const { targetEl, editorKind, mode, ruleKey, item, tagify, triggerOnly } = descriptor;

    // 1. Tagify (`<tagify-tags>` selector-list / traits / etc.)
    if (editorKind === "tagify") {
      const rawText = (targetEl.textContent || "").replace(/\u200B/g, "");
      const query = rawText.trim();
      if (!forceOpen && !query) return null;

      // Support `{` inside Tagify too (e.g. `{item|_id}-damage`)
      const inlineTok = extractInlineTriggerToken(rawText, rawText.length);
      if (inlineTok) {
        return {
          ...descriptor,
          effectiveMode: mode,
          triggerChar: inlineTok.triggerChar,
          query: inlineTok.query,
          replaceStart: inlineTok.replaceStart,
          replaceEnd: inlineTok.replaceEnd,
          rawText,
        };
      }

      return {
        ...descriptor,
        effectiveMode: mode,
        triggerChar: null,
        query,
        replaceStart: 0,
        replaceEnd: rawText.length,
        rawText,
      };
    }

    // 2. CodeMirror 6 JSON editor
    if (editorKind === "codemirror") {
      const view = findCodeMirrorView(targetEl);
      if (!view) return null;
      const text = view.state.doc.toString();
      const pos = view.state.selection.main.head;
      const ctx = analyzeJsonCursorContext(text, pos, ruleKey);
      if (!ctx) {
        if (!forceOpen) return null;
        // Fallback when user presses Ctrl+Space inside CM6: offer schema keys
        return {
          ...descriptor,
          cmView: view,
          jsonCtx: { kind: "json-key", ruleKey: ruleKey || "", needsColonAfter: true },
          effectiveMode: FIELD_MODES.JSON_CODE,
          ruleKey: ruleKey || "",
          triggerChar: null,
          query: "",
          replaceStart: pos,
          replaceEnd: pos,
          rawText: text,
        };
      }
      return {
        ...descriptor,
        cmView: view,
        jsonCtx: ctx,
        effectiveMode: ctx.mode,
        ruleKey: ctx.ruleKey || ruleKey,
        triggerChar: ctx.triggerChar,
        query: ctx.query,
        replaceStart: ctx.replaceStart,
        replaceEnd: ctx.replaceEnd,
        rawText: text,
      };
    }

    // 3. Raw JSON <textarea>
    if (mode === FIELD_MODES.JSON_CODE) {
      const text = targetEl.value || "";
      const pos = targetEl.selectionStart ?? text.length;
      const ctx = analyzeJsonCursorContext(text, pos, ruleKey);
      if (!ctx) {
        if (!forceOpen) return null;
        return {
          ...descriptor,
          jsonCtx: { kind: "json-key", ruleKey: ruleKey || "", needsColonAfter: true },
          effectiveMode: FIELD_MODES.JSON_CODE,
          ruleKey: ruleKey || "",
          triggerChar: null,
          query: "",
          replaceStart: pos,
          replaceEnd: pos,
          rawText: text,
        };
      }
      return {
        ...descriptor,
        jsonCtx: ctx,
        effectiveMode: ctx.mode,
        ruleKey: ctx.ruleKey || ruleKey,
        triggerChar: ctx.triggerChar,
        query: ctx.query,
        replaceStart: ctx.replaceStart,
        replaceEnd: ctx.replaceEnd,
        rawText: text,
      };
    }

    // 4. Standard <input> / <textarea>
    const text = targetEl.value || "";
    const pos = targetEl.selectionStart ?? text.length;

    // Always detect inline `@` or `{` first!
    const inlineTok = extractInlineTriggerToken(text, pos);
    if (inlineTok) {
      return {
        ...descriptor,
        effectiveMode: mode,
        triggerChar: inlineTok.triggerChar,
        query: inlineTok.query,
        replaceStart: inlineTok.replaceStart,
        replaceEnd: inlineTok.replaceEnd,
        rawText: text,
      };
    }

    // Predicate array input
    if (mode === FIELD_MODES.PREDICATE) {
      const predTok = extractPredicateToken(text, pos);
      if (!forceOpen && !predTok.query) return null;
      return {
        ...descriptor,
        effectiveMode: FIELD_MODES.PREDICATE,
        triggerChar: null,
        query: predTok.query,
        replaceStart: predTok.replaceStart,
        replaceEnd: predTok.replaceEnd,
        rawText: text,
        cursorPos: pos,
      };
    }

    // Formula / Note / StringInjection fields only auto-open on `@` or `{` unless forceOpen (Ctrl+Space / button)
    if (
      triggerOnly ||
      mode === FIELD_MODES.FORMULA ||
      mode === FIELD_MODES.NOTE_TEXT ||
      mode === FIELD_MODES.STRING_INJECTION
    ) {
      if (!forceOpen) return null;
      return {
        ...descriptor,
        effectiveMode: mode,
        triggerChar: null,
        query: "",
        replaceStart: pos,
        replaceEnd: pos,
        rawText: text,
      };
    }

    // Full-value inputs (Selector text input, damageType, AEL path, property, itemType, mode, uuid, etc.)
    const query = text.trim();
    if (!forceOpen && !query) return null;
    return {
      ...descriptor,
      effectiveMode: mode,
      triggerChar: null,
      query,
      replaceStart: 0,
      replaceEnd: text.length,
      rawText: text,
    };
  }

  _loadCandidates(session, cfg) {
    if (session.jsonCtx?.kind === "json-key") {
      return this.catalog.getSchemaFieldCandidates(session.ruleKey || "");
    }
    return this.catalog.getCandidatesForContext({
      mode: session.effectiveMode,
      ruleKey: session.ruleKey,
      item: session.item,
      triggerChar: session.triggerChar,
      enableLiveActorScan: cfg.enableLiveActorScan,
    });
  }

  _render(session) {
    const el = this._ensureDom();

    // Sync light/dark theme from active NYAHR UI preset or host sheet
    const sheet = session.targetEl?.closest?.(".application, .window-app, .app");
    const { isDark } = resolveRuleHelperTheme(sheet, document.body);
    el.classList.toggle("nyahr-rh-dark", isDark);
    el.classList.toggle("nyahr-rh-light", !isDark);

    // Header title & localized footer
    const titleEl = el.querySelector(".nyahr-rh-pop-title");
    const countEl = el.querySelector(".nyahr-rh-pop-count");
    const footerEl = el.querySelector(".nyahr-rh-pop-footer");
    if (footerEl) {
      footerEl.textContent = loc(
        "NYAHR_RULE_HELPER.UI.FooterHint",
        "↑↓ Navigate · Enter/Tab Insert · Esc Close · Ctrl+Space Trigger"
      );
    }
    const modeSpec = MODE_TITLE_KEYS[session.effectiveMode];
    let title = modeSpec
      ? loc(modeSpec.key, modeSpec.fallback)
      : loc("NYAHR_RULE_HELPER.Modes.Default", "PF2e Rule Completion");
    if (session.triggerChar === "@") {
      title =
        session.effectiveMode === FIELD_MODES.NOTE_TEXT
          ? loc("NYAHR_RULE_HELPER.Modes.TriggerAtNote", "@ Inline Syntax & Variables")
          : loc("NYAHR_RULE_HELPER.Modes.TriggerAtFormula", "@ Variables & Formulas");
    } else if (session.triggerChar === "{") {
      title = loc("NYAHR_RULE_HELPER.Modes.TriggerBrace", "{...} Dynamic String Injection");
    } else if (session.jsonCtx?.kind === "json-key") {
      title = locFmt(
        "NYAHR_RULE_HELPER.Modes.SchemaFields",
        { ruleKey: session.ruleKey || "Rule" },
        "{ruleKey} · Schema Fields"
      );
    }
    titleEl.textContent = title;
    countEl.textContent = `${this.items.length} / ${this.allPool.length}`;

    // Category filter chips (show when pool spans >= 2 categories)
    const catsEl = el.querySelector(".nyahr-rh-pop-cats");
    const distinctCats = [...new Set(this.allPool.map((x) => x.category).filter(Boolean))];
    if (distinctCats.length >= 2) {
      const allLabel = loc("NYAHR_RULE_HELPER.UI.AllCategory", "All");
      const chips = [
        `<button type="button" class="nyahr-rh-cat-chip ${this.activeCategory === "" ? "is-active" : ""}" data-cat="">${esc(allLabel)}</button>`,
        ...distinctCats.slice(0, 8).map((c) => {
          const active = this.activeCategory === c ? "is-active" : "";
          return `<button type="button" class="nyahr-rh-cat-chip ${active}" data-cat="${esc(c)}">${esc(getCategoryLabel(c))}</button>`;
        }),
      ];
      catsEl.innerHTML = chips.join("");
      catsEl.style.display = "flex";
      for (const btn of catsEl.querySelectorAll(".nyahr-rh-cat-chip")) {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.activeCategory = btn.dataset.cat || "";
          const cfg = this.getConfig();
          this.items = searchEntries(this.allPool, this.activeSession?.query || "", {
            limit: cfg.maxSuggestions || 24,
            categoryFilter: this.activeCategory,
          });
          this.selectedIndex = 0;
          this._render(this.activeSession);
        });
      }
    } else {
      catsEl.innerHTML = "";
      catsEl.style.display = "none";
    }

    // List items
    const listEl = el.querySelector(".nyahr-rh-pop-list");
    if (this.items.length === 0) {
      const emptyMsg = locFmt(
        "NYAHR_RULE_HELPER.UI.EmptyPopoverMatch",
        { query: session.query },
        'No entries matching "{query}". Try another keyword or alias.'
      );
      listEl.innerHTML = `<div class="nyahr-rh-empty">${esc(emptyMsg)}</div>`;
    } else {
      listEl.innerHTML = this.items
        .map((item, idx) => {
          const meta = CATEGORY_META[item.category] || { color: "sky" };
          const catLabel = getCategoryLabel(item.category);
          const entryVal = getEntryValue(item);
          const entryLabel = getEntryLabel(item);
          const entryDesc = getEntryDesc(item);
          const activeCls = idx === this.selectedIndex ? "is-selected" : "";
          const liveBadge =
            item.liveValue !== undefined
              ? `<span class="nyahr-rh-live-val">= ${esc(item.liveValue)}</span>`
              : "";
          return `
            <div class="nyahr-rh-item ${activeCls}" role="option" data-idx="${idx}">
              <div class="nyahr-rh-item-top">
                <code class="nyahr-rh-slug">${highlightMatch(entryVal, session.query)}</code>
                <span class="nyahr-rh-zh">${highlightMatch(entryLabel, session.query)}</span>
                <span class="nyahr-rh-item-right">
                  ${liveBadge}
                  <span class="nyahr-rh-badge nyahr-rh-color-${esc(meta.color)}">${esc(catLabel)}</span>
                </span>
              </div>
              ${entryDesc ? `<div class="nyahr-rh-desc">${esc(entryDesc)}</div>` : ""}
            </div>
          `;
        })
        .join("");

      for (const row of listEl.querySelectorAll(".nyahr-rh-item")) {
        row.addEventListener("mouseenter", () => {
          const idx = Number(row.dataset.idx);
          if (Number.isInteger(idx) && idx !== this.selectedIndex) {
            this.selectedIndex = idx;
            this._syncSelectedClass();
          }
        });
        row.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const idx = Number(row.dataset.idx);
          if (Number.isInteger(idx)) this.accept(idx);
        });
      }
    }

    el.style.display = "flex";
    this.isOpen = true;
    this.reposition();
  }

  _moveSelection(delta) {
    if (!this.items.length) return;
    this.selectedIndex = (this.selectedIndex + delta + this.items.length) % this.items.length;
    this._syncSelectedClass();
  }

  _syncSelectedClass() {
    if (!this.el) return;
    const rows = this.el.querySelectorAll(".nyahr-rh-item");
    rows.forEach((row, idx) => {
      const sel = idx === this.selectedIndex;
      row.classList.toggle("is-selected", sel);
      if (sel) {
        row.scrollIntoView({ block: "nearest" });
      }
    });
  }

  reposition() {
    if (!this.isOpen || !this.el || !this.activeSession) return;
    const anchor = this.activeSession.containerEl || this.activeSession.targetEl;
    if (!anchor || !anchor.isConnected) {
      this.close();
      return;
    }

    let rect = anchor.getBoundingClientRect();

    // For CodeMirror 6 or tall textareas, try to position near the live caret!
    if (this.activeSession.editorKind === "codemirror" && this.activeSession.cmView) {
      try {
        const coords = this.activeSession.cmView.coordsAtPos(this.activeSession.cmView.state.selection.main.head);
        if (coords) {
          rect = {
            left: coords.left,
            right: coords.right,
            top: coords.top,
            bottom: coords.bottom,
            width: Math.max(260, rect.width),
            height: coords.bottom - coords.top,
          };
        }
      } catch {
        // Fallback to anchor rect
      }
    }

    const popW = Math.min(480, Math.max(340, rect.width));
    this.el.style.width = `${popW}px`;

    const popH = Math.min(360, this.el.offsetHeight || 300);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;

    let left = Math.max(margin, Math.min(rect.left, vw - popW - margin));
    let top = rect.bottom + 4;
    if (top + popH > vh - margin && rect.top - popH - 6 > margin) {
      top = rect.top - popH - 4;
    } else if (top + popH > vh - margin) {
      top = Math.max(margin, vh - popH - margin);
    }

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  /**
   * Insert the selected entry into Tagify / Input / Textarea / CodeMirror 6 cleanly.
   * @param {number} idx
   */
  accept(idx) {
    const entry = this.items[idx];
    const session = this.activeSession;
    if (!entry || !session) {
      this.close();
      return;
    }

    const { editorKind, targetEl, tagify } = session;
    const resolvedVal = getEntryValue(entry);

    // 1. Tagify insertion
    if (editorKind === "tagify" && tagify) {
      try {
        // Clear pending user text before adding pure English PF2e slug
        if (tagify.DOM?.input) {
          tagify.DOM.input.textContent = "";
        }
        targetEl.textContent = "";
        if (tagify.state) {
          tagify.state.inputText = "";
        }
        if (typeof tagify.setInputValue === "function") {
          tagify.setInputValue("");
        }
        tagify.addTags([resolvedVal]);
        // Ensure underlying <tagify-tags> receives change sync
        const origInput = tagify.DOM?.originalInput;
        if (origInput) {
          origInput.dispatchEvent(new Event("change", { bubbles: true }));
        }
        targetEl.focus();
      } catch (err) {
        console.warn("[nyahr-pf2e-rule-helper] Tagify insert fallback:", err);
      }
      this.close();
      session.onAfterInsert?.();
      return;
    }

    // 2. CodeMirror 6 insertion
    if (editorKind === "codemirror" && session.cmView) {
      const view = session.cmView;
      const docText = view.state.doc.toString();
      const docLen = docText.length;
      const from = Math.max(0, Math.min(docLen, session.replaceStart));
      const to = Math.max(from, Math.min(docLen, session.replaceEnd));
      let insertVal = entry.insertText || resolvedVal;
      if (session.jsonCtx?.kind === "json-key" && docText[from - 1] !== '"') {
        insertVal = `"${insertVal}": `;
      }
      const newAnchor =
        typeof entry.cursorOffset === "number"
          ? from + insertVal.length + entry.cursorOffset
          : from + insertVal.length;

      view.dispatch({
        changes: { from, to, insert: insertVal },
        selection: { anchor: Math.max(from, Math.min(from + insertVal.length, newAnchor)) },
      });
      view.focus();
      this.close();
      session.onAfterInsert?.();
      return;
    }

    // 3. Predicate JSON array input
    if (session.effectiveMode === FIELD_MODES.PREDICATE && !session.triggerChar && !session.jsonCtx) {
      const curText = targetEl.value || "";
      const curPos = session.cursorPos ?? targetEl.selectionStart ?? curText.length;
      const { newText, newCursorPos } = applyPredicateInsertion(curText, curPos, { ...entry, value: resolvedVal });
      targetEl.value = newText;
      targetEl.focus();
      try {
        targetEl.setSelectionRange(newCursorPos, newCursorPos);
      } catch {
        // Ignore non-selectable input types
      }
      targetEl.dispatchEvent(new Event("input", { bubbles: true }));
      targetEl.dispatchEvent(new Event("change", { bubbles: true }));
      this.close();
      session.onAfterInsert?.();
      return;
    }

    // 4. Standard <input> / <textarea> (including raw JSON textarea & `@`/`{` formula replacement)
    const curText = targetEl.value || "";
    const start = Math.max(0, Math.min(curText.length, session.replaceStart));
    const end = Math.max(start, Math.min(curText.length, session.replaceEnd));
    let insertVal = entry.insertText || resolvedVal;
    if (session.jsonCtx?.kind === "json-key" && curText[start - 1] !== '"') {
      insertVal = `"${insertVal}": `;
    }
    const newText = curText.slice(0, start) + insertVal + curText.slice(end);
    const rawPos =
      typeof entry.cursorOffset === "number"
        ? start + insertVal.length + entry.cursorOffset
        : start + insertVal.length;
    const newPos = Math.max(0, Math.min(newText.length, rawPos));

    targetEl.value = newText;
    targetEl.focus();
    try {
      targetEl.setSelectionRange(newPos, newPos);
    } catch {
      // Ignore safely
    }
    targetEl.dispatchEvent(new Event("input", { bubbles: true }));
    targetEl.dispatchEvent(new Event("change", { bubbles: true }));
    this.close();
    session.onAfterInsert?.();
  }

  close() {
    this.isOpen = false;
    this.activeSession = null;
    this.items = [];
    this.allPool = [];
    this.selectedIndex = 0;
    if (this.el) {
      this.el.style.display = "none";
    }
  }
}
