import { getCompanyByProvider, getCompanyHref, type CompanyInfo } from "@/data/companies"
import type { Grade, GradeInfo } from "./hardware"
import type { RecModel } from "./recommendations"

export const GRADES: Record<Grade, GradeInfo> = {
  S: { letter: "S", label: "Runs great", color: "var(--color-can-run)" },
  A: { letter: "A", label: "Runs well", color: "var(--color-grade-a)" },
  B: { letter: "B", label: "Decent", color: "var(--color-grade-b)" },
  C: { letter: "C", label: "Tight fit", color: "var(--color-maybe)" },
  D: { letter: "D", label: "Barely runs", color: "var(--color-grade-d)" },
  F: { letter: "F", label: "Too heavy", color: "var(--color-cannot-run)" },
  "?": { letter: "?", label: "Unknown", color: "var(--color-muted)" },
}

function tokClass(t: number): string {
  if (t >= 60) return "text-can-run"
  if (t >= 30) return "text-can-run/70"
  if (t >= 15) return "text-maybe"
  if (t >= 5) return "text-maybe/70"
  return "text-cannot-run"
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

export function companyLogoMark(company: CompanyInfo, sprite: string): string {
  if (company.logo) {
    return `<svg aria-hidden="true" style="width:62%;height:62%"><use href="${escapeHtml(sprite)}#cl-${company.logo}" /></svg>`
  }
  const initials = company.name.match(/[A-Z]/g)?.slice(0, 2).join("") || company.name.slice(0, 2).toUpperCase()
  return `<span class="font-pixel text-[8px] text-accent">${escapeHtml(initials)}</span>`
}

// Shared by Astro's initial HTML and subsequent hardware changes in the browser.
export function recommendationCards(picks: RecModel[], sprite: string): string {
  if (!picks.length) return '<p class="rec-none">No models fit this device</p>'
  return picks.map((m) => {
    const grade = GRADES[m.grade]
    const company = getCompanyByProvider(m.provider)
    const href = getCompanyHref(m.provider)
    const link = href ? `data-company-link="${escapeHtml(href)}"` : ""
    const provider = escapeHtml(m.provider)
    const release = m.release ? `<time datetime="${escapeHtml(m.release)}" title="Release month">${escapeHtml(m.release)}</time>` : ""
    const benchmark = m.aaVersion
      ? `<span title="Artificial Analysis Intelligence Index ${escapeHtml(m.aaVersion)} for the full model">${escapeHtml(m.aaLabel)} <small>${escapeHtml(m.aaVersion)}</small></span>`
      : escapeHtml(m.aaLabel)
    const logo = company
      ? `<span ${link} data-company-preview="${provider}" class="rec-logo">${companyLogoMark(company, sprite)}</span>`
      : ""
    const speed = m.toks > 0
      ? `<span class="rec-speed ${tokClass(m.toks)}" data-tok-speed data-tok="${m.toks}" tabindex="0" aria-label="~${m.toks} tok/s. Hover or focus to preview the perceived generation speed">~${m.toks} tok/s</span>`
      : '<span class="rec-speed text-muted" title="No token speed estimate available">—</span>'
    return `<a href="/model/${encodeURIComponent(m.id)}" class="rec-card">
      <span class="rec-grade" style="color:${grade.color}" title="${grade.label}">${grade.letter}</span>
      <span class="rec-name">${logo}<span class="rec-name-text">${escapeHtml(m.name)}<span class="rec-meta">${[benchmark, release].filter(Boolean).join(" · ")}</span></span></span>
      <span class="rec-provider"><span ${link}>${provider}</span>${release}</span>
      <span class="rec-params">${m.params}B</span>
      <span class="rec-vram" title="${escapeHtml(m.quant)}">${m.vramGB.toFixed(1)} GB</span>
      <span class="rec-aa">${benchmark}</span>
      ${speed}
    </a>`
  }).join("")
}
