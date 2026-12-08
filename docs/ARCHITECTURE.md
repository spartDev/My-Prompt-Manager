# Architecture Documentation

## Table of Contents

- [Overview](#overview)
- [System Architecture](#system-architecture)
- [Design Patterns](#design-patterns)
- [Core Components](#core-components)
- [Data Flow](#data-flow)
- [Adding New Platforms](#adding-new-platforms)
- [Testing Strategy](#testing-strategy)
- [Performance Considerations](#performance-considerations)
- [Security Architecture](#security-architecture)

---

## Overview

My Prompt Manager is a Chrome extension built with a modular, extensible architecture that separates concerns across three main execution contexts:

1. **Extension UI** (React-based popup/side panel)
2. **Content Scripts** (Platform integration layer)
3. **Background Service Worker** (Minimal coordination layer)

### Key Architectural Principles

- **Strategy Pattern**: Platform-specific insertion strategies
- **Factory Pattern**: Data-driven strategy instantiation
- **Dependency Injection**: Testable, decoupled components
- **Singleton Pattern**: Centralized storage and prompt management
- **Observer Pattern**: Event-driven communication

---

## System Architecture

### High-Level Component Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                     Chrome Extension                         │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ┌─────────────────┐     ┌──────────────────┐              │
│  │  Extension UI   │     │  Content Script  │              │
│  │  (React)        │     │  (Injected)      │              │
│  ├─────────────────┤     ├──────────────────┤              │
│  │ - Popup         │     │ - Platform       │              │
│  │ - Side Panel    │     │   Detection      │              │
│  │ - Settings      │     │ - Strategy       │              │
│  │ - Prompt CRUD   │     │   Selection      │              │
│  └────────┬────────┘     │ - Icon Injection │              │
│           │              │ - Text Insertion │              │
│           │              └────────┬─────────┘              │
│           │                       │                         │
│           ├───────────────────────┤                         │
│           │                       │                         │
│  ┌────────▼───────────────────────▼─────┐                  │
│  │     Chrome Storage API (Local)       │                  │
│  ├──────────────────────────────────────┤                  │
│  │ - StorageManager (Singleton)         │                  │
│  │ - PromptManager (Business Logic)     │                  │
│  └──────────────────────────────────────┘                  │
│                                                               │
└─────────────────────────────────────────────────────────────┘
```

### Execution Contexts

| Context | Technology | Purpose | Lifecycle |
|---------|-----------|---------|-----------|
| **Extension UI** | React + TypeScript (versions in `package.json`) | Prompt management interface | On-demand (popup/side panel) |
| **Content Script** | TypeScript modules | Platform integration | Per-tab, per-site |
| **Background** | Service Worker | Side panel API, tab management, the What's new and Welcome records at install and update | Event-driven |

---

## Design Patterns

### 1. Strategy Pattern

**Purpose**: Encapsulate platform-specific text insertion logic

**Implementation**: Each AI platform (Claude, ChatGPT, Gemini, etc.) has a dedicated strategy class that extends one of three abstract base classes: `LexicalStrategy` when the input field is a Lexical editor (Perplexity, M365 Copilot), `ReactPlatformStrategy` when it is a textarea that React controls (Copilot), and `PlatformStrategy` itself otherwise (Claude, ChatGPT, Gemini, Mistral). `LexicalStrategy` and `ReactPlatformStrategy` both extend `PlatformStrategy`.

**File Structure**:
```
src/content/platforms/
├── base-strategy.ts            # PlatformStrategy, the abstract base class
├── react-platform-strategy.ts  # ReactPlatformStrategy, abstract base class of a React textarea
├── lexical-strategy.ts         # LexicalStrategy, abstract base class of a Lexical editor: Insertion and Undo as a paste
├── claude-strategy.ts          # Claude.ai implementation
├── chatgpt-strategy.ts         # ChatGPT implementation
├── gemini-strategy.ts          # Google Gemini implementation
├── mistral-strategy.ts         # Mistral.ai implementation
├── perplexity-strategy.ts      # Perplexity (extends Lexical)
├── copilot-strategy.ts         # Microsoft Copilot (extends React)
├── m365copilot-strategy.ts     # M365 Copilot (extends Lexical)
├── default-strategy.ts         # Fallback for unknown sites
├── platform-field.ts           # The rule every built-in Platform's input field follows: a textarea or an editable element
├── strategy-constructors.ts    # STRATEGY_CONSTRUCTORS: strategyClass names to strategy classes
├── index.ts                    # Re-exports the strategies
└── platform-manager.ts         # Strategy orchestration
```

**Key Interfaces**:

```typescript
// base-strategy.ts
export abstract class PlatformStrategy {
  constructor(
    name: string,
    priority: number,
    config?: PlatformConfig,
    hostname?: string // Dependency injection for testing
  ) {
    this.hostname = hostname ?? window.location.hostname;
  }

  abstract canHandle(element: HTMLElement): boolean;
  // Puts the content where the caret of the field is, in place of the text selected there
  abstract insert(element: HTMLElement, content: string): Promise<InsertionResult>;
  // Undo: puts back the whole text the field held
  restore(element: HTMLElement, text: string): Promise<InsertionResult>;

  getSelectors(): string[];
  createIcon?(): HTMLElement;

  // Shared by the strategies: insertion at the caret, for each kind of input field
  protected insertIntoTextControl(element: HTMLTextAreaElement | HTMLInputElement, text: string): boolean;
  protected insertEditableText(element: HTMLElement, text: string, via: string): InsertionResult;
}
```

An Insertion goes where the caret is (see `CONTEXT.md`, Insertion). The focus is in the Prompt selector while the user chooses, so `PromptSelectorController` reads the caret of the field when the selector opens (`insertionPointOf()` in `src/content/selector/inputText.ts`) and selects it again right before it calls the strategy (`selectInsertionPoint()`). A strategy therefore inserts at the field's current selection, and never sets the whole value of the field: `insertIntoTextControl()` does it for a `<textarea>` or an `<input>`, `insertEditableText()` for a contenteditable editor, through the browser's editing command. An Insertion keeps the plain text around the caret, not always the field's markup: when the editing command is refused, or the field does not read as expected afterwards, `insertEditableText()` writes the whole text of the field again as plain lines (the text before the caret, the content, the text after it). `restore()` always replaces everything the field holds.

Where the icon goes is not a strategy's business: `PlatformManager.getIconPlacement()` returns the active Platform's `iconPlacement` chain from `src/config/platforms.ts`, and the injector resolves it with `resolveIconPlacement()` and `placeAtAnchor()` of `src/content/core/icon-placement.ts`.

**Benefits**:
- Easy to add new platforms without modifying existing code (Open/Closed Principle)
- Each strategy encapsulates platform-specific quirks
- Testable in isolation with dependency injection

#### React Platform Strategy (Specialized Base Class)

**Purpose**: Provide shared functionality for React-based AI platforms

**When to Use**: A textarea that React controls (e.g., Microsoft Copilot). A Lexical editor on a React page takes `LexicalStrategy` instead

**Implementation**: `ReactPlatformStrategy` extends `PlatformStrategy` and provides:

1. **Content Type Check**: `validateContent()` confirms the content is a string; the content itself is never changed (see [Security Architecture](#security-architecture))
2. **React-Compatible Insertion**: where the caret is, through the native value setter (the base strategy's `insertIntoTextControl()`), which is what makes React see the change, then the `input` and `change` events

**Example**:

```typescript
// copilot-strategy.ts
import { ReactPlatformStrategy } from './react-platform-strategy';

export class CopilotStrategy extends ReactPlatformStrategy {
  constructor(hostname?: string) {
    super('copilot', 80, { selectors }, hostname);
  }

  async insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    // Check the content type using base class method
    const validation = this.validateContent(content);
    if (!validation.valid) {
      return await Promise.resolve({ success: false, error: validation.error });
    }

    // Insert the content exactly as given, using base class React-compatible method
    return await this.insertIntoReactTextarea(
      element as HTMLTextAreaElement,
      content,
      'Copilot React',
      'copilot-react'
    );
  }
}
```

**Shared Methods**:
- `validateContent(content)`: Type check only (the content must be a string); content is never trimmed, shortened or sanitized
- `insertIntoReactTextarea(element, content, platformName, methodName?)`: React-compatible textarea insertion

**Benefits**:
- **Code Reuse**: 120+ lines eliminated across Copilot strategies
- **Single Source of Truth**: React patterns centralized
- **Future Scalability**: Easy to add new React-based platforms
- **Consistent Behavior**: All React platforms use same insertion logic

#### Lexical Strategy (Specialized Base Class)

**Purpose**: The Insertion and Undo of a Platform whose input field is a Lexical editor (`data-lexical-editor` on the field)

**When to Use**: Perplexity and Microsoft 365 Copilot. Ask this first: a Lexical editor on a React page is still a Lexical editor.

**Implementation**: `LexicalStrategy` (`src/content/platforms/lexical-strategy.ts`) extends `PlatformStrategy` and implements `insert()` and `restore()`:

1. **Insertion**: a `paste` event whose `DataTransfer` carries only `text/plain`, where the caret is; Lexical lays the lines out itself. When nothing on the page takes the paste, the base strategy's `insertEditableText()` inserts instead; once the editor took it, the text is never written again by another path. A `<textarea>` or `<input>` takes the text through `insertIntoTextControl()`.
2. **Undo**: `restore()` pastes the whole draft over everything a contenteditable field holds, so its line breaks come back too; any other field goes to the base strategy's `restore()`.

A subclass gives only its constructor (name, priority, selectors), `canHandle()`, `getSelectors()` and `createIcon()`: `perplexity-strategy.ts` and `m365copilot-strategy.ts` are the two.

---

### 2. Factory Pattern with Strategy Registry

**Purpose**: Data-driven strategy instantiation without conditional logic

**Implementation**: a strategy is registered in two places. `STRATEGY_CONSTRUCTORS` (`src/content/platforms/strategy-constructors.ts`) maps each `strategyClass` name to its class, and each entry of `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`) names its `strategyClass`. `PlatformManager` builds its registry from the two, once, when the module loads:

```typescript
// strategy-constructors.ts
export const STRATEGY_CONSTRUCTORS: Record<string, new (hostname?: string) => PlatformStrategy> = {
  'ClaudeStrategy': ClaudeStrategy,
  'ChatGPTStrategy': ChatGPTStrategy,
  // ... one entry per strategy class ...
  'DefaultStrategy': DefaultStrategy
};

// platform-manager.ts
function buildStrategyRegistry(): Record<string, new (hostname?: string) => PlatformStrategy> {
  const registry: Record<string, new (hostname?: string) => PlatformStrategy> = {};
  for (const [platformId, platform] of Object.entries(SUPPORTED_PLATFORMS)) {
    const StrategyConstructor = STRATEGY_CONSTRUCTORS[platform.strategyClass];
    if (StrategyConstructor) {
      registry[platformId] = StrategyConstructor;
    } else {
      warn(`Platform ${platformId} references unknown strategy class: ${platform.strategyClass}`);
    }
  }
  return registry;
}

export class PlatformManager {
  // Platform ids to strategy constructors, built from SUPPORTED_PLATFORMS and STRATEGY_CONSTRUCTORS
  private static readonly STRATEGY_REGISTRY = buildStrategyRegistry();

  private _createStrategyForHostname(hostname: string): PlatformStrategy[] {
    const platform = getPlatformByHostname(hostname);
    const strategies: PlatformStrategy[] = [];

    if (platform) {
      const StrategyConstructor = PlatformManager.STRATEGY_REGISTRY[platform.id];
      if (StrategyConstructor) {
        strategies.push(new StrategyConstructor(hostname));
      }
    }

    // Always add fallback
    strategies.push(new DefaultStrategy(hostname));
    return strategies;
  }
}
```

`STRATEGY_CONSTRUCTORS` is its own module, with no import of the manager's, so `npm run composers:capture` reads the strategies' editor selectors from it under Node. `src/content/platforms/index.ts` re-exports the strategies, but nothing in `src/` registers them through it.

**Configuration-Driven Architecture**:

```typescript
// config/platforms.ts
export const SUPPORTED_PLATFORMS = {
  gemini: {
    id: 'gemini',
    hostname: 'gemini.google.com',
    displayName: 'Google Gemini',
    priority: 85,
    defaultEnabled: true,
    selectors: ['div.ql-editor[contenteditable="true"]', ...],
    iconPlacement: {
      composer: 'fieldset, input-area-v2', // Found with editor.closest()
      anchors: [                           // Tried in order inside it; the first found wins
        { find: '.input-buttons-wrapper-bottom', relation: 'before' },
        { find: '.trailing-actions-wrapper', relation: 'inside-end' }
      ]
    },
    strategyClass: 'GeminiStrategy',
    hostnamePatterns: ['gemini']
  },
  // ... other platforms
};
```

**Benefits**:
- Single source of truth for platform configuration
- No conditional chains (`if platform === 'claude' else if ...`)
- A `strategyClass` that `STRATEGY_CONSTRUCTORS` does not have is caught by no type check, and that Platform gets `DefaultStrategy` alone. It is warned about in Debug mode only, as every warning of the content logger (`src/content/utils/logger.ts`): `buildStrategyRegistry()` warns as the module loads, before the logger has read the Debug mode switch, so in a release build that warning never prints; on the Platform's page, `_createStrategyForHostname()` warns `No strategy found for platform`
- Easy to add platforms by updating config + `STRATEGY_CONSTRUCTORS`

---

### 3. Dependency Injection

**Purpose**: Decouple components from global state for testability

**Examples**:

**Before (hard dependency on window.location)**:
```typescript
export class ClaudeStrategy extends PlatformStrategy {
  constructor() {
    super('Claude', 100);
    this.hostname = window.location.hostname; // ❌ Hard to test
  }
}
```

**After (dependency injection)**:
```typescript
export class ClaudeStrategy extends PlatformStrategy {
  constructor(hostname?: string) {
    super('Claude', 100, config, hostname); // ✅ Injectable
    this.hostname = hostname ?? window.location.hostname;
  }
}

// Test usage
const strategy = new ClaudeStrategy('claude.ai'); // No mocking needed!
```

**Applied Throughout**:
- `PlatformStrategy` accepts optional `hostname`

**Not injected**: `StorageManager` and `PromptManager` are singletons whose private constructors take no argument; `StorageManager` reads the global `chrome`, and `PromptManager` gets its `StorageManager` from `StorageManager.getInstance()`. Tests fake them instead of injecting: `src/test/setup.ts` replaces the global `chrome` with a fake whose storage is in memory and emptied before each test, and spies on both `getInstance()` so that each returns, in each test, a fresh instance whose methods are `vi.fn()` calling the real ones. A test runs the real logic on the fake storage and can still mock one method; the `PromptManager` instance reaches the faked `StorageManager` through that spy. `docs/TESTING.md` ("What `src/test/setup.ts` gives every test") has the details.

---

### 4. Singleton Pattern

**Purpose**: Centralized storage access with keyed locks shared across contexts (Web Locks API)

**Implementation**:

```typescript
// services/storage.ts
export class StorageManager {
  private static instance: StorageManager | undefined;
  // Keyed locks shared across the popup, the side panel and the service worker (Web Locks API)
  private readonly mutex = new AsyncMutex({ scope: 'StorageManager' });

  // Private and without arguments (it reads the global `chrome`): `getInstance()` is the only way to get one
  private constructor() {}

  static getInstance(): StorageManager {
    if (!StorageManager.instance) {
      StorageManager.instance = new StorageManager();
    }
    return StorageManager.instance;
  }

  // Reads take no lock; writes run under the mutex (see below)
  async getPrompts(): Promise<StoredPrompt[]> {
    const raw = await this.getStorageData<unknown>(this.STORAGE_KEYS.PROMPTS);
    // Reading never writes and never changes text (see Security Architecture)
    return readPrompts(raw);
  }

  // AsyncMutex (src/utils/asyncMutex.ts): navigator.locks.request('StorageManager:' + key, operation),
  // with the in-memory queue where the Web Locks API is missing
}
```

**Benefits**:
- Prevents race conditions on storage operations, within a context and across contexts
- One write path: Prompt text is admitted (Hidden characters removed, limits enforced) inside the text-writing methods, so no route can skip it
- Tested without injection: `src/test/setup.ts` replaces the global `chrome` with an in-memory fake and spies on `getInstance()`, so each test gets a fresh instance running the real logic (see Dependency Injection above, and `docs/TESTING.md`)

---

### 5. Observer Pattern

**Purpose**: Event-driven communication between contexts

**Implementation**:

```typescript
// Content Script → Extension UI communication
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'cleanup':
      injector.cleanup();
      sendResponse({ success: true });
      break;
  }
});

// Site settings → Content Script: no message, the content script follows the key in storage
onSiteSettingsChanged((settings) => {
  // start on the site, stop, or start over when its Custom site changed
});
```

**Event Types**:
- `cleanup`: Remove all injected UI elements
- `testSelector`: Preview custom positioning

---

## Core Components

### Content Script Architecture

```
src/content/
├── index.ts                    # Entry point
├── types/                      # TypeScript definitions
│   ├── index.ts               # Core types
│   ├── platform.ts            # Platform-specific types
│   └── ui.ts                  # UI types
├── utils/                      # Utilities
│   ├── logger.ts              # Centralized logging
│   ├── dom.ts                 # DOM manipulation
│   ├── storage.ts             # Storage access
│   ├── styles.ts              # CSS of the Prompts button, injected in the page
│   └── theme-manager.ts       # Theme sync
├── ui/                         # UI components
│   ├── element-factory.ts     # The Prompts button of each Platform
│   └── event-manager.ts       # Event listener cleanup
├── selector/                   # Prompt selector, in a shadow root (ADR-002)
│   ├── controller.ts          # Shadow host, open/close, placement, insertion hand-off, confirmation and Undo
│   ├── inputText.ts           # Plain text of the input field, the // trigger, where an Insertion goes (the caret), pure DOM
│   ├── InsertionFeedback.tsx  # Pill ('Inserted "title"' + Undo, or "Couldn't insert") and sweep over the field
│   ├── selectorMachine.ts     # State machine (closed, list, variables, closing), pure
│   ├── selectorKeys.ts        # Keyboard rules: (state, key) -> state, pure
│   ├── selectorData.ts        # Tabs and the Prompts of each, search, pure
│   ├── position.ts            # Above or below the input field, pure
│   ├── selectorStyles.ts      # Stylesheet of the shadow root, on the color tokens
│   ├── motion.ts, font.ts     # Durations and curves; Schibsted Grotesk from the package
│   ├── render.tsx             # React root, imported on first opening
│   └── Picker*.tsx            # PickerPopover, PickerTabs, PickerList, PickerFill
├── platforms/                  # Strategy implementations
│   ├── base-strategy.ts       # Abstract base
│   ├── claude-strategy.ts     # Claude.ai
│   ├── chatgpt-strategy.ts    # ChatGPT
│   ├── gemini-strategy.ts     # Google Gemini
│   ├── mistral-strategy.ts    # Mistral.ai
│   ├── lexical-strategy.ts    # Lexical editors, as a paste
│   ├── perplexity-strategy.ts # Perplexity
│   ├── default-strategy.ts    # Fallback
│   └── platform-manager.ts    # Orchestration
├── modules/
│   └── element-picker.ts      # Security-focused element picker
└── core/
    ├── injector.ts            # Main orchestrator
    ├── insertion-manager.ts   # Platform insertion coordinator
    ├── icon-placement.ts      # Resolves a Platform's anchor chain; watches the placed icon, places it again after a re-render or once a toolbar rendered after the editor shows (5 s grace, then a look a second for an icon on the overlay)
    └── anchored-overlay.ts    # Icon anchored on an element: CSS Anchor, then Floating UI
```

### Component Responsibilities

| Component | Responsibility | Pattern |
|-----------|---------------|---------|
| `PromptLibraryInjector` | Detect inputs, inject icons, manage lifecycle | Orchestrator |
| `IconPlacementController` | Remember which icon was placed for which editor, ask for a new placement when the Platform removes it, or when the toolbar it waited for renders within a grace period, after which the overlay is reported and an icon on the overlay keeps looking for the chain's first anchor or the user's pick, once a second at most | Controller |
| `AnchoredOverlay` | Keep the icon on its reference element when no toolbar holds it: CSS Anchor Positioning, then Floating UI | Strategy |
| `PlatformInsertionManager` | Coordinate strategy selection and insertion | Mediator |
| `PlatformManager` | Manage strategy registry and instantiation | Factory |
| `UIElementFactory` | Create platform-specific UI elements | Factory |
| `StorageManager` | Centralized storage with keyed locks shared across contexts (Web Locks API) | Singleton |
| `promptAdmission` | Admission of Prompt text, the one reader of stored Prompts, the upgrade scrubs (shared by popup, service worker and content script) | Pure module |
| `PromptManager` | Business logic (creating and updating Prompts, validation, sorting, duplicates) | Service |
| `PromptSelectorController` | Open, place and close the Prompt selector in its shadow root; hand the chosen Prompt back for Insertion; confirm it and undo it | Controller |
| `selectorMachine`, `selectorKeys` | State and keyboard rules of the Prompt selector | Pure modules |
| `EventManager` | Centralized event listener cleanup | Manager |

---

## Data Flow

### 1. Prompt Insertion Flow

```
User clicks library icon
    │
    ▼
PromptLibraryInjector.handleIconClick()
    │
    ├─► Display prompt selector UI
    │
    ▼
User selects prompt
    │
    ▼
PlatformInsertionManager.insertContent(element, content)
    │
    ├─► PlatformManager.getStrategyForElement(element)
    │   │
    │   ├─► Iterate registered strategies
    │   │   │
    │   │   ├─► strategy.canHandle(element)?
    │   │   │       Yes → Return strategy
    │   │   │       No  → Next strategy
    │   │   │
    │   │   └─► Fallback: DefaultStrategy
    │   │
    │   └─► Return selected strategy
    │
    ▼
strategy.insert(element, content)
    │
    ├─► Content is inserted exactly as stored (Verbatim, no sanitizing)
    │
    ├─► Platform-specific insertion logic, where the caret of the field is
    │   │
    │   ├─► Tier 1: Native API (e.g., Quill.js), at the editor's selection
    │   │       Success → Dispatch events → Return
    │   │       Failure → ▼
    │   │
    │   ├─► Tier 2: execCommand('insertText') at the caret, or the value of a textarea
    │   │       Success → Dispatch events → Return
    │   │       Failure → ▼
    │   │
    │   └─► Tier 3: the field's text written directly, the text around the caret included
    │           Success → Dispatch events → Return
    │           Failure → Return error (nothing is written over what the field holds)
    │
    ▼
InsertionResult { success, method, error? }
    │
    └─► Close prompt selector
```

### 2. Storage Data Flow

```
Chrome Storage API (storage.local)
    │
    ├─► StorageManager (Singleton with mutex)
    │   │
    │   ├─► Read: readPrompts() (shape and defaults only; never writes, never alters text)
    │   │
    │   ├─► Write: Admission (Hidden characters removed once, limits refused not shortened)
    │   │
    │   └─► PromptManager (Business Logic)
    │       │
    │       ├─► Creating and updating Prompts
    │       ├─► Validation
    │       ├─► Sorting
    │       └─► Duplicate detection (Levenshtein distance)
    │
    ▼
React Hooks (usePrompts, useCategories, useSettings)
    │
    └─► React Components (PromptList, SettingsView, etc.)
```

Beside the Library, `chrome.storage.local` holds keys that `StorageManager` does not own, each with one owner module (table in [SERVICES_AND_HOOKS.md](./SERVICES_AND_HOOKS.md)). Two of them are what a launch shows: `whatsNew` (`src/whatsNew/storage.ts`: the Release of install and the Last seen Release) and `welcome` (`src/welcome/storage.ts`: the Welcome pending at a step, or done). The service worker writes both from `chrome.runtime.onInstalled`: on 'install' the Release of install, and the Welcome as pending where there is no Welcome record; on 'update' the Release the update came from where the What's new record has no Release of install, and the Welcome as done where there is no Welcome record. Clear All Data and the error screen's Reset Data keep both (`src/services/clearStorage.ts`).

At each opening of the popup or side panel, `App` shows only its background until `useLaunchScreen` (`src/hooks/useLaunchScreen.ts`) has decided what the opening shows first: it reads both records and the Site settings (Debug mode) in one `chrome.storage.local.get`, the Library too when the Welcome is pending, and `decideLaunch` (`src/launch/decide.ts`), one pure function for both screens, gives the Welcome full-screen without the tab bar, What's new over the Library, or the Library alone. The Library never shows before the Welcome, and the two screens never show together. The element picker's Settings window decides nothing. From the popup and side panel, every write of the Welcome record (the step reached, the end) and of the Last seen Release goes through one function, `writeLaunchState` of `src/launch/write.ts`, which writes nothing in Debug mode, so a Debug session leaves storage as it was; a guardrail test fails when another module, the service worker included, calls the low-level writers. In Debug mode every opening shows the Welcome from its first step, then What's new once it is finished in that opening; only the Packs it adds reach storage, as in normal use. The primary button of the Welcome's last step (`useWelcomeExit` of `src/hooks/useWelcomeExit.ts`) adds the Packs selected and reads the Library again before it finishes the Welcome, so the Welcome is recorded done only once the Packs are in; a refused add finishes nothing. A pending record over a Library with Prompts, which the decision reads as a Welcome finished, is recorded done at the opening.

---

## Adding New Platforms

### Step-by-Step Guide

#### 1. Define Platform Configuration

**File**: `src/config/platforms.ts`

```typescript
export const SUPPORTED_PLATFORMS = {
  // ... existing platforms

  newplatform: {
    id: 'newplatform',
    hostname: 'newplatform.com',
    displayName: 'New Platform',
    priority: 85, // Higher = appears first in UI
    defaultEnabled: true,
    selectors: [
      'textarea[data-testid="input"]',
      'div[contenteditable="true"]',
      '[role="textbox"]'
    ],
    iconPlacement: {
      composer: 'form',
      anchors: [
        { find: 'button[data-testid="voice-button"]', relation: 'before' },
        { find: 'button[type="submit"]', relation: 'before' }
      ]
    },
    strategyClass: 'NewPlatformStrategy',
    hostnamePatterns: ['newplatform', 'newplatform.com']
  }
};
```

Anchors name what elements are for (test ids, custom elements, ARIA labels, button types, semantic class names), never utility classes, hashed classes or SVG paths; the guard "Icon placement selectors" in `src/config/__tests__/platforms.test.ts` fails on those. A new Platform also adds a sanitized copy of its composer to `tests/fixtures/composers/` and its id to the `it.each` list of `src/content/core/__tests__/icon-placement-chains.test.ts`, which checks that the chain resolves anchor 0 on it. `npm run composers:capture` refreshes those fixtures from the live Platforms in a signed-in Chrome profile and runs that test on what it captured; it is run before each release.

**Priority Guidelines**:
- Claude: 100 (highest)
- ChatGPT: 90
- Gemini/Mistral: 85
- Perplexity: 80
- Custom sites: 50 (lowest)

---

#### 2. Choose the Right Base Class

**Decision Tree**: Which base class should your strategy extend? Ask in this order, as [PLATFORM_INTEGRATION.md](./PLATFORM_INTEGRATION.md) (Step 1: Choose Your Base Class) does: a Lexical editor on a React page is still a Lexical editor.

```
Is the field a Lexical editor (data-lexical-editor on the field)?
│
├─ YES → Use LexicalStrategy (template 3c)
│   │
│   └─ Examples:
│       • Perplexity (www.perplexity.ai)
│       • Microsoft 365 Copilot (m365.cloud.microsoft)
│
├─ A textarea that React manages? → Use ReactPlatformStrategy (template 3b)
│   │
│   └─ Examples:
│       • Microsoft Copilot (copilot.microsoft.com)
│   │
│   └─ Benefits:
│       • Automatic React event handling
│       • Built-in content type check
│
└─ Neither → Use PlatformStrategy (template 3a)
    │
    └─ Examples:
        • Claude (claude.ai) - ProseMirror editor
        • ChatGPT (chatgpt.com) - ProseMirror editor
        • Gemini (gemini.google.com) - Quill editor
    │
    └─ Implementation:
        • Full manual control over insertion logic
        • No React-specific assumptions
```

**How to Detect React Input Fields**:
1. Check browser DevTools: Look for `__reactFiber$` or `__reactProps$` on the textarea element
2. Monitor value changes: React inputs often use property setters instead of native DOM events
3. Test insertion: If `element.value = 'test'` doesn't trigger UI updates, it's likely React-controlled

---

#### 3a. Create Strategy Class (Standard Platform)

**File**: `src/content/platforms/newplatform-strategy.ts`

**Use this template for a field that is neither a Lexical editor nor a React textarea**:

```typescript
import { PlatformStrategy } from './base-strategy';
import type { InsertionResult, PlatformConfig } from '../types';
import { info, error as logError, debug } from '../utils/logger';

export class NewPlatformStrategy extends PlatformStrategy {
  constructor(hostname?: string) {
    const config: PlatformConfig = {
      selectors: [
        'textarea[data-testid="input"]',
        'div[contenteditable="true"]'
      ],
      priority: 85
    };

    super('NewPlatform', 85, config, hostname);
  }

  /**
   * Determines if this strategy can handle the given element
   */
  canHandle(element: HTMLElement): boolean {
    // Check if element matches platform selectors
    const selectors = this.getSelectors();
    for (const selector of selectors) {
      if (element.matches(selector)) {
        debug('NewPlatformStrategy can handle element', { selector });
        return true;
      }
    }
    return false;
  }

  /**
   * Inserts content into the element using platform-specific logic
   */
  async insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    // Content is Verbatim: insert it exactly as given. Do not sanitize, trim or
    // shorten it here; it was admitted once, when the Prompt was saved.
    // It goes where the caret of the field is, in place of the text selected there: never set
    // the whole value of the field or clear it, or the user loses the text around the caret.
    try {
      // Tier 1: Native API (if available), at the editor's own selection
      const apiResult = this._tryNativeAPI(element, content);
      if (apiResult.success) return apiResult;

      // Tier 2: the base strategy's insertion at the caret, for each kind of field
      return this._insertAtCaret(element, content);

    } catch (err) {
      logError('NewPlatform insertion failed', err as Error, {
        component: 'NewPlatformStrategy'
      });
      return {
        success: false,
        error: (err as Error).message
      };
    }
  }

  /**
   * Tier 1: Try native API if platform provides one
   */
  private _tryNativeAPI(element: HTMLElement, content: string): InsertionResult {
    // Example: Check for custom editor instance
    const editor = (element as any).__customEditor;

    if (editor && typeof editor.insertText === 'function') {
      // At the editor's selection: an API that sets the whole text (setText) is for Undo only
      editor.insertText(content);
      this._dispatchEvents(element, content);
      info('NewPlatform native API insertion successful');
      return { success: true, method: 'newplatform-native-api' };
    }

    return { success: false };
  }

  /**
   * Tier 2: the base strategy's helpers. Both insert at the caret, keep the text before and
   * after it, and leave the caret right after the content.
   */
  private _insertAtCaret(element: HTMLElement, content: string): InsertionResult {
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
      // Through the native value setter, with 'input' and 'change' dispatched
      return this.insertIntoTextControl(element, content)
        ? { success: true, method: 'newplatform-input' }
        : { success: false, error: 'The input field did not keep the text' };
    }

    if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
      // Through execCommand('insertText') (NOT insertHTML, for security); when it is refused,
      // the text is written as text nodes, with the text around the caret
      const result = this.insertEditableText(element, content, 'newplatform');
      if (result.success) {
        this._dispatchEvents(element, content);
      }
      return result;
    }

    return {
      success: false,
      error: 'All insertion methods failed for NewPlatform'
    };
  }

  /**
   * Dispatch events to trigger platform's change detection
   */
  private _dispatchEvents(element: HTMLElement, content: string): void {
    // InputEvent with proper properties
    const inputEvent = new InputEvent('input', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data: content
    });
    element.dispatchEvent(inputEvent);

    // Additional events for framework compatibility
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true }));
    element.dispatchEvent(new Event('focus', { bubbles: true }));
  }
}
```

---

#### 3b. Create Strategy Class (React Platform)

**File**: `src/content/platforms/newreactplatform-strategy.ts`

**Use this template for a textarea that React controls**:

```typescript
import { getPlatformById } from '../../config/platforms';
import type { InsertionResult } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';

import { ReactPlatformStrategy } from './react-platform-strategy';

export class NewReactPlatformStrategy extends ReactPlatformStrategy {
  constructor(hostname?: string) {
    const platform = getPlatformById('newreactplatform');

    super('newreactplatform', 85, {
      selectors: platform?.selectors || [
        'textarea[data-testid="input"]',
        'textarea.react-input'
      ],
      priority: 85
    }, hostname);
  }

  /**
   * Determines if this strategy can handle the given element
   */
  canHandle(element: HTMLElement): boolean {
    const isCorrectHostname = this.hostname === getPlatformById('newreactplatform')?.hostname;
    const isTextarea = element.tagName === 'TEXTAREA';

    return isCorrectHostname && isTextarea;
  }

  /**
   * Inserts content using React-compatible methods
   */
  async insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    try {
      // Check the content type using base class method
      const validation = this.validateContent(content);
      if (!validation.valid) {
        return await Promise.resolve({
          success: false,
          error: validation.error
        });
      }

      // Insert the content exactly as given, using base class React-compatible method
      return await this.insertIntoReactTextarea(
        element as HTMLTextAreaElement,
        content,
        'NewReactPlatform',
        'newreactplatform-textarea'
      );
    } catch (error) {
      this._warn('React insertion failed', error as Error);
      return await Promise.resolve({
        success: false,
        error: (error as Error).message
      });
    }
  }

  /**
   * Gets selectors for finding input elements
   */
  getSelectors(): string[] {
    return this.config?.selectors || [];
  }

  /**
   * Creates platform-specific icon (optional)
   */
  createIcon(uiFactory: UIElementFactory): HTMLElement | null {
    const { element, cleanup } = uiFactory.createDefaultIcon();
    (element as HTMLElement & { __cleanup?: () => void }).__cleanup = cleanup;
    return element;
  }
}
```

**Key Points for React Platforms**:
1. **Use** `validateContent()` for the content type check, then insert the content exactly as given (never sanitize, trim or shorten it)
2. **Use** `insertIntoReactTextarea()` for insertion (handles all React events)
3. **Handle errors** with try-catch and proper async/await
4. **Custom logging**: Pass platform name to `insertIntoReactTextarea()` for branded logs

**What You Get for Free**:
- ✅ React event handling (input, change)
- ✅ Content type check
- ✅ Consistent error handling
- ✅ Security: content is set as the textarea `value`, never parsed as markup

---

#### 3c. Create Strategy Class (Lexical Editor)

**File**: `src/content/platforms/newplatform-strategy.ts`

Extend `LexicalStrategy` and give only the constructor (name, priority, selectors), `canHandle()`, `getSelectors()` and `createIcon()`: `insert()` and `restore()` come from `LexicalStrategy` (see [Lexical Strategy](#lexical-strategy-specialized-base-class)). `src/content/platforms/perplexity-strategy.ts` is a whole one.

---

#### 4. Register Strategy in Factory

**File**: `src/content/platforms/strategy-constructors.ts` (the manager builds its registry from this map and the `strategyClass` of each platform in `platforms.ts`)

```typescript
// Add to imports
import { NewPlatformStrategy } from './newplatform-strategy';

export const STRATEGY_CONSTRUCTORS: Record<string, new (hostname?: string) => PlatformStrategy> = {
  // ... existing strategies ...
  'NewPlatformStrategy': NewPlatformStrategy, // ✅ Add here
  'DefaultStrategy': DefaultStrategy
};
```

---

#### 5. Create Platform-Specific Icon (Optional)

**File**: `src/content/ui/element-factory.ts`

```typescript
export class UIElementFactory {
  // ... existing methods

  createNewPlatformIcon(): HTMLElement {
    const icon = document.createElement('button');
    icon.className = 'prompt-library-integrated-icon newplatform-icon';
    icon.setAttribute('aria-label', 'Open prompt library');

    // Add platform-specific styles
    icon.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20">
        <!-- Platform-specific SVG path -->
        <path d="M12 2L2 7v10c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-10-5z"
              fill="currentColor"/>
      </svg>
    `;

    return icon;
  }
}
```

**File**: `src/components/icons/SiteIcons.tsx` (React component for settings UI)

```typescript
import type { FC } from 'react';

interface NewPlatformIconProps {
  className?: string;
  disabled?: boolean;
}

export const NewPlatformIcon: FC<NewPlatformIconProps> = ({
  className = '',
  disabled = false
}) => {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`w-6 h-6 ${className}`}
      fill={disabled ? '#9ca3af' : 'currentColor'}
    >
      <path d="M12 2L2 7v10c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-10-5z"/>
    </svg>
  );
};
```

---

#### 6. Update Settings UI

**File**: `src/components/SettingsView.tsx`

```typescript
// Add to imports
import { NewPlatformIcon } from './icons/SiteIcons';

const SettingsView: FC<SettingsViewProps> = ({ ... }) => {
  const siteInfo = useMemo(() => ({
    'newplatform.com': {
      name: 'New Platform',
      description: 'Description of the platform',
      icon: <NewPlatformIcon />
    },
    // ... other platforms
  }), []);

  // ... rest of component
};
```

---

#### 7. Update Manifest Permissions

**File**: `manifest.json`

```json
{
  "host_permissions": [
    "https://claude.ai/*",
    "https://chatgpt.com/*",
    "https://gemini.google.com/*",
    "https://newplatform.com/*"
  ],
  "content_scripts": [
    {
      "matches": [
        "https://claude.ai/*",
        "https://chatgpt.com/*",
        "https://gemini.google.com/*",
        "https://newplatform.com/*"
      ],
      "js": ["src/content/index.ts"]
    }
  ]
}
```

---

#### 8. Write Comprehensive Tests

**File**: `src/content/platforms/__tests__/newplatform-strategy.test.ts`

```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HOSTILE_TEXTS, expectNoMarkupIn } from '../../../test/helpers/hostile-text';
import { NewPlatformStrategy } from '../newplatform-strategy';

describe('NewPlatformStrategy', () => {
  let strategy: NewPlatformStrategy;
  let mockElement: HTMLElement;

  beforeEach(() => {
    strategy = new NewPlatformStrategy('newplatform.com');
    mockElement = document.createElement('textarea');
    mockElement.setAttribute('data-testid', 'input');
    document.body.appendChild(mockElement);
  });

  describe('Constructor & Configuration', () => {
    it('should initialize with correct name and priority', () => {
      expect(strategy.name).toBe('NewPlatform');
      expect(strategy.priority).toBe(85);
    });

    it('should accept hostname via dependency injection', () => {
      const customStrategy = new NewPlatformStrategy('custom.newplatform.com');
      expect(customStrategy.hostname).toBe('custom.newplatform.com');
    });
  });

  describe('Platform Detection', () => {
    it('should handle textarea elements with correct data-testid', () => {
      expect(strategy.canHandle(mockElement)).toBe(true);
    });

    it('should handle contenteditable elements', () => {
      const div = document.createElement('div');
      div.setAttribute('contenteditable', 'true');
      expect(strategy.canHandle(div)).toBe(true);
    });

    it('should reject non-input elements', () => {
      const span = document.createElement('span');
      expect(strategy.canHandle(span)).toBe(false);
    });
  });

  describe('Content Insertion', () => {
    it('should insert content exactly as given', async () => {
      const content = '  Summarize the metadata: <example>text</example>\n';
      const result = await strategy.insert(mockElement, content);

      expect(result.success).toBe(true);
      expect((mockElement as HTMLTextAreaElement).value).toBe(content);
    });

    it.each(HOSTILE_TEXTS)('should keep hostile-looking text %j as plain text', async (text) => {
      const result = await strategy.insert(mockElement, text);

      expect(result.success).toBe(true);
      expect((mockElement as HTMLTextAreaElement).value).toBe(text);
      expectNoMarkupIn(document.body, ['textarea']);
    });

    it('should insert content into textarea elements', async () => {
      const result = await strategy.insert(mockElement, 'Test content');
      expect(result.success).toBe(true);
      expect((mockElement as HTMLTextAreaElement).value).toBe('Test content');
    });

    it('should dispatch events after insertion', async () => {
      const inputSpy = vi.fn();
      const changeSpy = vi.fn();

      mockElement.addEventListener('input', inputSpy);
      mockElement.addEventListener('change', changeSpy);

      await strategy.insert(mockElement, 'Test');

      expect(inputSpy).toHaveBeenCalled();
      expect(changeSpy).toHaveBeenCalled();
    });
  });

  describe('Error Handling', () => {
    it('should handle errors gracefully', async () => {
      const invalidElement = null as unknown as HTMLElement;
      const result = await strategy.insert(invalidElement, 'Test');

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });
  });
});
```

**Test Coverage Goals**:
- Constructor & configuration: 2-3 tests
- Platform detection: 3-5 tests
- Content insertion: 5-8 tests
- Error handling: 2-3 tests
- **Minimum**: 15-20 tests per platform strategy

---

#### 9. Create Manual QA Document

**File**: `docs/NEWPLATFORM_MANUAL_QA.md`

```markdown
# New Platform Manual QA Test Plan

## Prerequisites
- Chrome browser (v120+)
- Extension loaded as unpacked
- New Platform account
- Debug mode enabled

## Test Scenarios

### 1. Icon Visibility
**Steps:**
1. Navigate to newplatform.com
2. Locate input field
3. Verify icon appears

**Expected:**
- [ ] Icon visible and positioned correctly
- [ ] Icon has proper hover state
- [ ] Icon matches platform's design system

### 2. Content Insertion
**Steps:**
1. Click library icon
2. Select test prompt
3. Verify insertion

**Expected:**
- [ ] Content appears in input field
- [ ] No XSS vulnerabilities
- [ ] Send button becomes enabled

### 3. Performance
**Measurement:**
- Insertion time: <100ms
- No memory leaks after 50 insertions

<!-- Add comprehensive scenarios -->
```

---

#### 10. Build and Test

```bash
# The gates of AGENTS.md ("Done means green")
npm test && npm run lint && npm run lint:changed && npm run typecheck

# And, for a change to src/content, on the live Platforms (docs/TESTING.md)
npm run live:check

# Build extension
npm run build

# Load in Chrome
# 1. Open chrome://extensions/
# 2. Enable Developer mode
# 3. Load unpacked → select dist/
# 4. Navigate to newplatform.com
# 5. Test icon appears and insertion works
```

---

#### 11. Update Documentation

**Files to update**:
- `README.md` - Add to supported platforms table
- `docs/PLATFORM_INTEGRATION.md` - Add platform-specific notes
- `docs/CHROME_WEBSTORE_GUIDE.md` - Update supported platforms list

---

### Checklist for New Platform

```markdown
- [ ] Platform configuration added to `config/platforms.ts`
- [ ] Strategy class created in `platforms/newplatform-strategy.ts`
- [ ] Strategy registered in `STRATEGY_CONSTRUCTORS`, under the `strategyClass` of its `platforms.ts` entry
- [ ] Icon component created (content script + React)
- [ ] Settings UI updated with platform info
- [ ] Manifest permissions added (`host_permissions`, `content_scripts`), once the owner has decided: a host the published Release does not have disables the extension on update for every user (`src/test/guardrails/manifestHosts.test.ts`)
- [ ] Unit tests written (15+ tests)
- [ ] Manual QA document created
- [ ] All tests passing (`npm test`)
- [ ] Linting clean (`npm run lint`, and `npm run lint:changed` with no warning in the changed files)
- [ ] Types check (`npm run typecheck`)
- [ ] Manual testing completed on real site
- [ ] Documentation updated (README, content-script.md)
- [ ] Performance benchmarks met (<100ms insertion)
- [ ] Security verified (no XSS vulnerabilities)
```

---

## Testing Strategy

### Test Pyramid

```
       ┌─────────────┐
       │   Manual    │
       │   Testing   │  (QA documents, real browser testing)
       └─────────────┘
      ┌───────────────┐
      │  Integration  │
      │     Tests     │  (Cross-module interactions)
      └───────────────┘
    ┌───────────────────┐
    │    Unit Tests     │  (Individual modules, strategies)
    └───────────────────┘
```

### Testing Levels

| Level | Tools | Coverage | Example |
|-------|-------|----------|---------|
| **Unit** | Vitest + JSDOM | Individual functions, classes | Strategy `canHandle()` method |
| **Integration** | Vitest + JSDOM | Cross-module interactions | Storage → PromptManager flow |
| **Manual** | Chrome DevTools | Real browser, visual, UX | Icon positioning, theme sync |

### Key Test Categories

1. **Strategy Tests** (`platforms/__tests__/`)
   - Constructor configuration
   - `canHandle()` platform detection
   - Insertion method fallback tiers
   - Event dispatching
   - Error handling
   - Performance (caching, throttling)

2. **Component Tests** (`components/__tests__/`)
   - React component rendering
   - User interactions
   - State management
   - Hook behavior

3. **Service Tests** (`services/__tests__/`)
   - Storage operations
   - Prompt management (CRUD, duplicates)
   - Settings persistence

4. **Security Tests**
   - Admission (Hidden characters removed, limits refused not shortened, idempotent)
   - Verbatim delivery (text arrives exactly as stored)
   - XSS prevention (`HOSTILE_TEXTS` run through the prompt selector and each insertion path, asserting no markup is created)

---

## Performance Considerations

### 1. Content Script Performance

**Optimization Techniques**:

| Technique | Implementation | Benefit |
|-----------|---------------|---------|
| **WeakMap Caching** | Cache DOM element references | O(n) → O(1) lookups |
| **Query Throttling** | 1-second throttle on page-wide searches | Reduces CPU usage |
| **Mutation Observer Filtering** | Only process input-related mutations | 90% reduction in observer calls |
| **RequestAnimationFrame** | Icon position updates | Smooth 60fps rendering |
| **Intersection Observer** | Visibility tracking | Efficient scroll performance |

**Example: Gemini Strategy Caching**

```typescript
private _quillEditorCache: WeakMap<HTMLElement, HTMLElement | null> = new WeakMap();
private _lastPageWideSearchTime = 0;
private static readonly PAGE_WIDE_SEARCH_THROTTLE_MS = 1000;

private _findQuillEditor(element: HTMLElement): HTMLElement {
  // Cache hit: O(1)
  const cached = this._quillEditorCache.get(element);
  if (cached && document.contains(cached)) {
    return cached;
  }

  // Throttled page-wide search
  const now = Date.now();
  if (now - this._lastPageWideSearchTime > 1000) {
    this._lastPageWideSearchTime = now;
    const quillEditor = document.querySelector('.ql-editor');
    this._quillEditorCache.set(element, quillEditor);
  }

  return element; // Fallback
}
```

**Performance Impact**:
- First lookup: 1-5ms (page-wide search)
- Subsequent lookups: <0.1ms (cache hit)
- Memory overhead: <200 bytes (WeakMap auto-GC)

---

### 2. React Component Performance

**Optimization Techniques**:

```typescript
// Memoization
const siteInfo = useMemo(() => ({
  'claude.ai': { name: 'Claude', ... },
  // ... expensive computation
}), []);

// Callback stability
const handleToggle = useCallback((site: string) => {
  // ... handler logic
}, [dependencies]);

// Conditional rendering
{isLoading ? <Spinner /> : <PromptList prompts={prompts} />}
```

---

### 3. Storage Performance

**Locking for Race Conditions** (`AsyncMutex`, `src/utils/asyncMutex.ts`):

```typescript
// StorageManager: one keyed lock per storage key, shared across the popup, the side panel
// and the service worker through the Web Locks API (in-memory queue where it is missing)
private readonly mutex = new AsyncMutex({ scope: 'StorageManager' });

return this.mutex.withLock('prompts', async () => {
  // read, decide, write: no other context can write 'prompts' in between
});
```

**Benefits**:
- Prevents race conditions on concurrent storage access
- Ensures data consistency
- No data corruption

---

## Security Architecture

Prompt text is **Verbatim**: what the user saves is what the popup shows, what Copy copies and what Insertion delivers, with nothing stripped, escaped or shortened on the way. Safety rests on three things rather than on layers of pattern-based sanitizing: text is checked **once**, at Admission, on the write path; no place in the extension interprets Prompt text as markup; and the write path is enforced by the compiler.

The terms (Prompt, Admission, Verbatim, Hidden character) are defined in [`CONTEXT.md`](../CONTEXT.md). The decision and its trade-offs are recorded in [ADR-001](./adr/ADR-001-store-and-deliver-prompts-verbatim.md).

### Defense Layers

```
Text enters the Library
(create, edit, Share code, Backup restore, Pack; Category create, rename, restore)
    ↓
┌─────────────────────────────────────┐
│ Layer 1: Admission (once, on write) │
│ - Hidden characters removed         │
│ - Title and Category trimmed        │
│ - Empty or over-limit text refused  │
│   (never shortened)                 │
└─────────────────────────────────────┘
    ↓
Stored Verbatim
    ↓
┌─────────────────────────────────────┐
│ Layer 2: Verbatim delivery          │
│ - Reading never writes              │
│ - No sanitizing, trimming or        │
│   truncating on read or insertion   │
└─────────────────────────────────────┘
    ↓
┌─────────────────────────────────────┐
│ Layer 3: No HTML sink for text      │
│ - textContent / value               │
│ - execCommand('insertText')         │
│ - paste event, text/plain only      │
│ - Editor text APIs, React text      │
│ - Never innerHTML                   │
└─────────────────────────────────────┘
    ↓
Prompt selector / chat input (text stays text)
```

### Admission (the write path)

`src/services/promptAdmission.ts` is a pure module (no `chrome.*`) shared by the popup, the service worker and the content script. Every route that puts text into the Library is admitted the same way, including text the user typed or pasted: creating or editing a Prompt, opening a Share code, restoring a Backup, adding a Pack, and creating, renaming or restoring a Category. The check runs inside the text-writing methods of `StorageManager` (`savePrompt`, `updatePrompt`, `importPrompts`, `addPacks`, `saveCategory`, `updateCategory`, `importCategory`, `restoreCategory`), so no route can skip it. Callers handle a refusal (`AdmissionRefusedError`); a form can ask the same module whether text would be admitted, without saving, by calling the pure `admit()`.

| Rule | Behaviour |
|------|-----------|
| **Hidden characters** | Removed, and nothing else is removed: control characters other than newline, carriage return and tab; U+200B; bidirectional embeddings, overrides and isolates; U+2060-U+206F; the byte-order mark; Unicode tag characters (U+E0000-U+E007F) except inside the England, Scotland and Wales flag emoji |
| **Kept** | U+200C and U+200D (joiners in emoji, Persian and Indic words), U+200E and U+200F (direction marks), variation selectors, and all visible text, including angle-bracket tags such as `<example>` |
| **Trimming** | Title and Category names are trimmed; content never is. Content that is only whitespace is refused as empty |
| **Size limits** | `PROMPT_LIMITS`: title 100, content 20,000, Category name 50 characters. Over-limit text is refused, never shortened. A Backup restore skips and reports refused Prompts and restores the rest |
| **Idempotent** | Admitting text that has already been admitted changes nothing |

### Types and the single typed writer

- `StoredPrompt` is a Prompt as read from storage; `AdmittedPrompt` is a Prompt whose text has just been through Admission. Both are classes with a private member, so they are nominal: an object literal or an object spread cannot be assigned to them (a `unique symbol` brand would survive spread and could be forged). They widen to a plain `Prompt`, so UI code is unaffected.
- Only `readPrompt()` / `readPrompts()` make a `StoredPrompt`, and only `admitNew()`, `admitEdit()` and `admitRestored()` make an `AdmittedPrompt`.
- `StorageManager.writePrompts()` is the only way to write the `prompts` key and accepts only those types, so a route that skips Admission does not compile. It writes the stored entries that are not readable Prompts back after them, as they are, so an ordinary write never drops what it could not read (`writeCategoriesAndPrompts()` does the same).
- The one documented exception is `StorageManager.writeScrubbed()`, used only by `upgradeStoredData()`. The upgrade pass works on raw stored entries and must keep ones that are malformed or already over the limits rather than drop them, so it cannot go through the typed writer. It writes only the keys it is given, in one atomic `set`.
- The guarantee covers the write method, not raw `chrome.storage.local` calls, and `as unknown as` casts still compile. The types do not survive JSON or messaging, so a receiver re-parses with `readPrompts()`.

### Existing data (upgrade pass)

On extension update (`chrome.runtime.onInstalled`, reason `update`) and at every browser startup (`chrome.runtime.onStartup`), the service worker calls `StorageManager.upgradeStoredData()`, which cleans stored Prompts, Category names and the default Category of Hidden characters, and gives an id to a stored Prompt that has a title and content but none. It works on raw stored values, never refuses, shortens or deletes a Prompt (including one already over the limits), never trims Prompt text (it trims only the labels Admission trims: Category names, a Prompt's category and the default Category), writes nothing when there is nothing to clean, writes every key that changed in one atomic `set`, and is safe to run any number of times. If cleaning makes Category names the same ignoring case, one is kept (names that already had a partner ignoring case are never merged by the pass) and the others are merged into it; their Prompts and the default Category are re-pointed to the kept name in the same write, and a name that cleaning empties goes to the default Category. A run that fails, or a service worker stopped before the write, is retried at the next browser startup; on a clean Library that run only reads. It runs under the same locks as the Prompt and Category writes it competes with, shared across contexts.

At the same two moments the service worker calls `upgradeStoredSiteSettings()` (`src/services/siteSettings.ts`): Site settings stored by a release that kept the list of the Platforms that were on are written back as the Platform choices that list stands for, and so are Site settings whose list such a release changed after a rollback (it saves the whole object back, so its switches win over the Platform choices it carried), under the Site settings lock, so a Platform added later takes its default (on) for every user. It writes nothing on any other store and is retried at the next startup when it fails; until it runs, every reader already reads the old list as those choices.

### Delivery: no HTML sink for Prompt text

- **Reading**: the content script reads Prompts through the shared `readPrompts()` (`getPrompts()` in `src/content/utils/storage.ts`). Reading never writes. Entries that are not Prompts at all are skipped, but no Prompt is changed, truncated or dropped because of what its text says.
- **Prompt selector**: its React components (`src/content/selector/`) render title, Category and Prompt text as text nodes, never as markup, and pass the Prompt id through unchanged.
- **Insertion**: strategies only set text, through `value`, `textContent` or text nodes, `document.execCommand('insertText')`, a `paste` event whose `DataTransfer` carries only `text/plain` (`LexicalStrategy`), or the editor's own text API (ProseMirror `insertText`, Quill `insertText`). Nothing is parsed as markup.
- **No HTML sink**: the only `innerHTML` assignment in the extension source sets a static help banner in the element picker, with no interpolated text.

### Where DOMPurify is still used

DOMPurify is not applied to Prompt text on write, on read, on insertion or on display (the search highlight in `PromptCard` splits the stored title around matches and React renders every part as text). One narrow role remains:

- **Configuration security** (`src/utils/configurationSecurity.ts`): text fields of custom site configurations, which can arrive through shared configuration codes, are sanitized with no tags or attributes allowed.

### Security Best Practices

1. **Never use `innerHTML` for Prompt text** - Always use `createTextNode()`, `textContent` or `value`
2. **Admit once** - At the write path (`promptAdmission`), never again on read or insertion
3. **Never rewrite Prompt text on read or insertion** - It is Verbatim; over-limit text is refused at Admission, never shortened
4. **Never write the `prompts` key directly** - Go through `StorageManager`, whose typed writer is what makes Admission impossible to skip
5. **Read stored Prompts with `readPrompts()`** - One definition of a stored Prompt for every bundle; entries that are not Prompts are skipped
6. **Use Content Security Policy** - Compatible with strict CSP
7. **Audit sensitive operations** - Element picker logs security events

**Example: Secure DOM Construction**

```typescript
// ❌ UNSAFE - Prompt text would be parsed as markup
element.innerHTML = promptContent;

// ✅ SAFE - Prompt text stays text, exactly as stored
const textNode = document.createTextNode(promptContent);
element.appendChild(textNode);
```

---

## Conclusion

This architecture provides:

- ✅ **Extensibility**: Easy to add new platforms (Strategy Pattern)
- ✅ **Testability**: Dependency injection, modular design
- ✅ **Performance**: Caching, throttling, efficient DOM operations
- ✅ **Security**: Admission once at the write path, Verbatim delivery, no HTML sink for Prompt text
- ✅ **Maintainability**: Clear separation of concerns, comprehensive documentation

Follow this guide when adding new platforms or modifying existing components to maintain architectural consistency and code quality.

