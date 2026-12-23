# Privacy Policy for My Prompt Manager

**Effective Date:** 24/08/2025  
**Last Updated:** 23/12/2026

This policy describes My Prompt Manager 2.0.0 and 2.0.1: what the extension stores, where, for how long, and what can leave your device. Every statement in it can be checked in the source code (see [Check it yourself](#check-it-yourself)).

## In short

- **No account, no server.** My Prompt Manager has no sign-in and no server of its own. It sends nothing to the developer or to anyone else: no telemetry, no analytics service, no crash reports, no ads.
- **Everything stays on your device.** What the extension keeps is in Chrome's storage and in its pages' own storage, on your computer, which Chrome does not sync, but for a short log that the Element picker leaves in the page you use it on, where that site can read it (see [The page's own session storage](#the-pages-own-session-storage)).
- **Analytics is local.** The Analytics section counts your insertions on your device, from a usage history kept in that same local storage. Nothing about your use is sent anywhere.
- **You decide what leaves.** The extension itself sends nothing. A Prompt you insert in a chat goes to that site, as anything you type there does. What the extension shows inside a site's page, such as the titles and Categories of your Prompts in the Prompt selector, can be read by that site's own scripts (see [The chat sites](#the-chat-sites)). A Share code, a configuration code or a Backup file leaves your device only where you put it.

## What the extension stores on your device

### Chrome's local storage

The extension keeps its data in `chrome.storage.local`, on your computer, until you delete it or uninstall the extension; from the version after 2.0.1, all but a copy of your theme, which its own pages keep beside it (see Your preferences below). It never uses `chrome.storage.sync`, so Chrome Sync does not copy any of it to your Google account or your other devices.

- **Your Library:** each Prompt's title, content and Category, when it was created and last changed, whether it is pinned, how many times you inserted it and when you last did; your Categories, with their names and colors.
- **Your preferences:** the theme, the sort order, whether the extension opens in the side panel or as a popup, and whether Notifications show. From the version after 2.0.1, the extension's own pages (the popup, the side panel and the Analytics page) also keep a copy of the theme, and nothing else, in their own storage on your computer (their `localStorage`, which Chrome does not sync either), so that they open in your theme at once, before `chrome.storage.local` has answered. The copy follows each theme you choose or the extension reads. After Clear All Data it turns to System, the default, as soon as a page of the extension sees the change: at once in a page open then, otherwise at that page's next opening.
- **Site settings:** which Platforms you turned on or off, the Custom sites you added (address, name, on or off, when you added it, and where the Prompts button goes on each, with the Element picker's description of the element: see [Element picker](#element-picker)), and the Debug mode switch.
- **The sites you allowed:** the addresses of the sites you gave the extension access to.
- **The Prompts button's placement on the Platforms:** for a Platform where the button could not find its usual place in the chat box, a note of it, and, if you then showed the button where to go with the Element picker, that element's description.
- **Your usage history:** see [Usage history and Analytics](#usage-history-and-analytics).
- **What's new and the Welcome:** the Release you installed, the last Release whose What's new you closed, and where you are in the Welcome (its step and the Packs you selected) or that you finished it.

### Chrome's session storage

Short-lived state is kept in `chrome.storage.session`, which Chrome empties when it closes: where the Prompts button was placed in each open tab of a Platform, the progress of the Element picker (the tab and window it works in), and a Review on its way from the full-page Analytics view to the side panel (which Prompts to review).

### The page's own session storage

While you use the Element picker on a site, it keeps a log of its last 50 picks and warnings in that page's `sessionStorage`. Each entry holds the element's selector, the site's address and the page's address, and the time; a warning's entry also holds the warning box's whole text (see [Element picker](#element-picker)), and a pick's entry the element's tag, whether the page looked sensitive to the picker, whether the element has an `id` that the description keeps, and a rating, high, medium or low, worked out from which of `id`, `data-testid`, `data-id`, `name`, `aria-label`, `type` and `role` the element has, and whether it has text. That storage belongs to the site: the site's own scripts can read it, and the browser empties it when the tab closes. Apart from the page's own addresses and elements, which the site already knows, it tells the site's scripts that you used the Element picker there, when, on which element, and what the picker concluded about that element and the page.

## Usage history and Analytics

Each time you insert a Prompt into a chat, the extension adds one entry to its usage history: the Prompt's ID (not its text), its Category, the Platform it went into (or the address of the Custom site), and the time. It also adds one to the Prompt's use count and updates its last use. The usage history is stored in `chrome.storage.local` like the rest, and only the Analytics section reads it.

Analytics counts only the entries of the last 30 days. It is computed on your device; no analytics service is involved and nothing is sent anywhere.

### How long the usage history is kept

Up to 2.0.0, entries older than 30 days stay in storage until an insertion made while the history holds 9,000 entries or more removes them; older entries then pile up again until the history holds 9,000 once more. From 2.0.1, entries older than 30 days are removed at each insertion, at each Chrome start and on each update; between those moments an entry can stay past 30 days. The history never holds more than 10,000 entries: when it would, the oldest go first. Deleting a Prompt does not remove its entries. **Clear history** in Analytics removes the whole history at once, older entries included, but Analytics offers it only while the last 30 days have entries; **Clear All Data** in Settings, which deletes your Library too, always removes it.

## Element picker

The Element picker lets you show where the Prompts button goes: on a Custom site, or on a Platform where the button could not find its usual place. When you click an element, the extension's script in that page describes the element so that the button can find it again, and passes the description to the rest of the extension, inside Chrome. The description holds:

- the element's tag, type and role, its identifiers and labels (`id`, `name`, `data-testid`, `data-id`, `aria-label`, `placeholder`), up to 10 of its other attributes (`data-`, `aria-` and a few framework ones) with their whole values, up to 5 of its class names, the tag, `id` and `data-testid` of the element that holds it, its position among its siblings, and a CSS selector that points to it;
- the full address of the page you picked on, including any part after `?` or `#`;
- when the element's text is under 200 characters, its first 50 characters. If you pick the chat box, or the box around it, while it holds a draft, these can be the first 50 characters of your draft. To keep a draft out of it, pick while the chat box is empty. A page that copies your draft into one of the chat box's attributes puts it in the description whole, in those attributes and in the CSS selector; picking while the chat box is empty keeps it out there too.

Values that look sensitive (containing words such as password, token, key, account, session or card) are left out of those identifiers, of the other attributes kept and of the text. The CSS selector is not filtered by value: it can hold the element's `id`, or the value of one of its `data-` attributes, even one that contains session, auth, api, csrf or nonce. An element whose attributes contain password, token, key, account, card or a few other such words cannot be picked at all, nor can a field whose type marks it as a password, e-mail or phone field, or whose `autocomplete` marks it as a password, payment or one-time-code field. A phone or e-mail field that the page marks only by its label, its name or its `autocomplete` can be picked: its description then keeps that label and name, not what you typed in it. When you click on a site whose address matches a short list of patterns (addresses containing .bank, .gov, .tax, medical, healthcare or insurance, and those of some banks, brokers, crypto exchanges and payment services), the picker turns itself off instead of describing the element; the list does not recognize every such site. The picker shows a warning in a box in the middle of the page for 3 seconds, with Debug mode on or off, each time it refuses an element you click, turns itself off instead of describing one on a site of that list, or describes one on a page served over `https` whose address contains login, signin, checkout, payment, account, profile, banking or financial. The warning box holds a fixed message of the extension's code and, when the picker refuses an element, the reason: a fixed phrase, followed in some cases by one of the selectors on the extension's own list (such as `input[type="password"]`) or by the name of one of the element's attributes, never by that attribute's value. While the picker runs, with Debug mode on or off, it also draws in the page a highlight over the element under your pointer (or under a pointer move that the page's own script makes), purple, or red when the picker would refuse that element, and an information box at the bottom right that shows, for that element, its tag, its whole `id` and all its class names, when it has them, the CSS selector the picker makes for it and, when the picker would refuse it, the reason, as in the warning box. That selector can hold the element's `id` or the value of one of its `data-` attributes, as above, even for an element the picker would refuse. The site's scripts can read the highlight and both boxes, as they can read anything in the page. Apart from the extension's own text and styles, these hold nothing the page does not have already, but they tell the site's scripts that you are using the Element picker, which element is under your pointer, and whether the picker would refuse it or finds the page sensitive.

The description is stored in `chrome.storage.local`: with the Custom site in the Site settings, or with the Platform's placement. It stays on your device, with one exception that you control: a Custom site's configuration code (see [Share codes, configuration codes and Backup files](#share-codes-configuration-codes-and-backup-files)) contains it whole, so whoever has the code can read that page address and that text.

## What the extension reads on a site

The extension has access to the seven Platforms listed under [Permissions](#permissions), and works on five of them: Microsoft Copilot is not supported in this version (see the host permissions there). It also works on the sites you add and allow. On any page that opens at Copilot's two addresses, its script still loads and looks for a chat box, as on the other Platforms. On each of these sites, while the site is turned on in Settings:

- it reads the page's structure to find the chat box and its toolbar, and places the Prompts button there;
- of what you write, it reads only the chat box: the text just before your cursor, to notice `//`, and the text in the box around an Insertion, to check that the Prompt went in and to put the earlier text back if you click Undo. It keeps this in memory, never stores it, and never sends it;
- when you use the Element picker, it describes the element you click, as above. While the picker is on, it also reads each element your pointer passes over, to tell whether that element can be picked, to draw the highlight over it and to fill the information box: its tag, the name and value of each of its attributes (one can hold your draft, if the page copies it there), its position and size, and the tag, some attributes and the place among their siblings of the elements that hold it. Pointing alone stores and sends none of this: what the picker reads stays in memory, apart from what the highlight and the information box show (see [Element picker](#element-picker)), until a click reaches the page. The picker takes any such click as a click on the element under the last pointer move that reached the page, whatever made the click or the move: your mouse, a key that activates a focused button or link, or the page's own script, which can so make the picker take an element your pointer was never on.

The extension's script does not run on sites you have not allowed. On a site you turned off, it uses nothing of the page until you turn the site on or start the Element picker there; as on any site it runs on, it still writes its errors, and in Debug mode its messages, to the browser's console with the page's address (see [Chrome Web Store User Data Policy: Limited Use](#chrome-web-store-user-data-policy-limited-use)). From the version after 2.0.1, it does not listen there to the focus, the keys or the text you type, and does not follow the page's address; turning a site off with its page open takes these listeners away, and the script forgets the elements of the page that took the focus. Up to 2.0.1, it notes in memory each element of the page that takes the focus, and keeps the page's address, without using either. A tab left open while the extension updates from 2.0.1 or earlier keeps that version's script, with these listeners, until you reload the tab. The extension never reads Chrome's own history of the pages you visited (it has no `history` permission). It does read the addresses of your tabs, and the title of the tab you are on, for the uses that `tabs` lists under [Permissions](#permissions); on the sites it works on, its script also reads the address of its page, to notice when the page changes. The addresses it keeps are those listed under [What the extension stores on your device](#what-the-extension-stores-on-your-device), [Usage history and Analytics](#usage-history-and-analytics) and [Element picker](#element-picker).

## What leaves your device

### Network

The extension makes no network request of its own. The only requests in its code read files from its own package (its content script and a font). There is no account, no server, no remote code: every script is in the package, and the extension's pages may run only the package's own scripts (`script-src 'self'`). The help links in Settings (the GitHub repository, its issues and its documentation) open GitHub in a new tab when you click them.

### The chat sites

When you insert a Prompt, it goes into the site's chat box as if you had typed it. From there, the site handles it as it handles anything you type in its chat box, under its own privacy policy. The Prompts button, the Prompt selector, the confirmation of an Insertion and, while you use the Element picker, its highlight, information box and warning box (see [Element picker](#element-picker)) are drawn inside the site's page, so the site's own scripts can read what they show, as they can read anything in that page: while the Prompt selector is open, the titles and Categories of the Prompts it lists and what you type in its search field, and, while you fill in a Prompt's Variables, that Prompt's whole text. In Debug mode, which is off by default, the extension also shows each message it writes to the browser's console as a warning or an error in a box at the top right of the page for 5 seconds, and the site's scripts can read those boxes too. A box holds "Warning:" or "Error:" and a fixed message of the extension's code, such as "Failed to inject icon". Some messages add the name of the Platform as the code writes it (such as `claude` or `Gemini`), or the name of a part of the extension's code. One, shown when a CSS selector the extension uses to find the chat box is not valid, adds that selector: one of the Platform's own, or, on a Custom site, that site's selector, made by the Element picker, on the page you picked on, or brought by its configuration code. That selector can hold whatever that page wrote into the `id` or a `data-` attribute of the element picked, including the text of the chat box, your draft or a Prompt you inserted, if the page copied it there (see [Element picker](#element-picker)). Otherwise, a box never holds the text of a Prompt, of the chat box or of the page, the page's address, an error's details or your user agent. The boxes are drawn in the page, where you see a problem as it happens: apart from that selector, they hold none of your Prompts or of what you type, and, from 2.0.1, only you turn Debug mode on, with its switch in Settings, Advanced. Up to 2.0.0, a site can turn Debug mode on as well (see [Chrome Web Store User Data Policy: Limited Use](#chrome-web-store-user-data-policy-limited-use)), and so make these boxes appear in its own page. From 2.0.1, turning the switch off stops them: the extension draws no new one, and one already shown goes after 5 seconds. The Element picker's information box and warning box are not among these boxes: they appear with Debug mode on or off (see [Element picker](#element-picker)).

### Any site you visit

Any website can tell that My Prompt Manager is installed: so that its script can load on the Platforms and on the sites you add, the extension lets every page load some of its files (the parts of that script and its font), and a page can ask Chrome for one of them to see whether it is there. Those files are the extension's own code and font: they hold nothing about you.

### Share codes, configuration codes and Backup files

These are made only when you ask for one, and they leave your device only through you.

- **Share code:** made when you click Share on a Prompt, and copied to your clipboard. It holds the Prompt's title, content and Category name, compressed into text but not encrypted: whoever has the code can read the Prompt.
- **Configuration code:** made when you click Export on a Custom site, and copied to your clipboard (or shown in a field for you to copy, when Chrome blocks the clipboard). It holds the site's address and name and where the Prompts button goes, including the Element picker's description of the element (the page address, up to 50 characters of the element's text, and its attributes, as above). It is compressed, not encrypted.
- **Backup file:** made when you click Export in Settings, and saved as a file on your computer: where you choose, or in your downloads. It holds your Prompts (with their use counts and dates) and your Categories, in JSON. It does not hold the usage history, your preferences, the Site settings or the Custom sites. A Backup is restored only from a file you pick.

The extension writes to your clipboard only when you click Copy, Share or Export, and never reads your clipboard: you paste a code into its field yourself.

## Chrome Web Store User Data Policy: Limited Use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

My Prompt Manager applies these requirements to all the data it handles, whether it comes from Chrome's extension APIs, from the pages it works on or from you. For this extension, their four elements mean:

- **Allowed use.** The extension uses the data it reads and the data it keeps only to provide its single purpose, which is keeping your Library of Prompts and inserting them into the chat box of AI chat sites and of the sites you add, including the related operational purpose of letting you see, in your browser's console and, in Debug mode, in the page, what went wrong when it fails.
  - It reads the addresses of your tabs, through the `tabs` permission: each time a tab loads a page, to decide whether to add the extension's script to it, and for the other uses that `tabs` lists under [Permissions](#permissions), such as sending a change of theme to the tabs that show a Platform or a site you added. To offer the site you are on when you add one, it also reads the title of the tab you are on. From the version after 2.0.1, while Settings is open in the side panel, it reads the address and title again each time you go to another tab or page, or the page changes its title.
  - It reads the structure of the pages it works on, to find the chat box and place the Prompts button; the text in the chat box and the keys you press in it, to notice `//`, to check that an Insertion went in and to put your earlier text back on Undo; and, when you use the Element picker, what it describes of the element you click and what it reads of each element your pointer passes over, to tell whether that element can be picked and to draw the picker's highlight and information box (see [What the extension reads on a site](#what-the-extension-reads-on-a-site)).
  - It keeps, in Chrome's local storage, the addresses of your Custom sites and of the sites you allowed; the Element picker's description of the element you picked, with the full address of the page; the usage history, which holds for each insertion the Prompt's ID (not its text), its Category, the Platform or the Custom site's address, and the time, and which Analytics reads; and each Prompt's use count and last use, which Most Used and Recent show you. In Chrome's session storage, until Chrome closes, it keeps short-lived state, such as where the Prompts button was placed in each open tab of a Platform (see [Chrome's session storage](#chromes-session-storage)).
  - When an error happens on a site, the extension's script writes it in the browser's console on your device, with the address of the page and the first 100 characters of your browser's user agent, so that you can see what went wrong. In Debug mode it writes more messages there, each with the address of the page, and the one it writes as it starts on a page also holds your whole user agent. Only the `[ElementPicker Audit]` line, which the Element picker writes for each pick and warning, holds no address; the picker's other messages hold the page's address, the one it writes for each pick included. In Debug mode, the script also shows each warning and error, without that address, in a box inside the page (see [The chat sites](#the-chat-sites)); the Element picker's highlight, information box and warning box appear with Debug mode on or off (see [Element picker](#element-picker)). Up to 2.0.0, a site can also turn Debug mode on, by setting `prompt-library-debug` to `true` in its own localStorage, and Debug mode is always on at `localhost`. Each site has its own localStorage, so a site's flag reaches only the extension's script on that site's own pages, those of a Platform or of a site you allowed: there, the script shows its boxes in the page and writes its Debug mode messages to the console, and the Element picker writes to the console each pick and warning it records. The flag never turns on the Debug mode switch in Settings, which is kept in the extension's own storage, so it turns on Debug mode neither on another site nor in the popup and side panel, where the switch shows the Welcome and What's new. From 2.0.1, only the Debug mode switch in Settings turns Debug mode on, and no site can.
- **Allowed transfer.** The extension transfers no data to the developer: it has no account and no server, and makes no network request of its own (see [Network](#network)). Apart from what you export yourself, and from the fact that the extension is installed, which any website can detect (see [Any site you visit](#any-site-you-visit)), data reaches a third party only on a site where you use the extension, and only for its single purpose: a Prompt you insert goes into that site's chat box, where the site handles it as anything you type there. Because the extension works inside the site's page, that site's own scripts can also read what the extension shows or keeps there, such as the titles and Categories of your Prompts while the Prompt selector is open, what you type in its search field, a Prompt's whole text while you fill in its Variables, the Element picker's log in that page's session storage, the picker's highlight, information box and warning box, with Debug mode on or off, and, in Debug mode, the boxes that show the extension's warnings and errors, which hold no Prompt text apart from what a Custom site's selector can hold (see [The chat sites](#the-chat-sites), [Element picker](#element-picker) and [The page's own session storage](#the-pages-own-session-storage)); the extension does not send it to them. A Prompt you copy, a Share code, a configuration code or a Backup file goes only where you put it (see [Share codes, configuration codes and Backup files](#share-codes-configuration-codes-and-backup-files)).
- **No advertising.** The extension does not use or transfer your data for personalized, re-targeted or interest-based advertising, and shows no ads.
- **No human reading.** The developer receives no data from the extension, so no one at the developer reads your data.

The extension does not sell your data, and does not use or transfer it to determine creditworthiness or for lending.

## Permissions

The extension asks for these permissions in its `manifest.json`, and uses each for the following only.

| Permission | What the extension uses it for |
| --- | --- |
| `storage` | Keeps in `chrome.storage.local` what [What the extension stores on your device](#what-the-extension-stores-on-your-device) lists there, and short-lived state in `chrome.storage.session`. The copy of your theme in the extension's own pages needs no permission. The extension sends nothing it stores anywhere. |
| `tabs` | Lets the extension read the address of your open tabs, to know which show a Platform or a site you added: each time a tab loads a page, to add the extension's script if the page is on one of them, to add the Prompts button to the tabs already open when the extension is installed or updated or when you add a site, to send them a theme change, to bring the right tab forward when you use the Element picker, and to remember where the button was placed in each tab until the tab leaves the site or closes. It also reads the address and title of the tab you are on, to offer that site when you add one in Settings. From the version after 2.0.1, while Settings is open in the side panel, it reads the address and title again each time you go to another tab or page, or the page changes its title. From the version after 2.0.1, it also reads the address of a site's open tabs when you turn on a site you added, to ask Chrome for access to those the extension cannot reach yet, and to add the Prompts button to them once you allow it. Tab addresses and titles are never sent anywhere. |
| `sidePanel` | Opens the extension in Chrome's side panel, so your Library stays open beside the chat (Settings can switch it to a popup), and lets the Review buttons of the full-page Analytics view open the side panel on the Prompts to review. |
| `scripting` | Adds the extension's own script, the one that shows the Prompts button and opens the Prompt selector on `//`, to a tab: to the tabs already open when the extension is installed or updated or when you add a site, to the tab where you start the Element picker, to each page you open on a Custom site (which the manifest cannot list), and to the current tab when you click the toolbar icon in side panel mode. From the version after 2.0.1, also to the open tabs of a site you added, when you turn it on and allow the access Chrome then asks you for. Only on the Platforms and the sites you allowed. The script is part of the extension's package: no code is downloaded. |

2.0.0 and 2.0.1 also ask for `activeTab`: when you click the extension's icon in Chrome's toolbar, Chrome lets the extension act on the tab you are on, and in side panel mode the click adds the Prompts button to that tab, only on a Platform or a site you allowed. From the version after 2.0.1, the extension no longer asks for it, and the click adds the button only where its host permissions reach.

Host permissions: each is there so that the extension can show the Prompts button in that Platform's chat box, open the Prompt selector on `//`, and insert the Prompt you pick. Microsoft Copilot is not supported in this version: Microsoft now redirects `copilot.microsoft.com` to copilot.com, and a work account from either Copilot to copilot.cloud.microsoft, two addresses this version does not run on.

| Host permission | Platform | In this version |
| --- | --- | --- |
| `https://claude.ai/*` | Claude | Works |
| `https://chatgpt.com/*` | ChatGPT | Works |
| `https://gemini.google.com/*` | Google Gemini | Works |
| `https://www.perplexity.ai/*` | Perplexity | Works |
| `https://chat.mistral.ai/*` | Mistral LeChat | Works |
| `https://copilot.microsoft.com/*` | Microsoft Copilot | Not supported: Microsoft now redirects this address to copilot.com, which this version does not run on. |
| `https://m365.cloud.microsoft/*` | Microsoft 365 Copilot | Not supported: Microsoft redirects a work account from here to copilot.cloud.microsoft, which this version does not run on. |

Optional host permissions: never granted at install, and asked for one site at a time. Chrome asks you first, and the extension works on that site only if you accept.

| Optional host permission | When the extension asks for it |
| --- | --- |
| `https://*/*` | When you add a site in Settings, by hand or from a configuration code, or start the Element picker on a page served over `https` of a site that is not a Platform. From the version after 2.0.1, a site you add by hand gets it only when its address starts with `https://`, or with neither `http://` nor `https://`; it is also asked for when you turn on a site you added while one of its pages served over `https` is open and the extension has no access to it yet: a site added by an address that starts with `http://`, or one whose access you removed in Chrome's extension settings. |
| `http://*/*` | When you start the Element picker on a site served over `http` rather than `https`. From the version after 2.0.1, also when you add a site by an address that starts with `http://`, when you add one from a configuration code (a code names the site but not whether it is served over `http` or `https`, so one prompt asks for both), and when you turn on a site you added while one of its pages served over `http` is open and the extension has no access to it yet. |

The extension does not ask for access to all sites: beyond the addresses of the seven Platforms, its host permissions cover only the sites you allow one by one.

## Your control over your data

- **Delete:** delete any Prompt or Category at any time, clear the usage history with **Clear history** in Analytics (offered while the last 30 days have entries), or use **Clear All Data** in Settings, which removes everything the extension keeps in `chrome.storage.local` except the What's new and Welcome records (so that What's new and the Welcome do not show again). From the version after 2.0.1, the copy of your theme in the extension's own pages then turns to System, the default, as soon as a page of the extension sees the change (see Your preferences).
- **Export:** save a Backup file of your Prompts and Categories whenever you like, in JSON, and restore it from Settings.
- **Site access:** removing a Custom site, or Clear All Data, leaves the extension idle on that site but does not take back the access Chrome gave it there. To take it back, use the extension's Site access in Chrome's extension details (`chrome://extensions`).
- **Uninstall:** uninstalling the extension makes Chrome delete its local and session storage and its pages' own storage, with the copy of your theme, and with them everything listed above, but for the Element picker's log in a page's own session storage, which goes when that tab closes. Backup files and codes you made stay wherever you put them.

## Children's Privacy

Nothing the extension stores reaches the developer, whatever the user's age: the developer receives no information from anyone through the extension.

## Privacy laws

The developer does not receive, hold or process any data from the extension: there is no server and no account. What the extension stores stays on your device, where you can export it or delete it at any time, as described above.

## Changes to This Privacy Policy

When this policy changes, its "Last Updated" date changes. Every earlier version is in the history of this file in the extension's public repository: https://github.com/spartDev/My-Prompt-Manager/commits/main/privacy-policy.md

## Contact Information

If you have any questions about this Privacy Policy or our privacy practices:

**Developer:** Thomas Roux  
**Email:** thomas.roux@gmail.com  
**GitHub:** https://github.com/spartDev  
**Chrome Web Store:** https://chromewebstore.google.com/detail/my-prompt-manager

## Check it yourself

The extension's source code is public: https://github.com/spartDev/My-Prompt-Manager. You can check this policy against it, against Chrome's DevTools (the Network panel of the extension's pages and service worker, and its storage under Application), and against the extension's details in `chrome://extensions`.

| Statement | Where to look |
| --- | --- |
| The permissions and host permissions | `manifest.json` (for 2.0.1, at the `v2.0.1` tag; for 2.0.0, at the `v2.0.0` tag) |
| The files any website can load, which tell it the extension is installed | `manifest.json` (`web_accessible_resources`) |
| The Prompt selector, drawn inside the site's page | `src/content/selector/controller.ts` |
| The Library and preferences in `chrome.storage.local` | `src/services/storage.ts` |
| The copy of the theme in the extension's own pages (from the version after 2.0.1), and when it changes | `src/hooks/useTheme.ts` (`THEME_COPY_KEY`) |
| The Site settings and Custom sites | `src/services/siteSettings.ts` |
| What the script does on a site you turned off | `src/content/index.ts`, for the listeners every page gets and the address read as the script loads; `start`, `handleSiteSettingsChange`, `initializeForEnabledSite` and `partialCleanup` in `src/content/core/injector.ts`; `src/content/core/placement-repair.ts`, for what a turn-off leaves loaded; and `followFocus`, `destroy` and `forgetFocus` in `src/content/selector/controller.ts` (from the version after 2.0.1) |
| What the script writes to the browser's console, the boxes it shows in the page in Debug mode and what they hold (`showDebugNotification`, which `error` and `warn` call with their message), and what turns Debug mode on (`isDebugMode`) | `src/content/utils/logger.ts`, and `logAudit` in `src/content/modules/element-picker.ts`, which writes each pick and warning of the Element picker to the console, without the page's address (`sanitizeAuditDetailsForLogging`) (for 2.0.1, both at the `v2.0.1` tag, where `logAudit` writes them in Debug mode, asking `isDebugMode`; for 2.0.0, both at the `v2.0.0` tag, where it writes them only while the page's `prompt-library-debug` flag is set, which it reads itself); for what a box holds, the `error` and `warn` calls in `src/content`, `findTextareaWithCaching` in `src/content/core/injector.ts` and `generateSelector` in `src/content/modules/element-picker.ts`; for the whole user agent, the Debug mode message the script writes as it starts on a page, `initializeExtension` in `src/content/index.ts` |
| The Prompts button's placement on the Platforms | `src/services/iconPlacementRepairs.ts` |
| The usage history, and how long it is kept | `src/services/UsageTracker.ts`, `src/background/background.ts` (`removeExpiredUsage`) (for 2.0.1, at the `v2.0.1` tag; for 2.0.0, `UsageTracker.ts` at the `v2.0.0` tag) |
| The Element picker, its description of an element, what it draws in the page and the log it keeps there, and what they hold | `src/content/modules/element-picker.ts` (for the warning box, `showWarning`, the three calls to it in `handleClick`, and the reasons `isElementBlocked` gives; for the highlight and the information box, `createHighlightBox`, `createInfoBox`, `highlightElement` and `updateInfoBox`, with `generateSelector` for its selector; for which element a click picks, `handleMouseMove`, which notes the element under each pointer move, and `handleClick`, which takes the last one noted, neither checking what made the move or the click; for the log in the page's `sessionStorage`, `logAudit` and the two calls to it), `src/content/utils/element-fingerprint.ts` |
| Share codes and configuration codes | `src/services/promptEncoder.ts`, `src/services/configurationEncoder.ts` |
| Backup files | `src/components/settings/DataStorageSection.tsx` |
| Clear All Data | `src/services/clearStorage.ts` |
| Where the script is added to a tab, and the only two network requests | `src/background/background.ts`, `src/content/selector/font.ts` |
