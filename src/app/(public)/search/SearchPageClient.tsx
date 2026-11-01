'use client'

import { useState, useEffect, useCallback, useRef, Suspense, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import ListingCardLink from '@/components/listings/ListingCardLink'
import ListingCardGrid from '@/components/listings/ListingCardGrid'
import ListingCardSkeleton from '@/components/listings/ListingCardSkeleton'
import FilterBar from '@/components/marketplace/FilterBar'
import type { ListingCardListing } from '@/components/listings/listingCardTypes'
import { buildSearchQueryKey } from '@/lib/listings/publicSearchQueryKey'
import type { SearchRelatedLink } from '@/lib/search/searchTaxonomy'

// ─── Skeleton cards ───────────────────────────────────────────────────────────

function SkeletonCard() {
  return <ListingCardSkeleton />
}

function SkeletonGrid() {
  return (
    <ListingCardGrid className="listing-card-grid--search">
      {Array.from({ length: 9 }).map((_, i) => <SkeletonCard key={i} />)}
    </ListingCardGrid>
  )
}

function FilterBarFallback() {
  return (
    <div
      className="sticky z-40 bg-white border-b border-[#E8E9EA]"
      style={{ top: '58px', height: '53px' }}
    />
  )
}

// Browser geolocation, resolved once per "Closest to Me" selection.
// Resolves null on denial/failure so the API can fall back to the
// user's saved profile location.
function getBrowserCoords(): Promise<{ lat: number; lng: number } | null> {
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null)
      return
    }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { timeout: 5000 }
    )
  })
}

type SearchContentProps = {
  heading?: ReactNode
  initialListings: ListingCardListing[]
  initialTotal: number
  initialQueryKey: string
  initialFailed: boolean
  emptySubject: string | null
  relatedLinks: SearchRelatedLink[]
}

function SearchEmptyState({
  subject,
  relatedLinks,
  failed,
}: {
  subject: string | null
  relatedLinks: SearchRelatedLink[]
  failed: boolean
}) {
  const heading = failed
    ? 'Listings could not be loaded'
    : subject
      ? `No listings yet for ${subject}`
      : 'No listings yet'

  return (
    <div className="bg-white rounded-[16px] flex flex-col items-center justify-center py-16 px-6 text-center shadow-card">
      <h2 className="font-sans font-bold text-lg text-ink">{heading}</h2>
      <p className="mt-2 text-sm font-sans text-ink-3 max-w-md">
        {failed
          ? 'Try again in a moment, or browse a category below.'
          : 'Check back soon, or browse a related category.'}
      </p>
      {relatedLinks.length > 0 && (
        <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 list-none p-0">
          {relatedLinks.map(link => (
            <li key={link.href}>
              <a href={link.href} className="text-sm font-sans text-orange hover:text-orange-lt font-semibold">
                {link.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SearchResultGrid({
  listings,
  isLoggedIn,
}: {
  listings: ListingCardListing[]
  isLoggedIn: boolean
}) {
  return (
    <ListingCardGrid className="listing-card-grid--search">
      {listings.map(listing => (
        <ListingCardLink
          key={listing.id}
          listing={listing}
          isLoggedIn={isLoggedIn}
          initialSaved={false}
          openInNewTab
        />
      ))}
    </ListingCardGrid>
  )
}

function SearchContent({
  heading,
  initialListings,
  initialTotal,
  initialQueryKey,
  initialFailed,
  emptySubject,
  relatedLinks,
}: SearchContentProps) {
  const searchParams = useSearchParams()
  const [listings, setListings]     = useState<ListingCardListing[]>(initialListings)
  const [total, setTotal]           = useState(initialTotal)
  const [loading, setLoading]       = useState(false)
  const [failed, setFailed]         = useState(initialFailed)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [locationUnavailable, setLocationUnavailable] = useState(false)
  const skippedInitialFetch = useRef(false)

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data }) => setIsLoggedIn(!!data.user))
  }, [])

  const fetchListings = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true)
    try {
      const params = new URLSearchParams()
      const q        = searchParams.get('q')
      const category = searchParams.get('category')
      const industry = searchParams.get('industry')
      const cat      = searchParams.get('cat')
      const country  = searchParams.get('country')
      const sort     = searchParams.get('sort')

      if (q)        params.set('q',        q)
      if (category) params.set('category', category)
      if (industry) params.set('industry', industry)
      if (cat)      params.set('cat',      cat)
      if (country)  params.set('country',  country)
      if (sort)     params.set('sort',     sort)
      params.set('limit', '48')

      // "Closest to Me" — try browser geolocation first; the API falls back
      // to the user's saved profile location, then to best match, on its own.
      if (sort === 'closest') {
        const coords = await getBrowserCoords()
        if (coords) {
          params.set('lat', String(coords.lat))
          params.set('lng', String(coords.lng))
        }
      }

      const res = await fetch(`/api/listings?${params.toString()}`)
      if (res.ok) {
        const data = await res.json()
        setListings(data.listings ?? [])
        setTotal(data.total ?? data.listings?.length ?? 0)
        setFailed(false)
        setLocationUnavailable(!!data.locationUnavailable)
      }
    } finally {
      setLoading(false)
    }
  }, [searchParams])

  useEffect(() => {
    const currentKey = buildSearchQueryKey(searchParams)
    const sort = searchParams.get('sort')
    const needsGeo = sort === 'closest' && !searchParams.get('lat') && !searchParams.get('lng')

    if (!skippedInitialFetch.current && currentKey === initialQueryKey) {
      skippedInitialFetch.current = true
      if (needsGeo || initialFailed) {
        void fetchListings({ silent: true })
      }
      return
    }

    skippedInitialFetch.current = true
    void fetchListings()
  }, [fetchListings, initialFailed, initialQueryKey, searchParams])

  return (
    <div className="page-shell py-8">
      {heading}
      <p className="font-sans font-bold text-sm text-ink mb-5">
        {loading
          ? <span className="inline-block h-4 w-32 bg-[#F0F0F0] rounded-full animate-pulse" />
          : failed && listings.length === 0
            ? 'Listings could not be loaded'
            : `${total} ${total === 1 ? 'listing' : 'listings'} found`
        }
      </p>

      {!loading && locationUnavailable && (
        <div className="mb-5 px-4 py-2.5 rounded-[10px] bg-[#FFF2ED] border border-orange-bdr">
          <p className="text-sm font-sans text-orange">
            Location wasn&apos;t available — showing Best Match results instead.
          </p>
        </div>
      )}

      {loading ? (
        <SkeletonGrid />
      ) : listings.length > 0 ? (
        <SearchResultGrid listings={listings} isLoggedIn={isLoggedIn} />
      ) : (
        <SearchEmptyState subject={emptySubject} relatedLinks={relatedLinks} failed={failed} />
      )}
    </div>
  )
}

export default function SearchPageClient({
  children,
  initialListings,
  initialTotal,
  initialQueryKey,
  initialFailed,
  emptySubject,
  relatedLinks,
}: {
  children?: ReactNode
  initialListings: ListingCardListing[]
  initialTotal: number
  initialQueryKey: string
  initialFailed: boolean
  emptySubject: string | null
  relatedLinks: SearchRelatedLink[]
}) {
  return (
    <div className="-mt-6">
      <Suspense fallback={<FilterBarFallback />}>
        <FilterBar maxContentWidth={1450} showClearAll />
      </Suspense>

      <Suspense fallback={
        <div className="page-shell py-8">
          {children}
          <p className="font-sans font-bold text-sm text-ink mb-5">
            {initialFailed && initialListings.length === 0
              ? 'Listings could not be loaded'
              : `${initialTotal} ${initialTotal === 1 ? 'listing' : 'listings'} found`}
          </p>
          {initialListings.length > 0 ? (
            <SearchResultGrid listings={initialListings} isLoggedIn={false} />
          ) : (
            <SearchEmptyState
              subject={emptySubject}
              relatedLinks={relatedLinks}
              failed={initialFailed}
            />
          )}
        </div>
      }>
        <SearchContent
          heading={children}
          initialListings={initialListings}
          initialTotal={initialTotal}
          initialQueryKey={initialQueryKey}
          initialFailed={initialFailed}
          emptySubject={emptySubject}
          relatedLinks={relatedLinks}
        />
      </Suspense>
    </div>
  )
}
