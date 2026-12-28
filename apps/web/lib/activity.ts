import { ROLE_NAMES, type Activity } from '@kan/shared';

/** `EDITOR to VIEWER` is stored; people read "Editor to Viewer". */
const roleNames = (detail: string): string =>
  detail.replace(/OWNER|EDITOR|VIEWER/g, (role) => ROLE_NAMES[role as keyof typeof ROLE_NAMES]);

/** What follows the name of the thing in a history line, so the line reads as a sentence. */
export function afterSubject({ type, detail }: Pick<Activity, 'type' | 'detail'>): string {
  if (!detail) return '';
  switch (type) {
    case 'card.created':
      return ` to ${detail}`;
    case 'card.archived':
      return ` from ${detail}`;
    case 'card.restored':
      return ` to ${detail}`;
    case 'member.added':
      return ` as ${roleNames(detail)}`;
    case 'member.removed':
      return ` (${roleNames(detail)})`;
    case 'member.role_changed':
      return ` from ${roleNames(detail)}`;
    default:
      return ` ${detail}`;
  }
}
