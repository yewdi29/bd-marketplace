import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { canManageListing } from '@/lib/listings/canManageListing'

type Params = { params: { id: string; checkId: string } }

export async function PATCH(_request: NextRequest, { params }: Params) {
  const cookieStore = await cookies()
  const authClient = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )

  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const allowed = await canManageListing(authClient, params.id, user.id)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const { data: row, error: readError } = await adminClient
    .from('listing_trust_checks')
    .select('id, listing_id, severity')
    .eq('id', params.checkId)
    .eq('listing_id', params.id)
    .maybeSingle()

  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 })
  if (!row || row.severity !== 'soft') {
    return NextResponse.json({ error: 'Tip not found' }, { status: 404 })
  }

  const { error } = await adminClient
    .from('listing_trust_checks')
    .update({ dismissed_at: new Date().toISOString() })
    .eq('id', params.checkId)
    .eq('listing_id', params.id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
