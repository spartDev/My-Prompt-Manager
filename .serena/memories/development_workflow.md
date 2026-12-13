# Development Workflow & Task Completion Requirements

## CRITICAL Workflow Rules

**After EVERY code change, you MUST run** the gates of `AGENTS.md` ("Done means green"), and, for a change to `src/content`, `npm run live:check` (`docs/TESTING.md`):
1. `npm test` - Ensure every test passes; Vitest's summary gives the current count
2. `npm run lint` - No Biome lint error (tolerates the warnings `main` already has)
3. `npm run lint:changed` - No Biome warning in any file the branch changes, old ones included
4. `npm run typecheck` - TypeScript strict mode

**Never proceed until all four pass, and `npm run live:check` too for a change to `src/content`. No exceptions for "small changes".**

## Development Process
1. Check existing patterns in similar components/services
2. Use `StorageManager.getInstance()` and `PromptManager.getInstance()` in the popup, side panel, Analytics page and service worker, never in the content script, which reads storage directly (`src/content/utils/storage.ts`)
3. Follow TypeScript strict mode requirements
4. Add tests for new functionality
5. Run quality checks before committing

## Code Change Checklist
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint` and `npm run lint:changed`)
- [ ] Types check (`npm run typecheck`)
- [ ] Build succeeds (`npm run build`)
- [ ] Chrome extension loads without errors
- [ ] Feature works on target AI platforms

## Git Workflow
```bash
git checkout -b feature/your-feature-name
# Make changes
npm test && npm run lint && npm run lint:changed && npm run typecheck && npm run build
git commit -m "feat: add new feature"
git push origin feature/your-feature-name
```

## Testing Requirements
- Unit tests for all new services/utilities
- Component tests with React Testing Library
- Integration tests for storage operations
- Platform-specific tests for content scripts
- Manual testing on actual AI platforms

## Performance Considerations
- Monitor bundle size with `npm run build`
- Check memory usage in Chrome DevTools
- Verify content script performance on target sites
- Test with large prompt libraries (100+ prompts)