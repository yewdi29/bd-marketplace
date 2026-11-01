import type { SupabaseClient } from '@supabase/supabase-js'
import { detectMajorChange, type ListingChangeSnapshot } from './detectMajorChange'
import { listingStatusAfterMajorEdit } from './trustChecks'
import { scheduleListingVerification } from './scheduleListingVerification'

export async function applyMajorChangeReview(
  adminClient: SupabaseClient,
  listingId: string,
  oldListing: ListingChangeSnapshot,
  newListing: ListingChangeSnapshot,
  statusBeforeEdit: string,
): Promise<boolean> {
  if (!detectMajorChange(oldListing, newListing)) return false

  const now = new Date().toISOString()
  const update: Record<string, string> = {
    last_major_edit_at: now,
    updated_at: now,
  }

  // Live listings stay live. pending_review (an admin hold) stays in review.
  // A new version still gets a background trust check.
  const nextStatus = listingStatusAfterMajorEdit(statusBeforeEdit)
  if (nextStatus !== statusBeforeEdit) update.status = nextStatus

  const shouldSchedule = statusBeforeEdit === 'active' || statusBeforeEdit === 'pending_review'

  await adminClient.from('listings').update(update).eq('id', listingId)

  if (shouldSchedule) {
    scheduleListingVerification(listingId, { previousStatus: statusBeforeEdit })
  }

  return true
}
