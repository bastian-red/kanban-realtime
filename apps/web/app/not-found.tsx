import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Not found' };

/** Also what a board answers when the reader is not on it, so the text covers both. */
export default function NotFound(): JSX.Element {
  return (
    <main id="main" className="auth">
      <div className="auth-card">
        <h1>There is nothing here</h1>
        <p className="lede">
          The address may be wrong, or it is a board you are not a member of. The owner of a board
          can add you by email.
        </p>
        <Link className="button button-primary" href="/boards">
          Go to your boards
        </Link>
      </div>
    </main>
  );
}
