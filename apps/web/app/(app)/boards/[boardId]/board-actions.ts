'use server';

import {
  boardArchiveSchema,
  createLabelSchema,
  labelSchema,
  type BoardArchive,
  type Label,
} from '@kan/shared';

import {
  describeFailure,
  failed,
  runAction,
  type ActionResult,
} from '../../../../lib/action-result';
import { endpoints } from '../../../../lib/endpoints';
import { authedRequest } from '../../../../lib/session';

/** Over REST, like the members: none of it is part of a drag. The API tells the other tabs. */

export async function createLabelAction(
  boardId: string,
  name: string,
): Promise<{ result: ActionResult; label?: Label }> {
  const parsed = createLabelSchema.safeParse({ name });
  if (!parsed.success) return { result: failed('Write a name of up to 40 characters.') };
  let label: Label | undefined;
  const result = await runAction(`Label ${parsed.data.name} added.`, async () => {
    label = await authedRequest(endpoints.labels(boardId), labelSchema, {
      method: 'POST',
      json: parsed.data,
    });
  });
  return { result, label };
}

export async function deleteLabelAction(boardId: string, labelId: string): Promise<ActionResult> {
  return runAction('Label deleted.', async () => {
    await authedRequest(endpoints.label(boardId, labelId), null, { method: 'DELETE' });
  });
}

export async function readArchiveAction(
  boardId: string,
): Promise<{ archive: BoardArchive } | { error: string }> {
  try {
    return { archive: await authedRequest(endpoints.boardArchive(boardId), boardArchiveSchema) };
  } catch (error) {
    return { error: describeFailure(error) };
  }
}

export async function restoreAction(
  boardId: string,
  kind: 'list' | 'card',
  id: string,
  name: string,
): Promise<ActionResult> {
  const path =
    kind === 'list' ? endpoints.listRestore(boardId, id) : endpoints.cardRestore(boardId, id);
  return runAction(`${name} is back on the board.`, async () => {
    await authedRequest(path, null, { method: 'POST' });
  });
}
