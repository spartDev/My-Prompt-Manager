# Essential Development Commands

## Development Commands
```bash
npm run dev          # Start development server with hot reload
npm run build        # Production build (creates dist/ folder)
npm run preview      # Preview production build
```

## Testing Commands  
```bash
npm test             # Run all tests with Vitest; its summary gives the current count
npm run test:ui      # Run tests with UI interface
npm run test:coverage # Generate test coverage report
```

## Code Quality Commands (MANDATORY)
The gates of `AGENTS.md` ("Done means green"): `npm test && npm run lint && npm run lint:changed && npm run typecheck`, and, for a change to `src/content`, `npm run live:check` (`docs/TESTING.md`).
```bash
npm run lint         # Run Biome lint checks (tolerates the warnings main already has)
npm run lint:changed # Fail on any Biome warning in a file the branch changes, old ones included
npm run typecheck    # TypeScript type checking
npm run lint:fix     # Fix Biome lint issues automatically
```

## Packaging Commands
```bash
npm run package      # Package extension for Chrome Web Store
```

## System Commands (macOS/Darwin)
```bash
git                  # Version control
ls / eza             # List directory contents  
find                 # File searching
grep / rg            # Text searching
cd                   # Change directory
```

## Chrome Extension Loading
1. `npm run build` to create dist/ folder
2. Open chrome://extensions/
3. Enable Developer mode
4. Load unpacked → select dist/ folder
5. Test both popup and content script functionality

## Debug Commands
```javascript
// Enable debug logging in browser console, on a development build (npm run dev) only;
// a release build reads Debug mode from the Settings switch alone
localStorage.setItem('prompt-library-debug', 'true');
location.reload();

// The debug interface (src/content/index.ts) lives in the content script's isolated world:
// pick the extension's context in the console's menu of contexts first
window.__promptLibraryDebug?.isInitialized(); // is the content script running?
window.__promptLibraryDebug?.getInstance();   // the injector, and through it the platform manager and its strategies
window.__promptLibraryDebug?.reinitialize();  // clean up, then start again
window.__promptLibraryDebug?.cleanup();       // remove the button and stop
window.__promptLibraryDebug?.getLogger();     // error, warn, info, debug
```