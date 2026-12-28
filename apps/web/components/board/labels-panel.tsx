'use client';

import type { Label } from '@kan/shared';
import { useState, useTransition, type FormEvent, type JSX } from 'react';

import {
  createLabelAction,
  deleteLabelAction,
} from '../../app/(app)/boards/[boardId]/board-actions';
import type { ActionResult } from '../../lib/action-result';
import type { BoardEvent } from '../../lib/board-state';
import { ConfirmButton } from '../confirm-button';
import { Notice } from '../notice';

/** The labels a board has. Putting them on a card is done from the card. */
export function LabelsPanel({
  boardId,
  labels,
  canEdit,
  onChange,
}: {
  boardId: string;
  labels: Label[];
  canEdit: boolean;
  /** The same events the socket brings, applied here at once. */
  onChange: (event: BoardEvent) => void;
}): JSX.Element {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState('');

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    startTransition(async () => {
      const outcome = await createLabelAction(boardId, name);
      setResult(outcome.result);
      if (!outcome.label) return;
      onChange({ type: 'label.created', label: outcome.label });
      setName('');
    });
  }

  function remove(label: Label): void {
    startTransition(async () => {
      const outcome = await deleteLabelAction(boardId, label.id);
      setResult(outcome);
      if (outcome.ok) onChange({ type: 'label.deleted', labelId: label.id });
    });
  }

  return (
    <section id="labels" className="panel" aria-labelledby="labels-heading">
      <h2 id="labels-heading">Labels</h2>
      <Notice result={result} />
      {labels.length === 0 ? (
        <p className="empty">This board has no labels yet.</p>
      ) : (
        <ul className="label-list">
          {labels.map((label) => (
            <li key={label.id}>
              <span className={`label-chip hue-${label.colorSlot}`}>{label.name}</span>
              {canEdit && (
                <ConfirmButton
                  label="Delete"
                  name={label.name}
                  question={`Delete ${label.name}? It comes off every card that has it, and this cannot be undone.`}
                  quiet
                  disabled={pending}
                  onConfirm={() => remove(label)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className="row row-form" onSubmit={onSubmit}>
          <div className="field grow">
            <label htmlFor="label-name">New label</label>
            <input
              id="label-name"
              type="text"
              required
              maxLength={40}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <button type="submit" className="button button-primary" disabled={pending}>
            Add label
          </button>
        </form>
      )}
    </section>
  );
}
