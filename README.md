# NYAHR PF2e Rule Helper

> Accelerates Pathfinder 2e Rule Element authoring directly inside Item Sheets with IME-safe fuzzy autocomplete, live actor RollData and RollOptions inspection, a 40+ rule element reference dictionary, reusable templates, and real-time JSON schema validation.

- **Module ID**: `nyahr-pf2e-rule-helper`
- **Version**: `1.0.1`
- **Foundry VTT Compatibility**: v14 – v14 (verified on `14.371`)
- **Game Systems**: Pathfinder 2e (8.0+, verified 8.7.2) on Foundry VTT v14
- **License**: MIT (`Copyright (c) 2026 NYAHR Foundry Team`)

## Features

- **Context-Aware Fuzzy Autocomplete**: Suggests valid PF2e selectors, `@` roll data variables, `{...}` dynamic formula injections, predicates, damage types, and `ActiveEffectLike` paths while editing Rule Element fields or JSON.
- **IME-Safe Bilingual Search**: Handles CJK IME composition (`compositionstart` / `compositionend`) smoothly while always inserting canonical English PF2e slugs and valid JSON.
- **Live Actor RollData & RollOptions Sampler**: Reads the active owning actor's live `RollData`, `RollOptions`, and compendium/world UUIDs for accurate context suggestions.
- **40+ Rule Reference Dictionary & Template Workshop**: Browse built-in documentation for PF2e 8.x rule elements and insert common templates with one click.
- **Live Schema Validation & Zero Idle Overhead**: Flags syntax or schema errors before saving and stays at `0.00 ms` idle cost when no Item Sheet or Workshop modal is open.

## Installation

### Foundry VTT Manifest URL (Recommended)

1. Open Foundry VTT and go to **Add-on Modules -> Install Module**.
2. Paste the following Manifest URL into the **Manifest URL** field and click **Install**:

```text
https://github.com/nyahr-foundry/nyahr-pf2e-rule-helper/releases/latest/download/module.json
```

3. Launch your World, open **Manage Modules**, and enable **NYAHR PF2e Rule Helper**.

## Compatibility

- **Foundry VTT**: Minimum `v14`, Verified `v14.371`, Maximum `v14`
- **Systems**: Pathfinder 2e (8.0+, verified 8.7.2) on Foundry VTT v14
- **Required Dependencies**: None (100% standalone)
- **Languages**: English (`en`), Simplified Chinese (`zh-Hans`, `zh-CN`, `cn`)

## Usage & API

- Open any PF2e Item Sheet and navigate to the **Rules** tab to activate inline autocomplete, enhanced rule dropdowns, and the **Rule Workshop** button.
- Configure autocomplete triggers and panel options in **Module Settings -> NYAHR PF2e Rule Helper**.
- Programmatic API: `game.modules.get("nyahr-pf2e-rule-helper").api` exposes `openWorkshop()`, `openDictionary()`, `openSettingsPanel()`, `refreshCatalog()`, `healthCheck()`, and `mcp.healthCheck()`.

## NYAHR Foundry Ecosystem

Part of the open-source [**NYAHR Foundry**](https://github.com/nyahr-foundry) module collection. Install [**NYAHR Module Hub**](https://github.com/nyahr-foundry/nyahr-hub) for unified discovery, aggregated cross-module settings search, one-click quality presets, health diagnostics, and online update checks.

## Support & Issues

Report bugs or feature requests on [GitHub Issues](https://github.com/nyahr-foundry/nyahr-pf2e-rule-helper/issues).

## License

Released under the [MIT License](https://github.com/nyahr-foundry/nyahr-pf2e-rule-helper/blob/main/LICENSE).
