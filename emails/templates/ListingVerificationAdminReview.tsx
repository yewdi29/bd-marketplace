import EmailLayout, { EmailButton, EmailFeedbackBlock, EmailParagraph } from '../components/EmailLayout'

interface ListingVerificationAdminReviewProps {
  listingTitle: string
  listingUrl: string | null
  reasoning: string
  flagComment: string
  reviewUrl: string
}

/** Admin-only: inert review link — no action until a button is clicked on the landing page. */
export default function ListingVerificationAdminReview({
  listingTitle,
  listingUrl,
  reasoning,
  flagComment,
  reviewUrl,
}: ListingVerificationAdminReviewProps) {
  return (
    <EmailLayout
      preview={`Trust check held a listing — ${listingTitle}`}
      title="Listing needs admin review"
    >
      <EmailParagraph>
        A trust check held <strong>{listingTitle}</strong>. The seller was told we&apos;re taking a
        quick look. Review the listing and choose an action.
      </EmailParagraph>
      {listingUrl ? (
        <EmailParagraph>
          <a href={listingUrl} style={{ color: '#FF6B35' }}>
            View listing
          </a>
        </EmailParagraph>
      ) : null}
      <EmailParagraph>
        <strong>Agent reasoning</strong>
      </EmailParagraph>
      <EmailFeedbackBlock>{reasoning}</EmailFeedbackBlock>
      <EmailParagraph>
        <strong>Recommended seller feedback</strong>
      </EmailParagraph>
      <EmailFeedbackBlock>{flagComment}</EmailFeedbackBlock>
      <EmailButton href={reviewUrl}>Review this listing</EmailButton>
    </EmailLayout>
  )
}
