import { execFileSync } from 'node:child_process'

// Use committed source history. Omit dates when the checkout has no history.
export function contentDates(...paths) {
  const dates = new Map()
  try {
    const log = execFileSync('git', ['log', '--min-parents=1', '--no-renames', '--format=@%cs', '--name-only', '--', ...paths],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
    let day
    for (const line of log.split('\n')) {
      if (line.startsWith('@')) day = line.slice(1)
      else if (line && day && !dates.has(line)) dates.set(line, day)
    }
  } catch {
    console.warn('Git history unavailable for sitemap dates')
  }
  return dates
}

// Each row in the catalog is one model. An unrelated addition must not
// refresh every model page. Boundary lines have no trustworthy history.
export function modelDates() {
  const dates = new Map()
  try {
    const blame = execFileSync('git', ['blame', '--line-porcelain', 'HEAD', '--', 'packages/models/src/index.ts'],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
    let day
    for (const line of blame.split('\n')) {
      if (line.startsWith('committer-time ')) day = new Date(Number(line.slice(15)) * 1000).toISOString().slice(0, 10)
      if (line === 'boundary') day = undefined
      const model = line.match(/^\t\s*\{ id: "([^"]+)"/)
      if (model && day) dates.set(model[1], day)
    }
  } catch {
    console.warn('Model dates unavailable')
  }
  return dates
}
