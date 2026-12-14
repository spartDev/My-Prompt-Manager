## Summary
<!-- The problem in the user's terms, then what this PR changes. A few sentences, in the domain terms of CONTEXT.md. -->

## Related Issues
**Beads:** My-Prompt-Manager-<id>

## Type of Change
- [ ] 🆕 New feature (non-breaking change that adds functionality)
- [ ] 🐛 Bug fix
- [ ] 💥 Breaking change
- [ ] 📝 Documentation update
- [ ] ♻️ Code refactoring
- [ ] ⚡ Performance improvement
- [ ] ✅ Test improvement
- [ ] 🔧 Configuration/build changes

## Implementation Details
<!-- One bullet per change: the file or function in bold, what it does now and why. Add "## How it was found" above this section when the cause took digging. -->

## Testing
<!-- Each new test, and whether it was red before the fix ("red on main, green with the fix"). Delete the subsections that do not apply. -->

### Unit

### E2E

### Proof
<!-- A UI change shows screenshots, light and dark. Push them to the orphan branch pr-assets/<topic>:
     scripts/pr-assets.sh <topic> test-results/<dir>/*.png
     It prints this table with the raw.githubusercontent.com links; paste it here. -->

| Light | Dark |
|---|---|
| <img src="" width="380"> | <img src="" width="380"> |

## Review rounds
<!-- One "### <reviewer>, round <n> (<commit>)" per round of review comments, one bullet per finding: "what it found → the commit that answers it → the link of your reply". A thread GitHub returned with no comment goes under "### No comment": "<thread id>: no comment, open until the owner says", then what the owner said and what was done. Delete when there was none. -->

## Checklist
- [ ] `npm test`: <files> files, <tests> tests
- [ ] `npm run lint`: <warnings> warnings
- [ ] `npm run lint:changed`: no warning in the changed files
- [ ] `npm run live:check`, for a change to `src/content`: <passed> of <total> PASS, each FAIL that `docs/TESTING.md` expects named
- [ ] `npm run typecheck`
- [ ] `npx playwright test`: <passed> of <total>
- [ ] CI checks green
