export const MODULE_ID = "nyahr-pf2e-rule-helper";

export const SETTINGS = Object.freeze({
  ENABLED: "enabled",
  BILINGUAL_RULE_SELECT: "bilingualRuleSelect",
  ENABLE_JSON_ASSIST: "enableJsonAssist",
  ENABLE_WORKSHOP_BAR: "enableWorkshopBar",
  ENABLE_LIVE_ACTOR_SCAN: "enableLiveActorScan",
  MAX_SUGGESTIONS: "maxSuggestions",
});

/**
 * Field mode identifiers used by the context resolver and popover engine.
 */
export const FIELD_MODES = Object.freeze({
  SELECTOR: "selector",
  BASE_SPEED_SELECTOR: "base-speed-selector",
  SENSE_SELECTOR: "sense-selector",
  FORMULA: "formula",
  PREDICATE: "predicate",
  DAMAGE_TYPE: "damage-type",
  IWR_TYPE: "iwr-type",
  AEL_PATH: "ael-path",
  ITEM_ALT_PROPERTY: "item-alt-property",
  DAMAGE_ALT_PROPERTY: "damage-alt-property",
  ADJUST_STRIKE_PROPERTY: "adjust-strike-property",
  ITEM_TYPE: "item-type",
  AEL_MODE: "ael-mode",
  PHASE: "phase",
  MODIFIER_TYPE: "modifier-type",
  UUID: "uuid",
  TRAIT: "trait",
  NOTE_TEXT: "note-text",
  STRING_INJECTION: "string-injection",
  JSON_CODE: "json-code",
});

/**
 * Category metadata for visual color badges in the autocomplete popover.
 */
export const CATEGORY_META = Object.freeze({
  core: { zh: "核心全局", en: "Core", color: "gold" },
  attack: { zh: "攻击打击", en: "Attack", color: "crimson" },
  damage: { zh: "伤害治疗", en: "Damage", color: "orange" },
  defense: { zh: "防御生命", en: "Defense", color: "emerald" },
  save: { zh: "豁免检定", en: "Save", color: "teal" },
  skill: { zh: "技能察觉", en: "Skill", color: "sky" },
  spell: { zh: "施法/DC", en: "Spell/DC", color: "violet" },
  speed: { zh: "移动速度", en: "Speed", color: "cyan" },
  weapon: { zh: "武器/动态", en: "Weapon", color: "amber" },
  actor: { zh: "角色数据", en: "Actor", color: "sky" },
  item: { zh: "物品数据", en: "Item", color: "violet" },
  condition: { zh: "状态条件", en: "Condition", color: "rose" },
  target: { zh: "目标谓语", en: "Target", color: "crimson" },
  self: { zh: "自身谓语", en: "Self", color: "teal" },
  action: { zh: "动作结果", en: "Action", color: "amber" },
  logic: { zh: "逻辑运算", en: "Operator", color: "gold" },
  math: { zh: "公式函数", en: "Math", color: "cyan" },
  inject: { zh: "动态注入", en: "Inject", color: "violet" },
  live: { zh: "实时采集", en: "Live", color: "emerald" },
  inline: { zh: "内联语法", en: "Inline", color: "orange" },
  schema: { zh: "规则字段", en: "Field", color: "sky" },
  enum: { zh: "枚举选项", en: "Choice", color: "teal" },
  compendium: { zh: "世界/合集", en: "UUID", color: "amber" },
  trait: { zh: "特征标签", en: "Trait", color: "rose" },
  path: { zh: "数据路径", en: "Path", color: "cyan" },
});

/**
 * Resolve dark/light theme state for floating overlays (autocomplete popover & workshop modal),
 * honoring NYAHR Tactical UI dark presets, Light Theme, and standalone Foundry themes.
 * @param {Element | null | undefined} sheetEl
 * @param {Element | null | undefined} [bodyEl]
 * @returns {{ isDark: boolean, isBlueArchive: boolean, isNyahrUi: boolean }}
 */
export function resolveRuleHelperTheme(sheetEl, bodyEl = globalThis.document?.body) {
  const bodyCls = bodyEl?.classList;
  const isNyahrUi = Boolean(bodyCls?.contains("nyahr-ui-active"));
  const isBlueArchive = isNyahrUi && Boolean(bodyCls?.contains("nyahr-ui-accent-blue-archive"));
  if (isBlueArchive) {
    return { isDark: false, isBlueArchive: true, isNyahrUi: true };
  }
  if (isNyahrUi) {
    return { isDark: true, isBlueArchive: false, isNyahrUi: true };
  }
  const isDark = Boolean(
    sheetEl?.classList?.contains("theme-dark") ||
      (!sheetEl?.classList?.contains("theme-light") && bodyCls?.contains("theme-dark"))
  );
  return { isDark, isBlueArchive: false, isNyahrUi: false };
}

/**
 * Determine whether the active Foundry i18n locale is Chinese (`zh*` or `cn`).
 * Defaults to English (`false`) when `game.i18n.lang` is English or unavailable.
 * @param {any} [gameRef]
 * @returns {boolean}
 */
export function isChineseLocale(gameRef = globalThis.game) {
  const lang = String(gameRef?.i18n?.lang || "").trim().toLowerCase();
  return lang === "cn" || lang.startsWith("zh");
}

/**
 * Localize a `NYAHR_RULE_HELPER.*` key with an English fallback when outside Foundry.
 * @param {string} key
 * @param {string} [fallback]
 * @param {any} [gameRef]
 * @returns {string}
 */
export function loc(key, fallback = "", gameRef = globalThis.game) {
  const i18n = gameRef?.i18n;
  if (i18n && typeof i18n.localize === "function") {
    const out = i18n.localize(key);
    if (out && out !== key) return out;
  }
  return fallback || key;
}

/**
 * Format a `NYAHR_RULE_HELPER.*` key with named placeholders and English fallback.
 * @param {string} key
 * @param {Record<string, any>} [data]
 * @param {string} [fallback]
 * @param {any} [gameRef]
 * @returns {string}
 */
export function locFmt(key, data = {}, fallback = "", gameRef = globalThis.game) {
  const i18n = gameRef?.i18n;
  if (i18n && typeof i18n.format === "function") {
    const hasKey = typeof i18n.has === "function" ? i18n.has(key) : true;
    if (hasKey) {
      const out = i18n.format(key, data);
      if (out && out !== key) return out;
    }
  }
  let out = fallback || key;
  for (const [k, v] of Object.entries(data || {})) {
    out = out.replaceAll(`{${k}}`, String(v ?? ""));
  }
  return out;
}

/**
 * Resolve a localized category badge label from `CATEGORY_META`.
 * @param {string} category
 * @param {any} [gameRef]
 * @returns {string}
 */
export function getCategoryLabel(category, gameRef = globalThis.game) {
  const meta = CATEGORY_META[category];
  if (!meta) return category || "PF2e";
  return isChineseLocale(gameRef) ? meta.zh : meta.en;
}

/**
 * Resolve locale-aware insertion value for an entry (supports optional `valueEn`).
 * @param {Record<string, any> | null | undefined} entry
 * @param {any} [gameRef]
 * @returns {string}
 */
export function getEntryValue(entry, gameRef = globalThis.game) {
  if (!entry) return "";
  return !isChineseLocale(gameRef) && entry.valueEn ? entry.valueEn : (entry.value || "");
}

/**
 * Resolve locale-aware display label for a dictionary entry.
 * @param {Record<string, any> | null | undefined} entry
 * @param {any} [gameRef]
 * @returns {string}
 */
export function getEntryLabel(entry, gameRef = globalThis.game) {
  if (!entry) return "";
  if (isChineseLocale(gameRef)) return entry.zh || entry.en || "";
  return entry.en || entry.value || "";
}

/**
 * Resolve locale-aware description for a dictionary entry (never leaks Chinese in non-ZH locales).
 * @param {Record<string, any> | null | undefined} entry
 * @param {any} [gameRef]
 * @returns {string}
 */
export function getEntryDesc(entry, gameRef = globalThis.game) {
  if (!entry) return "";
  if (isChineseLocale(gameRef)) return entry.desc || entry.descEn || "";
  return entry.descEn || "";
}

/**
 * Resolve locale-aware Rule Element summary.
 * @param {Record<string, any> | null | undefined} ruleMeta
 * @param {any} [gameRef]
 * @returns {string}
 */
export function getRuleSummary(ruleMeta, gameRef = globalThis.game) {
  if (!ruleMeta) return "";
  if (isChineseLocale(gameRef)) return ruleMeta.summary || ruleMeta.summaryEn || "";
  return ruleMeta.summaryEn || ruleMeta.en || ruleMeta.key || "";
}

/**
 * Resolve locale-aware display fields and rule payload for a `RULE_TEMPLATES` entry.
 * @param {Record<string, any>} tpl
 * @param {any} [gameRef]
 */
export function getTemplateLocalized(tpl, gameRef = globalThis.game) {
  const isZh = isChineseLocale(gameRef);
  return {
    title: isZh ? tpl.name : (tpl.enName || tpl.name),
    subtitle: isZh ? (tpl.enName || "") : "",
    category: isZh ? tpl.category : (tpl.categoryEn || tpl.category),
    categoryKey: tpl.categoryEn || tpl.category,
    desc: isZh ? tpl.desc : (tpl.descEn || ""),
    rules: !isZh && Array.isArray(tpl.rulesEn) ? tpl.rulesEn : tpl.rules,
  };
}
