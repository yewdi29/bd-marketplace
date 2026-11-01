const PRICE_AMOUNT = /\$\s*[\d,]+(?:\.\d+)?/g
const ASKING_AMOUNT =
  /\b(?:asking|priced? at|for)\s+\$?\s*[\d,]+(?:\.\d+)?(?:\s*(?:each|per\s+\w+|obo))?\b/gi

function looksLikePriceTag(tag: string): boolean {
  const t = tag.trim().toLowerCase()
  if (/^\$/.test(t)) return true
  if (/^\d[\d,]*(\.\d+)?$/.test(t)) return true
  if (/\b(obo|asking)\b/.test(t) && /\d/.test(t)) return true
  if (/\$/.test(t)) return true
  return false
}

/** Strip price from meta_description and tags when the seller asked to hide price. */
export function stripPriceFromMetaAndTags(
  metaDescription: string,
  tags: string[],
): { meta_description: string; tags: string[] } {
  let meta = metaDescription.replace(ASKING_AMOUNT, '').replace(PRICE_AMOUNT, '')
  meta = meta.replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim()

  return {
    meta_description: meta,
    tags: tags.filter(tag => !looksLikePriceTag(tag)),
  }
}
