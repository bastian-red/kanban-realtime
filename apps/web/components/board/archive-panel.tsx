'use client';

import type { BoardArchive } from '@kan/shared';
import { useCallback, useEffect, useState, useTransition, type JSX } from 'react';

import { readArchiveAction, restoreAction } from '../../app/(app)/boards/[boardId]/board-actions';
import { failed, type ActionResult } from '../../lib/action-result';
import { Notice } from '../notice';

/** What was archived, read when it is opened: most visits to a board never need it. */
export function ArchivePanel({
  boardId,
  canRestore,
  timeZone,
  lastChange,
  onRestored,
}: {
  boardId: string;
  canRestore: boolean;
  timeZone: string;
  /** Changes when something is archived or restored, in any tab. */
  lastChange: string | null;
  onRestored: () => Promise<void>;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [archive, setArchive] = useState<BoardArchive | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    const answer = await readArchiveAction(boardId);
    if ('archive' in answer) setArchive(answer.archive);
    else setResult(failed(answer.error));
  }, [boardId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load, lastChange]);

  const restore = (kind: 'list' | 'card', id: string, name: string): void =>
    startTransition(async () => {
      const outcome = await restoreAction(boardId, kind, id, name);
      setResult(outcome);
      await Promise.all([load(), outcome.ok ? onRestored() : undefined]);
    });

  const day = (instant: string): string =>
    new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone }).format(new Date(instant));

  const row = (
    kind: 'list' | 'card',
    { id, archivedAt }: { id: string; archivedAt: string },
    name: string,
    where: string,
    blocked: boolean,
  ): JSX.Element => (
    <li key={id}>
      <span className="grow">
        <strong>{name}</strong>
        <span className="activity-when">
          {where}, archived {day(archivedAt)}
        </span>
      </span>
      {canRestore && !blocked && (
        <button
          type="button"
          className="button button-small"
          disabled={pending}
          onClick={() => restore(kind, id, name)}
        >
          Restore<span className="visually-hidden"> {name}</span>
        </button>
      )}
    </li>
  );

  return (
    <section className="panel" aria-labelledby="archive-heading">
      <h2 id="archive-heading">Archived</h2>
      <Notice result={result} />
      <button
        type="button"
        className="button button-small"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setResult(null);
        }}
      >
        {open ? 'Hide archived' : 'Show archived'}
      </button>
      {open && archive && (
        <ul className="archive-list">
          {archive.lists.map((list) =>
            row(
              'list',
              list,
              list.name,
              `List with ${list.cardCount === 1 ? '1 card' : `${list.cardCount} cards`}`,
              false,
            ),
          )}
          {archive.cards.map((card) =>
            row(
              'card',
              card,
              card.title,
              card.listArchived
                ? `Card in ${card.listName}, a list to restore first`
                : `Card in ${card.listName}`,
              card.listArchived,
            ),
          )}
          {archive.lists.length + archive.cards.length === 0 && (
            <li className="empty">Nothing is archived on this board.</li>
          )}
        </ul>
      )}
    </section>
  );
}
