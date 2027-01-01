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

**Key Interfaces**: the members of `PlatformStrategy` a strategy implements, the two insertion helpers it calls, and the two checks, `takesPrompt()` and `focusForInsertion()`, it asks before `insertIntoTextControl()`, without their bodies (hence `declare`). Left out: the protected `insertionRange()`, and `replaceEditableText()`, which `LexicalStrategy` calls; the logging helpers `_debug()`, `_warn()` and `_error()`, and the private members.

```typescript
// base-strategy.ts
import type { InsertionResult, PlatformConfig } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';

export declare abstract class PlatformStrategy {
  readonly name: string;
  readonly priority: number;
  protected config?: PlatformConfig;
  // The hostname given (dependency injection for testing), window.location.hostname otherwise
  protected hostname: string;
  // The site was turned off, or the page left: a strategy that waits before it writes reads it after the wait
  protected writingStopped: boolean;

  constructor(name: string, priority: number, config?: PlatformConfig, hostname?: string);
  // Called by PlatformManager.cleanup({ stopWriting: true })
  stopWriting(): void;

  // Picks the strategy that inserts into the element and undoes it, not whether the Prompts button shows
  abstract canHandle(element: HTMLElement): boolean;
  // Puts the content where the caret of the field is, in place of the text selected there
  abstract insert(element: HTMLElement, content: string): Promise<InsertionResult>;
  // The selectors the input field is found with
  abstract getSelectors(): string[];
  // Undo: puts back the whole text the field held
  restore(element: HTMLElement, text: string): Promise<InsertionResult>;

  // Optional: the Platform's icon (null takes the default one), and its clean-up
  createIcon?(uiFactory: UIElementFactory): HTMLElement | null;
  cleanup?(): void;

  // Shared by the strategies: insertion at the caret, for each kind of input field
  protected insertIntoTextControl(element: HTMLTextAreaElement | HTMLInputElement, text: string): boolean;
  protected insertEditableText(element: HTMLElement, text: string, via: string): InsertionResult;
  // Asked before insertIntoTextControl(), before the focus moves: false fails the Insertion
  protected static takesPrompt(field: HTMLTextAreaElement | HTMLInputElement): boolean;
  // The focus, with the user's caret kept whatever the page's focus handler does: false fails the Insertion
  protected static focusForInsertion(field: HTMLElement): boolean;
}
```

An Insertion goes where the caret is (see `CONTEXT.md`, Insertion). The focus is in the Prompt selector while the user chooses, so `PromptSelectorController` reads the caret of the field when the selector opens (`insertionPointOf()` in `src/content/selector/inputText.ts`) and selects it again right before it calls the strategy (`selectInsertionPoint()`). A strategy therefore inserts at the field's current selection, and never sets the whole value of the field: `insertIntoTextControl()` does it for a `<textarea>` or an `<input>`, `insertEditableText()` for a contenteditable editor, through the browser's editing command. A strategy asks `PlatformStrategy.takesPrompt()` of a `<textarea>` or an `<input>` first, before it moves the focus; it applies `takesPrompt()` of `src/content/selector/inputText.ts`, the rule the Prompt selector follows too. It accepts a field the user can type in, neither disabled nor read-only: a `<textarea>`, or an `<input>` of a type the user types text in (text, search, url, tel, email, or a missing or unknown type) other than password, whose value is masked and a credential. On any other field, such as a Send button picked on a Custom site, a checkbox, a password field or a disabled `<textarea>`, the strategy fails the Insertion without changing the field's value or moving the focus. So does a field the page's own focus handler locks as it takes the focus (`PlatformStrategy.focusForInsertion()`), its value left as it was. As the Prompt selector starts to close without an Insertion (Escape, its Close button, or a second click on the Prompts button), or after a failed Insertion the user has not moved on from, it gives the keyboard back to a field the user types in, a contenteditable editor included, but never leaves it on a field that `takesPrompt()` refuses, nor on one the page locks as it takes the focus, where the next Enter or Space would press a Send button and send the page's form. The keyboard goes instead to what had it when the selector opened, which is the Prompts button when a click or Enter on it opened the selector; when that was the field itself, or is gone, to the Prompts button; with neither in the page, no control of the page gets it. When the page's own focus handler locks the field and gives the keyboard to another field `takesPrompt()` accepts, such as its full editor, it stays there; it does not stay on any other control, such as its Send button, and goes back as above (`focusField()` and `focusInstead()` in `src/content/selector/controller.ts`, ticket My-Prompt-Manager-zhye). A `//` in a field `takesPrompt()` refuses opens nothing, stays where it is, and the field is not read (`listenForSelectorTrigger()` in `src/content/core/injector.ts`, ticket My-Prompt-Manager-ljuc). The rule is asked at each slash, so `//` works again once the page unlocks the field or shows the password as text; right before the field is read, only its kind is asked again (`takesPromptByKind()`), since a page may lock a text field for a moment as it hears each character. A Prompt chosen from the Prompts button for a field that takes none by its kind is refused by the Prompt selector itself, with no strategy asked and nothing of the field read: neither its value or text, for Undo and for the confirmation, nor its caret (`insert()` and `listenFeedback()` in `src/content/selector/controller.ts`). `DefaultStrategy` and `LexicalStrategy` ask it of both kinds of field. `ChatGPTStrategy`, `CopilotStrategy` and `MistralStrategy` are handed no `<input>`, only a `<textarea>` (ChatGPT's and Mistral's beside their editors), and ask it of that one; `CopilotStrategy` does through `insertIntoReactTextarea()`, which asks both checks itself. An Insertion keeps the plain text around the caret, not always the field's markup: `insertEditableText()` reads the text before and after the caret first (`textAround()`), and when the editing command is refused, or the field does not read as expected afterwards, it writes the whole text of the field again as plain lines (the text before the caret, the content, the text after it). When that text cannot be read, nothing is written over it: the editing command is trusted, and a refused one is a failed Insertion (`{ success: false }`). `restore()` always replaces everything the field holds.

Between a `//` and the Prompt selector, 40 to 110 ms pass on a live page: the two characters are removed, the Library is read and, the first time, React is loaded. A key can come every 30 ms. `openFromTyping()` of `src/content/core/injector.ts` holds the letters typed meanwhile out of the field (`HeldLetters`, `src/content/selector/heldLetters.ts`), and the selector opens on their search (My-Prompt-Manager-hlok). The field does not have them, nor the listeners the page has on the document or below; a listener of the page on `window`, in the capture phase, still hears each key. An Enter after them is held too: on the page it would send the message. So is text that comes after them with no key (the emoji picker, a dictation). A held key is kept from the page until it is up, even once the opening is over or the site is turned off, or until the window loses the focus: an Enter still down repeats, and some sites send as it goes up. An opening lives only while what the user types goes to that field, to the one ChatGPT put in the place of its loading one, or to no field (My-Prompt-Manager-qxto). Another field takes what the user types too, a password for one: any `<input>` text is typed in, a `<textarea>`, an editor, a `<select>`, one in a shadow root of the page, open or closed, any frame, whose field is not looked for, and an element whose text the page writes itself (EditContext). Any of these inside the editor itself is another field as well, though its keys pass through the editor and even if the page locks that editor meanwhile, and so is the field of the `//` once the page has made a password of it, or any control that takes no Prompt. What is editable inside the editor is the editor's, and a field the page locks for now is still the same one. That is one rule (`isAnotherField()` of `src/content/selector/inputText.ts`), asked at each key: a key, a paste or text there drops the opening. It is asked again right before the `//` is removed, before the selector shows and before it takes the focus: in another field, the `//` stays or the selector stays closed. That is what covers a frame, whose keys the page's document does not hear. A focus that moves and comes back before then changes nothing. Nothing is taken from the other field: no key, nor its going up, no focus, no caret, no event. A Prompt selector opened from the Prompts button opens wherever the focus is. The opening is dropped too on any other key in the field (a shortcut, a character typed with Alt, a line break, a key of an input method), a paste, a drop, a composed word, a click, an opening that fails or is cancelled, a cleanup, or after one second. A space or a slash right after the `//` is text (`// note`) and drops it as well. The letters are then typed in the field (`typeAtCaret()`), with the browser's editing command, which writes where the focus is: at once, before what comes next has its effect, when the field has the focus. When the focus is anywhere else (another field, a button, a link, a dialog, nothing, the search of the Prompt selector), it stays there, so the next key is for what the user is on, and the letters wait in memory, with no limit of time (`WaitingLetters` of `heldLetters.ts`): they are typed where the `//` was as soon as the field has the focus again. The user does not see them in the draft until then. The extension gives the field the focus for them in two cases only (`bringBack()`): the page closes the selector as it opens, and the focus, which no control of the page has taken, was the selector's; or the Prompts button is pressed, and the letters go in the field right before the selector shows, so that the Prompt comes after them. They are lost if the field is out of the page as the focus next moves (one the page puts back before then has them), unless ChatGPT's loading field is followed into its editor; if the page has made a password of it, in which no letter is typed; if the page's address has changed since the `//`, the same field being then another conversation's; and at each cleanup of the injector (the site turned off or edited in Settings, an in-page navigation), which forgets them and takes away the listener of the focus they had (`PromptSelectorController.destroy()`). When the field has left the page already as the opening ends, they go to the one the Platform's selectors name, if it has the focus then, and never to any other. They are in no log. Chrome handles a key that waits before any timer, so on a page busy with the slash the next letter comes before the field is read: that letter has it read (`waiting` in `listenForSelectorTrigger()`).

ChatGPT, while it loads, shows a `<textarea>` in its composer, then puts its editor there with the text carried over (My-Prompt-Manager-0c6i, My-Prompt-Manager-p7a4). `src/content/selector/loadingField.ts` holds what the content script does for it, on ChatGPT only, chosen by the Platform's hostname. A handler of the page on `window`, in the capture phase, calls `stopPropagation()` on that `<textarea>`'s keydown, beforeinput, input, paste, compositionstart, pointerdown and click, among others, so for that field alone, which the handler marks with `data-has-text`, the slash, the user's actions while the selector opens and the press outside the open selector are heard on the window (`heardOn()`); for any other field, ChatGPT's own editor included, on the document, never on both. Once the `//` is out of the text, if the `<textarea>` leaves the page before the selector shows or while it is open, the selector goes over the field in its place (`replacementOf()`): ChatGPT's editor, or another of these `<textarea>`s. It must be the only one to show since the `//`, at the same address, outside any dialog, with the text the old one still holds; with any doubt, nothing opens, and an open selector closes. ChatGPT gives its editor the focus as it comes, even when the selector did not have it (a press on its footer, another tab in front): the selector takes it back, on each `focusin` and every 250 ms, three times at most, before it closes. An exchange in the very task that writes the second slash leaves the `//` in the text, and the selector closed. A selector opened from the Prompts button closes with its field.

Where the icon goes is not a strategy's business: `PlatformManager.getIconPlacement()` returns the active Platform's `iconPlacement` chain from `src/config/platforms.ts`, and the injector resolves it with `resolveIconPlacement()` and `placeAtAnchor()` of `src/content/core/icon-placement.ts`.

A strategy whose `insert()` or `restore()` waits for the Platform's editor before it writes (Claude's, Gemini's and the Lexical ones) reads `writingStopped` after each wait, and fails without writing when it is set: the user turned the site off or left the page meanwhile. An edit of the Custom site does not set it, and an in-page navigation starts over only once the Insertion is done, so the Insertion the user asked for ends.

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

**Example**: `src/content/platforms/copilot-strategy.ts`. Its `insert()` checks the content type with `validateContent()`, then inserts the content exactly as given with `insertIntoReactTextarea()`, and its `canHandle()` takes a textarea alone. The `add-platform` skill's Pattern 1 (React-Based Platforms) is the template to start from.

**Shared Methods**:
- `validateContent(content)`: Type check only (the content must be a string); content is never trimmed, shortened or sanitized
- `insertIntoReactTextarea(element, content, platformName, methodName?)`: React-compatible textarea insertion. It asks `takesPrompt()` and `focusForInsertion()` itself, and fails the Insertion on a textarea that is disabled or read-only, or that the page locks as it takes the focus

**Benefits**:
- **Code Reuse**: the content type check and the React insertion are written once; `CopilotStrategy` is the one strategy that extends it (`M365CopilotStrategy` extends `LexicalStrategy`)
- **Single Source of Truth**: React patterns centralized
- **Future Scalability**: Easy to add new React-based platforms
- **Consistent Behavior**: All React platforms use same insertion logic

#### Lexical Strategy (Specialized Base Class)

**Purpose**: The Insertion and Undo of a Platform whose input field is a Lexical editor (`data-lexical-editor` on the field)

**When to Use**: Perplexity and Microsoft 365 Copilot. Ask this first: a Lexical editor on a React page is still a Lexical editor.

**Implementation**: `LexicalStrategy` (`src/content/platforms/lexical-strategy.ts`) extends `PlatformStrategy` and implements `insert()` and `restore()`:

1. **Insertion**: a `paste` event whose `DataTransfer` carries only `text/plain`, where the caret is; Lexical lays the lines out itself. When nothing on the page takes the paste, the base strategy's `insertEditableText()` inserts instead; once the editor took it, the text is never written again by another path. A `<textarea>`, or an `<input>`, that `takesPrompt()` accepts takes the text through `insertIntoTextControl()`; any other `<input>`, and a field that is disabled or read-only, or that the page locks as it takes the focus, fails the Insertion.
2. **Undo**: `restore()` pastes the whole draft over everything a contenteditable field holds, so its line breaks come back too; any other field goes to the base strategy's `restore()`.

A subclass gives only its constructor (name, priority, selectors), `canHandle()`, `getSelectors()` and `createIcon()`: `perplexity-strategy.ts` and `m365copilot-strategy.ts` are the two.

---

### 2. Factory Pattern with Strategy Registry

**Purpose**: Data-driven strategy instantiation without conditional logic

**Implementation**: a strategy is registered in two places. `STRATEGY_CONSTRUCTORS` (`src/content/platforms/strategy-constructors.ts`) maps each `strategyClass` name to its class, and each entry of `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`) names its `strategyClass`. `PlatformManager` builds its registry from the two, once, when the module loads. The block is an excerpt of the two files, cut to the registry: their imports are left out, so are the debug logs and the `try`/`catch` around each `new`, and `_initializeStrategies()`, the private method that calls `_createStrategyForHostname()` with the page's hostname:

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

**Configuration-Driven Architecture**: Gemini's entry, without its `brandColors` and `iconMethod` (the real `SUPPORTED_PLATFORMS` is a frozen `Record<string, PlatformDefinition>`):

```typescript
// config/platforms.ts
export const SUPPORTED_PLATFORMS = {
  gemini: {
    id: 'gemini',
    hostname: 'gemini.google.com',
    displayName: 'Google Gemini',
    priority: 85,
    defaultEnabled: true,
    selectors: [
      'div.ql-editor[contenteditable="true"][role="textbox"]',
      'rich-textarea .ql-editor',
      '[data-placeholder*="Gemini"]',
      'div[contenteditable="true"]'
    ],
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
- Easy to add platforms by updating config + `STRATEGY_CONSTRUCTORS`

**Limits**:
- A `strategyClass` that `STRATEGY_CONSTRUCTORS` does not have is caught by no type check, and that Platform gets `DefaultStrategy` alone. It is warned about in Debug mode only, as every warning of the content logger (`src/content/utils/logger.ts`): `buildStrategyRegistry()` warns as the module loads, before the logger has read the Debug mode switch, so in a release build that warning never prints; on the Platform's page, `_createStrategyForHostname()` warns `No strategy found for platform`

---

### 3. Dependency Injection

**Purpose**: Decouple components from global state for testability

**Examples**: `PlatformStrategy`'s constructor takes an optional `hostname` and keeps it in `this.hostname`, `window.location.hostname` when none is given (`base-strategy.ts`). A strategy passes it on to `super()` and reads `this.hostname`; it neither reads `window.location` nor sets `this.hostname` itself. The two class blocks below are excerpts: their constructors alone, without the imports and without `canHandle()`, `insert()` and `getSelectors()`, which every strategy implements.

**Before (hard dependency on window.location)**:
```typescript
export class ClaudeStrategy extends PlatformStrategy {
  constructor() {
    super('claude', 100);
    this.hostname = window.location.hostname; // ❌ Hard to test
  }
}
```

**After (dependency injection)**, as in `claude-strategy.ts`:
```typescript
export class ClaudeStrategy extends PlatformStrategy {
  constructor(hostname?: string) {
    super('claude', 100, {
      selectors: [
        'div[contenteditable="true"][role="textbox"].ProseMirror'
      ],
      priority: 100
    }, hostname); // ✅ Injectable: the base constructor keeps it
  }
}
```

**Test usage**, in `src/content/platforms/__tests__/`:
```typescript
import { describe, expect, it } from 'vitest';

import { ClaudeStrategy } from '../claude-strategy';

describe('ClaudeStrategy', () => {
  it('takes the hostname it is given, with no mocking of window.location', () => {
    const field = document.createElement('div');
    expect(new ClaudeStrategy('claude.ai').canHandle(field)).toBe(true);
    expect(new ClaudeStrategy('example.com').canHandle(field)).toBe(false);
  });
});
```

**Applied Throughout**:
- `PlatformStrategy` accepts optional `hostname`

**Not injected**: `StorageManager` and `PromptManager` are singletons whose private constructors take no argument; `StorageManager` reads the global `chrome`, and `PromptManager` gets its `StorageManager` from `StorageManager.getInstance()`. Tests fake them instead of injecting: `src/test/setup.ts` replaces the global `chrome` with a fake whose storage is in memory and emptied before each test, and spies on both `getInstance()` so that each returns, in each test, a fresh instance whose methods are `vi.fn()` calling the real ones. A test runs the real logic on the fake storage and can still mock one method; the `PromptManager` instance reaches the faked `StorageManager` through that spy. `docs/testing/unit.md` ("What `src/test/setup.ts` gives every test") has the details.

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

  // Writes run under the mutex (see below). A read takes no lock but to repair: getPrompts takes PROMPTS to
  // give a new id to a Prompt that shares one, getCategories takes CATEGORIES to merge two Categories of the
  // very same name, to give a new id to one that shares one, or to write the default Category. The locks are
  // not reentrant: a writer reads through readPromptsWithOwnIds() (readPromptsRepairing() for deletePrompt,
  // deleteCategory and restoreCategory) and readCategoriesWithDefault(), never through getPrompts() or
  // getCategories() (docs/SERVICES_AND_HOOKS.md, StorageManager: locks)
  async getPrompts(): Promise<StoredPrompt[]> {
    const prompts = readPrompts(await this.getStorageData<unknown>(this.STORAGE_KEYS.PROMPTS));
    // Reading never changes text (see Security Architecture), and writes only a new id to a Prompt
    // that carries the id of one before it, under the lock, read again inside it (My-Prompt-Manager-3dh7)
    if (new Set(prompts.map(prompt => prompt.id)).size === prompts.length) {
      return prompts;
    }
    return this.mutex.withLock(this.STORAGE_KEYS.PROMPTS, async () => readPrompts(await this.readPromptsWithOwnIds()));
  }

  // AsyncMutex (src/utils/asyncMutex.ts): navigator.locks.request('StorageManager:' + key, operation),
  // with the in-memory queue where the Web Locks API is missing
}
```

**Benefits**:
- Prevents race conditions on storage operations, within a context and across contexts
- One write path: Prompt text is admitted (Hidden characters removed, limits enforced) inside the text-writing methods, so no route can skip it
- Tested without injection: `src/test/setup.ts` replaces the global `chrome` with an in-memory fake and spies on `getInstance()`, so each test gets a fresh instance running the real logic (see Dependency Injection above, and `docs/testing/unit.md`)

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

// Host grants → Service worker: Chrome tells it of every grant and revoke of a host the manifest does not
// list (a Custom site, copilot.com, copilot.cloud.microsoft); it injects into the open tabs there, or tells
// them to stop, and ends the picks of the Element picker there
chrome.permissions.onAdded.addListener(() => void followHostGrants());
chrome.permissions.onRemoved.addListener(() => void followHostGrants());
```

**Event Types**:
- `cleanup`: Remove all injected UI elements
- `testSelector`: Preview custom positioning
- `HOST_GRANT_CHANGED` (service worker → content script on a Custom site or at a host to grant): `{ origin, granted }`, sent after every grant or revoke, and left by a page of another origin; `granted: false` stops the content script until `granted: true` (`src/services/hostGrants.ts`)
- `GET_HOST_GRANT` (content script → service worker, as it starts on a Custom site or at a host to grant): answered `{ granted }` for the sender's tab, or `{ error }`

---

## Core Components

### Content Script Architecture

```
src/content/
├── index.ts                       # Entry point
├── types/                         # TypeScript definitions
│   ├── index.ts                   # Core types
│   ├── platform.ts                # Platform-specific types
│   └── ui.ts                      # UI types
├── utils/                         # Utilities
│   ├── logger.ts                  # Centralized logging
│   ├── orphan.ts                  # Whether the extension is gone from under the script (updated, turned off, removed)
│   ├── dom.ts                     # DOM manipulation
│   ├── storage.ts                 # Storage access
│   ├── styles.ts                  # CSS of the Prompts button, injected in the page
│   └── theme-manager.ts           # Theme sync
├── ui/                            # UI components
│   ├── element-factory.ts         # The Prompts button of each Platform
│   └── event-manager.ts           # Event listener cleanup
├── selector/                      # Prompt selector, in a shadow root (ADR-002)
│   ├── controller.ts              # Shadow host, open/close, placement, insertion hand-off, confirmation and Undo
│   ├── inputText.ts               # Plain text of the input field, the // trigger, where an Insertion goes (the caret), whether the field takes a Prompt (takesPrompt), pure DOM
│   ├── heldLetters.ts             # The letters typed right after a //, held out of the field while the selector opens: its search, or the field's again, pure DOM
│   ├── loadingField.ts            # The field ChatGPT shows while it loads: where its events are heard, and which field takes its place, pure DOM
│   ├── InsertionFeedback.tsx      # Pill ('Inserted "title"' + Undo, or "Couldn't insert") and sweep over the field
│   ├── selectorMachine.ts         # State machine (closed, list, variables, closing), pure
│   ├── selectorKeys.ts            # Keyboard rules: (state, key) -> state, pure
│   ├── selectorData.ts            # Tabs and the Prompts of each, search, pure
│   ├── position.ts                # Above or below the input field, pure
│   ├── selectorStyles.ts          # Stylesheet of the shadow root, on the color tokens
│   ├── motion.ts, font.ts         # Durations and curves; Schibsted Grotesk from the package
│   ├── render.tsx                 # React root, imported on first opening
│   └── Picker*.tsx                # PickerPopover, PickerTabs, PickerList, PickerFill
├── platforms/                     # Strategy implementations
│   ├── base-strategy.ts           # Abstract base
│   ├── react-platform-strategy.ts # Abstract base of a React textarea
│   ├── claude-strategy.ts         # Claude.ai
│   ├── chatgpt-strategy.ts        # ChatGPT
│   ├── gemini-strategy.ts         # Google Gemini
│   ├── mistral-strategy.ts        # Mistral.ai
│   ├── lexical-strategy.ts        # Lexical editors, as a paste
│   ├── perplexity-strategy.ts     # Perplexity
│   ├── copilot-strategy.ts        # Microsoft Copilot
│   ├── m365copilot-strategy.ts    # Microsoft 365 Copilot
│   ├── default-strategy.ts        # Fallback
│   ├── platform-field.ts          # A built-in Platform's input field: a textarea or an editable element
│   ├── strategy-constructors.ts   # STRATEGY_CONSTRUCTORS: strategyClass names to strategy classes
│   ├── index.ts                   # Re-exports the strategies
│   └── platform-manager.ts        # Orchestration
├── modules/
│   └── element-picker.ts          # Security-focused element picker
└── core/
    ├── injector.ts                # Main orchestrator
    ├── insertion-manager.ts       # Platform insertion coordinator
    ├── icon-placement.ts          # Resolves a Platform's anchor chain; watches the placed icon, places it again after a re-render or once a toolbar rendered after the editor shows (5 s grace, then a look a second for an icon on the overlay). On a Custom site, watches the element the icon stands by
    ├── picked-element.ts          # Custom site: which element of the page is the picked one, at the start and once the page has rendered it again
    └── anchored-overlay.ts        # Icon anchored on an element: CSS Anchor, then Floating UI
```

### Component Responsibilities

| Component | Responsibility | Pattern |
|-----------|---------------|---------|
| `PromptLibraryInjector` | Detect inputs, inject icons, manage lifecycle | Orchestrator |
| `IconPlacementController` | Remember which icon was placed for which editor, ask for a new placement when the Platform removes it, or when the toolbar it waited for renders within a grace period, after which the overlay is reported and an icon on the overlay keeps looking for the chain's first anchor or the user's pick, once a second at most. On a Custom site, the same when the page takes away or hides the element the icon stands by, or shows it again | Controller |
| `PickedElement` | On a Custom site, find the element the user picked: the best match of its fingerprint as the site starts, then the one that shows the same, or stands at its place, once the page has rendered it again | Matcher |
| `AnchoredOverlay` | Keep the icon on its reference element when no toolbar holds it: CSS Anchor Positioning, then Floating UI | Strategy |
| `PlatformInsertionManager` | Coordinate strategy selection and insertion | Mediator |
| `PlatformManager` | Manage strategy registry and instantiation | Factory |
| `UIElementFactory` | Create platform-specific UI elements | Factory |
| `StorageManager` | Centralized storage with keyed locks shared across contexts (Web Locks API) | Singleton |
| `promptAdmission` | Admission of Prompt text, the one reader of stored Prompts, the upgrade scrubs (shared by popup, service worker and content script) | Pure module |
| `PromptManager` | Business logic (creating and updating Prompts, validation, sorting, duplicates) | Service |
| `PromptSelectorController` | Open, place and close the Prompt selector in its shadow root; render its opening in one task (`renderNow()` of `render.tsx`), so what the user types as it shows is never in the page nor lost (My-Prompt-Manager-gmrk), after the page's observers have seen it enter, on the search of the letters typed since the `//`; until the page's next task is over (`watchEntry()`), take the focus back as soon as the page's script has given it to its own field, before the keys that wait (My-Prompt-Manager-wxe4; a page that does so later, or each time its field loses it, keeps the focus, as in 2.0.1), never from another field (My-Prompt-Manager-qxto), and, when the page closes the selector or takes it out, type what its search holds in the input field and keep from the page an Enter pressed before that (My-Prompt-Manager-hlok); move it over the editor that takes the place of ChatGPT's loading field; hand the chosen Prompt back for Insertion; confirm it and undo it. Closed with nothing to insert, the input field has the focus back as the 180 ms closing animation starts, or, when it takes no Prompt, the control that had it before (My-Prompt-Manager-zhye); a `//` typed during the animation opens the selector again, and a press on the popover that leaves does not take the focus (My-Prompt-Manager-kedx) | Controller |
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
    │   │       Failure, text around the caret read (textAround()) → ▼
    │   │       Failure, text around the caret unreadable → Return error (nothing written)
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
├─ YES → Use LexicalStrategy (step 3c)
│   │
│   └─ Examples:
│       • Perplexity (www.perplexity.ai)
│       • Microsoft 365 Copilot (m365.cloud.microsoft)
│
├─ A textarea that React manages? → Use ReactPlatformStrategy (step 3b)
│   │
│   └─ Examples:
│       • Microsoft Copilot (copilot.microsoft.com)
│   │
│   └─ Benefits:
│       • Automatic React event handling
│       • Built-in content type check
│
└─ Neither → Use PlatformStrategy (step 3a)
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

For a field that is neither a Lexical editor nor a React textarea, extend `PlatformStrategy`. Start from the template of the `add-platform` skill's Step 3 (`.claude/skills/add-platform/SKILL.md`, Step 3: Create the Platform Strategy), named after your Platform: `NewPlatformStrategy` here, `YourPlatformStrategy` there. `src/content/platforms/mistral-strategy.ts` is a whole one built on it.

- It implements `canHandle()`, `insert()` and `getSelectors()`, the three abstract methods of `PlatformStrategy` (see Key Interfaces under [Strategy Pattern](#1-strategy-pattern)), and may give `createIcon(uiFactory)`.
- Content is Verbatim: insert it exactly as given. Do not sanitize, trim or shorten it here; it was admitted once, when the Prompt was saved.
- It goes where the caret of the field is, in place of the text selected there: `insertIntoTextControl()` for a `<textarea>` or an `<input>` that `PlatformStrategy.takesPrompt()` accepts and that `PlatformStrategy.focusForInsertion()` gives the focus (any other fails the Insertion), `insertEditableText()`, which calls `focusForInsertion()` itself, for a contenteditable editor. Do not call `focus()` before either: the page's own focus handler can move the caret, and `focusForInsertion()` is what puts it back. Never set the whole value of the field or clear it, or the user loses the text around the caret. An editor with an API of its own can take the text first, at its own selection, as `GeminiStrategy` does with Quill (Pattern 3 of [PLATFORM_INTEGRATION.md](./PLATFORM_INTEGRATION.md)).
- Both helpers tell the page of the change, as typing would. `insertIntoTextControl()` sends `input` and `change`; when an `<input>` would not keep the text as it is (the browser drops the line breaks of its value), it writes and sends nothing, and returns false. `insertEditableText()` runs the editing command, which sends its own `input` event; when the command is refused, or the field does not read as expected after it, `insertEditableText()` goes on to write the whole text itself (`writeEditableText()`) and sends one more `input` event, carrying the inserted text alone. The two paths are not exclusive: a field whose command ran but read differently hears both events. That second path needs the text around the caret, which `insertEditableText()` reads before the command (`textAround()`): when it cannot be read, the command's own result stands, and a refused command returns `{ success: false }` with nothing written and no event sent.
- Dispatch no other `input` event carrying the content: on Perplexity, such an event made Lexical insert the text a second time (the header comment of `lexical-strategy.ts`). `GeminiStrategy` and `ClaudeStrategy` still send one after their Insertion (`_dispatchAngularEvents()` in `gemini-strategy.ts`, and after the editing command in `claude-strategy.ts`); their editors, Quill and ProseMirror, do not take its `data` as text.

---

#### 3b. Create Strategy Class (React Platform)

**File**: `src/content/platforms/newplatform-strategy.ts`

For a textarea that React controls, extend `ReactPlatformStrategy`. Start from the `add-platform` skill's Pattern 1 (React-Based Platforms), with the constructor, `getSelectors()` and `createIcon()` of its Step 3 template. Its `canHandle()` takes a textarea alone, so a contenteditable falls to `DefaultStrategy` rather than to an `insert()` that refuses it. `src/content/platforms/copilot-strategy.ts` is the real one.

**Key Points for React Platforms**:
1. **Use** `validateContent()` for the content type check, then insert the content exactly as given (never sanitize, trim or shorten it)
2. **Use** `insertIntoReactTextarea()` for insertion (handles all React events, and refuses a textarea that takes no Prompt)
3. **Handle errors**: Pattern 1 returns a failure for content that is not a string and for an element that is not a textarea; `copilot-strategy.ts` also catches what `insertIntoReactTextarea()` throws, with try-catch and `async`/`await`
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

#### 5. Place the Prompts button

The button that opens the Prompt selector is the same on every Platform: the pill built by the private `createPill()` of `src/content/ui/element-factory.ts`, with the extension's badge and the label "Prompts", styled by `src/content/utils/styles.ts`. It follows the extension's theme, not the Platform's. A Platform chooses where the button goes, never how it looks: follow the `add-platform` skill's Step 9 (Place the Prompts button), and build no icon, label or markup of your own.

- **Where**: the `iconPlacement` chain of the Platform's entry (step 1). `PlatformManager.getIconPlacement()` hands it to the injector, which places the button at the first anchor it finds (see [Strategy Pattern](#1-strategy-pattern)).
- **Which button**: a method of the Platform's own in `UIElementFactory`, `createNewPlatformIcon()`, that returns `this.createPill('prompt-library-integrated-icon')`, as `createClaudeIcon()` and `createChatGPTIcon()` do: the pill, static, with its label. The strategy's `createIcon(uiFactory)` returns it, as Claude's, ChatGPT's and Perplexity's do; set no `iconMethod` for a new Platform. The Mistral, Gemini, Copilot and M365 Copilot entries name theirs in `iconMethod` instead, which `PlatformManager.createIcon()` reads before any strategy, and whose names must be in the `PlatformIconMethod` union of `platforms.ts`. Keep the class `prompt-library-integrated-icon`: the e2e tests and `npm run live:check` find the button by it. `uiFactory.createFloatingIcon()` is not that button: it is the badge alone, laid over the page, without that class, which `DefaultStrategy` and Custom sites use.

The Platform's logo in Settings is a React component: step 6.

---

#### 6. Add the Platform's Row in Settings

**Files**: `src/components/icons/SiteIcons.tsx`, `src/components/SettingsView.tsx`

Follow the `add-platform` skill's Step 2.1 (Add the Platform's row in Settings): the Platform's logo as a React component in `SiteIcons.tsx` (the skill's "The Platform's icon in Settings", under its Step 9), then its entry in `siteConfigs`. `SupportedSitesList` renders one `SiteRow` per entry, in the order of `siteConfigs`. The block is an excerpt of `SettingsView`, inside which `siteConfigs` is built:

```tsx
// Add to imports
import { NewPlatformIcon } from './icons/SiteIcons';

// In SettingsView: one entry per Platform, in the order the AI sites group lists them
const siteConfigs: Record<string, SiteConfig> = useMemo(() => ({
  // ... the other Platforms
  'newplatform.com': {
    name: 'New Platform',
    icon: (isEnabled: boolean) => <NewPlatformIcon disabled={!isEnabled} />
  }
}), []);
```

---

#### 7. Update Manifest Permissions

**File**: `manifest.json`

> ⚠️ Stop and ask the owner first, as the `add-platform` skill's Step 5 says. A host the published Release does not have is a permission increase: Chrome disables the extension on update, for every user, until each one accepts it. `src/test/guardrails/manifestHosts.test.ts` fails on any change to these two lists, and only the owner decides to change them.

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

Start from the `add-platform` skill's Step 6: `canHandle()` on the Platform's host and on another, the Insertion into a textarea and into a contenteditable field, an element no Insertion takes, an `<input>` that takes no Prompt, a textarea the page locks as it takes the focus, `getSelectors()`. The skill says which of those tests change for a `LexicalStrategy` subclass (its Step 3) and for a `ReactPlatformStrategy` (its Pattern 1). Then add the tests Step 6 leaves out: the content arrives exactly as given (Verbatim, `CONTEXT.md`), hostile-looking text stays plain text, and the page is told of the change. They hold whatever the base class, since each of the three puts a textarea's text in through `insertIntoTextControl()`:

```typescript
import { afterEach, describe, expect, it, vi } from 'vitest';

import { expectNoMarkupIn, HOSTILE_TEXTS } from '../../../test/helpers/hostile-text';
import { NewPlatformStrategy } from '../newplatform-strategy';

describe('NewPlatformStrategy Insertion is Verbatim', () => {
  const strategy = new NewPlatformStrategy('newplatform.com');

  function textarea(): HTMLTextAreaElement {
    const field = document.createElement('textarea');
    document.body.appendChild(field);
    return field;
  }

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('inserts the content exactly as given', async () => {
    const field = textarea();
    const content = '  Summarize the metadata: <example>text</example>\n';

    const result = await strategy.insert(field, content);

    expect(result.success).toBe(true);
    expect(field.value).toBe(content);
  });

  it.each(HOSTILE_TEXTS)('keeps hostile-looking text %j as plain text', async (text) => {
    const field = textarea();

    const result = await strategy.insert(field, text);

    expect(result.success).toBe(true);
    expect(field.value).toBe(text);
    expectNoMarkupIn(document.body, ['textarea']);
  });

  it('tells the page of the change, with input and change', async () => {
    const field = textarea();
    const onInput = vi.fn();
    const onChange = vi.fn();
    field.addEventListener('input', onInput);
    field.addEventListener('change', onChange);

    await strategy.insert(field, 'Test');

    expect(onInput).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalled();
  });
});
```

That the text around the caret stays is tested for every Platform at once: add yours to `PLATFORMS` in `src/content/platforms/__tests__/caret-insertion.test.ts` (the skill's Step 9).

**Test Coverage Goals**:
- `canHandle()`: the Platform's host, and another host (Step 6): 2 tests
- Insertion into each kind of field the strategy takes, and into each it refuses: an element that is no field, an `<input>` that takes no Prompt, a textarea locked on focus (Step 6): 5 tests
- `getSelectors()` (Step 6): 1 test
- Verbatim: the content exactly as given, the page told of the change, and one test per entry of `HOSTILE_TEXTS` (the block above)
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
- [ ] The Prompts button is the shared pill, in the extension's theme, light and dark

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

# And, for a change to src/content, on the live Platforms (docs/testing/live-check.md)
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
- [ ] Prompts button placed by the `iconPlacement` chain (the shared pill, no icon of the Platform's own); the Platform's logo for Settings as a React component in `SiteIcons.tsx`
- [ ] Settings UI updated with platform info
- [ ] Manifest permissions added (`host_permissions`, `content_scripts`), once the owner has decided: a host the published Release does not have disables the extension on update for every user (`src/test/guardrails/manifestHosts.test.ts`). A host the user grants instead goes in the Platform's `otherHostnames`, out of the manifest (`docs/PROGRAMMATIC_INJECTION.md`, A host to grant of a Platform)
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

**Example: Gemini Strategy Caching**: members of `GeminiStrategy` (`gemini-strategy.ts`), without the class around them, cut to the cache and the throttle. Left out: the debug logs, and the looks at the element itself, at its `.ql-editor` parent and at its `.ql-editor` child, each cached.

```typescript
private _quillEditorCache: WeakMap<HTMLElement, HTMLElement | null> = new WeakMap();
private _lastPageWideSearchTime = 0;
private static readonly PAGE_WIDE_SEARCH_THROTTLE_MS = 1000;

private _findQuillEditor(element: HTMLElement): HTMLElement {
  // Cache hit: O(1)
  const cachedEditor = this._quillEditorCache.get(element);
  if (cachedEditor) {
    if (document.contains(cachedEditor)) {
      return cachedEditor;
    }
    this._quillEditorCache.delete(element); // Stale: the editor left the page
  }

  // ... the element itself, its .ql-editor parent, its .ql-editor child

  // Last resort, at most once a second: any Quill editor of the page
  const now = Date.now();
  if (now - this._lastPageWideSearchTime > GeminiStrategy.PAGE_WIDE_SEARCH_THROTTLE_MS) {
    this._lastPageWideSearchTime = now;
    const anyQuill = document.querySelector('div.ql-editor[contenteditable="true"][role="textbox"]');
    if (anyQuill) {
      const quillElement = anyQuill as HTMLElement;
      this._quillEditorCache.set(element, quillElement);
      return quillElement;
    }
  }

  // None found: cached as null, the element itself stands in
  this._quillEditorCache.set(element, null);
  return element;
}
```

**Performance Impact**:
- First lookup: 1-5ms (page-wide search)
- Subsequent lookups: <0.1ms (cache hit)
- Memory overhead: <200 bytes (WeakMap auto-GC)

---

### 2. React Component Performance

**Optimization Techniques**: a sketch of three techniques in a component body, not code that compiles on its own. Only the `siteConfigs` entry is `SettingsView`'s own (its imports and the other Platforms' entries left out); `handleToggle`, `dependencies`, `isLoading` and `Spinner` stand for any handler, its dependencies and a loading state.

```tsx
// Memoization: SettingsView's siteConfigs, built once
const siteConfigs: Record<string, SiteConfig> = useMemo(() => ({
  'claude.ai': {
    name: 'Claude',
    icon: (isEnabled: boolean) => <ClaudeIcon disabled={!isEnabled} />
  },
  // ... one entry per Platform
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
(create, edit, Share code, Backup restore, Pack; Category create or rename, or restore from a Backup)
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
│ - Reading never writes text         │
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

`src/services/promptAdmission.ts` is a pure module (no `chrome.*`) shared by the popup, the service worker and the content script. Every route into the Library but the Undo of a deleted Category (below) is admitted the same way, including text the user typed or pasted: creating or editing a Prompt, opening a Share code, restoring a Backup, adding a Pack, and creating or renaming a Category, or restoring one from a Backup. The check runs inside the text-writing methods of `StorageManager` (`savePrompt`, `updatePrompt`, `importPrompts`, `addPacks`, `saveCategory`, `updateCategory`, `importCategory`, `restoreCategory`), so no route can skip it. The Undo of a deleted Category (`restoreCategory`) admits a name the Library held moments before as the upgrade pass admits a stored name (`readmitCategoryName`, My-Prompt-Manager-1d9p): it cleans it, gives back as it was a name over the limit or one stored as `""`, which a hand edit or an earlier Release can leave, so the Category comes back rather than being lost, and refuses a name that cleaning empties, whose Prompts stay in the default Category, into which the pass would merge that Category. Where another Category held the name, ignoring case, when the Category was deleted, and holds it still under the name it had then, the Undo does with the two what the pass would do in the Library as it was, but for a tie-break (My-Prompt-Manager-7aim): beside one whose name was already its own ignoring case, a pair an earlier Release left, which the pass keeps, the Category comes back; into one that holds the name its own became once cleaned, into which the pass would merge it, go its Prompts, the Category not coming back, even where the pass would keep the deleted one, first, and merge the other into it; beside one whose own name is the one to clean, the Category comes back, and the pass merges the two later, as it would have. It reads only the Categories in the Library at the Undo, so a namesake deleted since, from another window, is not counted. That holds for a Library the pass has cleaned: where two names were edited by hand since the last pass, the Undo can part from it. A name another Category took after the deletion, by a rename of one that held it included, is refused. Callers handle a refusal (`AdmissionRefusedError`); a form can ask the same module whether text would be admitted, without saving, by calling the pure `admit()`.

| Rule | Behaviour |
|------|-----------|
| **Hidden characters** | Removed, and nothing else is removed: control characters other than newline, carriage return and tab; U+200B; bidirectional embeddings, overrides and isolates; U+2060-U+206F; the byte-order mark; Unicode tag characters (U+E0000-U+E007F) except inside the England, Scotland and Wales flag emoji, nested ones included: removing one can join two lone halves into another, so they are removed until none is left, in linear time |
| **Lone surrogates** | Half of a pair, alone: replaced by U+FFFD, as Chrome stores it (`asStored`), once the Hidden characters are removed, so what Admission returns is what the Library gives back. A pair, such as an emoji, is never touched |
| **Kept** | U+200C and U+200D (joiners in emoji, Persian and Indic words), U+200E and U+200F (direction marks), variation selectors, and all visible text, including angle-bracket tags such as `<example>` |
| **Trimming** | Title and Category names are trimmed; content never is. Content that is only whitespace is refused as empty |
| **Size limits** | `PROMPT_LIMITS`: title 100, content 20,000, Category name 50 characters. Over-limit text is refused, never shortened, on every route but the Undo of a deleted Category, which gives back as it was a name over the limit that the Library held (above). A Backup restore skips and reports refused Prompts and restores the rest |
| **Idempotent** | Admitting text that has already been admitted changes nothing |

### Types and the single typed writer

- `StoredPrompt` is a Prompt as read from storage; `AdmittedPrompt` is a Prompt whose text has just been through Admission. Both are classes with a private member, so they are nominal: an object literal or an object spread cannot be assigned to them (a `unique symbol` brand would survive spread and could be forged). They widen to a plain `Prompt`, so UI code is unaffected.
- Only `readPrompt()` / `readPrompts()` make a `StoredPrompt`, and only `admitNew()`, `admitEdit()` and `admitRestored()` make an `AdmittedPrompt`.
- `DeletedCategory` (`src/types/index.ts`), which `StorageManager.deleteCategory()` resolves to and `restoreCategory()` takes, is nominal the same way, with a private constructor besides, and only `deleteCategory()` makes one: the Undo of a deletion gives back the name it carries past refusals Admission makes on every other route (My-Prompt-Manager-uqrd).
- `StorageManager.writePrompts()` is the only way to write the `prompts` key, and accepts only a `StoredPrompts` (`src/services/storedPrompts.ts`), the list a writer reads under the lock and changes with those types, so a route that skips Admission does not compile (`writeCategoriesAndPrompts()`, the same beside the Categories). It puts back each Prompt the writer did not change as it is stored, to the byte, and changes in the others only the fields the writer changed (My-Prompt-Manager-omo9). It writes the stored entries that are not readable Prompts back after them, as they are, so an ordinary write never drops what it could not read.
- The one documented exception is `StorageManager.writeScrubbed()`, used only by `upgradeStoredData()` and by `readPromptsRepairing()`, through which `readPromptsWithOwnIds()` reads, the read's new id for a Prompt that carries the id of one before it (My-Prompt-Manager-3dh7). Both work on raw stored entries, change no Prompt's text, and must keep ones that are malformed or already over the limits rather than drop them, so they cannot go through the typed writer. It writes only the keys it is given, in one atomic `set`.
- The guarantee covers the write method, not raw `chrome.storage.local` calls, and `as unknown as` casts still compile. The types do not survive JSON or messaging, so a receiver re-parses with `readPrompts()`.

### Existing data (upgrade pass)

On extension update (`chrome.runtime.onInstalled`, reason `update`) and at every browser startup (`chrome.runtime.onStartup`), the service worker calls `StorageManager.upgradeStoredData()`, which cleans stored Prompts, Category names and the default Category of Hidden characters, gives an id to a stored Prompt that has a title and content but none, and a new one to a stored Prompt that carries the id of one before it (My-Prompt-Manager-3dh7), or to a Category that does, the one the read of the Categories shows it under (My-Prompt-Manager-pj9s). When Chrome refuses the write at its quota, it writes less: without the new ids of the Prompts (My-Prompt-Manager-i495), then the cleaned titles and contents alone, which only frees room, the rest waiting for a run with room. It works on raw stored values, never refuses, shortens or deletes a Prompt (including one already over the limits), never trims Prompt text (it trims only the labels Admission trims: Category names, a Prompt's category and the default Category), writes nothing when there is nothing to clean, writes every key that changed in one atomic `set`, and is safe to run any number of times. If cleaning makes Category names the same ignoring case, one is kept (names that already had a partner ignoring case are never merged by the pass) and the others are merged into it; their Prompts and the default Category are re-pointed to the kept name in the same write, and a name that cleaning empties goes to the default Category. Two Categories of the very same name, case included, are merged into the first, as the read of the Categories merges them: their Prompts name it already (My-Prompt-Manager-3dh7). The pass merges them before the cleaning, so it keeps the Category a read would have kept, and again after it. A run that fails, or a service worker stopped before the write, is retried at the next browser startup; on a clean Library that run only reads. It runs under the same locks as the Prompt and Category writes it competes with, shared across contexts.

At the same two moments the service worker calls `upgradeStoredSiteSettings()` (`src/services/siteSettings.ts`), under the Site settings lock. Site settings stored by a release that kept the list of the Platforms that were on are written back as the Platform choices that list stands for, and so are Site settings whose list such a release changed after a rollback (it saves the whole object back, so its switches win over the Platform choices it carried), so a Platform added later takes its default (on) for every user. Site settings with a Platform choice or a list entry at a Custom site's host are written back too: 2.0.0 and 2.0.1 stored them, and a release before the Platform choices leaves them when, after a rollback, it adds a Custom site at a hostname of its list that is no Platform's. Every store it writes is written as a change writes it, without a Platform choice for a Custom site's hostname and without that hostname on the list written for a rollback: the Custom site's switch decides at its host, a release before the Platform choices turns on a hostname of its list whatever the Custom site's switch, and such a release removes a Custom site saving the Platform choices back as they were, so a choice written beside the site would turn the host on once updated again. It writes nothing on any other store and is retried at the next startup when it fails; until it runs, every reader already reads the old list as the Platform choices it stands for, and the extension works on the same hosts before and after it.

### Delivery: no HTML sink for Prompt text

- **Reading**: the content script reads Prompts through the shared `readPrompts()` (`getPrompts()` in `src/content/utils/storage.ts`). Reading never writes. Entries that are not Prompts at all are skipped, but no Prompt is changed, truncated or dropped because of what its text says.
- **Prompt selector**: its React components (`src/content/selector/`) render title, Category and Prompt text as text nodes, never as markup, and pass the Prompt id through unchanged.
- **Insertion**: strategies only set text, through `value`, `textContent` or text nodes, `document.execCommand('insertText')`, a `paste` event whose `DataTransfer` carries only `text/plain` (`LexicalStrategy`), or the editor's own text API (ProseMirror `insertText`, Quill `insertText`). Nothing is parsed as markup.
- **No HTML sink**: the only `innerHTML` assignment in the extension source sets a static help banner in the element picker, with no interpolated text.

### No HTML sanitizing, Prompt text or not

No text of the extension goes through DOMPurify. Prompt text is never sanitized on write, on read, on insertion or on display (the search highlight in `PromptCard` splits the stored title around matches and React renders every part as text), and neither is the text of a custom site configuration (My-Prompt-Manager-13zv):

- **Configuration security** (`src/utils/configurationSecurity.ts`): text fields of custom site configurations, which can arrive through shared configuration codes, are kept as typed: trimmed, cut to the field's length (80 characters for the display name, 160 for the description), an emoji the cut would split left out whole (`cutWithoutSplittingPairs`, My-Prompt-Manager-s8du), and trimmed again, nothing escaped, and nothing removed but the Hidden characters of the display name and the description (`cleanLabel`, ADR-001 "Custom site names", My-Prompt-Manager-w52f), so "Tom & Jerry <3" stays so. In those two, a lone surrogate is U+FFFD, as Admission writes it and Chrome stores it (`asStored`): Release 2.0.1 cut a name or a description through an emoji, so a code of it can carry half of one. A text field that is not text, or a description that comes out empty, is none. The popup shows these texts as React text; the content script compares a fingerprint's texts with the page's own and uses the selector only in `querySelector` and `matches`: none reaches an HTML sink. What guards the content script and storage are the checks: a hostname must have the form of a domain name (`HOSTNAME_PATTERN`): two labels or more of letters, digits and hyphens, a hyphen at neither end of one, the last label of two letters or more; it checks the form only, so `intranet.local` and `example.invalid` pass and `localhost` does not. A selector is trimmed of the whitespace of CSS only (space, tab, line feed, carriage return, form feed), so a U+00A0 that ends a name stays part of it (`.composer` then U+00A0, My-Prompt-Manager-t917), and a selector of spaces alone, U+00A0 among them, is none; the trim scans from each end, so its time grows with the selector's length, which is checked only after it. It is refused, never rewritten (`isSelectorSafe`), when it is over 300 characters (never cut) or holds a line break, a tab or a NUL character, and otherwise read as the browser reads it, as the tokens of CSS Syntax Level 3 (`tokenizeCss`, `src/utils/cssTokenizer.ts`, My-Prompt-Manager-b9sb). It is refused when it holds a `<` that is markup: a `<` or a `<!--` the browser reads as a token of its own, or a `<` inside a quoted value, a `url()` or a comment that the end of the selector closes, or that the browser reads as broken (a form feed ends the quoted value, a quote spoils the `url()`); a `<` escaped (`#a\<b`) or inside a quoted value, a `url()` or a comment closed (`[data-placeholder="Ask <anything>"]`) is a character of it. It is refused when a backtick, `javascript:`, `vbscript:` or `expression(` is in its text as typed or as the browser reads it: escapes read, comments left out, and the tabs and line breaks an escape writes left out too, as the browser's URL parser drops them (`a[href="java\73 cript:x"]`, `a[href="java\9 script:x"]`), but in the quoted value of a `placeholder`, an `aria-label` or a `data-` attribute, alone between its brackets (`[placeholder="…"]`), closed and with no backslash (`isLabelValue`, My-Prompt-Manager-e4wq). The Element picker writes a `data-` attribute so (`textarea[data-testid="…"]`), and neither of the other two, which a user writes, or a configuration code brings: there it is what the page shows, which the browser only compares (`textarea[placeholder="Ask about JavaScript: closures"]`, `[placeholder="Type an expression (2+2)"]`); it stays refused in any other attribute (`a[href="javascript:x"]`, `[title="javascript:x"]`, `[style="width: expression(1)"]`), and in such a value too when the selector holds what a declaration holds and no selector does (`holdsDeclaration`, listed below), as CSS 2.1, which Internet Explorer read, pairs the quotes after a broken url otherwise (`url(a "x)" [data-x="y);z:url(javascript:alert(1))"]`). Nor is `javascript:` or `vbscript:` refused, in a selector that holds no such text, at the end of a longer tag typed with no escape, before a pseudo-class the browser knows (`isScriptTagColon`), as the Element picker writes a custom element in a path (`x-javascript:nth-of-type(2) > textarea`); the scheme alone is (`javascript:nth-of-type(2)`), and so is a longer name anywhere else (`x-javascript:y`, `.x-javascript:hover`). A selector is refused too when `behavior:` (`behaviour:` too), a property only old Internet Explorer read, is in it as a whole name, under each name Internet Explorer read it by (`-ms-behavior:`, its own from IE8, and the hacks of IE6 that put a `_` or a `-` first, `_behavior:` and `-behavior:`), but, in a selector's text, in a quoted value or before a pseudo-class the browser knows (`holdsIeBehavior`, My-Prompt-Manager-t917), in its text as typed or as the browser reads it, so escaped or split by a comment too, after another comment that ends the name before it too, and with the tabs and line breaks an escape writes left out, as for a script word (`div behavior: url(a.htc)`, `div behaviou\72:x`, `behaviour/**/:`, `behavi/**/our:url(a.htc)`, `div a/**/behavi/**/our:url(a.htc)`, `div behavio\9 r:url(a.htc)`, `div{-ms-behavior:url(a.htc)}`, `div{\2d ms-behavior:url(a.htc)}`, `div{_behavior:url(a.htc)}`). Inside a quoted value it is text an attribute is compared with, which a placeholder can hold (`[placeholder="Expected behavior: it works"]`); at the end of a longer name, a letter, a digit or a code point from U+00A0 on before it or before its `-ms-`, `_` or `-`, it is a tag or a class (after one from U+0080 to U+009F it is the property, as CSS 2.1, which Internet Explorer read, has none of those in a name, though Chromium does: `div{` then U+0085 then `behavior:url(a.htc)}` is refused, My-Prompt-Manager-g0sm) (`x-behavior:nth-of-type(2) > textarea`, `main > chat-behavior:nth-of-type(2) > div > textarea`, which the Element picker writes for a custom element, `x-ms-behavior`); and before a pseudo-class it is a selector (`.behavior:hover`, `behavior:nth-of-type(2) > textarea`), unless the selector holds what a declaration holds and no selector does, outside a quoted value or a comment: a url, its name escaped, quoted or broken too, or after a colon (`:url("a.htc")`, `:url\20(`, `:ur\9 l(`); a `(` that opens no function, or a function after anything but a colon, where a selector has only a pseudo-class's, as in a url split by a comment, a space or an escape, or after a comment that ends a name (`url/**/(`, `u/**/rl(`, `url (`, `url\ (`, `a/**/url(`); a `)` that closes nothing, as a url's does when its `(` is escaped (`url\28 a.htc)`); a brace, a `;` or a `!`. A `(` escaped in a name is part of the name, for CSS 2.1 too, and opens nothing, wherever `url` is in it (`.curl\(1\)`, `.url\(1\)`, `[data-x=url\(1\)]`), so `.bg-\[url\(\/a\.png\)\] [placeholder="Expected behavior: it works"]` is taken. So `behavior:hover url(a.htc)`, `behavior:hover url/**/(a.htc)`, `behavior:hover u/**/rl(a.htc)`, `behavior:hover url (a.htc)`, `behavior:not(url(a.htc))`, `div{behavior:active}` and `behavior:hover !important` are refused, and `behavior:hover[data-x="url(a.htc)"]`, `behavior:hover /* url(a.htc) */`, `#curl\(1\) behavior:hover` and `.behavior:hover .curl\(1\)` are taken. Chromium parses a selector that holds any of these only inside `:is()` or `:where()`, which drop what they cannot read, so what is refused for them costs no selector. In it, `behavior:` is refused in a quoted value and in an id too, wherever it is typed, with escapes or not (`url(a "x)" );behavior:url(c.htc)`, `#\2d ms-behavior:url(a.htc)`), as CSS 2.1 pairs the quotes after a broken url otherwise and reads a declaration where Chromium reads a quoted value (My-Prompt-Manager-g0sm). The pseudo-classes are taken from Selectors Level 4, HTML, CSS Scoping, Fullscreen and Picture-in-Picture, none with a vendor prefix, and Chromium 158 reads each (`PSEUDO_CLASSES`, and `FUNCTIONAL_PSEUDO_CLASSES` for those with an argument); after `behavior:` a name the lists lack is refused (`div behavior:x`, `.behavior:url(a)`, `behavior::before`), and so are some Chromium reads that the lists lack (`:active-view-transition`, `:target-current`), the safe side. An id is read as typed: it names an element and runs nothing, and the Element picker escaped the punctuation of one before My-Prompt-Manager-je37 (`#javascript\:void\(0\)` for the id `javascript:void(0)`). It is refused when it names an event handler: an attribute whose whole name is `on` then letters, compared with a value (`[onclick=run()]`, `[onclick~=run]`, `[o\6e click=run]`, `[onclick/**/=run]`), or `on`, letters and `=` after a `<`, where `on` starts a name: after no letter, or after the last letter of an escape in hex, which the browser reads as another character (`[data-x="\aontoggle=1"]`): inside a value, quoted or not, a `url()` or a comment as the browser reads it (`[title="<img src=x onerror=alert(1)>"]`, `[title=\<img\ onerror\=x\>]`), or anywhere in its text as typed, across values and comments (`[title="<details "] /* open ontoggle=alert(1) */ > p`); without a `<` such text is no markup (`[data-href="/c?conversation=1"]`), nor is it inside a word (`textarea[data-placeholder="Use < 1 and month=12"]`). A comment or a `url()` is no fault in itself: the tokens say where each starts and ends, and that a quote inside either opens no quoted value, so `p/*"*/<img src=x>/*"*/` is refused for its bare `<`, while `textarea[data-placeholder="/api/*"]`, `textarea[data-placeholder="url(x)"]`, `#curl\(1\)`, `#javascript\:void\(0\)`, `div[data-content="composer"]` and `div[data-href="/c?conversation=1"]`, which the Element picker wrote before My-Prompt-Manager-je37, and `x-behavior:nth-of-type(2) > textarea` and `x-javascript:nth-of-type(2) > textarea`, which it writes, are taken by this check. Between My-Prompt-Manager-13zv and My-Prompt-Manager-b9sb any `/*` or `url(` was refused, and up to My-Prompt-Manager-b9sb any `on…=`, the one inside `data-content=` or a value's `conversation=` too, so such a site's code could not be exported or imported; from My-Prompt-Manager-b9sb to My-Prompt-Manager-t917 any `behavior:` outside a quoted value was refused, the Element picker's `x-behavior:nth-of-type(2) > textarea` and `.behavior:hover` too, and so was an `on…=` inside a word after a `<` (`month=`), and a U+00A0 that ended a selector was trimmed. Chromium checks the tokenizer, the `<` rule, where a `url(` starts and ends, and that `behavior:` is taken before each pseudo-class the lists name, then a selector's text, and never then a declaration's, a url split by a comment or a space or spelled with escapes too, which Chromium parses as no selector, and that a longer tag that ends in a script word is taken before each of those pseudo-classes, and before no other name (`tests/e2e/storage/custom-site-selector.spec.ts`). Before these checks, a selector of up to 300 characters that names an `id` or an attribute's value the Element picker does not keep, as the six above that it wrote before that ticket do, is left out, and the fingerprint alone places the button (`selectorKeepsOnlyKeptValues` in `src/utils/pickedValues.ts`, My-Prompt-Manager-je37); it reads neither in a comment or an unquoted `url()`, where the browser reads none. So is one that goes on, after an `id` and a space, with a word that is no tag (`#Jane Doe`): the rest of an `id` that holds a space, which 1.3.0 to 2.0.1 did not escape, so that it never found the element (`holdsRestOfId`, My-Prompt-Manager-j6ge). A fingerprint keeps only what the Element picker keeps (`src/utils/pickedValues.ts`): no page address and no text of the element, and a label or an attribute longer than its length is left out, not cut; so is a `type`, a `role`, a parent's tag or a class that trimming or cutting would change, since the page never gave the element that value (`keptAsStored`, My-Prompt-Manager-j6ge); a tag is cut to its length, and one with a space at an end leaves out the whole fingerprint; attributes and classes are 20 each at most, and a fingerprint over 10,000 characters is refused; offsets stay within 500 pixels and the z-index is a whole number from 0 to 2147483647; and a code whose checksum does not match is refused. Cleaning text twice gives what cleaning it once gave, so a configuration code gives back the configuration it carried, which its decoding cleans again (My-Prompt-Manager-aac8). Up to My-Prompt-Manager-13zv these text fields, the selector included, went through DOMPurify before they were checked, which returned them as HTML: "Tom & Jerry <3" became "Tom &amp; Jerry &lt;3", the selector `main > [data-x="<b>"] > textarea` became `main &gt; [data-x=""] &gt; textarea`, and `#a\<b` became `#a\`. Nothing upgrades what that left: a name, description, selector or fingerprint text stored from a configuration code by an earlier Release keeps what DOMPurify made of it, and so does what a code exported by an earlier Release carries, since that code decodes as before, but for what the Element picker does not keep, left out of its selector and its fingerprint, and for a selector in which the browser reads script that its text as typed hides, which Release 2.0.1 took and this Release refuses, or leaves out when it names a value the Element picker does not keep: a script word spelled with an escape, or split by a comment or by a tab or a line break an escape writes (`java\73 cript:`, `expression/**/(`, `java\9 script:`); `behavior:`, `-ms-behavior:`, `_behavior:` or `-behavior:` as a whole name, but, in a selector's text, in a quoted value or before a pseudo-class the browser knows (`div behavior: url(a.htc)`, `div{-ms-behavior:url(a.htc)}`), and `behaviour:` spelled with an escape, or split by a comment or by a tab or a line break an escape writes (`div behaviou\72:x`, `behaviour/**/:`, `behavi/**/our:url(a.htc)`, `div behaviou\9 r:url(a.htc)`), which 2.0.1 refused only as typed; a backtick spelled with an escape outside an id (`[title="a\60 b"]`); or an event handler compared by another matcher than `=`, spelled with an escape, or with a comment before its `=` (`[onclick~=run]`, `[o\6e click=run]`, `[onclick/**/=run]`). The other way, Release 2.0.1 refuses a code from this Release whose selector holds `on`, letters and `=` anywhere, with no `<` before them or inside a word too (`div[data-component="composer"]`, `textarea[aria-label="month=12"]`), or `behaviour:` anywhere, in a quoted value, at the end of a longer name or before a pseudo-class too (`x-behaviour:nth-of-type(2)`, `.behaviour:hover`), or `javascript:`, `vbscript:`, `expression(` or a backtick in a label (`[placeholder="Ask about JavaScript: closures"]`), or `javascript:` or `vbscript:` at the end of a longer tag (`x-javascript:nth-of-type(2)`); it stores a selector that holds a `<` with the `<` written `&lt;` or cut off with what follows it, and one that ends in a U+00A0 trimmed, so neither finds its element. Only a code exported by this Release carries the text as typed. A code of the escaped site exported from this Release carries what the site holds, entities included, since nothing turns them back into text. The remedy is a code exported from this Release by someone whose copy has the text as typed, imported over the escaped site with Replace & Import, or the site removed and added again (Add Site, Pick Element), since a stored Custom site is only added, removed or turned on and off, never edited.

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

