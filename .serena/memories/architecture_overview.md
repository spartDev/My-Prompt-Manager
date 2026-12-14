# Architecture Overview

## Three-Context System

### 1. Extension UI (Popup & Side Panel)
- **Technology**: React + TypeScript + Tailwind CSS (versions in `package.json`)
- **Entry Points**: `src/popup.tsx`, `src/sidepanel.tsx`
- **Shared Component Tree**: Via `src/App.tsx`
- **State Management**: React contexts and custom hooks
- **Storage**: Chrome storage.local API

### 2. Content Script System
- **Location**: `src/content/` (modular TypeScript architecture)
- **Platform Detection**: Strategy pattern for AI site integration
- **Core Components**:
  - `PromptLibraryInjector`: Main orchestration
  - `PlatformManager`: Strategy selection
  - `PlatformInsertionManager` (`src/content/core/insertion-manager.ts`): Text insertion coordination
  - `getPrompts()` (`src/content/utils/storage.ts`): reads the Prompts through the shared `readPrompts()`; the content script does not load `StorageManager`

### 3. Background Service Worker
- **Purpose**: Side panel API and tab management
- **Logic**: Minimal - primarily routing
- **File**: `src/background/background.ts`

## Data Flow Architecture
```
Chrome Storage API (storage.local)
    │
    ├─► StorageManager (singleton): the only writer of prompts, categories and settings
    │       ↓
    │   PromptManager (business logic)
    │       ↓
    │   React Hooks ← → Components (popup and side panel)
    │
    └─► Content Scripts: read storage directly, without StorageManager, and write no chrome.storage key
            (the Prompts and Categories with getPrompts() and getCategories() in
            src/content/utils/storage.ts; the theme, the Site settings and the icon placement repairs)
```

## Content Script Strategy Pattern
- `PlatformManager` detects current site
- Each platform extends `PlatformStrategy` (`src/content/platforms/base-strategy.ts`):
  - The built-in Platforms are the entries of `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`), each with its `priority` and `strategyClass`
  - `DefaultStrategy` (Fallback)
- Strategies handle DOM manipulation and text insertion
- `UIElementFactory` creates platform-specific icons

## Critical Services
- **StorageManager**: Singleton with mutex locking for concurrent operations
- **PromptManager**: Validation, sorting, duplicate detection (Levenshtein distance)
- **PlatformInsertionManager**: Platform-agnostic text insertion coordination
- **EventManager**: Centralized event listener management with cleanup