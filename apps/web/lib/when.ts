import { today } from '@kan/shared';

/**
 * When something happened, in the reader's stored zone: the time for today, and the day
 * too for anything older. The locale and the 24-hour clock are fixed because the server
 * renders this text first and the browser has to produce the same one.
 */
export function formatWhen(iso: string, timeZone: string, now = new Date()): string {
  const then = new Date(iso);
  const day = today(then, timeZone);
  const current = today(now, timeZone);
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(day === current ? {} : { month: 'short', day: 'numeric' }),
    ...(day.slice(0, 4) === current.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(then);
}
