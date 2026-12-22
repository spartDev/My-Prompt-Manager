---
inclusion: always
---

# My Prompt Manager - AI Assistant Development Guide

**Chrome Extension for AI Platform Prompt Management**

## Critical Rules for AI Assistants

### ALWAYS Do
- **Keep Prompt text Verbatim** (`CODING_STANDARDS.md`, `docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`): Admission (`src/services/promptAdmission.ts`) removes Hidden characters, trims the title and the Category name (never the content) and refuses empty or over-limit text; from then on the text is read, shown, copied and inserted exactly as stored (filling in its Variables at Insertion is the user's own change), never sanitized, escaped or rewritten. It reaches the page only through text sinks (React text, `textContent`, text nodes or `value`, `execCommand('insertText')`, a paste event that carries only `text/plain`, an editor's own text API), never `innerHTML`. Any new route that brings text into the Library goes through Admission.
- **Write the `prompts` and `categories` keys, and the `settings` key, only through `StorageManager`** (`src/services/storage.ts`): its writers admit the text and hold those keys' locks. Every other key is written directly by the one module that owns it (table in `docs/SERVICES_AND_HOOKS.md`). The content script never loads `StorageManager` (`docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`, "Existing data"; `src/services/siteSettings.ts`). It reads `chrome.storage.local` directly: the Prompts and Categories with `getPrompts()` and `getCategories()` (`src/content/utils/storage.ts`), the theme in `src/content/utils/theme-manager.ts`, the Site settings through `src/services/siteSettings.ts`, and the icon placement repairs through `src/services/iconPlacementRepairs.ts` and `src/content/core/placement-repair.ts`. It writes no `chrome.storage` key: the use of a Prompt, an icon placement report and an Element picker pick go to the service worker as messages (`src/content/core/injector.ts`, `src/content/core/placement-repair.ts`, `src/content/modules/element-picker.ts`), and the service worker writes them, but hands a Custom site's pick to Settings.
- **Co-locate tests** in `__tests__/` directories next to source files
- **Extend `PlatformStrategy`** for new AI platform support
- **Define explicit return types** for async functions
- **Run quality checks** after each task: `npm test`, `npm run lint`, `npm run lint:changed`, `npm run typecheck` (see Quality Gates below)

### NEVER Do
- **Business logic in React components** - use services and hooks instead
- **Inline scripts or CSP violations** - use proper event delegation only
- **Components without tests** - every component needs corresponding tests
- **Class components** - functional components with hooks only
- **Skip useEffect cleanup** - always prevent memory leaks
- **Write the `prompts`, `categories` or `settings` key directly, or load `StorageManager` in the content script** - see the storage rule under ALWAYS Do

## Architecture Patterns (Required)

### Strategy Pattern - AI Platform Integration
**When**: Adding support for new AI platforms (Claude, ChatGPT, etc.)
**Location**: `src/content/platforms/[platform]-strategy.ts`
**Steps**:
1. Extend the base class that `docs/PLATFORM_INTEGRATION.md` ("Step 1: Choose Your Base Class") picks, in this order: `LexicalStrategy` (`src/content/platforms/lexical-strategy.ts`) for a Lexical editor, even on a React page; `ReactPlatformStrategy` (`src/content/platforms/react-platform-strategy.ts`) for a textarea React manages; otherwise `PlatformStrategy` (`src/content/platforms/base-strategy.ts`)
2. Implement the abstract methods the base class leaves: `canHandle()`, `getSelectors()`, and `insert()` unless it is a `LexicalStrategy`
3. Register it: add the class to `STRATEGY_CONSTRUCTORS` (`src/content/platforms/strategy-constructors.ts`) and the Platform, with its `strategyClass`, to `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`); `PlatformManager` builds its `STRATEGY_REGISTRY` from the two
4. Add platform-specific tests
5. Test on actual platform pages

The full steps, among them the manifest hosts and the icon's anchors in the Platform's Toolbar: the `add-platform` skill (`.claude/skills/add-platform/SKILL.md`).

### Service Layer - Business Logic
**When**: All data operations and business logic
**Location**: `src/services/[serviceName].ts`
**Rules**:
- Write the `prompts` and `categories` keys, and the `settings` key, only through `StorageManager`; a key of your own is written directly by your service: add it to the table of owners in `docs/SERVICES_AND_HOOKS.md`
- Handle storage quota limits (warn at 80%)
- Keep ALL business logic out of UI components
- Implement comprehensive error handling

### Custom Hooks - React State Management
**When**: Reusable stateful logic for React components
**Location**: `src/hooks/use[Name].ts`
**Rules**:
- State management belongs in hooks, NOT components
- Implement proper cleanup to prevent memory leaks
- Use 300ms debouncing for user input operations

## File Naming Conventions (Strict)

| Type | Pattern | Example |
|------|---------|---------|
| Components | PascalCase | `PromptCard.tsx` |
| Hooks | camelCase with `use` prefix | `usePrompts.ts` |
| Services | camelCase | `promptManager.ts` |
| Platform Strategies | kebab-case | `claude-strategy.ts` |
| Tests | Source name + `.test.ts` | `PromptCard.test.tsx` |

## Technology Stack & Standards

- **React** + **TypeScript** (strict mode)
- **Tailwind CSS** (utility-first; colors through the token classes of `src/theme/tokens.css`, per `CODING_STANDARDS.md`)
- **Vite** (build tool with HMR)
- **Chrome Extension Manifest V3** (service workers only)

Their versions are in `package.json`; the minimum Chrome version is `minimum_chrome_version` in `manifest.json`. Read them there rather than copying a number here.

### TypeScript Rules
- Use `import type` for type-only imports
- Prefer interfaces over types for object shapes
- Explicit return types for all async functions
- Strict mode configuration required

### React Rules
- Functional components with custom hooks only
- Use `React.memo()` for performance-critical components
- Implement error boundaries and loading states
- Handle cleanup in useEffect hooks

## Security Requirements (CRITICAL)

- **Prompt text is Verbatim** (`CODING_STANDARDS.md`, `docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`): Admission (`src/services/promptAdmission.ts`) removes Hidden characters, trims the title and the Category name (never the content) and refuses empty or over-limit text; from then on the text is read, shown, copied and inserted exactly as stored (filling in its Variables at Insertion is the user's own change), never sanitized, escaped or rewritten. It reaches the page only through text sinks (React text, `textContent`, text nodes or `value`, `execCommand('insertText')`, a paste event that carries only `text/plain`, an editor's own text API), never `innerHTML`. Any new route that brings text into the Library goes through Admission. Nothing sanitizes text with DOMPurify: the text fields of a custom site configuration are kept as typed too, never escaped: trimmed and cut to their lengths, but the selector, trimmed of CSS whitespace only (a U+00A0 at its end stays) and refused when over 300 characters, never cut (`src/utils/configurationSecurity.ts`).
- **CSP Compliance**: No inline scripts, proper event delegation only
- **Data Validation**: Validate ALL imported configuration with error handling
- **Chrome Extension**: Service workers only, declarative permissions
- **Local Storage Only**: No external data transmission
- **Defensive Programming**: Handle platform DOM changes gracefully

## Performance & Quality Standards

### Performance Constraints
- **Content Scripts**: Keep bundles under 100KB
- **Debouncing**: 300ms for search, 500ms for auto-save
- **Memory Management**: Cleanup in useEffect hooks
- **SPA Handling**: Handle route changes with proper cleanup

### Testing Requirements
- **Passing tests**: Keep every test passing: `npm test` runs them; Vitest's summary gives the current count
- **Coverage**: `npm run test:coverage` fails when statement coverage falls under `coverage.thresholds.statements` in `vitest.config.ts`
- **Chrome APIs**: Mock properly in all tests
- **Edge Cases**: Test error conditions and edge cases
- **Descriptive Names**: Test names should explain scenarios
- **Co-location**: Tests in `__tests__/` directories next to source

### Quality Gates (Run After Each Task)
The gates of `AGENTS.md` ("Done means green"), and, for a change to `src/content`, `npm run live:check` (`docs/TESTING.md`):

```bash
npm test               # Must pass - every test; Vitest's summary gives the current count
npm run lint           # Must pass - no Biome lint error (tolerates the warnings main already has)
npm run lint:changed   # Must pass - no Biome warning in any file the branch changes, old ones included
npm run typecheck      # Must pass - TypeScript strict mode
```

## Common Implementation Patterns

### Adding New Components
1. Create `src/components/[ComponentName].tsx` (PascalCase)
2. Add test in `src/components/__tests__/[ComponentName].test.tsx`
3. Import it from its own file: `src/components/` has no index file to export it from
4. Use functional components with hooks only

### Adding Business Logic
1. Create service in `src/services/[serviceName].ts` (camelCase)
2. Create hook in `src/hooks/use[ServiceName].ts`
3. Add comprehensive tests in `__tests__/` directories
4. Write a module of functions, not a class. When the service owns a `chrome.storage` key, guard each read-then-write with a module-level `AsyncMutex` (`src/utils/asyncMutex.ts`) given a `scope`, so the popup, the side panel and the service worker share its lock, as `src/services/siteSettings.ts`, `src/services/iconPlacementRepairs.ts`, `src/whatsNew/storage.ts` and `src/welcome/storage.ts` do, and, for a `chrome.storage.local` key, give that lock its place in the order Clear All Data takes them (`docs/SERVICES_AND_HOOKS.md`, "StorageManager: locks"). `StorageManager`, `PromptManager` and `UsageTracker` are older singletons, not the pattern to copy

### Error Handling Standards
- Provide clear, actionable error messages
- Use toast notifications for user feedback
- Implement error boundaries in React components
- Handle storage errors and network failures gracefully