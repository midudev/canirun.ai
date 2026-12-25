import { GRADES, getDisplayName, acceleratorCount, type HardwareInfo } from "./hardware"
import { hardwareParams, modelHref, writeHardwareParams } from "./hardware-url"
import { BASE_CONTEXT, contextLabel, findAlternative, simulate, type SimulationModel, type Alternative } from "./model-simulation"
import { setupShareButton } from "./share-setup"

// The catalog is only needed if the selected configuration is too heavy.
// Reuse the same request during rapid changes and across ClientRouter visits.
let catalog: Promise<Alternative[]> | undefined
let catalogUrl = ""
function loadCandidates(url: string) {
  if (catalogUrl !== url) {
    catalog = undefined
    catalogUrl = url
  }
  return catalog ??= fetch(url).then(response => {
    if (!response.ok) throw new Error("Could not load alternatives")
    return response.json() as Promise<Alternative[]>
  }).catch(error => {
    catalog = undefined
    throw error
  })
}

export function setupModelSimulation(root: HTMLElement) {
  const model: SimulationModel = JSON.parse(root.dataset.model!)
  const search = new URLSearchParams(location.search)
  const context = root.querySelector<HTMLSelectElement>("#context-tokens")
  const rows = Array.from(root.querySelectorAll<HTMLElement>("[data-quant-row]"), row => ({
    radio: row.querySelector<HTMLInputElement>("input")!,
    vram: Number(row.dataset.vram),
    memory: row.querySelector<HTMLElement>("[data-quant-memory]")!,
    status: row.querySelector<HTMLElement>("[data-quant-status]")!,
  }))
  const initial = rows.find(row => row.radio.value === search.get("quant")) ?? rows.find(row => row.radio.defaultChecked)!
  initial.radio.checked = true
  if (context && [...context.options].some(option => option.value === search.get("ctx"))) {
    context.value = search.get("ctx")!
  }
  const help = root.querySelector<HTMLElement>("#simulation-help")!
  const lower = help.querySelector<HTMLButtonElement>("[data-lower-quant]")!
  const suggestion = help.querySelector<HTMLElement>("[data-alternative]")!
  const deviceLabel = root.querySelector<HTMLElement>("#simulation-device")!
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href^="/model/"], main a[href="/models"], main a[href^="/releases#"]'))
  let revision = 0
  let hardware: HardwareInfo
  let device: string | undefined
  let profile = new URLSearchParams()

  function selectedQuant() {
    return rows.find(row => row.radio.checked)!.radio.value
  }
  function contextTokens() {
    return context ? Number(context.value) : BASE_CONTEXT
  }

  function refresh(updateAddress: boolean) {
    const current = ++revision
    const tokens = contextTokens()
    const evaluated = rows.map(row => {
      const result = simulate(model, row.vram, tokens, hardware)
      const info = GRADES[result.grade]
      const speed = result.toksPerSec ? ` · ~${result.toksPerSec}\u00a0t/s` : ""
      row.memory.textContent = `${result.totalGB.toFixed(1)} GB`
      row.status.textContent = info.label + speed
      row.status.style.color = info.color
      row.radio.disabled = false
      return { ...row, result }
    })
    const selected = evaluated.find(row => row.radio.checked)!
    const { totalGB, cacheGB, status } = selected.result
    const quant = selected.radio.value
    const verdict = root.querySelector<HTMLElement>("[data-verdict]")!
    verdict.textContent = selected.status.textContent
    verdict.style.color = selected.status.style.color
    root.querySelector<HTMLElement>("[data-total]")!.textContent = `${totalGB.toFixed(1)} GB`
    root.querySelector<HTMLElement>("[data-selection]")!.textContent = quant
    const sidebar = document.querySelector<HTMLElement>("#hw-compat [data-selected-status]")!
    sidebar.textContent = verdict.textContent
    sidebar.style.color = verdict.style.color
    document.querySelector<HTMLElement>("#hw-compat [data-selected-name]")!.textContent = quant
    if (context) {
      context.disabled = false
      const extra = cacheGB < 0.1 ? `${Math.round(cacheGB * 1024)} MB` : `${cacheGB.toFixed(2)} GB`
      root.querySelector<HTMLElement>("[data-cache]")!.textContent = cacheGB
        ? `+${extra} at ${contextLabel(tokens)} vs 4K` : "4K baseline"
    }
    if (updateAddress) {
      const url = new URL(location.href)
      writeHardwareParams(url.searchParams, profile)
      url.searchParams.set("quant", quant)
      if (context) url.searchParams.set("ctx", String(tokens))
      history.replaceState(history.state, "", url)
    }

    help.hidden = status !== "cannot-run"
    if (help.hidden) return
    const fits = evaluated.filter(row => row.result.status !== "cannot-run" && row.result.status !== "unknown")
    const fallback = fits.findLast(row => row.result.status === "can-run")
      ?? fits.findLast(row => row.result.status === "tight") ?? fits.at(-1)
    lower.hidden = !fallback
    if (fallback) {
      const offload = fallback.result.status === "can-run-slow" ? " with RAM offload" : ""
      lower.textContent = `Try ${fallback.radio.value} on this model · ${fallback.memory.textContent}${offload} →`
      lower.onclick = () => {
        fallback.radio.click()
        fallback.radio.focus({ preventScroll: true })
      }
    }
    suggestion.textContent = "Looking for a similar model that fits…"
    loadCandidates(root.dataset.alternatives!).then(candidates => {
      if (!root.isConnected || revision !== current) return
      const match = findAlternative(model, candidates, tokens, hardware)
      if (!match) {
        suggestion.textContent = tokens > BASE_CONTEXT
          ? "No similar model fits at this context. Try a shorter window."
          : "No similar model fits in memory at its default precision."
        return
      }
      const { model: pick, result } = match
      const link = document.createElement("a")
      link.href = modelHref(pick.id, profile, pick.quant, context ? tokens : undefined)
      link.className = "text-accent hover:underline"
      link.textContent = pick.name
      const fit = result.status === "tight" ? "Tight fit" : "Fits in memory"
      suggestion.replaceChildren(`${fit} · `, link, ` · ${pick.quant} · ${result.totalGB.toFixed(1)}\u00a0GB`)
    }).catch(() => {
      if (revision === current) suggestion.textContent = "Could not load similar models."
    })
  }

  root.addEventListener("change", () => refresh(true))
  setupShareButton(() => modelHref(model.id, hardwareParams(hardware, device), selectedQuant(), context ? contextTokens() : undefined))
  return (hw: HardwareInfo, key?: string, updateAddress = false) => {
    hardware = hw
    device = key
    profile = device ? hardwareParams(hw, device) : new URLSearchParams()
    const name = key === "custom" ? "Custom hardware" : getDisplayName(hw)
    const count = acceleratorCount(hw)
    const capacity = hw.ramGB ? ` · ${hw.ramGB} GB` : ""
    deviceLabel.textContent = `${count > 1 ? count + " × " : ""}${name}${capacity} ↗`
    for (const link of links) {
      const url = new URL(link.href)
      writeHardwareParams(url.searchParams, profile)
      link.href = url.pathname + url.search + url.hash
    }
    refresh(updateAddress)
  }
}
