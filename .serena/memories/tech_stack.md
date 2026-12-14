# Technology Stack

Versions are not listed here: read them from `package.json` (dependencies and devDependencies), and the minimum Chrome version from `minimum_chrome_version` in `manifest.json`.

## Core Technologies
- **React** (UI Framework)
- **TypeScript** (Type Safety)
- **Tailwind CSS** (Styling)
- **Vite** (Build Tool)
- **Vitest** (Testing Framework)

## Chrome Extension Specific
- **Manifest V3**: Modern Chrome extension architecture
- **@crxjs/vite-plugin** (Chrome extension development with Vite)
- **@types/chrome** (Chrome API TypeScript definitions)

## Security & Utilities
- **DOMPurify** (cleans the text fields of custom site configurations in `src/utils/configurationSecurity.ts`; never Prompt text, which is Verbatim per `CODING_STANDARDS.md`)
- **uuid** (Unique ID generation)
- **lz-string** (Data compression)

## Development Tools
- **Biome** (Code linting)
- **Husky** (Git hooks)
- **@testing-library/react** (Component testing)
- **happy-dom** (the default DOM testing environment, set in `vitest.config.ts`) and **jsdom** (for the tests that ask for it)
- **fast-check** (property-based tests: `src/services/__tests__/*.property.test.ts`, generators in `src/test/arbitraries.ts`; `docs/TESTING.md`, Property-based tests)

## Architecture Patterns
- **Strategy Pattern**: Platform-specific implementations
- **Factory Pattern**: UI element creation
- **Observer Pattern**: Event management and DOM mutations
- **Singleton Pattern**: `StorageManager`, `PromptManager` and `UsageTracker`, which the content script never loads; the content script's own three singletons are in `.serena/memories/code_style_conventions.md` (Content Script Patterns)
- **Module Pattern**: TypeScript module organization

## Build System
- Vite with HMR for development
- TypeScript compilation with strict mode
- Chrome extension manifest integration
- Source maps for debugging (dev only)
- Tree shaking and minification (production)