/**
 * Converts a raw SVG string into an SVG <symbol> element for sprite deduplication.
 * Preserves viewBox and any root presentation attributes (fill, stroke, etc.) on an inner <g>.
 */
export function svgToSymbol(id: string, rawSvg: string): string {
  const openMatch = rawSvg.match(/<svg\b([^>]*)>/i)
  if (!openMatch) return ""
  const attrs = openMatch[1]
  const viewBoxMatch = attrs.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
  const viewBox = viewBoxMatch ? (viewBoxMatch[1] ?? viewBoxMatch[2]) : "0 0 24 24"

  const inner = rawSvg
    .replace(/^[\s\S]*?<svg\b[^>]*>/i, "")
    .replace(/<\/svg>\s*$/i, "")
    .trim()

  // Extract presentation attributes from the root <svg> so <use> inherits them accurately.
  const presAttrNames = [
    "fill",
    "fill-rule",
    "clip-rule",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
  ]
  const kept: string[] = []
  for (const name of presAttrNames) {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))
    if (m) kept.push(`${name}="${m[1] ?? m[2]}"`)
  }

  const body = kept.length > 0 ? `<g ${kept.join(" ")}>${inner}</g>` : inner
  return `<symbol id="${id}" viewBox="${viewBox}">${body}</symbol>`
}
