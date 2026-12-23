# The Welcome by hand

How to check each of the Welcome's twelve acceptance scenarios yourself, in Chrome. Each one also runs as an automated test, named `S1 …` to `S12 …` in `tests/e2e/welcome/scenarios.spec.ts`: `npx playwright test tests/e2e/welcome/scenarios.spec.ts -g "S6 "` replays one. What the automated tests cannot do, a person does here: click the toolbar icon, and close the popup by clicking outside it.

"Open the extension" means click its toolbar icon; "close" means click outside the popup, or close the side panel. "The Welcome" is the full-screen three-step screen; "the Library" is the list of Prompts with the tab bar at the bottom (Library, Categories, Analytics, Settings). A Notification shows at the top for about three seconds, the one that ends the Welcome for six; with the pointer on it, it stays. The failure of the Welcome's add stays until you act.

## A test install

1. In this repository, run `npm run build`. Then copy the build to a folder of its own, the test folder: `rsync -a --delete dist/ ~/mpm-test/`. You load this copy, not `dist/`, so you can change its version, and the next build does not change the installed extension under you.
2. Set the version of the test folder: in `~/mpm-test/manifest.json`, `"version": "2.0.0"`. It is the Release that brings the Welcome, and it has Release notes in `src/whatsNew/releaseNotes.ts`, as 2.0.1 does, so a What's new that must not show could show. A fresh build is at 2.0.1, the version `package.json` and `manifest.json` state, so set 2.0.0 by hand here. The procedures below rely on that registry: notes for 2.0.0 and none for 1.9.1 or 1.9.2. If the Welcome ships under another number, three things change together: the Release notes registry, the version in `package.json` and `manifest.json`, and the versions written in these procedures (here, S5, S7 and the two update cases).
3. Use a Chrome profile of its own (Chrome menu, Profiles, Add), so your own Library is never touched. In it, open `chrome://extensions`, turn on Developer mode (top right), click Load unpacked and choose `~/mpm-test`. This is a first install. Pin the extension (puzzle icon in the toolbar, pin). Leave Developer mode on for as long as you test: turning it off disables an extension loaded unpacked.
4. The toolbar icon opens the side panel: Settings, Appearance, Open in is Side panel by default. To see the popup while the Welcome is not finished, open `chrome-extension://<ID>/src/popup.html` in a tab: it is the popup's page, and `<ID>` is on the extension's card in `chrome://extensions`. Once the Welcome is finished, Settings, Appearance, Open in, Popup makes the icon open the popup.
5. To start again from a first install: on the extension's card, click Remove, then Load unpacked the test folder again. Removing the extension deletes all it stored. Clear All Data does not do that for the Welcome: a Welcome once finished stays finished after it.

## An update by hand

Chrome updates an extension loaded unpacked when its version grows and you click its Reload. It fires the same update event, with the previous version, as an update from the Chrome Web Store.

1. Optional, for new code: copy the new build over the test folder, `rsync -a --delete dist/ ~/mpm-test/`.
2. In `~/mpm-test/manifest.json`, raise `"version"` (for example from `1.9.1` to `1.9.2`).
3. At once, in `chrome://extensions` with Developer mode on, click the circular arrow (Reload) on the extension's card. Do not restart Chrome between steps 2 and 3: the new version must be first seen by that Reload.

The card now shows the new version. What you cannot check this way is the Web Store's own download; the event the extension receives is the same.

## Replay the Welcome (Debug mode)

Debug mode shows the Welcome from step 1 at each opening, then What's new once you finish it, and records nothing about either: not the step reached, not the Welcome finished, not the Last seen Release. The Packs you add do stay in your Library, without duplicates.

1. Start where the Library shows (the Welcome finished). Open the Settings tab, go down to Advanced and turn Debug mode on. You must see under it: "Debug logging is now active. Each time you open the extension, the Welcome shows from its first step, then What's new…". Close the extension.
2. Open the extension: you must see the Welcome at step 1 ("Your best prompts, one tap away", the first of the three dots long, no Back button). Click Next: step 2. Close.
3. Open again: you must see step 1 again, not step 2. Click Skip: step 3 ("Start with a pack"). Click Writing to unselect it. Close.
4. Open a third time: step 1 again. Click Skip: Product and Writing are selected again, as by default; your choice of step 3 was not kept.
5. Click Add 9 prompts. You must see the Library and, at the top, the Notification "9 prompts added · Open your AI chat and type //" (or "Your library is ready · Open your AI chat and type //" if those Prompts were already there). Then What's new rises over the Library: Debug mode shows it after the Welcome. Click Got it.
6. Do step 5 again: open, Skip, Add 9 prompts. You must see "Your library is ready · Open your AI chat and type //", then What's new; Got it. The Library holds as many Prompts as after step 5: none was added twice.
7. Turn Debug mode off. At every opening the Welcome covers the tab bar, so you reach Settings only by finishing the Welcome, then closing What's new. To finish without adding Prompts: Skip, unselect every Pack, click Start empty; What's new rises over the Library with the editor "New prompt" under it; click Got it, then Cancel in the editor. Then Settings, Advanced, Debug mode off.
8. Close and open: you must see what you saw before step 1, the Library, with no Welcome and no What's new. Only the Pack Prompts of step 5 are new in it.

## The twelve scenarios

### S1 I install the extension and open it

Do: make a test install (above). Open the extension (the side panel). Then open the popup's page in a tab (step 4 of "A test install").

You must see, in both: the Welcome at step 1. At the top, the logo and "My Prompt Manager", Skip and a round close button. The title "Your best prompts, one tap away" and under it "Save the prompts you reuse and find them in a second, here or right inside your AI chat.", the first of three dots long, a Next button and no Back button. No tab bar, no Library, no What's new, even after a few seconds.

Automated: `S1 I install the extension and open it: I see the Welcome, step 1`.

### S2 I go to the end choosing Packs

Do: on a first install, open the extension. Click Next, then Next. On step 3, under the Packs, read the row "Type // in the chat on Claude ChatGPT Mistral Gemini Perplexity Copilot", the Platforms as pills. Product and Writing are selected; click Engineering to select it too. The button reads Add 15 prompts: click it.

You must see: the Library with 15 Prompts, those of Product, Engineering and Writing, the filter All selected; at the top, the Notification "15 prompts added" with, on a line of its own under it, "Open your AI chat and type //", whole with its `//`, still there five seconds later (it stays six), with the pointer off it. No What's new. The Categories tab shows Product, Engineering and Writing. Do it again in the side panel made 320px wide (a new profile): the same two lines, neither cut, the Notification under the Library's title, below the close button, which stays whole, and above the search field, which gives way below it; a click on any part of it, the top-left corner included, closes the side panel while the Notification shows.

Automated: `S2 I go to the end choosing Packs: …`, and `the exit Notification shows whole, …` in `tests/e2e/welcome/welcome-exit.spec.ts` (popup 400 x 500, side panel 400 x 600, 360 x 600 and 320 x 500, light and dark), over no control, centered in the popup and in the side panel unless it gives way to the close button, which it never meets under 360px, in the Library's room under its title (My-Prompt-Manager-dmoc). The close button (My-Prompt-Manager-h1dh), in the same file at 320 x 600, 360 x 600 and 400 x 600: `the side panel's close button stays free all along the exit Notification: …` (light and dark) hit tests every pixel of the button's box with `elementFromPoint` on every frame the Notification is in the document, its entrance included, and finds none on the pill and each on the button whenever it is with no Notification, then shows the Notification of a copy, which keeps 8px or more from the button too, centered unless it gives way (My-Prompt-Manager-dclj), and under 360px is below it, in the Library's room (My-Prompt-Manager-dmoc), one line high from 360px and more at 320px (47.7px: the message, then the sub), its sub on a line of its own under the message, whole, and the text of both inside the pill (My-Prompt-Manager-2dqm); `a click anywhere on the side panel's close button …` clicks its corners, the middle of its edges and its centre while the Notification shows (`window.close()` noted, not run), finds each click on the button and the pill never hovered, then clicks the top-left corner for real and the side panel closes; `the editor opened while the exit Notification shows: …` (light and dark) opens the editor with New while it shows and hit tests every pixel of the editor's Cancel and Save the same way, every frame: none on the pill, the Notification gone in the commit that puts the editor in, long before its 6 s, each pixel on its button (or, at its rounded corners, on the editor's bar) once the editor rests, and a click on Cancel where the pill used to lie closes the editor. The unit tests `the exit Notification as the editor opens` in `src/components/__tests__/App.welcomeExit.test.tsx` hold the rest: it leaves on New and on Edit in the side panel, stays in the popup, and any other Notification stays. Its time, `the exit Notification stays 6 s: …` in the same file (popup 400 x 500, side panel 320 x 600, light and dark): first drawn within 1 s of the click and still drawn 5.5 s after it, without a break in between (visible, opaque and within the viewport, read on every frame, not only in the page), and removed by 7 s, by the page's own clock, and off the first card, whose Copy has the keyboard, in every frame it shows; screenshots at rest and at 5.5 s, with the measures, in `WELCOME_EXIT_SCREENSHOTS`.

### S3 I go to the end choosing no Pack

Do: on a first install, open the extension. Click Next, then Next. On step 3, click Product and Writing to unselect them. The button reads Start empty: click it.

You must see: the empty Library ("Your library is empty"), then, a quarter of a second later, the editor "New prompt" with the cursor in its title. No Prompt added, no What's new.

Automated: `S3 I go to the end choosing no Pack: …`.

### S4 I close and reopen the extension after finishing

Do: finish the Welcome as in S2, or as in S3 and click Cancel in the editor. Close the extension and open it again. Quit Chrome, start it again and open the extension once more.

You must see, each time: the Library as you left it. No Welcome, no What's new.

Automated: `S4 I close and reopen the extension after finishing: …`.

### S5 I restart Chrome, then update the extension

Do: make a test install at version `1.9.1` instead of `2.0.0` (step 2 of "A test install"). Open it, click Skip, then Add 9 prompts. Quit Chrome and start it again; open the extension. Update by hand to `1.9.2` and open it. Then update by hand to `2.0.0` and open it. Click Got it, close, open again.

You must see:
- after the restart: the Library of 9 Prompts, no Welcome, no What's new;
- after the update to 1.9.2, a Release without Release notes: the Library alone;
- after the update to 2.0.0, which has Release notes: What's new over the Library, its pill reading "New in 2.0.0", and no Welcome;
- after Got it, and at the next opening: the Library alone.

Automated: `S5 I restart Chrome, then update the extension: …`.

### S6 I close the popup at step 2, then reopen it

Do: on a first install, open the extension and click Next: step 2 ("Add Variables, fill them in later"). Close the extension (click outside the popup, or close the side panel). Open it again. Then click Back, Next, and close with the Welcome's own round close button (top right). Open it again.

You must see, each time you open it: the Welcome at step 2, the second dot long, with a Back button. The other surface (popup's page or side panel) opens at step 2 too.

Close at any speed a person can. The click only requests the Welcome lock; the step is written once the lock is granted and the record read, in the page 3 to 25 ms after the click, by the machine's load. Seen from the service worker, over 570 runs logged in earlier sessions (57 series of ten), the medians were 14 to 31 ms; 564 runs took 44 ms or less, five 55 to 72 ms, and one 142 ms, during a full e2e run on 2 workers, where it failed the every-run bound. `tests/e2e/welcome/welcome-frame.spec.ts` asserts a median under 50 ms and every run under 100 ms, and that a popup closed 100 ms after the click opens again at step 2; rerun it alone, and give the `uptime` load, before reading a run over 100 ms as a regression. A popup closed before the step of this Next is written loses that write and resumes one step earlier, at step 1 here; the Welcome itself is never lost (decision D24 of the epic My-Prompt-Manager-ojz). Another action whose write is lost resumes on what the last write that landed recorded: one step later after Back, the step moved from after Skip or a dot, the same step with the selection from before after a Pack toggle (`src/components/__tests__/App.launch.test.tsx`, "a write of the Welcome lost to a popup closed early").

Automated: `S6 I close the popup at step 2, then reopen it: …`.

### S7 I start from an earlier Release with Prompts, and update

Do: build Release 1.9.0, which has no Welcome, in a checkout of its own: `git worktree add ../mpm-1.9.0 v1.9.0`, then `npm ci && npm run build` in `../mpm-1.9.0`, and `rsync -a --delete ../mpm-1.9.0/dist/ ~/mpm-test/`. Load it unpacked in a new test profile, not the profile of the earlier scenarios, whose store already holds this Release's records. Add two Prompts of your own. Then copy the current build over the test folder, set its version to `2.0.0` and click Reload (an update by hand). Open the extension; click Got it. Open again. Delete both Prompts, close, open again. When you are done with Release 1.9.0, remove its checkout: `git worktree remove ../mpm-1.9.0`.

You must see: after the update, What's new over your Library with your two Prompts, never the Welcome; after Got it and at the next opening, your Library alone; with both Prompts deleted, the empty Library, still no Welcome.

Automated: `S7 I start from an earlier Release with Prompts, and update: …`.

### S8 I turn Debug mode on and open the extension three times

Do: steps 1 to 4 of "Replay the Welcome".

You must see: the Welcome at step 1 at each of the three openings, whatever step you had reached before, and the default Packs selected on step 3.

Automated: `S8 I turn Debug mode on and open the extension three times: …`.

### S9 In Debug mode, I finish the Welcome with the same Packs twice

Do: steps 5 and 6 of "Replay the Welcome". Then open the Categories tab.

You must see: the first time "9 prompts added · Open your AI chat and type //" (or "Your library is ready" if they were there already), the second time "Your library is ready · Open your AI chat and type //"; the same number of Prompts after both; no Prompt twice; Product and Writing once each in the Categories tab. What's new after each finish.

Automated: `S9 In Debug mode, I finish the Welcome with the same Packs twice: …`.

### S10 I turn Debug mode off

Do: before turning Debug mode on, open the extension and note what you see: the Library, its Prompts, its Categories, the Settings. Then run "Replay the Welcome" to the end (step 8).

You must see: the same opening as before, the Library with no Welcome and no What's new, the same Settings. The only change is the Pack Prompts you added in Debug mode (the epic's decision Q1: Packs added in Debug mode stay). In storage, which nothing on screen shows, the Debug mode switch leaves its Site settings key, `promptLibrarySettings`, written with its defaults where it had none: the epic counts that as the state from before.

Automated: `S10 I turn Debug mode off: …`.

### S11 I time the whole journey reading each screen

Do: on a first install, start a stopwatch as you click the toolbar icon. Read every word of step 1, click Next. Read step 2 and watch the name type itself into the Variable until it stops (twice, within 5 seconds), click Next. Read step 3, click Add 9 prompts. Stop when the Library shows with its Notification, once you have read it.

You must see: under 45 seconds.

Automated: `S11 I time the whole journey reading each screen: under 45s` (a reading model at 238 words a minute plus the measured machine time).

### S12 I leave the Welcome with a Pack and copy a Prompt

Do: on a first install, start a stopwatch as you click the toolbar icon. Click Skip, then Add 9 prompts. Click the copy button (two squares) of the first Prompt card. Stop the stopwatch. Paste into any text field, for example a chat on claude.ai.

You must see: two clicks from the opening to a Library with Prompts (Skip, Add 9 prompts), one click from there to the copy; the pasted text is that Prompt's whole text, as shown in the card; under 60 seconds.

Automated: `S12 I leave the Welcome with a Pack and copy a Prompt: …`.

## Two update cases beyond the twelve

### A Welcome left pending through an update

Do: make a test install at version `1.9.1` (step 2 of "A test install"). Open the extension; click Next (step 2, "Add Variables, fill them in later"); close. Update by hand to `2.0.0` (copy the build over the test folder again, set the version, Reload). Open the extension; click Next. Click Add 9 prompts. Close; open the side panel, then the popup's page.

You must see: at the first opening, the Welcome at step 1 and no What's new; after the update, the Welcome at step 2, alone, no What's new, though 2.0.0 has Release notes; step 3 with no What's new; after Add 9 prompts, the Library of 9 with "9 prompts added", and no What's new in that opening; at the next openings, the Library alone.

Automated: `Pending through an update: the Welcome resumes, What's new never follows`.

### S7 with no Prompt

Do: as in S7, build Release 1.9.0 and load it unpacked in a new test profile. Open it once and add no Prompt. Copy the current build over the test folder, set its version to `2.0.0` and click Reload. Open the extension; click Got it. Open the side panel, then the popup's page.

You must see: after the update, What's new of 2.0.0 over the empty Library, never the Welcome; after Got it, "Your library is empty"; at the next openings, the empty Library alone.

Automated: `S7 I start from an earlier Release with no Prompt, and update: I see my empty Library, never the Welcome`.

## A chat open before the install

The Welcome tells a new user to type `//` in their AI chat; a chat they had open while installing must answer it too.

Do: in a new Chrome profile, open https://claude.ai (or another Platform) in a tab and sign in. In another tab, make a test install (above): Load unpacked the test folder. Open the extension and leave the Welcome with Skip, then Add 9 prompts. Go back to the chat tab, without reloading it, and type `//` in its message field.

You must see: the Prompts button beside the field, and `//` opens the Prompt selector with the Prompts of the Packs. No reload needed.

Automated: `AC5: a Platform tab open before the install gets the content script at the install: …` in `tests/e2e/welcome/chat-open-before-install.spec.ts`, on the Claude stand-in.

## Two checks of My-Prompt-Manager-ojz.20

### A refused add, then Try again

Do: on a first install, open the extension; click Next, then Next. On chrome://extensions, click "service worker" under the extension and, in its console, fill the store: `const q = chrome.storage.local.QUOTA_BYTES; const used = await chrome.storage.local.getBytesInUse(); await chrome.storage.local.set({ filler: 'x'.repeat(Math.floor(q * 0.985) - used - 8) })`. Click Add 9 prompts. Wait 10 seconds without touching anything. In the console, `await chrome.storage.local.remove('filler')`; click Try again. Do it again in a side panel made 320px wide.

You must see: "Couldn't add the prompts" whole at the top, with Try again, never over the close button (in the 320px side panel, on two lines); the keyboard still on Add 9 prompts; after 10 seconds, still there; after Try again, the Library of 9 with "9 prompts added", once each.

Automated: `tests/e2e/welcome/welcome-add-failure.spec.ts`, and `a refused add, then Try again in the failure Notification…` in `scenarios.spec.ts`.

### The motion stops by itself

Do: on a first install, open the extension and watch step 1 for 5 seconds. Click Next and watch step 2 for 5 seconds. Then turn on Reduce motion (macOS: System Settings, Accessibility, Display) and replay the Welcome (Debug mode).

You must see: step 1's three cards float once and stand still before 5 seconds; on step 2, the name types itself twice, then stays whole with a caret that no longer blinks, before 5 seconds. Under Reduce motion, nothing moves: the cards stand still, and the whole name shows at once with no caret.

Automated: `tests/e2e/welcome/welcome-motion.spec.ts`.

## Known case: Debug mode set by hand

Debug mode turned on by writing it into the extension's storage from DevTools, not through Settings, on a profile whose Welcome is still pending over an empty Library: finishing the Welcome with Packs adds them, and after Debug mode is off that profile has Prompts and a pending Welcome, which counts as finished. You see the Library, not the Welcome. It cannot happen through the interface, where Settings is behind the Welcome until the Welcome is finished; the epic accepts it (decision of 2026-11-18, My-Prompt-Manager-ojz).
