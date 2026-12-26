export function runtimeRestriction(id: string): string | null {
  if (id === "mistral-5-nano-preview" || id === "mistral-5-flash-preview") {
    return "NemoChonk requires a newer llama.cpp than this build.";
  }
  return null;
}
