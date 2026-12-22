---
name: shape-feature
description: Shape a feature with the owner before any code, from the outcome they want to an epic sliced into tickets. Use when the owner brings an idea, an outcome or a mockup rather than a ticket, or asks what to build next; in French "je veux pouvoir", "on pourrait ajouter", "une idée de feature", "et si on", "cadrer", "quoi construire ensuite".
---

# Shape a feature

Shaping settles what a feature is for and what the user sees, while a change of mind still costs one sentence. It ends on an epic the owner said yes to; building starts after that yes.

A change with one obvious result (a bug, a label, a setting like its neighbors) needs no shaping: write its ticket with `bd create` and stop here.

Talk with the owner in their language; write the epic in English. The worked example is the Welcome, `bd show My-Prompt-Manager-ojz`: its DESIGN field is the owner's own brief.

## 1. Frame the outcome

Read `docs/PRODUCT.md` and `CONTEXT.md`. Look up what the repository can answer, and ask the owner the rest, one question at a time, each with the answer you recommend, until you can write the frame:

- **Outcome**: what the user can do that they could not, when in their day, and which way it serves (Start, Find, Reach, Trust).
- **For whom**: what a new user, a user who updates and a user who never wants it each live.
- **Appetite**: how many pull requests it is worth. The scope is cut to fit the appetite.
- **No-gos**: what stays as it is.
- **Targets**: numbers read on the built extension (clicks, seconds, cases that must be zero).
- **Misses**: what would make it fail with every ticket closed.

An idea that needs one of the Refusals of `docs/PRODUCT.md` is a change of promise: say so before the first question.

Asked what to build next, open with three outcomes at most, each with its evidence (an open epic, an issue, a journey you timed), and let the owner pick one.

Done when the owner has said yes to the frame, all six parts in one message.

## 2. Walk today's journey

In the built extension, do what the user does today to get that outcome, or as near as they can come. Start from a first install when the outcome is a first use, and otherwise from the demo Library of `scripts/store-images/demoLibrary.ts`, which holds Prompts and has the Welcome finished. Write down each step with its clicks and seconds, and where they wait, guess or give up. Then list what the feature can reuse (components, services, open tickets: `bd search`), and the rabbit holes, the unknowns that could eat the appetite: a Platform's behavior, a Chrome API, data stored by earlier Releases.

Done when every target has today's value beside it, or "not possible today" and the numbers of the nearest journey, named as such, and every rabbit hole has an answer from a spike or has become a no-go.

## 3. Show variants

For what the user will see or read, make two or three variants that differ in structure: where it lives, how many steps it takes, what it replaces. Draw them with the `design-system` skill's tokens and the same demo content, in light and dark, at the popup's width and at 320 px, side by side on one page. Put the one you recommend first, with the reason and what each costs in pull requests. Publish the page as a private artifact when the session has the tool; otherwise send the owner the HTML file.

A feature with nothing to see or read skips this step: say so in the epic.

Done when the owner has picked one, and you hold their words.

## 4. Write the epic

```bash
bd create --type=epic --title="<the outcome, in the user's terms>" --description="<the frame>" --design-file=<file> --acceptance="<every scenario passes; every target has its measured value; the finished journey was walked>"
```

The design file holds the chosen variant with the owner's words and the page's link, today's journey, the answer to each rabbit hole, the scenarios and the slices. The scenarios are a numbered table, "I do" and "I see", each one a Playwright test by name. Cover the plain path, the user who updates with an old Library, an empty Library, a refused or failed write, the keyboard alone, and what a screen reader hears (the axe audit and the announcement specs that `docs/testing/e2e.md` names show how).

The slices are the child tickets to come, in order. Each is a vertical slice: at its end the user can do something they could not, through every layer, and it could ship alone. The first slice is the thinnest whole journey; the next ones widen it. A slice that crosses two domains stays one ticket with both `agent:` labels ("Shared tickets" in `.claude/agents/alan.md` says how it is built). The slice that introduces a term adds it to `CONTEXT.md`; the one that makes a choice hard to undo (a storage format, a permission, a host) writes its ADR in `docs/adr/`.

Show the owner the plan once: the slices in order, the scenarios each one covers, the total against the appetite. Write their yes in the epic's notes (`bd update <epic> --append-notes`), and only then create the tickets, since `bd ready` offers a ticket to any session the moment it exists:

- one per slice, with `--parent=<epic>` and its own `--acceptance`. Neither `--parent` nor the plan's order blocks anything, so a slice that builds on earlier ones takes `--deps blocked-by:<slice>,blocked-by:<slice>`, one for each;
- last, the walk: "Walk the finished journey (step 5 of the shape-feature skill)", blocked the same way by every slice.

Done when the owner's yes is in the notes, every scenario belongs to a slice's ticket, the slices fit the appetite, and `bd blocked` lists the walk and each slice that builds on another.

## 5. Walk the finished journey

An agent that built none of it runs every scenario by hand in the built extension, and measures every target. For what the user sees, it takes the screenshots in light and dark, at the popup's width and at 320 px, and reads in the accessibility tree the name and role of each new control and the text of each announcement. It judges against the frame's outcome and misses, not against the tickets, and sets each number beside step 2's.

A target or an outcome that falls short goes to the owner with three choices: fix it within the appetite, cut it, or accept it. What the owner accepts is written in the epic.

Done when the epic's notes hold the numbers before and after, the screenshots, what the accessibility tree says, and the Release notes line of the Feature as `CONTEXT.md` defines one. Then the epic closes on that proof.
