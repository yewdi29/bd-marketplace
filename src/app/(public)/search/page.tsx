import type { Metadata } from 'next'
import SearchPageClient from './SearchPageClient'
import { buildSearchQueryKey } from '@/lib/listings/publicSearchQueryKey'
import { loadPublicSearchPage, type PublicSearchParams } from '@/lib/search/loadPublicSearch'
import { buildSearchMetadata, resolveSearchSeoState } from '@/lib/search/searchMetadata'

/** Always render from the live query string so industry+cat is never cached as industry-only. */
export const dynamic = 'force-dynamic'

type SearchQuery = Record<string, string | string[] | undefined>

type SearchPageProps = {
  searchParams: Promise<SearchQuery> | SearchQuery
}

async function readSearchParams(searchParams: SearchPageProps['searchParams']): Promise<SearchQuery> {
  return await Promise.resolve(searchParams)
}

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function toPublicSearchParams(params: SearchQuery): PublicSearchParams {
  return {
    category: firstParam(params.category),
    industry: firstParam(params.industry),
    cat: firstParam(params.cat),
    country: firstParam(params.country),
    tier: firstParam(params.tier),
    q: firstParam(params.q),
    sort: firstParam(params.sort),
  }
}

export async function generateMetadata({ searchParams }: SearchPageProps): Promise<Metadata> {
  const params = await readSearchParams(searchParams)
  const result = await loadPublicSearchPage(toPublicSearchParams(params))
  return buildSearchMetadata({
    industry: params.industry,
    cat: params.cat,
    category: params.category,
    q: params.q,
    total: result.total,
  })
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const params = await readSearchParams(searchParams)
  const query = toPublicSearchParams(params)
  const result = await loadPublicSearchPage(query)
  const seo = await resolveSearchSeoState({
    industry: params.industry,
    cat: params.cat,
    category: params.category,
    q: params.q,
    total: result.total,
  })

  const getter = { get: (name: string) => firstParam(params[name]) }
  const initialQueryKey = buildSearchQueryKey(getter)

  return (
    <SearchPageClient
      key={initialQueryKey}
      initialListings={result.listings}
      initialTotal={result.total}
      initialQueryKey={initialQueryKey}
      initialFailed={result.failed}
      emptySubject={seo.subject}
      relatedLinks={seo.relatedLinks}
    >
      <header className="mb-5">
        <h1
          className="font-sans font-bold text-ink"
          style={{ fontSize: 'clamp(28px, 4vw, 36px)', letterSpacing: '-0.03em', lineHeight: 1.1 }}
        >
          {seo.title}
        </h1>
        <p className="mt-2 font-sans text-ink-3 text-sm leading-relaxed max-w-2xl">
          {seo.description}
        </p>
      </header>
    </SearchPageClient>
  )
}
