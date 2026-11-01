/**
 * First publish and every republish go live immediately.
 * A listing an admin already flagged goes back to review instead.
 */
export function resolvePublishStatus(adminFlagged: boolean): 'active' | 'pending_review' {
  return adminFlagged ? 'pending_review' : 'active'
}
