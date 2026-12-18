# Code Style & Conventions

## TypeScript Configuration
- **Strict mode enabled**: All strict TypeScript checks
- **Target**: ES2020 with DOM support
- **Module**: ESNext with bundler resolution (`moduleResolution` in `tsconfig.json`)
- **JSX**: react-jsx (the automatic JSX runtime; the React version is in `package.json`)

## Biome Lint Rules
- **TypeScript**: Strict type checking with recommended rules
- **React**: React 19 best practices, hooks rules (useExhaustiveDependencies, useHookAtTopLevel)
- **Import**: Organize imports via Biome assist (organizeImports action)
- **Accessibility**: Biome a11y domain rules

## Naming Conventions
- **Components**: PascalCase (e.g., `PromptCard.tsx`)
- **Hooks**: camelCase with "use" prefix (e.g., `usePrompts.ts`)
- **Services**: camelCase (e.g., `storage.ts`, `promptAdmission.ts`)
- **Types**: PascalCase interfaces (e.g., `Prompt`, `Category`)
- **Constants**: UPPER_SNAKE_CASE (e.g., `MAX_PROMPTS`)

## File Organization
```
src/
├── components/     # React UI components (atomic design)
├── hooks/         # Custom React hooks
├── services/      # Business logic; StorageManager, PromptManager and UsageTracker are singletons
├── contexts/      # React contexts
├── types/         # TypeScript type definitions
├── utils/         # Pure utility functions
└── content/       # Content script modules
    ├── core/      # Main orchestration
    ├── platforms/ # Platform strategies
    ├── ui/        # UI components
    └── utils/     # Content script utilities
```

## Import Order (Biome organizeImports enforced)
1. Built-in modules
2. External dependencies
3. Internal modules
4. Parent/sibling imports
5. Index imports

## Content Script Patterns
- **Strategy Pattern**: Platform-specific implementations extend `PlatformStrategy` (`src/content/platforms/base-strategy.ts`)
- **Factory Pattern**: UI elements created via `UIElementFactory`
- **Singletons**: only `ThemeManager.getInstance()` (`src/content/utils/theme-manager.ts`), `getElementPicker()` (`src/content/modules/element-picker.ts`) and `getElementFingerprintGenerator()` (`src/content/utils/element-fingerprint.ts`) keep one instance per page. The other managers (`EventManager`, `PlatformInsertionManager`, `PlatformManager`) are built with `new` (`src/content/core/injector.ts`, `src/content/core/insertion-manager.ts`), and the Prompts, Categories and Site settings are read with plain functions (`src/content/utils/storage.ts`, `src/services/siteSettings.ts`)
- **Event-driven**: Use `EventManager` for cleanup

## Security Practices
- Prompt text is Verbatim (`CODING_STANDARDS.md`, `docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`): Admission (`src/services/promptAdmission.ts`) removes Hidden characters, trims the title and the Category name (never the content) and refuses empty or over-limit text; from then on the text is read, shown, copied and inserted exactly as stored (filling in its Variables at Insertion is the user's own change), never sanitized, escaped or rewritten. It reaches the page only through text sinks (React text, `textContent`, text nodes or `value`, `execCommand('insertText')`, a paste event that carries only `text/plain`, an editor's own text API), never `innerHTML`. Any new route that brings text into the Library goes through Admission. Nothing sanitizes text with DOMPurify: the text fields of a custom site configuration are kept as typed too, never escaped: trimmed and cut to their lengths, but the selector, trimmed of CSS whitespace only (a U+00A0 at its end stays) and refused when over 300 characters, never cut (`src/utils/configurationSecurity.ts`).
- Use helper methods for DOM element creation
- Validate external data from storage/messages
- Implement comprehensive error handling
- Never use innerHTML for dynamic content