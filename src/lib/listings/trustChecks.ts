import { matchProhibitedItem } from './prohibited'

export type TrustSeverity = 'hard' | 'soft'

export type TrustCheck = {
  check: string
  severity: TrustSeverity
  detail: string
}

export type TrustOutcome = 'live_clean' | 'live_with_tips' | 'held_hard_flag'

/** Soft checks the vision/price model is allowed to return. Severity is forced to soft. */
const AGENT_SOFT_CHECKS = new Set(['photo_mismatch', 'price_outlier'])

const PHONE_PATTERN = /\b(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|biz|info)\b/i

export function routeTrustChecks(checks: TrustCheck[]): TrustOutcome {
  if (checks.some(check => check.severity === 'hard')) return 'held_hard_flag'
  if (checks.some(check => check.severity === 'soft')) return 'live_with_tips'
  return 'live_clean'
}

/**
 * A major edit never pulls a live listing back into review.
 * The caller re-runs trust checks in the background and leaves status as-is.
 */
export function listingStatusAfterMajorEdit(status: string): string {
  return status
}

export function webhookShouldRunTrustCheck(input: {
  trigger?: string | null
  status?: string | null
  previousStatus?: string | null
  lastMajorEditAt?: string | null
  previousLastMajorEditAt?: string | null
}): boolean {
  if (input.trigger === 'trust_check') return true
  if (input.status === 'active' && input.previousStatus !== 'active') return true
  if (
    input.status === 'active'
    && input.previousStatus === 'active'
    && Boolean(input.lastMajorEditAt)
    && input.lastMajorEditAt !== input.previousLastMajorEditAt
  ) {
    return true
  }
  return false
}

/** Drop unknown checks. Model output cannot create a hard hold. */
export function normalizeAgentChecks(raw: unknown): TrustCheck[] {
  if (!Array.isArray(raw)) return []
  const checks: TrustCheck[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as { check?: unknown; detail?: unknown }
    if (typeof row.check !== 'string' || !AGENT_SOFT_CHECKS.has(row.check)) continue
    const detail = typeof row.detail === 'string' ? row.detail.trim() : ''
    if (!detail) continue
    checks.push({ check: row.check, severity: 'soft', detail })
  }
  return checks
}

export function mergeTrustChecks(serverChecks: TrustCheck[], agentChecks: TrustCheck[]): TrustCheck[] {
  const byName = new Map<string, TrustCheck>()
  for (const check of agentChecks) byName.set(check.check, check)
  for (const check of serverChecks) byName.set(check.check, check)
  return Array.from(byName.values())
}

export function contactSpamCheck(title: string, description: string): TrustCheck | null {
  const text = `${title}\n${description}`
  const hits: string[] = []
  if (PHONE_PATTERN.test(text)) hits.push('a phone number')
  if (URL_PATTERN.test(text)) hits.push('a web link')
  if (hits.length === 0) return null
  return {
    check: 'contact_spam',
    severity: 'soft',
    detail: `The title or description includes ${hits.join(' and ')}. Buyers can reach you from the listing page, so you can take that out.`,
  }
}

export function missingYearMakeModelCheck(input: {
  year: number | null
  manufacturer: string | null
  model: string | null
}): TrustCheck | null {
  const missing: string[] = []
  if (input.year == null) missing.push('year')
  if (!input.manufacturer?.trim()) missing.push('make')
  if (!input.model?.trim()) missing.push('model')
  if (missing.length === 0) return null
  return {
    check: 'missing_year_make_model',
    severity: 'soft',
    detail: `Adding ${missing.join(', ')} helps buyers find this listing.`,
  }
}

export function prohibitedItemCheck(title: string, description: string): TrustCheck | null {
  const match = matchProhibitedItem(`${title}\n${description}`)
  if (!match) return null
  return {
    check: 'prohibited_item',
    severity: 'hard',
    detail: `This listing looks like it offers ${match.label.toLowerCase()} (${match.id}), which cannot be sold here.`,
  }
}

export function duplicatePhotoCheck(hasForeignDuplicate: boolean): TrustCheck | null {
  if (!hasForeignDuplicate) return null
  return {
    check: 'duplicate_photos',
    severity: 'hard',
    detail: 'A photo on this listing is identical to a photo on another seller\'s listing.',
  }
}

/** Off unless PHOTO_REUSE_CHECK_ENABLED is the string "true". */
export function isPhotoReuseCheckEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.PHOTO_REUSE_CHECK_ENABLED === 'true'
}

/** When the flag is off, a matching hash produces no trust check at all. */
export function photoReuseTrustCheck(
  enabled: boolean,
  hasForeignDuplicate: boolean,
): TrustCheck | null {
  if (!enabled) return null
  return duplicatePhotoCheck(hasForeignDuplicate)
}

export function hardFlagComment(checks: TrustCheck[]): string {
  const hard = checks.filter(check => check.severity === 'hard')
  const text = hard.map(check => `${check.check}: ${check.detail}`).join(' ')
  if (text.trim().length >= 20) return text
  return `${text} Please review this listing before it stays live.`.trim()
}
