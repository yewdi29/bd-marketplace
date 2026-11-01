import { createHash } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { applyMajorChangeReview } from '@/lib/listings/applyMajorChangeReview'
import { canManageListing } from '@/lib/listings/canManageListing'
import { nextGalleryPosition } from '@/lib/listings/galleryPosition'
import type { ListingChangeSnapshot } from '@/lib/listings/detectMajorChange'
import {
  ALLOWED_LISTING_PHOTO_TYPES,
  MAX_LISTING_PHOTO_BYTES,
  MAX_LISTING_PHOTOS,
} from '@/lib/listings/listingPhotoUpload'

type Params = { params: { id: string } }

// POST /api/listings/[id]/images
// Accepts multipart/form-data with a single `file` field.
// Uploads to Supabase Storage bucket `listing-images` at path `{listing_id}/{filename}`.
// Inserts a record in listing_images and returns { image: { id, url } }.
export async function POST(request: NextRequest, { params }: Params) {
  const cookieStore = await cookies()
  const authClient = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } }
  )

  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const allowed = await canManageListing(authClient, params.id, user.id)
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data: listing } = await adminClient
    .from('listings')
    .select('seller_id, status')
    .eq('id', params.id)
    .single()

  if (!listing) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const statusBeforeEdit = listing.status as string

  const { data: existingImages } = await adminClient
    .from('listing_images')
    .select('id')
    .eq('listing_id', params.id)

  const oldSnapshot: ListingChangeSnapshot = {
    listing_images: existingImages ?? [],
  }

  const existingCount = existingImages?.length ?? 0
  if (existingCount >= MAX_LISTING_PHOTOS) {
    return NextResponse.json({ error: `Maximum of ${MAX_LISTING_PHOTOS} photos per listing` }, { status: 400 })
  }

  // Parse multipart form data
  const form = await request.formData()
  const file = form.get('file') as File | null

  if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })

  // Client converts HEIC and compresses to JPEG before upload; this is the
  // post-prepare safety net (also under Vercel's ~4.5 MB body limit).
  if (!ALLOWED_LISTING_PHOTO_TYPES.includes(file.type as (typeof ALLOWED_LISTING_PHOTO_TYPES)[number])) {
    return NextResponse.json({ error: 'Only PNG and JPG files are allowed' }, { status: 400 })
  }

  if (file.size > MAX_LISTING_PHOTO_BYTES) {
    return NextResponse.json(
      { error: 'Optimized photo must be under 4 MB — try a different image' },
      { status: 400 },
    )
  }

  const bytes = await file.arrayBuffer()
  const buffer = new Uint8Array(bytes)
  const contentHash = createHash('sha256').update(buffer).digest('hex')

  // Build a safe, unique storage path
  const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z]/g, '')
  const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const storagePath = `${params.id}/${safeName}`

  const { error: uploadError } = await adminClient.storage
    .from('listing-images')
    .upload(storagePath, buffer, { contentType: file.type, upsert: false })

  if (uploadError) {
    return NextResponse.json({ error: uploadError.message }, { status: 500 })
  }

  const { data: { publicUrl } } = adminClient.storage
    .from('listing-images')
    .getPublicUrl(storagePath)

  // First image in this listing is auto-primary
  const isPrimary = existingCount === 0
  const galleryPosition = await nextGalleryPosition(adminClient, params.id)

  const imageRow = {
    listing_id: params.id,
    storage_path: storagePath,
    url: publicUrl,
    sort_order: existingCount,
    is_primary: isPrimary,
    gallery_position: galleryPosition,
    content_hash: contentHash,
  }
  let { data: imgRecord, error: insertError } = await adminClient
    .from('listing_images')
    .insert(imageRow)
    .select('id, url, gallery_position')
    .single()

  if (insertError && /content_hash/i.test(insertError.message)) {
    console.warn('[listing images] content_hash column missing; photo saved without a hash')
    const { content_hash: _hash, ...withoutHash } = imageRow
    const retry = await adminClient
      .from('listing_images')
      .insert(withoutHash)
      .select('id, url, gallery_position')
      .single()
    imgRecord = retry.data
    insertError = retry.error
  }

  if (insertError) {
    // Clean up orphaned storage file
    await adminClient.storage.from('listing-images').remove([storagePath])
    return NextResponse.json({ error: insertError.message }, { status: 500 })
  }

  const { data: updatedImages } = await adminClient
    .from('listing_images')
    .select('id')
    .eq('listing_id', params.id)

  await applyMajorChangeReview(
    adminClient,
    params.id,
    oldSnapshot,
    { listing_images: updatedImages ?? [] },
    statusBeforeEdit,
  )

  return NextResponse.json({ image: imgRecord }, { status: 201 })
}

// DELETE /api/listings/[id]/images?imageId={imageId}
// Removes a single image from Storage and the listing_images table.
// Recalculates is_primary (lowest sort_order wins) after deletion.
export async function DELETE(request: NextRequest, { params }: Params) {
  const { searchParams } = new URL(request.url)
  const imageId = searchParams.get('imageId')
  if (!imageId) return NextResponse.json({ error: 'imageId is required' }, { status: 400 })

  const cookieStore = await cookies()
  const authClient = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } }
  )

  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const allowed = await canManageListing(authClient, params.id, user.id)
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data: listing } = await adminClient
    .from('listings')
    .select('seller_id, status')
    .eq('id', params.id)
    .single()

  if (!listing) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const statusBeforeEdit = listing.status as string

  const { data: existingImages } = await adminClient
    .from('listing_images')
    .select('id')
    .eq('listing_id', params.id)

  const oldSnapshot: ListingChangeSnapshot = {
    listing_images: existingImages ?? [],
  }

  // Get the image record
  const { data: img } = await adminClient
    .from('listing_images')
    .select('storage_path')
    .eq('id', imageId)
    .eq('listing_id', params.id)
    .single()

  if (!img) return NextResponse.json({ error: 'Image not found' }, { status: 404 })

  // Remove from Storage
  await adminClient.storage.from('listing-images').remove([img.storage_path])

  // Delete DB record
  await adminClient.from('listing_images').delete().eq('id', imageId)

  // Recalculate is_primary — set it on the image with lowest sort_order
  const { data: remaining } = await adminClient
    .from('listing_images')
    .select('id')
    .eq('listing_id', params.id)
    .order('sort_order', { ascending: true })
    .limit(1)

  if (remaining && remaining.length > 0) {
    await adminClient
      .from('listing_images')
      .update({ is_primary: true })
      .eq('id', remaining[0].id)
  }

  const { data: updatedImages } = await adminClient
    .from('listing_images')
    .select('id')
    .eq('listing_id', params.id)

  await applyMajorChangeReview(
    adminClient,
    params.id,
    oldSnapshot,
    { listing_images: updatedImages ?? [] },
    statusBeforeEdit,
  )

  return NextResponse.json({ success: true })
}
