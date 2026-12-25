export interface ModelCapabilities {
  vision: boolean;
  audio: boolean;
  thinking: boolean;
  thinkingFormat?: "qwen" | "gpt-oss";
}

export interface PlaygroundModel {
  id: string;
  /** Plain-language label anyone can understand (shown first). */
  label: string;
  /** Technical model name (shown secondarily). */
  name: string;
  params: string;
  sizeHint: string;
  description: string;
  provider: string;
  capabilities: ModelCapabilities;
  maxNewTokens: number;
  contextWindow: number;
  /** Too large for the 4 GiB WASM heap: only loads with WebGPU. */
  requiresWebGPU?: boolean;
}

export const MODELS: PlaygroundModel[] = [
  {
    id: "onnx-community/gemma-4-E4B-it-ONNX",
    label: "Smart & Multimodal",
    name: "Gemma 4 E4B IT",
    params: "8B",
    sizeHint: "~4.5 GB",
    description: "Smarter answers, plus images & voice.",
    provider: "Google",
    capabilities: { vision: true, audio: true, thinking: false },
    maxNewTokens: 4096,
    contextWindow: 128_000,
    requiresWebGPU: true,
  },
  {
    id: "LiquidAI/LFM2.5-1.2B-Instruct-ONNX",
    label: "Fast & Lightweight",
    name: "LFM2.5 1.2B Instruct",
    params: "1.2B",
    sizeHint: "~0.8 GB",
    description: "Quick download, fast text chat on any device.",
    provider: "Liquid AI",
    capabilities: { vision: false, audio: false, thinking: false },
    maxNewTokens: 2048,
    contextWindow: 32_768,
  },
];
