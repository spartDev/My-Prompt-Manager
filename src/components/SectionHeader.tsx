import type { FC, ReactNode } from 'react';

import { cn } from '../utils';

import NotificationSlot from './NotificationSlot';

export interface SectionHeaderProps {
  /** The Section's title, the page's one h1 */
  title: string;
  /** The Eyebrow: the Section's context over its title (version, count, period) */
  eyebrow: ReactNode;
  /** Announce Eyebrow changes to screen readers, when it carries live data such as a count */
  eyebrowLive?: boolean;
  /** Before the Eyebrow and title, such as the full-page Analytics view's back button */
  leading?: ReactNode;
  /**
   * The Section's primary action, a pill (Full Dashboard): beside the title while the row has room for
   * both, under it when it has not (a 320px side panel), never over it
   */
  action?: ReactNode;
  /** The controls at the header's end, at the top right whatever the width: the side panel's close button */
  children?: ReactNode;
  /**
   * The Notification in the room the Section makes for it under its header (App's ToastContainer with
   * `inFlow`), or null while it has none or floats: given, the room is there (NotificationSlot). Left out,
   * the Section makes none, and a Notification floats over its header's text
   */
  notification?: ReactNode;
  className?: string;
}

/**
 * The Section header of every Section but the Library (Atelier 1C, after Settings): an Eyebrow over a
 * 27px extrabold title, the Section's actions on the right. Seamless on bg-app, its line shows once the
 * content scrolls under it (scroll-edge-top), under the Notification's room when the Section makes one.
 * The primary action wraps under the title when the row is too narrow for both, so it never lies over the
 * title, a word that cannot wrap ("Analytics" and Full Dashboard at 320px, My-Prompt-Manager-dmoc); the
 * close button stays at the top right, where every Section has it.
 */
const SectionHeader: FC<SectionHeaderProps> = ({ title, eyebrow, eyebrowLive = false, leading, action, children, notification, className }) => (
  <div className="shrink-0 bg-app border-b border-transparent scroll-edge-top">
    <header className={cn('flex items-start justify-between gap-2 px-5 pt-4 pb-2', className)}>
      <div className="flex flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-2 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          {leading}
          <div className="min-w-0">
            <p
              className="text-[12.5px] font-semibold text-tertiary"
              aria-live={eyebrowLive ? 'polite' : undefined}
              aria-atomic={eyebrowLive ? true : undefined}
            >
              {eyebrow}
            </p>
            <h1 className="text-[27px] font-extrabold leading-[1.05] tracking-[-0.035em] text-primary">{title}</h1>
          </div>
        </div>
        {action && <div className="flex shrink-0">{action}</div>}
      </div>
      {children && <div className="flex items-center gap-2 shrink-0">{children}</div>}
    </header>
    {/* The Notification's room, under the header: its 8px and 4px more above the pill, 8px under it, so
        the line drawn once the content scrolls stands clear of the pill, then the content's own room; 16px
        from each side at its widest (My-Prompt-Manager-dmoc). Opening, it moves the content down: the
        control with the keyboard there stays in view (My-Prompt-Manager-og9g) */}
    {notification !== undefined && (
      <NotificationSlot testId="section-notification" className="px-4 pt-1 pb-2" keyboardInView>{notification}</NotificationSlot>
    )}
  </div>
);

export default SectionHeader;
