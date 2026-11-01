'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useGlowBorder } from '@/hooks/useGlowBorder'
import ListingCardPreview from '@/components/listings/ListingCardPreview'
import type { ListingCardListing } from '@/components/listings/listingCardTypes'
import ListingTaxonomyFields, { FormField, inputCls, selectCls, SelectWrapper } from '@/components/listings/ListingTaxonomyFields'
import ListingMediaSection from '@/components/listings/ListingMediaSection'
import NewListingMobileFlow from '@/components/listings/NewListingMobileFlow'
import ListingDescriptionVoiceField from '@/components/listings/ListingDescriptionVoiceField'
import DozerAsciiLoader from '@/components/listings/DozerAsciiLoader'
import { runGenerateWithDozerProgress } from '@/lib/listings/runGenerateWithDozerProgress'
import { useListingVideos } from '@/hooks/useListingVideos'
import { useListingGallery } from '@/hooks/useListingGallery'
import {
  MAX_LISTING_PHOTOS,
  uploadListingPhotos,
} from '@/lib/listings/listingPhotoUpload'
import { saveGalleryOrder } from '@/lib/listings/listingGallery'
import {
  EMPTY_TAXONOMY_VALUES,
  useListingTaxonomy,
  type ListingTaxonomyFormValues,
} from '@/hooks/useListingTaxonomy'
import { useIsBelowLg } from '@/hooks/useIsBelowLg'
import {
  formatPriceInputValue,
  formatPriceNumberForInput,
  parsePriceInputValue,
} from '@/lib/formatPrice'
import { listingGenerateStep2Missing } from '@/lib/listings/listingGenerateStep2'
import { LISTING_CONDITION_OPTIONS } from '@/lib/listings/conditions'

const PRICE_UNITS = [
  { value: 'total', label: 'Total Price' },
  { value: 'per_foot', label: 'Per Foot' },
  { value: 'per_piece', label: 'Per Piece' },
  { value: 'per_ton', label: 'Per Ton' },
  { value: 'per_set', label: 'Per Set' },
  { value: 'per_meter', label: 'Per Meter' },
]

const STEP_LABELS = ['Describe', 'Review & Refine', 'Media', 'Publish']

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PhotoState {
  id: string
  url: string
  gallery_position?: number | null
}

export interface ListingForm {
  title: string
  category: string
  manufacturer: string
  model: string
  year: string
  condition: string
  price: string
  price_unit: string
  price_visible: boolean
  description: string
}

const EMPTY_FORM: ListingForm = {
  title: '',
  category: '',
  manufacturer: '',
  model: '',
  year: '',
  condition: '',
  price: '',
  price_unit: 'total',
  price_visible: true,
  description: '',
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface Props {
  onClose: () => void
  onSuccess: (toast?: string) => void
  /** Called when a draft row is gone (discard or failed resume) so dashboard can drop stale cards. */
  onDraftRemoved?: (listingId: string) => void
  /** Resume an in-progress step-1 draft (seller_prompt saved in specs). */
  resumeListingId?: string | null
}

// ─── Shared styles (re-exported from ListingTaxonomyFields where needed) ────────

// ─── Sub-components ───────────────────────────────────────────────────────────

// Progress breadcrumb
function Breadcrumb({ step }: { step: number }) {
  return (
    <div className="flex items-center justify-center gap-0 mb-8">
      {STEP_LABELS.map((label, i) => {
        const idx = i + 1
        const isCompleted = idx < step
        const isActive = idx === step

        return (
          <div key={label} className="flex items-center">
            {/* Step indicator */}
            <div className="flex flex-col items-center gap-1.5">
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center transition-colors"
                style={{
                  background: isCompleted ? '#1A1D20' : isActive ? '#FF6B35' : '#F0F0F0',
                  border: `2px solid ${isCompleted ? '#1A1D20' : isActive ? '#FF6B35' : '#D4D5D7'}`,
                }}
              >
                {isCompleted ? (
                  <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                ) : (
                  <span className="text-xs font-bold" style={{ color: isActive ? '#fff' : '#9A9DA2' }}>
                    {idx}
                  </span>
                )}
              </div>
              <span
                className="text-[11px] font-medium whitespace-nowrap"
                style={{ color: isActive ? '#FF6B35' : isCompleted ? '#1A1D20' : '#9A9DA2' }}
              >
                {label}
              </span>
            </div>

            {/* Connector line */}
            {i < STEP_LABELS.length - 1 && (
              <div
                className="w-12 h-px mx-1 mb-5 transition-colors"
                style={{ background: isCompleted ? '#1A1D20' : '#E8E9EA' }}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function NewListingModal({ onClose, onSuccess, onDraftRemoved, resumeListingId = null }: Props) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [listingId, setListingId] = useState<string | null>(null)
  const [prompt, setPrompt] = useState('')
  const [generating, setGenerating] = useState(false)
  const [generateProgress, setGenerateProgress] = useState(0)
  const [stepLoading, setStepLoading] = useState(false)
  const [discardConfirm, setDiscardConfirm] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState<ListingForm>(EMPTY_FORM)
  const [taxonomy, setTaxonomy] = useState<ListingTaxonomyFormValues>(EMPTY_TAXONOMY_VALUES)
  const [photos, setPhotos] = useState<PhotoState[]>([])
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [priceError, setPriceError] = useState('')

  const [upgradePrompt, setUpgradePrompt] = useState(false)
  const draftCreated = useRef(false)
  const router = useRouter()
  const isMobileFlow = useIsBelowLg()
  const taxonomyData = useListingTaxonomy()
  const {
    videos,
    rejectedVideos,
    loading: videosLoading,
    canAddVideo,
    activeVideoCount,
    addVideo,
    removeVideo,
    mergeVideosFromGallery,
  } = useListingVideos(listingId)

  const { galleryItems, handleReorder } = useListingGallery({
    listingId,
    photos,
    setPhotos,
    videos,
    mergeVideosFromGallery,
  })

  const [promptFocused, setPromptFocused] = useState(false)

  // ── AI prompt canvas glow — active on focus only (matches SearchBar) ───────
  const promptCanvasRef    = useRef<HTMLCanvasElement>(null)
  const promptContainerRef = useRef<HTMLDivElement>(null)
  const { onFocus: promptGlowFocus, onBlur: promptGlowBlur } = useGlowBorder(
    promptCanvasRef,
    promptContainerRef,
    { burstSpeed: 0.8, settleSpeed: 0.12, arcLen: 80, borderRadius: 10 },
  )

  function handlePromptFocus() {
    setPromptFocused(true)
    promptGlowFocus()
  }

  function handlePromptBlur() {
    setPromptFocused(false)
    promptGlowBlur()
  }

  // Create draft on mount — or resume an existing step-1 draft.
  useEffect(() => {
    if (draftCreated.current) return
    draftCreated.current = true

    if (resumeListingId) {
      const supabase = createClient()
      void (async () => {
        try {
          const { data, error } = await supabase
            .from('listings')
            .select('id, status, specs')
            .eq('id', resumeListingId)
            .single()
          if (error || !data || data.status !== 'draft') {
            setError('Could not resume this draft. Please try again.')
            onDraftRemoved?.(resumeListingId)
            return
          }
          setListingId(data.id)
          const specs = data.specs as Record<string, string> | null
          if (specs?.seller_prompt) setPrompt(specs.seller_prompt)
          setStep(1)
        } catch {
          setError('Network error. Please try again.')
        }
      })()
      return
    }

    fetch('/api/listings/draft', { method: 'POST' })
      .then(r => r.json())
      .then((d: { listing_id?: string; error?: string; upgrade?: boolean }) => {
        if (d.listing_id) {
          setListingId(d.listing_id)
        } else if (d.upgrade) {
          setUpgradePrompt(true)
          setError(d.error ?? 'Upgrade your membership for more listings.')
        } else {
          setError(d.error ?? 'Could not start a new listing. Please try again.')
        }
      })
      .catch(() => setError('Network error. Please try again.'))
  }, [resumeListingId, onDraftRemoved])

  // ── Step 1: Generate ────────────────────────────────────────────────────────

  async function handleGenerate() {
    if (!listingId) return
    setGenerating(true)
    setGenerateProgress(0)
    setError('')

    try {
      const data = await runGenerateWithDozerProgress(async () => {
        const res = await fetch('/api/listings/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, listing_id: listingId }),
        })
        const json = await res.json() as {
          listing?: Partial<ListingForm & {
            price: number
            price_visible: boolean
            country_id?: string | null
            region_id?: string | null
            state_id?: string | null
            industry_id?: string | null
            category_id?: string | null
            city_id?: string | null
            location_city?: string | null
            location_state?: string | null
          }>
          error?: string
        }

        if (!res.ok || !json.listing) {
          throw new Error(json.error ?? 'Generation failed. Please try again.')
        }
        return json.listing
      }, setGenerateProgress)

      const l = data
      setForm({
        title: l.title ?? '',
        category: l.category ?? '',
        manufacturer: l.manufacturer ?? '',
        model: l.model ?? '',
        year: l.year != null ? String(l.year) : '',
        condition: l.condition ?? '',
        price: l.price != null && l.price > 0 ? formatPriceNumberForInput(l.price) : '',
        price_unit: (l as { price_unit?: string }).price_unit ?? 'total',
        price_visible: l.price_visible !== false,
        description: l.description ?? '',
      })
      setTaxonomy({
        country_id: l.country_id ?? '',
        region_id: l.region_id ?? '',
        state_id: l.state_id ?? '',
        industry_id: l.industry_id ?? '',
        category_id: l.category_id ?? '',
        city_id: l.city_id ? l.city_id : (l.location_city ? 'other' : ''),
        location_city: l.location_city ?? '',
        location_state: l.location_state ?? '',
      })
      setStep(2)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.')
    } finally {
      setGenerating(false)
      setGenerateProgress(0)
    }
  }

  // ── Step 2: Save fields ─────────────────────────────────────────────────────

  function step2MissingFields(): string[] {
    return listingGenerateStep2Missing({
      title: form.title,
      condition: form.condition,
      price: form.price,
      industryId: taxonomy.industry_id,
      categoryId: taxonomy.category_id,
      countryId: taxonomy.country_id,
      stateId: taxonomy.state_id,
      countrySlug: taxonomyData.getCountrySlug(taxonomy.country_id),
      countryHasSubdivisions: taxonomyData.needsSubdivisionStep(taxonomy.country_id),
    })
  }

  function validateStep2(): boolean {
    const missing = step2MissingFields()
    if (missing.length === 0) {
      setPriceError('')
      return true
    }
    setError(`Complete all required fields before continuing: ${missing.join(', ')}.`)
    if (missing.includes('Price')) {
      setPriceError('Price is required to continue.')
    } else {
      setPriceError('')
    }
    return false
  }

  function validatePrice(): boolean {
    if (!form.price || parsePriceInputValue(form.price) <= 0) {
      setPriceError('Price is required to publish your listing.')
      return false
    }
    setPriceError('')
    return true
  }

  async function handleSaveFields() {
    if (!listingId) return
    if (!validateStep2()) return
    setStepLoading(true)
    setError('')

    try {
      const res = await fetch(`/api/listings/${listingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          ...taxonomy,
          price: parsePriceInputValue(form.price),
          year: form.year ? parseInt(form.year) : null,
        }),
      })
      if (!res.ok) {
        const d = await res.json() as { error?: string }
        setError(d.error ?? 'Save failed. Please try again.')
        return
      }
      setStep(3)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setStepLoading(false)
    }
  }

  // ── Step 3: Photos ──────────────────────────────────────────────────────────

  async function handleFileSelect(files: FileList) {
    if (!listingId) return
    const remaining = MAX_LISTING_PHOTOS - photos.length
    if (remaining <= 0) return

    setUploadingPhoto(true)
    setError('')

    const { uploaded, errors } = await uploadListingPhotos(
      listingId,
      Array.from(files),
      remaining,
    )

    if (uploaded.length > 0) {
      setPhotos(prev => [
        ...prev,
        ...uploaded.map(image => ({
          id: image.id,
          url: image.url,
          gallery_position: image.gallery_position ?? prev.length,
        })),
      ])
    }

    if (errors.length > 0) {
      setError(errors.join(' '))
    }

    setUploadingPhoto(false)
  }

  async function handleRemovePhoto(imageId: string) {
    if (!listingId) return
    const index = photos.findIndex(p => p.id === imageId)
    const removed = photos[index]
    if (index === -1 || !removed) return

    setPhotos(prev => prev.filter(p => p.id !== imageId))

    try {
      const res = await fetch(`/api/listings/${listingId}/images?imageId=${imageId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
    } catch {
      setPhotos(prev => {
        const next = [...prev]
        next.splice(index, 0, removed)
        return next
      })
      setError('Could not remove photo. Please try again.')
    }
  }

  async function handleSavePhotos() {
    if (!listingId) return

    setStepLoading(true)
    setError('')

    try {
      if (galleryItems.length > 0) {
        const orderResult = await saveGalleryOrder(listingId, galleryItems)
        if (!orderResult.ok) {
          setError(orderResult.error)
          return
        }
      }
      setStep(4)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setStepLoading(false)
    }
  }

  async function handleGalleryReorder(items: Parameters<typeof handleReorder>[0]) {
    const reorderError = await handleReorder(items)
    if (reorderError) setError(reorderError)
  }

  async function handleRemoveVideo(videoId: string): Promise<string | null> {
    const removeError = await removeVideo(videoId)
    if (removeError) setError(removeError)
    return removeError
  }

  async function handleSaveAsDraft() {
    if (!listingId) return
    if (step === 2 && !validatePrice()) return
    setStepLoading(true)
    setError('')

    const body: Record<string, unknown> = { status: 'draft' }
    if (prompt.trim()) {
      body.specs = { seller_prompt: prompt.trim() }
    }

    try {
      const res = await fetch(`/api/listings/${listingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const d = await res.json() as { error?: string }
        setError(d.error ?? 'Save failed. Please try again.')
        return
      }
      onSuccess('Draft saved')
      onClose()
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setStepLoading(false)
    }
  }

  async function handlePublish() {
    if (!listingId) return
    setStepLoading(true)
    setError('')

    const res = await fetch(`/api/listings/${listingId}/publish`, { method: 'PATCH' })
    const data = await res.json() as { error?: string; status?: string }
    if (!res.ok) {
      setError(data.error ?? 'Publish failed. Please try again.')
      setStepLoading(false)
      return
    }

    setStepLoading(false)
    onSuccess(data.status === 'pending_review' ? 'We\u2019re taking a quick look' : 'Your listing is live!')
    onClose()
  }

  // ── Discard ────────────────────────────────────────────────────────────────

  const handleDiscard = useCallback(async () => {
    if (listingId) {
      const res = await fetch(`/api/listings/${listingId}`, { method: 'DELETE' })
      if (res.ok) {
        onSuccess()
        return
      }
      setError('Could not discard draft. Please try again.')
      setDiscardConfirm(false)
      return
    }
    onClose()
  }, [listingId, onClose, onSuccess])

  function handleCloseAttempt() {
    if (step === 1 && !prompt.trim()) {
      handleDiscard()
      return
    }
    setDiscardConfirm(true)
  }

  // ── Navigation ─────────────────────────────────────────────────────────────

  function handleBack() {
    setError('')
    setStep(prev => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : prev))
  }

  function handleNext() {
    setError('')
    if (step === 1) handleGenerate()
    else if (step === 2) handleSaveFields()
    else if (step === 3) handleSavePhotos()
  }

  const nextLabel =
    step === 1 ? (generating ? 'Generating…' : 'Generate Listing →')
    : step === 4 ? null
    : stepLoading ? 'Saving…'
    : step === 3 ? 'Review Listing →'
    : 'Next →'

  const nextDisabled =
    (step === 1 && (generating || prompt.trim().length < 10)) ||
    (step === 2 && step2MissingFields().length > 0) ||
    stepLoading

  const previewListing = useMemo((): ListingCardListing => {
    const categoryRow = taxonomyData.categories.find(c => c.id === taxonomy.category_id)
    const categorySlug = categoryRow?.slug ?? form.category ?? 'other'
    const previewCountry = taxonomyData.countries.find(c => c.id === taxonomy.country_id)

    return {
      id: listingId ?? 'preview',
      slug: null,
      title: form.title || 'Untitled Draft',
      category: categorySlug,
      category_name: categoryRow?.name ?? null,
      price: parsePriceInputValue(form.price),
      price_unit: form.price_unit,
      price_visible: form.price_visible,
      location_city: taxonomy.location_city || null,
      location_state: taxonomy.location_state || null,
      created_at: '1970-01-01T00:00:00.000Z',
      listing_images: photos.map((p, i) => ({
        url: p.url,
        is_primary: i === 0,
        alt_text: form.title || null,
      })),
      countries: previewCountry
        ? { name: previewCountry.name, iso_code: previewCountry.iso_code }
        : null,
    }
  }, [taxonomyData.categories, taxonomyData.countries, taxonomy, form, photos, listingId])

  // ── Render ─────────────────────────────────────────────────────────────────

  if (isMobileFlow) {
    return (
      <NewListingMobileFlow
        onClose={onClose}
        listingId={listingId}
        step={step}
        setStep={setStep}
        prompt={prompt}
        setPrompt={setPrompt}
        generating={generating}
        generateProgress={generateProgress}
        stepLoading={stepLoading}
        error={error}
        upgradePrompt={upgradePrompt}
        form={form}
        setForm={setForm}
        taxonomy={taxonomy}
        setTaxonomy={setTaxonomy}
        photos={photos}
        uploadingPhoto={uploadingPhoto}
        galleryItems={galleryItems}
        canAddPhoto={photos.length < MAX_LISTING_PHOTOS}
        canAddVideo={canAddVideo}
        activeVideoCount={activeVideoCount}
        rejectedVideos={rejectedVideos}
        videosLoading={videosLoading}
        onReorder={handleGalleryReorder}
        onAddVideo={addVideo}
        onRemoveVideo={handleRemoveVideo}
        onVideoError={setError}
        priceError={priceError}
        setPriceError={setPriceError}
        promptContainerRef={promptContainerRef}
        promptCanvasRef={promptCanvasRef}
        promptFocused={promptFocused}
        onPromptFocus={handlePromptFocus}
        onPromptBlur={handlePromptBlur}
        handleGenerate={handleGenerate}
        handleSaveFields={handleSaveFields}
        handleSavePhotos={handleSavePhotos}
        handlePublish={handlePublish}
        handleSaveAsDraft={handleSaveAsDraft}
        handleDiscard={handleDiscard}
        handleRemovePhoto={handleRemovePhoto}
        handleFileSelect={handleFileSelect}
        step2Complete={step2MissingFields().length === 0}
        router={router}
      />
    )
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)' }}>
      <div
        className="relative w-full bg-white flex flex-col"
        style={{ maxWidth: '720px', borderRadius: '20px', maxHeight: '90vh', boxShadow: '0 32px 80px rgba(0,0,0,0.20)' }}
      >
        {/* ── Discard confirmation overlay ── */}
        {discardConfirm && (
          <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[20px]" style={{ background: 'rgba(255,255,255,0.96)', backdropFilter: 'blur(4px)' }}>
            <div className="text-center px-8 max-w-xs">
              <div className="w-12 h-12 rounded-full bg-[#FEE2E2] flex items-center justify-center mx-auto mb-4">
                <svg className="w-6 h-6 text-[#DC2626]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </div>
              <h3 className="font-sans font-bold text-lg text-ink mb-2" style={{ letterSpacing: '-0.02em' }}>
                Discard this listing?
              </h3>
              <p className="text-sm text-ink-2 mb-6 leading-relaxed">
                All content and uploaded photos will be permanently deleted.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDiscardConfirm(false)}
                  className="flex-1 py-2.5 text-sm font-bold text-ink border border-[#D4D5D7] rounded-pill hover:border-ink transition-colors"
                >
                  Keep Editing
                </button>
                <button
                  onClick={handleDiscard}
                  className="flex-1 py-2.5 text-sm font-bold text-white bg-[#DC2626] rounded-pill hover:bg-[#B91C1C] transition-colors"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Fixed header ── */}
        <div className="shrink-0 px-8 pt-7 pb-0">
          {/* X close button */}
          <button
            onClick={handleCloseAttempt}
            className="absolute top-5 right-5 w-8 h-8 flex items-center justify-center rounded-full hover:bg-bg text-ink-3 hover:text-ink transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>

          <Breadcrumb step={step} />
        </div>

        {/* ── Scrollable content ── */}
        <div className="flex-1 overflow-y-auto px-8 pb-4">

          {/* Error banner */}
          {error && (
            <div className="mb-4 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3">
              {upgradePrompt ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-sans text-red-600">{error}</p>
                  <button
                    onClick={() => { onClose(); router.push('/dashboard/upgrade') }}
                    className="shrink-0 px-3 py-1.5 text-xs font-bold text-white rounded-pill transition-colors"
                    style={{ background: '#FF6B35', boxShadow: '0 2px 8px rgba(255,107,53,0.30)' }}
                  >
                    Upgrade
                  </button>
                </div>
              ) : (
                <p className="text-sm font-sans text-red-600">{error}</p>
              )}
            </div>
          )}

          {/* ─────── STEP 1: Describe ─────── */}
          {step === 1 && (
            <div>
              {generating ? (
                <div>
                  <h2 className="font-sans font-bold text-[22px] text-ink mb-1" style={{ letterSpacing: '-0.02em' }}>
                    Building your listing
                  </h2>
                  <p className="text-sm text-ink-2 mb-4 leading-relaxed">
                    Our AI is extracting details from your description.
                  </p>
                  <div
                    className="rounded-[10px] border border-[#E8E9EA] overflow-hidden"
                    style={{ height: 360 }}
                  >
                    <DozerAsciiLoader progress={generateProgress} />
                  </div>
                </div>
              ) : (
                <>
                  <h2 className="font-sans font-bold text-[22px] text-ink mb-1" style={{ letterSpacing: '-0.02em' }}>
                    Describe your equipment
                  </h2>
                  <p className="text-sm text-ink-2 mb-5 leading-relaxed">
                    Just talk to us like you would a buyer. Our AI will extract all the details and build your listing.
                  </p>
                  <ListingDescriptionVoiceField
                    value={prompt}
                    onChange={setPrompt}
                    onFocus={handlePromptFocus}
                    onBlur={handlePromptBlur}
                    placeholder="Describe your equipment in your own words — what it is, condition, specs, price, and location. Just talk to us like you would a buyer."
                    className="focus:outline-none focus:ring-0"
                    style={{
                      minHeight: '200px',
                      borderColor: promptFocused ? 'transparent' : '#E8E9EA',
                      display: 'block',
                      transition: 'border-color 0.15s',
                    }}
                    glowContainerRef={promptContainerRef}
                    glowUnderlay={
                      <canvas
                        ref={promptCanvasRef}
                        style={{ position: 'absolute', zIndex: 0, pointerEvents: 'none' }}
                      />
                    }
                  />
                </>
              )}
            </div>
          )}

          {/* ─────── STEP 2: Review & Refine ─────── */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="font-sans font-bold text-[22px] text-ink mb-1" style={{ letterSpacing: '-0.02em' }}>
                  Review & refine
                </h2>
                <p className="text-sm text-ink-2 mb-5">
                  Your listing was generated by AI. Edit any field before continuing.
                </p>
              </div>

              {/* Title */}
              <FormField label="Title" required>
                <input
                  type="text"
                  value={form.title}
                  onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                  className={inputCls}
                  placeholder="e.g. 2018 National 12P-160 Drilling Rig"
                />
              </FormField>

              {/* Condition */}
              <FormField label="Condition" required>
                <SelectWrapper>
                  <select
                    value={form.condition}
                    onChange={e => setForm(f => ({ ...f, condition: e.target.value }))}
                    className={selectCls}
                  >
                    <option value="">Select condition</option>
                    {LISTING_CONDITION_OPTIONS.map(c => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </SelectWrapper>
              </FormField>

              {/* Industry, Category, Country, City, State */}
              <ListingTaxonomyFields
                values={taxonomy}
                onChange={setTaxonomy}
                required
              />

              {/* Manufacturer + Model row */}
              <div className="grid grid-cols-2 gap-4">
                <FormField label="Manufacturer" optional>
                  <input
                    type="text"
                    value={form.manufacturer}
                    onChange={e => setForm(f => ({ ...f, manufacturer: e.target.value }))}
                    className={inputCls}
                    placeholder="e.g. National, Gardner Denver"
                  />
                </FormField>
                <FormField label="Model" optional>
                  <input
                    type="text"
                    value={form.model}
                    onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
                    className={inputCls}
                    placeholder="e.g. 12P-160"
                  />
                </FormField>
              </div>

              {/* Year */}
              <FormField label="Year" optional>
                <input
                  type="number"
                  value={form.year}
                  onChange={e => setForm(f => ({ ...f, year: e.target.value }))}
                  className={`${inputCls} font-mono`}
                  placeholder="e.g. 2018"
                  min={1900}
                  max={new Date().getFullYear() + 1}
                />
              </FormField>

              {/* Price + unit + visibility toggle */}
              <FormField label="Price (USD)" required>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3 text-sm font-sans pointer-events-none">$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.price}
                      onChange={e => {
                        setForm(f => ({ ...f, price: formatPriceInputValue(e.target.value) }))
                        if (priceError) setPriceError('')
                      }}
                      className={`${inputCls} pl-7 font-mono ${priceError ? 'border-orange focus:ring-orange/20' : ''}`}
                      placeholder="0"
                    />
                  </div>
                  <SelectWrapper>
                    <select
                      value={form.price_unit}
                      onChange={e => setForm(f => ({ ...f, price_unit: e.target.value }))}
                      className={`${selectCls} min-w-[148px] shrink-0`}
                    >
                      {PRICE_UNITS.map(u => (
                        <option key={u.value} value={u.value}>{u.label}</option>
                      ))}
                    </select>
                  </SelectWrapper>
                </div>
                {/* Helper text */}
                <p style={{ fontSize: '12px', color: '#9A9DA2', lineHeight: 1.5, marginTop: '6px' }}>
                  A listed price significantly improves your listing&apos;s visibility in search results. If you prefer not to display it publicly, toggle &ldquo;Contact for price&rdquo; below.
                </p>
                {/* Inline price error */}
                {priceError && (
                  <p className="text-orange font-sans" style={{ fontSize: '12px', marginTop: '4px' }}>
                    {priceError}
                  </p>
                )}
                {/* Price visible toggle */}
                <label className="flex items-center gap-3 cursor-pointer select-none mt-2.5">
                  <button
                    type="button"
                    onClick={() => setForm(f => ({ ...f, price_visible: !f.price_visible }))}
                    className="relative inline-flex shrink-0 cursor-pointer"
                    style={{ width: '36px', height: '20px' }}
                  >
                    <div
                      className="w-full h-full rounded-pill transition-colors"
                      style={{ background: form.price_visible ? '#FF6B35' : '#D4D5D7' }}
                    />
                    <div
                      className="absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-transform"
                      style={{ transform: form.price_visible ? 'translateX(18px)' : 'translateX(2px)' }}
                    />
                  </button>
                  <span className="text-sm text-ink-2">
                    {form.price_visible ? 'Price visible to buyers' : 'Show "Contact for price" instead'}
                  </span>
                </label>
              </FormField>

              {/* Description */}
              <FormField label="Description" optional>
                <textarea
                  value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  className={`${inputCls} resize-y leading-relaxed`}
                  style={{ minHeight: '120px' }}
                  placeholder="Detailed equipment description for buyers…"
                />
              </FormField>
            </div>
          )}

          {/* ─────── STEP 3: Photos & Video ─────── */}
          {step === 3 && (
            <div>
              <h2 className="font-sans font-bold text-[22px] text-ink mb-1" style={{ letterSpacing: '-0.02em' }}>
                Media
              </h2>

              <ListingMediaSection
                listingId={listingId}
                photos={photos}
                galleryItems={galleryItems}
                uploadingPhoto={uploadingPhoto}
                canAddPhoto={photos.length < MAX_LISTING_PHOTOS}
                canAddVideo={canAddVideo}
                activeVideoCount={activeVideoCount}
                rejectedVideos={rejectedVideos}
                videosLoading={videosLoading}
                onReorder={handleGalleryReorder}
                onFileSelect={handleFileSelect}
                onAddVideo={addVideo}
                onRemovePhoto={(id) => { void handleRemovePhoto(id) }}
                onRemoveVideo={handleRemoveVideo}
                onError={setError}
              />
            </div>
          )}

          {/* ─────── STEP 4: Review & Publish ─────── */}
          {step === 4 && (
            <div>
              <h2 className="font-sans font-bold text-[22px] text-ink mb-1 text-center" style={{ letterSpacing: '-0.02em' }}>
                Ready to publish?
              </h2>
              <p className="text-sm text-ink-2 mb-5 text-center">
                Here&apos;s how your listing will appear on the marketplace.
              </p>

              {/* Preview card — constrained width, centered */}
              <div style={{ maxWidth: '282px', margin: '0 auto' }}>
                <ListingCardPreview listing={previewListing} />
              </div>
            </div>
          )}
        </div>

        {/* ── Fixed footer ── */}
        <div className="shrink-0 border-t border-[#E8E9EA] px-8 py-4">
          {step === 4 ? (
            <div className="flex items-center gap-3">
              <button
                onClick={handleBack}
                disabled={stepLoading}
                className="px-5 py-2.5 text-sm font-bold text-ink-2 border border-[#D4D5D7] rounded-pill hover:border-ink hover:text-ink transition-colors disabled:opacity-40"
              >
                ← Back
              </button>
              <div className="flex-1 flex items-center justify-end gap-3">
                <button
                  onClick={handleSaveAsDraft}
                  disabled={stepLoading}
                  className="px-5 py-2.5 text-sm font-bold text-ink border border-[#D4D5D7] rounded-pill hover:border-ink transition-colors disabled:opacity-40"
                >
                  {stepLoading ? 'Saving…' : 'Save as Draft'}
                </button>
                <button
                  onClick={handlePublish}
                  disabled={stepLoading}
                  className="px-6 py-2.5 text-sm font-bold text-white bg-orange rounded-pill hover:bg-orange-lt transition-colors disabled:opacity-40"
                  style={{ boxShadow: '0 4px 16px rgba(255,107,53,0.30)' }}
                >
                  {stepLoading ? 'Publishing…' : 'Publish Listing'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              {step > 1 ? (
                <button
                  onClick={handleBack}
                  disabled={generating || stepLoading}
                  className="px-5 py-2.5 text-sm font-bold text-ink-2 border border-[#D4D5D7] rounded-pill hover:border-ink hover:text-ink transition-colors disabled:opacity-40"
                >
                  ← Back
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                {/* Save as Draft — step 1 when prompt has text, or step 2+ */}
                {(step >= 2 || prompt.trim().length > 0) && (
                  <button
                    onClick={handleSaveAsDraft}
                    disabled={stepLoading || !listingId}
                    className="px-4 py-2.5 text-sm font-bold text-ink border border-[#D4D5D7] rounded-pill hover:border-ink transition-colors disabled:opacity-40"
                  >
                    {stepLoading ? 'Saving…' : 'Save as Draft'}
                  </button>
                )}

                <button
                  onClick={handleNext}
                  disabled={nextDisabled}
                  className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-orange rounded-pill hover:bg-orange-lt transition-colors disabled:opacity-40"
                  style={{ boxShadow: nextDisabled ? 'none' : '0 4px 16px rgba(255,107,53,0.30)' }}
                >
                  {generating && (
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  )}
                  {nextLabel}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
