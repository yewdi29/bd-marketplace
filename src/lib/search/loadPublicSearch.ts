import { cache } from 'react'
import { queryPublicListings, type QueryPublicListingsResult } from '@/lib/listings/queryPublicListings'
import { createClient } from '@/lib/supabase/server'

export type PublicSearchParams = {
  category: string | null
  industry: string | null
  cat: string | null
  country: string | null
  tier: string | null
  q: string | null
  sort: string | null
}

export type PublicSearchPageData = QueryPublicListingsResult & { failed: boolean }

function searchCacheKey(params: PublicSearchParams): string {
  return JSON.stringify([
    params.category ?? '',
    params.industry ?? '',
    params.cat ?? '',
    params.country ?? '',
    params.tier ?? '',
    params.q ?? '',
    params.sort ?? '',
  ])
}

const loadPublicSearchByKey = cache(async (key: string): Promise<PublicSearchPageData> => {
  const [category, industry, cat, country, tier, q, sort] = JSON.parse(key) as string[]
  // cookies() inside createClient must stay outside the query try/catch.
  const supabase = await createClient()
  try {
    const result = await queryPublicListings(supabase, {
      category: category || null,
      industry: industry || null,
      cat: cat || null,
      country: country || null,
      tier: tier || null,
      q: q || null,
      sort: sort || null,
      limit: 48,
      offset: 0,
    })
    return { ...result, failed: false }
  } catch (error) {
    console.error(error)
    return { listings: [], total: 0, limit: 48, offset: 0, failed: true }
  }
})

/** First page of public listings. Deduped for generateMetadata and the page render. */
export function loadPublicSearchPage(params: PublicSearchParams): Promise<PublicSearchPageData> {
  return loadPublicSearchByKey(searchCacheKey(params))
}
