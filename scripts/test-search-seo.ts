import assert from 'node:assert/strict'
import {
  buildSearchCanonicalPath,
  relatedSearchLinks,
  searchEmptySubject,
  type SearchTaxonomy,
} from '../src/lib/search/searchTaxonomy'
import {
  buildSearchSeoDescription,
  buildSearchSeoTitle,
  shouldIndexSearchPage,
} from '../src/lib/search/searchMetadata'

const industry = { id: 'ind-1', name: 'Oil & Gas', slug: 'oil_gas' }
const otherIndustry = { id: 'ind-2', name: 'Construction', slug: 'construction' }
const category = {
  id: 'cat-1',
  name: 'Coiled Tubing Equipment',
  slug: 'coiled-tubing-equipment',
  industryIds: ['ind-1'],
  industrySlugs: ['oil_gas'],
}
const sibling = {
  id: 'cat-2',
  name: 'Drilling Rigs',
  slug: 'drilling-rigs',
  industryIds: ['ind-1'],
  industrySlugs: ['oil_gas'],
}

const taxonomy: SearchTaxonomy = {
  industries: [industry, otherIndustry],
  categories: [category, sibling],
}

const combined = { industry, category, combined: true as const }
const industryOnly = { industry, category: null, combined: false as const }
const none = { industry: null, category: null, combined: false as const }

assert.equal(
  buildSearchSeoTitle(combined),
  'Used Oil & Gas Coiled Tubing Equipment for Sale',
)
assert.equal(buildSearchSeoTitle({ industry: null, category, combined: false }), 'Used Coiled Tubing Equipment for Sale')
assert.equal(buildSearchSeoTitle(industryOnly), 'Used Oil & Gas Equipment for Sale')
assert.equal(buildSearchSeoTitle(none), 'Heavy Equipment for Sale')
assert.equal(buildSearchSeoTitle(none, 'excavator'), 'Search results for "excavator"')

assert.equal(shouldIndexSearchPage(null, 3), true)
assert.equal(shouldIndexSearchPage(undefined, 1), true)
assert.equal(shouldIndexSearchPage('', 4), true)
assert.equal(shouldIndexSearchPage('excavator', 2), false)
assert.equal(shouldIndexSearchPage(null, 0), false)
assert.equal(shouldIndexSearchPage('excavator', 0), false)

assert.match(buildSearchSeoDescription(combined, 2), /2 Oil & Gas Coiled Tubing Equipment listings/)
assert.match(buildSearchSeoDescription(none, 0, 'pump'), /No listings yet for "pump"/)

assert.equal(
  buildSearchCanonicalPath(combined),
  '/search?industry=oil_gas&cat=coiled-tubing-equipment',
)
assert.equal(buildSearchCanonicalPath(none), '/search')

assert.equal(searchEmptySubject(combined, null), 'Oil & Gas Coiled Tubing Equipment')
assert.equal(searchEmptySubject(none, '  excavator '), 'excavator')

const related = relatedSearchLinks(taxonomy, combined)
assert.equal(related.some(link => link.href === '/search?industry=oil_gas'), true)
assert.equal(related.some(link => link.label === 'Drilling Rigs'), true)
assert.equal(related.some(link => link.href === '/search' && link.label === 'All listings'), true)
assert.equal(related.some(link => link.href.includes('coiled-tubing-equipment')), false)

const keywordLinks = relatedSearchLinks(taxonomy, none, { includeCatalog: true })
assert.equal(keywordLinks.some(link => link.href === '/search' && link.label === 'All listings'), true)
assert.equal(relatedSearchLinks(taxonomy, none).some(link => link.href === '/search'), false)

console.log('search seo: all assertions passed')
