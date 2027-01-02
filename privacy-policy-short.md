# Privacy Policy Summary - My Prompt Manager

A summary of [the full privacy policy](./privacy-policy.md) for Releases 2.0.0 and 2.0.1. Where this summary and the full policy differ, the full policy applies.

## What the developer receives

**Nothing.** There is no account and no server. The extension sends nothing to the developer or to anyone else: no telemetry, no analytics service, no crash reports, no ads.

## What stays on your device

- **Read where it works, not kept:** the keys you press and the text in the chat box, to notice `//` and for Undo; from the version after 2.0.1, the letters typed right after a `//`, to start the search of the Prompt selector: held out of the chat box for a second at most, or, if the site moved you elsewhere in the page, until you are back in it, and forgotten if you turn the site off or go to another page; from the same version, when ChatGPT replaces the chat box after a `//`, the text of the old box and of the one that newly shows, to find the chat box again; and the page's structure, to place the Prompts button (on a site where you picked an element, to find it, also the attributes of the elements like it and, for a pick that holds text, their text, one of which can be in your draft; from the version after 2.0.1, on a site you added, also the labels of the elements beside it, and the text and icons of the buttons and links there, to find it again); while the Element picker is on, the tag, attributes, position and size of each element under your pointer, and the tag and attributes of the elements that hold it and, from the version after 2.0.1, when it looks sensitive, of those it holds and of the field it is the label of, to tell whether it can be picked and to draw the picker's highlight and information box, until you pick one or the picker ends. Up to 2.0.1, a pointer move or a click that the page's own script makes counts as yours.
- **Stored:** your Prompts, Categories and preferences, the Site settings and Custom sites, and the usage history that the Analytics section counts, in Chrome's local storage (`chrome.storage.local`), which Chrome does not sync. From the version after 2.0.1, the extension's own pages also keep a copy of your theme, and nothing else, in their own storage, not synced either, so they open in it at once; Clear All Data turns it to System. Short-lived state goes in `chrome.storage.session`, emptied when Chrome closes.
- **Analytics is local:** it is computed on your device from the usage history (which Prompt, its Category, the site and the time of each insertion, never the Prompt's text) and shows the last 30 days. Up to 2.0.0, older entries stay stored until an insertion made while the history holds 9,000 entries or more removes them. From 2.0.1, entries older than 30 days are removed at each insertion, at each Chrome start and on each update; between those moments an entry can stay past 30 days. The history never holds more than 10,000 entries.
- **Element picker:** its description of the element you pick is stored with the site. It holds the page's full address, the element's identifiers and attributes, and, for an element with little text, its first 50 characters, which can be the start of a draft in the chat box. From the version after 2.0.1, it no longer records the page's address nor the element's text, and a configuration code leaves them out on Export and on import, though the element's labels, type and role are kept as the site wrote them, with any copy of either that the page put there, but not a label in which the picker recognizes an e-mail address or a card number (unless the pick was saved with 1.5.0 to 2.0.1), and its class names, identifiers and a few other attributes too, with a copy of a draft that has a shape they keep (such as `merger-closes-friday`); a pick saved with 1.5.0 to 2.0.1 keeps them on your device, since there is no migration, until its element is picked again or the site is removed.

## What leaves your device

The extension itself sends nothing. These leave only through you:

- A Prompt you insert into a chat: the site then handles it as anything you type there.
- A Share code (one Prompt) or a configuration code (one Custom site, with the Element picker's description), made only when you click Share or Export, compressed but not encrypted. From the version after 2.0.1, a configuration code holds neither the page address nor the element's text that the description recorded, but keeps the element's labels, type and role as the site wrote them, with any copy of the page's address or of a draft in them, but not a label in which the picker recognizes an e-mail address or a card number (unless the pick was saved with 1.5.0 to 2.0.1), and its class names, identifier-shaped values (such as its `id`) and on/off and accessibility values, with a copy of a draft that has a shape they keep.
- A Backup file of your Prompts and Categories, made only when you click Export in Settings.

What the extension shows or keeps inside a site's page, such as the titles and Categories of your Prompts in the Prompt selector, can be read by that site's own scripts, and any website can tell that the extension is installed.

## Permissions

- **`storage`:** keeps the data above on your device in Chrome's storage. The copy of your theme in the extension's own pages needs no permission.
- **`tabs`:** reads tab addresses, to find the tabs that show a Platform or a site you added, and the current tab's title, to offer it when you add a site. From the version after 2.0.1, while Settings is open in the side panel, it reads the address and title again each time you go to another tab or page, or the page changes its title. Never sent anywhere.
- **`sidePanel`:** opens the extension in Chrome's side panel.
- **`scripting`:** adds the extension's own packaged script to the tabs of the Platforms and of the sites you allowed.
- **`activeTab`:** 2.0.0 and 2.0.1 also ask for it: when you click the extension's toolbar icon, Chrome lets the extension act on the tab you are on, and in side panel mode that click adds the Prompts button to the tab, only on a Platform or a site you allowed. From the version after 2.0.1, the extension no longer asks for it.
- **Host permissions:** the addresses of the seven Platforms: `https://claude.ai/*`, `https://chatgpt.com/*`, `https://gemini.google.com/*`, `https://www.perplexity.ai/*`, `https://chat.mistral.ai/*`, `https://copilot.microsoft.com/*`, `https://m365.cloud.microsoft/*`. The extension works on the first five. Microsoft now redirects `copilot.microsoft.com` to copilot.com, and a work account to copilot.cloud.microsoft, two addresses 2.0.0 and 2.0.1 do not run on; from the release after 2.0.1, the extension asks for each only when you allow it in Settings, under AI sites.
- **Optional `https://*/*` and `http://*/*`:** never granted at install; Chrome asks you for one site at a time, when you add a site or use the Element picker on it. From the version after 2.0.1, it also asks when you turn on copilot.com or copilot.cloud.microsoft in Settings, a site you added while one of its pages the extension has no access to yet is open, or the switch Settings shows under a site you added whose access is off in Chrome.

## Your control

- Delete any Prompt or Category, clear the usage history in Analytics, or use Clear All Data in Settings.
- Export a Backup file in JSON at any time, and restore it from Settings.
- Uninstalling the extension makes Chrome delete what it stored in Chrome's storage and in its pages' own storage. The Element picker's log in a page's own session storage goes when that tab closes.

**Full policy:** https://github.com/spartDev/My-Prompt-Manager/blob/main/privacy-policy.md
