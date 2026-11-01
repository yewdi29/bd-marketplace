import type { Metadata } from 'next'
import { SHARE_IMAGE_PATH, SHARE_OG_IMAGES } from '@/lib/seo/pageMetadata'
import { PUBLIC_SITE_URL } from '@/lib/site'
import {
  buildSearchCanonicalPath,
  loadSearchTaxonomy,
  relatedSearchLinks,
  resolveSearchSeoFilters,
  searchEmptySubject,
  type ResolvedSearchFilters,
  type SearchRelatedLink,
} from '@/lib/search/searchTaxonomy'

export const GENERIC_SEARCH_TITLE = 'Heavy Equipment for Sale'
export const GENERIC_SEARCH_DESCRIPTION =
  'Browse verified heavy equipment for sale across oil and gas, construction, mining, agriculture, forestry, and trucks and trailers.'

function keywordLabel(q: string): string {
  const trimmed = q.trim().replace(/\s+/g, ' ')
  return trimmed.length > 70 ? `${trimmed.slice(0, 67)}...` : trimmed
}

export function buildSearchSeoTitle(
  filters: ResolvedSearchFilters,
  q?: string | null,
): string {
  const query = q?.trim()
  if (query) return `Search results for "${keywordLabel(query)}"`
  if (filters.category && filters.industry) {
    return `Used ${filters.industry.name} ${filters.category.name} for Sale`
  }
  if (filters.category) {
    return `Used ${filters.category.name} for Sale`
  }
  if (filters.industry) {
    return `Used ${filters.industry.name} Equipment for Sale`
  }
  return GENERIC_SEARCH_TITLE
}

/** Keyword searches and zero-result pages stay out of the index. */
export function shouldIndexSearchPage(q: string | null | undefined, total: number): boolean {
  if (q?.trim()) return false
  return total > 0
}

export function buildSearchSeoDescription(
  filters: ResolvedSearchFilters,
  count: number,
  q?: string | null,
): string {
  const query = q?.trim()
  if (query) {
    const label = keywordLabel(query)
    if (count === 0) {
      return `No listings yet for "${label}". Browse related categories or all equipment on Black Diamond Marketplace.`
    }
    if (count === 1) return `1 listing matching "${label}" on Black Diamond Marketplace.`
    return `${count} listings matching "${label}" on Black Diamond Marketplace.`
  }

  if (!filters.industry && !filters.category && count > 0) {
    return GENERIC_SEARCH_DESCRIPTION
  }

  const subject = filters.industry && filters.category
    ? `${filters.industry.name} ${filters.category.name}`
    : filters.category
      ? filters.category.name
      : filters.industry
        ? `${filters.industry.name} equipment`
        : 'heavy equipment'

  if (count === 0) {
    return `No ${subject} listings are live right now. Browse all equipment on Black Diamond Marketplace or check back soon.`
  }
  if (count === 1) {
    return `1 ${subject} listing from a verified seller on Black Diamond Marketplace.`
  }
  return `${count} ${subject} listings from verified sellers on Black Diamond Marketplace.`
}

export type SearchSeoState = {
  title: string
  description: string
  canonical: string
  count: number
  emptyFiltered: boolean
  noindex: boolean
  subject: string | null
  relatedLinks: SearchRelatedLink[]
}

export async function resolveSearchSeoState(params: {
  industry?: string | string[] | undefined
  cat?: string | string[] | undefined
  category?: string | string[] | undefined
  q?: string | string[] | undefined
  /** Result count from the same public listings query the page renders. */
  total: number
}): Promise<SearchSeoState> {
  const first = (v: string | string[] | undefined): string | null => {
    if (Array.isArray(v)) return v[0] ?? null
    return v ?? null
  }

  const taxonomy = await loadSearchTaxonomy()
  const filters = resolveSearchSeoFilters(taxonomy, {
    industry: first(params.industry),
    cat: first(params.cat),
    category: first(params.category),
  })
  const q = first(params.q)
  const total = params.total
  const canonical = `${PUBLIC_SITE_URL}${buildSearchCanonicalPath(filters)}`
  const noindex = !shouldIndexSearchPage(q, total)

  return {
    title: buildSearchSeoTitle(filters, q),
    description: buildSearchSeoDescription(filters, total, q),
    canonical,
    count: total,
    emptyFiltered: total === 0,
    noindex,
    subject: searchEmptySubject(filters, q),
    relatedLinks: relatedSearchLinks(taxonomy, filters, {
      includeCatalog: Boolean(q?.trim()),
    }),
  }
}

export async function buildSearchMetadata(params: {
  industry?: string | string[] | undefined
  cat?: string | string[] | undefined
  category?: string | string[] | undefined
  q?: string | string[] | undefined
  total: number
}): Promise<Metadata> {
  const seo = await resolveSearchSeoState(params)

  return {
    title: seo.title,
    description: seo.description,
    alternates: { canonical: seo.canonical },
    robots: seo.noindex
      ? { index: false, follow: true }
      : { index: true, follow: true },
    openGraph: {
      title: `${seo.title} | Black Diamond Marketplace`,
      description: seo.description,
      url: seo.canonical,
      siteName: 'Black Diamond Marketplace',
      type: 'website',
      images: [...SHARE_OG_IMAGES],
    },
    twitter: {
      card: 'summary_large_image',
      title: seo.title,
      description: seo.description,
      images: [SHARE_IMAGE_PATH],
    },
  }
}
