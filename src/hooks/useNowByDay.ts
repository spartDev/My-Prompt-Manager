import { useEffect, useState } from 'react';

/** How often the day is looked at again: a page left open follows midnight within a minute */
const CHECK_INTERVAL_MS = 60_000;

/** The start of the local day of `now`, which midnight and a change of time zone both move */
const dayStartOf = (now: number): number => new Date(now).setHours(0, 0, 0, 0);

const readNow = () => {
  const now = Date.now();
  return { now, dayStart: dayStartOf(now) };
};

/**
 * The current time, read again only once the local day has changed: at midnight, or with the time zone.
 * For what is counted per day in a view left open: it renders again once a day, not at every look. The day
 * is looked at every minute, and as the page shows again, since a timer does not run while the computer
 * sleeps, and Chrome holds back those of a hidden page. Every render looks at it too, so an Insertion
 * counted between midnight and the next look is on its own day (My-Prompt-Manager-tysr)
 *
 * @returns Timestamp in milliseconds, of the first look at the current local day
 */
export const useNowByDay = (): number => {
  const [{ now, dayStart }, setRead] = useState(readNow);

  // React renders again at once with what is set while rendering, before it draws the day that has ended
  if (dayStartOf(Date.now()) !== dayStart) {
    setRead(readNow());
  }

  useEffect(() => {
    const look = () => {
      if (dayStartOf(Date.now()) !== dayStart) {
        setRead(readNow());
      }
    };
    const interval = setInterval(look, CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', look);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', look);
    };
  }, [dayStart]);

  return now;
};
