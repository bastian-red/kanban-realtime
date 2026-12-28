import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { JSX, ReactNode } from 'react';

import { appBaseUrl } from '../lib/config';
import './globals.css';

/**
 * The document, the three typefaces, and the one keyboard escape hatch.
 *
 * **`auth()` is not called here, and must not be.** A root layout that awaits the
 * session opts every route in the app into dynamic rendering, including `/login`
 * and `/signup`, which have no session to read and are the two pages that most
 * want to be static. The session is read per route instead: `app/(app)/layout.tsx`
 * reads it once for the nav, and each page reads it again for its own fetch. Both
 * reads hit the same request-scoped cookie, so the cost is a cookie parse rather
 * than a round trip.
 *
 * The three faces are chosen for what a board is used for. Sora carries the board
 * name and the column headers: it is a geometric sans with a wide aperture, which
 * holds up at 13px in a column header where a text serif would read as an article.
 * Manrope is the interface face -- its digits and its `l`/`1` stay separable at
 * 14px, which is where card titles live. DM Mono carries every number a reader
 * compares: WIP counts, card versions, latencies on /status.
 *
 * The faces are self-hosted latin-subset woff2 files, committed in
 * `app/fonts/<Face>/` beside their SIL Open Font License. `next/font/google`
 * downloads them during `next build` instead, and CI failed on that fetch
 * intermittently: a build that depends on a third party is not reproducible.
 * `lib/identity.test.ts` and `web/scripts/identity-distinct.mjs` read the face
 * names from the single-quoted `./fonts/<Face>/` paths below, so keep that shape.
 */
const display = localFont({
  src: [{ path: './fonts/Sora/sora-latin-wght-normal.woff2', weight: '100 800', style: 'normal' }],
  display: 'swap',
  variable: '--font-display',
});

const ui = localFont({
  src: [
    { path: './fonts/Manrope/manrope-latin-wght-normal.woff2', weight: '200 800', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-ui',
});

const mono = localFont({
  src: [
    { path: './fonts/DM_Mono/dm-mono-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/DM_Mono/dm-mono-latin-500-normal.woff2', weight: '500', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-mono',
});

export const metadata: Metadata = {
  metadataBase: new URL(appBaseUrl()),
  title: {
    default: 'Kanban',
    template: '%s | Kanban',
  },
  description:
    'A collaborative Kanban board: drag and drop, live sync across every open tab, presence, per-board roles and a permanent activity history.',
};

/**
 * `color-scheme` is what makes the browser paint its own furniture -- scrollbars,
 * form controls, the address bar on mobile -- in the same scheme the stylesheet
 * is using. Without it a dark page keeps a white scrollbar.
 */
export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ecedf0' },
    { media: '(prefers-color-scheme: dark)', color: '#191621' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }): JSX.Element {
  return (
    <html lang="en" className={`${display.variable} ${ui.variable} ${mono.variable}`}>
      <body>
        {/* First focusable element on every page. Both layouts below render a
            `<main id="main">`, including the auth pages, so the target always
            exists. */}
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
