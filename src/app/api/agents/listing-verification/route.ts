import { NextRequest, NextResponse } from 'next/server'
import { applyListingTrustChecks } from '@/lib/agents/applyListingTrustChecks'
import { verifyPaperclipSecret } from '@/lib/agents/verifyPaperclipSecret'
import { createServiceClient } from '@/lib/rigburrito/service'

export async function POST(req: NextRequest) {
  const authError = verifyPaperclipSecret(req)
  if (authError) return authError

  try {
    const body = await req.json() as {
      listing_id?: string
      version?: string
      checks?: unknown
    }

    if (!body.listing_id) {
      return NextResponse.json({ error: 'listing_id is required' }, { status: 400 })
    }

    const service = createServiceClient()
    const result = await applyListingTrustChecks(service, {
      listingId: body.listing_id,
      version: body.version?.trim() || '',
      agentChecks: body.checks ?? [],
    })

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json({
      success: true,
      outcome: result.outcome,
      deduplicated: result.deduplicated,
    })
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
}
