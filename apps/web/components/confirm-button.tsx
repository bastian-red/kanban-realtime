'use client';

import { useEffect, useRef, useState, type JSX } from 'react';

/**
 * A button for something that takes a thing away from everybody. The first press asks, in words, and the
 * focus goes to the way out, so a double click or a repeated Enter changes nothing.
 */
export function ConfirmButton({
  label,
  name,
  question,
  quiet = false,
  disabled = false,
  onConfirm,
}: {
  /** The verb on the button. */
  label: string;
  /** What it acts on. Only a screen reader needs it: the page shows it beside the button. */
  name: string;
  question: string;
  quiet?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}): JSX.Element {
  const [asking, setAsking] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  useEffect(() => {
    if (asking) keepRef.current?.focus();
    else if (wasAsking.current) triggerRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <button
        ref={triggerRef}
        type="button"
        className={quiet ? 'button button-quiet button-small' : 'button button-small'}
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        {label}
        <span className="visually-hidden"> {name}</span>
      </button>
    );
  }

  return (
    <div
      className="confirm"
      role="group"
      aria-label={question}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setAsking(false);
      }}
    >
      <p>{question}</p>
      <div className="row">
        <button
          type="button"
          className="button button-danger button-small"
          disabled={disabled}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          Yes, {label.toLowerCase()}
        </button>
        <button
          ref={keepRef}
          type="button"
          className="button button-small"
          onClick={() => setAsking(false)}
        >
          Keep
        </button>
      </div>
    </div>
  );
}
