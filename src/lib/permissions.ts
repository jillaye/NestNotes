import type { SyncColumns, User } from "@/types";

/**
 * Check whether a user is allowed to delete a record.
 *
 * admin can delete anything;
 * birder can only delete records they created.
 */
export function canDelete(
  user: User,
  record: Pick<SyncColumns, "created_by">,
): boolean {
  return user.role === "admin" || record.created_by === user.id;
}
