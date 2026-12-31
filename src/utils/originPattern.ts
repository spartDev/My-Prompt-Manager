/**
 * The host permission a page needs: its own scheme and hostname, every port and path.
 * http://localhost:3000/chat needs http://localhost/*, https://example.com needs https://example.com/*.
 * What the popup and the side panel ask Chrome for (src/hooks/useSitePermissions.ts) and what the service
 * worker checks before it adds the content script (`hasPermissionForPage`, src/background/background.ts):
 * one rule, so a page granted is a page that gets its Prompts button.
 *
 * Never the port: a Custom site is stored by hostname and applies to every port of it, and a grant of
 * http://<host>:3000/* alone does not contain http://<host>/*, so the page would get no Prompts button.
 */
export const originPatternOf = (url: URL): string => `${url.protocol}//${url.hostname}/*`;

/**
 * The host permissions of a hostname with no address: https and http, asked in one request. A
 * configuration code names a hostname and no scheme, and Chrome's prompt names the host alone, the
 * same for one scheme or both. Asking for https alone left a site served over http without its
 * Prompts button (My-Prompt-Manager-v3hk).
 */
export const hostnameOriginPatterns = (hostname: string): string[] => [`https://${hostname}/*`, `http://${hostname}/*`];
