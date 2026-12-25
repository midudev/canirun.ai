export function setupShareButton(getPath: () => string) {
  const button = document.querySelector<HTMLButtonElement>("[data-share-setup]")
  if (!button) return
  const label = button.querySelector("span")!
  button.disabled = false
  let timer: ReturnType<typeof setTimeout>
  button.onclick = async () => {
    const href = new URL(getPath(), location.origin).href
    try {
      await navigator.clipboard.writeText(href)
      label.textContent = "Link copied"
      clearTimeout(timer)
      timer = setTimeout(() => { label.textContent = "Share setup" }, 2000)
    } catch {
      window.prompt("Copy this link to share your setup", href)
    }
  }
}
