# Element Picker Implementation

The Element picker lets the user click the element of a page where the Prompts button goes: on a Custom site, and on a Platform whose Toolbar the chain no longer finds ("Place the icon"). Its safeguards against sensitive fields are in [ELEMENT_PICKER_SECURITY.md](./ELEMENT_PICKER_SECURITY.md).

## Problem solved

Chrome closes the action popup when it loses focus, so the popup cannot stay open while the user clicks in the page. In popup mode the picker therefore runs from a separate window, which stays open. The side panel stays open on its own.

## How a pick starts

`startElementPicker` in `src/hooks/usePickerWindow.ts` stops on a page Chrome keeps extensions out of (any page but http and https, and the Chrome Web Store), asking Chrome nothing, and says so (My-Prompt-Manager-ovxt). Elsewhere it first asks for the host permission when the tab needs it (see [PROGRAMMATIC_INJECTION.md](./PROGRAMMATIC_INJECTION.md)), then:

- **In the side panel**: sends `START_ELEMENT_PICKER` for the active tab, with `pickId`, a name it gives this pick (`crypto.randomUUID()`), as the picker window does.
- **In the action popup**: sends `OPEN_PICKER_WINDOW` and closes itself. The service worker opens `src/popup.html` in a window of type `popup` (400 x 600, at 100, 100), with the URL parameters `picker=true`, `originalTabId`, `originalUrl` and `originalHostname`. The window opens on Settings (`src/App.tsx`, which skips the launch screen there). It does not start the picker: the user opens the form again and clicks Pick Element, and the window then sends `START_ELEMENT_PICKER` for `originalTabId`.
- **From "Place the icon"** (`src/hooks/useIconPlacementRepairs.ts`): sends `START_ELEMENT_PICKER` with the Platform's tab and a `repairHostname`, then closes the action popup.

"Add a custom site", in the "AI sites" group of `src/components/settings/SiteIntegrationSection.tsx`, is disabled on a site already integrated, except in the picker window. There, Manual Configuration opens `src/components/settings/AddCustomSiteForm.tsx` with the original tab's URL and a name filled in, once, as the form opens: an address the user empties stays empty (My-Prompt-Manager-nzbl). The form's Custom Positioning card holds the Pick Element button, and a site saved with a selector gets the positioning mode `custom`.

## Key components

### Background script (`src/background/background.ts`)

- Manages picker sessions and window tracking: a session is kept in `chrome.storage.session` under `pickerSession:<tabId>`, and the picker window and its tab under `pickerWindow`, so a pick, and the picker window closing, survive the service worker stopping while the user hovers the page. A session is stored only once the picker is active in its tab, so a start that fails stores none; its changes run one after the other, a pick takes it in one step, the session of the start its `ELEMENT_SELECTED` names alone, and a stop removes only the sessions it saw. A stop also marks the starts still in flight (for the picker window closing, those in flight once it has read that the window closed was the picker window): each stores no session, and one that already sent its activation ends its picker, so a picker window closed before the page answered leaves no picker active. Of two starts on one tab, the session stored is the one of the last activation sent that the page answered, the one the page holds, whatever the order the answers come back in. Each start names its activation with its attempt, and the service worker's deactivations name the one they end: the page holds one picker per tab, so a deactivation sent for an earlier start leaves the picker of a later one active. It is forgotten when the page unloads (the content script sends `PICKER_CANCELLED` on `pagehide`, as it does on Escape; naming the start whose picker it cancels; it stops the starts still in flight in that tab, each ending its own picker, and ends that start's session or one of an activation sent no later than the latest of those it stopped, never one a later start stored in the tab since), and when the tab closes, as for a cancel naming no start: its session goes, and the starts still in flight there are stopped, so one whose activation's answer comes back after the close stores no session for the closed tab.
- Injects the content script into a tab that has none before it activates the picker.
- Brokers the messages between the extension pages and the content script, opens the picker window and focuses it again after a pick.

### Element picker module (`src/content/modules/element-picker.ts`)

- Highlights the element under the pointer: purple when it can be picked, red when it is blocked.
- Shows the hovered element's information in a box.
- On a click, builds the element's fingerprint (`src/content/utils/element-fingerprint.ts`), the identifier the content script places the button by, and a CSS selector as its fallback. The selector is the element's ID; else `tag[data-x="<value>"]` for its first `data-*` attribute whose name does not look sensitive, if that selector is unique (the later ones are not tried); else its first two simple class names, if they are unique; else a path of up to five levels with `:nth-of-type`.
- Sends `ELEMENT_SELECTED` with the fingerprint, the selector, the element type, the element information and the hostname, naming the start whose picker it comes from (`attempt`, from its activation, as `PICKER_CANCELLED` does), then deactivates.

### Settings (`src/hooks/usePickerWindow.ts`)

Reads the picker mode and the original tab from the URL parameters, starts the pick as above, and listens for `ELEMENT_PICKER_RESULT` to fill in the form's selector and fingerprint, with the hostname of the page picked on (`pickedHostname`), from the result of the pick it named alone: the service worker names each result by the `pickId` of the session it took, never one the page sends, so the element of another pick, of the surface that replaced its pick on its tab say, leaves the form and a pick it started since alone; and for `ELEMENT_PICKER_CANCELLED`: the end of the pick it named (`pickId`), cancelled on the page or with its tab closed, ends "Picking...", Pick Element free again with no error, the element picked before kept; the end of another pick, of another tab or of an earlier start on the same tab, changes nothing (My-Prompt-Manager-nzbl). The picker runs on the active tab, or the picker window's original tab, while the form's address is a field of its own: Add Site refuses a pick whose page's hostname is not the address's, before Chrome is asked, and saves nothing (My-Prompt-Manager-79c8, Loading State in [DESIGN_GUIDELINES.md](./DESIGN_GUIDELINES.md)).

## Message flow

```
Pick Element in the form
→ side panel: START_ELEMENT_PICKER { tabId, pickId }
  action popup: OPEN_PICKER_WINDOW, the window opens, Pick Element in it, START_ELEMENT_PICKER { tabId, pickId }
→ service worker: injects the content script if needed, sends ACTIVATE_ELEMENT_PICKER { source: 'background', attempt }
→ the user clicks an element
→ content script: ELEMENT_SELECTED { selector, ... }, attempt
→ service worker: ELEMENT_PICKER_RESULT { selector, ..., pickId } to every extension page, then focuses the picker window
  (for "Place the icon": stores the pick as the Platform's override, and sends no result)
→ the form fills in its selector
```

The element goes to the pick of the start it names, never to another's (My-Prompt-Manager-nzbl). A second start's picker is the page's as its activation arrives, before the service worker has the answer and stores its session over the first pick's: an element that names a start still in flight waits for that start to end. One that names no start, or a start whose session the tab does not hold (replaced since, or ended), is refused, "No active picker session", and sends no result.

Escape and `pagehide` send `PICKER_CANCELLED`; the service worker ends a picker with `DEACTIVATE_ELEMENT_PICKER`. Each pick a cancel ends in its tab, the tab's picker session or a start still in flight there whose attempt it names, is told to every extension page as `ELEMENT_PICKER_CANCELLED { tabId, pickId }` (`endPicksInTab`), `pickId` being the name the page that asked gave it in `START_ELEMENT_PICKER`, so the side panel or the picker window still on "Picking..." for that pick stops, and a page picking under another name, on the same tab too, goes on: a late cancel of an earlier start leaves a later start's pick alone. The tab closing ends its picks in the same way (`forgetPickerSession`), the session's and every start's in flight there, as its page may send no cancel, or one handled after the close; the session is removed in one step with the cancels, and a start is stopped once, so each pick is told once, whichever comes first. The tab holds one picker: a start that stores its session tells the pick of the session it replaces, if another pick's, and a start whose activation a later one followed, which stores none, tells its own pick, so a side panel then a picker window picking on one tab leaves neither on "Picking...". A start that names no pick, as "Place the icon"'s, which nothing waits on, or names it by anything but a string of 1 to 100 characters, is told of by none. The notice holds those two ids and nothing of the page. It is sent as `ELEMENT_PICKER_RESULT` is (`tellExtensionPages`): not waited for, no error when no extension page is open to receive it, any other failure logged as a warning. The cancel of a stale attempt, which ends nothing, sends nothing (My-Prompt-Manager-nzbl).

A start its own cancel stops, one naming its attempt or naming none (its tab closing too), answers success, not "The element picker was stopped": the user ended the pick on the page, Escape pressed before the start had its answer or the page left, and `ELEMENT_PICKER_CANCELLED` already tells the page that asked, so the form shows no failure for the user's own stop, and "Place the icon" no "Could not open the element picker". So does one whose activation then fails, the page gone. A start a cancel of another attempt stops, a late one of an earlier picker, still answers "The element picker was stopped", with no notice: it opened no picker, and "Place the icon" says so rather than close the popup on nothing. So does a start stopped as the picker window closes (`STOP_ELEMENT_PICKER`).

A pick ends with the form that started it (`endPick` of `usePickerWindow`): as the form is given up, with Cancel, the "Add a custom site" row, the site added or an export whose code takes its place (`resetPickerState`), and as Settings is left for another Section, the hook unmounted. A pick that has ended already, its element clicked say, sends nothing. The message is `STOP_ELEMENT_PICKER { pickId }`, which ends the pick of that name alone (`handleEndPick`), closing its picker on the page. A start that has sent no activation sends none, one past that ends first, and one still asking Chrome for the site starts nothing once Chrome has answered. A form opened again starts afresh, its own pick left alone (My-Prompt-Manager-nzbl).

## Testing by hand

1. Run `npm run build` and load `dist/` unpacked in `chrome://extensions`.
2. Open a site that is not a Platform. On a Platform, "Add a custom site" is disabled ("Current site (claude.ai) is already integrated").
3. Open the extension, then Settings, "AI sites", "Add a custom site", Manual Configuration.
4. In Custom Positioning, click Pick Element. In the action popup, a window opens and the popup closes: open the form again in that window and click Pick Element there.
5. Click an element of the page: the selector shows in the form, and the window stays open.

Automated: `src/content/modules/__tests__/element-picker.test.ts`, `src/background/__tests__/background.placement.test.ts` (the `ELEMENT_PICKER_CANCELLED` a cancel sends, or not, in "a pick cancelled on its page, told to the extension pages", and for each pick of overlapping starts on one tab in "a pick cancelled in one tab"; the one a tab closing sends, before or after its page's cancel, a start activating there included, in "a pick whose tab closes, told to the extension pages"; with no extension page open, neither it nor `ELEMENT_PICKER_RESULT`, in "the element picked, sent to the extension pages", leaves a rejection unhandled), and on the built extension `tests/e2e/content/element-picker.spec.ts` and `tests/e2e/theme/custom-site-pick-cancelled.spec.ts` (Escape on the page ends "Picking..." in a side panel 320 px wide and in the picker window, light and dark, the fields typed kept; Cancel and Settings left each end the pick on the page; a Space held on Cancel while the picker starts closes nothing).
