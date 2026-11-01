/**
 * Listing publish and trust-check rules. No network.
 * Usage: npx tsx scripts/test-listing-trust-rules.ts
 */

import assert from 'node:assert/strict'
import { sellerWritableListingStatus } from '../src/lib/listings/sellerListingStatus'
import { verbatimListingDescription } from '../src/lib/listings/verbatimDescription'
import { resolvePublishStatus } from '../src/lib/listings/publishStatus'
import { matchProhibitedItem } from '../src/lib/listings/prohibited'
import {
  contactSpamCheck,
  hardFlagComment,
  isPhotoReuseCheckEnabled,
  photoReuseTrustCheck,
  listingStatusAfterMajorEdit,
  mergeTrustChecks,
  missingYearMakeModelCheck,
  normalizeAgentChecks,
  prohibitedItemCheck,
  routeTrustChecks,
  webhookShouldRunTrustCheck,
} from '../src/lib/listings/trustChecks'
import { SAVE_LISTING_TOOL } from '../src/lib/listings/generateListingSchema'
import { buildSystemPrompt } from '../src/lib/listings/generatePrompt'

const prompt = buildSystemPrompt({
  industries: [],
  categories: [],
  countries: [],
  states: [],
})

assert.equal(sellerWritableListingStatus('draft'), 'draft')
for (const blocked of ['active', 'pending_review', 'sold', 'removed', 'flagged', '', null, 1]) {
  assert.equal(sellerWritableListingStatus(blocked), null, `status ${String(blocked)} is ignored`)
}

assert.equal(verbatimListingDescription('  Got about 200 joints.\n- 5 inch pipe  '), 'Got about 200 joints.\n- 5 inch pipe')
assert.equal(
  verbatimListingDescription('I\'m selling a rifle rack... wait no, a pipe rack.'),
  'I\'m selling a rifle rack... wait no, a pipe rack.',
)

assert.equal(resolvePublishStatus(false), 'active')
assert.equal(resolvePublishStatus(true), 'pending_review')

assert.equal(listingStatusAfterMajorEdit('active'), 'active')
assert.equal(listingStatusAfterMajorEdit('pending_review'), 'pending_review')
assert.equal(listingStatusAfterMajorEdit('draft'), 'draft')

assert.equal(routeTrustChecks([]).valueOf(), 'live_clean')
assert.equal(routeTrustChecks([
  { check: 'missing_year_make_model', severity: 'soft', detail: 'Add year.' },
]), 'live_with_tips')
assert.equal(routeTrustChecks([
  { check: 'contact_spam', severity: 'soft', detail: 'Has a phone number.' },
  { check: 'prohibited_item', severity: 'hard', detail: 'Firearms are not allowed here.' },
]), 'held_hard_flag')

assert.equal(matchProhibitedItem('2019 Caterpillar 336 excavator, low hours') , null)
assert.equal(matchProhibitedItem('explosive-proof junction box for a rig'), null)
assert.equal(matchProhibitedItem('Selling a shotgun and a pump jack')?.id, 'firearms')
assert.equal(matchProhibitedItem('Case of dynamite on a flatbed')?.id, 'explosives')
assert.ok(prohibitedItemCheck('Drill pipe', 'Range 2, yellow band') == null)
assert.equal(prohibitedItemCheck('Handgun', 'Barely used')?.severity, 'hard')

assert.equal(isPhotoReuseCheckEnabled({}), false)
assert.equal(isPhotoReuseCheckEnabled({ PHOTO_REUSE_CHECK_ENABLED: '' }), false)
assert.equal(isPhotoReuseCheckEnabled({ PHOTO_REUSE_CHECK_ENABLED: 'false' }), false)
assert.equal(isPhotoReuseCheckEnabled({ PHOTO_REUSE_CHECK_ENABLED: 'TRUE' }), false)
assert.equal(isPhotoReuseCheckEnabled({ PHOTO_REUSE_CHECK_ENABLED: 'true' }), true)
assert.equal(photoReuseTrustCheck(false, true), null)
assert.equal(photoReuseTrustCheck(true, false), null)
assert.equal(photoReuseTrustCheck(true, true)?.severity, 'hard')
const reuseOff = [
  photoReuseTrustCheck(false, true),
  prohibitedItemCheck('Handgun', 'for sale'),
].filter((check): check is NonNullable<ReturnType<typeof photoReuseTrustCheck>> => check != null)
assert.equal(reuseOff.some(check => check.check === 'duplicate_photos'), false)
assert.equal(routeTrustChecks(reuseOff), 'held_hard_flag')
assert.equal(routeTrustChecks([photoReuseTrustCheck(true, true)!]), 'held_hard_flag')

assert.equal(contactSpamCheck('2019 Kenworth', 'Located in Odessa. Call me.') , null)
assert.equal(contactSpamCheck('Call 432-555-0199', 'Pipe')?.check, 'contact_spam')
assert.equal(contactSpamCheck('Excavator', 'See example.com for photos')?.check, 'contact_spam')
assert.equal(missingYearMakeModelCheck({ year: 2019, manufacturer: 'Cat', model: '336' }), null)
assert.ok(missingYearMakeModelCheck({ year: null, manufacturer: 'Cat', model: '336' })?.detail.includes('year'))

const agent = normalizeAgentChecks([
  { check: 'price_outlier', severity: 'hard', detail: 'This price is nonsense.' },
  { check: 'prohibited_item', severity: 'hard', detail: 'The model tried to invent a hard flag.' },
  { check: 'photo_mismatch', severity: 'soft', detail: 'Photos show a truck, title says a dozer.' },
  { check: 'photo_mismatch', severity: 'soft', detail: '' },
])
assert.deepEqual(agent.map(check => check.severity), ['soft', 'soft'])
assert.deepEqual(agent.map(check => check.check), ['price_outlier', 'photo_mismatch'])

const merged = mergeTrustChecks(
  [prohibitedItemCheck('Dynamite', 'For sale')!],
  agent,
)
assert.equal(routeTrustChecks(merged), 'held_hard_flag')
assert.ok(hardFlagComment(merged).length >= 20)

assert.equal(webhookShouldRunTrustCheck({
  trigger: 'trust_check',
  status: 'pending_review',
  previousStatus: 'draft',
}), true)
assert.equal(webhookShouldRunTrustCheck({
  status: 'active',
  previousStatus: 'draft',
}), true)
assert.equal(webhookShouldRunTrustCheck({
  status: 'active',
  previousStatus: 'active',
  lastMajorEditAt: '2026-11-01T00:00:00Z',
  previousLastMajorEditAt: '2026-10-01T00:00:00Z',
}), true)
assert.equal(webhookShouldRunTrustCheck({
  status: 'pending_review',
  previousStatus: 'active',
}), false)
assert.equal(webhookShouldRunTrustCheck({
  status: 'active',
  previousStatus: 'active',
  lastMajorEditAt: '2026-11-01T00:00:00Z',
  previousLastMajorEditAt: '2026-11-01T00:00:00Z',
}), false)

const toolFields = Object.keys(SAVE_LISTING_TOOL.input_schema.properties)
assert.equal(toolFields.includes('description'), false)
assert.equal(prompt.includes('DESCRIPTION RULES'), false)
assert.equal(prompt.includes('Do not return a description field.'), true)

console.log('listing trust rules: all assertions passed')
