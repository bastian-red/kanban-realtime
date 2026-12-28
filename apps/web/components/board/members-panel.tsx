'use client';

import type { BoardRole, Member } from '@kan/shared';
import { BOARD_ROLES, can, ROLE_NAMES } from '@kan/shared';
import { useState, useTransition, type JSX } from 'react';

import {
  addMemberAction,
  removeMemberAction,
  updateMemberRoleAction,
} from '../../app/(app)/boards/[boardId]/member-actions';
import type { ActionResult } from '../../lib/action-result';
import { keepFields } from '../../lib/submit-form';
import { ConfirmButton } from '../confirm-button';
import { Notice } from '../notice';

/**
 * Who is on the board, and what each of them may do.
 *
 * What a role may do is built from `can()` in `@kan/shared`, the matrix the API
 * enforces, so the sentence cannot promise something the server then refuses.
 *
 * Two refusals belong to the API and are shown as it words them rather than being
 * pre-empted: a board has exactly one owner, and the owner cannot be demoted or
 * removed. Reimplementing those here would be a second copy of a rule whose
 * failure mode is a board with no owner -- unrecoverable, because ownership *is*
 * the membership row and there is no `owner_id` column to fall back on.
 */
export function MembersPanel({
  boardId,
  members,
  canManage,
  currentUserId,
}: {
  boardId: string;
  members: Member[];
  canManage: boolean;
  currentUserId: string;
}): JSX.Element {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<ActionResult>): void => {
    startTransition(() => {
      void action().then(setResult);
    });
  };

  const addMember = (formData: FormData): void =>
    run(() => addMemberAction(boardId, null, formData));

  return (
    <section id="members" className="panel members" aria-labelledby="members-heading">
      <h2 id="members-heading">Members</h2>
      <Notice result={result} />

      <div className="table-wrap">
        <table className="table">
          <caption className="visually-hidden">People on this board and their roles</caption>
          <thead>
            <tr>
              <th scope="col">Person</th>
              <th scope="col">Role</th>
              <th scope="col">Can</th>
              {canManage && <th scope="col">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.userId}>
                <th scope="row">
                  {member.name}
                  {member.userId === currentUserId && <span className="muted"> (you)</span>}
                  <span className="activity-when">{member.email}</span>
                </th>
                <td>
                  <span className="role-tag">{ROLE_NAMES[member.role]}</span>
                </td>
                <td className="muted">{describeRole(member.role)}</td>
                {canManage && (
                  <td>
                    {member.role === 'OWNER' ? (
                      // Not a disabled control: there is nothing to enable. The
                      // owner is the board's only unremovable member, and a greyed
                      // button implies a permission somebody might acquire.
                      <span className="muted">—</span>
                    ) : (
                      <div className="row">
                        <label className="visually-hidden" htmlFor={`role-${member.userId}`}>
                          Role for {member.name}
                        </label>
                        <select
                          id={`role-${member.userId}`}
                          value={member.role}
                          disabled={pending}
                          onChange={(event) =>
                            run(() =>
                              updateMemberRoleAction(
                                boardId,
                                member.userId,
                                event.target.value as BoardRole,
                              ),
                            )
                          }
                        >
                          {BOARD_ROLES.filter((role) => role !== 'OWNER').map((role) => (
                            <option key={role} value={role}>
                              {ROLE_NAMES[role]}
                            </option>
                          ))}
                        </select>
                        <ConfirmButton
                          label="Remove"
                          name={member.name}
                          question={`Remove ${member.name} from this board? You can add them again.`}
                          disabled={pending}
                          onConfirm={() => run(() => removeMemberAction(boardId, member.userId))}
                        />
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canManage && (
        <form className="row row-form" action={addMember} onSubmit={keepFields(addMember)}>
          <div className="field grow">
            <label htmlFor="member-email">Add someone by email</label>
            <input id="member-email" name="email" type="email" autoComplete="off" required />
          </div>
          <div className="field">
            <label htmlFor="member-role">Role</label>
            <select id="member-role" name="role" defaultValue="EDITOR">
              {BOARD_ROLES.filter((role) => role !== 'OWNER').map((role) => (
                <option key={role} value={role}>
                  {ROLE_NAMES[role]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="button button-primary" disabled={pending}>
            Add member
          </button>
        </form>
      )}
    </section>
  );
}

function describeRole(role: BoardRole): string {
  const allowed = [
    can(role, 'card.move') && 'add, edit and move cards',
    can(role, 'list.rename') && 'change lists and limits',
    can(role, 'board.manageMembers') && 'manage members',
  ].filter(Boolean);
  return allowed.length > 0 ? allowed.join('; ') : 'look, without changing anything';
}
