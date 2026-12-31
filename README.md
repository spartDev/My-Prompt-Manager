# My Prompt Manager - Chrome Extension

[![Version](https://img.shields.io/badge/version-2.0.1-blue.svg)](https://github.com/spartDev/My-Prompt-Manager)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Chrome](https://img.shields.io/badge/Chrome-116%2B-yellow.svg)](https://www.google.com/chrome/)

Transform your AI interactions with a powerful personal prompt library that integrates seamlessly with Claude, ChatGPT, Gemini, Mistral and Perplexity. Store, organize, share, and instantly insert your best prompts with one click.

**Author:** Thomas Roux  
**Repository:** [github.com/spartDev/My-Prompt-Manager](https://github.com/spartDev/My-Prompt-Manager)

## 🚀 Features

### Popup Interface (Prompt Management)
✅ **Smart Prompt Management:** Store, organize, and search your prompts with custom categories  
✅ **Rich Categorization:** Create unlimited categories, each in one of 12 colors, and undo a deletion  
✅ **Instant Search:** Real-time filtering with text highlighting across titles and content  
✅ **Quick Actions:** One-click copy to clipboard, edit in-place, and bulk operations  
✅ **Dark Mode Support:** Beautiful dark theme with automatic system preference detection  
✅ **Data Persistence:** Automatic saving using Chrome's storage API with quota monitoring  
✅ **Security First:** Prompts are inserted exactly as written, as plain text and never as markup; hidden characters are removed when text is saved  
✅ **Import/Export:** JSON backup and restore functionality with data portability

### AI Platform Integration
✅ **Native Integration:** Library icon appears seamlessly in AI chat interfaces
✅ **Smart Positioning:** Context-aware popup placement for optimal UX
✅ **Universal Compatibility:** Works with textarea and contenteditable elements
✅ **Keyboard Navigation:** Full keyboard support for accessibility
✅ **Custom Sites:** Add support for any AI platform through settings
✅ **Theme Synchronization:** Matches the host platform's theme automatically
✅ **Side Panel Support:** Chrome 116+ dual interface mode (popup or side panel)

### Analytics Dashboard (New in v1.8)
✅ **Usage Tracking:** Count your own insertions of your prompts across all platforms, on your device only
✅ **Visual Analytics:** A full-page view with your most used prompts, daily use and time of day
✅ **Time Analysis:** View usage by day of week and time of day
✅ **Category Insights:** See which prompt categories you use most
✅ **Platform Stats:** Understand which AI platforms you prefer
✅ **Tidy Up:** Review never-used prompts and duplicate pairs, straight from Analytics
✅ **Full Dashboard:** The full-page Analytics view, opened from the Analytics tab: Full Dashboard in the side panel's header, or View all under Most used

## 🎯 Supported Platforms

| Platform | Status | Domain | Priority |
|----------|--------|--------|----------|
| Claude | ✅ Fully Supported | claude.ai | 100 |
| ChatGPT | ✅ Fully Supported | chatgpt.com | 90 |
| Google Gemini | ✅ Fully Supported | gemini.google.com | 85 |
| Mistral LeChat | ✅ Fully Supported | chat.mistral.ai | 85 |
| Perplexity | ✅ Fully Supported | www.perplexity.ai | 80 |
| Microsoft Copilot | Microsoft now redirects copilot.microsoft.com to copilot.com, where 2.0.1 does not run; from the version after 2.0.1, ✅ once you allow copilot.com in Settings, under AI sites | copilot.microsoft.com, copilot.com | 80 |
| Microsoft 365 Copilot | Microsoft sends a work account to copilot.cloud.microsoft, where 2.0.1 does not run; from the version after 2.0.1, ✅ once you allow copilot.cloud.microsoft in Settings, under AI sites | m365.cloud.microsoft, copilot.cloud.microsoft | 80 |
| Custom Sites | ✅ Configurable | User-defined | Variable |

See our [Platform Integration Guide](docs/PLATFORM_INTEGRATION.md) to add your own platforms.

## 💻 Tech Stack

| Technology | Purpose |
|------------|---------|
| **React** | UI Framework |
| **TypeScript** | Type Safety |
| **Tailwind CSS** | Styling |
| **Vite** | Build Tool |
| **Vitest** | Testing Framework |
| **Husky** | Git Hooks |
| **@crxjs/vite-plugin** | Chrome Extension Support |
| **Recharts** | Analytics Charts |
| **@floating-ui/dom** | Floating UI |
| **uuid** | UUID Generation |
| **lz-string** | String Compression |

Versions: `package.json`.

## 📦 Installation

### Prerequisites

- [Node.js](https://nodejs.org/) 22.22.2+, 24.15+ or 26+ (LTS recommended; odd-numbered releases such as 25 are not supported)
- [Chrome Browser](https://www.google.com/chrome/) 116+
- [Git](https://git-scm.com/) for cloning the repository

### Development Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/spartDev/My-Prompt-Manager.git
   cd My-Prompt-Manager
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Start development server:**
   ```bash
   npm run dev
   ```
   This starts Vite with hot module replacement (HMR) enabled.

4. **Build for production:**
   ```bash
   npm run build
   ```
   Creates an optimized build in the `dist/` folder.

### Loading in Chrome

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **"Developer mode"** (toggle in top right corner)
3. Click **"Load unpacked"** button
4. Select the `dist` folder from the project
5. The extension icon should appear in your toolbar
6. Pin the extension for easy access (optional)

### Verify Installation

1. Click the extension icon - the popup should open
2. Visit [claude.ai](https://claude.ai) or [chat.mistral.ai](https://chat.mistral.ai) - look for the library icon
3. Try adding a test prompt and using it in an AI chat

## 🛠️ Available Scripts

| Command | Description | Usage |
|---------|-------------|--------|
| `npm run dev` | Start development server with HMR | Development |
| `npm run build` | Create production build | Deployment |
| `npm test` | Check node_modules against package-lock.json, then run the Vitest suite | Testing |
| `npm run test:ui` | Run tests with Vitest UI | Interactive Testing |
| `npm run test:coverage` | Generate coverage report | Code Coverage |
| `npm run lint` | Run Biome lint checks | Code Quality |
| `npm run lint:changed` | Fail on any Biome warning in a file the branch changes, old ones included | Code Quality |
| `npm run lint:fix` | Auto-fix Biome lint issues | Code Formatting |
| `npm run typecheck` | TypeScript type checking | Code Quality |
| `npm run test:e2e` | Run Playwright E2E tests | E2E Testing |
| `npm run test:e2e:linux -- <spec>` | Run a spec like Linux CI, in Docker with DejaVu fonts | E2E Testing |
| `npm run package` | Package extension for distribution | Chrome Web Store |
| `npm run store:images` | Make the Store listing's images from the build in `dist/` ([store-assets/README.md](store-assets/README.md)) | Chrome Web Store |

## 🏗️ Architecture

### System Overview

```mermaid
graph TD
    A[Chrome Extension] --> B[Popup Interface]
    A --> C[Content Script]
    A --> D[Background Service Worker]
    A --> E[Analytics Dashboard]

    B --> F[React Components]
    B --> G[Chrome Storage API]

    E --> H[Usage Charts]
    E --> I[Statistics]

    C --> J[Platform Strategies]
    C --> K[UI Injection]
    C --> L[Event Management]

    J --> M[Claude Strategy]
    J --> N[ChatGPT Strategy]
    J --> O[Gemini Strategy]
    J --> P[Mistral Strategy]
    J --> Q[Perplexity Strategy]
    J --> R[Copilot Strategy]
    J --> S[Default Strategy]
```

### Content Script Architecture (TypeScript Modules)

```
src/content/
├── index.ts                    # Main entry point
├── types/                      # TypeScript definitions
│   ├── platform.ts            # Platform interfaces
│   └── ui.ts                  # UI component types
├── modules/                    # Feature modules
│   └── element-picker.ts      # Custom site element picker
├── utils/                      # Utility modules
│   ├── logger.ts              # Debug logging
│   ├── storage.ts             # Chrome storage wrapper
│   ├── dom.ts                 # DOM utilities
│   ├── styles.ts              # Style of the Prompts button
│   ├── theme-manager.ts       # Theme synchronization
│   └── element-fingerprint.ts # Element fingerprinting
├── ui/                         # UI components
│   ├── element-factory.ts     # Element creation
│   └── event-manager.ts       # Event handling
├── selector/                   # Prompt selector (React, in a shadow root)
│   ├── controller.ts          # Opens, places and closes the selector
│   ├── selectorMachine.ts     # State machine and keyboard rules (with selectorKeys.ts)
│   ├── inputText.ts           # Plain text of the input field, the // that opens the selector
│   ├── Picker*.tsx            # Popover, tabs, list, variables step
│   └── InsertionFeedback.tsx  # Confirmation of an Insertion: pill with Undo, sweep
├── platforms/                  # Platform-specific strategies
│   ├── base-strategy.ts       # Abstract base class
│   ├── claude-strategy.ts     # Claude.ai implementation
│   ├── chatgpt-strategy.ts    # ChatGPT implementation
│   ├── gemini-strategy.ts     # Google Gemini implementation
│   ├── mistral-strategy.ts    # Mistral LeChat implementation
│   ├── lexical-strategy.ts    # Lexical editors (Perplexity, M365 Copilot), as a paste
│   ├── perplexity-strategy.ts # Perplexity implementation
│   ├── copilot-strategy.ts    # Microsoft Copilot implementation
│   ├── m365copilot-strategy.ts # M365 Copilot implementation (extends Lexical)
│   ├── react-platform-strategy.ts # React-based platforms
│   ├── default-strategy.ts    # Default fallback strategy
│   └── platform-manager.ts    # Strategy coordinator
└── core/                       # Core functionality
    ├── injector.ts            # Icon injection logic
    └── insertion-manager.ts   # Content insertion handler
```

### Design Patterns

- **Strategy Pattern:** Platform-specific implementations
- **Factory Pattern:** UI element creation
- **Observer Pattern:** Event management and state synchronization
- **Module Pattern:** TypeScript module organization
- **Singleton Pattern:** `StorageManager`, `PromptManager` and `UsageTracker`, which the content script never loads; the content script keeps three of its own, one per page: `ThemeManager.getInstance()` (`src/content/utils/theme-manager.ts`), `getElementPicker()` (`src/content/modules/element-picker.ts`) and `getElementFingerprintGenerator()` (`src/content/utils/element-fingerprint.ts`)

## 📖 User Guide

### Getting Started

1. **First Time Setup:**
   - Install the extension following the installation guide
   - Click the extension icon: the first opening shows the Welcome, three steps that end with Packs of ready-made Prompts to add, or with Start empty, which opens the editor of a new Prompt
   - Create your own categories (e.g., "Coding", "Writing", "Research")
   - Add your frequently used prompts

2. **Managing Prompts:**
   - **Add:** Click "Add Prompt" and fill in the form
   - **Edit:** Click the edit icon on any prompt card
   - **Delete:** Click the trash icon with confirmation
   - **Copy:** Click the copy button for clipboard access
   - **Search:** Use the search bar for instant filtering

3. **Using in AI Platforms:**
   - Microsoft Copilot only: 2.0.1 does not run at copilot.com or copilot.cloud.microsoft, where Microsoft now sends you. From the version after 2.0.1, in Settings, under AI sites, turn on copilot.com (personal account) or copilot.cloud.microsoft (work account) under the Microsoft Copilot row. Each asks Chrome for that one site, and the extension works there once you allow it, while the Microsoft Copilot switch is on (or, if you added that address as a Custom site, that site's own switch)
   - Visit any supported AI platform
   - Look for the prompt library icon near the input field
   - Click to open your prompt selector
   - Search or browse your prompts
   - Click a prompt to insert it instantly

### Advanced Features

#### Dark Mode
The extension automatically detects your system theme preference. You can also toggle it manually using the theme switcher in the popup.

#### Custom Sites
1. Click the settings icon in the popup
2. Navigate to "Custom Sites"
3. Enter the domain of your AI platform
4. Configure selectors if needed (advanced)
5. Test and save

#### Keyboard Shortcuts
- `Esc` - Close prompt selector
- `Tab` - Navigate through prompts
- `Enter` - Select highlighted prompt
- `Ctrl+K` / `Cmd+K` - Go to the Library search, from any section of the popup or side panel
- `Esc` in the search field - Clear the search

## 🧪 Testing

The project includes a Vitest unit and integration suite and a Playwright end-to-end suite.

### Running Tests

```bash
# Run all tests
npm test

# Run with UI
npm run test:ui

# Generate coverage report
npm run test:coverage

# Run specific test file
npm test -- src/content/platforms/__tests__/claude-strategy.test.ts
```

### Test Coverage

- **Unit Tests:** All core modules and utilities
- **Integration Tests:** Platform strategies and UI components
- **Component Tests:** React components with Testing Library
- **Performance Tests:** Bundle size and runtime performance

## 🚢 Production Deployment

### Building for Chrome Web Store

1. **Update version** in `manifest.json` and `package.json`

2. **Run production build:**
   ```bash
   npm run build
   ```

3. **Package the extension:**
   ```bash
   npm run package
   ```
   This creates `prompt-library-extension-v2.0.1.zip`

4. **Submit to the Chrome Web Store:**
   - A release tag does it: `.github/workflows/release.yml` builds and attests the zip, attaches it to the GitHub Release, then uploads it and submits it for Store review through the Chrome Web Store API V2 once the owner approves the run ([docs/RELEASE_WORKFLOW.md](docs/RELEASE_WORKFLOW.md))
   - The store listing details stay in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/developer/dashboard)

### Performance Optimizations

- **Code Splitting:** Separate bundles for popup and content script
- **Tree Shaking:** Removes unused code automatically
- **Minification:** Optimized production builds
- **Lazy Loading:** Platform strategies load on-demand
- **Source Maps:** Available in development, excluded in production

## 🔒 Security & Privacy

### Security Features

- **Content Security Policy (CSP):** Strict CSP prevents XSS attacks
- **Text stays text:** Prompt text is stored as written (Hidden characters are removed once, when it is saved) and is never rewritten on read, on insertion or on display; a custom site's name, description and selector are kept as typed, and a configuration code exported by this Release carries them so, but for the Hidden characters of the name and the description, removed when the site is added or shared, and for a selector that names an `id` or an attribute value the Element picker does not keep, which, from the version after 2.0.1, a configuration code leaves out (see Element Picker Security below). A site imported by an earlier Release, or from a code an earlier Release exported, keeps its text as that Release stored it (`Tom &amp; Jerry &lt;3` for `Tom & Jerry <3`), and a code you export of it carries the same, unless its selector names such a value or holds script that the browser reads through an escape, a comment or a matcher such as `~=` (`java\73 cript:`, a backtick spelled `\60` outside an id, `[onclick~=run]`, `[onclick/**/=run]`), or `behavior:` as a whole name (`-ms-behavior:`, `_behavior:` and `-behavior:` too), but in a quoted value or before a pseudo-class the browser knows, in a selector that holds no url (split by a comment or a space too), no `(` that opens no function, no `)` that closes nothing, no function after anything but a colon, and no brace, `;` or `!` (`div behavior: url(a.htc)`, `div{-ms-behavior:url(a.htc)}`, `behavior:hover url(a.htc)`, `behavior:hover x(a.htc)`, `url(a "x)" );behavior:url(c.htc)`, while `x-behavior:nth-of-type(2)`, `.behavior:hover` and `[placeholder="Expected behavior: it works"]` are taken): this Release leaves that selector out or refuses it. The other way, 2.0.1 refuses a code from this Release whose selector holds `on`, letters and `=` anywhere, with no `<` before them or inside a word too (`div[data-component="composer"]`, `textarea[aria-label="/c?conversation=1"]`, `div /* onclick=run */`, `textarea[aria-label="month=12"]`), or `behaviour:` anywhere, in a quoted value, at the end of a longer name or before a pseudo-class too (`[placeholder="Expected behaviour: it works"]`, `x-behaviour:nth-of-type(2)`, `.behaviour:hover`), or `javascript:`, `vbscript:`, `expression(` or a backtick in the quoted value of a `placeholder` or an `aria-label`, which this Release takes as text typed with no escape (`[placeholder="Ask about JavaScript: closures"]`), or `javascript:` or `vbscript:` at the end of a longer tag, such as a custom element's (`x-javascript:nth-of-type(2)`); and it stores a selector changed, so that it no longer finds its element, when it holds a `<`, which 2.0.1 writes `&lt;` or cuts off with what follows it (`[placeholder="Ask <anything>"]` becomes `[placeholder="Ask "]`), or ends in a U+00A0, which 2.0.1 trims and this Release keeps as part of the name (`.composer` then U+00A0). To have the text as typed, import over it, with Replace & Import, a code exported from this Release by someone whose copy has the text as typed, or remove the site and add it again with Add Site and Pick Element. None of them is ever put into a page as HTML
- **Permissions:** `storage`, `tabs`, `sidePanel` and `scripting`, each explained in the [privacy policy](privacy-policy.md#permissions). 2.0.0 and 2.0.1 also ask for `activeTab`; from the version after 2.0.1, the extension no longer asks for it. The addresses of the seven Platforms are granted at install; any other site only when you allow it, one site at a time (from the version after 2.0.1, copilot.com and copilot.cloud.microsoft too, from the Microsoft Copilot row in Settings)
- **Restricted Host Access:** The extension's script is added only to the Platforms and the sites you allowed
- **Chrome Web Store Compliance:** Follows security best practices
- **Stored on your device:** What the extension keeps is in Chrome's storage and in its pages' own storage, on your computer, which Chrome does not sync, but for a short log that the Element picker leaves in the page you use it on, where that site can read it
- **Nothing sent by the extension:** It sends nothing to the developer or to anyone else: no telemetry, no analytics service, no crash reports, no ads. A Prompt you insert goes into the chat box of the site you are on, and what the extension shows inside a site's page can be read by that site's own scripts. A Share code, a configuration code or a Backup file leaves your device only where you put it
- **Analytics is local:** The Analytics section counts your insertions on your device, from a usage history kept in Chrome's local storage. Nothing about your use is sent anywhere
- **Element Picker Security:** It cannot pick an element whose attributes contain password, token, key, account, card or a few other such words (from the version after 2.0.1, but for a few ordinary uses, such as the class `card`, a word like `keyboard` or `typing`, or the label "Pin this chat"; in doubt, as on a field or around one that looks sensitive, it refuses those too), nor a field whose type marks it as a password, e-mail or phone field, or whose `autocomplete` marks it as a password, payment or one-time-code field; a phone or e-mail field that the page marks only by its label, its name or its `autocomplete` can be picked, and its description then keeps that label and name, not what you typed in it, unless the page copies it into an attribute the description keeps, such as the `aria-label`. It turns itself off on some sites that look sensitive (the list does not recognize every one). Values that look sensitive are left out of its description of an element, but not out of its CSS selector, and the description can hold the first 50 characters of a draft in the chat box: see [Element picker](privacy-policy.md#element-picker). From the version after 2.0.1, the description no longer records the page's address nor the element's text, keeps its labels (but not one in which the picker recognizes an e-mail address or a card number), type and role as the site wrote them, with any copy of either that the site put there, its class names as written, an identifier only when it looks like a name the site gave the element (a draft or a token in that shape, such as `merger-closes-friday` or `deadbeef123`, looks like one and is kept), and its other attributes only from a short list (test ids, on/off switches and accessibility values); its CSS selector uses an `id` (the element's, or that of an element up to four levels above it) or an attribute only when it passes the same rules, which keep an `id` built from a name such as `dm-jane-doe`, and its class names are the first two of the element's simple ones (a letter, then letters, digits, `-` and `_`), as the site wrote them; a configuration code leaves the rest out on Export and on import, but carries the labels of a pick saved with 1.5.0 to 2.0.1 as stored; a pick saved with 1.5.0 to 2.0.1 keeps its page address and text on your device, since there is no migration, until its element is picked again or the site is removed

### Privacy Commitment

- Everything stays on your device: what the extension keeps is in Chrome's storage and in its pages' own storage, on your computer, which Chrome does not sync, but for a short log that the Element picker leaves in the page you use it on, where that site can read it
- You decide what leaves: a Prompt you insert goes to the site you insert it on, that site's own scripts can read what the extension shows inside its page, and a Share code, a configuration code or a Backup file leaves your device only where you put it
- No account, no server and no cloud storage
- No analytics service and no telemetry: the Analytics section counts your insertions on your device, and nothing about your use is sent anywhere
- Open source for transparency
- Regular security updates

The [privacy policy](privacy-policy.md) says what the extension stores, reads and sends, for how long, and what each permission is for. Its [Chrome Web Store User Data Policy: Limited Use](privacy-policy.md#chrome-web-store-user-data-policy-limited-use) section is the extension's Limited Use disclosure.

## 🌐 Browser Compatibility

| Browser | Minimum Version | Status |
|---------|----------------|---------|
| Chrome | 116+ | ✅ Fully Supported |
| Edge | 116+ | ✅ Fully Supported |
| Brave | 1.58+ | ✅ Fully Supported |
| Opera | 102+ | ⚠️ Should work (untested) |
| Firefox | - | ❌ Not supported (Manifest V3) |

## 🤝 Contributing

We welcome contributions! Please follow these guidelines:

### Development Process

1. **Fork the repository**
2. **Create a feature branch:**
   ```bash
   git checkout -b feature/your-feature-name
   ```

3. **Make your changes:**
   - Follow existing code style
   - Add tests for new features
   - Update documentation

4. **Run quality checks:**
   ```bash
   npm test
   npm run lint
   npm run lint:changed
   npm run typecheck
   npm run build
   ```

5. **Commit with conventional commits:**
   ```bash
   git commit -m "feat: add new feature"
   ```

6. **Push and create PR:**
   ```bash
   git push origin feature/your-feature-name
   ```

### Code Style Guidelines

- Use TypeScript for all new code
- Follow Biome lint configuration
- Write comprehensive tests
- Document complex logic
- Use meaningful variable names

### Adding New Platforms

**New in v1.4+**: Adding support for new AI platforms is now incredibly simple thanks to our centralized platform configuration system!

To add a new platform, you only need to update **one file**: `src/config/platforms.ts`

```typescript
// Example: Adding Google Gemini support
gemini: {
  id: 'gemini',
  hostname: 'gemini.google.com',
  displayName: 'Google Gemini',
  priority: 75,
  defaultEnabled: true,
  selectors: ['textarea[data-testid="input"]'],
  iconPlacement: {
    composer: 'fieldset, input-area-v2',
    anchors: [
      { find: '.input-buttons-wrapper-bottom', relation: 'before' },
      { find: '.trailing-actions-wrapper', relation: 'inside-end' }
    ]
  },
  strategyClass: 'GeminiStrategy',
  hostnamePatterns: ['gemini']
}
```

`iconPlacement` says where the Prompts button goes: the composer around the editor, then anchors tried in order inside it, named by what the elements are for (test ids, custom elements, ARIA labels), never by their styling classes. Add a sanitized copy of the Platform's composer to `tests/fixtures/composers/` and its id to `src/content/core/__tests__/icon-placement-chains.test.ts`, which checks that the first anchor is found.

All other files (background script, content script, types) automatically pick up the changes!

For more complex integrations, see our comprehensive [Platform Integration Guide](docs/PLATFORM_INTEGRATION.md).

## 🐛 Troubleshooting

### Common Issues

#### Extension doesn't appear in toolbar
- Ensure extension is enabled in `chrome://extensions/`
- Try reloading the extension
- Check for conflicting extensions

#### Prompts don't insert on a platform
- Verify the platform is supported
- Check browser console for errors
- Try refreshing the page
- Report issue with platform details

#### Storage quota exceeded
- Delete unused prompts
- Export important prompts first
- Clear categories you don't use

### Debug Mode

Turn on **Settings → Advanced → Debug mode**: detailed logging on the Platforms and Custom sites, and each time you open the popup or side panel the Welcome shows from its first step; once you finish it, What's new follows, with the installed Release's notes (else the newest Release that has notes). Debug mode records nothing about either: not the step reached, not the Welcome finished, not the Last seen Release, so turning Debug mode off gives back what you saw before. The Packs you add at the Welcome's end do go into your Library, as in normal use, and adding them again adds no duplicate. To reach Settings again and turn it off, finish the Welcome and close What's new. [docs/testing/welcome-by-hand.md](docs/testing/welcome-by-hand.md) walks through a replay step by step, and through each of the Welcome's twelve scenarios by hand.

Up to 2.0.0, the release build also turns on Debug mode's logging on the Platforms and the sites you allowed, with the boxes it draws in the page for warnings and errors, at `localhost` and on a page whose own localStorage holds the flag below. That localStorage is the site's own, so the flag reaches only the content script on that site's pages, never the switch in Settings. From 2.0.1, a release build (`npm run build`, what the Chrome Web Store gets) turns Debug mode on only with this switch, kept in the extension's own storage, which no site can write; only a development build (`npm run dev`) also turns on that logging, and the boxes it draws in the page for warnings and errors, at `localhost` and with the flag below. The flag never shows the Welcome or What's new, which read the switch alone.
```javascript
// In the browser console, on a development build only
localStorage.setItem('prompt-library-debug', 'true');
location.reload();
```

The content script also sets a debug interface, `window.__promptLibraryDebug` (`src/content/index.ts`). It lives in the content script's isolated world: pick the extension's context in the DevTools console's menu of contexts first, or the page's console does not see it.
```javascript
window.__promptLibraryDebug?.isInitialized(); // is the content script running?
window.__promptLibraryDebug?.getInstance();   // the injector, and through it the platform manager and its strategies
window.__promptLibraryDebug?.reinitialize();  // clean up, then start again
window.__promptLibraryDebug?.cleanup();       // remove the button and stop
window.__promptLibraryDebug?.getLogger();     // error, warn, info, debug
```

## 📈 Roadmap

### Version 2.0 (Current)
- [x] Core prompt management
- [x] Multi-platform AI integration (5 platforms, and your own Custom sites)
- [x] Dark mode support
- [x] Custom site configuration
- [x] Comprehensive testing (Vitest and Playwright)
- [x] Side Panel Support (Chrome 116+)
- [x] Enhanced Security Architecture
- [x] Import/Export functionality (JSON)
- [x] Programmatic Content Script Injection
- [x] Analytics Dashboard with usage tracking and visual charts
- [x] Element Fingerprinting for custom sites
- [x] Prompt Variables, filled in when a Prompt is inserted
- [x] Pinned Prompts and Library filters
- [x] `//` opens the Prompt selector on a Platform
- [x] Atelier 1C redesign and a bottom tab bar
- [x] A Welcome for new users, and What's new after an update

### Future Enhancements (Planned)
- [ ] Keyboard shortcuts customization
- [ ] Enhanced CSV export options
- [ ] Prompt sharing and synchronization
- [ ] Cloud backup (optional)

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- Chrome Extension documentation and examples
- React and TypeScript communities
- Contributors and testers
- Open source libraries used in this project

## 📞 Support

- **Issues:** [GitHub Issues](https://github.com/spartDev/My-Prompt-Manager/issues)
- **Email:** Contact through GitHub profile

---

**Made with ❤️ by Thomas Roux**

*If you find this extension helpful, please consider starring the repository and sharing it with others!*