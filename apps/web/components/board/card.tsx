'use client';

import { useState, type JSX } from 'react';
import type { Card, Due, Label } from '@kan/shared';
import { dueLabel } from '@kan/shared';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { ConfirmButton } from '../confirm-button';
import { Composer } from './composer';

/** The most labels the contract lets a card carry. */
const MAX_CARD_LABELS = 8;

/** The open card: its title, its date and its labels, saved together. */
function CardEditor({
  card,
  boardLabels,
  onCancel,
  onSave,
  onArchive,
}: {
  card: Card;
  boardLabels: Label[];
  onCancel: () => void;
  onSave: (card: Card, title: string, dueOn: string, labelIds: string[]) => Promise<boolean>;
  onArchive: (card: Card) => Promise<boolean>;
}): JSX.Element {
  const [picked, setPicked] = useState(() => card.labels.map((label) => label.id));
  // A label somebody deletes while the card is open is no longer there to be saved.
  const labelIds = picked.filter((id) => boardLabels.some((label) => label.id === id));

  return (
    <>
      <Composer
        label={`Rename ${card.title}`}
        buttonLabel="Rename"
        initialValue={card.title}
        submitLabel="Save"
        // Already open: the card is in editing mode because somebody clicked
        // its title, and a button to reveal the field they just asked for is
        // one click too many.
        defaultOpen
        extra={{
          label: 'Due date',
          hint: 'Leave it empty for no date.',
          type: 'date',
          initialValue: card.dueOn ?? '',
        }}
        onCancel={onCancel}
        onSubmit={(title, dueOn) => onSave(card, title, dueOn, labelIds)}
      >
        <fieldset className="label-picker">
          <legend>Labels</legend>
          {boardLabels.length === 0 ? (
            <p className="field-hint">
              This board has none yet. Add them under <a href="#labels">Labels</a>, below the board.
            </p>
          ) : (
            boardLabels.map((label) => {
              const checked = labelIds.includes(label.id);
              return (
                <label key={label.id} className="label-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && labelIds.length >= MAX_CARD_LABELS}
                    onChange={() =>
                      setPicked(
                        checked
                          ? labelIds.filter((id) => id !== label.id)
                          : [...labelIds, label.id],
                      )
                    }
                  />
                  <span className={`label-chip hue-${label.colorSlot}`}>{label.name}</span>
                </label>
              );
            })
          )}
        </fieldset>
      </Composer>
      <ConfirmButton
        label="Archive"
        name={card.title}
        question="Archive this card? It leaves the board for everyone. You can bring it back from Archived, below the board."
        quiet
        onConfirm={() => void onArchive(card)}
      />
    </>
  );
}

/**
 * One card, draggable by pointer and by keyboard.
 *
 * The drag handle is a `<button>`, not the card `<div>`. That is what gives
 * dnd-kit's keyboard sensor something to focus: tab to the handle, press space,
 * move with the arrow keys, press space again. A `div` with `tabIndex={0}` would
 * look identical and would not be announced as operable.
 *
 * The handle is separate from the title for a reason that only shows up on a
 * keyboard: if the whole card were the drag source *and* the edit trigger, space
 * would have to mean both "lift" and "open", and dnd-kit claims space. Splitting
 * them means the title button opens the card and the handle moves it, and both
 * are reachable in one Tab each.
 *
 * The due badge is `dueLabel(due)` -- "Overdue by 3 days", not a red date --
 * because `--wip-over` against `--muted` separates by 1.12:1 in greyscale, which
 * is to say not at all (see `lib/contrast.test.ts`). Labels carry their names for
 * the same reason: a row of coloured rails is one channel.
 */
export function BoardCard({
  card,
  boardLabels,
  due,
  disabled,
  editing,
  onEdit,
  onSave,
  onArchive,
}: {
  card: Card;
  boardLabels: Label[];
  due: Due;
  /** Viewers cannot move or edit. dnd-kit is told, so the handle is not a drag source. */
  disabled: boolean;
  editing: boolean;
  onEdit: (cardId: string | null) => void;
  onSave: (card: Card, title: string, dueOn: string, labelIds: string[]) => Promise<boolean>;
  onArchive: (card: Card) => Promise<boolean>;
}): JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    disabled,
    data: { type: 'card', listId: card.listId },
  });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? 'card card-dragging' : 'card'}
    >
      {editing ? (
        <CardEditor
          card={card}
          boardLabels={boardLabels}
          onCancel={() => onEdit(null)}
          onSave={onSave}
          onArchive={onArchive}
        />
      ) : (
        <>
          <div className="card-top">
            <button
              type="button"
              className="card-title"
              onClick={() => onEdit(card.id)}
              disabled={disabled}
            >
              {card.title}
            </button>
            {!disabled && (
              <button
                type="button"
                className="card-handle"
                // dnd-kit's own attributes carry `role`, `aria-roledescription` and
                // the describedby pointing at its live region. Spreading them is
                // what makes "Draggable item. Press space bar to lift" reach a
                // screen reader.
                {...attributes}
                {...listeners}
                aria-label={`Move ${card.title}`}
              >
                <span aria-hidden="true">⠿</span>
              </button>
            )}
          </div>

          {(card.labels.length > 0 || due.state !== 'none') && (
            <div className="card-meta">
              {card.labels.length > 0 && (
                <span className="card-labels">
                  {card.labels.map((label) => (
                    <span key={label.id} className={`label-chip hue-${label.colorSlot}`}>
                      {label.name}
                    </span>
                  ))}
                </span>
              )}
              {due.state !== 'none' && (
                <span className={due.state === 'overdue' ? 'due due-overdue' : 'due'}>
                  {dueLabel(due)}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </li>
  );
}
