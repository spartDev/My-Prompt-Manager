/**
 * Whether the end-to-end run shows its browser windows: headless by default, locally as on CI, so that
 * no window opens over the user's work and no real pointer ends a hover (utils/hover.ts). `--headed` and
 * `--debug` on the command line, `PWDEBUG`, or `E2E_HEADED=1` show them.
 *
 * Playwright hands `--headed` to its own `browser` fixture alone. This suite launches Chromium itself, in
 * the worker processes, which inherit the environment and not the command line: playwright.config.ts
 * therefore writes the flag to the environment before the workers start.
 */
const HEADED_VARIABLE = 'E2E_HEADED';

/**
 * The flags that show the browser. `--debug=cli`, or `--debug cli`, is not one: an agent attaches to that run
 * from a terminal.
 */
const showsTheBrowser = (argument: string, next: string | undefined): boolean =>
  argument === '--headed' || argument === '--debug=inspector' || (argument === '--debug' && next !== 'cli');

export const isHeaded = (): boolean => process.env[HEADED_VARIABLE] === '1';

export const passHeadedToWorkers = (argv: readonly string[]): void => {
  const inspector = process.env.PWDEBUG !== undefined && process.env.PWDEBUG !== '' && process.env.PWDEBUG !== '0';
  if (inspector || argv.some((argument, index) => showsTheBrowser(argument, argv[index + 1]))) {
    process.env[HEADED_VARIABLE] = '1';
  }
};
