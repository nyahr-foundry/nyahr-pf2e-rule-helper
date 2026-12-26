import { FIELD_MODES, loc, locFmt } from "./constants.js";

/**
 * Pure bilingual fuzzy search, cursor context parser, JSON analyzer, and PF2e rule validator.
 * Zero DOM/Foundry globals required — directly unit-testable in Node.js.
 */

/**
 * Normalize string for case-insensitive bilingual comparison.
 * @param {string} s
 */
function norm(s) {
  return String(s || "").trim().toLowerCase();
}

/**
 * Compute subsequence fuzzy match score (returns >0 if all chars of query appear in order inside text).
 * @param {string} text
 * @param {string} query
 */
function subsequenceScore(text, query) {
  if (!query || query.length > text.length) return 0;
  let qi = 0;
  let consecutive = 0;
  let bestConsecutive = 0;
  for (let ti = 0; ti < text.length && qi < query.length; ti++) {
    if (text[ti] === query[qi]) {
      qi++;
      consecutive++;
      if (consecutive > bestConsecutive) bestConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (qi < query.length) return 0;
  return 18 + bestConsecutive * 4 - Math.min(12, Math.floor((text.length - query.length) / 3));
}

/**
 * Score a single query token against one dictionary entry.
 * @param {Record<string, any>} entry
 * @param {string} token
 * @returns {number}
 */
function scoreToken(entry, token) {
  const val = norm(entry.value);
  const valNoPrefix = val.replace(/^[@{]/, "");
  const zh = norm(entry.zh);
  const en = norm(entry.en);
  const desc = norm(entry.desc);
  const descEn = norm(entry.descEn);
  const aliases = (entry.aliases || []).map(norm);

  if (val === token || valNoPrefix === token) return 1000;
  if (zh === token || en === token) return 950;
  if (aliases.includes(token)) return 900;

  if (val.startsWith(token) || valNoPrefix.startsWith(token)) return 820;
  if (zh.startsWith(token)) return 800;
  if (en.startsWith(token)) return 760;
  if (aliases.some((a) => a.startsWith(token))) return 740;

  // Word-boundary segment match (e.g. "damage" matches "strike-damage" strongly!)
  const valSegments = valNoPrefix.split(/[-_.:|/]+/);
  if (valSegments.some((seg) => seg === token)) return 720;
  if (valSegments.some((seg) => seg.startsWith(token))) return 660;

  if (zh.includes(token)) return 620;
  if (val.includes(token)) return 590;
  if (en.includes(token)) return 540;
  if (aliases.some((a) => a.includes(token))) return 510;
  if (desc.includes(token) || descEn.includes(token)) return 320;

  // Subsequence fuzzy fallback (e.g. "s-d" or "stkdmg" -> "strike-damage")
  const subVal = subsequenceScore(valNoPrefix, token);
  if (subVal > 0) return 150 + subVal;
  const subEn = subsequenceScore(en, token);
  if (subEn > 0) return 120 + subEn;
  const subZh = subsequenceScore(zh, token);
  if (subZh > 0) return 140 + subZh;

  return 0;
}

/**
 * Rank dictionary candidates for a bilingual query (supports multi-token space-separated queries).
 * @param {Array<Record<string, any>>} entries
 * @param {string} query
 * @param {{ limit?: number, categoryFilter?: string }} [options]
 */
export function searchEntries(entries, query, options = {}) {
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 24));
  const categoryFilter = options.categoryFilter || "";
  const pool = categoryFilter ? entries.filter((e) => e.category === categoryFilter) : entries;
  const cleaned = norm(query);

  if (!cleaned) {
    return pool.slice(0, limit);
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const scored = [];

  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i];
    let total = 0;
    let matchedAll = true;
    for (const token of tokens) {
      const s = scoreToken(entry, token);
      if (s <= 0) {
        matchedAll = false;
        break;
      }
      total += s;
    }
    if (!matchedAll) continue;

    // Slight boost for curated high-frequency selectors, live context values, and shorter exact slugs
    if (typeof entry.boost === "number") total += entry.boost;
    if (entry.category === "live") total += 45;
    if (entry.liveValue !== undefined) total += 20;
    total -= Math.min(25, Math.floor((entry.value?.length || 0) / 4));

    scored.push({ entry, score: total, idx: i });
  }

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map((s) => s.entry);
}

/**
 * Detect `@` or `{` inline token immediately before the cursor in any text/formula field.
 * Examples:
 *  - `"+2 * @item.ba"` at cursor 13 -> `{ triggerChar: "@", query: "item.ba", replaceStart: 5, replaceEnd: 13 }`
 *  - `"{item|_id}-da"` at cursor 8 -> `{ triggerChar: "{", query: "item|_i", replaceStart: 0, replaceEnd: 8 }`
 * @param {string} text
 * @param {number} cursorPos
 * @returns {{ triggerChar: "@" | "{", query: string, replaceStart: number, replaceEnd: number } | null}
 */
export function extractInlineTriggerToken(text, cursorPos) {
  if (typeof text !== "string") return null;
  const pos = Math.max(0, Math.min(text.length, Number(cursorPos) || 0));
  const before = text.slice(0, pos);

  // Check `{` string injection first (walk back to nearest unclosed `{` without `}`)
  const lastOpenBrace = before.lastIndexOf("{");
  const lastCloseBrace = before.lastIndexOf("}");
  if (lastOpenBrace > lastCloseBrace) {
    const fragment = before.slice(lastOpenBrace + 1);
    // Avoid matching JSON objects like `{"not":` (which contain quotes or colons or newlines)
    if (!/[\r\n":,]/.test(fragment) && fragment.length <= 64) {
      // Check if there is an existing closing brace immediately after cursor
      const afterChar = text[pos] === "}" ? 1 : 0;
      return {
        triggerChar: "{",
        query: fragment,
        replaceStart: lastOpenBrace,
        replaceEnd: pos + afterChar,
      };
    }
  }

  // Check `@` variable / inline roll trigger
  const atMatch = before.match(/(?:^|[\s+\-*/(,["'])(@[^\s+\-*/),\]"'}]*)$/);
  if (atMatch) {
    const fullToken = atMatch[1];
    const replaceStart = pos - fullToken.length;
    return {
      triggerChar: "@",
      query: fullToken.slice(1),
      replaceStart,
      replaceEnd: pos,
    };
  }

  return null;
}

/**
 * Extract current editable token inside a PF2e Predicate JSON array input, e.g.:
 *  - `[]` with cursor at 1 -> `{ query: "", replaceStart: 1, replaceEnd: 1, insideQuotes: false, needsCommaBefore: false }`
 *  - `["target:con` with cursor at 12 -> `{ query: "target:con", replaceStart: 2, replaceEnd: 12, insideQuotes: true }`
 *  - `["a", tar` with cursor at 9 -> `{ query: "tar", replaceStart: 6, replaceEnd: 9, insideQuotes: false }`
 * @param {string} text
 * @param {number} cursorPos
 */
export function extractPredicateToken(text, cursorPos) {
  const safeText = typeof text === "string" ? text : "";
  const pos = Math.max(0, Math.min(safeText.length, Number(cursorPos) || 0));
  const before = safeText.slice(0, pos);
  const after = safeText.slice(pos);

  // Determine whether cursor is currently inside a double-quoted string
  let inQuotes = false;
  let lastQuoteIdx = -1;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === '"' && before[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      if (inQuotes) lastQuoteIdx = i;
    }
  }

  if (inQuotes && lastQuoteIdx >= 0) {
    const query = before.slice(lastQuoteIdx + 1);
    const nextQuoteRel = after.indexOf('"');
    const replaceEnd = nextQuoteRel >= 0 ? pos : pos;
    return {
      query,
      replaceStart: lastQuoteIdx + 1,
      replaceEnd,
      insideQuotes: true,
      hasClosingQuote: nextQuoteRel >= 0,
      isEmptyArray: false,
      needsCommaBefore: false,
    };
  }

  // Outside quotes inside predicate array: find last delimiter `[` `,` `{` `:` or whitespace
  const m = before.match(/([^[\],{}\s"]*)$/);
  const query = m ? m[1] : "";
  const replaceStart = pos - query.length;
  const trimmedBefore = before.slice(0, replaceStart).trimEnd();
  const needsCommaBefore =
    trimmedBefore.length > 0 &&
    !trimmedBefore.endsWith("[") &&
    !trimmedBefore.endsWith(",") &&
    !trimmedBefore.endsWith("{") &&
    !trimmedBefore.endsWith(":");

  return {
    query,
    replaceStart,
    replaceEnd: pos,
    insideQuotes: false,
    hasClosingQuote: false,
    isEmptyArray: safeText.trim() === "[]",
    needsCommaBefore,
  };
}

/**
 * Format an inserted predicate value cleanly according to quote & array context.
 * @param {string} currentText
 * @param {number} cursorPos
 * @param {Record<string, any>} entry
 * @returns {{ newText: string, newCursorPos: number }}
 */
export function applyPredicateInsertion(currentText, cursorPos, entry) {
  const raw = typeof currentText === "string" ? currentText : "";
  const value = entry.insertText || entry.value;
  const isJsonObject = value.trim().startsWith("{");

  // Special convenience: if field is blank or `[]` and cursor is at start/end or inside `[]`
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "[]") {
    const inner = isJsonObject ? value : JSON.stringify(value);
    const newText = `[${inner}]`;
    const baseEnd = newText.length - 1;
    const newCursorPos = typeof entry.cursorOffset === "number" ? baseEnd + entry.cursorOffset : baseEnd;
    return { newText, newCursorPos: Math.max(0, Math.min(newText.length, newCursorPos)) };
  }

  const tok = extractPredicateToken(raw, cursorPos);
  let insertion = "";
  let replaceStart = tok.replaceStart;
  let replaceEnd = tok.replaceEnd;

  if (tok.insideQuotes) {
    if (isJsonObject) {
      // User typed inside quotes but picked an operator like {"not": ""} -> replace surrounding quotes too
      replaceStart = Math.max(0, tok.replaceStart - 1);
      if (raw[tok.replaceEnd] === '"') replaceEnd = tok.replaceEnd + 1;
      insertion = value;
    } else {
      insertion = value;
    }
  } else {
    const prefix = tok.needsCommaBefore ? ", " : "";
    insertion = prefix + (isJsonObject ? value : JSON.stringify(value));
  }

  const newText = raw.slice(0, replaceStart) + insertion + raw.slice(replaceEnd);
  const insertEndPos = replaceStart + insertion.length;
  const newCursorPos =
    typeof entry.cursorOffset === "number"
      ? insertEndPos + entry.cursorOffset
      : tok.insideQuotes && !isJsonObject && raw[replaceEnd] === '"'
        ? insertEndPos + 1
        : insertEndPos;

  return {
    newText,
    newCursorPos: Math.max(0, Math.min(newText.length, newCursorPos)),
  };
}

/**
 * Map a PF2e JSON property name + ruleKey to the corresponding FIELD_MODES value.
 * @param {string} propName
 * @param {string} [ruleKey]
 */
export function mapFieldNameToMode(propName, ruleKey = "") {
  const p = String(propName || "").trim();
  if (!p) return null;

  if (p === "selector" || p === "selectors" || p === "domain") {
    if (ruleKey === "BaseSpeed") return FIELD_MODES.BASE_SPEED_SELECTOR;
    if (ruleKey === "Sense") return FIELD_MODES.SENSE_SELECTOR;
    return FIELD_MODES.SELECTOR;
  }
  if (p === "predicate" || p === "definition" || p === "disabledIf" || p === "craftableItems") {
    return FIELD_MODES.PREDICATE;
  }
  if (p === "damageType") return FIELD_MODES.DAMAGE_TYPE;
  if (
    (p === "type" || p === "exceptions" || p === "doubleVs") &&
    (ruleKey === "Resistance" || ruleKey === "Weakness" || ruleKey === "Immunity")
  ) {
    return FIELD_MODES.IWR_TYPE;
  }
  if (p === "type" && ruleKey === "FlatModifier") return FIELD_MODES.MODIFIER_TYPE;
  if (p === "path" && ruleKey === "ActiveEffectLike") return FIELD_MODES.AEL_PATH;
  if (p === "property") {
    if (ruleKey === "ItemAlteration") return FIELD_MODES.ITEM_ALT_PROPERTY;
    if (ruleKey === "DamageAlteration") return FIELD_MODES.DAMAGE_ALT_PROPERTY;
    if (ruleKey === "AdjustStrike") return FIELD_MODES.ADJUST_STRIKE_PROPERTY;
  }
  if (p === "itemType") return FIELD_MODES.ITEM_TYPE;
  if (p === "mode") return FIELD_MODES.AEL_MODE;
  if (p === "phase") return FIELD_MODES.PHASE;
  if (p === "uuid" || p === "itemUUID") return FIELD_MODES.UUID;
  if (p === "traits" || p === "add" || p === "remove") return FIELD_MODES.TRAIT;
  if (p === "text" && (ruleKey === "Note" || ruleKey === "CriticalSpecialization")) {
    return FIELD_MODES.NOTE_TEXT;
  }
  if (
    p === "value" ||
    p === "diceNumber" ||
    p === "radius" ||
    p === "range" ||
    p === "max" ||
    p === "level" ||
    p === "maxItemLevel" ||
    p === "maxSlots"
  ) {
    return FIELD_MODES.FORMULA;
  }
  if (p === "label" || p === "relabel" || p === "title" || p === "option" || p === "slug") {
    return FIELD_MODES.STRING_INJECTION;
  }
  return null;
}

/**
 * Analyze cursor context inside a raw PF2e Rule Element JSON string.
 * Detects:
 *  - Inline `@` or `{` inside a string value
 *  - Key completion (typing an object property name)
 *  - Value completion for `"selector"`, `"predicate"`, `"damageType"`, `"path"`, `"property"`, `"mode"`, `"uuid"`, etc.
 * @param {string} jsonText
 * @param {number} cursorPos
 * @param {string} [fallbackRuleKey]
 */
export function analyzeJsonCursorContext(jsonText, cursorPos, fallbackRuleKey = "") {
  const text = typeof jsonText === "string" ? jsonText : "";
  const pos = Math.max(0, Math.min(text.length, Number(cursorPos) || 0));
  const before = text.slice(0, pos);
  const after = text.slice(pos);

  // Extract `"key": "FlatModifier"` from the JSON body if present
  const keyMatch = text.match(/"key"\s*:\s*"([^"]+)"/);
  const ruleKey = keyMatch ? keyMatch[1] : fallbackRuleKey;

  // 1. Check `@` or `{` trigger first (works inside any JSON string value!)
  const inlineTok = extractInlineTriggerToken(text, pos);
  if (inlineTok) {
    return {
      kind: "inline",
      ruleKey,
      mode: FIELD_MODES.FORMULA,
      triggerChar: inlineTok.triggerChar,
      query: inlineTok.query,
      replaceStart: inlineTok.replaceStart,
      replaceEnd: inlineTok.replaceEnd,
    };
  }

  // 2. Determine whether cursor is inside a double-quoted JSON string
  let inQuotes = false;
  let quoteStart = -1;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === '"' && before[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      if (inQuotes) quoteStart = i;
    }
  }

  if (!inQuotes) {
    return null;
  }

  const query = before.slice(quoteStart + 1);
  const preQuote = before.slice(0, quoteStart).trimEnd();
  const postAfter = after.replace(/^[^"]*"?/, "").trimStart();

  // Check if this quoted string is an object KEY (preceded by `{` or `,` at object level, not inside an array)
  let inArray = false;
  let enclosingKey = null;
  const stack = [];
  let scanInStr = false;
  let lastKeyStr = "";
  let strBuf = "";
  for (let i = 0; i < quoteStart; i++) {
    const ch = before[i];
    if (ch === '"' && before[i - 1] !== "\\") {
      if (scanInStr) {
        // Check if followed by colon -> key
        const rest = before.slice(i + 1).trimStart();
        if (rest.startsWith(":")) {
          lastKeyStr = strBuf;
        }
        strBuf = "";
      }
      scanInStr = !scanInStr;
      continue;
    }
    if (scanInStr) {
      strBuf += ch;
      continue;
    }
    if (ch === "{") {
      stack.push({ type: "object", key: lastKeyStr });
      lastKeyStr = "";
    } else if (ch === "[") {
      stack.push({ type: "array", key: lastKeyStr });
      lastKeyStr = "";
    } else if (ch === "}" || ch === "]") {
      stack.pop();
    } else if (ch === ",") {
      if (stack.length && stack[stack.length - 1].type === "object") {
        lastKeyStr = "";
      }
    }
  }

  const topContainer = stack[stack.length - 1];
  inArray = topContainer?.type === "array";
  enclosingKey = inArray ? topContainer.key : lastKeyStr;

  const isKeyPosition =
    !inArray &&
    (preQuote.endsWith("{") || preQuote.endsWith(",")) &&
    !preQuote.endsWith(":");

  if (isKeyPosition) {
    return {
      kind: "json-key",
      ruleKey,
      mode: FIELD_MODES.JSON_CODE,
      triggerChar: null,
      query,
      replaceStart: quoteStart + 1,
      replaceEnd: pos,
      needsColonAfter: !postAfter.startsWith(":"),
    };
  }

  if (enclosingKey) {
    const fieldMode = mapFieldNameToMode(enclosingKey, ruleKey);
    if (fieldMode) {
      return {
        kind: "json-value",
        ruleKey,
        fieldName: enclosingKey,
        mode: fieldMode,
        triggerChar: null,
        query,
        replaceStart: quoteStart + 1,
        replaceEnd: pos,
      };
    }
  }

  return null;
}

/**
 * Compute Levenshtein edit distance for suggesting typo fixes in Rule Element JSON keys.
 * @param {string} a
 * @param {string} b
 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/**
 * Validate a PF2e Rule Element JSON text or parsed object against PF2e 8.7.1 schema metadata.
 * @param {string | Record<string, any>} input
 * @param {Record<string, any>} [ruleElementsMeta]
 * @returns {{ ok: boolean, ruleKey: string | null, errors: string[], warnings: string[] }}
 */
export function validateRuleElement(input, ruleElementsMeta = {}) {
  const errors = [];
  const warnings = [];
  let obj = null;

  if (typeof input === "string") {
    try {
      obj = JSON.parse(input);
    } catch (err) {
      return {
        ok: false,
        ruleKey: null,
        errors: [
          locFmt(
            "NYAHR_RULE_HELPER.Validation.JsonSyntaxError",
            { error: err instanceof Error ? err.message : String(err) },
            "JSON syntax error: {error}"
          ),
        ],
        warnings: [],
      };
    }
  } else if (input && typeof input === "object") {
    obj = input;
  } else {
    return {
      ok: false,
      ruleKey: null,
      errors: [loc("NYAHR_RULE_HELPER.Validation.MustBeObject", "Rule element must be a JSON object.")],
      warnings: [],
    };
  }

  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return {
      ok: false,
      ruleKey: null,
      errors: [
        loc("NYAHR_RULE_HELPER.Validation.RootMustBeObject", "Rule element root must be an object `{ ... }`."),
      ],
      warnings: [],
    };
  }

  const ruleKey = typeof obj.key === "string" ? obj.key.trim() : "";
  if (!ruleKey) {
    errors.push(
      loc("NYAHR_RULE_HELPER.Validation.MissingKey", 'Missing required field "key" (Rule Element type).')
    );
    return { ok: false, ruleKey: null, errors, warnings };
  }

  const meta = ruleElementsMeta[ruleKey];
  if (Object.keys(ruleElementsMeta).length > 0 && !meta) {
    // Check typo on rule key
    const knownKeys = Object.keys(ruleElementsMeta);
    let best = null;
    let bestDist = 4;
    for (const k of knownKeys) {
      const d = levenshtein(ruleKey.toLowerCase(), k.toLowerCase());
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    }
    errors.push(
      best
        ? locFmt(
            "NYAHR_RULE_HELPER.Validation.UnknownKeySuggestion",
            { key: ruleKey, suggestion: best },
            'Unrecognized rule key: "{key}" (did you mean "{suggestion}"?)'
          )
        : locFmt("NYAHR_RULE_HELPER.Validation.UnknownKey", { key: ruleKey }, 'Unrecognized rule key: "{key}"')
    );
  }

  // Common PF2e semantic checks
  if ("predicate" in obj && !Array.isArray(obj.predicate)) {
    errors.push(
      loc(
        "NYAHR_RULE_HELPER.Validation.PredicateMustBeArray",
        '"predicate" must be an array (e.g. ["target:condition:off-guard"]).'
      )
    );
  }
  if (ruleKey === "FlatModifier") {
    if (!obj.selector || (Array.isArray(obj.selector) && obj.selector.length === 0)) {
      errors.push(
        loc(
          "NYAHR_RULE_HELPER.Validation.FlatModifierMissingSelector",
          'FlatModifier is missing a valid "selector".'
        )
      );
    }
    if (obj.value === undefined && obj.type !== "ability") {
      errors.push(
        loc(
          "NYAHR_RULE_HELPER.Validation.FlatModifierMissingValue",
          'FlatModifier is missing "value" (number or formula).'
        )
      );
    }
    if (typeof obj.damageType === "string" && obj.damageType.startsWith("@")) {
      warnings.push(
        loc(
          "NYAHR_RULE_HELPER.Validation.DamageTypeUseBraces",
          'damageType should use string injection "{...}" instead of numeric prefix "@...".'
        )
      );
    }
  }
  if (ruleKey === "DamageDice") {
    if (!obj.selector || (Array.isArray(obj.selector) && obj.selector.length === 0)) {
      errors.push(
        locFmt("NYAHR_RULE_HELPER.Validation.MissingField", { key: "DamageDice", field: "selector" }, '{key} is missing "{field}".')
      );
    }
  }
  if (ruleKey === "ActiveEffectLike") {
    if (!obj.path) {
      errors.push(
        locFmt("NYAHR_RULE_HELPER.Validation.MissingField", { key: "ActiveEffectLike", field: "path" }, '{key} is missing "{field}".')
      );
    }
    if (!obj.mode) {
      errors.push(
        locFmt("NYAHR_RULE_HELPER.Validation.MissingField", { key: "ActiveEffectLike", field: "mode" }, '{key} is missing "{field}".')
      );
    }
  }
  if (ruleKey === "RollOption") {
    if (!obj.domain) {
      errors.push(
        locFmt("NYAHR_RULE_HELPER.Validation.MissingField", { key: "RollOption", field: "domain" }, '{key} is missing "{field}".')
      );
    }
    if (!obj.option) {
      errors.push(
        locFmt("NYAHR_RULE_HELPER.Validation.MissingField", { key: "RollOption", field: "option" }, '{key} is missing "{field}".')
      );
    }
  }
  if (ruleKey === "GrantItem" || ruleKey === "EphemeralEffect") {
    if (!obj.uuid) {
      errors.push(
        locFmt("NYAHR_RULE_HELPER.Validation.MissingField", { key: ruleKey, field: "uuid" }, '{key} is missing "{field}".')
      );
    }
  }
  if (typeof obj.selector === "string" && obj.selector.includes("@")) {
    warnings.push(
      loc(
        "NYAHR_RULE_HELPER.Validation.SelectorUseBraces",
        'To inject item ID in selector, use "{item|_id}-damage" instead of "@".'
      )
    );
  }

  // Schema-level field name & enum checks when live PF2e schema is available
  const schemaFields = meta?.fields || {};
  const validFieldNames = Object.keys(schemaFields);
  if (validFieldNames.length > 0) {
    for (const fname of Object.keys(obj)) {
      if (!schemaFields[fname]) {
        let best = null;
        let bestDist = 4;
        for (const candidate of validFieldNames) {
          const d = levenshtein(fname.toLowerCase(), candidate.toLowerCase());
          if (d < bestDist) {
            bestDist = d;
            best = candidate;
          }
        }
        warnings.push(
          best
            ? locFmt(
                "NYAHR_RULE_HELPER.Validation.UnknownFieldSuggestion",
                { field: fname, key: ruleKey, suggestion: best },
                'Unknown field "{field}" on {key} (did you mean "{suggestion}"?)'
              )
            : locFmt(
                "NYAHR_RULE_HELPER.Validation.UnknownField",
                { field: fname, key: ruleKey },
                'Unknown field "{field}" is not in the {key} schema.'
              )
        );
        continue;
      }

      const fdef = schemaFields[fname];
      const val = obj[fname];
      if (
        fdef.choices?.length &&
        typeof val === "string" &&
        !val.includes("{") &&
        !fdef.choices.includes(val)
      ) {
        errors.push(
          locFmt(
            "NYAHR_RULE_HELPER.Validation.InvalidChoice",
            { field: fname, value: val, choices: fdef.choices.slice(0, 8).join(", ") },
            'Field "{field}" value "{value}" is not in allowed choices [{choices}].'
          )
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    ruleKey,
    errors,
    warnings,
  };
}
