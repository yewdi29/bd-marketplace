import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { queryPublicListings } from '@/lib/listings/queryPublicListings'

function failListings(error: unknown) {
  console.error(error)
  return NextResponse.json({ error: 'Failed to load listings' }, { status: 500 })
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)

  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: () => {},
      },
    }
  )

  try {
    const result = await queryPublicListings(supabase, {
      category: searchParams.get('category'),
      industry: searchParams.get('industry'),
      cat: searchParams.get('cat'),
      country: searchParams.get('country'),
      tier: searchParams.get('tier'),
      q: searchParams.get('q'),
      sort: searchParams.get('sort') ?? 'created_at:desc',
      lat: searchParams.get('lat'),
      lng: searchParams.get('lng'),
      limit: searchParams.get('limit'),
      offset: searchParams.get('offset'),
    })
    return NextResponse.json(result)
  } catch (error) {
    return failListings(error)
  }
}

