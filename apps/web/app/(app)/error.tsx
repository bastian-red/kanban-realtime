'use client';

import { useRouter } from 'next/navigation';
import { startTransition, type JSX } from 'react';

/** A page whose data did not arrive. The bar above it stays, so there is a way out. */
export default function PageError({ reset }: { error: Error; reset: () => void }): JSX.Element {
  const router = useRouter();

  return (
    <div className="page-narrow" role="alert">
      <h1>This page could not load</h1>
      <p className="lede">
        The server is not answering. Nothing you saved is lost. Try again in a moment, or see which
        part is down on the Status page.
      </p>
      <button
        type="button"
        className="button button-primary"
        onClick={() =>
          startTransition(() => {
            router.refresh();
            reset();
          })
        }
      >
        Try again
      </button>
    </div>
  );
}
