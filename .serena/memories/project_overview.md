# My Prompt Manager Chrome Extension - Project Overview

## Purpose
A Chrome extension providing seamless access to personal prompt libraries directly within AI chat interfaces. Dual interface system:
- **Popup/Side Panel**: React-based prompt management UI
- **Content Script**: Native integration with AI platforms (the built-in Platforms: `SUPPORTED_PLATFORMS` in `src/config/platforms.ts`)

## Key Features
- Smart prompt management with categories and search
- Native integration with AI platforms via content scripts  
- Universal compatibility (textarea and contenteditable elements)
- Dark mode with theme synchronization
- Custom site configuration
- Prompt text is Verbatim (`CODING_STANDARDS.md`, `docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`): Admission (`src/services/promptAdmission.ts`) removes Hidden characters, trims the title and the Category name (never the content) and refuses empty or over-limit text; from then on the text is read, shown, copied and inserted exactly as stored (filling in its Variables at Insertion is the user's own change), never sanitized, escaped or rewritten. It reaches the page only through text sinks (React text, `textContent`, text nodes or `value`, `execCommand('insertText')`, a paste event that carries only `text/plain`, an editor's own text API), never `innerHTML`. Any new route that brings text into the Library goes through Admission.
- Local storage only - no data transmission
- Side panel support (the minimum Chrome version is `minimum_chrome_version` in `manifest.json`)

## Target Users
Developers, writers, researchers, and AI power users who maintain reusable prompt libraries across multiple AI platforms.

## Supported Platforms
- The built-in Platforms: the entries of `SUPPORTED_PLATFORMS` (`src/config/platforms.ts`), each with its `priority`
- Custom sites (configurable)

## Current Status
- Version: read it from the `"version"` field of `package.json` and of `manifest.json`
- Tests: `npm test` runs them; Vitest's summary gives the current count of tests and test files
- License: MIT
- Author: Thomas Roux