import {
  CATEGORY_META,
  FIELD_MODES,
  getCategoryLabel,
  getEntryDesc,
  getEntryLabel,
  getEntryValue,
  getTemplateLocalized,
  loc,
  locFmt,
  resolveRuleHelperTheme,
} from "./constants.js";
import { RULE_TEMPLATES } from "./dictionary-data.js";
import { searchEntries } from "./search-engine.js";

const ALL_TEMPLATE_CAT = "__all__";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function copyText(text) {
  try {
    if (globalThis.game?.clipboard?.copyPlainText) {
      await globalThis.game.clipboard.copyPlainText(text);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    const preview = text.length > 64 ? `${text.slice(0, 64)}...` : text;
    globalThis.ui?.notifications?.info?.(
      locFmt("NYAHR_RULE_HELPER.UI.CopySuccess", { text: preview }, "Copied to clipboard: {text}")
    );
  } catch {
    globalThis.ui?.notifications?.warn?.(
      loc("NYAHR_RULE_HELPER.UI.CopyFailed", "Clipboard access unavailable. Please copy manually.")
    );
  }
}

const DICT_SUBTABS = [
  { id: "selectors", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.Selectors", fallback: "Selectors" },
  { id: "atVars", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.AtVars", fallback: "@ Variables" },
  { id: "injections", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.Injections", fallback: "{} Injections" },
  { id: "predicates", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.Predicates", fallback: "Predicates" },
  { id: "damage", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.Damage", fallback: "Damage & IWR" },
  { id: "paths", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.Paths", fallback: "AEL Paths & Alterations" },
  { id: "rules", key: "NYAHR_RULE_HELPER.Workshop.DictTabs.Rules", fallback: "40+ Rule Schemas" },
];

/**
 * Interactive PF2e Rule Element Workshop & Bilingual Reference Modal.
 * Pure DOM overlay styled cleanly for both Foundry v14 Light & Dark themes.
 */
export class WorkshopModal {
  /**
   * @param {import("./runtime-catalog.js").RuntimeCatalog} catalog
   * @param {() => Record<string, any>} getConfig
   */
  constructor(catalog, getConfig) {
    this.catalog = catalog;
    this.getConfig = getConfig;
    this.backdrop = null;
    this.activeTab = "templates";
    this.activeTemplateCat = ALL_TEMPLATE_CAT;
    this.activeDictSub = "selectors";
    this.query = "";
    this.currentItem = null;
    this.currentApp = null;
    this._onEscBound = (e) => {
      if (e.key === "Escape" && this.backdrop?.style.display !== "none") {
        e.preventDefault();
        this.close();
      }
    };
  }

  /**
   * Open the workshop overlay for an ItemSheet.
   * @param {{ item?: any, app?: any, initialTab?: "templates" | "dict" }} opts
   */
  open({ item = null, app = null, initialTab = "templates" } = {}) {
    this.currentItem = item;
    this.currentApp = app;
    this.activeTab = initialTab;
    this.query = "";
    this._ensureDom();
    this._syncTheme();
    this._renderAll();
    this.backdrop.style.display = "flex";
    const input = this.backdrop.querySelector(".nyahr-rh-modal-search");
    if (input) {
      input.value = "";
      setTimeout(() => input.focus(), 20);
    }
  }

  close() {
    if (this.backdrop) {
      this.backdrop.style.display = "none";
    }
  }

  destroy() {
    document.removeEventListener("keydown", this._onEscBound, true);
    this.backdrop?.remove();
    this.backdrop = null;
  }

  _syncTheme() {
    if (!this.backdrop) return;
    const sheetEl = this.currentApp?.element instanceof HTMLElement
      ? this.currentApp.element
      : this.currentApp?.element?.[0];
    const { isDark } = resolveRuleHelperTheme(sheetEl, document.body);
    this.backdrop.classList.toggle("nyahr-rh-dark", isDark);
    this.backdrop.classList.toggle("nyahr-rh-light", !isDark);
  }

  _ensureDom() {
    if (this.backdrop && document.body.contains(this.backdrop)) return;

    const backdrop = document.createElement("div");
    backdrop.className = "nyahr-rh-modal-backdrop";
    backdrop.style.display = "none";
    backdrop.innerHTML = `
      <div class="nyahr-rh-modal" role="dialog" aria-modal="true">
        <header class="nyahr-rh-modal-header">
          <div class="nyahr-rh-modal-title-group">
            <i class="fa-solid fa-sparkles" inert></i>
            <span class="nyahr-rh-modal-title"></span>
            <span class="nyahr-rh-modal-target"></span>
          </div>
          <div class="nyahr-rh-modal-tabs">
            <button type="button" class="nyahr-rh-tab-btn" data-tab="templates">
              <i class="fa-solid fa-bolt" inert></i> <span class="nyahr-rh-tab-label"></span>
            </button>
            <button type="button" class="nyahr-rh-tab-btn" data-tab="dict">
              <i class="fa-solid fa-book-open" inert></i> <span class="nyahr-rh-tab-label"></span>
            </button>
          </div>
          <button type="button" class="nyahr-rh-modal-close">&times;</button>
        </header>

        <div class="nyahr-rh-modal-controls">
          <div class="nyahr-rh-modal-search-box">
            <i class="fa-solid fa-magnifying-glass" inert></i>
            <input type="text" class="nyahr-rh-modal-search"
                   autocomplete="off" spellcheck="false" />
          </div>
          <div class="nyahr-rh-modal-subbar"></div>
        </div>

        <div class="nyahr-rh-modal-body"></div>

        <footer class="nyahr-rh-modal-footer">
          <span class="nyahr-rh-modal-hint"></span>
          <button type="button" class="nyahr-rh-btn-secondary" data-close="1"></button>
        </footer>
      </div>
    `;

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this.close();
    });
    backdrop.querySelector(".nyahr-rh-modal-close")?.addEventListener("click", () => this.close());
    backdrop.querySelector('[data-close="1"]')?.addEventListener("click", () => this.close());

    for (const btn of backdrop.querySelectorAll(".nyahr-rh-tab-btn")) {
      btn.addEventListener("click", () => {
        this.activeTab = btn.dataset.tab || "templates";
        this._renderAll();
      });
    }

    const searchInput = backdrop.querySelector(".nyahr-rh-modal-search");
    let composing = false;
    searchInput?.addEventListener("compositionstart", () => {
      composing = true;
    });
    searchInput?.addEventListener("compositionend", () => {
      composing = false;
      this.query = searchInput.value;
      this._renderBody();
    });
    searchInput?.addEventListener("input", () => {
      if (composing) return;
      this.query = searchInput.value;
      this._renderBody();
    });

    document.body.appendChild(backdrop);
    document.addEventListener("keydown", this._onEscBound, true);
    this.backdrop = backdrop;
  }

  _syncChromeText() {
    if (!this.backdrop) return;
    const modalTitle = loc("NYAHR_RULE_HELPER.Workshop.ModalTitle", "PF2e Rule Element Workshop");
    const closeLabel = loc("NYAHR_RULE_HELPER.UI.CloseBtn", "Close");

    const dialogEl = this.backdrop.querySelector(".nyahr-rh-modal");
    dialogEl?.setAttribute("aria-label", modalTitle);

    const titleEl = this.backdrop.querySelector(".nyahr-rh-modal-title");
    if (titleEl) titleEl.textContent = modalTitle;

    const tplTabLabel = this.backdrop.querySelector('.nyahr-rh-tab-btn[data-tab="templates"] .nyahr-rh-tab-label');
    if (tplTabLabel) tplTabLabel.textContent = loc("NYAHR_RULE_HELPER.Workshop.TabTemplates", "Templates");

    const dictTabLabel = this.backdrop.querySelector('.nyahr-rh-tab-btn[data-tab="dict"] .nyahr-rh-tab-label');
    if (dictTabLabel) dictTabLabel.textContent = loc("NYAHR_RULE_HELPER.Workshop.TabDictionary", "Dictionary");

    const closeIconBtn = this.backdrop.querySelector(".nyahr-rh-modal-close");
    closeIconBtn?.setAttribute("aria-label", closeLabel);

    const searchInput = this.backdrop.querySelector(".nyahr-rh-modal-search");
    if (searchInput) {
      searchInput.placeholder = loc(
        "NYAHR_RULE_HELPER.Workshop.SearchPlaceholder",
        "Search by keyword or slug (e.g. damage / off-guard / toggle / @item)..."
      );
    }

    const hintEl = this.backdrop.querySelector(".nyahr-rh-modal-hint");
    if (hintEl) {
      hintEl.textContent = loc(
        "NYAHR_RULE_HELPER.Workshop.FooterHint",
        "Tip: Click any entry to copy its PF2e slug; templates can be inserted directly into the current item."
      );
    }

    const footerCloseBtn = this.backdrop.querySelector('[data-close="1"]');
    if (footerCloseBtn) footerCloseBtn.textContent = closeLabel;
  }

  _canWriteToItem() {
    if (!this.currentItem) return false;
    if (this.currentApp && this.currentApp.isEditable === false) return false;
    return this.currentItem.isOwner !== false;
  }

  _renderAll() {
    if (!this.backdrop) return;
    this._syncChromeText();

    const targetEl = this.backdrop.querySelector(".nyahr-rh-modal-target");
    if (targetEl) {
      if (this.currentItem) {
        targetEl.textContent = this._canWriteToItem()
          ? locFmt("NYAHR_RULE_HELPER.Workshop.TargetItem", { name: this.currentItem.name }, "Item: {name}")
          : locFmt(
              "NYAHR_RULE_HELPER.Workshop.TargetItemReadOnly",
              { name: this.currentItem.name },
              "Item: {name} (Read-Only)"
            );
      } else {
        targetEl.textContent = loc("NYAHR_RULE_HELPER.Workshop.NoTargetItem", "No item bound");
      }
    }

    for (const btn of this.backdrop.querySelectorAll(".nyahr-rh-tab-btn")) {
      btn.classList.toggle("is-active", btn.dataset.tab === this.activeTab);
    }

    this._renderSubbar();
    this._renderBody();
  }

  _renderSubbar() {
    const subbar = this.backdrop?.querySelector(".nyahr-rh-modal-subbar");
    if (!subbar) return;

    if (this.activeTab === "templates") {
      const catEntries = [{ key: ALL_TEMPLATE_CAT, label: loc("NYAHR_RULE_HELPER.UI.AllCategory", "All") }];
      const seen = new Set();
      for (const tpl of RULE_TEMPLATES) {
        const localized = getTemplateLocalized(tpl);
        if (seen.has(localized.categoryKey)) continue;
        seen.add(localized.categoryKey);
        catEntries.push({ key: localized.categoryKey, label: localized.category });
      }
      subbar.innerHTML = catEntries
        .map(
          (c) =>
            `<button type="button" class="nyahr-rh-cat-chip ${this.activeTemplateCat === c.key ? "is-active" : ""}" data-tcat="${esc(c.key)}">${esc(c.label)}</button>`
        )
        .join("");
      for (const btn of subbar.querySelectorAll("[data-tcat]")) {
        btn.addEventListener("click", () => {
          this.activeTemplateCat = btn.dataset.tcat || ALL_TEMPLATE_CAT;
          this._renderSubbar();
          this._renderBody();
        });
      }
      return;
    }

    subbar.innerHTML = DICT_SUBTABS.map(
      (st) =>
        `<button type="button" class="nyahr-rh-cat-chip ${this.activeDictSub === st.id ? "is-active" : ""}" data-dsub="${esc(st.id)}">${esc(loc(st.key, st.fallback))}</button>`
    ).join("");
    for (const btn of subbar.querySelectorAll("[data-dsub]")) {
      btn.addEventListener("click", () => {
        this.activeDictSub = btn.dataset.dsub || "selectors";
        this._renderSubbar();
        this._renderBody();
      });
    }
  }

  _renderBody() {
    const body = this.backdrop?.querySelector(".nyahr-rh-modal-body");
    if (!body) return;

    if (this.activeTab === "templates") {
      this._renderTemplatesBody(body);
    } else {
      this._renderDictionaryBody(body);
    }
  }

  _renderTemplatesBody(body) {
    const q = this.query.trim().toLowerCase();
    const filtered = RULE_TEMPLATES.filter((tpl) => {
      const localized = getTemplateLocalized(tpl);
      if (this.activeTemplateCat !== ALL_TEMPLATE_CAT && localized.categoryKey !== this.activeTemplateCat) {
        return false;
      }
      if (!q) return true;
      const hay = `${tpl.name} ${tpl.enName || ""} ${tpl.desc || ""} ${tpl.descEn || ""} ${tpl.category || ""} ${tpl.categoryEn || ""} ${(tpl.tags || []).join(" ")} ${JSON.stringify(tpl.rules)} ${tpl.rulesEn ? JSON.stringify(tpl.rulesEn) : ""}`.toLowerCase();
      return q.split(/\s+/).every((tok) => hay.includes(tok));
    });

    const canWrite = this._canWriteToItem();

    if (!filtered.length) {
      const emptyMsg = locFmt(
        "NYAHR_RULE_HELPER.UI.NoMatchingTemplatesQuery",
        { query: this.query },
        'No rule templates matching "{query}"'
      );
      body.innerHTML = `<div class="nyahr-rh-empty">${esc(emptyMsg)}</div>`;
      return;
    }

    const insertBtnLabel = loc("NYAHR_RULE_HELPER.UI.InsertBtn", "Insert");
    const insertTitle = canWrite
      ? loc("NYAHR_RULE_HELPER.Workshop.InsertTemplateTitle", "Append this template to the current item's Rule Elements")
      : loc("NYAHR_RULE_HELPER.Workshop.InsertTemplateReadOnlyTitle", "Current item is read-only");
    const copyBtnLabel = loc("NYAHR_RULE_HELPER.UI.CopySlugBtn", "Copy");
    const copyJsonTitle = loc("NYAHR_RULE_HELPER.UI.CopyJsonBtn", "Copy JSON");

    body.innerHTML = `
      <div class="nyahr-rh-tpl-grid">
        ${filtered
          .map((tpl) => {
            const t = getTemplateLocalized(tpl);
            const jsonStr = JSON.stringify(t.rules.length === 1 ? t.rules[0] : t.rules, null, 2);
            const subline = t.subtitle
              ? `${esc(t.subtitle)} · <span class="nyahr-rh-tpl-cat">${esc(t.category)}</span>`
              : `<span class="nyahr-rh-tpl-cat">${esc(t.category)}</span>`;
            return `
              <article class="nyahr-rh-tpl-card" data-tpl-id="${esc(tpl.id)}">
                <div class="nyahr-rh-tpl-head">
                  <div>
                    <div class="nyahr-rh-tpl-name">${esc(t.title)}</div>
                    <div class="nyahr-rh-tpl-en">${subline}</div>
                  </div>
                  <div class="nyahr-rh-tpl-actions">
                    <button type="button" class="nyahr-rh-btn-primary" data-insert-tpl="${esc(tpl.id)}" ${canWrite ? "" : "disabled"} title="${esc(insertTitle)}">
                      <i class="fa-solid fa-plus" inert></i> ${esc(insertBtnLabel)}
                    </button>
                    <button type="button" class="nyahr-rh-btn-secondary" data-copy-tpl="${esc(tpl.id)}" title="${esc(copyJsonTitle)}">
                      <i class="fa-solid fa-copy" inert></i> ${esc(copyBtnLabel)}
                    </button>
                  </div>
                </div>
                <p class="nyahr-rh-tpl-desc">${esc(t.desc)}</p>
                <pre class="nyahr-rh-tpl-code"><code>${esc(jsonStr)}</code></pre>
              </article>
            `;
          })
          .join("")}
      </div>
    `;

    for (const btn of body.querySelectorAll("[data-copy-tpl]")) {
      btn.addEventListener("click", () => {
        const tpl = RULE_TEMPLATES.find((t) => t.id === btn.dataset.copyTpl);
        if (!tpl) return;
        const localized = getTemplateLocalized(tpl);
        const payload = JSON.stringify(
          localized.rules.length === 1 ? localized.rules[0] : localized.rules,
          null,
          2
        );
        void copyText(payload);
      });
    }

    for (const btn of body.querySelectorAll("[data-insert-tpl]")) {
      btn.addEventListener("click", async () => {
        const tpl = RULE_TEMPLATES.find((t) => t.id === btn.dataset.insertTpl);
        if (!tpl || !this._canWriteToItem()) return;
        const localized = getTemplateLocalized(tpl);
        try {
          const rawRules = this.currentItem.toObject?.()?.system?.rules ?? this.currentItem._source?.system?.rules ?? [];
          const curRules = foundry.utils.deepClone(rawRules);
          const toInsert = foundry.utils.deepClone(localized.rules);
          await this.currentItem.update({ "system.rules": curRules.concat(toInsert) });
          globalThis.ui?.notifications?.info?.(
            locFmt("NYAHR_RULE_HELPER.UI.InsertSuccess", { name: localized.title }, "Inserted rule template: {name}")
          );
          this.close();
        } catch (err) {
          console.error("[nyahr-pf2e-rule-helper] Template insert failed:", err);
          globalThis.ui?.notifications?.error?.(
            locFmt(
              "NYAHR_RULE_HELPER.UI.InsertFailed",
              { error: err instanceof Error ? err.message : String(err) },
              "Failed to insert template: {error}"
            )
          );
        }
      });
    }
  }

  _renderDictionaryBody(body) {
    const cfg = this.getConfig();
    const base = this.catalog.getBaseCatalog();

    if (this.activeDictSub === "rules") {
      const entries = Object.values(base.ruleElements).map((r) => ({
        value: r.key,
        zh: r.zh,
        en: r.en,
        category: r.isCustom ? "live" : "core",
        desc: r.summary,
        descEn: r.summaryEn,
        aliases: r.aliases,
        fields: r.fields,
      }));
      const matches = searchEntries(entries, this.query, { limit: 60 });
      if (!matches.length) {
        const emptyMsg = loc("NYAHR_RULE_HELPER.UI.NoMatchingRules", "No matching rule elements found");
        body.innerHTML = `<div class="nyahr-rh-empty">${esc(emptyMsg)}</div>`;
        return;
      }

      const copyKeyLabel = loc("NYAHR_RULE_HELPER.UI.CopyKeyBtn", "Copy Key");
      body.innerHTML = `
        <div class="nyahr-rh-rule-ref-list">
          ${matches
            .map((r) => {
              const fieldNames = Object.keys(r.fields || {}).filter(
                (f) => !["key", "slug", "label", "priority", "ignored", "requiresEquipped", "requiresInvestment", "spinoff"].includes(f)
              );
              const fieldsHtml = fieldNames.length
                ? `<div class="nyahr-rh-schema-chips">${fieldNames
                    .slice(0, 14)
                    .map((f) => {
                      const req = r.fields[f]?.required ? "*" : "";
                      return `<span class="nyahr-rh-schema-chip">${esc(f)}${req}</span>`;
                    })
                    .join("")}</div>`
                : "";
              const rowLabel = getEntryLabel(r);
              const rowDesc = getEntryDesc(r);
              return `
                <div class="nyahr-rh-dict-row" data-copy-val="${esc(r.value)}">
                  <div class="nyahr-rh-dict-top">
                    <code class="nyahr-rh-slug">${esc(r.value)}</code>
                    <span class="nyahr-rh-zh">${esc(rowLabel)}</span>
                    <button type="button" class="nyahr-rh-copy-mini" data-copy-val="${esc(r.value)}">${esc(copyKeyLabel)}</button>
                  </div>
                  ${rowDesc ? `<div class="nyahr-rh-desc">${esc(rowDesc)}</div>` : ""}
                  ${fieldsHtml}
                </div>
              `;
            })
            .join("")}
        </div>
      `;
      this._bindCopyRows(body);
      return;
    }

    let pool = [];
    const ctxBase = { item: this.currentItem, enableLiveActorScan: cfg.enableLiveActorScan };
    switch (this.activeDictSub) {
      case "selectors":
        pool = this.catalog.getCandidatesForContext({ ...ctxBase, mode: FIELD_MODES.SELECTOR });
        break;
      case "atVars":
        pool = this.catalog.getCandidatesForContext({ ...ctxBase, mode: FIELD_MODES.FORMULA, triggerChar: "@" });
        break;
      case "injections":
        pool = this.catalog.getCandidatesForContext({ ...ctxBase, mode: FIELD_MODES.STRING_INJECTION, triggerChar: "{" });
        break;
      case "predicates":
        pool = this.catalog.getCandidatesForContext({ ...ctxBase, mode: FIELD_MODES.PREDICATE });
        break;
      case "damage":
        pool = [
          ...base.damageTypes,
          ...base.choices.damageCategory,
          ...base.iwrTypes.filter((x) => !base.damageTypes.some((d) => d.value === x.value)),
        ];
        break;
      case "paths":
        pool = [
          ...base.aelPaths,
          ...base.choices.itemAlterationProperty,
          ...base.choices.damageAlterationProperty,
          ...base.choices.adjustStrikeProperty,
        ];
        break;
      default:
        pool = [];
    }

    const matches = searchEntries(pool, this.query, { limit: 120 });
    if (!matches.length) {
      const emptyMsg = locFmt(
        "NYAHR_RULE_HELPER.UI.NoMatchingEntriesQuery",
        { query: this.query },
        'No entries matching "{query}"'
      );
      body.innerHTML = `<div class="nyahr-rh-empty">${esc(emptyMsg)}</div>`;
      return;
    }

    const copyBtnLabel = loc("NYAHR_RULE_HELPER.UI.CopySlugBtn", "Copy");
    body.innerHTML = `
      <div class="nyahr-rh-dict-list">
        ${matches
          .map((item) => {
            const meta = CATEGORY_META[item.category] || { color: "sky" };
            const catLabel = getCategoryLabel(item.category);
            const entryVal = getEntryValue(item);
            const entryLabel = getEntryLabel(item);
            const entryDesc = getEntryDesc(item);
            const liveBadge =
              item.liveValue !== undefined
                ? `<span class="nyahr-rh-live-val">= ${esc(item.liveValue)}</span>`
                : "";
            return `
              <div class="nyahr-rh-dict-row" data-copy-val="${esc(entryVal)}">
                <div class="nyahr-rh-dict-top">
                  <code class="nyahr-rh-slug">${esc(entryVal)}</code>
                  <span class="nyahr-rh-zh">${esc(entryLabel)}</span>
                  <span class="nyahr-rh-item-right">
                    ${liveBadge}
                    <span class="nyahr-rh-badge nyahr-rh-color-${esc(meta.color)}">${esc(catLabel)}</span>
                    <button type="button" class="nyahr-rh-copy-mini" data-copy-val="${esc(entryVal)}">${esc(copyBtnLabel)}</button>
                  </span>
                </div>
                ${entryDesc ? `<div class="nyahr-rh-desc">${esc(entryDesc)}</div>` : ""}
              </div>
            `;
          })
          .join("")}
      </div>
    `;
    this._bindCopyRows(body);
  }

  _bindCopyRows(body) {
    for (const row of body.querySelectorAll(".nyahr-rh-dict-row")) {
      row.addEventListener("click", (e) => {
        const val = e.target.closest("[data-copy-val]")?.dataset.copyVal || row.dataset.copyVal;
        if (val) void copyText(val);
      });
    }
  }
}
