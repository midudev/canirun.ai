import { requiresLlama12 } from "@canirun/models";

// The Apple silicon formula sets this at build time after compiling its
// Metal binding. Discovering models must never initialize the GPU.
declare const RUNAI_LLAMA_12: boolean;
const bundledLlama12 = typeof RUNAI_LLAMA_12 !== "undefined" && RUNAI_LLAMA_12;

export function runtimeRestriction(id: string, llama12 = bundledLlama12): string | null {
  if (id === "mistral-5-nano-preview" || id === "mistral-5-flash-preview") {
    return "NemoChonk requires a newer llama.cpp than this build.";
  }
  if (!llama12 && requiresLlama12(id)) {
    return "Requires the newer llama.cpp in runai for Apple silicon (Homebrew).";
  }
  return null;
}
