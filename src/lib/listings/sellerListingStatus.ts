/**
 * Status values a seller may set through PATCH /api/listings/[id].
 * Publish, unpublish, sold, and archive each have their own route.
 */
export function sellerWritableListingStatus(status: unknown): 'draft' | null {
  if (status === 'draft') return 'draft'
  return null
}
