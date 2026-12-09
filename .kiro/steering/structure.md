---
inclusion: always
---

# Project Structure & Code Organization Guide

## Code Organization Decision Tree

**Need to add UI functionality?** → `src/components/[ComponentName].tsx` (PascalCase)
**Need to manage state/data?** → `src/hooks/use[Name].ts` (camelCase with `use` prefix)  
**Need business logic/data operations?** → `src/services/[serviceName].ts` (camelCase)
**Need AI platform integration?** → `src/content/platforms/[platform]-strategy.ts` (kebab-case)
**Need shared utilities?** → `src/utils/[utilName].ts` (camelCase)
**Need type definitions?** → `src/types/[typeName].ts` (camelCase)

## File Naming Conventions (Strict)

| Code Type | Naming Pattern | Location | Example |
|-----------|---------------|----------|---------|
| React Components | PascalCase | `src/components/` | `PromptCard.tsx` |
| Custom Hooks | `use` + camelCase | `src/hooks/` | `usePrompts.ts` |
| Services | camelCase | `src/services/` | `promptManager.ts` |
| Platform Strategies | kebab-case | `src/content/platforms/` | `claude-strategy.ts` |
| Utilities | camelCase | `src/utils/` | `textHighlight.ts` |
| Types | camelCase | `src/types/` | `components.ts` |
| Tests | Source name + `.test.ts` | `__tests__/` | `PromptCard.test.tsx` |

## Directory Structure & Purpose

```
src/
├── components/              # React UI components (PascalCase files)
│   ├── settings/           # Settings-specific components
│   ├── icons/              # Icon components
│   └── __tests__/          # Component tests (co-located)
├── content/                # Content script architecture
│   ├── platforms/          # AI platform integration strategies
│   ├── core/               # Core injection logic
│   ├── ui/                 # UI injection utilities
│   ├── utils/              # Content script utilities
│   └── types/              # Content script type definitions
├── services/               # Business logic & data operations
├── hooks/                  # React state management hooks
├── types/                  # Shared TypeScript definitions
├── utils/                  # Shared utility functions
├── contexts/               # React context providers
└── constants/              # Application constants
```

## Architecture Pattern Selection

### When to Use Strategy Pattern
- **Trigger**: Adding support for new AI platforms (Claude, ChatGPT, Gemini, etc.)
- **Location**: `src/content/platforms/[platform]-strategy.ts`
- **Action**: Extend `PlatformStrategy` base class, implement required methods

### When to Use Service Layer
- **Trigger**: Need data operations, business logic, or Chrome API interactions
- **Location**: `src/services/[serviceName].ts`
- **Action**: Write a module of functions, not a class. When the service owns a `chrome.storage` key, guard each read-then-write with a module-level `AsyncMutex` (`src/utils/asyncMutex.ts`) given a `scope`, so the popup, the side panel and the service worker share its lock, as `src/services/siteSettings.ts`, `src/services/iconPlacementRepairs.ts`, `src/whatsNew/storage.ts` and `src/welcome/storage.ts` do, and, for a `chrome.storage.local` key, give that lock its place in the order Clear All Data takes them (`docs/SERVICES_AND_HOOKS.md`, "StorageManager: locks"). `StorageManager`, `PromptManager` and `UsageTracker` are older singletons, not the pattern to copy

### When to Use Custom Hooks
- **Trigger**: Need reusable stateful logic for React components
- **Location**: `src/hooks/use[Name].ts`
- **Action**: Extract state management from components into custom hooks

## Common Task Workflows

### Adding New AI Platform Support
1. Create `src/content/platforms/[platform]-strategy.ts` (kebab-case)
2. Extend the base class that `docs/PLATFORM_INTEGRATION.md` ("Step 1: Choose Your Base Class") picks, in this order: `LexicalStrategy` (`src/content/platforms/lexical-strategy.ts`) for a Lexical editor, even on a React page; `ReactPlatformStrategy` (`src/content/platforms/react-platform-strategy.ts`) for a textarea React manages; otherwise `PlatformStrategy` (`src/content/platforms/base-strategy.ts`)
3. Implement the abstract methods the base class leaves: `canHandle()`, `getSelectors()`, and `insert()` unless it is a `LexicalStrategy`
4. Register it: add the class to `STRATEGY_CONSTRUCTORS` (`src/content/platforms/strategy-constructors.ts`) and the Platform, with its `strategyClass`, to `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`); `PlatformManager` builds its `STRATEGY_REGISTRY` from the two
5. Add tests in `src/content/platforms/__tests__/[platform]-strategy.test.ts`

The full steps, among them the manifest hosts and the icon's anchors in the Platform's Toolbar: the `add-platform` skill (`.claude/skills/add-platform/SKILL.md`).

### Adding New React Component
1. Create `src/components/[ComponentName].tsx` (PascalCase)
2. Create test `src/components/__tests__/[ComponentName].test.tsx`
3. Import it from its own file: `src/components/` has no index file to export it from
4. Use functional components with hooks only

### Adding Business Logic
1. Create service `src/services/[serviceName].ts` (camelCase)
2. Create hook `src/hooks/use[ServiceName].ts` for React integration
3. Add tests in respective `__tests__/` directories
4. Write the `prompts` and `categories` keys, and the `settings` key, only through `StorageManager`; a key of your own is written directly by your service: add it to the table of owners in `docs/SERVICES_AND_HOOKS.md`

### Adding Shared Utilities
1. Create `src/utils/[utilName].ts` (camelCase)
2. Add tests in `src/utils/__tests__/[utilName].test.ts`
3. Export from `src/utils/index.ts`

## File Creation Rules

### Always Create Together
- **Component** → Always create corresponding test file
- **Service** → Create service + hook + tests
- **Platform Strategy** → Create strategy + tests + register in manager

### Import Organization (Enforce Order)
1. Node.js built-in modules
2. External npm packages  
3. Internal modules (relative imports)
4. Type-only imports (`import type`)

### Test Co-location
- Place tests in `__tests__/` directory next to source files
- Use descriptive test names that explain scenarios
- Mock Chrome APIs properly in all tests

## Critical Structural Rules

1. **Component Logic**: Keep components pure - move state to hooks, business logic to services
2. **Storage Operations**: only `StorageManager` (`src/services/storage.ts`) writes the `prompts` and `categories` keys, and the `settings` key: its writers admit the text and hold those keys' locks. Every other key is written directly by the one module that owns it (table in `docs/SERVICES_AND_HOOKS.md`). The content script never loads `StorageManager` (`docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`, "Existing data"; `src/services/siteSettings.ts`). It reads `chrome.storage.local` directly: the Prompts and Categories with `getPrompts()` and `getCategories()` (`src/content/utils/storage.ts`), the theme in `src/content/utils/theme-manager.ts`, the Site settings through `src/services/siteSettings.ts`, and the icon placement repairs through `src/services/iconPlacementRepairs.ts` and `src/content/core/placement-repair.ts`. It writes no `chrome.storage` key: the use of a Prompt, an icon placement report and an Element picker pick go to the service worker as messages (`src/content/core/injector.ts`, `src/content/core/placement-repair.ts`, `src/content/modules/element-picker.ts`), and the service worker writes them, but hands a Custom site's pick to Settings
3. **Test Coverage**: Every new file requires corresponding test file
4. **Naming Consistency**: Follow naming patterns exactly - no exceptions
5. **Architecture Patterns**: Use Strategy for platforms, Services for business logic, Hooks for state