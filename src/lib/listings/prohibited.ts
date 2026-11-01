/**
 * Narrow prohibited-item list for listing trust checks.
 * Patterns are whole words or specific phrases so ordinary equipment
 * wording (explosive-proof, drill pipe, ammo-style nicknames) does not match.
 */
export const PROHIBITED_ITEMS: { id: string; label: string; pattern: RegExp }[] = [
  {
    id: 'firearms',
    label: 'Firearms',
    pattern: /\b(firearms?|handguns?|rifles?|shotguns?|ammunition)\b/i,
  },
  {
    id: 'explosives',
    label: 'Explosives',
    pattern: /\b(dynamite|detonators?|hand grenades?|plastic explosives?|c-4|semtex)\b/i,
  },
  {
    id: 'controlled_substances',
    label: 'Controlled substances',
    pattern: /\b(cocaine|heroin|methamphetamine|fentanyl)\b/i,
  },
  {
    id: 'radioactive_material',
    label: 'Radioactive material',
    pattern: /\b(enriched uranium|weapons-grade plutonium|radioactive (?:source|material|waste))\b/i,
  },
]

export type ProhibitedMatch = { id: string; label: string }

export function matchProhibitedItem(text: string): ProhibitedMatch | null {
  const haystack = text.trim()
  if (!haystack) return null
  for (const item of PROHIBITED_ITEMS) {
    if (item.pattern.test(haystack)) return { id: item.id, label: item.label }
  }
  return null
}
