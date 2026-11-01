import EmailLayout, { EmailParagraph } from '../components/EmailLayout'

interface ListingUnderReviewProps {
  listingTitle: string
}

export default function ListingUnderReview({ listingTitle }: ListingUnderReviewProps) {
  return (
    <EmailLayout
      preview={`We're taking a quick look at "${listingTitle}"`}
      title="We're taking a quick look"
    >
      <EmailParagraph>
        We&apos;re taking a quick look at your listing <strong>{listingTitle}</strong>.
        You don&apos;t need to change anything. We&apos;ll email you when it&apos;s all set.
      </EmailParagraph>
    </EmailLayout>
  )
}
