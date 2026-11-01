/** Public listing description is the seller's text, trimmed. Nothing else. */
export function verbatimListingDescription(sellerText: string): string {
  return sellerText.trim()
}
