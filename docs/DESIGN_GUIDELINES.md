# Design Guidelines

This document provides comprehensive visual design guidelines for the Prompt Library Chrome Extension. All AI agents and developers working on this project **MUST** follow these guidelines to maintain visual consistency.

---

## Table of Contents

1. [Color System](#color-system)
2. [Typography](#typography)
3. [Spacing & Layout](#spacing--layout)
4. [Border Radius](#border-radius)
5. [Shadows & Effects](#shadows--effects)
6. [Component Patterns](#component-patterns)
7. [Animations & Transitions](#animations--transitions)
8. [Dark Mode Implementation](#dark-mode-implementation)
9. [Icons & Graphics](#icons--graphics)
10. [Accessibility](#accessibility)

---

## Color System

Every color in the popup, side panel and Analytics page comes from a **semantic token** defined once in `src/theme/tokens.css`. Each token is a Tailwind color for one CSS property, so its class carries its name: `--background-color-card` is `bg-card`, `--text-color-secondary` is `text-secondary`, `--border-color-input` is `border-input`.

- Light values live in `@theme static`; the `.dark` class that `useTheme` puts on `<html>` overrides every one of them. A token class therefore switches theme by itself: **never pair it with a `dark:` variant**.
- Components use token classes only, never raw palette classes (`gray-*`, `purple-*`, `indigo-*`, `red-*`, `white`...). Category colors are the one exception (see [Category Colors](#category-colors)).
- `src/theme/__tests__/tokens.test.ts` reads the compiled CSS and fails when a token loses its dark value, a class stops existing, a contrast drops under its threshold, or the table of [Color Contrast](#color-contrast) and the pair tables `CHECKED_PAIRS` lists differ.

Visual reference (both modes side by side): the palette canvas linked from beads epic `My-Prompt-Manager-el4`.

### Surfaces

| Class | Light | Dark | Use |
|---|---|---|---|
| `bg-app` | `#F4F1FA` | `#120E1B` | Page and header (seamless, no white band) |
| `bg-card` | `#FFFFFF` | `#231C34` | Cards, form sections, and the search field and pills that sit on `bg-app` |
| `bg-subtle` | `#F4F1FA` | `#2B2340` | Chips and fields **on a card**. Never directly on `bg-app`: same value in light. Also the full screen of the Welcome, which covers `bg-app` |
| `bg-raised` | `#F8F6FC` | `#1B1528` | Light fills: empty states, nested panels |
| `bg-muted` | `#F1EDF8` | `#2E2645` | Hover of neutral elements (`hover:bg-muted`) |
| `bg-inverse` | `#1D1530` | `#4A3D6B` | Notification pill, tooltips (the chart tooltip included), the Analytics hero |
| `bg-callout` | `#FFF8E6` | `#2B210E` | The Tidy up callout of Analytics, with `border-warning` and `text-callout` |
| `bg-backdrop` | `#2A2140` at 45% | `#07050C` at 70% | Behind an open dialog or drawer, with `backdrop-blur-sm` |
| `bg-highlight` | `#FDE68A` | `#5A4515` | Search match in a Prompt title or preview, under `text-primary` (`<mark className="bg-highlight text-primary">`) |

Surfaces are **opaque**. `bg-backdrop` is the only translucent one: no translucent white + `backdrop-blur-sm` glass on headers or sections.

### Borders

| Class | Light | Dark | Use |
|---|---|---|---|
| `border-default` | `#ECE6F5` | `#352C4C` | Cards, unselected pills. Also the color of a bare `border` |
| `border-divider` | `#F0EBF8` | `#2F2744` | Dividers inside a card |
| `border-strong` | `#DCD4EA` | `#41375A` | Secondary button; the line under the header, shown only once the list scrolls |
| `border-input` | `#8F87A5` | `#766C8E` | Field outlines, off track of a switch, unpinned star, the Welcome's Back and unselected Packs: 3:1 on `bg-app`, `bg-card` and `bg-subtle`, where they sit, not on every surface (see [Color Contrast](#color-contrast)) |
| `border-focus` | accent | accent | A focused field (`focus-input` applies it) |
| `border-error` | danger | danger | A field in error |
| `border-ghost` | `#CFC5E3` | `#4A4066` | Dashed outline of what is not there yet, in an [empty state](#empty-states): ghost cards and tiles on `bg-app` |
| `border-inverse-ghost` | white at 26% | white at 34% | The same on `bg-inverse`: the ghost bars of the empty Analytics hero |

### Text

| Class | Light | Dark | Use |
|---|---|---|---|
| `text-primary` | `#1D1530` | `#F1EDF9` | Titles, main text |
| `text-secondary` | `#5C5370` | `#BCB3D0` | Labels, body text |
| `text-tertiary` | `#6F6787` | `#A39ABB` | Previews, metadata, placeholders (`placeholder:text-tertiary`) |
| `text-faint` | `#B5ADC8` | `#7D7495` | Disabled and decorative only (2.15:1 at most in light on `bg-app`, `bg-card`, `bg-subtle`, `bg-raised` and `bg-muted`: never for information) |
| `text-on-inverse` | `#C9BFE6` | `#C9BFE6` | Message on `bg-inverse` |
| `text-on-inverse-muted` | `#A99CC9` | `#C9BFE6` | Day labels under the Analytics bars, on `bg-inverse` (the mockup's dark `#A99CC9` is 3.8:1, so dark takes `on-inverse`) |
| `text-callout` | `#78350F` | `#FDE68A` | Text of the Tidy up callout, on `bg-callout` |
| `text-on-inverse-dim` | `#8F82B3` | `#B5A9D6` | The 0 of the empty Analytics hero, on `bg-inverse`. Large text only: 4.4:1 in dark |
| `text-tile-blue` / `text-tile-pink` / `text-tile-violet` | `#2563EB` / `#DB2777` / `#9333EA` | `#3B82F6` / `#EC4899` / `#8B5CF6` | The tinted tiles of the empty Categories illustration, which draw with `currentColor` (`bg-current`, and a 13% `color-mix` behind). Decorative only |
| `text-on-accent` | `#FFFFFF` | `#FFFFFF` | Text on `bg-accent` and `bg-danger` |

### Accent (violet)

| Class | Light | Dark | Use |
|---|---|---|---|
| `bg-accent` | `#6D28D9` | `#844BF2` | Primary buttons; settings that are on (switch, checkbox, radio) |
| `bg-accent-hover` | `#5B21B6` | `#7A40E3` | Hover of `bg-accent`: hover darkens in both modes |
| `bg-accent-selected` | `#EDE5FF` | `#38296A` | A chosen item among several (Library filter pill, active Section, chosen mode) |
| `bg-accent-subtle` | `#F1EBFD` | `#2F2350` | Info boxes, icon squares |
| `text-accent` | `#5B21B6` | `#C4B5FD` | Links, accent icons |
| `text-accent-strong` | `#4C1D95` | `#DDD3FE` | Text of a chosen item |
| `border-accent` | `#C4B5FD` | `#6D4FC4` | Accent borders |
| `bg-accent-unavailable` / `text-on-accent-unavailable` | `#BD9EEE` / `#FFFFFF` | `#4F318A` / `#86828F` | An unavailable primary button that keeps the keyboard ([Unavailable State](#unavailable-state)), and the track and knob of an unavailable [switch](#toggle-switch): `bg-accent` and `text-on-accent` at 45% on `bg-card`. Under 3:1 by design, never a focus ring |
| `outline-accent`, `ring-accent` | accent | accent | Focus rings |
| `--scrollbar-color-thumb` (variable, no class) | `#8B5CF6` | `#8B5CF6` | Scrollbar thumb, read by `popup.css`: at least 3:1 on the surfaces something scrolls on, `bg-app`, `bg-card`, `bg-subtle`, `bg-raised`, `bg-warning-subtle` and `bg-danger-subtle`, and on `bg-muted` (under it in dark on three that do not scroll: see [Color Contrast](#color-contrast)) |

The brand gradient (`bg-brand`: `#6D28D9` to `#4C1D95`, the same in both modes) is reserved for the logo. Every other surface is flat.

The charts of the full-page Analytics view take token classes like every other component (`src/components/analytics/charts/PillBarChart.tsx`): every bar takes the accent (`bg-accent`; `CanvasText` in [Forced Colors](#forced-colors)), the hovered band `bg-muted` (an edge in `CanvasText` there) and the axis labels `text-tertiary`, so they follow the mode on their own. No chart has a palette of its own. A Category keeps its own color, as a dot before its name in the Categories card; one stored without a color, or no longer stored, is grey, as in the Library (see [Category Colors](#category-colors)).

The Prompt selector shown on Platforms is plain CSS, not Tailwind, inside its own shadow root (`src/content/selector/selectorStyles.ts`, ADR-002): it declares the same tokens, under the same names, as CSS variables on `:host` (light) and `:host([data-theme="dark"])` (dark), and reads them through `var()`. The Prompts button, which sits in the Platform's own page, does the same on `.prompt-library-pill` and `.prompt-library-pill.dark-theme` (`src/content/utils/styles.ts`). Both follow the extension's theme, not the Platform's. `selectorStyles.test.ts` and `styles.test.ts` fail when a value drifts from `tokens.css` or a color is written outside those declarations. A Category shows there as a dot of its own color, before its name.

### States

| Class | Light | Dark | Use |
|---|---|---|---|
| `bg-success` | `#10B981` | `#10B981` | Dots and badges only (2.54:1 on white: never text) |
| `bg-success-subtle` / `text-success` | `#E7F8EF` / `#065F46` | `#0F2D22` / `#6EE7B7` | Success message |
| `bg-warning` | `#D97706` | `#FBBF24` | Graphics only: bars and marks (3:1 on `bg-card`, never text) |
| `bg-warning-subtle` / `border-warning` / `text-warning` | `#FEF3C7` / `#F5DFA6` / `#92400E` | `#30250E` / `#5A4515` / `#FCD34D` | Warning banner. A control in it keeps its focus ring 3:1 on `bg-warning-subtle` (the dark `#33270F` held it to 2.97:1, My-Prompt-Manager-t4c9) |
| `bg-danger` / `bg-danger-hover` | `#DC2626` / `#B91C1C` | `#DC2626` / `#B91C1C` | Destructive button |
| `bg-danger-subtle` / `border-danger` / `text-danger` | `#FDECEC` / `#F6CFCF` / `#991B1B` | `#3A1518` / `#5E2228` / `#FCA5A5` | Error banner and message |
| `text-pin` | `#D97706` | `#FBBF24` | Filled star of a Pinned Prompt |
| `text-on-inverse-strong` / `text-on-inverse-mark` | `#FFFFFF` / `#1D1530` | same | Notification message / glyph on the Notification's round |
| `bg-inverse-mark` / `bg-inverse-alert` | `#A78BFA` / `#FCA5A5` | same | Notification round: a confirmation's check / a failure's ! |
| `bg-inverse-action` | `rgba(255, 255, 255, 0.14)` | same | Action button of a Notification |
| `bg-inverse-bar` / `bg-inverse-bar-hover` | `rgba(255, 255, 255, 0.22)` / `#FFFFFF` | same / `#231C34` | Analytics weekday bar at rest / hovered; the busiest takes `bg-inverse-mark` |

Information uses the accent family (`bg-accent-subtle`, `border-accent`, `text-accent`): there is no blue info color.

### Rules of use

- **Chosen vs on.** One item chosen among several: `bg-accent-selected border-accent text-accent-strong font-semibold`. A setting that is on: `bg-accent`. The one exception is a [Segmented Control](#segmented-control), whose chosen option sits on a `bg-card` puck with a `border-input` outline.
- **Hover.** `hover:bg-accent-hover` on `bg-accent`, `hover:bg-danger-hover` on `bg-danger`, `hover:bg-muted` on neutral elements.
- **Fields.** On a card: `bg-subtle border-input`; on `bg-app`: `bg-card border-input`; add `focus-input`; in error: `border-error` and a `text-danger` message.

### Category Colors

Category colors are user data, not tokens: the chip (soft badge) rule and its contrast safety net live in `src/theme/categoryChip.ts`, the preset palette in `src/constants/colors.ts`, documented in [CATEGORY_COLOR_IMPLEMENTATION.md](./CATEGORY_COLOR_IMPLEMENTATION.md).

A swatch or dot drawn in a Category's color takes `CATEGORY_COLOR_FORCED_COLORS` (`src/theme/forcedColors.ts`), so forced colors keep it; the Prompt selector's dots, outside Tailwind, take the same rule from its own stylesheet ([Forced Colors](#forced-colors)).

A Category with no color, stored without one or no longer stored, is grey wherever the popup, the side panel and Analytics draw a Category's color, as the Prompt selector draws its dot (My-Prompt-Manager-pvb5). Its grey is the tertiary text token, `NO_CATEGORY_COLOR` (`var(--text-color-tertiary)`, which `categoryColorOf` gives for it): its dot in the Library filter, the editor's chips and Analytics' Categories, its swatch in Your Categories, and the preview of its Category sheet, whose initial takes the card's color (`NO_CATEGORY_COLOR_TEXT`: white is 2.66:1 on the grey in dark). Its chip, on a Library card and chosen in the editor, comes from the tokens too (`getCategoryChipColors`): the tertiary at the chip's 13% (`color-mix`), its name in `text-secondary`, 6.05:1 in light and 6.58:1 in dark on that tint over the card, and the chosen chip's border in the tertiary. Each token follows the theme, so one value serves both modes. The grey is drawn, never stored: the Category sheet of such a Category opens with no preset chosen, a Save with no swatch picked keeps it with no color, and a new Category still starts with `nextCategoryColor`. In [Forced Colors](#forced-colors) its grey, a token and not user data, is forced as every token is, as the Prompt selector does: its dot, its swatch and its preview take `NO_CATEGORY_COLOR_FORCED_COLORS` in place of `CATEGORY_COLOR_FORCED_COLORS` (`categoryColorForcedColors` picks one from the color drawn), so their fill is `Canvas` inside the same 1px edge in `CanvasText`, an empty shape, and the preview's initial `CanvasText`; a Category with a color keeps it. Its chip is forced as every chip is. `src/theme/__tests__/tokens.test.ts` holds the grey to 3:1 on `bg-card`, `bg-muted` and `bg-accent-selected` (the active Library filter pill), and the preview's initial and the chip's name to 4.5:1. Colors near the grey: Slate (`#475569`), the preset nearest it, is 1.43:1 from it in light and 2.85:1 in dark, and three former presets still stored in users' Libraries ("Stored colors are never migrated" in [CATEGORY_COLOR_IMPLEMENTATION.md](./CATEGORY_COLOR_IMPLEMENTATION.md)), Gray (`#6B7280`), Zinc (`#71717A`) and Stone (`#78716C`), are about 1.10:1 from it in light and 1.8:1 in dark. Every dot and swatch sits beside its Category's name, Analytics' included, and the name tells them apart.

### Adding or changing a token

Declare it in both blocks of `src/theme/tokens.css` (`@theme static` and `.dark`), with the property namespace that gives the class you want (`--background-color-*`, `--text-color-*`, `--border-color-*`, `--ring-color-*`, `--outline-color-*`). A token that only reuses another one may be a `var()` reference in `@theme` alone. Add it to the class list of `tokens.test.ts`, and, when text or a control sits on it, add the pair to a contrast table of that file and a row to the table of [Color Contrast](#color-contrast).

---

## Typography

### Font Family

```css
font-family: 'Schibsted Grotesk', ui-sans-serif, system-ui, sans-serif;
```

The popup, side panel and Analytics page set in **Schibsted Grotesk** (Atelier 1C), set once on `body` in `src/popup.css`. Buttons and fields inherit it through Tailwind's preflight, so no component sets a font class.

- **Self-hosted.** One variable woff2 (`wght` 400 to 900, Latin subset) lives in `public/fonts/` with its SIL OFL licence `OFL.txt`, and Vite copies both to `dist/fonts/`. `public/fonts/README.md` gives its source commit in google/fonts and the subset command. The `@font-face` uses `font-display: swap`. Never load a font from Google Fonts or any other host: the extension makes no network request when it opens.
- **Fallback.** Characters outside the Latin subset (Cyrillic, Greek, CJK, emoji) and the instant before the font loads use the system font of the stack.
- **Content scripts load the same file another way.** The Prompt selector and the Prompts button that `src/content/` draws on Platforms are set in Schibsted Grotesk too. A Platform's Content Security Policy may refuse an extension font URL, and `@font-face` cannot be declared in a shadow root, so `src/content/selector/font.ts` reads the woff2 from the package and registers it on the document with the FontFace API, under the family name `MPM Schibsted Grotesk`, which no Platform font can collide with. When that fails, the stack falls back to the system font.
- `tests/e2e/theme/typography.spec.ts` checks the computed stack and `document.fonts` on all three surfaces, and that none requests a remote host.

### Font Sizes

```css
text-xs    /* 12px / 0.75rem  - Helper text, character counts */
text-sm    /* 14px / 0.875rem - Body text, form labels, buttons */
text-base  /* 16px / 1rem     - Default body text */
text-lg    /* 18px / 1.125rem - Emphasized text */
text-xl    /* 20px / 1.25rem  - The Library header title */
text-2xl   /* 24px / 1.5rem   - Page titles (rare); a Section header title is text-[27px] */
```

### Font Weights

```css
font-normal    /* 400 - Body text */
font-medium    /* 500 - Secondary headings, emphasized text */
font-semibold  /* 600 - Primary headings, button text */
font-bold      /* 700 - Major section titles */
font-extrabold /* 800 - Section title, Category sheet title */
```

### Line Heights

```css
leading-tight  /* 1.25 - Headings */
leading-normal /* 1.5 - Body text (default) */
leading-relaxed /* 1.625 - Comfortable reading */
```

### Typography Patterns

**Section title and Eyebrow (Section header):**
```tsx
<p className="text-[12.5px] font-semibold text-tertiary">3 categories</p>
<h1 className="text-[27px] font-extrabold leading-[1.05] tracking-[-0.035em] text-primary">
  Categories
</h1>
```

**Section Header:**
```tsx
<h2 className="text-sm font-semibold text-secondary mb-3">
  Category
</h2>
```

**Body Text:**
```tsx
<p className="text-sm text-secondary">
  Description text
</p>
```

**Helper Text:**
```tsx
<p className="text-xs text-tertiary font-medium">
  100/20000 characters
</p>
```

**Prompt Card Title:**
```tsx
<h3 className="font-semibold text-primary text-sm leading-tight truncate">
  Prompt Title
</h3>
```

---

## Spacing & Layout

### Padding Scale

```css
p-1   /* 4px  - Tight spacing */
p-2   /* 8px  - Icon buttons */
p-3   /* 12px - Compact components */
p-4   /* 16px - Standard padding */
p-5   /* 20px - Form sections */
p-6   /* 24px - Page containers */
```

### Common Spacing Patterns

**Header/Footer Containers:**
```tsx
<div className="p-6">
  {/* 24px padding for main containers */}
</div>
```

**Form Sections:**
```tsx
<div className="p-5">
  {/* 20px padding for form sections */}
</div>
```

**Card Padding:**
```tsx
<article className="p-5">
  {/* 20px padding for cards */}
</article>
```

### Gaps & Spacing

```css
space-x-1  /* 4px  - Tight horizontal spacing */
space-x-2  /* 8px  - Button groups */
space-x-3  /* 12px - Header elements */

gap-2      /* 8px  - Flexbox/Grid gap */
gap-3      /* 12px - Form field gaps */
```

### Margin Utilities

```css
mb-1  /* 4px  - Tight bottom margin */
mb-2  /* 8px  - Between related elements */
mb-3  /* 12px - Between form elements */
mt-1, mt-2, mt-3  /* Same as mb */
```

### Layout Patterns

**Full Height Container:**
```tsx
<div className="h-full flex flex-col">
  <header className="shrink-0">Header</header>
  <main className="flex-1 overflow-auto">Content</main>
  <footer className="shrink-0">Footer</footer>
</div>
```

**Flex Row with Space Between:**
```tsx
<div className="flex items-center justify-between">
  <div>Left content</div>
  <div>Right content</div>
</div>
```

**Flex Column Stack:**
```tsx
<div className="flex flex-col space-y-3">
  <div>Item 1</div>
  <div>Item 2</div>
</div>
```

---

## Border Radius

### Standard Radii

```css
rounded-md   /* 6px / 0.375rem  - Small elements */
rounded-lg   /* 8px / 0.5rem    - Buttons, icons */
rounded-xl   /* 12px / 0.75rem  - Cards, inputs, modals */
rounded-full /* 9999px          - Pills, badges, toggle knobs */
rounded-group /* 20px (--radius-group) - the card of a Settings group, the Analytics cards */
rounded-hero  /* 24px (--radius-hero) - the Analytics hero, with shadow-hero */
rounded-tile  /* 18px (--radius-tile) - a What's new tile */
rounded-tile-icon /* 11px (--radius-tile-icon) - the icon square of a What's new Feature tile */
```

### Usage Patterns

**Primary Buttons:**
```tsx
<button className="rounded-xl">
  {/* 12px radius for all main buttons */}
</button>
```

**Input Fields:**
```tsx
<input className="rounded-xl" />
{/* 12px radius for all inputs and textareas */}
```

**Cards & Containers:**
```tsx
<div className="rounded-xl">
  {/* 12px radius for cards and panels */}
</div>
```

**Pills & Badges:**
```tsx
<span className="rounded-full">
  {/* Full rounding for category badges */}
</span>
```

**Icon Buttons:**
```tsx
<button className="rounded-lg">
  {/* 8px radius for icon-only buttons */}
</button>
```

---

## Shadows & Effects

### Shadow Scale

Tailwind's shapes and alphas, tinted violet in light (`rgba(45, 25, 90, α)`) and black at α × 1.6 in dark, through `--shadow-tint-5`, `-10`, `-25` and `-40` in `src/theme/tokens.css`:

```css
shadow-xs   /* 0 1px 2px 0, tint 5           */
shadow-sm   /* 0 1px 3px 0, tint 10 - cards  */
shadow-md   /* 0 4px 6px -1px, tint 10       */
shadow-lg   /* 0 10px 15px -3px, tint 10     */
shadow-xl   /* 0 20px 25px -5px, tint 10     */
shadow-2xl  /* 0 25px 50px -12px, tint 25 - dialogs */
shadow-puck /* 0 2px 6px -2px, tint 25 - the puck of a segmented control */
shadow-knob /* 0 2px 4px, tint 25 - the knob of a switch */
shadow-tile-icon /* 0 4px 10px -6px, tint 40 - the icon square of a What's new Feature tile */
shadow-welcome-primary /* 0 14px 26px -16px, tint ink - the primary button of the Welcome */
```

### Custom Shadows

The Prompt selector shown on Platforms is styled outside Tailwind (`src/content/selector/selectorStyles.ts`); its shadows are the tokens `--shadow-selector` (the popover) and `--shadow-toast` (the confirmation of an Insertion), declared in `tokens.css` in light and dark.

**Icon Shadow (Legacy):**
```css
box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
```

**Prompt Selector Shadow:**
```css
box-shadow: 0 20px 40px rgba(0, 0, 0, 0.1), 0 8px 16px rgba(0, 0, 0, 0.08);
```

**Focus Shadow:**
```css
box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.1);  /* Indigo */
box-shadow: 0 0 0 3px rgba(96, 165, 250, 0.4); /* Blue */
```

### Backdrop Effects

```tsx
<div className="bg-backdrop backdrop-blur-sm" />  /* Behind an open dialog or drawer only */
```

### Usage Patterns

**Primary Button:**
```tsx
<button className="shadow-lg hover:shadow-xl transition-all duration-200">
  Save Prompt
</button>
```

**Card Hover:**
```tsx
<article className="hover:shadow-md transition-shadow duration-200">
  {/* Card content */}
</article>
```

**Modal/Dialog:**
```tsx
<div className="bg-card shadow-2xl">
  {/* Modal content: the panel itself is opaque */}
</div>
```

---

## Component Patterns

### Buttons

#### Primary Button

Flat accent: the brand gradient belongs to the logo only.

```tsx
<button className="
  px-6 py-3
  text-sm font-semibold text-on-accent
  bg-accent hover:bg-accent-hover
  rounded-xl
  transition-all duration-200
  shadow-lg hover:shadow-xl
  disabled:opacity-50
  focus-primary
">
  Save Prompt
</button>
```

#### Secondary Button

```tsx
<button className="
  px-6 py-3
  text-sm font-semibold text-secondary
  bg-card hover:bg-muted
  border border-strong
  rounded-xl
  transition-all duration-200
  focus-secondary
">
  Cancel
</button>
```

#### Danger Button

```tsx
<button className="
  px-3 py-1.5
  text-xs font-semibold text-on-accent
  bg-danger hover:bg-danger-hover
  rounded-lg
  shadow-sm
  transition-colors
  focus-danger
">
  Delete
</button>
```

#### Small Action Button (Copy)

```tsx
<button className="
  inline-flex items-center
  px-2 py-1
  bg-accent hover:bg-accent-hover
  text-on-accent
  rounded-md
  transition-colors duration-200
  text-xs font-medium
  focus-primary
">
  <svg className="h-3 w-3 mr-1">{/* Icon */}</svg>
  Copy
</button>
```

The Prompt card's Copy draws `focus-interactive`'s ring on `:focus-visible` only
(`focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent`): after the
Welcome's exit the Library gives it the keyboard by script, and Chrome matches `:focus-visible` there
after a key press, not after a click (see Welcome exit), where `:focus` would draw the ring for a mouse
user too. That reason is Copy's alone: the card's Pin and Share, which nothing focuses by script, keep
`focus-interactive` as written, as every icon button does ([Icon Button](#icon-button), [Focus
Classes](#focus-classes)), so a click draws their ring too, as [Forced Colors](#forced-colors) says of
that class (My-Prompt-Manager-2dqm).

#### Icon Button

```tsx
<button className="
  p-2
  text-tertiary hover:text-accent
  rounded-lg
  hover:bg-muted
  transition-colors
  focus-interactive
">
  <svg className="h-5 w-5">{/* Icon */}</svg>
</button>
```

An icon that is the only content of a button takes `text-tertiary` or stronger: `text-faint` is under 3:1 in light on `bg-app`, `bg-card`, `bg-subtle`, `bg-raised` and `bg-muted` (2.15:1 at most).

#### Focus Classes

Defined in `tailwind.config.js` (see [Focus States](#focus-states)):

```css
.focus-primary     { @apply focus:outline-2 focus:outline-offset-2 focus:outline-accent; }
.focus-secondary   { @apply focus:outline-2 focus:outline-offset-1 focus:outline-accent; }
.focus-danger      { @apply focus:outline-2 focus:outline-offset-2 focus:outline-danger; }
.focus-input       { @apply focus:outline-none focus:ring-2 focus:ring-accent focus:border-focus forced-colors:focus:outline-solid forced-colors:focus:outline-2 forced-colors:focus:outline-[Highlight]; }
.focus-interactive { @apply focus:outline-2 focus:outline-offset-1 focus:outline-accent; }
```

#### Loading State

The spinner takes the text color of its button, so it works on any button:

```tsx
<button disabled className="disabled:opacity-50">
  <div className="flex items-center justify-center space-x-2">
    <div className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
    <span>Saving...</span>
  </div>
</button>
```

A button that keeps the keyboard while it is busy (Error Loading Data's Try again, My-Prompt-Manager-p4y9) takes `aria-disabled`, never `disabled`: Chrome takes the keyboard from a disabled button. It keeps its fill, label and focus ring at full strength, without `opacity-50`: on a focused button that would take the ring of `focus-primary` to 2.39:1 in light and 1.83:1 in dark, under the 3:1 of a focus indicator. The spinner and the label say it is busy, with `aria-disabled:cursor-wait` and no hover change; a press does nothing. The busy state shows at the press, never delayed. When the work behind it succeeds, the busy state ends at once: what it brings replaces the screen as soon as it is done. When it fails, the busy state ends no sooner than 300 ms after the press (`RETRY_FAILURE_HOLD_MS` in `src/constants/ui.ts`): Try again's read fails within a frame or two, and unheld the busy state would flash for one frame, under the 0.1 s a person takes as no change, the screen looking as before the press, as if the press had done nothing. 300 ms is long enough to read "Trying again..." as the answer to the press and well under the 1 s at which a wait breaks the flow of thought. Until then the button stays busy over the error it tries past, the keyboard on it, a press doing nothing; then the new error, the idle button and the outcome come together. Its outcome is said in a `role="status"` that stays in the document while the screen changes, when the visible state changes, never before.

Import in Settings and the starter Categories of the empty Categories also follow this rule (My-Prompt-Manager-tg6l): Import reads "Importing...", its press counted from the file chosen; the starter tapped shows the spinner in place of its color dot and is named "Creating category Work...", the other starters waiting with it, `aria-disabled` too, none dimmed. Their busy state and its hold come from `useBusyButton` (`src/hooks/useBusyButton.ts`), which shows a failure in the same commit as the idle button. Import's outcome (its Notification, its report or the storage warning) comes with its idle button. A starter holds only its busy state: its outcome, the failure Notification or the storage warning, still shows at once, as App shows it, until My-Prompt-Manager-86lj. An Enter held on a starter creates once (`ignoreHeldEnter` at the press, My-Prompt-Manager-2vqm): its repeats neither ask again after a failure nor open the Category sheet from "Add category", which takes the keyboard.

The Category sheet's Create or Save and its Delete follow it too (My-Prompt-Manager-f4r4), through `useBusyButton`: the one pressed shows the spinner before its busy name, "Creating...", "Saving..." or "Deleting...", the other waiting with it, `aria-disabled`, with no spinner; both keep their colors, the busy cursor and no hover or press change (no `active:scale-95` on Create or Save), and the whole sheet stays frozen until the hold has passed. Cancel and Close wait with them (My-Prompt-Manager-shn5): `aria-disabled`, never `disabled`, the keyboard kept on them at full strength, with no spinner, the busy cursor and no hover or press change (no `active:scale-90` on Close); the backdrop takes the busy cursor too, and a press on any of them, or Escape, does nothing. Create or Save counts its press from the submit, and a refusal (a name taken) shows under the name with the idle button. A Create or Save that fails for another reason also shows its reason under the name with the idle button, but App's failure Notification ("Couldn't create Category", "Couldn't save Category") shows at once, while the button still reads busy, as a starter's does until My-Prompt-Manager-86lj; a Create refused by a full storage is not held: the sheet closes at once for the storage warning. Delete counts its press from the start of the deletion, the press of the confirmation's Delete when the Notifications are off, and holds only its busy state: the failure Notification is App's and shows at once, as a starter's does. At 320 px the busy footer stays within the sheet's content box, in line with the name and the swatches: Cancel is pushed right by `ms-auto` rather than a spacer and its gap, and the busy button gives 4px a side of its padding to the spinner (Create or Save `px-[18px]` for `px-[22px]`, Delete `px-1` for `px-2`).

Settings' "Open in" follows it too when the mode chosen is not saved (My-Prompt-Manager-y563), through `useBusyButton`: its radios stay busy, `aria-disabled` at full strength with the spinner beside them, until the save has failed and no sooner than 300 ms after the press; then the control is free, the keyboard still on the radio it moved to, and the failure Notification ("Couldn't save the setting", its sub "Open in") and the mode storage holds come with it. If storage cannot be read either, the mode shown stays. The 3 s it stays locked after a save that works are My-Prompt-Manager-p40z's to keep or end.

The Prompt editor follows it too while it saves (My-Prompt-Manager-9lfg), through `useBusyButton`, as the Category sheet does: Save shows the spinner before "Saving…", `aria-disabled`, keeping its fill, the busy cursor and no hover or press change (no `active:scale-94`), and keeps the keyboard. The other controls of the editor wait with it, keeping the keyboard at full strength, none `disabled` or dimmed (no `opacity`): Cancel, "Paste a Share code" or "Write a new prompt instead", the Category chips and their radio group, "New category" and Delete prompt are `aria-disabled`, with no spinner, the busy cursor and no hover or press change; the title, the text and the Share code are `readOnly`. A new Category's row opened before the save waits too (My-Prompt-Manager-dhv0): its name is `readOnly`, and Change color, Add and its Cancel are `aria-disabled` as the chips are, so the row starts no Category during the save. A Category the row was already creating at the press is one the save waits for (My-Prompt-Manager-i5wa): "Saving…" shows while Add is busy, and nothing is written until the Category is created and the row closed; the save then writes the chip chosen: the Category created, or a chip the user picked between the create's start and the press, their last choice (My-Prompt-Manager-n0fr), so the chip chosen as the save writes, and while "Saved" shows, is the Category written. A Category refused stops the save before any write, as a refusal does, a chip picked meanwhile or not: its reason shows under the row with the idle Add, then, a commit later, the idle Save, the keyboard where it was. After a failure the row is live again, its name as typed. A create whose chips left before it ended (for the editor's other mode, or with the Share code cleared or no longer opening) has no row to show it: no save waits for it, and its Category, created, joins the chips unchosen. In forced colors every chip takes `GrayText` for its label and border, the chosen one too: its border, its Category's color, is set by a class through `--chip-border`, never inline, where it would beat the rule of `src/popup.css`. One control leaves instead of waiting: Keep both goes with "This looks familiar", which hides while the editor saves, as the Library then holds the Prompt being saved. Cmd+S pressed on it gives the keyboard to Save before it presses Save (My-Prompt-Manager-l5g8): the keyboard goes with the press to the control that answers it, "Saving…", then "Saved" or the idle Save beside the reason, where Enter on Save leaves it too, and is never on the document. A press on any of the others, Enter in a field (the form's implicit submission clicks Save) or in a new Category's name, Cmd+S, an arrow on a chip or Escape (in a new Category's row too, its name or one of its buttons, where it otherwise closes the row) does nothing. Save counts its press from the submit. A save that fails holds the busy state until 300 ms after its write starts: the press, or the creation of the new Category it waited for. Then its reason shows above the fields with the idle Save, the keyboard where it was; the storage warning of a save refused for a full storage is App's and shows at once, over the busy Save. A refusal before any write (no text, a title too long, no change) is not held: it shows as the action ends. A save that works ends the busy state at once: Save shows "Saved", still `aria-disabled` and keeping the keyboard, until the editor closes (Save sequence, under [Motion tokens](#motion-tokens-atelier-1c)). Busy, Save gives 4px a side of its padding to the spinner (`px-3` for `px-4`), as the sheet's buttons do. In a side panel 320 px wide the busy Save is still wider than its third of the header, so the heading moves about 10px left while it shows (18px without that padding); nothing overlaps, and the header keeps all three within its padding. In the popup the heading stays centered.

The new Category row of the Prompt editor follows it too while it creates its Category (My-Prompt-Manager-3c3i), through `useBusyButton`: Add shows the spinner before "Adding…", `aria-disabled`, keeping its fill, the busy cursor and no hover or press change, and gives 4px a side of its padding to the spinner (`px-2` for `px-3`), as Save does. The name stays `readOnly` with the keyboard, and Change color and its Cancel wait with Add, `aria-disabled` with no spinner, the busy cursor and no hover change; none is `disabled` or dimmed. Enter and typing in the name, and a press on any of its buttons, do nothing, and so does Escape, in the name or on any of its buttons (My-Prompt-Manager-oaa2): the row stays with its create, the keyboard where it was, and the editor stays open, with no "Discard changes?". An Escape held meanwhile does nothing either: from its press until it is let go, its repeats are ignored (`ignoreHeldEscape` of `src/utils/keyboard.ts`, as `ignoreHeldEnter` ignores an Enter's), so once the Category is created and the chip chosen has the keyboard they do not reach the editor's own Escape, which would ask "Discard changes?" or close the editor. Add counts its press from Enter in the name or its own press. The chips stay live meanwhile, so the user's last choice wins (My-Prompt-Manager-n0fr): created, the Category's chip is chosen, or with a chip picked while it was created that chip stays chosen and the Category joins the chips unchosen; the row closes, and the keyboard the row had goes to the chip chosen ([When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)). Refused, Add stays busy until 300 ms after the press, then the reason shows under the name with the idle Add, the row live again and the keyboard where it was.

Add a custom site's Add Site follows it too while Chrome asks for the site's permission and the site is saved (My-Prompt-Manager-klsg), through `useBusyButton`: it shows the spinner before "Adding Site...", `aria-disabled`, keeping its fill, the busy cursor and no hover change, `focus-primary`, and keeps the keyboard. Cancel, Pick Element and the "Add a custom site" row above the form wait with it (My-Prompt-Manager-tsut): `aria-disabled`, never `disabled` or dimmed, with no spinner and the busy cursor; the row has no hover change. A press on any of the four, or Enter, does nothing while Chrome asks, so none of them opens a new form or asks Chrome again: `SiteIntegrationSection` holds Add Site's busy state and gives it to the form. So does the import preview's Import Configuration or Replace & Import, which an export that falls back to the import field can bring while Add Site waits, swapping the form for the import drawer (My-Prompt-Manager-d24h): it waits with Add Site, `aria-disabled` at full strength with the busy cursor, no spinner and no hover change, and a press or Enter asks Chrome nothing. A button that waits for work the user cannot see says why (My-Prompt-Manager-2vqm): the busy Add Site is gone with its form, so the preview's footer, just above the button, says "Chrome is asking for another permission. Answer it first.", a `role="status"` that describes the button (`aria-describedby`), gone once the wait ends. It is one plain line, `text-xs text-secondary`, not the accent box of an information: the footer never shrinks, and in a side panel 320 px wide and 300 px high it shows the line and the button whole. The controls beside a busy Add Site need no such line: the spinner says it. Add Site's grant then closes nothing, the form being gone: the drawer, its code and the preview stay, and the import is free. More widely, a page (the popup, the side panel or the picker window) asks Chrome for one site's permission at a time, whichever control asks (My-Prompt-Manager-nzbl): Add Site, Pick Element's start, Import Configuration or Replace & Import, a Custom site's switch turned on, which asks Chrome when one of its site's open tabs has an origin Chrome has not granted, and the switch of [a host to grant](#toggle-switch) turned on (My-Prompt-Manager-1c88). Pick Element's request ends once Chrome has let the extension into the page, not once the page has answered, up to 15 s later when a dialog holds it. The request under way is held by a module of the page (`src/hooks/usePermissionRequest.ts`), not by Settings, so it outlives Settings: left and opened again while Add Site waits, Settings has the row wait still. While one runs, the others wait, `aria-disabled` at full strength, never `disabled`, with the busy cursor, no spinner and no hover change, and a press or Enter asks Chrome nothing: Add Site, keeping its label; Pick Element; the import's button; the "Add a custom site" row; and the switch of each Custom site and each host to grant that is off, which keeps its state and shows no spinner (one that is on stays free, as turning it off asks nothing). While Pick Element starts, Add Site, Cancel and the row wait too, until the picker has started or its failure's hold has passed. While Add Site is busy, and then only, the fields wait too, as the Prompt editor's do while it saves: the address, the Display Name, the offsets, the Z-Index and the Description are `readOnly`, keeping the keyboard, and Placement, a select, which cannot be, is `aria-disabled` with the busy cursor, and neither opens nor changes; the site added is what they held at the press. Add Site counts its press from the click. A permission Chrome refuses, or a site Chrome grants that cannot be saved, holds the busy state until 300 ms after the press. Then its reason shows beside Add Site, just above it, as an alert in a danger box (`bg-danger-subtle border-danger`, its text `text-danger`) that describes Add Site, with the idle Add Site, the keyboard on it, and the box and Add Site are scrolled into view together (`scrollIntoView({ block: 'nearest' })`): under the address, the reason was out of view in the popup while the keyboard stayed on Add Site at the bottom of the form (My-Prompt-Manager-rifi). Chrome's refusal is "Permission denied. Cannot add custom site without permission.", and marks the address too ([Text Input with Error](#text-input-with-error)); a save that fails is "Couldn't save the site. Please try again.", which marks nothing, the address kept as typed (My-Prompt-Manager-0qbx). A failure is said once, where the user pressed (My-Prompt-Manager-2vqm): Settings' Notification "Couldn't save the setting" does not say that one too, as a screen reader heard two alerts for one failure. It shows only when the form is gone by the time its reason would show, swapped for the import drawer or left with Settings, while Chrome asked or during the 300 ms hold, and can say nothing. For a site of the same hostname added meanwhile, it then says "Site already added", its sub the hostname (My-Prompt-Manager-uml4): the form's words are too long for its one line and name no site. A refusal made before Chrome is asked (no address, "Please enter a URL"; an address the form refuses, "Please enter a valid URL"; a site already added, "This site is already added") is not held: it shows at once, beside Add Site in the same danger box, describing it, scrolled into view with it and the keyboard kept on Add Site, and it marks the address, which it describes too ([Text Input with Error](#text-input-with-error)). Under the address, it was out of view in the popup while the keyboard stayed on Add Site, the positioning fields of an element picked standing between them (My-Prompt-Manager-nzbl). An element picked on another site's page is refused before Chrome is asked too, rather than flagged and saved (My-Prompt-Manager-79c8). Pick Element picks on the active tab, while the address is a field of its own: a warning that still let Add Site save would give the site that page's selector, which finds nothing on the site's own pages, and its fingerprint, which holds that page's whole address, and the site's configuration code would carry both. Refused, nothing of that page is stored, and the user picks again on the site or changes the address. The hostname of the page picked on, as the picker's script there reads it, must be the address's, exactly, as a Custom site is matched to a page: any scheme, port or page of the site will do, and a pick that names no page is refused as one made elsewhere. Its reason, such as "The element was picked on chat.example.com, not on www.example.org. Pick it again on www.example.org, or change the URL.", shows at once, beside Add Site too, in its danger box, describing it and scrolled into view with it. It marks nothing: the address and the pick are each valid, and either can change. An edit of the address, or Pick Element pressed to pick again, takes it away. A site saved ends the busy state at once, as the form closes; the keyboard the form had goes to the switch of the site added ([When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)).

The import preview's Import Configuration, or Replace & Import for a code whose hostname is already a Custom site's, follows it too while Chrome asks for the site and it is saved (My-Prompt-Manager-d24h), through `useBusyButton` in `SiteIntegrationSection`: it shows the spinner before "Importing...", `aria-disabled`, keeping its fill, the busy cursor and no hover change, `focus-primary`, and keeps the keyboard. Cancel and Close wait with it: `aria-disabled`, never `disabled` or dimmed, with no spinner, the busy cursor and no hover change, Close with `focus-interactive`; the backdrop takes the busy cursor too. A press on any of them or on the backdrop, Enter, or Escape, does nothing, so the preview stays and Chrome is asked once. It counts its press from the click. A permission Chrome refuses, or a site Chrome grants that cannot be saved, holds the busy state until 300 ms after the press. Then its reason shows inside the preview, in its footer just above the idle button, as an alert in Add Site's danger box (`bg-danger-subtle border-danger`, its text `text-danger`) that describes the button, which keeps the keyboard; the preview stays open with the configuration for another try, and each failure is a new alert, keyed on a count of failures (My-Prompt-Manager-xcyv). Chrome's refusal is "Permission denied. Please allow access to the site and try again."; a save that fails is "Failed to import configuration. Please try again.", with no Notification of Settings' besides, as for Add Site (My-Prompt-Manager-2vqm). The reason shows nowhere else, whatever the Notifications setting: the preview is a modal portaled to the end of the body, a `fixed z-50` layer, so the Notification, inside the app's root, and the import drawer's alert painted under it, unseen, and with Notifications off nothing said why. The import sends no Notification of its own for it, and the drawer shows none: a screen reader hears it once, as it enters. Closing the preview takes the reason with it. The preview is a column no taller than the view (`flex flex-col max-h-full`): its content scrolls (`min-h-0 overflow-y-auto`) while the header and the footer, with the reason and the buttons, stay in view, in the popup and in a side panel 320 px wide. The content takes the keyboard itself, as What's new's body does (My-Prompt-Manager-wy8f): it holds nothing else to focus, and with the reason shown it is about 196 px tall in the popup, the Existing Configuration warning out of view at its bottom. It is the region "Configuration details", `tabIndex={0}`, between Close and Cancel in the Tab order, and draws What's new's ring, an inset `focus-visible` outline in `outline-accent`, on `bg-raised`; the arrow keys, Page Down and End scroll it. Where the content can shrink no further, the header and the footer taller than the view (in a side panel 320 px wide and 300 px high, with the reason shown), the panel scrolls itself (`overflow-y-auto`, as a fallback): Cancel, past the bottom of the view, was out of reach of the wheel. An import that works closes the preview and the drawer, and the switch of the site imported takes the keyboard ([When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)).

Whether the code's hostname is already a Custom site's is read from the sites as they are at each render, not once at Preview (My-Prompt-Manager-uml4): the other surface, or Add Site's grant, can add that site while the preview is open. Import Configuration then becomes Replace & Import, the same button, which keeps the keyboard, and the Existing Configuration warning shows. There as the preview opens, the warning is plain content; coming later, it is an alert, read out as it enters, and is scrolled into view (`scrollIntoView({ block: 'nearest' })`), again when a reason shown takes room from the content. No site is replaced that the user was not warned of. A press begun on Import Configuration, the pointer or Space still down as the site is added, does nothing when let go on Replace & Import; the next one does, and a press that made no click (the pointer let go outside, the keyboard gone, a Space pressed while the button waits) counts for nothing. A site added while Chrome asks for the import saves nothing at the grant: its reason, "A custom site for this hostname was added meanwhile. Nothing was saved.", shows as the others do, beside Replace & Import, which then replaces it. The save itself refuses, on what storage holds by then, under the Site settings lock (`changeSiteSettings`), so a site Settings does not show yet is kept too. Add Site, which never replaces a site, says the same words for a site of its hostname added while Chrome asks, beside Add Site, and marks the address, as for a site already added; the current tab's own site, it is noted under the address too, "The current website (…) is already integrated", as the wait ends. The site the import itself saves is never warned of, though Settings can show it before the save answers.

Pick Element follows it too while the Element picker starts (My-Prompt-Manager-hwzy), through `useBusyButton` in `usePickerWindow`: pressed, it shows the spinner in place of its icon before "Picking...", `aria-disabled`, never `disabled` or dimmed, keeping its `bg-card` fill, the busy cursor and no hover change, and keeps the keyboard; a press or Enter does nothing. Started, the picker keeps it on "Picking..." until the page sends the element picked for this pick: the service worker names it by the pick (`ELEMENT_PICKER_RESULT`'s `pickId`), and the element of another pick, of another surface's that replaced it on its tab say, leaves it picking (My-Prompt-Manager-nzbl). A start that fails (Chrome refusing this tab's origin, a page Chrome keeps extensions out of, which asks Chrome nothing, no active tab) holds the busy state until 300 ms after the press, then its error shows as the alert that describes Pick Element, with the idle Pick Element, the keyboard on it. While it starts, Add Site, Cancel and the "Add a custom site" row wait, as its start may ask Chrome for the page's origin (above, My-Prompt-Manager-nzbl); they do not wait while it picks: in the side panel "Picking..." lasts until the user has picked on the page, however long that takes. A pick cancelled on the page (Escape there, or the page left), whose tab closed, or that a pick started on the same tab from another surface replaced, ends it too: the service worker tells the extension's pages (`ELEMENT_PICKER_CANCELLED`, naming the pick), and the page that started that pick makes Pick Element free again, with no error, the element picked before kept (My-Prompt-Manager-nzbl). While another control asks Chrome for a site's permission, Pick Element waits, `aria-disabled` with no spinner, keeping its label. Pick Element, Add Site, Cancel, the "Add a custom site" row and the import preview's Import Configuration or Replace & Import ignore an Enter or a Space held through their wait (`ignoreKeysHeldThroughWait` of `src/utils/keyboard.ts`, on their keydown): kept by the keyboard while they wait, each would take a repeat of the Enter, or the Space let go, as a press once its wait ends, Cancel closing the form and the fields typed with it; a fresh press of either, once the key is let go, presses it. A pick ends with the form it is for: Cancel, the "Add a custom site" row, the site added, an export whose code takes the form's place, or Settings left, while the pick is under way, closes its picker on the page, and a permission granted since starts none, so a form opened again starts afresh, where the element picked was dropped with no word (My-Prompt-Manager-nzbl).

A Prompt card's Share follows it too while its Share code is written to the clipboard (My-Prompt-Manager-zowi), through `useBusyButton`: pressed, it shows the spinner in place of its icon and is named "Sharing <title>...", `aria-disabled`, never `disabled` or dimmed, keeping its `bg-subtle` fill, the busy cursor and no hover change, and keeps the keyboard; a press, Enter or Space does nothing, so the code is written once. It counts its press from the click. A write that works ends the busy state at once, as "Share code copied" shows, the keyboard still on Share: so Share ignores the repeats of an Enter held on it, as Copy does, and a held Enter shares once; a new Enter, once the key is let go, shares again. A Space acts as it is let go, once however long it is held. A write the clipboard refuses holds the busy state until 300 ms after the press, then "Couldn't share Prompt", with "Please try again.", shows with the idle Share, the keyboard on it. A Share code the encoder refuses, a Prompt too large to share (My-Prompt-Manager-lmur), is refused before anything is written: Share is never busy for it, and its Notification shows at once.

Settings' switches follow it too while their own change saves (My-Prompt-Manager-6bvn): the switch of an AI site or a Custom site, through `useBusyButtons` keyed by its hostname, and Debug mode's, through `useBusyButton`. Pressed, by Space, Enter or the pointer, the switch is busy until its change is saved: `aria-disabled`, never `disabled`, at full strength, the spinner in its knob (the accent on the white knob, 7.10:1 in light and 4.92:1 in dark), the busy cursor; it keeps the keyboard and shows the state storage holds until its change is saved. A second press does nothing. An Enter held down toggles it once: kept by the keyboard, the switch would take each repeat of the key as a press once its save has ended, so it ignores the repeats (`ignoreRepeatedEnter` of `src/utils/keyboard.ts`, on its keydown), and a fresh Enter, once the key is let go, toggles it again; Space acts on its keyup, so a held Space toggles it once too. That switch alone waits: the other switches and "Open in" stay free. Changes of the Site settings are applied one at a time under the Site settings lock, each to what the one before stored, so a switch changed meanwhile waits its turn, busy too, and neither change is lost; "Open in" saves a key of its own. A Custom site's menu waits with its switch, its items `disabled`. A change that fails holds its switch busy until 300 ms after the press; then the Notification "Couldn't save the setting" comes with the idle switch, the keyboard on it, where storage has it. A Custom site's Remove makes no switch wait: that site's switch, pressed while Remove saves, waits its turn behind it, then changes nothing; another switch pressed meanwhile waits its turn too, then changes. The switch of a host to grant is busy until Chrome has answered and its grant is read again, a refusal said no sooner than 300 ms after the press. While the page asks Chrome for a site's permission (Add Site, Pick Element's start, the import, or the switch of another Custom site or host to grant turned on; above), the switch of each Custom site and each host to grant that is off waits, as turning it on would ask Chrome too: `aria-disabled` at full strength, with the busy cursor and no spinner, its state kept, and a press neither saves nor asks Chrome (`waiting` of `Switch`, My-Prompt-Manager-nzbl). One that is on stays free. A Space pressed on a switch that waits or is busy is prevented, and its repeats until it is let go (`ignoreKeysHeldThroughWait`): Space presses on its keyup, so one let go after the wait would otherwise turn the switch from a press it refused; a fresh Space toggles it.

Analytics' Clear history dialog follows it too while the usage history is cleared (My-Prompt-Manager-bvm1), through `useBusyButton` in `AnalyticsTab`: Clear History shows the spinner before "Clearing...", `aria-disabled`, never `disabled` or dimmed, keeping its `bg-danger` fill, the busy cursor and no hover change, and keeps the keyboard; a press or Enter does nothing. Its busy name reaches 8px a side into its padding (`-mx-2`), so at 320 px it and Cancel keep their widths: wider, it would widen the button and narrow Cancel, as `flex-1` gives way to a label's width. Cancel waits with it, `aria-disabled` with no spinner, the busy cursor and no hover change; Cancel, Escape and a click of the backdrop, whose cursor is busy too, leave the dialog open. Both were `disabled`, Clear History dimmed, before: Chrome took the keyboard to the document, and a click of the backdrop closed the dialog while the clear ran. A clear that works ends the busy state at once: the dialog closes on the empty Analytics. A clear that fails gets no 300 ms hold either: the dialog closes at once, and the error screen, "Unable to load analytics" with its reason, takes the place of the data. Either way the Analytics content takes the keyboard Clear History had ([When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves), My-Prompt-Manager-dwg7). The failed clear's dialog stayed open under the error before, and came back idle once a later read cleared the error, the keyboard on the document.

In forced colors a busy button's label and border take `GrayText`, as an unavailable one's do ([Forced Colors](#forced-colors)).

```tsx
<button type="button" aria-disabled={busy ? true : undefined} className="... focus-primary aria-disabled:cursor-wait aria-disabled:hover:bg-accent aria-disabled:hover:shadow-lg">
  {busy ? (
    <span className="flex items-center justify-center space-x-2">
      <span aria-hidden="true" className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
      <span>Trying again...</span>
    </span>
  ) : 'Try again'}
</button>
```

#### Unavailable State

A button that cannot act yet but keeps its place in the keyboard's path (the Category sheet's Create while the name is blank, My-Prompt-Manager-bbit) takes `aria-disabled`, never `disabled`, as a busy one does: a screen reader names it unavailable where it stands, and a press does nothing. It looks unavailable through its colors, never through `opacity`: an outline is drawn with its element, so `opacity-45` on Create took the ring of `focus-primary` to 2.26:1 in light and 1.66:1 in dark, under the 3:1 of a focus indicator. A primary button takes `bg-accent-unavailable` and `text-on-accent-unavailable`, the accent and its label at 45% on `bg-card` as opaque colors; another kind of button gets tokens of its own, made the same way from its colors and its surface (see [Adding or changing a token](#adding-or-changing-a-token)). It is flat (no shadow), keeps the default cursor (`cursor-default`), and has no hover or press change. Its focus ring stays whole and at full strength, 3:1 or more against the surface. That 3:1 is the project's own rule on an unavailable control ([Color Contrast](#color-contrast)). For Create it is held twice: `src/theme/__tests__/tokens.test.ts` holds `focus-primary` to `--outline-color-accent`, and that token, `outline-accent`, to 3:1 on `bg-card` among the surfaces of its row in Color Contrast; `tests/e2e/theme/unavailable-buttons.spec.ts` holds Create's ring as drawn, whole and 3:1 or more against the pixels beside it, which it reads back with `focusedAsDrawn` of `tests/e2e/utils/focusRing.ts`. It does not rest on WCAG 1.4.11: its exception for user interface components reads "except for inactive components or where the appearance of the component is determined by the user agent and not modified by the author", and names no part of an inactive component, its focus indicator among them, that stays held to 3:1. Once it can act, it takes its usual classes back, over its 200 ms transition.

A setting that cannot be changed yet follows it too: the switch of a host to grant while a Custom site is kept at that host (My-Prompt-Manager-64ld, `unavailable` of `Switch`, [Toggle Switch](#toggle-switch)). It keeps the state it has, on, the track in `bg-accent-unavailable` and the knob in `text-on-accent-unavailable`, and its `aria-describedby` says why it is unavailable and what the user does to get it back: a control that a screen reader names unavailable with no reason is a dead end.

Busy and unavailable are two states: a busy button has been pressed and waits, at its full colors with the spinner ([Loading State](#loading-state)); an unavailable one waits for the user. The `disabled:opacity-50` of the [Primary Button](#primary-button) is for a `disabled` button, which leaves the keyboard: no ring is ever drawn on it.

In forced colors, which draw every color of an HTML element from the user's palette, the colors that say a button is unavailable are lost: the unavailable Create drew as the available one. There, every `aria-disabled` button, busy or unavailable, takes `GrayText` for its label and border, as Chrome draws a `disabled` one, and a filled one for its edge ([Forced Colors](#forced-colors)).

```tsx
<button
  type="submit"
  aria-disabled={blank ? true : undefined}
  onClick={(event) => { if (blank) { event.preventDefault(); } }}
  className={cn(
    'h-11 px-[22px] rounded-full text-sm font-bold transition-[background-color,color,box-shadow,scale] duration-200 focus-primary',
    blank
      ? 'bg-accent-unavailable text-on-accent-unavailable cursor-default'
      : 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover active:scale-95'
  )}
>
  Create
</button>
```

### Input Fields

A field on a card takes `bg-subtle`; a field placed directly on `bg-app` takes `bg-card`. Both take `border-input` (3:1 on `bg-subtle`, `bg-card` and `bg-app`, not on every surface: under it on `bg-muted` or in an info box, `bg-accent-subtle`, among the surfaces [Color Contrast](#color-contrast) lists), `focus-input` and `placeholder:text-tertiary`. The Library search is the one exception: see Search Input below.

#### Text Input

```tsx
<input
  type="text"
  className="
    w-full px-4 py-3
    border border-input
    rounded-xl
    focus-input
    bg-subtle
    transition-all duration-200
    text-primary
    placeholder:text-tertiary
  "
  placeholder="Enter text..."
/>
```

#### Text Input with Error

```tsx
<input
  className="
    w-full px-4 py-3
    border rounded-xl focus-input
    bg-subtle
    transition-all duration-200
    text-primary
    border-error
  "
/>
{errors.field && (
  <p className="mt-2 text-sm text-danger font-medium">
    {errors.field}
  </p>
)}
```

A screen reader hears the error as it shows, and the field says it holds it. The error is a `role="alert"`, with an `id` from `useId`. While it shows, the field takes `aria-invalid` and an `aria-describedby` set to that `id`, but only for a refusal of the field's own value. A failure that leaves the value valid is an alert that marks nothing. Import's code field is marked for a code it cannot decode or one that names a Platform's host, not for a valid code whose import Chrome then refuses or fails to save: that reason shows in the import preview, beside its button (My-Prompt-Manager-xcyv, see the [Loading State](#loading-state)). The URL of Add a custom site is marked when Chrome refuses its permission too: the URL is the site Chrome refuses, where a configuration code only names one. That reason shows beside Add Site, which has the keyboard, rather than under the URL, and describes both (My-Prompt-Manager-rifi), as the form's own refusals of the URL do, made before Chrome is asked (My-Prompt-Manager-nzbl); a site that cannot be saved marks nothing, its reason beside Add Site too (My-Prompt-Manager-0qbx), and neither does an element picked on another site's page (My-Prompt-Manager-79c8), see the [Loading State](#loading-state). A screen reader reads an alert out as it enters the page, not when the same text stays in place. So each refusal puts a new element in the page: keyed on a count of refusals, or cleared before each attempt. The URL of Add a custom site does this (My-Prompt-Manager-v4yo), and so do Import's configuration code (My-Prompt-Manager-b5qn), the Prompt editor's reasons, above its fields (My-Prompt-Manager-705w) and under its Title and Content, and a Category's name, in its sheet and in the editor's new Category row (My-Prompt-Manager-tsvu). A key held is one refusal, not one per repeat: where the refusal is made, `ignoreHeldEnter` stops the Enter still held until it is let go, and a repeated Cmd/Ctrl+S saves nothing. A refusal that comes later than the press, as a name already taken does in the editor's new Category row once its create has failed, needs it at the press (My-Prompt-Manager-2vqm): the row is live again under the key, and an Enter the user has pressed in the Content meanwhile keeps its line breaks. So does a press that opens a field or another button under the key (My-Prompt-Manager-2vqm): "New category", whose row was refused as it opened, "Category name is required"; what opens the editor, whose title saved it at once, "Content is required" or "No changes to save"; Import in Settings, which opened a file chooser at each repeat; and Preview Configuration and the preview's Cancel and Close, which opened and closed the preview in turn. Add Site and the import preview's button ignore every repeat themselves (`ignoreKeysHeldThroughWait`). An error about a button rather than a field, such as Pick Element's, is an alert that describes the button (`aria-describedby`), with no `aria-invalid`: a button takes no entry, and ARIA 1.2 deprecates `aria-invalid` on one. Information about a field, which says nothing against what it holds, is never this alert. It is a `role="status"` with `aria-live="polite"`, read when the screen reader is idle, in the accent colors (`bg-accent-subtle border-accent`, its text `text-accent`), and the field takes neither `aria-invalid` nor `aria-describedby`. Import's code field says so when an export could not copy its code to the clipboard and left it there.

#### Textarea

```tsx
<textarea
  rows={8}
  className="
    w-full px-4 py-3
    border border-input
    rounded-xl
    focus-input
    resize-none
    bg-subtle
    transition-all duration-200
    text-primary
    placeholder:text-tertiary
  "
  placeholder="Enter your prompt content..."
/>
```

#### Select Dropdown

```tsx
<div className="relative">
  <select className="
    w-full px-4 py-3 pr-10
    border border-input
    rounded-xl
    focus-input
    bg-subtle
    transition-all duration-200
    font-medium
    appearance-none
    cursor-pointer
    text-primary
  ">
    <option>Option 1</option>
  </select>
  <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
    <svg className="w-4 h-4 text-tertiary">
      {/* Chevron down icon */}
    </svg>
  </div>
</div>
```

#### Search Input

The Library search (`src/components/SearchBar.tsx`, Atelier 1C) is a pill on `bg-app`: `bg-card`, 44px high. Its row, the pill then the New button, keeps 16px from each side of the panel. It holds a magnifier, the field, and one thing at its end: the badge of its shortcut while the field is empty (`⌘K`, `Ctrl K` off Apple devices, `aria-hidden`; the field carries `aria-keyshortcuts`), or a round button that clears it once filled.

```tsx
<div className="
  flex items-center gap-2.5 h-11 pl-3.5 pr-2
  rounded-full bg-card
  border-[1.5px] border-default shadow-xs
  transition-search
  has-[input:focus]:border-focus has-[input:focus]:shadow-search-focus
">
  <svg className="h-[17px] w-[17px] flex-none text-tertiary" aria-hidden="true">{/* Magnifier */}</svg>
  <input
    type="search"
    aria-label="Search prompts"
    className="flex-1 min-w-0 h-full p-0 bg-transparent border-0 outline-none text-[14.5px] text-primary placeholder:text-tertiary"
    placeholder="Search your prompts"
  />
  {/* Empty */}
  <span aria-hidden="true" className="h-6 px-2 rounded-full bg-subtle text-tertiary text-[11.5px] font-semibold">⌘K</span>
  {/* Filled */}
  <button aria-label="Clear search" className="h-7 w-7 rounded-full bg-accent-subtle text-accent animate-clear-pop focus-interactive" />
</div>
```

- **Focus** shows on the pill, not on the field: the border turns `border-focus` and the pill takes `shadow-search-focus`, a 4px halo of the accent at 12% (`--shadow-tint-accent`, lighter violet in dark). The two stand for the outline of the field, so neither may be removed. In forced colors, which drop the halo and force the border's color, the pill draws a 2px outline in `Highlight` in their place (`forced-colors:has-[input:focus]:outline-2 forced-colors:has-[input:focus]:outline-[Highlight]`, [Forced Colors](#forced-colors)).
- **Exception to `border-input`:** at rest the pill takes `border-default`, 1.09:1 on `bg-app`, as the mockup draws it. The field is found by its magnifier and its placeholder (`text-tertiary`, 5.3:1 on `bg-card`), not by its border. Other fields keep `border-input`.
- **Escape** in the field clears it when filled and keeps the keyboard there; in an empty field it lets go of the keyboard. Either way the field keeps it from the window, where the Notification closes on Escape: a Notification showing stays, its Undo with it, and the next Escape closes it (My-Prompt-Manager-rwsc, [Notification](#notification)). In an empty field its default is not prevented, so the browser still closes the popup. Held, its repeats reach nothing until the key is let go (`ignoreHeldEscape`, My-Prompt-Manager-yvip): in a filled field they would find it emptied and let go of the keyboard, and from there reach the window.
- **New** ends the row of the pill, 8px after it (`src/components/NewPromptButton.tsx`): a round button as high as the pill, `size-11 rounded-full bg-accent hover:bg-accent-hover text-on-accent shadow-sm focus-primary`, a 20px plus, named "Add new prompt". It is the main action of the Library and opens the editor on a new Prompt. It is not in the Section header, where it sat against the close button of the side panel and broke the title onto two lines. The keyboard reaches the field, then New, then the Library filter. The `role="search"` landmark ("Search prompts") wraps the pill alone: New creates a Prompt, so it stays outside it, and the Library filter is a `radiogroup` with its own name.

#### Search results

While a search runs, the list has a heading: `Results`, or the name of the active Library filter when it is not All, with the number found at its end. That number is the one `role="status"` of the search; the count in the header is not announced meanwhile.

The first match of the search is marked in the title and in the preview of each card: `<mark className="bg-highlight text-primary rounded-[4px]">`, cut by `highlightMatch` (`src/utils/textHighlight.ts`).

A search that finds nothing shows `SearchEmptyState`: a dashed block (`rounded-[18px] border-[1.5px] border-dashed border-strong`) saying `Nothing called “…” yet`, with **Create it** (`bg-accent`, opens the editor titled with the search, in the Category of the active filter if it is one) and, under a filter other than All, **Search all prompts**.

### Empty States

A Section with nothing to list shows an empty state (Atelier 1C 5a to 5f) in place of its content. Its Section header and the tab bar stay. The conditions are the pure selectors of `src/utils/emptyStates.ts`:

| Section | Empty when | Component |
|---|---|---|
| Library | it holds no Prompt (`isLibraryEmpty`); the search, its New button and the Library filter are not offered: "Write your first prompt" is the one way to add a Prompt | `emptyStates/LibraryEmpty` |
| Categories | the Default Category is the only one (`isCategoriesEmpty`); the Eyebrow reads "Organize" | `emptyStates/CategoriesEmpty` |
| Analytics | no Insertion in the period counted (`isStatsEmpty`), whatever the Library holds | `analytics/StatsEmpty` |

`EmptyState` is the base of the first two: an illustration drawn in HTML and CSS (`aria-hidden`), an `h2` (`text-[21px] font-extrabold tracking-[-0.03em]`), a line of explanation (`text-[13.5px] leading-normal text-secondary`, 300px at most), then the actions, centered in the room the header leaves. One main action per screen, `EMPTY_PRIMARY_BUTTON` (`bg-accent`, a 46px pill); a secondary one is `EMPTY_SECONDARY_BUTTON` (`bg-card border-[1.5px] border-strong`, a 40px pill). Under 560px of height (the popup), `short:` tightens the gaps and scales the illustration so the state fits without scrolling.

The empty Categories also offers four starter Categories as 32px pills (`bg-card border-[1.5px] border-default`, a dot of the Category's color), each labelled "Create category Work" for a screen reader; their colors come from the Category palette.

The empty Analytics keeps the shape of the page as ghosts: the hero with a `text-on-inverse-dim` 0 over seven `border-dashed border-inverse-ghost` pills, a `bg-card` card that says how the page fills in, with the one action, and Top platform and Top category as `border-dashed border-ghost` tiles saying "No data yet". Tidy up stays below, since it counts Prompts, not Insertions. The full-page view keeps its own rendering.

### Cards

Cards are opaque `bg-card` with a `border-default` border, floating on `bg-app`. Dividers inside a card take `border-divider` (`divide-y divide-divider`).

#### Prompt Card

```tsx
<article className="
  bg-card
  border border-default
  rounded-2xl p-4
  shadow-sm hover:shadow-md
  transition-shadow duration-200
  relative group
">
  {/* Card content */}
</article>
```

The footer holds the Category, the Variables and the use count, then Copy and Share. The three wrap onto a second line rather than collide: the Category counts 6rem when the line breaks, then grows into the room left, never past its name, and the use count keeps to the right end of its line, beside Copy. A card keeps one line while its Category can show 6rem beside the rest; at 320px most cards with Variables take two:

```tsx
<div className="mt-3 flex items-center gap-2">
  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
    <span className="flex min-w-0 max-w-max grow basis-24">
      <CategoryBadge category={category} className="min-w-0" />
    </span>
    <span className="max-w-full truncate rounded-full px-2.5 py-1 text-xs font-semibold bg-subtle text-secondary">2 variables</span>
    <span className="ml-auto max-w-full truncate text-xs text-tertiary">Never used</span>
  </div>
  {/* Copy and Share, h-10 w-10 */}
</div>
```

`truncate` draws its ellipsis only in a block container: on a flex or inline-flex box it clips the text mid-letter with none, so a chip that may be cut is an `inline-block`, or a plain span in a flex row, which the row lays out as a block (an `inline-flex` one stays a flex box there).

While a read or a write of the Library runs (an Undo's, a review's, a Prompt's deletion, a Category created from the editor), the cards stay, the same elements, with the count in the header, and what it brings shows in the commit it lands in (My-Prompt-Manager-21d9): a card's control keeps the keyboard while it runs, and an editor opened from a card's Edit gives it back to that Edit as it closes. What it brings can take a card out of the list, a Prompt moved out of the active Library filter, as the Undo of a deleted Category's read takes its Prompts back out of Uncategorized: the card's control with the keyboard leaves with it, and the active Library filter's pill takes the keyboard in the commit that removes it (see [When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)). The Library's loading state, the spinner over "Loading your prompts..." in a `role="status"` (`LibraryView`), shows in place of the cards only while there is no Prompt to show: before the Library's first read lands, its Prompts and its Categories both (no card shows before the Categories it names, nor the Library filter without their pills), while an empty Library is read again, and while the deletion of its last Prompt is written. New stays `disabled` while a read or write runs ([Chosen Pill](#chosen-pill)), and the empty Library shows only once none runs.

#### Form Card

A form (Add and Edit Prompt) is one card on `bg-app`: its sections are split by `border-divider`, its fields take `bg-subtle`. The button bar below it stays on `bg-app`, with a line only while fields remain below (`scroll-edge-bottom`):

```tsx
<div className="flex-1 overflow-auto p-4" data-scroll-container>
  <form className="bg-card border border-default rounded-2xl shadow-sm overflow-hidden divide-y divide-divider">
    <div className="p-5">{/* Label and field */}</div>
    <div className="p-5">{/* Label and field */}</div>
  </form>
</div>
<div className="shrink-0 p-6 bg-app border-t border-transparent scroll-edge-bottom">
  {/* Cancel and Save */}
</div>
```

#### List Card

A list of items (the Categories) is one card on `bg-app`: its title and rows are split by `border-divider`, and a row hovers to `bg-muted` while it can be acted on. A row being edited in place stays on the card, with `bg-subtle` fields. The card can hold the keyboard while a row it waits for comes back (Undo, see [When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)): `tabIndex={-1}` keeps it out of the Tab order, and it draws the accent ring outside the card:

```tsx
<section ref={listRef} tabIndex={-1} aria-labelledby={titleId} className="bg-card border border-default rounded-2xl shadow-sm overflow-hidden divide-y divide-divider focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
  <h3 id={titleId} className="p-5 text-sm font-bold text-primary">Your Categories</h3>
  {items.map(item => (
    <div key={item.id} className="p-5 transition-colors duration-200 hover:bg-muted">{/* Item */}</div>
  ))}
</section>
```

A row that is itself the control (a Category's row, a button that opens the Category sheet) draws its focus ring inside itself, and its last row rounds its bottom corners to the card's inner radius: see [Settings Group](#settings-group).

A color swatch is user data: it keeps its own color. In a picker, the chosen swatch takes an accent ring with a gap in the card's color (`ring-2 ring-accent ring-offset-2 ring-offset-(--background-color-card)`).

#### Settings Group

Settings is a column of Settings groups (`src/components/settings/SettingsGroup.tsx`), 18px apart inside a 16px margin. A group is a label over one card; the card holds one row per setting (`SettingsRow.tsx`), with a `border-divider` line between rows and none above the first:

```tsx
<section aria-labelledby={labelId} className="flex flex-col gap-2">
  <h2 id={labelId} className="pl-1 text-[12.5px] font-bold text-secondary">Appearance</h2>
  <div className="bg-card border border-default rounded-group overflow-hidden divide-y divide-(--border-color-divider)">
    {/* A row: label at the left (text-sm font-semibold text-primary, an optional
        text-[11.5px] text-tertiary detail under it), control at the right */}
    <div className="py-2.5 pr-2.5 pl-3.5">…</div>
  </div>
</section>
```

A row's action is a small secondary pill (`ROW_BUTTON_CLASSES` in `src/components/settings/rowStyles.ts`, 34px high, as tall as a segmented control). A destructive action keeps its confirmation inside its row.

A row that is itself the control, a link or a button that fills it (Help's links, "Add a custom site"), draws its focus ring inside itself (My-Prompt-Manager-y2ml): the card clips what lies past its edges, so a ring drawn outside the row is cut on its left and right. `ROW_CONTROL_FOCUS_CLASSES`, in the same file, gives it a 2px `outline-accent` on `:focus-visible`, 3px in from the row's box (`-outline-offset-5`), so `bg-card` lies on both sides of the ring, 2px or more of it between the ring and the divider under the row whatever fraction of a pixel the row starts at: in dark the dividers and the card's border are under 3:1 against the ring (`border-divider` 2.86:1, `border-default` 2.64:1), where `bg-card` is 3.32:1. The first row's top corners and the last row's bottom corners round as the inside of the card does, `rounded-group` less its 1px border, so the card's corners do not cut the ring. The rows of Your Categories that open the Category sheet draw the same ring, `ROW_CONTROL_RING_CLASSES` (the ring of `ROW_CONTROL_FOCUS_CLASSES` without its corners, My-Prompt-Manager-znxp). A row rounds only the corners it shares with its card, to that card's inner radius (its radius less its 1px border): in Your Categories the last row's bottom corners, `rounded-2xl` less 1px, 15px (`last:rounded-b-[calc(var(--radius-2xl)-1px)]`), where `rounded-group`'s 19px left a hairline of `bg-card` between the row's hover fill and the card's corners; the card's top corners are its title's, so the first Category row stays square.

#### Analytics cards

The Analytics tab and the full-page Analytics view (`src/analytics.html`) are one design (Atelier 1C). The mockups draw the tab only; the full-page view extends it to a page and adds no pattern of its own. Both are built from the same components in `src/components/analytics/`:

| Piece | Classes | Component |
|---|---|---|
| Hero | `bg-inverse rounded-hero shadow-hero`, the total in `text-on-inverse-strong`, weekday pill bars | `StatsHero` (`wide` in the full-page view: from `md` up the total at the left, 64px, and taller bars at the right) |
| Stat card | `p-3.5 rounded-group bg-card border border-default animate-card-rise` | `StatCard` |
| Ranked rows | a `w-7 h-7 rounded-full` rank round (`bg-accent-selected` for the first, `bg-subtle` after), the label over a `h-1.5 rounded-full bg-accent-subtle` track with a `bg-accent animate-rank-fill` bar, the count in `text-secondary` | `RankRowContent` in `RankedRows.tsx`, used by `MostUsedCard` and by the Platforms and Categories cards (`RankedRows`) |
| Tidy up | `bg-callout border-[1.5px] border-warning rounded-group`, Review as a `bg-card text-warning rounded-full` pill | `TidyUpCard` |
| Chart card | the stat card's surface, a `text-sm font-extrabold` title, a `text-xs text-secondary` line that says what the chart shows, then the chart | `ChartCard` in `AnalyticsDashboard.tsx` |
| Chart tooltip | `px-3 py-1.5 rounded-full bg-inverse text-on-inverse-strong text-[11.5px] font-bold`, the label in `text-on-inverse` | `ChartTooltip` |

A row is a button only where pressing it does something: Most used rows open their Prompt in the tab, and are plain rows (`readOnly`) in the full-page view, which has no editor. The count a bar draws is always in the text too: a row carries an `sr-only` "4 uses", and each chart is a `role="img"` whose `aria-label` gives its counts or its total and busiest entry.

The full-page view keeps its content to a 1100px column (`lg:px-[max(2rem,calc(50vw-550px))]` on the header and on the scroll container). Under `lg` it is one column in the tab's order; from `lg` up Most used sits at the left of Top platform, Top category and Tidy up, and from `md` up the last four cards pair up. Cards are 10px apart (`mt-2.5`, `gap-x-2.5`).

<!-- What's new tiles (My-Prompt-Manager-d1g.6) -->
#### What's new tiles

The tiles of the What's new sheet (Atelier 1C 'Whats new'), in a `grid grid-cols-2 gap-2`, drawn by `src/components/whatsNew/`:

| Piece | Classes |
|---|---|
| Tile | `flex flex-col gap-2 p-[13px] rounded-tile bg-subtle text-left animate-tile-rise`, its delay `MOTION.tileDelay + position × MOTION.tileStagger` (180ms, 250ms, 320ms…) |
| Feature tile that opens something | a `<button>`, plus `transition-tile hover:bg-accent-selected active:scale-[.97] focus-primary` |
| Hero | full width (`col-span-2`): the example in `text-sm leading-[1.7] text-primary`, each Variable a `px-[9px] py-px rounded-full bg-accent-selected text-accent font-bold` pill that turns `group-hover:bg-card` on the hovered hero (which takes `bg-accent-selected` too); then a `flex flex-col gap-0.5` column of the title `text-[15px] font-bold` and the description `text-[12.5px] leading-[1.4] text-secondary`, 2px apart |
| Feature icon square | `min-w-8 h-8 px-1 rounded-tile-icon bg-card text-accent shadow-tile-icon`, a 17px glyph; the title `text-[13.5px] leading-[1.2] font-bold`, the description `text-xs leading-[1.4] text-secondary`. The `search` icon is a ⌘K key chip inside the square: `h-5 px-1 rounded-md bg-subtle border border-strong text-primary text-[11px] font-bold` |
| Fixed pill (Critical fix) | `px-2 py-0.5 rounded-full bg-success-subtle text-success text-[11px] font-bold`, in place of the icon square |

Their tokens: `--radius-tile` (18px), `--radius-tile-icon` (11px), `--shadow-tile-icon` (`0 4px 10px -6px`, on `--shadow-tint-40`), `--animate-tile-rise` (the `card-rise` keyframes over 550ms on `--ease-rise`), and the `transition-tile` utility of `popup.css` (scale 300ms on the spring, fill 200ms). Under reduced motion the tiles rise together, near instant. A plain tile (a Feature without destination, a Critical fix) has no hover and no press: it does nothing.

A screen reader hears the grid as a list. A Feature tile that opens something is named by its title then its description (`aria-labelledby`); the hero's example sentence is its description (`aria-describedby`), each Variable read as a word. A Critical fix is read "Fixed: {title}", the colon an `sr-only` span after the pill.
<!-- end What's new tiles -->

### Badges & Pills

#### Category Badge

Category colors are user data, not tokens: use the component, which derives the chip colors of both modes from the Category's color (`getCategoryChipColors` in `src/theme/categoryChip.ts`: the rule of `getSoftBadgeColors`, or the grey chip of a Category with no color, see [Category Colors](#category-colors)):

```tsx
<CategoryBadge category={category} />
```

The soft badge is an `inline-block` with `max-w-full truncate`: a name longer than its room ends in an ellipsis, and its `title` gives it whole.

#### Status Badge

```tsx
<span className="
  inline-flex items-center
  px-2 py-1
  rounded-full
  text-xs font-medium
  bg-success-subtle
  text-success
">
  Active
</span>
```

#### Chosen Pill

One item chosen among several (Library filter pill, active Section):

```tsx
<button className={`
  px-3 py-1.5 rounded-full border text-sm
  ${chosen
    ? 'bg-accent-selected border-accent text-accent-strong font-semibold'
    : 'bg-card border-default text-secondary hover:bg-muted'
  }
`}>
  Pinned
</button>
```

Forced colors force the chosen item's fill and border as the others', so it adds `CHOSEN_FORCED_COLORS_MARK` (`src/theme/forcedColors.ts`), a bar in `Highlight` under its label drawn there alone, with how far in from its sides the bar starts (see [Forced Colors](#forced-colors)).

The Library filter's pills (`LibraryFilterBar`), and the x that clears a review filter, are never disabled nor dimmed, not while the Library is read nor while it is written (My-Prompt-Manager-xhtx). A pill can have the keyboard meanwhile: the review filter's takes it as Review leaves with Analytics, while the read Review starts runs, and the active one as the editor's way back, while the deletion it made is written. When the write empties the pill's Category, the pill leaves and All takes the keyboard (see [When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)). Chrome takes the keyboard from a `disabled` button, and `opacity-50` would draw its ring under 3:1. A press then only changes the Library filter, which no read or write uses. New, beside them, stays `disabled` while the Library is read or written.

#### Segmented Control

A choice among two or three options (the theme, popup or side panel): `src/components/settings/SegmentedControl.tsx`. A 186×34px `bg-subtle` track holds the options; a `bg-card` puck slides under the chosen one with the spring (`duration-(--duration-spring) ease-spring`). The puck carries a 1.5px `border-input` outline: card on subtle is about 1.1:1 in both modes, so the outline is what gives the chosen option 3:1 (WCAG 1.4.11). Labels are `text-[12.5px] font-bold`, `text-primary` when chosen, `text-tertiary` otherwise. It is a radio group, with the keyboard of `useRadioGroup`:

```tsx
<SegmentedControl options={THEME_OPTIONS} value={theme} onChange={setTheme} labelledBy={themeLabelId} />
```

### Modals & Dialogs

#### Modal Container

```tsx
<div className="
  fixed inset-0 z-50
  flex items-center justify-center p-3
">
  {/* Backdrop: the only translucent surface */}
  <div
    className="
      absolute inset-0
      bg-backdrop backdrop-blur-sm
      transition-opacity
    "
    onClick={onClose}
  />

  {/* Modal Panel: opaque */}
  <div className="
    relative
    bg-card
    rounded-xl p-3
    shadow-2xl
    transform transition-all
    max-w-xs w-full mx-2
    border border-default
  ">
    {/* Modal content */}
  </div>
</div>
```

The confirmation dialogs' panels carry that border, light and dark, outside forced colors too: `ConfirmDialog`, `StorageWarning`, and Analytics' Clear history dialog (`AnalyticsTab`, `bg-card border border-default rounded-xl p-6 max-w-sm mx-4 shadow-2xl`), which had none until the owner's decision of 2026-12-17 (My-Prompt-Manager-dwg7). `border-default` is a quiet edge, not a boundary a user must see: 1.22:1 on `bg-card` in light (#ECE6F5 on #FFFFFF) and 1.26:1 in dark (#352C4C on #231C34), so the backdrop and the shadow set the panel apart. In forced colors the border is drawn in `CanvasText`, and the Clear history panel keeps its own edge as well (`FILL_EDGE_FORCED_COLORS`, [Forced Colors](#forced-colors)).

#### Confirm Dialog

```tsx
<div className="flex items-start">
  {/* Icon */}
  <div className="
    shrink-0 flex items-center justify-center
    h-8 w-8
    rounded-full
    bg-danger-subtle
  ">
    <svg className="w-6 h-6 text-danger">{/* Icon */}</svg>
  </div>

  {/* Content */}
  <div className="ml-3 flex-1">
    <h3 className="text-sm leading-5 font-bold text-primary">
      Delete Prompt
    </h3>
    <p className="mt-1 text-xs text-secondary leading-tight">
      Are you sure? This action cannot be undone.
    </p>
  </div>
</div>

{/* Actions */}
<div className="mt-3 flex flex-row-reverse gap-2">
  <button className="bg-danger hover:bg-danger-hover text-on-accent focus-danger ...">Delete</button>
  <button className="border border-strong bg-card hover:bg-muted text-secondary focus-secondary ...">Cancel</button>
</div>
```

### Toggle Switch

`src/components/settings/Switch.tsx`: a 42×24px track, `bg-accent` when on and filled with the field-outline token when off (`border-input`, 3:1 on the `bg-card` of the Settings card every switch sits on, and on `bg-app` and `bg-subtle`, not on every surface: [Color Contrast](#color-contrast) lists where it falls under; Atelier 1C's paler `#DCD4EA` is 1.4:1, so it is not used). The 18px knob is white in both modes (`text-on-accent`), with `shadow-knob`, and slides 18px with the spring. In forced colors, which force both fills away, it draws its track's edge in `ButtonText`, its track in `Highlight` when on, and its knob in `ButtonText` off and `HighlightText` on. A switch waits for its own change (`busy`, My-Prompt-Manager-6bvn): Settings makes busy the switch of an AI site or a Custom site, and Debug mode's, while that switch's change saves, a host to grant's, or that of a Custom site's access taken back, while Chrome answers its change, and no other; the Notifications switch saves at once and never waits. The switch of a Custom site or a host to grant that is off also waits, with `waiting`, while the page asks Chrome for a site's permission, as turning it on would ask Chrome too (My-Prompt-Manager-nzbl): all that busy is but the spinner, which shows a switch's own change only. An on switch that something else needs on is `unavailable` (the switch of a host to grant while a Custom site is kept at the host, My-Prompt-Manager-64ld, and no other), the [Unavailable State](#unavailable-state): `aria-disabled`, never `disabled`, `bg-accent-unavailable` with its knob in `text-on-accent-unavailable`, no opacity, the default cursor, a press doing nothing; an off switch has no unavailable colors. Busy, it follows the [Loading State](#loading-state): `aria-disabled`, never `disabled`, it keeps the keyboard and its colors at full strength, shows a spinner in its knob and the busy cursor, and a press does nothing. An Enter held down toggles it once, its repeats ignored; a Space pressed while it waits or is busy toggles nothing, on its keyup either. In forced colors a busy or unavailable switch's edge, its track on and its knob off are `GrayText`, and its knob on is `Canvas` ([Forced Colors](#forced-colors)). A switch is named by its row's label through `aria-labelledby`:

```tsx
<Switch checked={enabled} onChange={setEnabled} labelledBy={labelId} />
```

**A host to grant** (`src/components/settings/HostGrantSwitches.tsx`, My-Prompt-Manager-1c88 and
My-Prompt-Manager-j74b). Under the Microsoft Copilot row, after a `border-divider` line and the heading
"Allow in Chrome" (`text-[11.5px] font-semibold text-tertiary`, which names the list), one line per host
the manifest does not list (copilot.com, copilot.cloud.microsoft), indented with the row's label
(`ml-[42px]`): the host (`text-[12.5px] font-semibold text-primary`, breaking anywhere rather than
overflowing a 320px side panel), the account it serves under it (`text-[11.5px] text-tertiary`), and a
Switch at the right, under the row's. The switch is named by its host (`labelledBy`) and described by
the account and what follows (`describedBy`). It shows the grant Chrome holds, never what was asked: on
asks Chrome in the click itself, off gives the grant back, and it follows a grant changed in
chrome://extensions or Chrome's site access menu. While Chrome answers its change it is
busy, never `disabled`, so the keyboard stays on it, and a press asks nothing more; while another control
of the page asks Chrome for a site's permission, the other host's switch included, it waits if it is off
([Loading State](#loading-state)). Turned off, it asks Chrome nothing and never waits. What the user's change came to, when it
is not what they asked, is said in the line's `role="status"`, in the document from the start: a
refusal in `text-secondary` ("You didn't allow it in Chrome. Turn it on to ask again."), a request
Chrome refused or a grant Chrome kept in `text-danger`; it goes once Chrome holds something else for the
host. A Custom site the user kept at the host decides there and runs on the same grant, so while it is
kept, its own switch on or off, the host's switch stays on, unavailable
([Unavailable State](#unavailable-state)), and one info line, the accent family's
(`bg-accent-subtle border-accent text-accent-strong`, with the info glyph), says why and what frees it:
"Your custom site copilot.com uses this access, and its own switch decides there. To turn this switch off,
first remove that site from the list below." (My-Prompt-Manager-64ld). True with that site on or off: with
it off and Microsoft Copilot on, the line is what explains that nothing runs there. The site removed, from any window, the switch is free at once, still
on. It never says on where Chrome holds no grant: with the grant taken away in Chrome, it is off and free,
and the line says "Your custom site copilot.com needs this access to work. Turn this switch on to allow
it." The lines show once Chrome has been read, so a granted switch never slides on as Settings opens.

**A Custom site's access taken back in Chrome** (`CustomSiteRow` of `src/components/settings/CustomSitesList.tsx`,
My-Prompt-Manager-tr4z) shows under the site's own row as a host to grant does, with the same component
(`GrantSwitches`): the line, "Allow in Chrome", the address, its switch, off, and the info line "Access to
notes.example.com is off in Chrome, so the extension can't work there. Turn this switch on to allow it." The
address is the site's hostname, or, for a site that holds `https` and `http` and lost one of them, the one
lost (`https://notes.example.com`). The site's own switch stays on, as the user left it, and is described by
the first sentence; the other one is named "Allow in Chrome notes.example.com", as a site can have its
hostname for a name. Shown only while the site is on and Chrome was read: never for a site that is off, nor
when the read fails. Allowed, it all goes, and the row is as before.

### Notification

A Notification (Atelier 1C) is a 40px pill at the top of the popup or side panel, centered (in the
side panel a wide one moves left, off the close button: below; over the Prompt editor, under its bar,
and over a Section whose header has no room for it clear of its controls, under that header: it lies
over no control, below), on `bg-inverse` in both modes
(`#1D1530` in light, `#4A3D6B` in dark). Only one shows at a time: a new one replaces it. A
confirmation (success, info) has a violet check round (`bg-inverse-mark`) and leaves after 2.7s (the
exit of the Welcome, below, after 6s); a failure (error, warning) has a red !
round (`bg-inverse-alert`), is a `role="alert"`, and leaves after 6s. There is no close button and no
progress bar: Escape closes it, from the commit that shows it (a `useLayoutEffect` of `ToastContainer`),
so an Escape pressed as it lands, before React runs that commit's passive effects, is not lost
(My-Prompt-Manager-qu0d). One Escape closes one layer (My-Prompt-Manager-lvsq): the Notification hears
only an Escape that no layer under the keyboard has kept. A dialog or sheet (`useModalFocus`: a Category
sheet, What's new, a confirmation, the storage warning, Analytics' Clear history, the import's preview)
keeps an Escape from inside it: the dialog closes alone, or does nothing while it waits
([Loading State](#loading-state): a Category sheet creating, saving or deleting, Analytics' Clear history
while it clears, the import's preview while it imports), and the Notification stays, its Undo with it.
Held, the Escape's repeats reach nothing until the key is let go, as those of Escape on Undo: from the
control the dialog gives the keyboard back to, they would close the Notification, or, in the editor, ask
"Discard changes?" again or close it. Outside any dialog, four parts keep their own Escape, its repeats
held back until the key is let go:

- the Prompt editor (My-Prompt-Manager-yvip), whose Escape asks "Discard changes?", which then stays open
  with the keyboard on Keep editing, or closes the editor, the keyboard back on the control that opened
  it, or does nothing while the editor saves;
- the editor's new Category row (My-Prompt-Manager-oaa2), whose Escape closes the row, or does nothing
  while the row creates its Category or the editor saves;
- the search field, whose Escape clears it when filled and leaves it the keyboard
  (My-Prompt-Manager-yvip), and lets go of the keyboard when empty (My-Prompt-Manager-rwsc,
  [Search Input](#search-input));
- an open menu (`useDropdownClose`: a custom site's ⋯ menu), whose Escape closes it, the keyboard back on
  its button (My-Prompt-Manager-rwsc).

The Notification closes on the next Escape that none of these keeps: once a dialog has closed over the
editor, the keyboard is back in the editor, whose own Escape comes first. A dialog and each of these parts
also prevent the default of the Escape they keep, so the popup stays open, the Notification and its Undo
with it; the empty search field alone does not, and the browser closes the popup. Escape on Undo itself
is the Notification's, from outside the dialog under it, which closes with it (see
[When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)).
Its time stops while the pointer or the focus is on it, so its action (the 6s Undo of a deleted
Category) can be reached and read; it runs out the rest once neither is. Pressed, Undo leaves with its
Notification at once, and the keyboard it had goes to the landing of the screen on display, in the
same commit (see [When the control with the keyboard leaves](#when-the-control-with-the-keyboard-leaves)).
Escape on Undo closes the Notification, Undo with it, and the Category stays deleted: the keyboard goes
to the same landing in the same commit, which waits for no row, and an Escape held there reaches
nothing until it is let go (My-Prompt-Manager-3k82). Except over a storage warning that Escape closes,
not while its data clears: the warning hears the Escape first and gives the keyboard straight back
to the control that opened it, the editor's Save for one, before the Notification reads where the
keyboard was, so nothing else moves it and the repeats of an Escape held reach that control, where
the editor can ask "Discard changes?".
The Notification shows above a Category sheet and the storage warning, which keep Tab inside, so Undo
is reached there with the pointer: pressed, it gives the keyboard back into the sheet or warning, to
its control that had it before Undo, else to the one it opens on (a Category sheet's name). An Enter
held on Undo presses it once: its repeats press nothing until it is let go.
App asks it (My-Prompt-Manager-zqfe); `ToastContainer` itself moves the keyboard only for `focusAction`,
for the `landing` a `NotificationSlot` names, the Welcome's primary button (On the Welcome, below), and
for a Notification shown anew elsewhere with the keyboard on its action, whose new pill's action takes
the keyboard back (a resize across 360px, a Section change; My-Prompt-Manager-og9g, below).
Settings has one switch for all of them.

**A Notification lies over no control** (My-Prompt-Manager-apyz): while it shows, every control of the
screen takes a press of the pointer, as with no Notification. Where it sits follows from that:

- **Over a Section** (the Library, Categories, Settings, Analytics) it floats at the top, in the band of
  the Section's header, over the header's text, none of it a control: in the Library the logo, the
  title "My Prompt Manager" and the Prompt count; in Categories, Settings and Analytics the Eyebrow (the
  number of Categories, the version, the period) and the Section's title, which the selected tab names
  again. It keeps clear of the controls at the header's end, the side panel's close button (below).
  That holds in the popup, and in a side panel 360px wide or more over the Library, Categories and
  Settings. Where the header's band cannot hold the pill clear of its controls, the Section makes room
  for it under its header instead, as below (My-Prompt-Manager-dmoc): the Analytics tab in the side
  panel, whose header holds Full Dashboard beside the close button (a wide floating pill lay over 1,180
  of its 1,224 pixels at 320px, 1,162 at 360 and 400px), and every Section in a side panel under 360px,
  where the Notification, laid out whole (below), grows a line at a time past the header's band onto
  the controls below it: Settings scrolled 120px, its radios of Appearance and Open in (a four-line
  "Category deleted" over the whole of Popup), scrolled 240px its sort select, and at 340px the Library's
  search field (a five-line "Prompt copied" over 2,400 of its 6,720 pixels; at 320 and 330px the title
  wraps and the header is taller).
- **Over a screen whose header leaves no room clear of its controls**, the screen makes room for it under
  its header, in its own layout (`NotificationSlot`, `src/components/NotificationSlot.tsx`, with
  `inFlow` of `ToastContainer`), and gives way below it, so it lies over nothing: the Welcome (below),
  the Prompt editor, whose bar holds Cancel at the left, its heading in the middle and Save at the right,
  and the Sections above. A floating pill covered the editor's heading, and Cancel and Save as its text
  grew: "Category created" with a name of 28 characters covered Cancel's centre at 320 and 360px and in
  the popup, and Save's in the popup, so a press on Cancel reached the pill.
- **On a screen with no control in its band** (Error Loading Data) it floats centered (`centered`).

A Section's room (`notification` of `SectionHeader`, and of `ViewHeader` for the Library;
My-Prompt-Manager-dmoc) is under the Section header: the header's own 8px and 4px more above the pill,
8px under it, where the line drawn once the content scrolls (`scroll-edge-top`) comes, then the
content's own room (Analytics' hero 14px below, the Settings and Categories cards 16px); in the
Library under the title, 12px above and under the pill, above the search field. The pill is centered
and as wide as its text, 16px or more from each side (`px-4`): 288px at most at 320px, where it is laid
out whole, so under 360px its text has 52px more than a floating pill's. "Category deleted" with a name
of 48 characters beside Undo is three lines there, 65px high; "Prompt copied" with a title of 100
capitals five, 100px high. Empty, the room takes none; once a Notification has shown there, it keeps
the tallest room one took while the Section stays, as laid out whatever the scale of the screen around
it, so a Notification that goes moves no control under the pointer, and the Section mounts its room anew as it arrives (a Section change plays the pill's
entrance again in the new room). Opening, or growing for a taller Notification, the room moves the Section's content down: the
control with the keyboard there, its ring sent past the bottom of the Section's scroller, is brought back into view, by what the
room pushed it at most, never up (My-Prompt-Manager-og9g; [When the
control with the keyboard moves](#when-the-control-with-the-keyboard-moves)). While it shows, every control of the Section takes a press: Full
Dashboard opens the full-page Analytics in a tab at 320, 360 and 400px, and the radios, the sort select
and the search field take theirs under 360px. The Notification goes back to floating while something it
shows above is open over the Section: a Category sheet (which puts Categories out of reach), What's new,
the storage warning. A side panel resized across 360px while a Notification shows moves it between the room and the top
of the screen, a new pill that plays its entrance again, as does a Section change between a Section that makes room and
one that does not (Cmd/Ctrl+K from the Analytics tab to the Library, from 360px); with the keyboard on its Undo, the new
Undo takes the keyboard in the commit that moves it, never leaving it on the document, and its time stays held while the
keyboard stays there (My-Prompt-Manager-og9g). While the editor is open it is in the editor's room; as the editor leaves, it is in
the Section's room already, seen as the sheet goes down, so the one a save shows as the editor closes
comes in once. Its place in the reading order follows the room: after the header's controls (the close
button), before the Section's content.

In the editor the room is under the bar, the bar's own 12px above the pill and 12px under it (`pb-3`),
the pill 16px or more from each side (`px-4`), centered and as wide as its text, one line high from
360px and laid out whole under 360px, as everywhere (below). The line that shows once the editor
scrolls (`scroll-edge-top`) is under the room, where the form scrolls away. Empty, the room takes none;
once a Notification has shown there, it keeps the tallest room one took until the editor closes, so a
Notification that goes moves no field, chip or caret under the pointer, and the next one shows in the
same room: the form moves down once, as the Notification comes in answer to the user's own action
(the new Category's Add, an Edit). Every Notification on screen while the editor is open is there: one
shown before the editor opened moves into its room as it opens, and back to the top as it closes, each
time a new pill that plays its entrance. Its place in the reading order follows: after the bar, before
the title, so Undo is reached with Tab from Save, or Shift+Tab from the title. The editor leaves an
Escape from inside the room to the Notification (`data-keeps-escape`), which closes it as anywhere, and
its Undo is not one of the editor's controls for Undo's landing: pressed, or closed by Escape, the
keyboard goes back to the editor's control that had it before Undo. Cmd/Ctrl+S pressed in the room saves,
as anywhere in the editor, and the keyboard goes with the press to Save, as from "This looks familiar"
(My-Prompt-Manager-l5g8): a refused save opens the storage warning, which takes the pill out of the room,
Undo with it, and gives the keyboard back to Save as it closes. Two exceptions keep the pill
floating while the editor is open: the editor leaving (its sheet inert), and the storage warning over
it, which the Notification shows above, as everywhere. A pill taken away while the pointer or the focus
held its time gives that time back, so the Notification shown anew elsewhere runs out the rest; but one taken away with the
keyboard on its action, the keyboard falling to the document, gives the keyboard to the action of the pill that shows it
anew, in the same commit, and that pill, the keyboard on its action, holds the time again as its listeners go on:
in the same task after a resize or Cmd/Ctrl+K, whose effects React runs at once; a task later as Error Loading Data takes
the screen, 2.4 to 2.5 ms on, no frame between; so the time runs a few milliseconds at most (My-Prompt-Manager-og9g). Taken from that action before the new pill listens (the Library's search takes it
after Cmd/Ctrl+K, in an effect that runs first), the keyboard holds nothing, and the Notification runs out the rest.

In the popup and in a side panel 360px wide or more, the bold message stays whole and the optional sub
(the object's name, or the reason) is cut with an ellipsis when the pill runs out of room. In a side
panel under 360px nothing is cut: every Notification is laid out as the one read whole (below), its
message wrapping and its sub on lines of its own under it, a word longer than the room (a title or a
name with no space) broken where it must (My-Prompt-Manager-2dqm): over a Section in the room the
Section makes under its header (above, My-Prompt-Manager-dmoc), and floating, over a Category sheet,
What's new or the storage warning, in the room the pill keeps from the close button. Write the message short (`Prompt saved`, `Couldn't delete Prompt`) and
put the name in the sub. The message takes its width from the sub: at 360px, with no action, the side
panel leaves the two 201px, so "Prompt too large to share" (157px) cut "Shorten it.", what to do, to 44
of its 60px, up to 375px wide. It says "Too large to share" (111px), of the Prompt whose Share was
pressed, and both are whole from 320 to 400px (My-Prompt-Manager-nsfd).

In the side panel the close button is in the pill's band, at the top right of every Section's header:
24px in from the edge in the Library, 20px in Categories, Settings and Analytics, 36px wide. There a
floating pill keeps 8px clear of the Library's, the nearer (`src/sidepanel.css`, My-Prompt-Manager-h1dh
and My-Prompt-Manager-dclj): centered while it can be, moved left by what it must, never nearer the left
edge than its 16px room (`toast-clear-close`); and the room of a pill whose text gives way ends 8px short
of the button, the side panel less 84px (`toast-room-clear-close`). A floating pill as wide as its room
stands from 16px to 252px at 320px (the button from 260px), where it is laid out whole (below), and,
one line high, to 292px at 360px and to 332px at 400px; one no wider than the side panel less 136px
stays centered. Under 360px a pill floats over a Section's header only while a Category sheet, What's
new or the storage warning is open: otherwise it is in the Section's room, under the header and the
close button (above). No pixel of the button is under a pill in any frame, the pill's entrance and a
Section's slide included (the button holds still as its Section slides in from
the left: Section transition, below), so a click anywhere on it closes the side panel and a pointer
resting there never holds a Notification's time. A pill moves sideways only (`translate`, which adds to
the entrance's transform). The popup has no close button: there every pill stays centered, 16px from each edge at its
widest. Nor has Error Loading Data, whose Notification stays centered in the side panel too, with that
room (`centered` of `ToastContainer`).

That room is narrow in a 320px side panel: the pill's text has 170px there, 124px beside Undo (222px
and 176px with the side panel less 32px). On one line it cut a long message ("Couldn't save the sort
order", "Couldn't export configuration", "Couldn't import configuration") and left many subs a clipped
first letter or nothing, a failure's reason among them. So under 360px (`(width < 360px)`, which
`ToastContainer` reads as it renders and again as the side panel is resized) every Notification is laid
out as the one read whole: `w-max min-h-10 py-1.5 rounded-[20px]`, its sub under the message
(`flex-col items-start`), neither cut. Both wrap, and a word longer than the room, a title or a
Category name with no space, breaks where it must (`wrap-anywhere`): unbroken, it sized its line past
the pill, and the sub ran over the close button (a title of one word of 63 characters over 360 of its
1,296 pixels, a Category name of one word of 49 beside Undo over 612); broken, each takes three lines,
82.7px high, and leaves the button free. Floating, it keeps the room of a pill whose text gives way
(`toast-room-clear-close`), so it still stands from 16px to 252px at 320px, 8px short of the Library's
button, and grows a line at a time: "Prompt copied" with a title of 62 characters, and "Category
deleted" with a name of 49 beside Undo, are 82.7px high; "Couldn't import configuration" with its
reason 100.9px (two lines of message, three of reason); "Prompt copied" with a title of 100 characters,
the most a title may have, 100.2px. So grown, a floating pill reached past a Section's header onto the
controls below it: over a Section it is now in the Section's room, as wide as the side panel less 32px
at most, and the Section gives way below it (above, My-Prompt-Manager-dmoc). Narrower than its
room, the pill is as wide as its lines rounded up to an even number of pixels (`toast-whole-pixels`,
`src/sidepanel.css`, from Chrome 129), so it stands on whole pixels: to the fraction, its translations
drew it a fifth of a pixel off its box, its text and Undo's ring in forced colors smudged across two
pixels. A pill moved left against its room's end stands on whole pixels at any width; a centered one
only where the side panel is an even number of pixels wide: at an odd width (333px) its middle, half
the side panel, is on a half pixel, and so is the pill. From 360px every message is whole on one line and every sub keeps 20px or more
(My-Prompt-Manager-2dqm).

On the Welcome (My-Prompt-Manager-ojz.20, My-Prompt-Manager-5lf), the Notification passes two opt-in
props of `ToastContainer`: `wrap`, which nothing else passes, and `inFlow`, which the editor and the
Sections' rooms pass too (above). `wrap`: the message wraps onto a second line
instead of being cut, in a pill as wide as its text, `min-h-10`, `rounded-[20px]`. `inFlow`: the pill
does not float over the screen but takes its place in the Welcome's layout (`relative`, as wide as its
text, `w-max`, centered in its parent by `left-1/2` and the same half-width shift as the floating pill,
`max-w-full`), in the frame's `notification` slot (`NotificationSlot`) under the header: 8px below it
(`pt-2`), and the step gives way below it, its own
12px (`py-3`) standing between the pill and the title. It covers neither the brand, the close button
nor the title: at 320 x 500 "Couldn't add the prompts" takes two lines, 284px wide from 18px, from 56px
to 104px, with the title 12px below; at 400 x 500 one line, from 56px to 96px, the title 12px below.
The step gives way once, by the pill's room, so the Packs' grid scrolls sooner (one row and part of the
next at 320 x 500), and the slot keeps that room while the step stays: the pill that goes moves no Pack,
title or text, and the next one shows in the same room; a step change gives it back (deviations 1 and 2
under Welcome exit). The failure of the Packs' add has no timer: it stays until the user acts (Try again,
the primary button, Start empty, Back, a dot, a Pack toggled, or close). A step change hides it, so it
never covers the controls of another step, and so does a Pack toggled, since its Try again was about
the Packs refused: the primary button, whose label follows the selection, is the way on. The keyboard
stays on the toggled Pack. Try again, pressed or closed by Escape with the keyboard on it, gives the
keyboard to the primary button, the same add with the same Packs, before its pill leaves (`landing` of
`NotificationSlot`), so it is never on the document; the repeats of an Enter held on it press nothing
until it is let go (My-Prompt-Manager-o9ro). A Try again refused again shows the Notification anew with
its Try again taking the keyboard back from the primary button (`focusAction`, its `focus-visible` ring
drawn after a key press), unless the user has moved it meanwhile (My-Prompt-Manager-5lf). It takes it in
the commit that shows the Notification, so an Escape pressed as it lands closes it from Try again, the
keyboard going to the primary button, never to the document (My-Prompt-Manager-qu0d).

Two Notifications are read whole wherever they show. One is the exit of the Welcome on the Library, "9 prompts
added" then "Open your AI chat and type //" (My-Prompt-Manager-ojz.19), whose `//` is the next step.
It is marked on the Notification itself (`whole` of `ToastOptions`), not on the screen, so every other
Notification of the Library keeps the one-line pill, from 360px (above). The pill grows as with `wrap` (`w-max min-h-10
py-1.5 rounded-[20px]`), and the sub takes a line of its own under the message (`flex-col
items-start`), never cut: 238px wide and 48px high, whole from the 320px side panel to the popup. It
ends 60px from the top, above the search field (96px in the popup and a 360px side panel); in a side
panel under 360px it is in the Library's room, under the title, and the search field gives way below
it (at 320 x 500 the pill from 112px to 160px, the search field from 172px).

Two lines high, it comes down to the height of the side panel's close button, and keeps clear of it as
every floating pill does (above, My-Prompt-Manager-h1dh), at the width of its two lines: the room of a
pill whose text gives way, 236px at 320px, would break its second line. Centered from about 374px wide;
narrower, moved left by what it must: at 360px from 54px to 292px; at 400px centered, as in the popup.
Under 360px it is in the Library's room, below the button, centered: at 320px from 41px to 279px
(My-Prompt-Manager-dmoc; floating, it stood from 16px to 254px, 6px from the button). In the side panel it leaves as the editor opens, New or Edit (App's `openEditor`): the user has
moved on from the Library it is about, and its 6s, over twice a confirmation's, would keep it in the
editor long after. It stays over everything else (z-50), What's new of a Debug replay included. Every
other Notification stays as the editor opens, in the room the editor makes under its bar (above,
My-Prompt-Manager-apyz); in the popup the exit Notification stays too, there.

It stays 6s, not a confirmation's 2.7s (My-Prompt-Manager-syj): its 9 words take about 2.3s to read
and `//` comes last. `useWelcomeExit` passes `duration: 6000`, for "Your library is ready" (a Debug
replay) too, and no other Notification changes (`src/test/guardrails/notificationDurations.test.ts`).
Its time runs from the add's end, about 60ms after the click, and stops while it is hovered or
focused, as any Notification's. All that time it stays off the first card, whose Copy has the
keyboard: 167px above it in the popup, 145px in a 320 x 600 side panel, where it is in the Library's
room and the card gives way below it.

The other says what to do too: "No access to this site over http", then "Turn it off and on in Settings", a
warning, 6s, in the side panel once Chrome refused a click on the toolbar icon (My-Prompt-Manager-qsy6,
`docs/PROGRAMMATIC_INJECTION.md`). It can show over any Section and in the editor. It is 256px wide and 48px
high, from 36px to 292px at 360px: a longer line would reach the close button there, as a pill read whole
by choice keeps the width of its lines. No control is under it at 320, 360 and 400px, whatever the Section and
its scroll (`tests/e2e/content/toolbar-click-site-settings.spec.ts`). It leaves as the editor opens, as the
other does.

```tsx
<div role="status" className="
  animate-toast-in fixed top-3 left-1/2 [transform:translateX(-50%)] z-50
  flex items-center gap-[9px] h-10 max-w-[calc(100%-32px)] pl-3.5 pr-1.5
  rounded-full bg-inverse text-on-inverse-strong shadow-toast
">
  <span className="animate-toast-mark grid place-items-center size-5 rounded-full bg-inverse-mark text-on-inverse-mark">
    {/* check, or ! for a failure */}
  </span>
  {/* Only the text gives way; inside it, the message only once it alone is too long */}
  <span className="flex min-w-0 items-center gap-[9px]">
    <span className="shrink-0 max-w-full truncate text-[13px] font-semibold">Prompt saved</span>
    <span className="min-w-0 truncate text-[12.5px] text-on-inverse">Weekly status update</span>
  </span>
  {/* An action, as a pill button, or an 8px spacer */}
  <button className="h-7 px-[11px] rounded-full bg-inverse-action text-[12.5px] font-semibold">Undo</button>
</div>
```

### Dropdown Menu

A menu of actions is the `Dropdown` of `src/components/Dropdown.tsx`, given its items; a custom site's ⋯ menu in Settings (`SiteRow`) is the one in use:

```tsx
<Dropdown
  placement="bottom-end"
  ariaLabel={`${name} actions`}
  items={[
    { id: 'export', label: 'Export configuration', onSelect: onExport },
    // The item's own text-secondary would otherwise win
    { id: 'remove', label: 'Remove', className: 'text-danger!', onSelect: onRemove }
  ]}
  trigger={
    <button
      type="button"
      aria-label={`More actions for ${name}`}
      className="size-8 rounded-full flex items-center justify-center text-tertiary hover:bg-muted hover:text-primary transition-colors focus-interactive"
    >
      <svg aria-hidden="true" className="size-4">{/* ⋯ */}</svg>
    </button>
  }
/>
```

It draws the menu in a portal, placed beside its button, with no backdrop: a click outside it or Escape closes it, that Escape going no further ([Notification](#notification)). The menu and its items, as it renders them:

```tsx
<div role="menu" tabIndex={-1} className="absolute z-50 min-w-32 overflow-hidden rounded-xl border border-default bg-card shadow-lg focus:outline-none animate-in fade-in-0 zoom-in-95">
  <div className="py-1">
    <button
      role="menuitem"
      tabIndex={-1}
      disabled={item.disabled}
      className={cn(
        'flex w-full items-center px-3 py-2 text-sm text-secondary hover:bg-muted focus:bg-muted focus:outline-none transition-colors',
        // forced-colors:focus:outline-solid forced-colors:focus:outline-2
        // forced-colors:focus:-outline-offset-4 forced-colors:focus:outline-[Highlight]
        ITEM_FORCED_COLORS_FOCUS,
        'disabled:opacity-50 disabled:cursor-not-allowed',
        // A disabled item takes no fill under the pointer
        item.disabled && 'hover:bg-transparent',
        item.className
      )}
    >
      {item.icon && <span className="mr-2 shrink-0">{item.icon}</span>}
      <span className="text-left flex-1">{item.label}</span>
    </button>
    {/* A separator between groups of items */}
    <div role="separator" className="my-1 h-px bg-(--border-color-divider)" />
  </div>
</div>
```

An item shows the keyboard with the fill of focus, `focus:bg-muted`, and draws no ring; neither does the menu, which holds the keyboard when a click opened it. In forced colors, where that fill does not show, the item with the keyboard draws a 2px ring in `Highlight` inside its box (`ITEM_FORCED_COLORS_FOCUS`). How the keys move in it: [Keyboard Navigation](#keyboard-navigation).

### Section Headers

Every Section but the Library has the same Section header, `SectionHeader` (`src/components/SectionHeader.tsx`): an Eyebrow over the Section's title, the Section's actions on the right, no icon square. Settings, Categories, the Analytics tab and the full-page Analytics view use it. The Library keeps `ViewHeader`, with its logo, until its own redesign.

The Eyebrow is the Section's context: the version in Settings, the number of Categories in Categories (announced with `eyebrowLive`), the period counted in Analytics.

The header is seamless: it shares `bg-app` with the page, and its bottom line (`border-strong`) shows only once the content scrolls under it. The tab bar is the exception: it sits on `bg-card` (white in light) with a permanent `border-t border-strong`, which stays once the scroll reaches the end. The header line (`scroll-edge-top`) and the button bar line (`scroll-edge-bottom`) are drawn by CSS in `src/popup.css`, driven by the scroll of the view's `[data-scroll-container]` inside App's `section-scroll-scope`: no scroll state in React. `SectionHeader` and `ViewHeader` already carry `scroll-edge-top`.

```tsx
<div className="shrink-0 bg-app border-b border-transparent scroll-edge-top">
  <header className="flex items-start justify-between gap-2 px-5 pt-4 pb-2">
    <div className="flex flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-2 min-w-0">
      <div>
        <p className="text-[12.5px] font-semibold text-tertiary">Last 30 days</p>
        <h1 className="text-[27px] font-extrabold leading-[1.05] tracking-[-0.035em] text-primary">Analytics</h1>
      </div>
      {/* The primary action, a pill such as Full Dashboard: beside the title, or under it at 320px */}
    </div>
    {/* The side panel's close button, at the top right */}
  </header>
  {/* The Notification's room, where the Section makes one */}
</div>
```

Write it as `<SectionHeader title="Analytics" eyebrow="Last 30 days" action={primaryAction}>{closeButton}</SectionHeader>`, never by hand. A primary action in it is a pill: `h-9 px-4 rounded-full bg-accent text-on-accent font-bold`, passed as `action`, never among the children. The title and the action share a row that wraps (`flex flex-wrap`, the action `shrink-0`): beside the title while the row has room for both, the action goes under it, at the left, 8px below, when it has not, so it never lies over the title, a word that cannot wrap. The children, the side panel's close button, stay outside that row, at the top right whatever the width, where every Section has them. In a side panel 320px wide, "Analytics", Full Dashboard and the close button were 34px wider than the row, and Full Dashboard covered the end of the title (My-Prompt-Manager-dmoc); now Full Dashboard is under the title there, and beside it from 360px. Settings, Categories and the popup's Analytics, which have no action, are unchanged.

A Section whose header's band cannot hold a floating Notification clear of its controls gives it a room under the header (`notification`, a `NotificationSlot`): see Notification, above.

---

## Animations & Transitions

### Standard Transitions

```css
/* Default transition for most elements */
transition-all duration-200

/* Color-only transitions (more performant) */
transition-colors duration-200

/* Shadow transitions */
transition-shadow duration-200

/* Transform transitions */
transition-transform duration-200
```

### Motion tokens (Atelier 1C)

The curves, keyframes and animations of the Atelier 1C design are tokens in `src/theme/tokens.css`,
and their durations are mirrored in `src/theme/motion.ts` (`MOTION`, `EASE`) for the timers of the
components; `src/theme/__tests__/motion.test.ts` keeps the two in step. A component never writes a
duration or a curve: it uses a class, and a timer reads `MOTION`.

| Token | Value | Use |
|-------|-------|-----|
| `--ease-sheet` (`ease-sheet`) | `cubic-bezier(0.25, 0.8, 0.3, 1)` | a panel entering: a gentle ease-out, not front-loaded, so it glides in rather than lands |
| `--ease-sheet-out` (`ease-sheet-out`) | `cubic-bezier(0.5, 0, 0.75, 0)` | a panel leaving: an ease-in, it gathers speed as it goes |
| `--ease-spring` (`ease-spring`) | `cubic-bezier(0.34, 1.56, 0.64, 1)` | pops, bounces, presses |
| `animate-sheet-in` | `sheet-in` 400ms, ease-sheet | a full-screen panel rising from the bottom (the editor) |
| `animate-sheet-out` | `sheet-out` 340ms, ease-sheet-out | the panel leaving; it unmounts after (`useAnimatedPresence`) |
| `animate-recede-in` / `animate-recede-out` | `recede-in` 400ms ease-sheet / `recede-out` 340ms ease-sheet-out | what lies beneath the panel (the Section and the tab bar) shrinks to `scale(0.96)` from its top as the panel rises, and comes back as it leaves |
| `animate-scrim-in` / `animate-scrim-out` | `scrim-in` 400ms ease-sheet / `scrim-out` 340ms ease-sheet-out | a `bg-backdrop backdrop-blur-sm` scrim between the two, from 0 to 0.6 opacity and back |
| `animate-pop` | `pop` 450ms, ease-spring | a new chip (a Variable) |
| `animate-pop-check` | `pop` 400ms, ease-spring | a check mark appearing, the inline "New category" row |
| `animate-category-sheet-in` / `animate-category-sheet-out` (`MOTION.categorySheetIn` / `categorySheetOut`) | `sheet-in` 500ms / `sheet-out` 280ms, both ease-sheet | the Category sheet, which rises slower and leaves faster than the editor; it unmounts after (`useCategorySheet`) |
| `animate-backdrop-in` / `animate-backdrop-out` (`MOTION.backdropIn` / `backdropOut`) | `backdrop-in` 300ms / `backdrop-out` 280ms, ease | the backdrop of the Category sheet, from 0 to full opacity and back |
| `animate-category-pop` (`MOTION.categoryPop`) | `pop` 500ms, ease-spring | a Category appearing in the list (created, or back from Undo) |
| `animate-toast-in` | `toast-in` 450ms, ease-spring | the Notification pill, from 14px above where it rests at the top |
| `animate-bar-grow` (`MOTION.barGrow`) | `bar-grow` 800ms, ease-spring | an Analytics bar growing from the bottom: the hero's weekday bars set `animationDelay` to `MOTION.barDelay` + index × `MOTION.barStagger` (200ms, then 60ms apart); the Daily use and Time of day pills spread the same stagger over as long as seven bars take |
| `animate-card-rise` (`MOTION.cardRise`) | `card-rise` 500ms, ease-spring | the blocks of an [empty state](#empty-states), `MOTION.emptyStagger` (70ms) apart; the Top platform and Top category cards rising 12px, at 100ms and 180ms (`cardDelay`, `cardStagger`), and the Tidy up callout; in the full-page view the Platforms, Categories, Daily use and Time of day cards follow, each `cardStagger` later |
| `animate-clear-pop` (`MOTION.clearPop`) | `pop` 350ms, ease-spring | the clear button of the Library search appearing |
| `animate-list-rise`, `animate-list-rise-again` (`MOTION.listRise`) | `card-rise`, `card-rise-again` 500ms, ease-spring | the cards of the Library rising 12px when the Library filter or the Prompts listed change, each `listStagger` (50ms) after the one before, up to `listStaggerSteps` (8). Each name plays keyframes of its own, `card-rise` and `card-rise-again`, the same frames under two names, named once in `LIST_RISE_KEYFRAMES` (`src/theme/motion.ts`): going from one class to the other changes the animation's name, so the rise plays again without mounting the cards anew. A keystroke that lists the same Prompts plays nothing, nor does a pin that only reorders cards that have risen. Each card wears the class until its own rise ends, and keeps the delay of its place when the list changed (`LibraryView`): Chrome starts a CSS animation over on a node moved in the document, and React moves the cards' nodes at a reorder, so a card a pin moved faded out and rose again, the one with the keyboard unseen for its delay (My-Prompt-Manager-gdfa); a delay that followed a card to its new place moved its running rise on or back at once. A card React moves while its own rise still runs, up to its delay and 500ms after the list changes (500ms for the first card, 900ms from the ninth), still starts it over from opacity 0: under All, the top card's Unpin moves that card, the bottom card's Pin the cards above it (My-Prompt-Manager-fbl4; keeping the rise's clock across the move is My-Prompt-Manager-pvre) |
| `animate-empty-rise` (`MOTION.emptyRise`) | `card-rise` 350ms, ease-spring | the no-results block of a search |
| `animate-float` (`MOTION.float`) | `float` 4000ms, ease-in-out, once | the Prompt card of the empty Library illustration, up 8px and back once, at rest 4s after the empty Library shows: the mockup's 5.4s loop would move beside its text for as long as the Library is empty (WCAG 2.2.2, as on the Welcome, below; My-Prompt-Manager-2dqm); still under reduced motion |
| `animate-badge-pop` (`MOTION.badgePop`, `badgePopDelay`) | `pop` 500ms, ease-spring, 350ms delay | the + badge of the empty Library illustration |
| `animate-ghost-grow` (`MOTION.ghostGrow`) | `bar-grow` 700ms, ease-spring | a ghost bar of the empty Analytics hero, from the bottom: 150ms (`ghostDelay`), then `barStagger` apart |
| `animate-rank-fill` (`MOTION.rankFill`) | `fill-grow` 1000ms, ease-spring | a Most used bar filling from the left, 300ms then 90ms apart (`rankDelay`, `rankStagger`); the rows of the Platforms and Categories cards too |
| `MOTION.countUp` (a timer, `useCountUp`) | 800ms, ease-out | the Analytics total counting up from 0 with the bars |
| `animate-toast-mark` | `pop` 450ms, ease-spring, 80ms delay | the round of the Notification |
| `transition-save` (`src/popup.css`) | background and color 300ms, scale 250ms ease-spring | the Save button, which slides to the success color on "Saved" |
| `transition-chip` (`src/popup.css`) | background, border and color 250ms, scale 250ms ease-spring | the Category chips and "New category" |
| `--ease-rise` (`EASE.rise`) | `cubic-bezier(0.34, 1.3, 0.64, 1)` | a What's new tile rising: a softer spring than `ease-spring` |
| `animate-tile-rise` (`MOTION.tileRise`, `tileDelay`, `tileStagger`) | `card-rise` 550ms, ease-rise | a What's new tile rising 12px with a fade, at 180ms then 70ms apart; together and near instant under reduced motion |
| `transition-tile` (`src/popup.css`, `MOTION.tilePress`) | scale 300ms ease-spring, background 200ms | a What's new Feature tile: hover fill, and `active:scale-[.97]` when pressed |

Presses are `active:scale-92` on a chip and `active:scale-94` on Save, carried by the spring of their
transition. Only a new element pops: a list keyed by a stable value (the name of a Variable) keeps
the elements already there, so their entrance does not replay.

**Save sequence:** Save shows "Saved" at once (`transition-save` slides its background), then after
`MOTION.savedPause` (620ms) the editor closes with `animate-sheet-out` and the Notification appears
with it. The Notification has no exit animation: it leaves at once.

**Focus while a sheet rises:** a panel that takes the keyboard as it mounts (the editor's Title) does it
with `focus({ preventScroll: true })`. The sheet starts a full panel height below the surface, and a
plain `focus()` scrolls the nearest scroll container to reach the field: the side panel's `#root`
(`overflow: hidden`) scrolls the whole app up at the first frame, so the sheet seems already risen
and the Library never recedes in place. `tests/e2e/sidepanel/editor-motion.spec.ts` guards it.

**Reduced motion:** under `prefers-reduced-motion`, `src/popup.css` makes every animation and
transition above last 1ms with no delay (an inline stagger delay included), and `motionDuration()` of `src/theme/motion.ts` makes the timers wait
for nothing: the Save sequence keeps its order without its pause, a panel unmounts at once, and the
Analytics total shows its value at once.

#### Animated presence

`src/hooks/useAnimatedPresence.ts` keeps a panel in the document for the length of its exit
animation: pass the open value (null when closed) and `MOTION.sheetOut`, render `shown`, and switch
to the exit animation while `exiting`. Opening again while leaving cancels the unmount; the timer is
cleared on unmount. The editor sheet of `App` uses it, with its scrim and the recede of the Section
beneath.

#### Settings controls

The Settings controls read their durations from tokens, `duration-(--duration-*)` and `delay-(--delay-*)`, on `ease-spring`. Under `prefers-reduced-motion`, `src/theme/tokens.css` drops every one of them to 1ms (0 for the delay), so a component needs no rule of its own.

| Token | Value | Use |
|---|---|---|
| `--duration-color` | 200ms | Label color of a segmented control |
| `--duration-dim` | 250ms | A site's logo greying when it is turned off |
| `--duration-track` | 300ms | Switch track color |
| `--duration-spring` | 450ms | Switch knob, segmented control puck |
| `--duration-fill`, `--delay-fill` | 1100ms, 200ms | `animate-fill-grow`: the storage bar grows from the left on arrival |

#### Section transition

Arriving on a Section from the tab bar slides it 26px in from the side of its tab while it fades in: a tab further right enters from the right (`animate-section-forward`, keyframes `section-from-right`), one further left from the left (`animate-section-back`, `section-from-left`), by the tab order, as in the mockup. The popup opens on its first Section at once, and pressing the active tab plays nothing (it scrolls the Section to the top). The Section left behind has no animation: it is gone at once.

| Token | Value | Use |
|---|---|---|
| `--ease-section` (`EASE.section`) | `cubic-bezier(0.32, 0.72, 0, 1)` | The slide: most of the way in its first half, then a long settle |
| `--duration-section` (`MOTION.sectionIn`) | 450ms | Its length; 1ms under `prefers-reduced-motion` |

The slide moves the Section with `left`, relatively positioned for the length of the animation only, never with `transform`: a transformed Section would become the containing block of any fixed element inside it. The fade would still dim one, so every sheet and dialog opened from a Section portals to `document.body` (Clear history in Analytics included), out of reach of the slide and the fade. The wrapper around the Section (`editor-beneath` in `App`) clips horizontal overflow (`overflow-x-clip`), so the 26px of the slide never make the popup scroll sideways; a clip, unlike a transform, leaves those fixed dialogs on the viewport.

In the side panel, the close button holds still while its Section slides in from the left (`side-panel-close`, in `src/sidepanel.css`, My-Prompt-Manager-dclj): it takes the opposite slide, on the same length, easing and start, so it rests where it will stay and fades in there with its Section. Sliding with its header, it came under the right end of a wide Notification already resting there for the first 80ms or so: 18px of the Library's button, 14px of the other Sections'. From the right the Section slides away from the pill, and the button slides with it.

### Keyframe Animations

#### Category Sheet

Its animations are the motion tokens of `src/theme/tokens.css` (see Motion tokens above). The sheet
rises from the bottom (`animate-category-sheet-in`, `translateY(100%)` to rest, 500ms ease-sheet) and
leaves faster than the editor (`animate-category-sheet-out`, 280ms): `useCategorySheet` takes it off
the page only once the exit has ended, after `motionDuration(MOTION.categorySheetOut)`, so under
`prefers-reduced-motion` at once. The backdrop fades in over 300ms and out over 280ms
(`animate-backdrop-in` / `animate-backdrop-out`). Its transitions are in `src/popup.css`: while it is
open, the screen behind steps back (`.sheet-behind[data-stepped-back]`: `scale(.93) translateY(10px)`,
22px corners, `brightness(.96)`, 0.5s ease-sheet), and swatches move on `transform` over 0.35s
ease-spring (`.swatch-spring`). A Category that appears in the list pops in (`animate-category-pop`:
the shared `pop` keyframes, scale .3, 1.2, then 1, 500ms ease-spring). Under `prefers-reduced-motion`,
all of them last 1ms. Only one dialog is reachable at a time, by assistive
technology too: while the sheet is open, the screen behind and the tab bar are `inert`, and the sheet
is `inert` while it leaves or while the delete confirmation is on top of it. While a create, save or
delete runs, and while the hold of its failure lasts ([Loading State](#loading-state)), Escape, the
backdrop, Close and Cancel do nothing, and a save and a deletion never run together. Meanwhile the name
is read-only, the swatches, Delete, Create or Save, Cancel and Close are `aria-disabled`, and the
backdrop shows the busy cursor; the one pressed reads "Creating...", "Saving..." or "Deleting..." beside
the spinner. While the name is blank, Create is unavailable ([Unavailable State](#unavailable-state)):
`aria-disabled`, in `bg-accent-unavailable`, its focus ring at full strength. A refused name has
`border-error`, with the reason under it.

```tsx
<div className="fixed inset-0 z-40">
  <div className="absolute inset-0 bg-backdrop animate-backdrop-in" onClick={onClose} />
  <div role="dialog" aria-modal="true" aria-label={title} className="
    absolute inset-x-0 bottom-0
    rounded-t-3xl bg-card shadow-2xl
    animate-category-sheet-in
  ">
    {/* handle, header, name, palette, footer */}
  </div>
</div>
```

The sheet sits at `z-40`, under the Notification (`z-50`), so a Notification's Undo stays within
reach; its backdrop has no blur, so what is behind it (the edited row's border) stays sharp.

#### What's new sheet

The What's new sheet (`src/components/whatsNew/WhatsNewSheet.tsx`) rises from the bottom over
`bg-backdrop` (no blur), like the Category sheet, on the timing of its mockup:

| Token | Value | Use |
|---|---|---|
| `animate-whats-new-sheet-in` (`MOTION.whatsNewSheetIn`) | `sheet-in` 600ms, `ease-section` (`cubic-bezier(0.32, 0.72, 0, 1)`) | the sheet rising from `translateY(100%)` |
| `animate-whats-new-sheet-out` (`MOTION.whatsNewSheetOut`) | `sheet-out` 340ms, `ease-sheet-out` | the sheet leaving; its caller unmounts it after (`useAnimatedPresence`) |
| `animate-whats-new-backdrop-in` / `-out` (`MOTION.whatsNewBackdropIn` / `whatsNewBackdropOut`) | `backdrop-in` 300ms / `backdrop-out` 340ms, ease | its backdrop |
| `transition-got-it` (`src/popup.css`) | background 200ms, scale 300ms ease-spring | Got it, with `hover:bg-accent-hover` and `active:scale-96` |
| `rounded-t-sheet` (`--radius-sheet`) | 26px | the sheet's top corners |
| `shadow-sheet` (`--shadow-tint-sheet`) | `0 -20px 50px -20px`, violet at 0.45 in light, black at 0.72 in dark | the shadow the sheet casts upwards |
| `bg-handle` | `border-strong` (`#DCD4EA` / `#41375A`) | the handle, 38 by 5px, decorative |

The sheet is `bg-card`, its pill "New in {version}" `bg-accent-subtle text-accent` (information, not a
chosen item: the mockup's `#2F2350` in dark), and the footer above Got it has a `border-divider` rule.
Every color of the sheet and its tiles is a token with a `.dark` value, listed with both values and
checked for contrast in light and dark by "What's new in light and dark" in
`src/theme/__tests__/tokens.test.ts`. Under
`prefers-reduced-motion`, `src/popup.css` makes all of them last 1ms, and the caller's timer waits
for nothing (`motionDuration`).

#### Welcome frame

The Welcome (`src/components/welcome/WelcomeFrame.tsx`, Atelier 1C 'Premier lancement') fills the
popup or the side panel on `bg-subtle` (the mockups' `#F4F1FA` light, `#2B2340` dark), with no tab bar.
Its primary button is `bg-welcome-primary text-on-welcome-primary`, 48px high over the rest of the
width: ink in light, the accent in dark, as the two mockups draw it (the dark ink, `bg-inverse`, is
1.5:1 on the frame; the accent 3.0:1, its white label 4.9:1). Back is outlined in `border-input`, 3:1
on the frame in both modes. The step's area clips sideways at the screen's edge (`-mx-[18px] px-[18px]`),
so a card's shadow fades out in the side margins. No animation of the frame disables, covers or delays
the primary button: a click lands while they play.

Each progress dot is a button of 24 x 24px at least (`h-6 min-w-6`), its pill centered in it, so the
dots meet WCAG 2.5.8 (Target Size): the pills stand 24px apart, center to center, where the mockups'
6px gap left 13px-wide targets too close together. The state is the pill's shape: in dark the active
pill (`bg-accent`, 3.0:1 on the frame) and an inactive dot (`bg-step-dot`, 3.0:1) are 1.01:1 to each
other, and the 22px pill against the 7px dot carries it, each 3:1 on the frame (WCAG 1.4.1 and 1.4.11);
`aria-current="step"` and the "Step N of 3" announcement carry it for assistive technology.

| Token | Value | Use |
|---|---|---|
| `animate-welcome-in` (`MOTION.welcomeIn`) | `backdrop-in` 100ms, ease | the screen fading in at the opening; the mockup's 500ms is shortened so the screen is whole within the 200ms the Welcome has to show (150ms was not enough) |
| `animate-welcome-step-forward` / `-back` (`MOTION.welcomeStep`) | `welcome-from-right` / `welcome-from-left` 500ms, `ease-section` | a step sliding 26px in from the side it comes from as it fades in; the step of the opening shows at once |
| `animate-welcome-back-pop` (`MOTION.welcomeBackPop`) | `pop` 350ms, ease-spring | Back popping in when a step change brings it |
| `transition-welcome-dot` (`src/popup.css`, `MOTION.welcomeDot`) | width 450ms ease-spring, background 300ms | the active dot widening from 7 to 22px |
| `transition-welcome-press` (`src/popup.css`, `MOTION.welcomePress`) | scale 250ms ease-spring, background and color 200ms | the primary button (`active:scale-97`, `hover:bg-welcome-primary/90`), the close button (`active:scale-90`), Skip and Back |
| `bg-welcome-primary` / `text-on-welcome-primary` | `bg-inverse` / `text-on-inverse-strong` (`#1D1530` / `#FFFFFF`) in light, `bg-accent` / `text-on-accent` (`#844BF2` / `#FFFFFF`) in dark | the primary button and its label |
| `bg-step-dot` | `border-input` (`#8F87A5` / `#766C8E`) | an inactive progress dot, a control with nothing else to show it: 3:1 on the frame (the mockups' `#DCD4EA` / `#41375A` are 1.3:1); the active one is `bg-accent` |
| `shadow-welcome-primary` (`--shadow-tint-ink`) | `0 14px 26px -16px`, ink at 0.9 in light, near black at 0.92 in dark | the shadow of the primary button |

Under `prefers-reduced-motion` the frame plays none of them (it reads the setting as it opens), and
`src/popup.css` makes them last 1ms besides.

#### Welcome steps

The content of the three steps (`src/components/welcome/WelcomeCards.tsx`, `BlankDemo.tsx`,
`PackPicker.tsx`). Step 1's cards are `bg-card` and, in the middle, `bg-inverse` with the Notification's
violet (`bg-inverse-mark/35` for its chip); their lines are `bg-(--border-color-default)`, `bg-muted`,
`bg-inverse-bar` and `bg-inverse-action`, their chips the empty Categories' tile colors. Step 2's blank
is `bg-accent-selected text-accent-strong` with `border-blank` under it and a `bg-accent` caret. Step 3's
Packs are cards outlined at 3:1 (`bg-card border-input`) until selected, then take the Category chip
tint of their color, opaque over `bg-card`, the chip's text, and a border and a check round of their
color (`src/welcome/packColors.ts`, through `--pack-*` variables as `CategoryChips` does): a Pack's
color is user data. Its color is the mark as is in light, lifted toward white in dark as the chip's
text is, and the check glyph is `text-on-pack-check`. The Packs' grid pads its scroll box by 6px
(`p-1.5`), room for a focused Pack's outline (3px past it) with some to spare, and takes it back with
`-m-1.5`, so the Packs line up with the title and the pills while that outline stays whole.
The Platform pills are `bg-card text-secondary`: the Platforms that work from the install
(`welcomePlatformNames` of `src/welcome/platforms.ts`), five today. A Platform whose users land at a host
to grant is not named (Copilot, at copilot.com and copilot.cloud.microsoft, granted in Settings): a line
saying so would cost the 400 x 500 popup the room that keeps its Packs from scrolling (decision of
2026-12-07, My-Prompt-Manager-1c88). Every pair is checked at its threshold, in light and dark, by
"Welcome in light and dark" in `src/theme/__tests__/tokens.test.ts`.

Where the Packs do not fit (a side panel under about 600px high), their grid scrolls within itself,
and while Packs remain beyond its top or bottom, that edge fades out over 16px and a line in
`border-input` (3:1 on the frame) shows along it (`welcome-packs-edges` around the grid,
`welcome-packs-scroll` on it, in `src/popup.css`), so a selected Pack, counted in "Add N prompts", is
never out of view unseen. Like the Sections' scroll lines, the grid's own scroll timeline draws it, with
no scroll state in React; where the Packs fit, the timeline is inactive and neither shows. It is the
scroll's state, not motion, so it stays under reduced motion. A Pack the keyboard reaches scrolls into
view with its outline (`scroll-py-1`), and while a Pack has the focus the fades step aside and the lines
stay (`welcome-packs-scroll:focus-within`, the lines on `z-index: 1` above the Packs that cross the
edge): in a 320 x 420 side panel the view is barely one Pack high, and a fade would cut an edge of its
outline.

| Token | Value | Use |
|---|---|---|
| `animate-welcome-float-left` / `-right` / `-center` (`MOTION.welcomeFloat*`) | `float` 3400ms / 3800ms from 500ms / 3000ms from 250ms, ease-in-out, once | step 1's cards, 8px up and back once, each at its own pace, all at rest 4.3s after the step shows; still under reduced motion |
| `MOTION.welcomeTypeLetter`, `MOTION.welcomeTypePause`, `MOTION.welcomeTypings` (timers) | 85ms a letter, the whole name held about 1.2s (14 letters' time, 1190ms), 2 typings | step 2's name typed into the blank, held, typed again, then held for good with a still caret, 4.76s after the step shows; the whole name at once under reduced motion |
| `animate-welcome-caret` (`MOTION.welcomeCaretBlink`, `MOTION.welcomeCaretBlinks`) | `welcome-blink` 1000ms, `steps(1)`, 4 times | the caret after the letters typed, blinking while it types; still once the name is held, none under reduced motion |
| `animate-welcome-check` (`MOTION.welcomeCheck`) | `pop` 450ms, ease-spring | the round check of a selected Pack; the Pack itself presses with `active:scale-95` on `transition-chip` |
| `border-blank` | `bg-accent` (`#6D28D9` / `#844BF2`) | the underline of step 2's blank |
| `border-inverse-blank` | `bg-inverse-mark` (`#A78BFA`, both modes) | the dashed blank of step 1's ink card |
| `text-on-pack-check` | `text-on-accent` (`#FFFFFF`) in light, `text-on-inverse-mark` (`#1D1530`) in dark | the glyph on a selected Pack's check round: white is under 3:1 on a color lifted for dark |
| `shadow-welcome-card` / `shadow-welcome-demo` (`--shadow-tint-50`) | `0 14px 30px -18px` / `0 18px 36px -22px`, violet at 0.5 in light, black at 0.8 in dark | step 1's light cards / step 2's card |
| `shadow-welcome-ink-card` (`--shadow-tint-ink`) | `0 22px 40px -20px` | step 1's ink card |

None of them touches the frame's primary button.

Nothing on the Welcome loops: everything that moves by itself on a step ends within
`MOTION.welcomeMotionLimit` (5s) of the step's display (WCAG 2.2.2 Pause, Stop, Hide, Level A;
My-Prompt-Manager-ojz.20), measured on the built extension by `tests/e2e/welcome/welcome-motion.spec.ts`:
step 1's cards at rest by 4.3s, step 2's caret still by 4.0s and its typing held by 4.76s, step 3's
check and slide by about 0.5s. The Atelier 1C mockup loops the cards, the typing and the caret; the
Welcome plays the floats once and the typing twice instead (D28 and D29 of My-Prompt-Manager-ojz.20).
The Packs grid's edges are drawn by its scroll timeline, which Chromium lists as running animations
while the grid shows; they move only as the user scrolls, which the criterion leaves out.

#### Welcome exit

"Start empty" shows the Library, then opens the editor on a new Prompt after `MOTION.welcomeEditorDelay`
(250ms, a timer of `src/hooks/useWelcomeExit.ts`), so the user sees where the Welcome leads before the
sheet rises. It is a pause, not an animation: it stays under reduced motion, where the sheet itself
rises at once. With Packs, the Library shows with its cards and the Notification together; the cards
rise as any listed Prompts do (`animate-list-rise`).

The keyboard goes where the Welcome leads. With Packs, it lands on the first card's Copy as the cards
show (`focusFirstPrompt` of `LibraryView`), so one Enter copies that Prompt, whose name the button
carries; only when it is on no element, so a user who has already reached one keeps it. Its ring is
`focus-interactive`'s drawn on `:focus-visible` (see Small Action Button (Copy)): Chrome matches it for
that scripted focus after a key press, not after a click, so a mouse user sees no ring appear. The
Copy ignores a repeated Enter: the Enter on "Add N prompts" can still be held when the Copy takes the
keyboard, and its auto-repeat copies nothing. With Start empty, the editor's title field takes it as
the editor opens; the Enter that pressed Start empty, still held, saves nothing there (`ignoreHeldEnter`,
My-Prompt-Manager-2vqm): each repeat refused the new Prompt, "Content is required".

A refused add keeps the Welcome at its last step with the failure Notification "Couldn't add the
prompts" (see Notification, On the Welcome). Its action is Try again, the same add with the same Packs;
the primary button also tries again, and with every Pack unselected it reads Start empty. The keyboard
stays on the primary button, so Enter tries again: a fresh one, as an Enter held on the button presses it
once (`ignoreRepeatedEnter`, My-Prompt-Manager-0sip), its repeats leaving the Notification on screen. A
Pack toggled hides the Notification, the keyboard staying on that Pack, and moves nothing: the
Notification's room stays while the step does. While the Packs are being added, a Pack toggle or a step
change does nothing: the selection on screen is the one a refusal's Try again adds, and the refusal shows
on the last step (My-Prompt-Manager-0sip). Back and the dots wait as the [Loading State](#loading-state)
says, `aria-disabled` at full strength with the busy cursor and no hover change, keeping the keyboard;
ArrowLeft does nothing.

Try again, pressed or closed by Escape, gives the keyboard to the primary button as it leaves, where
Enter tries again; refused again, the new Notification's Try again takes it back from there, and
done, the first card's Copy takes it as the cards show (My-Prompt-Manager-o9ro).

The Welcome exit departs from a still step in two known ways (review of My-Prompt-Manager-5lf):

1. The step gives way once when a refused add shows its Notification: 46.2px in the popup (400 x 500),
   56.4px in a 320 x 500 side panel, 24px at 360 x 600. It never moves back while the user is on step 3:
   the room stays when the Notification goes (a Pack toggled), so nothing moves under the pointer, and a
   failure that shows again takes the same room; a step change gives it back. Accepted because the
   pointer is then on the primary button, which does not move, and only 14px separate the header from
   the title at 400 x 500, too little for the pill without the step giving way.
2. Known limit: in a 320 x 420 side panel the Packs' grid shrinks from 98px to 42px high once the failure
   has shown, and stays so while the user is on step 3. The primary button, which tries again, and the
   grid's own scroll, with its edges and lines, keep the way on.

#### Modal Fade In

```css
@keyframes promptSelectorFadeIn {
  from {
    opacity: 0;
    transform: translateY(-8px) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* Usage */
animation: promptSelectorFadeIn 0.2s ease-out;
```

#### Loading Spinner

```tsx
<div className="
  w-4 h-4
  border-2 border-current/30 border-t-current
  rounded-full
  animate-spin
" />
```

### Hover States

**General Pattern:**
```tsx
<element className="
  hover:bg-muted
  hover:text-accent
  hover:shadow-md
  transition-all duration-200
">
```

**Button Hover:** hover darkens, in both modes
```tsx
<button className="
  bg-accent hover:bg-accent-hover
  shadow-lg hover:shadow-xl
  transition-all duration-200
">
```

**Card Hover:** the surface stays opaque; the shadow rises
```tsx
<div className="
  bg-card
  hover:shadow-md
  transition-shadow duration-200
">
```

### Focus States

Use the predefined Tailwind plugin classes (`tailwind.config.js`). Buttons get a 2px `outline-accent` separated from them by a transparent gap that shows the surface behind; fields get a 2px `ring-accent` and a `border-focus` border:
- `.focus-primary` - Primary buttons (2px gap)
- `.focus-secondary` - Secondary buttons (1px gap)
- `.focus-danger` - Danger buttons (`outline-danger`)
- `.focus-input` - Input fields
- `.focus-interactive` - Icon buttons, interactive elements (1px gap)
- `ROW_CONTROL_RING_CLASSES` (`src/components/settings/rowStyles.ts`) - A row that is itself the control, its ring 3px inside it on `:focus-visible`, as its card clips what lies past its edges; the row adds the corners it shares with its card, rounded to that card's inner radius ([Settings Group](#settings-group)). A Category row takes it with its last row's bottom corners (`CATEGORY_ROW_FOCUS_CLASSES` in `src/components/CategoryManager.tsx`)
- `ROW_CONTROL_FOCUS_CLASSES` (same file) - That ring on a Settings row, the first row's top corners and the last row's bottom corners rounded to the Settings group's card
- A `Dropdown` menu's items take no ring: `focus:bg-muted` fills the item with the keyboard, `focus:outline-none` keeps Chrome's ring off; in forced colors, a 2px ring in `Highlight` inside the item ([Dropdown Menu](#dropdown-menu))

### Active States

```css
active:scale-95         /* Button press effect */
active:opacity-80       /* Alternative press effect */
```

---

## Dark Mode Implementation

### Strategy

The extension uses **class-based dark mode**: `useTheme` puts the `.dark` class on `<html>`, and `src/theme/tokens.css` overrides every color token under `.dark`. Token classes (`bg-card`, `text-secondary`, `border-input`...) therefore switch theme by themselves.

### The first frames

The stored theme lives in `chrome.storage`, which answers after a page's first frames (50 to 90 ms). So each page keeps a **copy** of the last theme read or set in its `localStorage`, under `prompt-library-theme-copy`: the popup, the side panel and Analytics share it, one origin, and it answers at once. Each entry calls `applyThemeCopy()` before `createRoot`, which puts the class as the copy says (the system's theme without a copy), and `useTheme` starts its `resolvedTheme` from the copy and sets the class in a layout effect, before a commit is painted. No frame drawn once the bundle has run is in another theme (My-Prompt-Manager-q813, `tests/e2e/theme/theme-first-frames.spec.ts`).

- The copy colors the page, never a control: `theme`, which Settings' Theme control shows, stays null until the stored theme is read, and Settings waits for it.
- Not the key `prompt-library-theme`: development builds of 1.0.0 kept the theme there (4d29ba81 to ed6e6d1a, July and August 2025; no tagged Release did, v1.0.1 reads it from `chrome.storage`), and `useTheme` moves it into storage, then removes it, while the stored theme is System.
- Limits: no copy at the first opening after an install, nor after the update that brings the copy (localStorage outlives an update, so later ones find it): that opening is drawn in the system's theme until the read lands; a frame drawn before any script runs is the CSS's alone, light.

### Dark Mode Patterns

Write one token class, never a light class plus a `dark:` variant:

```tsx
// Before
<div className="bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border-purple-100 dark:border-gray-700">

// After
<div className="bg-card text-primary border-default">
```

`dark:` remains useful for what is not a color token (an icon swapped by theme, for example).

### Content Script Dark Mode

Content scripts follow the extension's theme (`ThemeManager`), not the Platform's:

```css
/* The Prompt selector's shadow host */
:host { ... }
:host([data-theme="dark"]) { ... }

/* The Prompts button, in the Platform's page */
.prompt-library-pill { ... }
.prompt-library-pill.dark-theme { ... }
```

### Testing Dark Mode

All components MUST be tested in both light and dark modes to ensure:
- Sufficient color contrast (WCAG AA standard)
- Readable text on all backgrounds
- Visible borders and dividers
- Consistent hover/focus states
- A visible backdrop behind dialogs

---

## Icons & Graphics

### Icon System

**Source:** Inline SVG elements (no icon library dependency)

### Icon Sizes

```css
h-3 w-3  /* 12px - Small inline icons */
h-4 w-4  /* 16px - Buttons, menu items */
h-5 w-5  /* 20px - Input fields, headers */
h-6 w-6  /* 24px - Page headers, dialogs */
```

### Icon Colors

```css
/* Neutral */
text-tertiary    /* Default icon color (3:1 and more on every surface) */
text-secondary   /* Stronger neutral icons */
text-faint       /* Decorative icons only: under 3:1 in light on bg-app, bg-card, bg-subtle, bg-raised and bg-muted */

/* Brand */
text-accent      /* Accent icons, and icons in a bg-accent-subtle square */

/* Status, on a surface */
text-success     /* Success */
text-danger      /* Error */
text-warning     /* Warning */
text-accent      /* Info: there is no blue */

/* Notification, on bg-inverse */
text-on-inverse-strong  text-on-inverse  bg-inverse-mark  bg-inverse-alert  text-on-inverse-mark

/* Pinned Prompt */
text-pin         /* Filled star */
```

### Platform Icons

From `src/components/icons/SiteIcons.tsx`:

- **Claude Icon:** Full SVG path
- **ChatGPT Icon:** Full SVG path
- **Perplexity Icon:** Outlined design
- **Mistral Icon:** Gradient rectangles (colored when enabled, `currentColor` when disabled)
- **Custom Site Icon:** First letter in a styled div

**Usage:**
```tsx
import { ClaudeIcon, ChatGPTIcon } from './components/icons/SiteIcons';

<ClaudeIcon className="h-6 w-6" />
<MistralIcon className="h-6 w-6" disabled={false} />
```

### Icon Button Pattern

```tsx
<button className="
  p-2
  text-tertiary hover:text-accent
  rounded-lg
  hover:bg-muted
  transition-colors
  focus-interactive
">
  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="..." />
  </svg>
</button>
```

### Icon Square

The brand gradient (`#6D28D9` to `#4C1D95`) stays on the logo. Other icon squares (Settings, Analytics) are flat:

```tsx
<div className="
  w-10 h-10
  bg-accent-subtle
  rounded-xl
  flex items-center justify-center
">
  <svg className="w-6 h-6 text-accent">{/* Icon */}</svg>
</div>
```

---

## Accessibility

### Focus Management

**CRITICAL:** All interactive elements MUST have visible focus states.

Use the predefined focus classes:
```css
.focus-primary
.focus-secondary
.focus-danger
.focus-input
.focus-interactive
```

A row that is itself the control takes the ring of `ROW_CONTROL_RING_CLASSES` (`src/components/settings/rowStyles.ts`) instead: its ring is drawn 3px inside it, as its card clips what lies past its edges ([Settings Group](#settings-group)). A Settings row (Help's links, "Add a custom site") takes it through `ROW_CONTROL_FOCUS_CLASSES`, and a Category row that opens the Category sheet through `CATEGORY_ROW_FOCUS_CLASSES` (`src/components/CategoryManager.tsx`), each with the corners of its own card.

#### When the control with the keyboard leaves

A control removed while it has the keyboard leaves the keyboard on the document: a keyboard user starts again from the top, and a screen reader says nothing. So whatever removes it hands the keyboard on. A dialog or sheet that closes gives the keyboard back to what had it when it opened, if that is still there (the `aria-modal` dialogs and sheets through `useModalFocus`, the editor through `App`); the places below are for a control that has left for good. The editor gives it back in the commit that closes it, a `useLayoutEffect` of `App`: that commit makes its sheet `inert` for the 340 ms of its exit, and Chrome takes the keyboard off an inert control at its next frame. When what opened it has gone, or no element had the keyboard as it opened, the place below for it takes the keyboard in that same commit, asked by `App` as it closes the editor; when what opened it is removed by an update rendered with the close, in the commit that follows, still before the browser draws a frame (My-Prompt-Manager-dfai). An Enter held on Cancel, Discard or Delete's confirmation presses nothing with its repeats once the landing has the keyboard (`ignoreHeldEnter`), or Edit, New or a Most used row would open the editor again. The Library filter's pill, the empty Library's main action, the first card's Copy, Analytics' first Most used row, a Section's tab and Try again take the keyboard in a `useLayoutEffect`, in the commit that shows them ready to take it (the Library filter's pill even while the Prompts are read, as it is never disabled; the first card's Copy and the empty Library's main action once no read runs: the first card the read lands, and the empty state, which does not show while one runs), and a deleted Category's neighbour in the handler of the deletion, once `flushSync` has closed the sheet. The landings of an Undo take it in a `useLayoutEffect` too, in the commit that removes Undo, pressed or closed by Escape (My-Prompt-Manager-3k82), and a Category's row back from Undo in the commit that shows it; over a Category sheet or the storage warning, Undo's press gives it back into the dialog before Undo leaves (`returnKeyboardToOpenDialog` of `useModalFocus`), and from that press until Enter is let go its repeats press nothing (`ignoreHeldEnter`) (My-Prompt-Manager-zqfe, in the table). The Welcome's Try again gives the keyboard to the primary button before it leaves, in the handler of its press or of the Escape that closes its Notification (`ToastContainer`, to the `landing` its `NotificationSlot` names), and from that press until Enter is let go its repeats press nothing (`ignoreHeldEnter`) (My-Prompt-Manager-o9ro, in the table). The Prompt editor's "This looks familiar" hands the keyboard Keep both had to the Content in a `useLayoutEffect` of the commit that removes the callout, Keep both pressed or the Lookalike taken away by a read, noting while rendering whether the callout has the keyboard; from a press of Keep both until Enter is let go, the key's repeats add no line break there (`ignoreHeldEnter`) (My-Prompt-Manager-3keq, in the table). The Library filter hands the keyboard on within itself: it notes while rendering whether its row has the keyboard, and when a change of the filter takes away the pill or the x that had it, its active pill takes it in a `useLayoutEffect` of the commit that removes that one; with the keyboard outside the row, or on no element, it moves nothing (My-Prompt-Manager-xhtx). It does the same for the cards it filters (`listId`, the card list of `LibraryView`): when a change takes away the card whose control has the keyboard, the active pill takes it in the commit that removes the card (My-Prompt-Manager-21d9, in the table). The keyboard on the active pill follows the active filter when it changes with no press of the user's, in the commit that changes it, as a press or an arrow moves the keyboard to the pill it picks first: a Prompt deleted from the editor leaves the Prompts shown in the commit that closes the editor and stays out of them until its write ends, so with the last Prompt of the active Category the way back gives All the keyboard as the Category's pill leaves; a write that fails brings the Prompt back with its Notification, never before it, and the pill, back and active, takes the keyboard back from All (My-Prompt-Manager-dfai, My-Prompt-Manager-y1k1). A read or a write of the Library leaves the cards in place while it runs, the same elements, so neither a card's control with the keyboard nor an editor opener noted on a card goes with it then; what it brings can still take a card away as it lands, and the active pill takes the keyboard its control had ([Prompt Card](#prompt-card), My-Prompt-Manager-21d9, in the table). The keyboard is on the document for a time after the Welcome's Start empty alone, whose editor opens 250 ms after the step has left (in the table).

The first Category of the user, created, replaces the empty Categories, and with them "Create a category" or the starter that was tapped; "Add category" takes the keyboard in a `useLayoutEffect`, in the commit that removes them, or in the one that closes the Category sheet when it is open (My-Prompt-Manager-brkf), but for a keyboard the user has moved to another element since. Not while an Undo waits on "Create a category": the list takes the keyboard in the commit that shows it, and "Add category" leaves it there (My-Prompt-Manager-b9y9, in the table). It takes it only from what leaves with the empty Categories, or from the sheet "Create a category" opened, noted while rendering the commit that removes them: with the keyboard elsewhere, or on no element, nothing moves, so the Categories tab pressed keeps it as Categories show the empty Categories, then the Categories of a Backup restored from Settings, read as Settings is left (My-Prompt-Manager-4qxy). Over the storage warning of a creation refused for a full storage, whose way back, the starter or "Create a category", leaves with the empty Categories when an Undo brings the first Category back behind it, the warning keeps the keyboard while it is open, and "Add category" takes it in the commit that removes the warning (a `useLayoutEffect`), if the warning has left it on no element (My-Prompt-Manager-4qxy, in the table).

A place asked ahead of time (the first card's Copy after the Welcome, a Notification's action) takes the keyboard only when it is on no element, so a control the user has already reached keeps it; the Welcome's Try again refused again takes it too from the primary button the pressed Try again gave it to, while it is still there (My-Prompt-Manager-o9ro).

| The control that leaves | The keyboard goes to |
|---|---|
| What opened the editor, gone as the editor closes: a card whose Prompt was deleted or edited out of the active Library filter, or saved in the Category another window renamed or deleted, its card back once the save's read lands (My-Prompt-Manager-s4jk), a Most used row whose Prompt was deleted, the empty Library's main action once the first Prompt is written; or no element, the keyboard on none as the editor opened, after the Welcome's Start empty | In the commit that closes the editor, as its sheet starts to leave (My-Prompt-Manager-dfai). In the Library, the active Library filter's pill, or with no Prompt "Write your first prompt", the main action of the empty Library; the last Prompt deleted, the pill while the deletion is written, then "Write your first prompt" in the commit that shows it. In Analytics, the first Most used row left, or the Section's content |
| A Most used row that opened the editor on an id another Prompt bore too, as the editor closes, whatever closes it, Delete prompt included (My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm): a read that gives the later ones ids of their own, as the editor closes after a save refused because the id names another Prompt since, or while it is open (the Undo of a deleted Category), or Delete prompt on the later Prompt under the id, while storage still refuses it an id of its own, can give the row, keyed by that id, to the other Prompt, the same element, which Enter then opened (Copilot 4956454321 and 4957046389 on PR #887) | The Analytics content (`tabIndex={-1}`, out of the Tab order), in the commit that closes the editor, never a row, which such a read can change: its ring a 2px `outline-accent` drawn inside it, its edges being the Section's (`focus-visible:-outline-offset-2`), 6.36:1 on `bg-app` in light, 3.87:1 in dark, and drawn only at a keyboard focus (`:focus-visible`), so a click in the content draws none; it is the same ring the content shows where it takes the keyboard for want of a Most used row (above). Enter there opens nothing, and Tab reaches the Most used rows as the read shows them. In the Library, the card's Edit takes it back: the first of two cards that share an id keeps its key, so its card, and the later one's card leaves as the read lands, the active Library filter's pill taking the keyboard from it (below) |
| Clearing..., in Analytics' Clear history dialog, as the clear ends (My-Prompt-Manager-dwg7): done, the dialog closes and Clear history, which opened it and which the dialog gives the keyboard back to (`useModalFocus`), has gone with the history; failed, the dialog closes as the error screen takes the place of the data, a screen with no control | The Analytics content (`tabIndex={-1}`, out of the Tab order), in the commit that closes the dialog (a `useLayoutEffect` of `AnalyticsTab`), with its ring as in the row above, drawn at a keyboard focus alone. It takes the keyboard from the dialog, or from no element: a click of the backdrop while the history is cleared leaves the keyboard on the document, as Chrome does for a click on what takes no focus. The error screen is that same content, one element with the error or the data, so a later read that clears the error leaves the keyboard on it. Cancel, Escape and a click of the backdrop, the history kept, give it back to Clear history, as before. When that Clear history has gone under the open dialog, with the last use that leaves the 30 days in a side panel left open past midnight, the content takes it on those three too, in the commit that closes the dialog, even once a use counted since has brought another Clear history (My-Prompt-Manager-tysr) |
| A control of the Analytics tab that leaves with what it stands for, with no press on it (My-Prompt-Manager-tysr): in a side panel left open past midnight, the Insertions that leave the 30 days can take a Most used row with them, or, the last one gone, Clear history, View all, Full Dashboard and every row | The Analytics content (`tabIndex={-1}`, out of the Tab order), in the commit that removes the control (a `useLayoutEffect` of `AnalyticsTab`, which notes while rendering whether the Section has the keyboard), with its ring as in the row above. A Most used row that stays keeps the keyboard, whatever its new rank; with the keyboard outside the Section, or on no element, nothing moves |
| Review in Analytics' Tidy up, "Go to the library" of the empty Analytics, "Show all prompts" of an emptied review filter | The active Library filter's pill: after Review, the review filter's, in the commit that shows the Library, while the read Review starts runs (My-Prompt-Manager-xhtx); after "Show all prompts", All; after "Go to the library", whichever filter is active, a Category or Pinned among them, as the Library filter lasts across Sections |
| A pill of the Library filter, or the x of a review filter, that has the keyboard as a change of the filter takes it away: a Category's pill when a read that lands while the pill has the keyboard leaves its Category with no Prompt, as the Undo of a deleted Category's, which takes its Prompts back out of the Default Category, the Library on it (not the deletion of its last Prompt from the editor, whose pill leaves as the editor closes: My-Prompt-Manager-y1k1); the x with the review filter it clears | All, the active pill once the filter is back on it, in the commit that removes the one that had it (My-Prompt-Manager-xhtx) |
| A card's control (Edit, Pin, Copy, Share) that has the keyboard as a change takes its card out of the list: a read that lands and moves its Prompt out of the active Library filter, or finds it deleted from another surface, as the Undo of a deleted Category's, which takes its Prompts back out of the Default Category, the Library on it, after Tab reached the card while the Category came back or after the editor's way back gave the card's Edit the keyboard (My-Prompt-Manager-21d9); a Prompt unpinned from its card, the Library on Pinned | The active Library filter's pill, All once the filter is back on it, in the commit that removes the card (a `useLayoutEffect` of `LibraryFilterBar`, which notes while rendering whether the card list has the keyboard, as for its own row), as the editor's way back gives it to the pill for a card edited out of the active filter (My-Prompt-Manager-dfai); with the last Prompt gone, "Write your first prompt" instead (below); with the keyboard outside the cards, or on no element, nothing moves |
| A Category's row, the Category deleted from its sheet | The next Category's row, else the one before; with no Category of the user's left, "Create a category", the main action of the empty Categories |
| Undo, in the Notification of a deleted Category: pressed, it leaves with its Notification at once, while the Category comes back (My-Prompt-Manager-zqfe) | In the commit that removes Undo, the landing of the screen on display. In Categories, the list of Categories, "Your Categories" (`tabIndex={-1}`, out of the Tab order; its ring a 2px `outline-accent` 2px outside the card, 6.36:1 on `bg-app` in light, 3.87:1 in dark), or with no Category of the user's "Create a category", while the Category comes back; then the Category's row, in the commit that shows it, if the keyboard is still where it waited; a starter Category created meanwhile that arrives first takes the empty Categories away, and "Create a category" with the keyboard: the list waits instead, in the commit that shows it, and "Add category" leaves it there; a keyboard the user moved off "Create a category" meanwhile is no longer the Undo's: it stays where the user put it, or, on the starter pressed, goes to "Add category" as for any first Category, and neither the list nor the row takes it back (My-Prompt-Manager-b9y9); where the Undo merges the Category into the one that held its name at the deletion, only cleaning making the names meet (My-Prompt-Manager-7aim), the row of that one, which its Prompts went into, in the commit after the Undo is stored, and the wait ends there; merged into the Default Category (the Undo of a Category whose name meets Uncategorized, ignoring case, only once cleaned of Hidden characters and trimmed, as " Uncategorized" or UNCATEGORIZED and a zero-width space), whose row takes no keyboard and which the empty Categories show in no row, the list, or "Create a category" in the empty Categories, keeps it, and takes it when it is on no element, as the Categories come back after Error Loading Data; the wait ends there too (My-Prompt-Manager-yqhd). In the Library, its active Library filter's pill; with no Prompt, the pill while the Undo's reads run, then "Write your first prompt" as the empty Library shows again. In Analytics or Settings, where the Category does not show, the Section's tab. Over the editor, the editor's control that had the keyboard before Undo (Undo, in the room the editor makes under its bar, is not one of them: My-Prompt-Manager-apyz), or its first field when that control has gone; while the editor saves, the same: its control that had the keyboard keeps it, waiting with the editor, Save or Delete prompt `aria-disabled`, a field read-only, whether the save then works or fails (My-Prompt-Manager-9lfg, My-Prompt-Manager-b9y9). Over a Category sheet or the storage warning, which keep Tab inside so Undo is reached with the pointer, back into it as Undo is pressed: its control that had the keyboard before Undo, else the one it opens on (a Category sheet's name, the warning's Continue); the list and the row do not wait, and once the sheet closes its own way back applies (its opener, or "Add category" for the first Category of the user's). Over Error Loading Data, Try again; then, as the read the Undo starts takes the screen away, the landing of the Section that comes back, a Category's row in Categories (merged into the Default Category, the list, or "Create a category" in the empty Categories); Try again pressed instead, its own landing (below), the row passed over. With the keyboard on an element as Undo leaves (a click that did not move it), the list, the row and the editor leave it there; a Section changed meanwhile ends the wait. An Enter held on Undo: from the press until it is let go, its repeats press nothing, so they neither open the row's sheet nor add line breaks to the editor's Content. A read after the Undo that fails: Try again (below), over the editor once it closes (My-Prompt-Manager-s4jk). Escape on Undo closes the Notification, and the Category stays deleted (My-Prompt-Manager-3k82): the same landing, in the commit that removes Undo, which waits for no row and ends there: in Categories the list, or "Create a category" in the empty Categories; over Error Loading Data, Try again; over a Category sheet, back into it, on its control that had the keyboard: the same Escape closes it, and its own way back follows, but a busy sheet, while a create, save or deletion runs or the hold of its failure lasts ([Category Sheet](#category-sheet)), ignores Escape and keeps the keyboard until it closes. Over the storage warning, the warning hears the Escape first: it closes and gives the keyboard straight back to the control that opened it (the editor's Save, for one), before the Notification reads where the keyboard was, so nothing else moves it; while its data clears it ignores Escape, and the keyboard goes back into it. An Escape held on Undo: from the press until it is let go, its repeats reach nothing (`ignoreHeldEscape`), so the editor neither asks "Discard changes?" nor closes; over the storage warning that Escape closes, they reach the control the warning gave the keyboard to, where the editor can ask "Discard changes?" |
| "Import a backup" of the empty Library, gone with it as Settings opens (My-Prompt-Manager-brkf) | The tab of Settings while Settings is read, in the commit that removes the button, then Import, in the commit that shows it, if the keyboard is still on that tab or on no element; another Section chosen meanwhile ends it. The Enter that pressed it, still held, opens no file chooser from Import (`ignoreHeldEnter`, My-Prompt-Manager-2vqm) |
| A control of another Section, gone with it as Cmd/Ctrl+K brings the Library back (My-Prompt-Manager-brkf) | The search field, in the commit that shows it |
| Back or the title of the Welcome's step, gone as the step changes (My-Prompt-Manager-brkf) | The title of the step that comes, in the commit that shows it |
| "Create a category" or a starter, gone with the empty Categories once the first Category of the user is created | "Add category", in the commit that removes them, or, a Category sheet open, in the one that closes it (My-Prompt-Manager-brkf); with the keyboard outside the empty Categories and their sheet, or on no element, nothing moves; over the storage warning of a creation refused for a full storage, the warning keeps it, and "Add category" takes it in the commit that removes the warning (My-Prompt-Manager-4qxy) |
| "New category" of the Prompt editor, pressed: the new Category row takes its place (My-Prompt-Manager-vc2r) | The row's name, in the commit that shows the row (a `useLayoutEffect`) |
| The new Category row of the Prompt editor, closed by the Category it created while its name or one of its buttons has the keyboard (My-Prompt-Manager-3c3i) | The chip chosen, in the commit that shows it (a `useLayoutEffect`): the Category created's, or the chip the user picked while it was created (My-Prompt-Manager-n0fr); with the keyboard outside the row, it stays where it is. The repeats of an Escape held since the create ran do not reach the editor from that chip ([Loading State](#loading-state), My-Prompt-Manager-oaa2) |
| The new Category row of the Prompt editor, closed by Cancel or Escape while its name or one of its buttons has the keyboard (My-Prompt-Manager-vc2r): Escape closes it from its name and from Change color, Add and Cancel alike (My-Prompt-Manager-oaa2) | "New category", back in its place, in the commit that closes the row (a `useLayoutEffect`); with the keyboard outside the row, it stays where it is. An Escape held does not reach the editor from "New category": from its press until it is let go, its repeats are ignored (`ignoreHeldEscape`, as `ignoreHeldEnter` for an Enter held on Add Site, below), so they neither ask "Discard changes?" nor close the editor; the next Escape does |
| A Category chip of the Prompt editor, when a read of the Categories takes it away: its Category deleted in another window, the keyboard on its chip, not picked, as the editor's save reads them again (My-Prompt-Manager-s4jk) | The chip chosen, or, the Category chosen not among them, the first chip, which has the tab stop, in the commit that removes the one that had it (a `useLayoutEffect` of `CategoryChips`, which notes while rendering whether a chip has the keyboard, as `PromptEditor` does for its callout); while the save runs and as "Saved" shows, it waits there with the editor. With the keyboard outside the chips, it stays where it is. A Category renamed keeps its chip, the same element, and the keyboard |
| A tile of the method chooser of Add a custom site, Manual Configuration or Import Configuration, pressed while the chooser has the keyboard: the chooser goes as what it opens takes its place (My-Prompt-Manager-nzbl) | The first field of what it opens, in the commit that shows it (a `useLayoutEffect` in `SiteIntegrationSection`), never the document: the form's Website URL, or the import drawer's code field, where the code is pasted, though the drawer's Clear comes before it when the drawer holds a code. An Enter or a Space held on the tile types nothing there (`ignoreHeldEnter`, `ignoreHeldSpace`): in the code field, each repeat of an Enter was a new line. With the keyboard outside the chooser, it stays where it is |
| The way to add a custom site in Settings, closed by the user while one of its controls has the keyboard: the Cancel of Add a custom site's form, of its method chooser or of the import drawer, or the drawer's Clear, which closes it too (My-Prompt-Manager-nzbl) | "Add a custom site", which opened it, in the commit that closes it (a `useLayoutEffect` in `SiteIntegrationSection`), never the document; with that row turned off meanwhile (the current tab's site added from another surface), the last switch of the card. An Enter or a Space held on Cancel presses nothing there (`ignoreHeldEnter`, `ignoreHeldSpace`); with the keyboard outside the way, it stays where it is |
| "Add a custom site" in the side panel, turned off (`disabled`) with the keyboard on it, as the user goes to a tab whose site is already integrated (My-Prompt-Manager-uhbg) | The switch of the row above, the last of the card, in the commit that turns the row off (a `useLayoutEffect` in `SiteIntegrationSection`), as for a way closed with the row off (above). An Enter or a Space held on the row presses nothing there (`ignoreHeldEnter`, `ignoreHeldSpace`). The page the user went to keeps the window's focus |
| Keep both, in "This looks familiar" of the Prompt editor, as the callout leaves: pressed with Enter, Space or the pointer, which hides the callout, or with the keyboard on it as a read of the Library takes the Lookalike away: the read of an Undo pressed with the pointer in the editor's room, after its landing gave Keep both the keyboard back, finding the Prompt pointed out deleted, or edited below 60% alike, in another window (My-Prompt-Manager-3keq) | The Content, the field the callout is about, just before it in the Tab order, the caret where the user left it, in the commit that removes the callout (a `useLayoutEffect` of `PromptEditor`, which notes while rendering whether the callout has the keyboard, as `LibraryFilterBar` does for its row); with the keyboard outside the callout, it stays where it is. An Enter held on Keep both adds no line break to the Content: from the press until it is let go, its repeats are ignored (`ignoreHeldEnter`). Cmd+S on Keep both gives the keyboard to Save instead, as the save hides the callout ([Loading State](#loading-state), My-Prompt-Manager-l5g8) |
| Add a custom site's form, closed by the site it added while one of its controls has the keyboard: Add Site, once Chrome has granted the permission and the site is saved (My-Prompt-Manager-hwzy) | The switch of the site added, in the commit that closes the form (a `useLayoutEffect` in `SiteIntegrationSection`), as the new Category row gives it to the chip chosen once it has created its Category; "Add a custom site" would not do, as it turns off when the site added is the current tab's. With no switch to take it, "Add a custom site"; with the keyboard moved out of the form meanwhile, it stays where it is. A key held on Add Site does not reach the switch: from the landing until it is let go, the repeats of an Enter press nothing (`ignoreHeldEnter`), and those of a Space pressed on the busy "Adding Site..." and still held as the form goes arm nothing (`ignoreHeldSpace`), so the key let go presses nothing either (My-Prompt-Manager-sd84, as for Remove, My-Prompt-Manager-vx3b); neither saves the site off. Nor does a key that answered Chrome's prompt and is still held, which the page never heard go down (on macOS Space presses the prompt's button as it goes down): its guard waits for the next key the page hears, and turns on if that is a repeat of it (My-Prompt-Manager-xjcn) |
| The import's preview, closed with the import drawer by the configuration it imported while Import Configuration or Replace & Import has the keyboard, once Chrome has granted the site and it is saved: Preview Configuration, which opened the preview and would take the keyboard back (`useModalFocus`), goes with the drawer (My-Prompt-Manager-sd84) | The switch of the site imported, as for Add Site, in the commit that closes the preview and the drawer (the same `useLayoutEffect` of `SiteIntegrationSection`); after Replace & Import, the switch of the site replaced, whose row stays, last of the custom sites. With no switch to take it, "Add a custom site". The keyboard on no element as the import ends, after a press on the backdrop while it ran, goes there too. A key held on the import presses nothing there: the repeats of an Enter are stopped (`ignoreHeldEnter`), and those of a Space pressed on the busy "Importing..." and still held as the preview goes (`ignoreHeldSpace`), which would arm the switch so that the key let go presses it; so neither saves the site off, nor does a key that answered Chrome's prompt and is still held, as for Add Site |
| The switch that asks Chrome again for the access to a Custom site, gone once the access is back, given there or in Chrome (My-Prompt-Manager-tr4z) | The site's own switch, in the commit that removes the other (a `useLayoutEffect` in `CustomSitesList`); with the keyboard elsewhere, nothing moves. An Enter or a Space still held presses nothing there |
| A custom site's row in Settings, as it goes with the keyboard on its ⋯ button, on its switch or in its open menu: its Remove saved (Remove gives the keyboard back to the ⋯ button as the menu closes, which keeps it while the removal saves, and after a removal that fails), or the site removed from the other surface (My-Prompt-Manager-2pfa) | The row that takes its place, as a deleted Category's row gives it to the next Category's: the ⋯ button of the custom site after it, else of the one before it; with no custom site left, "Add a custom site", or, while that one is off (the current tab's site is a Platform), the switch of the row above, the last Platform's. The current tab's own custom site removed turns "Add a custom site" on in that same commit (`usePickerWindow` reads whether the tab's site is integrated from the sites it renders), so it takes the keyboard. In the commit that removes the row (a `useLayoutEffect` of `SiteIntegrationSection`, which notes while rendering whether the row, or its menu, which a portal puts outside it, has the keyboard, through the rows' ids); with the keyboard outside the row, or on no element, it stays where it is. A key held on Remove presses nothing there: the repeats of an Enter are stopped (`ignoreHeldEnter`), and those of a Space (`ignoreHeldSpace`), which would arm the control so that the key let go presses it; so neither opens the way to add a site nor turns a Platform on. Nor does a key pressed on the row's ⋯ button or switch while the removal saves, or as the other surface removes the row, and still held as the row goes: the landing asks for both guards as it takes the keyboard. The guard of a key the page heard go down and not let go turns on at once; the other waits for the next key the page hears, turns on if that is a repeat of its own (a key pressed where the page could not hear it), and is dropped at any other, adding no listener (My-Prompt-Manager-xjcn). Another key pressed while one is held (Shift) leaves its guard on; the key let go, or pressed afresh, ends it |
| The search, New or the Library filter, gone with the last Prompt when a read finds the Library empty, as Review's read when every Prompt was deleted from another surface meanwhile, its pill having the keyboard (My-Prompt-Manager-xhtx) | "Write your first prompt", the main action of the empty Library, in the commit that shows it |
| The Welcome's last step | With Packs, the first card's Copy, as the cards show; with Start empty, the title field of the editor on a new Prompt, as it opens 250 ms later, the keyboard on the document until then (see [Welcome exit](#welcome-exit)) |
| Try again, in the Notification of a refused add of the Packs on the Welcome's last step: pressed, it leaves with its Notification as the add runs again; Escape closes the Notification with it | The primary button, "Add N prompts", the same add with the same Packs (the Packs are locked while it runs, and a Pack toggled hides the Notification), in the handler of the press or of the Escape, before the pill leaves (My-Prompt-Manager-o9ro). A press while the add runs does nothing. Then, pressed: the first card's Copy, as the cards show, or, the add refused again, the new Notification's Try again, which takes it back from the primary button (`focusAction`, in a passive `useEffect`, My-Prompt-Manager-5lf), not from a control the user has moved it to meanwhile; an Enter held on Try again presses nothing with its repeats until it is let go (`ignoreHeldEnter`), neither the primary button nor the new Try again. Escape: the primary button keeps it, where Enter tries again; the Welcome hears no Escape, so the repeats of one held reach nothing |
| The screen Error Loading Data replaces, when a control of it has the keyboard as Error Loading Data takes its place (My-Prompt-Manager-648m), as after the Welcome's exit from its button, with Packs whose read fails or Start empty over an opening whose read failed; after a Category deleted or renamed, or a Section left from Settings by its tab, whose read fails; after Cmd+K from Settings, its read failing once the search field has the keyboard; after Review in Analytics' Tidy up, or a review the side panel takes, whose read fails: the review filter's pill has the keyboard by then, taken in the commit that shows it (My-Prompt-Manager-xhtx); after an Undo of a deleted Category whose read fails: the Undo's landing (above) has the keyboard by then (My-Prompt-Manager-zqfe); as the Prompt editor closes, by Cancel, Discard, Save or Delete prompt, a read having failed under it: the screen waits until then, and the editor's control has the keyboard (My-Prompt-Manager-s4jk) | Try again, in the commit that shows the screen, its ring drawn as for any keyboard focus. Not from a Notification's action: the Notification shows on over Error Loading Data, in the pill floating over it, and its action, shown anew there, takes the keyboard back in the same commit (`ToastContainer`), before App's own layout effect, which gives Try again the keyboard only when it is on no element; so the keyboard stays on that action (Undo), and Try again does not take it (My-Prompt-Manager-og9g) |
| Try again, its read done | The Section that comes back: in the Library, its active Library filter (All at an opening), or with no Prompt "Write your first prompt", or after the Welcome's exit with Packs the first card's Copy, or after Start empty the title field of the editor on a new Prompt, which waited behind the screen and opens over the empty Library; in another Section, its tab |

At a plain opening no control has the keyboard, and Error Loading Data leaves it on no element, where a normal opening leaves it: the first Tab reaches Try again. While Try again reads, and when its read fails again, it keeps the keyboard (see [Loading State](#loading-state)). It takes the keyboard while the Enter that brought the screen can still be down, so, as the Copy after the Welcome, it ignores a repeated Enter (`event.repeat`): the held Enter that brought the screen does not press it.

#### When the control with the keyboard moves

A change that moves a card within the Library's list, not out of it, keeps the keyboard on the card's control: React reorders the nodes, the card's own or those around it; the control keeps the keyboard or gets it back, and the list's scroll stays where it was, which can leave the control out of view, its ring unseen (WCAG 2.4.11). Under All, pinned Prompts come first: Enter on the top card's Unpin sends the card to the end of the list, and Enter on the bottom card's Pin sends it to the top. So the list scrolls to the card in the commit that moves it (`scrollIntoView({ block: 'nearest' })`, `useKeyboardInViewOnMove` in `LibraryView`), with 12px clear around it, the list's gap and padding (`scroll-my-3` on each item), smoothly, and at once under `prefers-reduced-motion`. When the card and its 12px are taller than the list shown, as in a side panel 420px high, the list moves the control alone, the nearest way, 4px clear of the edge for its ring, the widest of the focus classes (My-Prompt-Manager-5pz8). The rule is `:focus-visible`, Chrome's mark of a keyboard focus, not whether a ring shows: a click on a Pin the keyboard did not reach with Tab, one that did not have the keyboard or one an earlier click gave it to, leaves it without `:focus-visible`, and the list stays where the user left it, though the Pin draws its ring (`focus-interactive` draws on `:focus`); a click on the Pin that has the keyboard, reached with Tab, leaves it `:focus-visible`, and the list follows the card. Nothing scrolls while the control's ring stays in view, when its card keeps its place in the list, or with the keyboard outside the cards.

A Section's room for the Notification moves its content down as it opens under the header, by the pill and its spacing (59.7px for "Prompt copied" at 340px, more as the pill grows a line at a time under 360px): Enter on the lowest whole Copy of the Library, 23px above the list's bottom at 340px, sent the Copy 28px past the list as "Prompt copied" showed, its centre on the tab bar. So as the room opens, or grows for a taller Notification, in the commit that lays it out, before the paint, the Section's scroller moves down by what the ring of the control with the keyboard in it runs past its bottom (4px around its box, as above), up to the whole pixel, smoothly, and at once under `prefers-reduced-motion` (`keyboardInView` of `NotificationSlot`, which `SectionHeader` and `ViewHeader` pass; `bringKeyboardRingIntoView`; My-Prompt-Manager-og9g). It takes back what the room did, no more: it moves by what the room pushed the content down at most, so a ring the user had left cut at the bottom stays as cut, and one left wholly under it moves nothing; and never up, nor the ring's top out of view: a control already cut at the top, as one taller than the scroller can be, stays where it is. So Undo of the last Category refused by a full storage, the keyboard on the list's card, taller than the scroller, and the list at its end, leaves the list there as the room grows for the refusal, where it once went to the top of the card. A smooth scroll replaces the one under way from where it stands: when the room grows again before the first scroll has ended (a taller Notification within about 130 ms, as when the clipboard refuses Share, then Copy), what is left of it counts with the new growth, so the ring ends whole; not once the user has scrolled back meanwhile. The same rule, `:focus-visible`: a click on Copy leaves the list where the user left it, the Copy pushed down. A text field and a `<select>` match `:focus-visible` after a click too (Chrome: they take the keyboard's next keys), so one near the bottom of Settings' list, such as Sort prompts by, is kept in view as the room opens, on purpose: the next key goes to it. Nothing scrolls while the ring stays in view, while the room keeps its height (the next Notification no taller), or with the keyboard outside the Section's scroller (the search field, the tab bar, the Notification's own Undo, the Prompt editor that Cmd/Ctrl+S closes from its Content, still holding the keyboard as the Section's room opens: its scroller, rendered after the Section, is not the Section's, and it is `inert` from the commit that closes it). At 320px, the Category row that takes a deleted Category's keyboard ends with its box whole inside the list, at its edge: `CategoryManager` closes the sheet (`flushSync`), which opens the room, then calls the row's `focus()`, which scrolls the row into view as it takes the keyboard; its ring, drawn 3px inside it (`CATEGORY_ROW_FOCUS_CLASSES`), shows whole, so the room has nothing to move (as it opened, the keyboard was still in the sheet; a ring counted 4px around the box would run 4px past). The Prompt editor's room and the Welcome's do not do it.

The list's scroller opts out of scroll anchoring (`[overflow-anchor:none]` on its `main`). Chrome's anchoring keeps a node of the list in place across a change by moving the scroll, and at a reorder that node can be a card the change moved: under a search, it scrolled the list from 44 to 0 when Bravo's Unpin sent it second, though its Pin's ring was in view at 44 (in the popup the Pin then fell out of view, and the list scrolled on to 149); from 885 to 8 at a click on the bottom card's Pin; and from 843 to 0 in one jump at Enter on that Pin, where the list should have scrolled smoothly. Without anchoring, the list moves at a reorder only when the rule above moves it.

### ARIA Labels

All interactive elements MUST have appropriate ARIA labels:

```tsx
<button aria-label="Copy prompt to clipboard">
  <svg aria-hidden="true">{/* Icon */}</svg>
</button>

<input
  type="search"
  aria-label="Search prompts"
  aria-keyshortcuts="Meta+K"
/>

<article aria-labelledby="prompt-title-123">
  <h3 id="prompt-title-123">Prompt Title</h3>
</article>
```

### Keyboard Navigation

- **Tab:** Navigate between interactive elements
- **Enter/Space:** Activate buttons and toggles
- **Escape:** Close modals and dropdowns
- **Arrow keys:** Navigate within menus and lists

A `Dropdown` menu (`src/components/Dropdown.tsx`) opened with Enter or Space puts the keyboard on its first enabled item, or on the menu itself when every item is disabled. Opened with a mouse click, it puts the keyboard on the menu itself, so no item shows the fill of focus, and ArrowDown or Home then reaches the first item, ArrowUp or End the last (My-Prompt-Manager-l5eq). The menu draws no ring of its own, Chrome's included (`focus:outline-none`): its items show the keyboard. A click no pointer made (`event.detail` 0, as a screen reader activates a button) opens it as the keyboard does. ArrowDown on its closed button opens nothing. An item chosen, with Enter, Space or a click, gives the keyboard back to the button as the menu closes, in the press, as Escape does, unless its action has put it elsewhere (My-Prompt-Manager-2pfa); a custom site's Remove then hands it on as its row goes (table above). A key held down presses one thing: an Enter or a Space held on the button opens the menu on its first item, and its repeats press nothing there; from an item pressed with Enter or Space, its repeats press nothing until it is let go (`ignoreHeldEnter`, `ignoreHeldSpace`), neither the button nor the control Remove's row hands the keyboard to: a Space's repeats would arm that control, and the key let go would press it (My-Prompt-Manager-vx3b). Other keys pressed while it is held, Shift among them, leave that on; a fresh press of the key ends it. The button ignores the repeats of a key held on it, so a Dropdown with content of its own, which leaves the keyboard on the button, opens once. Tab and Shift+Tab close the menu, as a native one does: the button takes the keyboard back and the browser's own Tab, not prevented, moves it on to the control after the button or before it. Its items are out of the Tab order (`tabIndex={-1}`), reached with the arrows.

**What's new** (`src/components/whatsNew/WhatsNewSheet.tsx`) adds keys of its own while it is open:

| Key | Does |
|---|---|
| `1`…`9` | Presses the Feature tile of that number, as a click would: What's new closes and the tile's destination opens. The Feature tiles that open something are numbered from 1 in display order, the hero first (`data-whats-new-tile-index`, announced through `aria-keyshortcuts`); a Critical fix and a Feature without destination have no number. A number beyond the count does nothing, and so does a digit typed with Cmd, Ctrl or Alt or in a text field |
| `Enter` | On a focused Feature tile, opens it (the button's own activation); anywhere else, Got it included, closes |
| `Escape` | Closes |
| `Tab` / `Shift+Tab` | Cycle through the scrolling body, the Feature tiles and Got it, inside the sheet. The body takes the keyboard itself (`tabIndex={0}`, the region "Release notes", an inset `focus-visible` outline in `outline-accent`, with no `focus:outline-none`, which would turn that outline off), so notes with no tile to focus, only Critical fixes, still scroll with the arrow keys. The focus starts on Got it and goes back where it was on close, unless the destination takes it: the editor's title field, the Library's search field |

**Example:**
```tsx
<button
  onClick={handleClick}
  onKeyDown={(e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleClick();
    }
  }}
>
```

### Color Contrast

**WCAG 2.2 AA, and the project's rule for focus rings:**
- Text: 4.5:1 (1.4.3 Contrast (Minimum)), but for its Incidental exception: "Text or images of text that are part of an inactive user interface component, that are pure decoration, that are not visible to anyone, or that are part of a picture that contains significant other visual content, have no contrast requirement." The label of an unavailable button (`text-on-accent-unavailable`, under 3:1) is such text.
- Large text: 3:1. WCAG's large text is "at least 18 point or 14 point bold", and "1pt = 1.333px" ([Understanding 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)): 24px, or 18.7px bold (the Understanding page rounds 14pt to "approximately 18.5px"). Text of 18px is not large, bold or not (18px is 13.5pt): it takes 4.5:1.
- User interface components and their states: 3:1 against the colors beside them (1.4.11 Non-text Contrast), for the "Visual information required to identify user interface components and states, except for inactive components or where the appearance of the component is determined by the user agent and not modified by the author". [Understanding 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) says what an inactive component is: "An inactive user interface component is visible but not currently operable." A busy button ([Loading State](#loading-state)) and an unavailable one ([Unavailable State](#unavailable-state)) are inactive: WCAG 2.2 AA holds none of their colors to 3:1.
- Parts of graphics required to understand the content: 3:1 against the colors beside them (1.4.11), with an exception of their own: "except when a particular presentation of graphics is essential to the information being conveyed".
- Focus rings: 3:1 against the surface behind the control, on every control that draws one. On an active control it is 1.4.11's rule: "the visual focus indicator for a component must have sufficient contrast against the adjacent background when the component is focused" (Understanding 1.4.11, Relationship with Focus Visible). On a busy or unavailable control it is the project's own rule, not WCAG 2.2 AA's. The Intent of Understanding 1.4.11 says "Note that this requirement does not apply to inactive user interface components", and its User Interface Components paragraph, which holds a focused state to 3:1 ("Also, any visual information necessary to indicate state, such as whether a component is selected or focused must also ensure that the information used to identify the control in that state has a minimum 3:1 contrast ratio"), opens "Unless the control is inactive".

**Verified by `src/theme/__tests__/tokens.test.ts`, in light and dark.** A row holds each color of its first column, on each surface of its second, to the contrast of its third. The table names the pairs of two tokens in the file's contrast tables, the ones its `CHECKED_PAIRS` lists, and only those: the file fails when a pair of those tables is missing here, a pair named here is in none of them, or a line of it cannot be read, so a pair added to one is added to the other in the same change. Every line of the table, from its header to the next blank line, starts with `|`; the header has as many cells as the separator under it; and each line after the separator is a row: names in backticks, then `N:1`. A contrast the file asserts outside those tables is not compared (see Guardrail tests in [testing/guardrails.md](./testing/guardrails.md)). The pairs a Pack draws in its own colors, which are not tokens, are named under the table.

| Color | On | At least | What it draws |
|---|---|---|---|
| `text-primary`, `text-secondary`, `text-tertiary` | `bg-app`, `bg-card`, `bg-subtle` | 4.5:1 | Text on the three surfaces |
| `text-primary` | `bg-highlight` | 4.5:1 | A search match, in a Prompt's title and preview |
| `text-primary`, `text-secondary` | `bg-accent-selected` | 4.5:1 | A hovered tile of What's new: the hero sentence, a title, a description |
| `text-tertiary` | `bg-muted`, `bg-raised` | 4.5:1 | The logo square of a Platform switched off; empty states and dashed panels |
| `text-on-accent` | `bg-accent`, `bg-accent-hover`, `bg-danger`, `bg-danger-hover` | 4.5:1 | Primary and destructive buttons, at rest and hovered |
| `text-on-welcome-primary` | `bg-welcome-primary` | 4.5:1 | The Welcome's primary button |
| `text-accent` | `bg-accent-subtle`, `bg-accent-selected`, `bg-card` | 4.5:1 | Info boxes; in What's new, the "New in" pill, the hero's Variable pills (`bg-card` once the hero is hovered) and the Feature icons |
| `text-accent-strong` | `bg-accent-selected` | 4.5:1 | The text of a chosen item; the name typed in the Welcome's blank |
| `text-success` | `bg-success-subtle` | 4.5:1 | A success message; the Fixed pill of What's new |
| `text-warning` | `bg-warning-subtle`, `bg-card` | 4.5:1 | A warning banner; Review, the `bg-card` pill of the Tidy up callout |
| `text-danger` | `bg-danger-subtle` | 4.5:1 | An error banner and message |
| `text-callout` | `bg-callout` | 4.5:1 | The text of the Tidy up callout |
| `text-on-inverse`, `text-on-inverse-strong`, `text-on-inverse-muted` | `bg-inverse` | 4.5:1 | Text on `bg-inverse`: the Notification's message, the day labels of the Analytics hero |
| `text-on-inverse-mark` | `bg-inverse-mark`, `bg-inverse-alert` | 4.5:1 | The glyph on the Notification's round |
| `border-input` | `bg-app`, `bg-card`, `bg-subtle` | 3:1 | Field outlines, the off track of a switch, the unpinned star; the Welcome's Back and unselected Packs |
| `bg-accent` | `bg-card`, `bg-subtle` | 3:1 | A primary button or a setting that is on, on a card; the Welcome's active dot |
| `bg-welcome-primary` | `bg-subtle` | 3:1 | The Welcome's primary button, against its screen |
| `bg-step-dot` | `bg-subtle` | 3:1 | An inactive dot of the Welcome |
| `bg-warning` | `bg-card` | 3:1 | Warning bars and marks, graphics only |
| `text-pin` | `bg-card` | 3:1 | The filled star of a Pinned Prompt |
| `text-primary` | `bg-accent-subtle` | 3:1 | The Welcome's close glyph, hovered |
| `border-blank` | `bg-card` | 3:1 | The underline of the Welcome's blank |
| `bg-inverse-mark`, `bg-inverse-alert` | `bg-inverse` | 3:1 | The Notification's round: a confirmation's, a failure's |
| `text-on-inverse-dim` | `bg-inverse` | 3:1 | The 0 of the empty Analytics hero, 46 px: large text only |
| `border-inverse-blank` | `bg-inverse` | 3:1 | The dashed blank of the Welcome's ink card (decorative) |
| `text-tile-blue`, `text-tile-pink`, `text-tile-violet` | `bg-app` | 3:1 | The tiles of the empty Categories illustration |
| `--scrollbar-color-thumb` | `bg-app`, `bg-card`, `bg-subtle`, `bg-raised`, `bg-muted`, `bg-warning-subtle`, `bg-danger-subtle` | 3:1 | The scrollbar thumb; on the last two, the list of skipped items of an import report |
| `outline-accent` | `bg-app`, `bg-card`, `bg-subtle`, `bg-raised`, `bg-callout`, `bg-warning-subtle`, `bg-danger-subtle` | 3:1 | The focus ring of `focus-primary`, `focus-secondary` and `focus-interactive`, and of `ROW_CONTROL_RING_CLASSES`, on `bg-card` inside its Settings row or Category row; on `bg-raised`, the controls of Add a custom site's dashed panels: the method chooser, the form's Add Site and Cancel, the import drawer's Preview Configuration and Cancel; and the import preview's content and the Analytics content, each with its ring drawn inside it |
| `ring-accent` | `bg-app`, `bg-card` | 3:1 | The focus ring of `focus-input` |
| `outline-danger` | `bg-app`, `bg-card` | 3:1 | The focus ring of `focus-danger` |

- A focus ring lies on the surface behind its control, so a control that draws one on another surface adds that pair to `tokens.test.ts` and to this table.
- `border-input` is checked on `bg-app`, `bg-card` and `bg-subtle`, where a field, a switch, the unpinned star, the Welcome's Back and an unselected Pack sit. It is under 3:1 on `bg-muted`, the hover of a neutral element (2.95:1 in light, 2.91:1 in dark), in an info box, `bg-accent-subtle` (2.92:1 in both), on `bg-accent-selected` (2.79:1 in light, 2.54:1 in dark), on `bg-highlight` (2.73:1 in light, 1.87:1 in dark), on `bg-danger-subtle` in light (2.98:1) and on `bg-inverse` in dark (1.98:1). A control that draws it on another surface adds that pair to `tokens.test.ts` and to this table.
- The scrollbar thumb is checked on every surface something scrolls on, and on `bg-muted`. In dark it is under 3:1 on `bg-inverse` (2.28:1), `bg-highlight` (2.16:1) and `bg-accent-selected` (2.93:1), where nothing scrolls; an area that scrolls on another surface adds that pair to `tokens.test.ts` and to this table.
- Each Pack of the Welcome draws in its own colors (`src/welcome/packColors.ts`), on its tint: the Category chip's, over `bg-card`. `tokens.test.ts` checks them for every Pack, in light and dark: its name and count at 4.5:1 on its tint; its color at 3:1 as a selected Pack's border on `bg-subtle`, as its check round on its tint, and as an unselected Pack's dot on `bg-card`; and `text-on-pack-check`, the glyph of the check, at 3:1 on that round.
- `text-faint` is under 3:1 in light, 1.86:1 to 2.15:1 on `bg-app`, `bg-card`, `bg-subtle`, `bg-raised` and `bg-muted` (3.25:1 to 4.35:1 in dark, still under the 4.5:1 of text): decorative and disabled content only.
- `bg-accent-unavailable` and `text-on-accent-unavailable` are under 3:1: the colors of an unavailable button or switch only, whose focus ring keeps the accent. `tokens.test.ts` holds them to `bg-accent` and `text-on-accent` at 45% on `bg-card`.

### Forced Colors

A user who turns on a contrast theme, as Windows' high contrast themes, puts Chrome in forced colors (`@media (forced-colors: active)`): it draws the page in the user's palette, the CSS system colors. In [CSS Color Adjustment](https://www.w3.org/TR/css-color-adjust-1/) (3.1), each color property, `color`, `background-color`, `border-color` and `outline-color` among them, "if its computed value is a color other than a system color, its used value is instead forced to a system color", a background keeping "its alpha channel"; and "box-shadow and text-shadow compute to none". On an HTML element every color but a system color is forced, a token's among them, so what a color alone says is lost there. An `<svg>` is the exception: "In order to not break SVG content, UAs are expected to add the following rules to their UA style sheet", among them `svg|svg { forced-color-adjust: preserve-parent-color; }` (3.2). Under it, "if the color property inherits from its parent", it "computes to the used color of its parent’s color value"; "In all other respects, behaves the same as none", and under `none` "The element’s colors are not automatically adjusted by the UA in forced colors mode." So an `<svg>` keeps a color it sets itself, and only a color it inherits is forced: the folder icon of Your Categories, `text-accent` on its `<svg>`, keeps the accent of the app's theme while its heading beside it is forced (My-Prompt-Manager-typv).

- An `aria-disabled` button, busy ([Loading State](#loading-state)) or unavailable ([Unavailable State](#unavailable-state)), takes `GrayText` for its label and border, as Chrome draws a `disabled` button: without it the unavailable Create drew as the available one (My-Prompt-Manager-sm68). One unlayered rule of `src/popup.css` gives it, so it wins over every Tailwind utility that is not important; it names the system color, not a token, as on an HTML element a system color an author sets is the one color left as it is.
- A filled button, one drawn by its fill alone with no border (the [Primary](#primary-button), [Danger](#danger-button) and [Small Action](#small-action-button-copy) buttons, the round Copy, Share and Clear search, Tidy up's Review, Save once saved, a Notification's action, the Welcome's primary), loses its shape there: its fill is forced to `ButtonFace`, which is `Canvas` in Chrome's palettes, and it reads as a bare word. It shows a 1px edge in its label's color (My-Prompt-Manager-uqdb): `ButtonText`, or `GrayText` on an `aria-disabled` or `disabled` one. The edge is an outline 1px inside its box (`outline: 1px solid currentColor; outline-offset: -1px`), which takes no room, so nothing moves. One rule of `src/popup.css` gives it to a `button` filled by one of the tokens those buttons use, `bg-accent`, `bg-accent-unavailable`, `bg-danger`, `bg-accent-subtle`, `bg-subtle`, `bg-card`, `bg-success-subtle`, `bg-inverse-action` and `bg-welcome-primary`: a button filled by another token adds it to that list. A switch is left out (`role="switch"`): its fill is its state, not its shape, and `Switch` draws its edge and state itself (below). The rule is in the base layer and leaves out a button with the keyboard (`:focus-visible`), so a focused button draws its focus ring in place of its edge: the ring of its focus class or utility, or Chrome's own on a button that has none, which Chrome draws 2px wide across the button's edge, in `Highlight`. The import's Preview Configuration and Add Site, which had none, take `focus-primary` (My-Prompt-Manager-4i65). A ring drawn as a box-shadow is dropped there, so a filled button whose focus is one adds an outline in `Highlight` for forced colors: the Notification's action (Undo), whose `focus-visible:ring-2` takes `forced-colors:focus-visible:outline-solid forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-[Highlight]`. A utility that clears the outline on any focus (`focus:outline-none`) wins over the base layer, and would take the edge off a button focused without the keyboard too: the action clears it on `:focus-visible` only (`focus-visible:outline-none`), which outside forced colors draws the same, as Chrome draws its own ring on `:focus-visible` alone.
- The Prompts button on a Platform's page is a filled button too, but styled by the stylesheet the content script adds to the page (`src/content/utils/styles.ts`), which the popup's classes do not reach (My-Prompt-Manager-te7g). It draws the same edge, 1px in `ButtonText` inside its box, and its focus ring in its place with the keyboard. Its fill also told its other states apart, so each has a mark of its own: under the pointer the edge is 2px wide, and while the Prompt selector is open its badge is filled with `Highlight`, its glyph in `HighlightText`, as a switch that is on (below). The bar of a chosen item (below) has no room under a badge alone, the look the button has laid over the page or in a Toolbar too narrow for its label; and a glyph, unlike a label, gets no backplate in `Canvas`, so it is seen on `Highlight`. The rules are a `@media (forced-colors: active)` block, the one place that stylesheet writes a system color. `tests/e2e/theme/forced-colors-prompts-button.spec.ts` reads each state from its computed style and its pixels, in a Toolbar, in one with no room for the label, in the Anchored overlay and on a Custom site, in Chrome's light and dark palettes.
- The Notification's pill (`ToastContainer`), drawn by its fill, `bg-inverse`, and its shadow, `shadow-toast`, alone, keeps an edge in `CanvasText` (My-Prompt-Manager-3l5a): forced colors force its fill to `Canvas` and drop its shadow, so it drew no shape, and its text lay over the text under it, the Section header's where it floats. It draws the edge of a shape of Analytics drawn by its fill alone (below), 1px inside its box (`NOTIFICATION_FORCED_COLORS`, the classes of `FILL_EDGE_FORCED_COLORS`, `src/theme/forcedColors.ts`), which takes no room, so nothing moves, floating or in a screen's room; its action's edge, 1px in `ButtonText` (above), is 6px or more inside it. The pill never takes the keyboard, so no focus utility clears that outline. Outside forced colors nothing changes. `tests/e2e/theme/forced-colors-notification.spec.ts` reads it from its computed style and its pixels, in Chrome's light and dark palettes, over Categories in the popup and a side panel 400 px wide, where it floats over the Section header, and 320 px wide, where it is in the Section's room under it.
- A focus ring of `focus-primary`, `focus-secondary`, `focus-danger` or `focus-interactive` keeps its outline, 2px wide and as far off its control as the class sets it; only its color is forced: to `Highlight` on a keyboard focus (`:focus-visible`), and on a click, which draws it too, to the control's text color: `ButtonText` on a button, `GrayText` on an `aria-disabled` one.
- The ring of `ROW_CONTROL_RING_CLASSES`, on a row that is itself the control (Help's links and "Add a custom site" in Settings, a Category's row in Your Categories), is drawn on a keyboard focus alone (`:focus-visible`): its 2px outline stays 3px inside the row, its color forced to `Highlight`; a click draws none.
- The Category row the Category sheet edits keeps a ring, seen behind the backdrop: outside forced colors an inset box-shadow, 2px in its Category's color, which forced colors drop. There it draws a 2px outline in `CanvasText` 2px inside the row, where the shadow is, clear of its focus ring 3px inside it (`EDITED_ROW_FORCED_COLORS`, `src/components/CategoryManager.tsx`, My-Prompt-Manager-p4s1). Not `Highlight`, the keyboard's color: through the backdrop, forced to `Canvas` at the alpha of the app's theme (`bg-backdrop`: 45% in the light theme, 70% in the dark one), and the stepped-back screen's `brightness(.96)`, `CanvasText` reads against the row, `Highlight` would read: with the light theme, 4.54:1 and 3.02:1 in a light contrast theme, 5.85:1 and 2.93:1 in a dark one; with the dark theme, 2.33:1 and 1.57:1 in a dark contrast theme, 2.04:1 and 1.73:1 in a light one (`scripts/contrast.ts`, from the colors as drawn). The default `system` theme gives the first and the third, the app's theme of the contrast theme's name. Behind the dark theme's backdrop no system color reaches 3:1: `CanvasText` is the strongest there, and the row's name reads the same. `tests/e2e/theme/forced-colors-edited-category-row.spec.ts` reads it.
- A focused field draws a 2px outline in `Highlight`, on its box with no offset, where the ring of `focus-input` is outside forced colors: that ring, a `ring-2`, is a box-shadow, which computes to none there (My-Prompt-Manager-uqdb). `focus-input` gives it to the field (`forced-colors:focus:outline-solid forced-colors:focus:outline-2 forced-colors:focus:outline-[Highlight]`), on a click as with the keyboard: the first, the style, undoes the `focus:outline-none` of `focus-input`, which sets it to none. The editor's title, a field with no border and no `focus-input`, which draws no ring outside forced colors, takes the same three classes. The three boxes that draw the focus of the field they hold draw it on themselves, on their own trigger, with the last two of the three, the width and the color: nothing clears their outline's style, and the width alone draws a solid one. They are the Prompt's content in the editor (`VariableTextarea`, `forced-colors:focus-within:`), the row of a new Category's name in the editor (`CategoryChips`, `forced-colors:has-[input:focus]:`) and the Library search's pill (`forced-colors:has-[input:focus]:`, see [Search Input](#search-input)). Chrome turns a focused field's own 1px border to `Highlight` too; a box's border keeps `CanvasText`.
- A keyboard focus drawn as a ring alone (`focus:outline-none focus-visible:ring-2`), a box-shadow, would show nothing there: the Library's filter pills, the Section tabs, the editor's Category chips, and a card's title, whose ring is on its `::after`, which covers the card (`focus-visible:after:ring-2`). One unlayered rule of `src/popup.css` gives every element that carries `focus-visible:ring-2`, and the `::after` of every one that carries `focus-visible:after:ring-2`, a 2px outline in `Highlight` on `:focus-visible`, where the ring is: on the same box, no offset (My-Prompt-Manager-cyom). It is keyed on the ring's class rather than set on each control, so a control that takes that ring takes its ring for forced colors with it; unlayered, it wins over the `focus:outline-none` those controls carry. The Notification's action, whose `focus-visible:ring-2` is one too, has the same outline from its own classes (above).
- A switch draws its state with its own classes (`Switch`, My-Prompt-Manager-8r1d): its track a 1px edge in `ButtonText` inside its box (an outline 1px wide, offset by -1px, as a filled button's), filled with `Highlight` when on; its knob `ButtonText` when off, `HighlightText` when on. Each a system color, which forced colors keep: a knob filled with `currentColor` is forced to `Canvas`, as any color but a system color is. Focused, it draws the ring of `focus-interactive` in place of its edge, as that ring's `:focus` outranks the edge's class. A switch whose own change saves is busy (`aria-disabled`, never `disabled`, My-Prompt-Manager-6bvn): Settings makes busy the switch of an AI site or a Custom site, and Debug mode's, while that switch's change saves, and no other. A busy switch takes `GrayText`, as Chrome draws a `disabled` button and as an unavailable button does there, and so does an unavailable one (a host to grant's, My-Prompt-Manager-64ld): its edge, its track when on and its knob when off, its knob when on then `Canvas` on the `GrayText` track, at full strength; its spinner, whose two shades forced colors would make one, is not drawn. With the keyboard, the ring of `focus-interactive` still takes its edge's place, in `Highlight` (`forced-colors:aria-disabled:not-focus:outline-[GrayText]`).
- The active Section tab, marked by its fill alone, and the active Library filter pill, marked by its fill and border, each forced as the others' are, the pill then told apart by its font weight alone, show a bar in `Highlight` under their label: 3px high, 2px above their bottom, an `::after` drawn in forced colors only. Both take its classes from `CHOSEN_FORCED_COLORS_MARK` (`src/theme/forcedColors.ts`), so the two stay alike, and each adds how far in from its sides the bar starts: the tab 16px (`TabBar`, My-Prompt-Manager-8r1d), the pill its padding, 12px, so the bar runs under its icon or Category dot and its label (`LibraryFilterBar`, My-Prompt-Manager-cyuo). An item filled with `Highlight` and labelled in `HighlightText` would not do: Chrome draws a backplate in `Canvas` behind text in forced colors, on which a label in `HighlightText` vanishes, and the ring the item draws with the keyboard, in `Highlight`, would merge into the fill.
- A `Dropdown` menu's item shows its focus by a fill outside forced colors (`focus:bg-muted`), which forced colors force to `Canvas` as the menu's, so the item with the keyboard was drawn as the others (My-Prompt-Manager-rkko). Wherever that fill shows, on any focus, it draws a 2px outline in `Highlight` 2px inside its box (`forced-colors:focus:outline-solid forced-colors:focus:outline-2 forced-colors:focus:-outline-offset-4 forced-colors:focus:outline-[Highlight]`): the menu clips what lies past its edges, and 2px in keeps the ring off the menu's border and clear of its rounded corners. The first, the style, undoes the item's `focus:outline-none`.
- A Category's color, user data, is kept (My-Prompt-Manager-6iww): the Category sheet's 12 swatches and its preview, the Category dots of Your Categories' rows, the Library filter's pills, the editor's chips and a new Category's row, the empty Categories' starters and Analytics' Categories, and a Pack's dot and check round on the Welcome. Forced to `Canvas`, each drew nothing, so a user could neither see nor choose a color. `CATEGORY_COLOR_FORCED_COLORS` (`src/theme/forcedColors.ts`) sets `forced-color-adjust: none`, which keeps its fill, and what it holds, in their colors (the preview's initial, a Pack's check), and draws a 1px edge in `CanvasText` inside its box, so a color close to `Canvas` (Slate on black, Yellow on white) is still seen; its shadow is taken off, as forced colors would. Under `none` nothing it sets is forced, so a swatch names system colors of its own: its keyboard ring `Highlight` (`forced-colors:focus-visible:outline-[Highlight]`: without it, the accent), and the chosen swatch's ring `CanvasText` past a gap in `Canvas` (`--swatch-ring` and `--swatch-gap`, read by its inline box-shadow, which outside forced colors falls back to its color past a gap in the card's). `tests/e2e/theme/forced-colors-category-colors.spec.ts` reads each from its computed style and its pixels, in Chrome's light and dark palettes, in the popup and a side panel 320 px wide, and Analytics at 1280 x 900. A dot in a token's color is not user data (My-Prompt-Manager-qofy): forced colors force its fill to `Canvas`, as any token's, and it keeps its shape by the same 1px edge in `CanvasText` inside its box, its fill left forced, so no dot vanishes and no token keeps its color. The Prompt selector's All, Pinned and Recent, and a Category stored with no color, are drawn so (below).
- The Prompt selector shown on Platforms is styled by its own stylesheet, in its shadow root (`src/content/selector/selectorStyles.ts`), which the popup's classes do not reach: its rules for forced colors are a `@media (forced-colors: active)` block of its own, the one place it writes a system color (My-Prompt-Manager-qofy). Its dots, drawn by their fill alone, drew nothing: each draws a 1px edge in `CanvasText` inside its box, and a dot in its Category's own color (`data-category-color`) also keeps that color (`forced-color-adjust: none`), as the bullet above says. Its active tab, told apart by its fill, forced to `Canvas` as the others', shows the mark of the chosen item (`CHOSEN_FORCED_COLORS_MARK`): a 3px bar in `Highlight` 2px above its bottom, from its padding on each side (10px, 12px), so it runs under its dot and its label. Its selected row, the one Enter inserts, which the arrows move (`aria-activedescendant`), told apart by its fill and its border's color, both forced as the others', draws a 2px ring in `Highlight` 2px inside its box, as a `Dropdown` menu's item with the keyboard does: clear of its 1.5px border, and of the list's edges, which clip. Its close button, its Insert button and the Undo of its Insertion confirmation, drawn by their fill alone, were bare words, or a bare cross (My-Prompt-Manager-9jrv): each draws the edge of a filled button (above), 1px in `ButtonText` inside its box, and with the keyboard its focus ring in its place, in `Highlight`. The confirmation, drawn by its fill and its shadow alone, keeps an edge in `CanvasText` as the Notification's pill does, but 1px around its box, not inside it: Undo's ring reaches 4px past Undo's box, which is all the room above and below it, so an edge inside would cover half of the ring there. `tests/e2e/theme/forced-colors-prompt-selector.spec.ts` reads each from its computed style and its pixels on the claude.ai stand-in page, in Chrome's light and dark palettes.
- A bar of Analytics, drawn by its fill alone, is filled with `CanvasText` (My-Prompt-Manager-66e9): Prompts used's weekday bars, the bar of a ranked row (Most used, and the Platforms and the Categories of the full-page view), and the pills of Daily use and Time of day. Forced to `Canvas`, each drew nothing, and the charts were empty. `CHART_BAR_FORCED_COLORS` (`src/theme/forcedColors.ts`) names the system color of text on `Canvas`, which the user's palette keeps apart from it, for every bar alike, the busiest weekday's and a hovered one's too: the busiest is named in words, by the hero's subtitle ("Tuesday is your busiest day.") and the chart's `aria-label`, as its height alone does not tell it (a tie draws bars of one height, and 52 uses against 51 draw 72 and 70px), and a hovered bar shows its count above it. A ranked row's track, whose fill shows how far its bar could go, draws that as a 1px edge in `CanvasText` (`CHART_TRACK_FORCED_COLORS`): an outline 1px outside its box past a gap of 1px, which takes no room, so the bar keeps its length and stands apart from the edge, a bar of a hair's width too (a row with 1% of the first row's uses, 1.9px long in a side panel 320px wide, which an edge inside the box covered). `tests/e2e/theme/forced-colors-analytics-bars.spec.ts` reads each bar's fill and each track's edge from its computed style and its pixels, in Chrome's light and dark palettes, in the Analytics tab of the popup and of a side panel 320 px wide, and in the full-page view at 1280 x 900.
- A shape of Analytics drawn by its fill alone keeps an edge in `CanvasText` (My-Prompt-Manager-ubgi): forced to `Canvas`, its fill drew no shape, and its shadow is dropped. The hero, Prompts used (`StatsHero`), and the empty Analytics' hero (`StatsEmpty`), both `bg-inverse`, had no edge where every other card keeps its border; the chart tooltip (`ChartTooltip`, `bg-inverse`) lay as bare text over the chart; the loading placeholder of the Analytics tab and of the full-page view (`bg-muted animate-pulse`) drew nothing while Analytics loads; 'Chart unavailable', shown in the full-page view in place of a chart that failed to draw (`ChartErrorFallback`, `bg-subtle`), lay as a bare line in its card (My-Prompt-Manager-gksu); the panel of the Analytics tab's Clear history dialog (`AnalyticsTab`, `bg-card`, `shadow-2xl`), with no border where `ConfirmDialog` and `StorageWarning` carry `border border-default`, which forced colors draw in `CanvasText`, showed only against the backdrop (My-Prompt-Manager-bvm1); and a ranked row's rank round (`RankRowContent`) was lost, and the first row's with it, told apart from the others by its fill alone (`bg-accent-selected` against `bg-subtle`). Each draws a 1px edge inside its box (`FILL_EDGE_FORCED_COLORS`, `src/theme/forcedColors.ts`), where a card's border is, which takes no room, so nothing moves; the placeholder's edge pulses with it. The dialog's panel takes the focus itself on a click on its text, and clears its outline then (`focus:outline-none`): `forced-colors:focus:outline-solid` undoes that there, so its edge stays. It now carries `border border-default` as well, outside forced colors too ([Modal Container](#modal-container), My-Prompt-Manager-dwg7): in forced colors that border is drawn in `CanvasText`, under the edge, which it keeps. Its trash icon's round (`bg-danger-subtle`), forced to `Canvas`, is left so, as `ConfirmDialog`'s round is: the glyph, an `<svg>` that inherits the round's `text-danger`, is drawn in `CanvasText`. The first rank round's edge is 2px wide (`TOP_RANK_FORCED_COLORS`), so it is still told apart. The band behind a hovered column of Daily use or Time of day (`bg-muted`, `PillBarChart`) draws its edge 1px outside its box past a gap of 1px (`CHART_BAND_FORCED_COLORS`), as a ranked row's track does: the pill it holds stands on its bottom, and fills its width where a column of Daily use is narrower than its pill's 14px at most (13.3px in the full-page view at 1280 px), so an edge inside the band would merge with the pill; the tooltip is drawn over the edge. The bar of a ghost tile in the empty Analytics (`StatsEmpty`), a fill in the color of a strong border, is drawn as that screen's other ghosts, the ghost weekday bars and the tiles: a dashed edge in `CanvasText`, 1.5px as theirs, inside its box (`GHOST_BAR_FORCED_COLORS`); a fill in `CanvasText` would read as a bar of data. `tests/e2e/theme/forced-colors-analytics-shapes.spec.ts` reads each from its computed style and its pixels, in Chrome's light and dark palettes, in the Analytics tab of the popup and of a side panel 320 px wide, and in the full-page view at 1280 x 900 (the band and the tooltip over Daily use and over Time of day), 'Chart unavailable' at 400 x 500 too, the Clear history dialog's panel in the tab with the keyboard on Cancel, focused itself by a click, and while it clears, its trash glyph with it, and outside forced colors each with no outline and no border, its fill its token's, but the dialog's panel, which computes its 1px `border-default` border on its four sides (My-Prompt-Manager-dwg7).
- `tests/e2e/theme/unavailable-buttons.spec.ts` holds Create in Chrome's light and dark palettes, in the popup and a side panel 320 px wide: unavailable, its label computes `GrayText` and is drawn in it, read back from the pixels; available, its label computes `ButtonText` and is drawn in it, not in `GrayText`. `tests/e2e/theme/forced-colors.spec.ts` holds, in the same palettes and surfaces, the ring of six focused fields, whole and in `Highlight`, read back from the pixels; the edge of every filled button on ten screens, a button of each fill the rule names among them, so that a fill taken out of the rule fails it; the ring a filled button draws with the keyboard in place of its edge, on Create it, Undo and Preview Configuration; and the edge a Notification's action keeps with the keyboard but not `:focus-visible`, so that a `focus:outline-none` on it fails: the Welcome's Try again, clicked with the store full and refused again, the next Notification's Try again, which the app gives the keyboard, and Undo, pressed with the mouse and let go off it. It also holds a switch off and one on, Settings' Claude and ChatGPT, each read by its computed colors and from the pixels: off, its edge in `ButtonText`, its knob in it at the start of the track and `Canvas` at its end; on, the start of its track in `Highlight` and its knob in `HighlightText`; ChatGPT's with the keyboard, the 2px ring of `focus-interactive` 1px off its track, in `Highlight`; the same two switched while Google Gemini's change saves, its write held, their changes waiting their turn behind it, all three busy (`aria-disabled`, never `disabled`, My-Prompt-Manager-6bvn): in `GrayText`, but for the knob on, in `Canvas`, at full strength, and ChatGPT's, busy with the keyboard, the same ring in `Highlight`; the Section tabs, the active one with a run of 24px or more in `Highlight` along a row, the others with none past a glyph's antialiasing; the ring in `Highlight`, 2px wide where the ring-2 is, of the Library filter's All, a card's title, the Library tab and the editor's chosen Category chip, each reached with the keyboard; the Library filter's pills, All active then a Category, chosen with the mouse, the active one with a run of 12px or more in `Highlight` along a row and the others with none past a glyph's antialiasing; and a custom site's menu of actions in Settings, opened with Enter, each item with the keyboard drawing its 2px ring 2px inside it, whole in `Highlight`, the other item none, and drawn otherwise than without the keyboard; and the rows that are the control, Help's three links, "Add a custom site" and three Category rows, each reached with Tab, drawing the 2px ring of `ROW_CONTROL_RING_CLASSES` 3px inside it, whole in `Highlight` (see [testing/e2e-focus-rings.md](./testing/e2e-focus-rings.md), which also says how to emulate forced colors in a spec).
- A Platform's logo in Settings' AI sites keeps its brand color (My-Prompt-Manager-nrxd). It is an `<svg>`, which keeps the colors it sets (above), on a round of its brand color (`brandColors`, `src/config/platforms.ts`), an HTML element, which was forced to `Canvas` under it: ChatGPT's was an empty circle on the dark palette, Perplexity's was not drawn at all on the light one, and Claude's, Mistral's and Copilot's were faint there. Brand colors are data, as a Category's color is, so the round is kept the same way (`PLATFORM_LOGO_FORCED_COLORS`, `src/theme/forcedColors.ts`, which `getBrandColors` adds to a Platform's `brandColors`): `forced-color-adjust: none`, no shadow, and a 1px edge in `CanvasText` inside its box, for a round close to `Canvas` (ChatGPT's white on white, Copilot's near black on black). Switched off, a logo is grey there as outside forced colors, but at full strength: dimmed to half on white, Claude's stands out from its round by 1.69:1 at most, and Perplexity's by 1.91:1; the switch beside it says it is off. A custom site's round takes tokens, so it is forced as every token is, its initial in `CanvasText`. `tests/e2e/theme/forced-colors-platform-logos.spec.ts` reads the logo of every Platform, on and off, from their computed style and their pixels, in Chrome's light and dark palettes, in the popup and a side panel 320 px wide.

### Screen Reader Support

```tsx
{/* Screen reader only content */}
<span className="sr-only">
  Additional context for screen readers
</span>
```

**CSS:**
```css
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
```

---

## Do's and Don'ts

### ✅ DO

- **Use the predefined focus classes** (`.focus-primary`, `.focus-input`, etc.)
- **Use token classes for every color** (`bg-card`, `text-secondary`, `border-input`...): they switch theme by themselves
- **Use the flat accent** (`bg-accent hover:bg-accent-hover`) for primary actions
- **Keep surfaces opaque**: `bg-backdrop` with `backdrop-blur-sm` goes behind dialogs and drawers only
- **Check every component in light and dark**
- **Test keyboard navigation** on all interactive elements
- **Add ARIA labels** to all buttons without visible text
- **Use rounded-xl (12px)** for cards, inputs, and buttons
- **Apply transition-all duration-200** for smooth interactions
- **Use the color palette** from `src/constants/colors.ts` for categories
- **Follow the spacing scale** (p-3, p-5, p-6) consistently

### ❌ DON'T

- **Don't use raw palette classes or arbitrary colors** (`gray-*`, `purple-*`, `white`, `text-[#...]`): add a token instead
- **Don't pair a token class with a `dark:` color variant**
- **Don't use the brand gradient outside the logo**
- **Don't use `text-faint` for information**, placeholders included (`placeholder:text-tertiary`)
- **Don't put `bg-subtle` directly on `bg-app`**: same value in light
- **Don't mix border radius values** - use the standard scale
- **Don't forget hover states** on interactive elements
- **Don't use multiple transition durations** - stick to 200ms
- **Don't create custom focus styles** - use the predefined classes
- **Don't dim a control that keeps the keyboard with `opacity`**: its focus ring dims with it (see [Unavailable State](#unavailable-state))
- **Don't forget ARIA labels** on icon-only buttons
- **Don't use box-shadow directly** - use Tailwind shadow utilities
- **Don't skip the loading state** for async operations

### 🎨 Color Usage

**DO:**
```tsx
// Use the state tokens
<span className="text-success">Saved</span>
<p className="text-danger">Title is required</p>

// Use the flat accent for primary actions
<button className="bg-accent hover:bg-accent-hover text-on-accent">Save</button>
```

**DON'T:**
```tsx
// Don't use raw palette classes or arbitrary values
<span className="text-green-500">Saved</span>
<span className="text-[#00ff00]">Saved</span>

// Don't use a gradient outside the logo
<button className="bg-linear-to-r from-purple-600 to-indigo-600">Save</button>
```

### 📐 Spacing

**DO:**
```tsx
// Use standard spacing scale
<div className="p-5">
  <div className="space-x-3">
```

**DON'T:**
```tsx
// Don't use arbitrary spacing
<div className="p-[17px]">
  <div className="space-x-[13px]">
```

### 🌓 Dark Mode

**DO:**
```tsx
// One token class: it switches theme by itself
<div className="bg-card">
  <p className="text-primary">
```

**DON'T:**
```tsx
// Don't pair a raw class with a dark: variant
<div className="bg-white dark:bg-gray-800">
  <p className="text-gray-900 dark:text-gray-100">
```

---

## Quick Reference

### Common Class Combinations

**Primary Button:**
```
px-6 py-3 text-sm font-semibold text-on-accent
bg-accent hover:bg-accent-hover
rounded-xl transition-all duration-200
shadow-lg hover:shadow-xl
disabled:opacity-50 focus-primary
```

**Text Input (on a card; on bg-app use bg-card):**
```
w-full px-4 py-3
border border-input
rounded-xl focus-input
bg-subtle
transition-all duration-200
text-primary placeholder:text-tertiary
```

**Card Container:**
```
bg-card border border-default
rounded-2xl p-4
shadow-sm hover:shadow-md
transition-shadow duration-200
```

**Section Header (line shown once the content scrolls under it):**
```
shrink-0 bg-app px-5 pt-4 pb-2
border-b border-transparent / border-strong
```

**Chosen Item:**
```
bg-accent-selected border border-accent
text-accent-strong font-semibold
```

**Icon Button:**
```
p-2 text-tertiary hover:text-accent
rounded-lg hover:bg-muted
transition-colors focus-interactive
```

### Dimensions Reference

**Popup:**
- Width: 400px
- Height: 500px

**Side Panel:**
- Min Width: 320px
- Width: 100%
- Height: 100vh

**Prompt selector on a Platform** (`src/content/selector/position.ts`):
- Width: 360px, never wider than the window minus 10px on each side
- Placed 10px above the input field, below when a full popover (384px) does not fit above
- Max height: the room left on that side; the list inside is at most 230px, the variables text 220px

**Confirmation of an Insertion** (`src/content/selector/InsertionFeedback.tsx`):
- Pill: 34px high, on `bg-inverse`, its right edge on the input field's, 10px above the field (below when the field is less than 48px from the top of the window), at most 420px wide and never past the window: when the field leaves less than 240px on its left, the pill starts 8px from the left of the window instead; `role="status"`; `Inserted “title”` and an Undo button (26px high), or `Couldn't insert “title”` alone (`Couldn't undo “title”` when Undo could not put the earlier text back)
- It stays 2.8s, and while it is hovered or focused; it leaves when the user types in the field or sends
- Keyboard: while the pill offers Undo, Tab in the input field moves the focus to Undo (the pill is last in the page's tab order, 96 Tab presses away on Gemini), Enter or Space presses it, and Shift+Tab on Undo returns to the field; neither Tab reaches the page. Tab with Ctrl, Alt or Cmd, Shift+Tab in the field, and Tab once the pill is leaving are the page's own
- Sweep: a violet band (`bg-inverse-mark` at 32%) across the field, once, 1.1s on the sheet curve, inside the field's own corner radius; not drawn under reduced motion

**Prompts button** (`src/content/utils/styles.ts`):
- Height: 32px, badge 22px; the badge alone (32px wide) when its bar has no room or it is laid over the page
- In forced colors: an edge, 2px wide under the pointer, and the badge filled while the selector is open ([Forced Colors](#forced-colors))

### Z-Index Layers

```css
z-10         /* Relative positioned elements */
z-50         /* Modal overlays */
z-999999     /* Content script: Prompts button laid over a custom site */
z-2147483647 /* Content script: shadow host of the Prompt selector */
z-1000001  /* Content script feedback */
z-1000002  /* Content script debug */
```

---

## Examples

### Complete Form Section

```tsx
<div className="bg-card border-b border-divider p-5">
  <label
    htmlFor="title"
    className="block text-sm font-semibold text-secondary mb-3"
  >
    Title (optional)
  </label>
  <input
    type="text"
    id="title"
    value={formData.title}
    onChange={(e) => handleChange('title', e.target.value)}
    placeholder="Enter a descriptive title"
    className="w-full px-4 py-3 border border-input rounded-xl focus-input bg-subtle transition-all duration-200 text-primary placeholder:text-tertiary"
  />
  <p className="mt-2 text-xs text-tertiary font-medium">
    {formData.title.length}/100 characters
  </p>
</div>
```

### Complete Action Buttons

```tsx
<div className="shrink-0 p-6 bg-app border-t border-strong">
  <div className="flex space-x-3">
    <button
      type="button"
      onClick={onCancel}
      className="flex-1 px-6 py-3 text-sm font-semibold text-secondary bg-card border border-strong rounded-xl hover:bg-muted transition-all duration-200 focus-secondary"
    >
      Cancel
    </button>
    <button
      type="submit"
      className="flex-1 px-6 py-3 text-sm font-semibold text-on-accent bg-accent rounded-xl hover:bg-accent-hover transition-all duration-200 shadow-lg hover:shadow-xl disabled:opacity-50 focus-primary"
      disabled={isLoading}
    >
      {isLoading ? 'Saving...' : 'Save Prompt'}
    </button>
  </div>
</div>
```
