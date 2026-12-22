# Product

Who My Prompt Manager is for, what it promises and what it refuses. Read it before you propose, shape or judge a feature. The terms are those of `CONTEXT.md`. Where a ticket, a mockup or another doc disagrees with this file, this file wins, and only the owner changes it.

## For whom

People who use AI chats for their work, often more than one, and keep retyping the same instructions. The Packs name four of their trades: product, engineering, writing, hiring. Each has a Library of their own, on their own computer.

## The moment that counts

**The right Prompt arrives in the chat.** A user is active once they have copied or inserted a Prompt into an AI chat (the owner's brief for the Welcome, ticket My-Prompt-Manager-ojz). An Insertion is that moment; a copy is on the clipboard, one paste short of it. The owner set this goal for the Welcome; taking it for the whole product, and the four ways below, wait for their word (see Undecided). Between two options, take the one that brings the user closer to that moment, even when the other is truer to a mockup.

A feature brings it closer in one of four ways. Say which one:

| Way | The user… |
|---|---|
| Start | reaches a first use soon after installing |
| Find | has the right Prompt in hand in seconds, however large the Library |
| Reach | can do it in the chat they are already in |
| Trust | gets exactly the text they saved, and never loses it |

## Promises

| Promise | Decided in |
|---|---|
| A saved Prompt is Verbatim: read, shown, copied and inserted as the user wrote it, but for the Variables they fill in at Insertion | `docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md` |
| The Library stays on the user's device: no account, no server, and no network request by the extension | `privacy-policy.md` |
| What leaves (a Prompt inserted or copied, a Share code, a configuration code, a Backup) leaves by the user's own action | `privacy-policy.md` |
| An update never disables the extension: a new host is one the user grants, not one the manifest requires | `src/test/guardrails/manifestHosts.test.ts`, ticket My-Prompt-Manager-totf |
| An update keeps what the user stored and chose; a new Platform is on by default, and works once the user has granted its host | `CONTEXT.md`, Platform choices |
| Everything works in light and dark, at 320 px, by keyboard and with a screen reader | `docs/DESIGN_GUIDELINES.md` |

One limit to know before you shape anything shown inside a site's page: that site's scripts can read it, as they can the titles and Categories in the Prompt selector (`privacy-policy.md`, The chat sites).

## Refusals

They follow from the promises:

- an account, a server of ours, or a sync through a server, Chrome's own sync included;
- telemetry, anonymous or not;
- changing the text of a saved Prompt on the user's behalf;
- a required host or permission added by an update.

A feature that needs one of these is a change of promise. Bring it to the owner as that, before designing anything around it.

## Judging a feature without telemetry

Nobody can count how many users adopt a feature. So its targets are numbers read on the built extension (clicks, seconds, cases that must be zero), and the evidence that it is wanted is the owner's own use, the Chrome Web Store reviews and the GitHub issues.

## Undecided

- **The goal for the whole product, and the four ways** (Start, Find, Reach, Trust): proposed with this file, not yet confirmed by the owner. Until then, frame a feature with them, but never refuse or rank one on them alone.
- **Team Library**, a Library shared by a small group through a synced folder: designed in January 2025 (`docs/archive/2025-01-15-team-libraries-design.md`), never ticketed. Ask the owner before shaping it.
