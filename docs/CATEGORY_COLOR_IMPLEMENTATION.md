# Category Colors

How a Category's color is offered, stored and drawn. Code: the chip (soft badge) rule and its contrast safety net live in `src/theme/categoryChip.ts`; the preset palette and the contrast helpers in `src/constants/colors.ts`. Visual reference (light and dark side by side): the palette canvas linked from beads epic `My-Prompt-Manager-el4`.

Category colors are **user data, not tokens**: each Category stores one hex color, the same in both modes. The UI tokens of `src/theme/tokens.css` never depend on it (see [DESIGN_GUIDELINES.md](./DESIGN_GUIDELINES.md#color-system)).

---

## Preset palette

`PRESET_COLORS` offers 12 colors, in this order. No two of them look alike as chips, in light or dark, and none looks like the accent (`#6D28D9` / `#844BF2`).

| Name | Color | Name | Color |
|---|---|---|---|
| Ocean Blue | `#2563EB` | Amber | `#D97706` |
| Sky Blue | `#0369A1` | Lime | `#4D7C0F` |
| Indigo | `#4F46E5` | Teal | `#0F766E` |
| Purple | `#9333EA` | Orange | `#C2410C` |
| Pink | `#DB2777` | Yellow | `#EAB308` |
| Rose | `#E11D48` | Slate | `#475569` |

`textColor` is the text drawn on a solid swatch of the color (the Category sheet's initial, a checkmark): white, or black on Amber and Yellow (4.5:1 or more on the swatch). `swatchTextColor` gives it, and for a custom color picks black or white, whichever contrasts more. `DEFAULT_CATEGORY_COLOR` is Ocean Blue: what the chip rule draws for a color that is not `#RRGGBB`, never the color of a Category with none.

**Where a color is chosen.** The Category sheet (`CategorySheet`, in the Categories section) offers the 12 presets only, as round swatches; there is no custom hex input. A new Category starts with `nextCategoryColor`: the first preset no Category uses, then, once all 12 are used, the next one in turn with each Category added. The editor's "New category" starts with `firstUnusedColorIndex` (the first one when all are used) and cycles on click.

**Stored colors are never migrated.** Nine colors left the presets in 2026-10 (Navy `#1E40AF`, Amber `#F59E0B`, Red `#DC2626`, Gray `#6B7280`, Stone `#78716C`, Zinc `#71717A`, Violet `#7C3AED`, Green `#15803D`, Emerald `#047857`): Violet looked like the accent, and Violet/Purple, Emerald/Teal and Emerald/Green were nearly indistinguishable as chips. A Category that uses one of them, or any custom color, keeps it: `getColorName` returns `Custom` and the color goes through the same chip rule. Edited in the Category sheet, such a Category shows no chosen swatch and keeps its color unless a preset is chosen.

---

## Chip rule

`getSoftBadgeColors(color, mode)` gives the colors of the soft chip (`<CategoryBadge />`, on Library cards). It works for any color, preset or custom.

| | Light | Dark |
|---|---|---|
| Background | the color at 13% opacity: `rgba(r, g, b, 0.13)` | same |
| Text | each channel × 0.45 when the color's relative luminance is over 0.3 (Yellow), × 0.72 otherwise | 62% color + 38% white |

**Safety net.** While the text is under 4.5:1 against the background composited over the Library card it renders on (`SOFT_BADGE_SURFACES`), the text keeps moving 5% toward black (light) or white (dark). The background is translucent, so this surface must be the card actually painted: `bg-card`, white in light and `#231C34` in dark.

None of the 12 presets triggers the net (lowest: Slate in dark at 5.03:1, Amber in light at 4.87:1); their text equals the reference canvas. It corrects extreme custom colors in dark, for example `#000000` (`#616161`, 2.77:1, becomes `#858585`, 4.65:1) and `#1A1A2E` (`#71717D`, 3.40:1, becomes `#8B8B96`, 4.86:1). Navy `#1E40AF`, a former preset, reads at 4.53:1 without it.

`CategoryBadge` passes both modes' colors as CSS variables (`--badge-bg`, `--badge-fg`, `--badge-bg-dark`, `--badge-fg-dark`), so a chip switches theme with the `.dark` class like everything else.

---

## A Category with no color

A Category stored without a color (or with `''`), or no longer stored, is grey, as the Prompt selector draws it (My-Prompt-Manager-pvb5), never Ocean Blue. The grey is a token, not a hex: `NO_CATEGORY_COLOR` is `var(--text-color-tertiary)`, which follows the theme by itself, and `categoryColorOf(color)` gives a Category's own color or that grey. It is drawn, never stored.

| | Light and dark |
|---|---|
| Dot (Library filter, editor chips, Analytics' Categories), swatch (Your Categories), sheet preview | `var(--text-color-tertiary)` |
| Initial on the sheet preview (`NO_CATEGORY_COLOR_TEXT`) | `var(--background-color-card)`: 5.30:1 in light, 6.14:1 in dark |
| Chip background (`getCategoryChipColors`) | `color-mix(in srgb, var(--text-color-tertiary) 13%, transparent)` |
| Chip text | `var(--text-color-secondary)`: 6.05:1 in light, 6.58:1 in dark on the grey over the card |
| Chosen chip's border (editor) | `var(--text-color-tertiary)` |

The Category sheet of such a Category opens with no swatch chosen, and Save writes no color until a preset is chosen; Ocean Blue chosen there is written as any preset. A new Category still starts with `nextCategoryColor`.

In forced colors the grey, a token, is forced as every token is, as the Prompt selector does: its dot, swatch and preview take `NO_CATEGORY_COLOR_FORCED_COLORS` (`categoryColorForcedColors` in `src/theme/forcedColors.ts`), `Canvas` inside a 1px edge in `CanvasText`, while a Category's own color keeps `CATEGORY_COLOR_FORCED_COLORS`.

---

## Tests

- `src/constants/__tests__/categoryPalette.test.ts`: the 12 presets in order; the expected chip text of each preset in both modes (the reference canvas's output); 4.5:1 on the Library card for the presets and the nine former presets; the safety net on `#000000` and `#1A1A2E`; `Custom` for a former preset.
- `tests/e2e/theme/category-chips.spec.ts`: the computed background and text of a chip on a Library card, light and dark; the contrast of Navy and `#000000` chips measured on the painted pixels, light and dark; proof screenshots of the Library chips and of the Category sheet's palette.
- A Category with no color: `src/theme/__tests__/categoryChip.test.ts` (its grey and its chip), `src/theme/__tests__/forcedColors.test.ts` (forced colors), `src/theme/__tests__/tokens.test.ts` (their contrast in light and dark), the unit tests of each surface (`CategoryBadge`, `LibraryFilterBar`, `CategoryChips`, `CategoryManager`, `CategorySheet`, `useCategorySheet`, `AnalyticsDashboard`, `usageInsights`), `src/components/__tests__/App.categoryWithNoColor.test.tsx` (the sheet's Save, read back from storage), and `tests/e2e/theme/category-no-color.spec.ts`, which reads each from its computed style and its painted pixels in the popup, a side panel 320 px wide and the full-page Analytics, light and dark, and in forced colors in both palettes, with screenshots.

When the Library card's surface changes, update `SOFT_BADGE_SURFACES` and the `CARD` constant of `categoryPalette.test.ts` with it. The painted-contrast e2e fails when the painted card is lighter than the measured surface; a darker card stays readable but over-corrects the colors that need the net.
