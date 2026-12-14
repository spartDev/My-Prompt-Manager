---
inclusion: always
---

# AI Assistant Quick Reference

## Critical Safety Rules (NEVER BREAK)

### Security & Data Safety
- **NEVER** sanitize or escape Prompt text, with an HTML sanitizer or anything else, and never rewrite it after Admission: Prompt text is Verbatim (`CODING_STANDARDS.md`, `docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`). Admission (`src/services/promptAdmission.ts`) removes Hidden characters, trims the title and the Category name (never the content) and refuses empty or over-limit text; from then on the text is read, shown, copied and inserted exactly as stored (filling in its Variables at Insertion is the user's own change), never sanitized, escaped or rewritten. It reaches the page only through text sinks (React text, `textContent`, text nodes or `value`, `execCommand('insertText')`, a paste event that carries only `text/plain`, an editor's own text API), never `innerHTML`. Any new route that brings text into the Library goes through Admission.
- **NEVER** use inline scripts - CSP violations will break the extension
- **ONLY** `StorageManager` (`src/services/storage.ts`) writes the `prompts` and `categories` keys, and the `settings` key: its writers admit the text and hold those keys' locks, so never write them directly. Every other key is written directly by the one module that owns it (table in `docs/SERVICES_AND_HOOKS.md`). The content script never loads `StorageManager` (`docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`, "Existing data"; `src/services/siteSettings.ts`). It reads `chrome.storage.local` directly: the Prompts and Categories with `getPrompts()` and `getCategories()` (`src/content/utils/storage.ts`), the theme in `src/content/utils/theme-manager.ts`, the Site settings through `src/services/siteSettings.ts`, and the icon placement repairs through `src/services/iconPlacementRepairs.ts` and `src/content/core/placement-repair.ts`. It writes no `chrome.storage` key: the use of a Prompt, an icon placement report and an Element picker pick go to the service worker as messages (`src/content/core/injector.ts`, `src/content/core/placement-repair.ts`, `src/content/modules/element-picker.ts`), and the service worker writes them, but hands a Custom site's pick to Settings.
- **ALWAYS** validate imported data before processing

### Code Safety
- **NEVER** put business logic in React components - use services/hooks
- **ALWAYS** create tests alongside new files - no exceptions
- **NEVER** skip `useEffect` cleanup - prevents memory leaks
- **ALWAYS** use functional components with hooks - no class components

## Quality Gates (Run After Each Task)

The gates of `AGENTS.md` ("Done means green"), and, for a change to `src/content`, `npm run live:check` (`docs/TESTING.md`):

```bash
npm test               # Must pass - every test; Vitest's summary gives the current count
npm run lint           # Must pass - no Biome lint error (tolerates the warnings main already has)
npm run lint:changed   # Must pass - no Biome warning in any file the branch changes, old ones included
npm run typecheck      # Must pass - TypeScript strict mode
```

## Quick Decision Tree

**Adding UI?** → `src/components/ComponentName.tsx` + test file
**Adding logic?** → `src/services/serviceName.ts` + hook + tests  
**Adding AI platform?** → `src/content/platforms/platform-strategy.ts` + tests
**Adding utility?** → `src/utils/utilName.ts` + test

## Common Pitfalls to Avoid

### Performance Killers
- Content script bundles >100KB
- Missing debouncing on user input (use 300ms)
- Forgetting cleanup in useEffect hooks
- Not handling SPA route changes

### Breaking Changes
- Writing the `prompts`, `categories` or `settings` key without `StorageManager`, or loading `StorageManager` in the content script (see Security & Data Safety above)
- Business logic in components (use services)
- Missing error boundaries in React
- Sanitizing or escaping Prompt text, with an HTML sanitizer or anything else, rewriting it after Admission (it is Verbatim), or rendering it through `innerHTML`

### Test Failures
- Not mocking Chrome APIs properly
- Missing edge case testing
- Vague test descriptions
- Forgetting to test error conditions

## File Naming Quick Reference

- Components: `PascalCase.tsx`
- Hooks: `useCamelCase.ts`
- Services: `camelCase.ts`
- Strategies: `kebab-case.ts`
- Tests: `SourceName.test.ts`