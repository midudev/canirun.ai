// Names, catalog ids and pasted model names often differ only in separators.
// Keep decimal points so a 3.5 release isn't confused with a 35B parameter count.
export function normalizeModelSearch(text: string) {
  return text.toLowerCase().replace(/[\s_-]+/g, "")
}

export function modelSearchIndex(id: string, name: string, provider: string) {
  return [name, id, provider].map(normalizeModelSearch).join(" ")
}
