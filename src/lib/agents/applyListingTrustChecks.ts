import type { SupabaseClient } from '@supabase/supabase-js'
import { dispatchListingUnderReviewEmail, dispatchListingVerificationAdminReviewEmail } from '@/lib/email/transactionalEmails'
import {
  contactSpamCheck,
  isPhotoReuseCheckEnabled,
  photoReuseTrustCheck,
  hardFlagComment,
  mergeTrustChecks,
  missingYearMakeModelCheck,
  normalizeAgentChecks,
  prohibitedItemCheck,
  routeTrustChecks,
  type TrustCheck,
  type TrustOutcome,
} from '@/lib/listings/trustChecks'
import { LISTING_VERIFIER_AGENT_NAME } from '@/lib/agents/listingVerificationPublish'
import { createListingReviewToken } from '@/lib/agents/listingVerificationReviewToken'

type ServiceClient = SupabaseClient

type ListingRow = {
  id: string
  title: string
  slug: string | null
  description: string | null
  status: string
  admin_flagged: boolean | null
  seller_id: string
  year: number | null
  manufacturer: string | null
  model: string | null
  updated_at: string | null
  users: { email: string } | { email: string }[] | null
}

function sellerEmail(listing: ListingRow): string | null {
  const users = listing.users
  const row = Array.isArray(users) ? users[0] : users
  return row?.email ?? null
}

async function foreignDuplicatePhoto(
  service: ServiceClient,
  listingId: string,
  sellerId: string,
): Promise<boolean> {
  const { data: images, error } = await service
    .from('listing_images')
    .select('content_hash')
    .eq('listing_id', listingId)

  if (error) throw new Error(error.message)

  const hashes = Array.from(new Set(
    (images ?? [])
      .map(image => image.content_hash as string | null)
      .filter((hash): hash is string => Boolean(hash)),
  ))
  if (hashes.length === 0) return false

  const { data: matches, error: matchError } = await service
    .from('listing_images')
    .select('listing_id, listings!inner(seller_id)')
    .in('content_hash', hashes)
    .neq('listing_id', listingId)
    .limit(25)

  if (matchError) throw new Error(matchError.message)

  return (matches ?? []).some(row => {
    const joined = row.listings as { seller_id: string } | { seller_id: string }[] | null
    const other = Array.isArray(joined) ? joined[0]?.seller_id : joined?.seller_id
    return Boolean(other && other !== sellerId)
  })
}

async function openCheckNames(service: ServiceClient, listingId: string): Promise<{
  open: Set<string>
  dismissedSoft: Set<string>
}> {
  const { data, error } = await service
    .from('listing_trust_checks')
    .select('check, severity, dismissed_at')
    .eq('listing_id', listingId)

  if (error) throw new Error(error.message)

  const open = new Set<string>()
  const dismissedSoft = new Set<string>()
  for (const row of data ?? []) {
    const name = row.check as string
    if (row.dismissed_at && row.severity === 'soft') dismissedSoft.add(name)
    if (!row.dismissed_at) open.add(name)
  }
  return { open, dismissedSoft }
}

export async function applyListingTrustChecks(
  service: ServiceClient,
  input: { listingId: string; version: string; agentChecks: unknown },
): Promise<
  | { ok: true; outcome: TrustOutcome; deduplicated: boolean }
  | { ok: false; error: string; status: number }
> {
  const { data: listing, error: listingError } = await service
    .from('listings')
    .select(`
      id, title, slug, description, status, admin_flagged, seller_id,
      year, manufacturer, model, updated_at,
      users!listings_seller_id_fkey(email)
    `)
    .eq('id', input.listingId)
    .single()

  if (listingError || !listing) {
    return { ok: false, error: 'Listing not found', status: 404 }
  }

  const row = listing as unknown as ListingRow
  const version = input.version || row.updated_at || new Date().toISOString()

  const { data: existingLog } = await service
    .from('agent_activity_log')
    .select('id, outcome')
    .eq('action', 'trust_check')
    .eq('entity_type', 'listing')
    .eq('entity_id', input.listingId)
    .eq('version_key', version)
    .limit(1)
    .maybeSingle()

  if (existingLog) {
    const prior = existingLog.outcome
    const outcome: TrustOutcome = prior === 'held_hard_flag' || prior === 'live_with_tips' || prior === 'live_clean'
      ? prior
      : 'live_clean'
    return { ok: true, outcome, deduplicated: true }
  }

  let checks: TrustCheck[]
  try {
    const photoReuseEnabled = isPhotoReuseCheckEnabled()
    const duplicate = photoReuseTrustCheck(
      photoReuseEnabled,
      photoReuseEnabled
        ? await foreignDuplicatePhoto(service, input.listingId, row.seller_id)
        : false,
    )
    const serverChecks = [
      prohibitedItemCheck(row.title ?? '', row.description ?? ''),
      duplicate,
      contactSpamCheck(row.title ?? '', row.description ?? ''),
      missingYearMakeModelCheck({
        year: row.year,
        manufacturer: row.manufacturer,
        model: row.model,
      }),
    ].filter((check): check is TrustCheck => check != null)

    checks = mergeTrustChecks(serverChecks, normalizeAgentChecks(input.agentChecks))
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Trust check failed',
      status: 500,
    }
  }

  const outcome = routeTrustChecks(checks)
  const reasoning = checks.length
    ? checks.map(check => `${check.severity} ${check.check}: ${check.detail}`).join('\n')
    : 'No trust issues.'
  const flagComment = outcome === 'held_hard_flag' ? hardFlagComment(checks) : null

  const { data: claim, error: claimError } = await service
    .from('agent_activity_log')
    .insert({
      agent_name: LISTING_VERIFIER_AGENT_NAME,
      action: 'trust_check',
      entity_type: 'listing',
      entity_id: input.listingId,
      outcome,
      version_key: version,
      summary: `Trust check ${outcome} for ${row.title}`,
      reasoning,
      flag_comment: flagComment,
    })
    .select('id')
    .single()

  if (claimError?.code === '23505') {
    return { ok: true, outcome, deduplicated: true }
  }
  if (claimError || !claim) {
    return { ok: false, error: claimError?.message ?? 'Failed to record trust check', status: 500 }
  }

  try {
    const { open, dismissedSoft } = await openCheckNames(service, input.listingId)
    const fresh = checks.filter(check => {
      if (open.has(check.check)) return false
      if (check.severity === 'soft' && dismissedSoft.has(check.check)) return false
      return true
    })

    if (fresh.length > 0) {
      const { error: insertError } = await service.from('listing_trust_checks').insert(
        fresh.map(check => ({
          listing_id: input.listingId,
          check: check.check,
          severity: check.severity,
          detail: check.detail,
        })),
      )
      if (insertError) throw new Error(insertError.message)
    }

    const alreadyHeld = row.status === 'pending_review' && row.admin_flagged === true

    if (outcome === 'held_hard_flag' && flagComment) {
      if (!alreadyHeld) {
        const { error: flagError } = await service.from('listing_flags').insert({
          listing_id: input.listingId,
          admin_id: null,
          comment: flagComment,
        })
        if (flagError) throw new Error(flagError.message)

        const { error: statusError } = await service
          .from('listings')
          .update({
            status: 'pending_review',
            admin_flagged: true,
            ai_verification_score: null,
            ai_verification_notes: reasoning,
            ai_recommended_action: 'flag',
            updated_at: new Date().toISOString(),
          })
          .eq('id', input.listingId)
        if (statusError) throw new Error(statusError.message)

        const email = sellerEmail(row)
        if (email) {
          await dispatchListingUnderReviewEmail({
            sellerEmail: email,
            listingId: input.listingId,
            listingTitle: row.title,
          })
        }
      } else {
        const { error: noteError } = await service
          .from('listings')
          .update({
            ai_verification_score: null,
            ai_verification_notes: reasoning,
            ai_recommended_action: 'flag',
          })
          .eq('id', input.listingId)
        if (noteError) throw new Error(noteError.message)
      }

      await upsertHardRecommendation(service, {
        listingId: input.listingId,
        listingTitle: row.title,
        listingSlug: row.slug,
        reasoning,
        flagComment,
        sendAdminEmail: !alreadyHeld,
      })
    } else {
      const { error: noteError } = await service
        .from('listings')
        .update({
          ai_verification_score: null,
          ai_verification_notes: reasoning,
          ai_recommended_action: outcome,
        })
        .eq('id', input.listingId)
      if (noteError) throw new Error(noteError.message)

      const { data: pending } = await service
        .from('agent_recommendations')
        .select('id')
        .eq('agent_name', LISTING_VERIFIER_AGENT_NAME)
        .eq('entity_type', 'listing')
        .eq('entity_id', input.listingId)
        .eq('status', 'pending')
        .maybeSingle()

      if (!pending) {
        const { error: recError } = await service.from('agent_recommendations').insert({
          agent_name: LISTING_VERIFIER_AGENT_NAME,
          entity_type: 'listing',
          entity_id: input.listingId,
          recommended_action: 'approve',
          confidence_score: null,
          reasoning,
          flag_comment: null,
          status: 'accepted',
        })
        if (recError) throw new Error(recError.message)
      }
    }
  } catch (err) {
    await service.from('agent_activity_log').delete().eq('id', claim.id)
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Trust check failed',
      status: 500,
    }
  }

  return { ok: true, outcome, deduplicated: false }
}

async function upsertHardRecommendation(
  service: ServiceClient,
  input: {
    listingId: string
    listingTitle: string
    listingSlug: string | null
    reasoning: string
    flagComment: string
    sendAdminEmail: boolean
  },
) {
  const { data: pending } = await service
    .from('agent_recommendations')
    .select('id')
    .eq('agent_name', LISTING_VERIFIER_AGENT_NAME)
    .eq('entity_type', 'listing')
    .eq('entity_id', input.listingId)
    .eq('status', 'pending')
    .maybeSingle()

  if (pending) {
    const { error } = await service
      .from('agent_recommendations')
      .update({
        recommended_action: 'flag',
        reasoning: input.reasoning,
        flag_comment: input.flagComment,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pending.id)
    if (error) throw new Error(error.message)
    return
  }

  const { data: recommendation, error } = await service
    .from('agent_recommendations')
    .insert({
      agent_name: LISTING_VERIFIER_AGENT_NAME,
      entity_type: 'listing',
      entity_id: input.listingId,
      recommended_action: 'flag',
      confidence_score: null,
      reasoning: input.reasoning,
      flag_comment: input.flagComment,
      status: 'pending',
    })
    .select('id')
    .single()

  if (error || !recommendation) throw new Error(error?.message ?? 'Failed to save recommendation')

  if (!input.sendAdminEmail) return

  const { token, tokenHash, expiresAt } = createListingReviewToken()
  const { error: tokenError } = await service
    .from('agent_recommendations')
    .update({
      review_token_hash: tokenHash,
      review_token_expires_at: expiresAt,
    })
    .eq('id', recommendation.id)

  if (tokenError) throw new Error(tokenError.message)

  await dispatchListingVerificationAdminReviewEmail({
    listingId: input.listingId,
    listingTitle: input.listingTitle,
    listingSlug: input.listingSlug,
    reasoning: input.reasoning,
    flagComment: input.flagComment,
    reviewToken: token,
  })
}
