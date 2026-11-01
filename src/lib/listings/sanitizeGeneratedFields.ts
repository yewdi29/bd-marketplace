/** Markers the model sometimes leaks from a tool call into a field value. */
export const LEAKED_TOOL_MARKUP_MARKERS = [
  '</description>',
  '</parameter>',
  '<parameter name=',
  '</invoke>',
  '<invoke',
] as const

const STRAY_TOOL_TAG_LINE = /^<\/?(description|parameter|invoke)[^>]*>$/
const PARAMETER_VALUE =
  /<parameter\s+name="([^"]*)">([\s\S]*?)(?=<\/parameter>|<parameter\s+name=|<\/invoke>|<invoke|$)/g

export function containsLeakedToolMarkup(value: string): boolean {
  return LEAKED_TOOL_MARKUP_MARKERS.some(marker => value.includes(marker))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

function isBlankField(value: unknown): boolean {
  if (value == null) return true
  return typeof value === 'string' && value.trim() === ''
}

function earliestMarkerIndex(value: string): number {
  let index = -1
  for (const marker of LEAKED_TOOL_MARKUP_MARKERS) {
    const at = value.indexOf(marker)
    if (at !== -1 && (index === -1 || at < index)) index = at
  }
  return index
}

function stripStrayToolTagLines(value: string): string {
  return value
    .split('\n')
    .filter(line => !STRAY_TOOL_TAG_LINE.test(line.trim()))
    .join('\n')
    .trim()
}

function cutAtToolMarkup(value: string): { kept: string; tail: string } {
  const index = earliestMarkerIndex(value)
  if (index === -1) return { kept: stripStrayToolTagLines(value), tail: '' }
  return {
    kept: stripStrayToolTagLines(value.slice(0, index)),
    tail: value.slice(index),
  }
}

function extractRecoveredParameters(tail: string): { name: string; value: string }[] {
  const found: { name: string; value: string }[] = []
  const pattern = new RegExp(PARAMETER_VALUE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(tail)) !== null) {
    const name = match[1]?.trim()
    if (!name) continue
    found.push({ name, value: match[2] ?? '' })
  }
  return found
}

function walkStrings(value: unknown, tails: string[]): unknown {
  if (typeof value === 'string') {
    const cut = cutAtToolMarkup(value)
    if (cut.tail) tails.push(cut.tail)
    return cut.kept
  }
  if (Array.isArray(value)) return value.map(item => walkStrings(item, tails))
  if (isPlainObject(value)) {
    const next: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) {
      next[key] = walkStrings(child, tails)
    }
    return next
  }
  return value
}

/** Cut leaked tool markup out of every string. Recover a parameter only when that field is empty. */
export function sanitizeGeneratedFields<T>(input: T): T {
  if (!isPlainObject(input)) return input

  const tails: string[] = []
  const sanitized = walkStrings(input, tails) as Record<string, unknown>

  for (const tail of tails) {
    for (const param of extractRecoveredParameters(tail)) {
      if (!isBlankField(sanitized[param.name])) continue
      const recovered = cutAtToolMarkup(param.value).kept
      if (!recovered) continue
      sanitized[param.name] = recovered
    }
  }

  return sanitized as T
}
