import { FIELD_MODES } from "./constants.js";
import {
  AEL_PATHS,
  AT_VARIABLES,
  BASE_SPEED_SELECTORS,
  CORE_PREDICATES,
  CORE_SELECTORS,
  FIELD_CHOICE_DICTS,
  INJECTION_PATHS,
  NOTE_INLINE_SNIPPETS,
  RULE_ELEMENT_DOCS,
} from "./dictionary-data.js";

/**
 * Safely resolve nested key path in an object (e.g. "PF2E.TraitFire").
 * @param {Record<string, any> | null | undefined} obj
 * @param {string} path
 * @returns {string | null}
 */
function getNestedString(obj, path) {
  if (!obj || typeof path !== "string") return null;
  const parts = path.split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") return null;
    cur = cur[part];
  }
  return typeof cur === "string" ? cur : null;
}

/**
 * Resolve both active (Chinese) and fallback (English) localized strings for a PF2e i18n key.
 * @param {string} keyOrLabel
 * @param {any} gameRef
 * @returns {{ zh: string, en: string }}
 */
export function resolveBilingualLabel(keyOrLabel, gameRef = globalThis.game) {
  if (!keyOrLabel || typeof keyOrLabel !== "string") {
    return { zh: "", en: "" };
  }
  const i18n = gameRef?.i18n;
  if (!i18n) {
    return { zh: keyOrLabel, en: keyOrLabel };
  }
  const localized = typeof i18n.localize === "function" ? i18n.localize(keyOrLabel) : keyOrLabel;
  const fallbackEn = getNestedString(i18n._fallback, keyOrLabel) || localized;
  return {
    zh: localized || keyOrLabel,
    en: fallbackEn || keyOrLabel,
  };
}

/**
 * Merge dictionary entries by `value`, preserving curated descriptions and enriching with runtime labels.
 * @param {Array<Record<string, any>>} primary
 * @param {Array<Record<string, any>>} extra
 */
function mergeEntries(primary, extra) {
  const map = new Map();
  for (const item of primary) {
    map.set(item.value, { ...item, aliases: [...(item.aliases || [])] });
  }
  for (const item of extra) {
    const existing = map.get(item.value);
    if (!existing) {
      map.set(item.value, { ...item, aliases: [...(item.aliases || [])] });
    } else {
      if (item.zh && (!existing.zh || existing.zh === existing.value)) existing.zh = item.zh;
      if (item.en && (!existing.en || existing.en === existing.value)) existing.en = item.en;
      if (item.descEn && !existing.descEn) existing.descEn = item.descEn;
      if (item.valueEn && !existing.valueEn) existing.valueEn = item.valueEn;
      if (item.liveValue !== undefined) existing.liveValue = item.liveValue;
      if (item.aliases?.length) {
        const merged = new Set([...(existing.aliases || []), ...item.aliases]);
        existing.aliases = [...merged];
      }
    }
  }
  return [...map.values()];
}

/**
 * Safely read a dot-path from a RollData object and return a short preview string for numbers/booleans/short strings.
 * @param {Record<string, any>} root
 * @param {string} dotPath
 * @returns {string | undefined}
 */
function readPreviewValue(root, dotPath) {
  if (!root || !dotPath) return undefined;
  const parts = dotPath.split(".");
  let cur = root;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  if (typeof cur === "number" && Number.isFinite(cur)) {
    return String(cur);
  }
  if (typeof cur === "boolean") {
    return cur ? "true" : "false";
  }
  if (typeof cur === "string" && cur.length > 0 && cur.length <= 24) {
    return cur;
  }
  return undefined;
}

/**
 * Runtime catalog builder that merges curated PF2e data with live `CONFIG.PF2E`, `game.i18n`,
 * `game.pf2e.RuleElements`, active Item/Actor RollData & RollOptions, and lazy Compendium UUIDs.
 */
export class RuntimeCatalog {
  /**
   * @param {{ game?: any, CONFIG?: any, canvas?: any }} [env]
   */
  constructor(env = {}) {
    this._env = env;
    this._baseBuilt = false;
    this._base = null;
    this._uuidCache = null;
    this._uuidLoading = null;
  }

  get game() {
    return this._env.game ?? globalThis.game;
  }

  get CONFIG() {
    return this._env.CONFIG ?? globalThis.CONFIG;
  }

  get canvas() {
    return this._env.canvas ?? globalThis.canvas;
  }

  /**
   * Invalidate cached base catalog (e.g. if language or modules change).
   */
  invalidate() {
    this._baseBuilt = false;
    this._base = null;
    this._uuidCache = null;
  }

  /**
   * Build static + CONFIG.PF2E + live Schema catalog once per session.
   */
  getBaseCatalog() {
    if (this._baseBuilt && this._base) return this._base;

    const pf2eConfig = this.CONFIG?.PF2E || {};
    const gameRef = this.game;

    const dynamicSelectors = [];
    const dynamicPredicates = [];
    const dynamicDamageTypes = [];
    const dynamicIwrTypes = [];
    const dynamicSenses = [];
    const dynamicTraits = [];
    const dynamicAelPaths = [];

    // 1. Skills -> selector + -dc + AEL rank path
    for (const [slug, cfg] of Object.entries(pf2eConfig.skills || {})) {
      const labelKey = typeof cfg === "string" ? cfg : cfg?.label;
      const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
      dynamicSelectors.push({
        value: slug,
        zh: zh || slug,
        en: en || slug,
        category: "skill",
        desc: `${zh || slug}技能检定`,
        descEn: `${en || slug} skill check`,
        aliases: [zh, en, `${zh}检定`].filter(Boolean),
      });
      dynamicSelectors.push({
        value: `${slug}-dc`,
        zh: `${zh || slug} DC`,
        en: `${en || slug} DC`,
        category: "skill",
        desc: `${zh || slug}被动防御 DC`,
        descEn: `${en || slug} passive defense DC`,
        aliases: [`${zh}dc`, `${en} dc`].filter(Boolean),
      });
      dynamicAelPaths.push({
        value: `system.skills.${slug}.rank`,
        zh: `${zh || slug}熟练阶 (0-4)`,
        en: `${en || slug} Rank (0-4)`,
        category: "path",
        desc: `修改角色${zh || slug}技能熟练度（0未受训-4传奇）`,
        descEn: `Modify ${en || slug} skill proficiency rank (0 untrained - 4 legendary)`,
        aliases: [`${zh}熟练`, slug].filter(Boolean),
      });
    }

    // 2. Damage Types
    for (const [slug, labelKey] of Object.entries(pf2eConfig.damageTypes || {})) {
      const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
      dynamicDamageTypes.push({
        value: slug,
        zh: zh || slug,
        en: en || slug,
        category: "damage",
        desc: `伤害类型：${zh || slug} (${en || slug})`,
        descEn: `Damage type: ${en || slug}`,
        aliases: [zh, en, `${zh}伤害`].filter(Boolean),
      });
      dynamicPredicates.push({
        value: `damage:type:${slug}`,
        zh: `伤害类型：${zh || slug}`,
        en: `Damage Type: ${en || slug}`,
        category: "damage",
        desc: `当伤害包含${zh || slug}类型时生效`,
        descEn: `Applies when damage includes ${en || slug}`,
        aliases: [zh, `${zh}伤害`, slug].filter(Boolean),
      });
    }

    // 3. Resistance / Weakness / Immunity Types
    const iwrMerged = new Map();
    const iwrSources = [
      ["resistanceTypes", "抗力类型", "Resistance"],
      ["weaknessTypes", "弱点类型", "Weakness"],
      ["immunityTypes", "免疫类型", "Immunity"],
    ];
    for (const [key, labelPrefix, labelPrefixEn] of iwrSources) {
      for (const [slug, labelKey] of Object.entries(pf2eConfig[key] || {})) {
        if (iwrMerged.has(slug)) continue;
        const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
        iwrMerged.set(slug, {
          value: slug,
          zh: zh || slug,
          en: en || slug,
          category: "defense",
          desc: `${labelPrefix} / IWR：${zh || slug}`,
          descEn: `${labelPrefixEn} / IWR: ${en || slug}`,
          aliases: [zh, en, slug].filter(Boolean),
        });
      }
    }
    dynamicIwrTypes.push(...iwrMerged.values());

    // 4. Senses
    for (const [slug, labelKey] of Object.entries(pf2eConfig.senses || {})) {
      const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
      dynamicSenses.push({
        value: slug,
        zh: zh || slug,
        en: en || slug,
        category: "core",
        desc: `Sense 感官：${zh || slug} (${en || slug})`,
        descEn: `Sense: ${en || slug}`,
        aliases: [zh, en, "感官"].filter(Boolean),
      });
    }

    // 5. Weapon Groups -> group attack/damage selectors + item:group predicate
    for (const [slug, labelKey] of Object.entries(pf2eConfig.weaponGroups || {})) {
      const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
      dynamicSelectors.push({
        value: `${slug}-group-attack-roll`,
        zh: `${zh || slug}武器组攻击检定`,
        en: `${en || slug} Group Attack`,
        category: "weapon",
        desc: `仅作用于${zh || slug}武器组的攻击检定`,
        descEn: `Attack rolls for the ${en || slug} weapon group`,
        aliases: [`${zh}攻击`, `${zh}组`, slug].filter(Boolean),
      });
      dynamicSelectors.push({
        value: `${slug}-group-damage`,
        zh: `${zh || slug}武器组伤害`,
        en: `${en || slug} Group Damage`,
        category: "weapon",
        desc: `仅作用于${zh || slug}武器组的伤害掷骰`,
        descEn: `Damage rolls for the ${en || slug} weapon group`,
        aliases: [`${zh}伤害`, `${zh}组`, slug].filter(Boolean),
      });
      dynamicPredicates.push({
        value: `item:group:${slug}`,
        zh: `武器组：${zh || slug}`,
        en: `Weapon Group: ${en || slug}`,
        category: "weapon",
        desc: `武器属于${zh || slug}武器组时生效`,
        descEn: `Applies when the weapon belongs to the ${en || slug} group`,
        aliases: [zh, `${zh}武器`, slug].filter(Boolean),
      });
    }

    // 6. Conditions -> self:condition:* and target:condition:* predicates
    for (const [slug, labelKey] of Object.entries(pf2eConfig.conditionTypes || {})) {
      const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
      dynamicPredicates.push({
        value: `target:condition:${slug}`,
        zh: `目标处于${zh || slug}`,
        en: `Target Condition: ${en || slug}`,
        category: "target",
        desc: `当目标拥有${zh || slug}状态时生效`,
        descEn: `Applies when the target has the ${en || slug} condition`,
        aliases: [`目标${zh}`, zh, en, slug].filter(Boolean),
      });
      dynamicPredicates.push({
        value: `self:condition:${slug}`,
        zh: `自身处于${zh || slug}`,
        en: `Self Condition: ${en || slug}`,
        category: "self",
        desc: `当角色自身拥有${zh || slug}状态时生效`,
        descEn: `Applies when the actor has the ${en || slug} condition`,
        aliases: [`自身${zh}`, zh, en, slug].filter(Boolean),
      });
    }

    // 7. Traits (weaponTraits, spellTraits, effectTraits, creatureTypes)
    const traitMap = new Map();
    const traitBags = [
      pf2eConfig.weaponTraits,
      pf2eConfig.spellTraits,
      pf2eConfig.effectTraits,
      pf2eConfig.creatureTypes,
      pf2eConfig.damageTraits,
    ];
    for (const bag of traitBags) {
      for (const [slug, labelKey] of Object.entries(bag || {})) {
        if (traitMap.has(slug)) continue;
        const { zh, en } = resolveBilingualLabel(labelKey, gameRef);
        traitMap.set(slug, {
          value: slug,
          zh: zh || slug,
          en: en || slug,
          category: "trait",
          desc: `特征：${zh || slug} (${en || slug})`,
          descEn: `Trait: ${en || slug}`,
          aliases: [zh, en, slug].filter(Boolean),
        });
      }
    }
    dynamicTraits.push(...traitMap.values());
    for (const trait of dynamicTraits) {
      dynamicPredicates.push({
        value: `item:trait:${trait.value}`,
        zh: `物品特征：${trait.zh}`,
        en: `Item Trait: ${trait.en}`,
        category: "item",
        desc: `物品/检定带有${trait.zh}特征时生效`,
        descEn: `Applies when the item or check has the ${trait.en} trait`,
        aliases: [trait.zh, `特征${trait.zh}`, trait.en].filter(Boolean),
      });
      dynamicPredicates.push({
        value: `target:trait:${trait.value}`,
        zh: `目标特征：${trait.zh}`,
        en: `Target Trait: ${trait.en}`,
        category: "target",
        desc: `目标生物带有${trait.zh}特征时生效`,
        descEn: `Applies when the target creature has the ${trait.en} trait`,
        aliases: [`目标${trait.zh}`, trait.zh, trait.en].filter(Boolean),
      });
    }

    // 8. Live Rule Element Registry & Schemas
    const ruleElements = this._collectRuleElementMetadata();

    // Fallback default damage types when running outside Foundry (e.g. unit tests)
    const fallbackDamageTypes = [
      { value: "acid", zh: "酸蚀", en: "Acid", category: "damage", desc: "酸蚀伤害", descEn: "Acid damage", aliases: ["酸", "suanshi"] },
      { value: "bleed", zh: "流血", en: "Bleed", category: "damage", desc: "流血伤害", descEn: "Bleed damage", aliases: ["流血", "liuxue"] },
      { value: "bludgeoning", zh: "钝击", en: "Bludgeoning", category: "damage", desc: "钝击物理伤害", descEn: "Bludgeoning physical damage", aliases: ["钝击", "dunji"] },
      { value: "cold", zh: "寒冷", en: "Cold", category: "damage", desc: "寒冷伤害", descEn: "Cold damage", aliases: ["冰", "冰冻", "hanleng"] },
      { value: "electricity", zh: "电击", en: "Electricity", category: "damage", desc: "电击伤害", descEn: "Electricity damage", aliases: ["雷", "电", "dianji"] },
      { value: "fire", zh: "火焰", en: "Fire", category: "damage", desc: "火焰伤害", descEn: "Fire damage", aliases: ["火", "huoyan"] },
      { value: "force", zh: "力场", en: "Force", category: "damage", desc: "力场伤害", descEn: "Force damage", aliases: ["力场", "lichang"] },
      { value: "mental", zh: "心灵", en: "Mental", category: "damage", desc: "心灵伤害", descEn: "Mental damage", aliases: ["精神", "xinling"] },
      { value: "piercing", zh: "穿刺", en: "Piercing", category: "damage", desc: "穿刺物理伤害", descEn: "Piercing physical damage", aliases: ["穿刺", "chuanci"] },
      { value: "poison", zh: "毒素", en: "Poison", category: "damage", desc: "毒素伤害", descEn: "Poison damage", aliases: ["毒", "dusu"] },
      { value: "slashing", zh: "挥砍", en: "Slashing", category: "damage", desc: "挥砍物理伤害", descEn: "Slashing physical damage", aliases: ["斩击", "挥砍", "huikan"] },
      { value: "sonic", zh: "音波", en: "Sonic", category: "damage", desc: "音波伤害", descEn: "Sonic damage", aliases: ["声波", "yinbo"] },
      { value: "spirit", zh: "精魂", en: "Spirit", category: "damage", desc: "精魂伤害", descEn: "Spirit damage", aliases: ["灵魂", "精魂", "jinghun"] },
      { value: "vitality", zh: "命能", en: "Vitality", category: "damage", desc: "命能/正能量伤害", descEn: "Vitality (positive) damage", aliases: ["正能量", "命能", "positive"] },
      { value: "void", zh: "虚能", en: "Void", category: "damage", desc: "虚能/负能量伤害", descEn: "Void (negative) damage", aliases: ["负能量", "虚能", "negative"] },
      { value: "untyped", zh: "无名", en: "Untyped", category: "damage", desc: "无类型伤害", descEn: "Untyped damage", aliases: ["无类型"] },
    ];

    const fallbackSenses = [
      { value: "darkvision", zh: "黑暗视觉", en: "Darkvision", category: "core", desc: "黑暗视觉", descEn: "See in darkness", aliases: ["黑暗"] },
      { value: "greater-darkvision", zh: "高等黑暗视觉", en: "Greater Darkvision", category: "core", desc: "看穿魔法黑暗", descEn: "See through magical darkness", aliases: ["高等黑暗"] },
      { value: "low-light-vision", zh: "昏暗视觉", en: "Low-Light Vision", category: "core", desc: "昏暗视觉", descEn: "See clearly in dim light", aliases: ["昏暗"] },
      { value: "scent", zh: "嗅觉", en: "Scent", category: "core", desc: "灵敏嗅觉", descEn: "Detect creatures by scent", aliases: ["嗅觉"] },
      { value: "tremorsense", zh: "震颤感知", en: "Tremorsense", category: "core", desc: "震颤感知", descEn: "Detect vibrations through surfaces", aliases: ["震颤"] },
      { value: "lifesense", zh: "生命感知", en: "Lifesense", category: "core", desc: "生命感知", descEn: "Sense living or undead essence", aliases: ["生命感知"] },
      { value: "thoughtsense", zh: "思维感知", en: "Thoughtsense", category: "core", desc: "思维感知", descEn: "Sense thinking creatures", aliases: ["思维"] },
      { value: "echolocation", zh: "回声定位", en: "Echolocation", category: "core", desc: "回声定位", descEn: "Locate targets using sound waves", aliases: ["回声"] },
      { value: "see-invisibility", zh: "识破隐形", en: "See Invisibility", category: "core", desc: "看破隐形", descEn: "See invisible creatures and objects", aliases: ["看隐形"] },
      { value: "truesight", zh: "真知术视野", en: "Truesight", category: "core", desc: "真知视野", descEn: "See through illusions and disguises", aliases: ["真知"] },
    ];

    this._base = {
      selectors: mergeEntries(CORE_SELECTORS, dynamicSelectors),
      baseSpeedSelectors: [...BASE_SPEED_SELECTORS],
      senseSelectors: dynamicSenses.length ? dynamicSenses : fallbackSenses,
      atVariables: [...AT_VARIABLES],
      injectionPaths: [...INJECTION_PATHS],
      predicates: mergeEntries(CORE_PREDICATES, dynamicPredicates),
      damageTypes: dynamicDamageTypes.length ? mergeEntries(fallbackDamageTypes, dynamicDamageTypes) : fallbackDamageTypes,
      iwrTypes: dynamicIwrTypes.length ? dynamicIwrTypes : fallbackDamageTypes,
      aelPaths: mergeEntries(AEL_PATHS, dynamicAelPaths),
      traits: dynamicTraits,
      noteSnippets: [...NOTE_INLINE_SNIPPETS],
      choices: FIELD_CHOICE_DICTS,
      ruleElements,
    };
    this._baseBuilt = true;
    return this._base;
  }

  /**
   * Collect live metadata & schema fields for all built-in and custom PF2e Rule Elements.
   */
  _collectRuleElementMetadata() {
    const gameRef = this.game;
    const builtin = gameRef?.pf2e?.RuleElements?.builtin || {};
    const custom = gameRef?.pf2e?.RuleElements?.custom || {};
    const allKeys = new Set([
      ...Object.keys(RULE_ELEMENT_DOCS),
      ...Object.keys(builtin),
      ...Object.keys(custom),
    ]);

    /** @type {Record<string, any>} */
    const result = {};
    for (const key of allKeys) {
      const doc = RULE_ELEMENT_DOCS[key];
      const i18nKey = `PF2E.RuleElement.${key}`;
      const loc = resolveBilingualLabel(i18nKey, gameRef);
      const zh = (loc.zh && loc.zh !== i18nKey ? loc.zh : null) || doc?.zh || key;
      const en = (loc.en && loc.en !== i18nKey ? loc.en : null) || doc?.en || key;
      const cls = builtin[key] || custom[key];

      /** @type {Record<string, { type: string, required: boolean, choices?: string[], elemChoices?: string[] }>} */
      const fields = {};
      if (cls && typeof cls.defineSchema === "function") {
        try {
          const def = cls.defineSchema() || {};
          for (const [fname, fobj] of Object.entries(def)) {
            const info = {
              type: fobj?.constructor?.name || "Field",
              required: Boolean(fobj?.required),
            };
            if (Array.isArray(fobj?.choices)) {
              info.choices = fobj.choices.map(String);
            } else if (fobj?.choices && typeof fobj.choices === "object") {
              info.choices = Object.keys(fobj.choices);
            }
            if (Array.isArray(fobj?.element?.choices)) {
              info.elemChoices = fobj.element.choices.map(String);
            } else if (fobj?.element?.choices && typeof fobj.element.choices === "object") {
              info.elemChoices = Object.keys(fobj.element.choices);
            }
            fields[fname] = info;
          }
        } catch {
          // Ignore custom schema errors safely
        }
      }

      result[key] = {
        key,
        zh,
        en,
        summary: doc?.summary || `${zh} (${key})`,
        summaryEn: doc?.summaryEn || `${en} (${key})`,
        aliases: [...new Set([...(doc?.aliases || []), zh, en, key])],
        isCustom: Boolean(custom[key] && !builtin[key]),
        fields,
      };
    }
    return result;
  }

  /**
   * Harvest live contextual selectors, variables, injections, and roll options from the current Item & Actor.
   * @param {any} item
   * @param {{ enableLiveActorScan?: boolean }} [options]
   */
  collectLiveContext(item, options = {}) {
    const enableLive = options.enableLiveActorScan !== false;
    const liveSelectors = [];
    const livePredicates = [];
    const liveInjections = [];
    const liveVariablePreviews = new Map();

    // 1. From current item's ChoiceSet rules -> instant `{item|flags.pf2e.rulesSelections.<flag>}` suggestions
    const rules = item?._source?.system?.rules || item?.system?.rules || [];
    if (Array.isArray(rules)) {
      for (const r of rules) {
        if (r?.key === "ChoiceSet" && (r.flag || r.slug)) {
          const flagName = String(r.flag || r.slug).trim();
          if (flagName) {
            liveInjections.push({
              value: `{item|flags.pf2e.rulesSelections.${flagName}}`,
              zh: `本物品选择集：${flagName}`,
              en: `ChoiceSet Flag: ${flagName}`,
              category: "live",
              desc: "自动识别当前物品上的 ChoiceSet 选择结果",
              descEn: "Auto-detected ChoiceSet selection on this item",
              aliases: [flagName, "choiceset", "选择集"],
            });
          }
        }
        if (r?.key === "RollOption" && r.option) {
          const opt = String(r.option).trim();
          if (opt) {
            livePredicates.push({
              value: opt,
              zh: `本物品开关：${r.label || opt}`,
              en: `Item RollOption: ${opt}`,
              category: "live",
              desc: "自动识别当前物品上声明的 RollOption 开关词条",
              descEn: "Auto-detected RollOption declared on this item",
              aliases: [r.label || "", "开关", "本物品"].filter(Boolean),
            });
          }
        }
      }
    }

    // 2. From current item rollOptions & rollData
    if (item && enableLive) {
      try {
        if (typeof item.getRollOptions === "function") {
          const itemOpts = item.getRollOptions("item") || [];
          for (const opt of itemOpts.slice(0, 60)) {
            if (typeof opt === "string" && opt.length > 0 && !opt.includes("signature:")) {
              livePredicates.push({
                value: opt,
                zh: "当前物品实时选项",
                en: "Live Item Option",
                category: "live",
                desc: `来自当前物品 (${item.name || "Item"}) 的实时 RollOption`,
                descEn: `Live RollOption from current item (${item.name || "Item"})`,
                aliases: ["物品选项", "实时"],
              });
            }
          }
        }
      } catch {
        // Ignore safely
      }

      try {
        const itemRd = typeof item.getRollData === "function" ? item.getRollData() : null;
        if (itemRd) {
          for (const path of ["item.badge.value", "item.badge.max", "item.level", "item.rank"]) {
            const val = readPreviewValue(itemRd, path);
            if (val !== undefined) liveVariablePreviews.set(`@${path}`, val);
          }
        }
        if (item.system?.badge?.value !== undefined) {
          liveVariablePreviews.set("@item.badge.value", String(item.system.badge.value));
        }
      } catch {
        // Ignore safely
      }
    }

    // 3. From owning actor or currently selected token's actor
    const actor = enableLive
      ? item?.actor || this.canvas?.tokens?.controlled?.[0]?.actor || null
      : null;

    if (actor) {
      const actorName = actor.name || "Actor";

      // Custom Lore skills & strikes -> live selectors
      try {
        const items = actor.items || [];
        for (const owned of items) {
          if (owned?.type === "lore" && owned.slug) {
            liveSelectors.push({
              value: owned.slug,
              zh: `学识：${owned.name}`,
              en: `Lore: ${owned.slug}`,
              category: "live",
              desc: `来自角色「${actorName}」的学识技能`,
              descEn: `Lore skill from actor "${actorName}"`,
              aliases: [owned.name, "学识", "lore"],
            });
          }
        }
        const actions = actor.system?.actions || [];
        for (const strike of actions.slice(0, 12)) {
          if (strike?.slug) {
            liveSelectors.push({
              value: `${strike.slug}-attack`,
              zh: `打击攻击：${strike.label || strike.slug}`,
              en: `Strike Attack: ${strike.slug}`,
              category: "live",
              desc: `来自角色「${actorName}」的专属打击攻击域`,
              descEn: `Strike attack selector from actor "${actorName}"`,
              aliases: [strike.label || "", "打击", "攻击"].filter(Boolean),
            });
            liveSelectors.push({
              value: `${strike.slug}-damage`,
              zh: `打击伤害：${strike.label || strike.slug}`,
              en: `Strike Damage: ${strike.slug}`,
              category: "live",
              desc: `来自角色「${actorName}」的专属打击伤害域`,
              descEn: `Strike damage selector from actor "${actorName}"`,
              aliases: [strike.label || "", "打击", "伤害"].filter(Boolean),
            });
          }
        }
      } catch {
        // Ignore safely
      }

      // Live RollOptions on actor
      try {
        const rollOptionMap = actor.flags?.pf2e?.rollOptions || {};
        const seen = new Set();
        for (const [domain, domainObj] of Object.entries(rollOptionMap)) {
          if (!domainObj || typeof domainObj !== "object") continue;
          for (const [opt, active] of Object.entries(domainObj)) {
            if (!active || seen.has(opt) || opt.includes("signature:")) continue;
            seen.add(opt);
            if (seen.size > 160) break;
            livePredicates.push({
              value: opt,
              zh: `角色实时选项 [${domain}]`,
              en: `Live Actor Option (${domain})`,
              category: "live",
              desc: `当前角色「${actorName}」已激活的实时 RollOption`,
              descEn: `Active RollOption on actor "${actorName}"`,
              aliases: [domain, "实时", "角色选项"],
            });
          }
          if (seen.size > 160) break;
        }
      } catch {
        // Ignore safely
      }

      // Live RollData previews for `@actor.*`
      try {
        const rd = typeof actor.getRollData === "function" ? actor.getRollData() : { actor };
        const checkPaths = [
          "actor.level",
          "actor.abilities.str.mod",
          "actor.abilities.dex.mod",
          "actor.abilities.con.mod",
          "actor.abilities.int.mod",
          "actor.abilities.wis.mod",
          "actor.abilities.cha.mod",
          "actor.attributes.hp.max",
          "actor.attributes.hp.value",
          "actor.attributes.hp.temp",
          "actor.attributes.ac.value",
          "actor.attributes.speed.total",
          "actor.attributes.classDC.value",
          "actor.attributes.classDC.rank",
          "actor.saves.fortitude.mod",
          "actor.saves.reflex.mod",
          "actor.saves.will.mod",
          "actor.perception.mod",
          "actor.perception.rank",
        ];
        for (const path of checkPaths) {
          const val = readPreviewValue(rd, path);
          if (val !== undefined) liveVariablePreviews.set(`@${path}`, val);
        }
      } catch {
        // Ignore safely
      }
    }

    return {
      actorName: actor?.name || null,
      liveSelectors,
      livePredicates,
      liveInjections,
      liveVariablePreviews,
    };
  }

  /**
   * Build the full candidate list for a specific field mode & rule context.
   * @param {{ mode: string, ruleKey?: string, item?: any, triggerChar?: string | null, enableLiveActorScan?: boolean }} ctx
   * @returns {Array<Record<string, any>>}
   */
  getCandidatesForContext(ctx) {
    const base = this.getBaseCatalog();
    const live = this.collectLiveContext(ctx.item, {
      enableLiveActorScan: ctx.enableLiveActorScan,
    });

    // Trigger-specific override: `@` or `{` anywhere!
    if (ctx.triggerChar === "{") {
      return mergeEntries(live.liveInjections, base.injectionPaths);
    }
    if (ctx.triggerChar === "@") {
      if (ctx.mode === FIELD_MODES.NOTE_TEXT) {
        return mergeEntries(base.noteSnippets, this._attachLivePreviews(base.atVariables, live.liveVariablePreviews));
      }
      return this._attachLivePreviews(base.atVariables, live.liveVariablePreviews);
    }

    switch (ctx.mode) {
      case FIELD_MODES.BASE_SPEED_SELECTOR:
        return base.baseSpeedSelectors;

      case FIELD_MODES.SENSE_SELECTOR:
        return base.senseSelectors;

      case FIELD_MODES.SELECTOR: {
        if (ctx.ruleKey === "BaseSpeed") return base.baseSpeedSelectors;
        if (ctx.ruleKey === "Sense") return base.senseSelectors;
        return mergeEntries(base.selectors, live.liveSelectors);
      }

      case FIELD_MODES.FORMULA: {
        const vars = this._attachLivePreviews(base.atVariables, live.liveVariablePreviews);
        return mergeEntries(vars, mergeEntries(live.liveInjections, base.injectionPaths));
      }

      case FIELD_MODES.PREDICATE:
        return mergeEntries(live.livePredicates, base.predicates);

      case FIELD_MODES.DAMAGE_TYPE:
        return mergeEntries(base.damageTypes, mergeEntries(live.liveInjections, base.injectionPaths));

      case FIELD_MODES.IWR_TYPE:
        return mergeEntries(base.iwrTypes, mergeEntries(live.liveInjections, base.injectionPaths));

      case FIELD_MODES.AEL_PATH:
        return base.aelPaths;

      case FIELD_MODES.ITEM_ALT_PROPERTY:
        return base.choices.itemAlterationProperty;

      case FIELD_MODES.DAMAGE_ALT_PROPERTY:
        return base.choices.damageAlterationProperty;

      case FIELD_MODES.ADJUST_STRIKE_PROPERTY:
        return base.choices.adjustStrikeProperty;

      case FIELD_MODES.ITEM_TYPE:
        return base.choices.itemType;

      case FIELD_MODES.AEL_MODE:
        return base.choices.mode;

      case FIELD_MODES.PHASE:
        return base.choices.phase;

      case FIELD_MODES.MODIFIER_TYPE:
        return base.choices.modifierType;

      case FIELD_MODES.TRAIT:
        return base.traits;

      case FIELD_MODES.NOTE_TEXT:
        return mergeEntries(base.noteSnippets, mergeEntries(live.liveInjections, base.injectionPaths));

      case FIELD_MODES.STRING_INJECTION:
        return mergeEntries(live.liveInjections, base.injectionPaths);

      case FIELD_MODES.UUID:
        return this.getUuidCandidatesSync();

      default:
        return [];
    }
  }

  /**
   * Attach live runtime value previews to `@` variable entries.
   * @param {Array<Record<string, any>>} entries
   * @param {Map<string, string>} previews
   */
  _attachLivePreviews(entries, previews) {
    if (!previews || previews.size === 0) return entries;
    return entries.map((entry) => {
      const val = previews.get(entry.value);
      return val !== undefined ? { ...entry, liveValue: val } : entry;
    });
  }

  /**
   * Return synchronous world items + any already-cached PF2e compendium UUID entries.
   * Triggers background lazy indexing of core PF2e packs if not yet loaded.
   */
  getUuidCandidatesSync() {
    const worldEntries = [];
    const gameRef = this.game;
    if (gameRef?.items) {
      for (const it of gameRef.items) {
        if (!it?.uuid) continue;
        worldEntries.push({
          value: it.uuid,
          zh: `[世界] ${it.name}`,
          en: `[World] ${it.name}`,
          category: "compendium",
          desc: `世界物品 (${it.type}) · ${it.uuid}`,
          descEn: `World item (${it.type}) · ${it.uuid}`,
          aliases: [it.name, it.slug || "", it.type].filter(Boolean),
        });
      }
    }

    if (!this._uuidCache && !this._uuidLoading) {
      void this.preloadUuidPacks();
    }

    return mergeEntries(worldEntries, this._uuidCache || []);
  }

  /**
   * Lazily index core PF2e effect & condition compendia without blocking sheet render.
   */
  async preloadUuidPacks() {
    if (this._uuidCache) return this._uuidCache;
    if (this._uuidLoading) return this._uuidLoading;

    const gameRef = this.game;
    if (!gameRef?.packs) {
      this._uuidCache = [];
      return this._uuidCache;
    }

    const packIds = [
      { id: "pf2e.conditionitems", tag: "状态", tagEn: "Condition" },
      { id: "pf2e.spell-effects", tag: "法术效果", tagEn: "Spell Effect" },
      { id: "pf2e.feat-effects", tag: "专长效果", tagEn: "Feat Effect" },
      { id: "pf2e.equipment-effects", tag: "装备效果", tagEn: "Equipment Effect" },
    ];

    this._uuidLoading = (async () => {
      const collected = [];
      for (const { id, tag, tagEn } of packIds) {
        const pack = gameRef.packs.get(id);
        if (!pack) continue;
        try {
          const idx = await pack.getIndex({ fields: ["system.slug"] });
          for (const doc of idx) {
            const uuid = doc.uuid || `Compendium.${id}.Item.${doc._id}`;
            collected.push({
              value: uuid,
              zh: `[${tag}] ${doc.name}`,
              en: `[${tagEn}] ${doc.system?.slug || doc.name}`,
              category: "compendium",
              desc: `${tag}合集 · ${uuid}`,
              descEn: `${tagEn} compendium · ${uuid}`,
              aliases: [doc.name, doc.system?.slug || "", tag, tagEn].filter(Boolean),
            });
          }
        } catch {
          // Ignore individual pack errors safely
        }
      }
      this._uuidCache = collected;
      this._uuidLoading = null;
      return collected;
    })();

    return this._uuidLoading;
  }

  /**
   * Build schema field suggestions for a given Rule Element key (used in JSON code editor).
   * @param {string} ruleKey
   */
  getSchemaFieldCandidates(ruleKey) {
    const base = this.getBaseCatalog();
    const meta = base.ruleElements[ruleKey];
    const commonFieldZh = {
      key: "规则类型标识",
      slug: "规则唯一 Slug",
      label: "显示标签",
      priority: "执行优先级",
      ignored: "是否忽略禁用",
      predicate: "生效谓语数组",
      requiresEquipped: "需装备生效",
      requiresInvestment: "需注魔生效",
      selector: "目标选择器（字符串或数组）",
      selectors: "目标选择器数组",
      domain: "作用域 (RollOption)",
      option: "选项词条名",
      value: "数值或公式",
      type: "调整值/伤害/抗性类型",
      mode: "修改模式 (add/upgrade/override...)",
      path: "角色数据路径 (ActiveEffectLike)",
      phase: "执行阶段",
      damageType: "伤害类型",
      damageCategory: "伤害分类 (persistent/precision/splash)",
      category: "分类",
      critical: "是否仅重击生效",
      diceNumber: "伤害骰颗数",
      dieSize: "伤害骰面数 (d4-d12)",
      hideIfDisabled: "禁用时隐藏",
      removeAfterRoll: "掷骰后自动移除",
      uuid: "目标文档 UUID",
      affects: "影响对象 (target/origin/self)",
      adjustment: "成功程度调整映射",
      property: "要改造的属性名",
      itemType: "目标物品类型",
      itemId: "目标物品 ID",
      toggleable: "在角色卡显示为开关",
      alwaysActive: "始终激活",
      suboptions: "下拉子选项列表",
      title: "笔记标题",
      text: "笔记正文（支持内联语法）",
      outcome: "触发检定结果数组",
      visibility: "可见范围 (gm/owner)",
      radius: "灵光半径（英尺）",
      effects: "灵光附加效果数组",
      traits: "特征数组",
      keep: "双骰保留 (higher/lower)",
      exceptions: "例外伤害类型数组",
      doubleVs: "双倍抗性类型数组",
      flag: "ChoiceSet 存储标识名",
      choices: "ChoiceSet 候选项列表",
      prompt: "弹窗提示语",
      allowDuplicate: "允许重复授予",
      reevaluateOnUpdate: "更新时重新评估",
      inMemoryOnly: "仅内存生效不写入物品栏",
    };

    const commonFieldEn = {
      key: "Rule Element type key",
      slug: "Unique rule slug",
      label: "Display label",
      priority: "Execution priority",
      ignored: "Disable rule if true",
      predicate: "Predicate condition array",
      requiresEquipped: "Requires item equipped",
      requiresInvestment: "Requires item invested",
      selector: "Target selector (string or array)",
      selectors: "Target selector array",
      domain: "RollOption domain",
      option: "RollOption identifier",
      value: "Numeric value or formula",
      type: "Modifier, damage, or IWR type",
      mode: "Modification mode (add/upgrade/override...)",
      path: "Actor data path (ActiveEffectLike)",
      phase: "Execution phase",
      damageType: "Damage type",
      damageCategory: "Damage category (persistent/precision/splash)",
      category: "Category",
      critical: "Critical hits only",
      diceNumber: "Number of damage dice",
      dieSize: "Damage die size (d4-d12)",
      hideIfDisabled: "Hide when disabled",
      removeAfterRoll: "Remove effect after roll",
      uuid: "Target document UUID",
      affects: "Affected actor (target/origin/self)",
      adjustment: "Degree of success mapping",
      property: "Property to alter",
      itemType: "Target item type",
      itemId: "Target item ID",
      toggleable: "Show toggle on actor sheet",
      alwaysActive: "Always active",
      suboptions: "Suboption dropdown entries",
      title: "Note heading",
      text: "Note body (supports inline markup)",
      outcome: "Triggering roll outcomes",
      visibility: "Visibility (gm/owner)",
      radius: "Aura radius (feet)",
      effects: "Aura effect definitions",
      traits: "Trait list",
      keep: "RollTwice keep mode (higher/lower)",
      exceptions: "Resistance exception types",
      doubleVs: "Double-resistance types",
      flag: "ChoiceSet flag key",
      choices: "ChoiceSet options",
      prompt: "ChoiceSet prompt label",
      allowDuplicate: "Allow duplicate grants",
      reevaluateOnUpdate: "Reevaluate on update",
      inMemoryOnly: "Apply in-memory only",
    };

    const fields = meta?.fields || {};
    const names = Object.keys(fields);
    if (names.length === 0) {
      return Object.entries(commonFieldZh).map(([fname, zh]) => {
        const enDesc = commonFieldEn[fname] || fname;
        return {
          value: fname,
          zh,
          en: enDesc,
          category: "schema",
          desc: `通用规则字段：${zh}`,
          descEn: `Common rule field: ${enDesc}`,
          aliases: [zh, enDesc, fname],
        };
      });
    }

    return names.map((fname) => {
      const f = fields[fname];
      const zh = commonFieldZh[fname] || fname;
      const enLabel = commonFieldEn[fname] || f.type || fname;
      const choiceHint = f.choices?.length ? ` 可选: ${f.choices.slice(0, 6).join("/")}` : "";
      const choiceHintEn = f.choices?.length ? ` · choices: ${f.choices.slice(0, 6).join("/")}` : "";
      return {
        value: fname,
        zh: `${zh}${f.required ? " *" : ""}`,
        en: `${enLabel}${f.required ? " *" : ""}`,
        category: "schema",
        desc: `${ruleKey}.${fname} (${f.type})${choiceHint}`,
        descEn: `${ruleKey}.${fname} (${f.type})${choiceHintEn}`,
        aliases: [zh, enLabel, fname],
      };
    });
  }
}
