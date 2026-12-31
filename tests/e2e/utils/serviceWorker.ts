/**
 * The service worker as Chrome runs it for a user: stopped once it has nothing to do, then started again by
 * an event, late when the machine is busy.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { BrowserContext, Page } from '@playwright/test';

/**
 * Stops the extension's service worker, as Chrome does after 30 s with no event for it, and waits until
 * Chrome says it is stopped: the next event starts it again. Playwright keeps its Worker through both, and
 * tells no 'close', so the state is read over the DevTools protocol, from a page of the extension
 */
export async function stopServiceWorker(context: BrowserContext, extensionPage: Page): Promise<void> {
  const cdp = await context.newCDPSession(extensionPage);
  const stopped = new Promise<void>((resolve) => {
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (versions.some((version) => version.runningStatus === 'stopped')) {
        resolve();
      }
    });
  });
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await stopped;
  await cdp.detach();
}

/**
 * Copies the build at `extensionPath` to `target`, where the service worker takes `startMs` more to start,
 * at every start: a wait before its own code. Chrome keeps the events of that time and gives them to it once
 * it has started. Everything else runs as built.
 */
export function copyWithSlowStart(extensionPath: string, target: string, startMs: number): void {
  fs.cpSync(extensionPath, target, { recursive: true });
  const { background } = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf-8')) as { background: { service_worker: string } };
  const loader = path.join(target, background.service_worker);
  // In a module of its own, imported first: what a module imports runs before its own lines
  fs.writeFileSync(path.join(target, 'slow-start.js'), `const end = Date.now() + ${String(startMs)};\nwhile (Date.now() < end) { /* not started yet */ }\n`);
  fs.writeFileSync(loader, `import './slow-start.js';\n${fs.readFileSync(loader, 'utf-8')}`);
}
