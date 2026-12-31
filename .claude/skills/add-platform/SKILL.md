---
name: add-platform
description: Add a new built-in AI chat Platform (e.g. Gemini, Mistral, Meta AI) to the extension, from its config entry and strategy to the Prompts button placement and its tests. Use when asked to add, support or integrate a new AI platform or site, or about extending platform support.
---

# Platform Integration Workflow

This skill guides you through adding support for new AI platforms (like Gemini, Mistral.ai, Meta AI, etc.) to the My Prompt Manager Chrome extension.

## Overview

Adding a new platform is a **10-step workflow** built on the centralized configuration in `src/config/platforms.ts`.

**Architecture Pattern:** Strategy Pattern + Centralized Configuration
- Each platform has a strategy class extending one of three base classes, chosen in this order: `LexicalStrategy` (`src/content/platforms/lexical-strategy.ts`) for a Lexical editor, even on a React page; `ReactPlatformStrategy` (`src/content/platforms/react-platform-strategy.ts`) for a textarea that React controls; `PlatformStrategy` (`src/content/platforms/base-strategy.ts`) otherwise. It implements `canHandle()`, `insert()` and `getSelectors()`; a `LexicalStrategy` subclass gets `insert()` from its base class
- The strategy is registered in `STRATEGY_CONSTRUCTORS` (`src/content/platforms/strategy-constructors.ts`), and the Platform in `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`)
- Platform detection, injection, and insertion are handled automatically

## Prerequisites

Before starting, ensure you have:
1. The target platform URL (e.g., `gemini.google.com`)
2. Browser DevTools open on the target platform
3. Understanding of the input element type (textarea vs contenteditable)
4. Preferred Tailwind classes for the platform badge styling (optional but recommended)

## 10-Step Integration Workflow

### Step 1: Inspect the Target Platform

**Action:** Open browser DevTools on the target platform and identify:

```javascript
// In browser console, test selectors:
document.querySelectorAll('textarea[placeholder*="message"]')
document.querySelectorAll('div[contenteditable="true"]')
document.querySelectorAll('[role="textbox"]')
```

**What to find:**
- CSS selector for the text input element
- The composer around the input element, and the elements of its Toolbar the icon can sit next to, by what they are for: a `data-testid`, a custom element, an ARIA label, a button `type`
- Input element type: a `textarea` or a `contenteditable` element. The input field of a built-in Platform must be one of the two: `PlatformManager.getAllSelectors()` narrows every selector with `platformFieldSelector()` (`src/content/platforms/platform-field.ts`) to the textareas and editable elements it names, so a selector that only finds an `<input>` or a `[role="textbox"]` div without `contenteditable` matches nothing, and the extension silently shows no Prompts button. `npm run live:check` and `npm run composers:capture` look for the editor with the selectors the extension uses, those of the Platform's strategy then `DefaultStrategy`'s, narrowed with the same helper (`editorSelectorsOf()` in `scripts/capture-composers.ts`), so they never find an element this rule rejects. An input field of another kind needs a change to that rule first, not a selector
- Where the input field is: in the page's own document. The injector looks for it with `document.querySelectorAll()` (`findTextareaWithCaching()` in `src/content/core/injector.ts`), which never enters a shadow root, and the content script runs in the top frame alone (`"all_frames": false` in `manifest.json`), so it never reads an iframe's document. The Prompts button never reaches a field inside a shadow root or an iframe, whatever its selector and its strategy; `//` can, in a textarea of an open shadow root while no other field is detected (`triggerField()` follows `event.composedPath()`), and that is not something to build on. The injector's lookup needs a change first (for a cross-origin iframe, the content script would also have to run in that frame). Until then the Platform gets no Prompts button, or `DefaultStrategy`'s generic selectors put it on another visible field of the page: `textarea`, `div[contenteditable="true"]`, and `[role="textbox"]`, which on a built-in Platform keeps any element of that role with a `contenteditable` other than `false` (a `<div contenteditable="plaintext-only" role="textbox">` too)

**Common patterns:**
- ChatGPT: `textarea[data-testid="chat-input"]`
- Claude: `div[contenteditable="true"][role="textbox"]`
- Perplexity: `div[contenteditable="true"][role="textbox"]#ask-input`

### Step 2: Add Platform Configuration

**File:** `src/config/platforms.ts`

**Action:** Add a new entry to the `SUPPORTED_PLATFORMS` object:

```typescript
export const SUPPORTED_PLATFORMS: Record<string, PlatformDefinition> = {
  // ... existing platforms ...

  yourplatform: {
    id: 'yourplatform',                          // Unique ID (lowercase, no spaces)
    hostname: 'your-ai-platform.com',            // Exact hostname
    displayName: 'Your AI Platform',             // Human-readable name
    priority: 70,                                 // 60-79 for new platforms
    defaultEnabled: true,                         // On for every user who never switched it, existing users included
    selectors: [                                  // Read only by the strategies that ask for them (Copilot, M365 Copilot) and by composers:capture; the input field is found by your strategy's getSelectors() (Step 3), then DefaultStrategy's
      'textarea[data-testid="chat-input"]',
      'div[contenteditable="true"][role="textbox"]',
      '[role="textbox"]'                         // Generic fallback
    ],
    iconPlacement: {                              // Where the icon goes (optional; see Step 9)
      composer: 'form',                           // Found with editor.closest(): bounds the search
      anchors: [                                  // Tried in order inside the composer; first found wins
        { find: 'button[data-testid="voice-button"]', relation: 'before' },
        { find: 'button[type="submit"]', relation: 'before' }
      ]
    },
    strategyClass: 'YourPlatformStrategy',        // Strategy class name
    hostnamePatterns: ['yourplatform', 'your-ai'], // Additional hostname patterns
    brandColors: {                                // The logo's round in Settings, on or off: brand data, so arbitrary hex values
      enabled: 'bg-[#123456] text-[#ffffff] shadow-xs'
    }
  }
};
```

> ℹ️ If you omit `brandColors`, the logo's round falls back to the accent (`bg-accent-subtle text-accent`), which forced colors force to `Canvas` under the logo where they keep a brand color (`getBrandColors`, `src/constants/brandColors.ts`). Switched off, a Platform shows the same logo on the same round, greyed and dimmed by its row (`grayscale opacity-50`, `src/components/settings/SiteRow.tsx`), greyed alone in forced colors: nothing to add for that state. The row always asks for the logo as on (`config.icon(true)`, `src/components/settings/SupportedSitesList.tsx`), so it never sets the `disabled` prop of the logo components (`src/components/icons/SiteIcons.tsx`).

> ℹ️ `defaultEnabled: true` turns the new Platform on for every user on update, a user who switched other Platforms included: the Site settings store the user's Platform choices, and a Platform without one takes its default (`src/services/siteSettings.ts`). Never add the new hostname to `PLATFORMS_OF_THE_ENABLED_LIST` there: that frozen list says which Platforms an older store could hold, and a Platform on it that an older store left out is read as turned off. The test `PLATFORMS_OF_THE_ENABLED_LIST` in `src/services/__tests__/siteSettings.test.ts` fails once you add the Platform: add its hostname to `ADDED_AFTER_THE_PLATFORM_CHOICES` in that test. A new Platform linked to an existing one (`linkedPlatforms`) has no row of its own: without a choice it follows the choice the user made for its partner, and its `defaultEnabled` only applies when there is none.

> ℹ️ A Platform that moved to, or is also served on, another host (a sign-in that redirects, as Microsoft 365 Copilot to `copilot.cloud.microsoft`) is not a new Platform: add the host to its `otherHostnames`, its origin to `host_permissions` and the content script `matches` of `manifest.json` (the test `manifest.json` in `src/config/__tests__/platforms.test.ts` checks both; a new origin there needs the owner's decision, see Step 5), and its hostname to `ADDED_AFTER_THE_PLATFORM_CHOICES`. 2.0.0 left `copilot.cloud.microsoft` out for that reason (`M365_WORK_ACCOUNT_HOSTNAME` in `src/config/platforms.ts`). Without a choice of its own, the host follows the Platform choice of its Platform; the Platform's row in Settings lists it under its name.

**Priority Guidelines:**
- 100: Claude
- 80-90: Major platforms (ChatGPT 90; Mistral, Gemini 85; Perplexity, Copilot 80)
- 60-79: Secondary platforms (new additions)
- < 60: Experimental/beta platforms

### Step 2.1: Add the Platform's row in Settings (Optional)

Add the platform's row to the AI sites group of Settings, so users can turn the integration on or off.

**When to do this:**
- You're adding a core platform (not just a custom site).
- You want the new platform visible in the Settings UI.

**File:** `src/components/SettingsView.tsx` (`siteConfigs`, in the order the group lists the Platforms)

**Actions:**
1. Add an icon component in `src/components/icons/SiteIcons.tsx` (or reuse an existing one).
2. Add the platform to `siteConfigs` with its name and icon. `src/components/settings/SupportedSitesList.tsx` renders one `SiteRow` (`src/components/settings/SiteRow.tsx`) per entry, with the domain under the name, its linked Platforms' included.
3. The row's logo takes `getBrandColors(hostname)`; adjust `brandColors` if the logo does not read on it.

**Tip:** The row's label is the entry's `name` in `siteConfigs` (`SupportedSitesList` passes `config.name`), not `displayName` in `SUPPORTED_PLATFORMS`. Give both the same name.

### Step 3: Create the Platform Strategy

**File:** `src/content/platforms/yourplatform-strategy.ts`

**Choose the base class first**, asking in this order (`docs/PLATFORM_INTEGRATION.md`, Step 1: Choose Your Base Class):

1. **A Lexical editor** (`data-lexical-editor` on the field), even on a React page → extend `LexicalStrategy`. It does the Insertion and Undo as a paste; give only the constructor, `canHandle()`, `getSelectors()` and `createIcon()`, as `src/content/platforms/perplexity-strategy.ts` does (Perplexity and M365 Copilot use it). Of Step 6's tests, the textarea one changes: `LexicalStrategy` reports a textarea Insertion as the strategy's name followed by `-value`, so it expects `yourplatform-value`, not `yourplatform-textarea`; test the paste into the editor the way `src/content/platforms/__tests__/perplexity-strategy.test.ts` does (`perplexity-paste`, and `perplexity-value` for a textarea). Never override `insert()` to make Step 6 pass.
2. **A textarea that React controls** → extend `ReactPlatformStrategy`: see Pattern 1 (React-Based Platforms) under Advanced Patterns.
3. **Neither** → extend `PlatformStrategy`, with the template below.

**Action:** Create a new strategy class:

```typescript
import { getPlatformById } from '../../config/platforms';
import type { InsertionResult } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';
import { PlatformStrategy } from './base-strategy';

export class YourPlatformStrategy extends PlatformStrategy {
  constructor(hostname?: string) {
    super('yourplatform', 70, {
      selectors: [
        'textarea[placeholder*="Enter your message"]',
        'div[contenteditable="true"][role="textbox"]'
      ],
      priority: 70
    }, hostname);
  }

  /**
   * Determines if this strategy can handle the element
   * Handles any element on your-ai-platform.com
   */
  canHandle(_element: HTMLElement): boolean {
    return this.hostname === getPlatformById('yourplatform')?.hostname;
  }

  /**
   * Inserts content where the caret of the input field is, in place of the text selected there
   * (CONTEXT.md, Insertion). The base strategy does it for both kinds of field: never set the
   * whole value or clear the field here, or the user loses the text around the caret.
   */
  insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    try {
      // A <textarea> or an <input>: through the native value setter, with the page told. One
      // that takes no Prompt (a button, a password, a disabled field) fails, left as it was. So
      // does one the page's own focus handler locks: focusForInsertion() gives the focus
      if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
        if (!PlatformStrategy.takesPrompt(element) || !PlatformStrategy.focusForInsertion(element)) {
          return Promise.resolve({ success: false, error: 'The input field holds no editable text' });
        }
        return Promise.resolve(this.insertIntoTextControl(element, content)
          ? { success: true, method: 'yourplatform-textarea' }
          : { success: false, error: 'The input field did not keep the text' });
      }

      // A contenteditable editor: through the browser's editing command, as typing would
      if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
        return Promise.resolve(this.insertEditableText(element, content, 'yourplatform'));
      }

      return Promise.resolve({ success: false, error: 'Unsupported element type' });
    } catch (error) {
      this._error('Insertion failed', error as Error);
      return Promise.resolve({ success: false, error: (error as Error).message });
    }
  }

  /**
   * Gets selectors for finding input elements
   */
  getSelectors(): string[] {
    return this.config?.selectors || [];
  }

  /**
   * The Prompts button: the shared pill, placed by the Platform's iconPlacement (Step 9)
   */
  createIcon(uiFactory: UIElementFactory): HTMLElement | null {
    return uiFactory.createYourPlatformIcon();
  }
}
```

**Action:** Add the method `createIcon()` returns to `UIElementFactory` (`src/content/ui/element-factory.ts`), beside `createClaudeIcon()`. It returns the shared pill, with the class the e2e tests and `npm run live:check` find the button by; never `createFloatingIcon()`, the badge laid over the page that `DefaultStrategy` and Custom sites use (Step 9):

```typescript
createYourPlatformIcon(): HTMLElement {
  return this.createPill('prompt-library-integrated-icon');
}
```

**Reference Example:** `src/content/platforms/mistral-strategy.ts` is a whole `PlatformStrategy` built on this template: a textarea through `insertIntoTextControl()`, a ProseMirror contenteditable through `insertEditableText()`. It is handed no `<input>`, so it asks the template's `takesPrompt()` and `focusForInsertion()` checks of its textarea alone.

### Step 4: Register the Strategy

**File:** `src/content/platforms/strategy-constructors.ts`

**Action:** Import it and add it to `STRATEGY_CONSTRUCTORS`, under the `strategyClass` name you gave it in `platforms.ts`. The manager builds its registry from that map and the platform config, and adds `DefaultStrategy` as the fallback itself:

```typescript
import { YourPlatformStrategy } from './yourplatform-strategy';

export const STRATEGY_CONSTRUCTORS: Record<string, new (hostname?: string) => PlatformStrategy> = {
  // ... existing strategies ...
  'YourPlatformStrategy': YourPlatformStrategy,
  'DefaultStrategy': DefaultStrategy
};
```

**File:** `src/content/platforms/index.ts`

**Action:** Re-export it beside the other strategies:

```typescript
export { YourPlatformStrategy } from './yourplatform-strategy';
```

The registration is `STRATEGY_CONSTRUCTORS` alone: nothing in `src/` imports the strategies through this index.

### Step 5: Update Manifest Permissions

**File:** `manifest.json`

**Action:** A built-in Platform is listed by origin in two places: add `https://your-ai-platform.com/*` to both `host_permissions` and the `matches` of the `content_scripts` entry. Without them the content script never runs on the Platform.

> ⚠️ Stop and ask the owner first. A host the published Release does not have is a permission increase: Chrome disables the extension on update, for every user, until each one accepts it in a dialog that also offers Remove (proven in ticket My-Prompt-Manager-totf). `src/test/guardrails/manifestHosts.test.ts` fails on any change to these two lists, and only the owner decides to change them. The way that keeps everyone enabled is the optional host permission the user grants (`optional_host_permissions`): list the host in the Platform's `otherHostnames`, as Copilot does for `copilot.com` and M365 Copilot for `copilot.cloud.microsoft`. It stays out of the manifest, the user grants it from the Site settings (`requestHostGrant` of `src/services/hostGrants.ts`), and the service worker injects the content script there once granted (`docs/PROGRAMMATIC_INJECTION.md`, A host to grant of a Platform). This covers one more host of a Platform whose first host is in the manifest: a new Platform with no host there needs `src/config/platforms.ts` and its tests changed first.

### Step 6: Create Unit Tests

**File:** `src/content/platforms/__tests__/yourplatform-strategy.test.ts`

**Action:** Create comprehensive tests:

```typescript
import { beforeEach, describe, expect, it } from 'vitest';
import { YourPlatformStrategy } from '../yourplatform-strategy';

describe('YourPlatformStrategy', () => {
  let strategy: YourPlatformStrategy;

  beforeEach(() => {
    strategy = new YourPlatformStrategy('your-ai-platform.com');
  });

  describe('canHandle', () => {
    it('returns true for your-ai-platform.com', () => {
      const element = document.createElement('textarea');
      expect(strategy.canHandle(element)).toBe(true);
    });

    it('returns false for other hostnames', () => {
      const otherStrategy = new YourPlatformStrategy('other-site.com');
      const element = document.createElement('textarea');
      expect(otherStrategy.canHandle(element)).toBe(false);
    });
  });

  describe('insert', () => {
    it('inserts content into textarea element', async () => {
      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);

      const result = await strategy.insert(textarea, 'Test content');

      expect(result.success).toBe(true);
      expect(textarea.value).toBe('Test content');
      expect(result.method).toBe('yourplatform-textarea');

      document.body.removeChild(textarea);
    });

    it('inserts content into contenteditable element', async () => {
      const div = document.createElement('div');
      div.contentEditable = 'true';
      div.setAttribute('role', 'textbox');
      document.body.appendChild(div);

      const result = await strategy.insert(div, 'Test content');

      expect(result.success).toBe(true);
      expect(div.textContent).toContain('Test content');

      document.body.removeChild(div);
    });

    it('returns error for unsupported elements', async () => {
      const span = document.createElement('span');
      const result = await strategy.insert(span, 'Test content');

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('fails on an <input> that takes no Prompt, and leaves its value as it was', async () => {
      // A Send button: PlatformStrategy.takesPrompt() refuses it, as it does a password field
      const button = document.createElement('input');
      button.type = 'submit';
      button.value = 'Send';
      document.body.appendChild(button);

      const result = await strategy.insert(button, 'Test content');

      expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
      expect(button.value).toBe('Send');

      document.body.removeChild(button);
    });

    it('fails on a textarea the page makes read-only as it takes the focus', async () => {
      const textarea = document.createElement('textarea');
      textarea.value = 'draft';
      textarea.addEventListener('focus', () => { textarea.readOnly = true; });
      document.body.appendChild(textarea);

      const result = await strategy.insert(textarea, 'Test content');

      expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
      expect(textarea.value).toBe('draft');

      document.body.removeChild(textarea);
    });
  });

  describe('getSelectors', () => {
    it('returns configured selectors', () => {
      const selectors = strategy.getSelectors();
      expect(selectors).toBeInstanceOf(Array);
      expect(selectors.length).toBeGreaterThan(0);
    });
  });
});
```

### Step 7: Test Locally

**Action:** Build and load the extension:

```bash
# Build the extension
npm run build

# Load in Chrome:
# 1. Open chrome://extensions/
# 2. Enable Developer mode
# 3. Click "Load unpacked"
# 4. Select the dist/ folder
```

**Manual Testing Checklist:**
- [ ] Visit your-ai-platform.com
- [ ] Verify the prompt library icon appears
- [ ] Check icon positioning is correct
- [ ] Click the icon to open prompt selector
- [ ] Select a prompt from the library
- [ ] Verify content is inserted into the input field
- [ ] Confirm the platform recognizes the inserted content
- [ ] Test in both light and dark mode
- [ ] Check browser console for errors

**Debug Mode:**
```javascript
// Enable debug logging in browser console, on a development build (npm run dev) only;
// a release build (npm run build) reads Debug mode from the Settings switch alone:
localStorage.setItem('prompt-library-debug', 'true');
// Then reload the page

// The debug interface (src/content/index.ts) lives in the content script's isolated world:
// pick the extension's context in the console's menu of contexts first
window.__promptLibraryDebug?.isInitialized(); // is the content script running?
window.__promptLibraryDebug?.getInstance();   // the injector, and through it the platform manager and its strategies
window.__promptLibraryDebug?.reinitialize();  // clean up, then start again
window.__promptLibraryDebug?.cleanup();       // remove the button and stop
window.__promptLibraryDebug?.getLogger();     // error, warn, info, debug
```

### Step 8: Run Automated Tests

**Action:** Ensure all tests pass:

```bash
# Run unit tests
npm test

# Run specific test file
npm test -- yourplatform-strategy.test.ts

# Run with coverage
npm run test:coverage
```

Before moving on, `npm test && npm run lint && npm run lint:changed && npm run typecheck` passes (`npm run lint:fix` fixes what it can).

### Step 9: Place the Prompts button

The button that opens the Prompt selector is the same on every Platform: a pill with the extension's badge and the label "Prompts", built by the private `createPill()` of `src/content/ui/element-factory.ts` and styled by `src/content/utils/styles.ts`. It follows the extension's theme, not the Platform's. A Platform chooses where the button goes, never how it looks or what wraps it: do not copy the Platform's native button classes onto it, and add no icon or label of your own.

- **In the Platform's Toolbar (recommended for a built-in Platform).** Give the Platform an `iconPlacement` in `platforms.ts`: a `composer` selector, found with `editor.closest()`, and `anchors` tried in order inside it, each with a `relation` (`before`, `after`, `inside-start`, `inside-end`). The first anchor found wins; the icon gets `data-mpm-placement="toolbar"` and `data-mpm-anchor="<index>"`. Name anchors by what the elements are for (`data-testid`, custom elements, ARIA labels, `button[type="submit"]`, semantic class names such as `.input-buttons-wrapper-bottom` or Fluent's `.fai-ChatInput__actions`), never by Tailwind utility chains, hashed CSS-in-JS classes or SVG path data: the guard "Icon placement selectors" in `src/config/__tests__/platforms.test.ts` fails on those. Prefer anchors that do not depend on the language (test ids, custom elements) over ARIA labels, which follow the user's locale. The button itself is the Platform's own icon method in `UIElementFactory`, `createYourPlatformIcon()` of Step 3, which returns `this.createPill('prompt-library-integrated-icon')` (see `createChatGPTIcon()`), with no wrapper; the strategy's `createIcon()` returns it, and the entry sets no `iconMethod`. The Mistral, Gemini, Copilot and M365 Copilot entries set `iconMethod`, which `PlatformManager.createIcon()` reads before any strategy and which takes only the names of the `PlatformIconMethod` union in `platforms.ts`; its floating helpers (`createFloatingIcon`, `createAbsoluteIcon`, `createRelativeIcon`) are the badge of `DefaultStrategy` and Custom sites, not for a built-in Platform. Keep the class `prompt-library-integrated-icon`: the e2e tests and `npm run live:check` find the button by it.
- **Laid over the page.** `uiFactory.createFloatingIcon()` needs nothing else: it is what `DefaultStrategy` and Custom sites use. Laid over the page, the button is its badge alone, 32px wide, because the place it takes was chosen for a 32px button, and it has no `prompt-library-integrated-icon` class, so the e2e tests and `npm run live:check` do not find it: not for a built-in Platform.

When a Platform's bar has no room for the label, `fitPromptsPill()` shrinks the button to its badge on its own.

Save a sanitized copy of the Platform's live composer in `tests/fixtures/composers/`, named after the Platform id, as `tests/fixtures/composers/claude.html` is (strip user content and tokens), and add `'yourplatform'` to the `it.each` list of `src/content/core/__tests__/icon-placement-chains.test.ts`, which checks that the chain resolves its first anchor on that fixture.

Add a stand-in page for the Platform to `tests/e2e/fixtures/platform-pages.ts` (its input field and its action bar), so `tests/e2e/content/prompt-selector.spec.ts` and `tests/e2e/content/prompt-insertion.spec.ts` (the `//` trigger, the confirmation, Undo) run the whole flow on it. An Insertion goes where the caret is: add the Platform to `PLATFORMS` in `src/content/platforms/__tests__/caret-insertion.test.ts` and its stand-in page to `PLATFORM_FIXTURES`, which `tests/e2e/content/caret-insertion.spec.ts` runs on, to prove the text before and after the caret stays. Undo goes through `restore()` of the base strategy, which replaces the whole field; override it when the Platform's editor does not take `execCommand`, or takes it without putting the whole draft back (a Lexical editor drops the line breaks, so `LexicalStrategy.restore()`, which Perplexity and M365 Copilot inherit, pastes the draft instead).

#### The Platform's icon in Settings (React component)

**File:** `src/components/icons/SiteIcons.tsx`

**Action:** Add a React icon component for the settings UI:

```typescript
export const YourPlatformIcon: React.FC<{ className?: string; disabled?: boolean }> = ({
  className = 'h-6 w-6',
  disabled = false
}) => {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none">
      {/* Your platform's SVG path */}
      <path
        d="M12 2L2 7v10c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-10-5z"
        fill={disabled ? 'currentColor' : '#YOUR_BRAND_COLOR'}
      />
    </svg>
  );
};
```

### Step 10: Update Documentation

**File:** `docs/PLATFORM_INTEGRATION.md`

**Action:** Add your Platform's row to the table of its Examples section: its strategy file, its base class, and how it inserts.

**File:** `README.md`

**Action:** Add to the supported platforms list:

```markdown
- **Your Platform** - Full support for prompt injection
```

## Common Pitfalls and Solutions

### Pitfall 1: Button Doesn't Appear

**Symptoms:** Icon doesn't show up on the platform

**Solutions:**
1. `canHandle()` does not decide whether the button shows: it only picks the strategy that inserts and undoes (`PlatformManager.findBestStrategy()`). The button shows when the host is in `manifest.json`, the Platform is on in Settings, the page is not one of its `pagesWithoutComposer`, and a selector of `getAllSelectors()` finds a visible field (item 2). `createIcon()` only chooses the icon: a strategy that returns null gets DefaultStrategy's floating one; only one that throws stops the button. To show no button on a page, use `pagesWithoutComposer`
2. Verify selectors match actual DOM elements using DevTools, and that the element they find is a textarea or an editable element in the page's own document: `getAllSelectors()` drops any other element, and the injector never looks inside a shadow root or an iframe (Step 1). A selector DevTools finds on an `<input>` or a `[role="textbox"]` div without `contenteditable` still gives no button
3. Ensure strategy is registered in `strategy-constructors.ts`
4. Check browser console for injection errors
5. Verify hostname in `platforms.ts` matches exactly

**Debug:**
```javascript
// In the browser console, on the top frame:
document.querySelectorAll('your-selector-here')
// The elements the extension can take, with its own rule (platformFieldSelector()) inside the selector.
// It takes the first visible one, in the order of getAllSelectors() (the strategy's selectors, then
// DefaultStrategy's); visible is a nonzero box and not display: none (isElementVisible() in
// src/content/core/injector.ts), so a display:none textarea this lists is skipped:
document.querySelectorAll(':is(your-selector-here):is(textarea, [contenteditable]:not([contenteditable="false"]))')
// From the extension's context of the console (its menu of contexts): is the content script running?
window.__promptLibraryDebug?.isInitialized()
```

### Pitfall 2: Button Appears in Wrong Location

**Symptoms:** Icon is visible but poorly positioned

**Solutions:**
1. Read `data-mpm-anchor` on the icon: `0` is the anchor the chain was written for; a higher index means the Platform's composer changed and a later anchor took over
2. Update the `iconPlacement` chain in `platforms.ts` (the one source, no strategy keeps a copy), then refresh the Platform's file in `tests/fixtures/composers/` from the live composer with `npm run composers:capture -- --only <id>`
3. When no anchor is found, the icon is anchored inside the editor's bottom-end corner (`src/content/core/anchored-overlay.ts`) and, with debug mode on (the Settings switch; on a development build, `localStorage.setItem('prompt-library-debug', 'true')` too, then reload; warnings are silent otherwise), the console warns `No anchor of this Platform found in its composer, the icon is anchored on the editor instead` 5 seconds after the icon was placed on the editor (`IconPlacementController.TOOLBAR_GRACE_MS`: until then the icon waits for a toolbar rendered after the editor, and moves into it if it shows); when the Platform re-renders its Toolbar, `src/content/core/icon-placement.ts` places the icon again

**Example:**
```typescript
iconPlacement: {
  composer: 'fieldset, input-area-v2',
  anchors: [
    { find: '.input-buttons-wrapper-bottom', relation: 'before' },     // Try first
    { find: '.trailing-actions-wrapper', relation: 'inside-end' }      // Then this
  ]
}
```

### Pitfall 3: Content Doesn't Insert

**Symptoms:** Icon works, but prompt doesn't appear in input

**Solutions:**
1. Verify correct element type (textarea vs contenteditable)
2. Insert through the base strategy's helpers, which put the Prompt where the caret is: `insertIntoTextControl()` for a `<textarea>` or an `<input>` that `PlatformStrategy.takesPrompt()` accepts (ask it first, then give the focus with `PlatformStrategy.focusForInsertion()` in place of `focus()`, as Step 3's template does: a button, a password field, a disabled field, or one the page locks as it takes the focus, fails the Insertion, and a caret the page moves is put back), `insertEditableText()` for a contenteditable editor, which gives the focus the same way, and writes the text itself, the text around the caret included, when the editor refuses the editing command or the field does not read as expected after it. It does so only when it could read the text around the caret first (`textAround()`); when it could not, it writes nothing over that text, and a refused command is a failed Insertion (`{ success: false }`). An editor with an API of its own can take the text first, at its own selection: see Pattern 3 (Complex Platform) in `docs/PLATFORM_INTEGRATION.md`, not this skill's own Pattern 3 (Dynamic Input Elements). Never set the field's whole `value` or `textContent` yourself: the text around the caret would be lost (CONTEXT.md, Insertion)
3. The helpers already tell the page of the change, as typing would; when the Platform still does not see the text, see Pitfall 4, which adds events that carry no content
4. Wait for platform initialization (50-100ms delay)

### Pitfall 4: Platform Doesn't Recognize Content

**Symptoms:** Text appears but submit button stays disabled

**Solutions:**
1. Check what the helper already sent: `insertIntoTextControl()` sends `input` and `change`; `insertEditableText()` runs the editing command, which sends its own `input`, and sends one more `input` when it writes the text itself (`docs/ARCHITECTURE.md`, step 3a)
2. Add the events the Platform listens to that the helper did not send (`keyup`, `compositionend`, and `change` for a contenteditable), with no content: never another `input` event carrying the Prompt. On Perplexity such an event made Lexical insert the text a second time (the header comment of `lexical-strategy.ts`); `writeEditableText()` in `base-strategy.ts` puts the inserted text alone in the one `input` event it sends, so that such an editor does not take the whole draft in again
3. Send no `blur` or `focus`: the field keeps the focus and the caret, right after the Prompt (CONTEXT.md, Insertion)
4. A textarea that React controls: Pattern 1 (React-Based Platforms)

**Events that carry no content**, sent after the helper returned:
```typescript
private _notifyPlatform(element: HTMLElement): void {
  // No `input` event here: the helper sent it, and one carrying the Prompt can insert it twice
  for (const type of ['change', 'keyup', 'compositionend']) {
    element.dispatchEvent(new Event(type, { bubbles: true }));
  }
}
```

### Pitfall 5: Tests Fail After Implementation

**Symptoms:** Manual testing works but automated tests fail

**Solutions:**
1. Ensure DOM elements are properly created in tests
2. Mock `getPlatformById()` if needed
3. Add elements to `document.body` before testing
4. Clean up DOM elements after each test

**Proper Test Setup:**
```typescript
describe('insert', () => {
  it('inserts into textarea', async () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea); // Add to DOM

    const result = await strategy.insert(textarea, 'Test');

    expect(result.success).toBe(true);

    document.body.removeChild(textarea); // Clean up
  });
});
```

## Advanced Patterns

### Pattern 1: React-Based Platforms

When the input field is a textarea that React controls, extend `ReactPlatformStrategy` (`src/content/platforms/react-platform-strategy.ts`) and insert with its `insertIntoReactTextarea()`. It puts the Prompt where the caret is, in place of the text selected there (`insertIntoTextControl()`), through the native value setter so React sees the change, then dispatches `input` and `change`. Never write the whole value of the field yourself: the text around the caret would be lost (CONTEXT.md, Insertion). `canHandle()` checks `element.tagName === 'TEXTAREA'`, unlike Step 3's, so a contenteditable falls to `DefaultStrategy` rather than to this `insert()`, which refuses it. `src/content/platforms/copilot-strategy.ts` is the real one. Of Step 6's tests, two change with this pattern. In the contenteditable one, `canHandle()` returns false for the div and `insert()` returns `success: false`, so test those two instead of the inserted text. In the one of the `<input>` that takes no Prompt, `insert()` refuses any `<input>` as it does a span, so expect the error `Unsupported element type`, with the button's value still `Send`. The others hold as written.

```typescript
import { getPlatformById } from '../../config/platforms';
import type { InsertionResult } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';
import { ReactPlatformStrategy } from './react-platform-strategy';

export class YourPlatformStrategy extends ReactPlatformStrategy {
  // constructor, getSelectors() and createIcon() as in Step 3

  // The textarea alone: another element falls to DefaultStrategy instead of being refused below
  canHandle(element: HTMLElement): boolean {
    return this.hostname === getPlatformById('yourplatform')?.hostname && element.tagName === 'TEXTAREA';
  }

  insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    const validation = this.validateContent(content);
    if (!validation.valid) {
      return Promise.resolve({ success: false, error: validation.error });
    }
    if (!(element instanceof HTMLTextAreaElement)) {
      return Promise.resolve({ success: false, error: 'Unsupported element type' });
    }
    // It asks takesPrompt() and focusForInsertion() itself: a textarea that is disabled or read-only,
    // or that the page locks as it takes the focus, fails the Insertion
    return this.insertIntoReactTextarea(element, content, 'YourPlatform React', 'yourplatform-textarea');
  }
}
```

### Pattern 2: An Input Field in a Shadow Root or an Iframe

No selector brings such a field into the injector's lookup today. The injector finds the input field with `document.querySelectorAll()` over the selectors of `PlatformManager.getAllSelectors()` (`findTextareaWithCaching()` in `src/content/core/injector.ts`): that never enters a shadow root, and the content script does not run in iframes (`"all_frames": false` in `manifest.json`). The Prompts button never reaches such a field; `//` can, in a textarea of an open shadow root while no other field is detected (`triggerField()` follows `event.composedPath()`), and that is not something to build on. A `getSelectors()` that returns `[]` hands the field to nothing: the Platform is left with `DefaultStrategy`'s selectors, which find no field, and no button shows, or find another visible field of the page and put the button there. The injector's lookup has to change first, a change to `src/content/core` with its own ticket, not to a strategy (Step 1).

### Pattern 3: Dynamic Input Elements

For platforms that create inputs dynamically:

```typescript
async insert(element: HTMLElement, content: string): Promise<InsertionResult> {
  // Wait for element to be fully initialized
  await this._waitForReady(element);

  // Then proceed with insertion
  // ...
}

private async _waitForReady(element: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    if (element.isConnected && element.offsetParent !== null) {
      resolve();
    } else {
      const observer = new MutationObserver(() => {
        if (element.isConnected && element.offsetParent !== null) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  });
}
```

## Quick Reference Checklist

Use this checklist when adding a new platform:

- [ ] **Step 1:** Identified input element selector
- [ ] **Step 2:** Added platform to `src/config/platforms.ts`
- [ ] **Step 2.1:** Added the Platform's row in Settings (optional)
- [ ] **Step 3:** Created strategy class in `src/content/platforms/`
- [ ] **Step 4:** Registered strategy in `strategy-constructors.ts` and `index.ts`
- [ ] **Step 5:** The owner decided the new origin; added it to `host_permissions` and `content_scripts` matches, and to the list `src/test/guardrails/manifestHosts.test.ts` holds
- [ ] **Step 6:** Created unit tests
- [ ] **Step 7:** Tested manually in browser
- [ ] **Step 8:** `npm test && npm run lint && npm run lint:changed && npm run typecheck` passes
- [ ] **Step 9:** Placed the Prompts button: `iconPlacement` chain, composer fixture, id in `icon-placement-chains.test.ts`
- [ ] **Step 10:** Updated documentation

## Related Documentation

- **Architecture Deep Dive:** `docs/ARCHITECTURE.md`
- **Platform Integration Guide:** `docs/PLATFORM_INTEGRATION.md` (the strategies step by step, and a table of the real ones to start from)
- **Testing Guide:** `docs/testing/README.md`, the index of `docs/testing/`
- **Component Catalog:** `docs/COMPONENTS.md`

## Success Criteria

Your platform integration is complete when:

1. Icon appears on the target platform without errors
2. Icon is positioned correctly and doesn't interfere with UI
3. Clicking icon opens the prompt selector
4. Selected prompts insert correctly into the input field
5. Platform recognizes the inserted content (submit button enabled)
6. `npm test && npm run lint && npm run lint:changed && npm run typecheck` passes
7. Biome reports no warning in the files you changed
8. Works in both light and dark mode
9. No console errors or warnings
10. Code follows existing patterns and style
