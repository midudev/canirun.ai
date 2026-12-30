export type LicenseTier = "open" | "partial" | "restricted";

export interface LicensePolicy {
  tier: LicenseTier;
  commercialUse: boolean;
}

// Single source of truth for license policy. The prose, permissions and
// conditions for each license live in src/data/licenses.ts.
export const LICENSE_POLICIES: Readonly<Record<string, LicensePolicy>> = {
  "Apache 2.0": { tier: "open", commercialUse: true },
  "MIT": { tier: "open", commercialUse: true },
  "CC BY 4.0": { tier: "open", commercialUse: true },
  "OpenMDW 1.1": { tier: "open", commercialUse: true },
  "CC BY-NC 4.0": { tier: "restricted", commercialUse: false },
  "Gemma": { tier: "partial", commercialUse: true },
  "NVIDIA Open": { tier: "partial", commercialUse: true },
  "NVIDIA Nemotron Open": { tier: "open", commercialUse: true },
  "NVIDIA Open Model Agreement": { tier: "open", commercialUse: true },
  "Llama 3.1 Community": { tier: "partial", commercialUse: true },
  "Llama 3.2 Community": { tier: "partial", commercialUse: true },
  "Llama 3.3 Community": { tier: "partial", commercialUse: true },
  "Llama 4 Community": { tier: "partial", commercialUse: true },
  "MRL": { tier: "restricted", commercialUse: false },
  "GLM-4": { tier: "restricted", commercialUse: false },
  "Qwen": { tier: "restricted", commercialUse: false },
  "EXAONE AI": { tier: "restricted", commercialUse: false },
  "Liquid AI": { tier: "restricted", commercialUse: false },
  "Kimi": { tier: "restricted", commercialUse: false },
  "FLUX Non-Commercial": { tier: "restricted", commercialUse: false },
  "Tencent Hunyuan Community": { tier: "restricted", commercialUse: true },
  "LTX-2 Community": { tier: "partial", commercialUse: true },
  "LTX-2.x Community": { tier: "partial", commercialUse: true },
  "FLUX Kommunity": { tier: "partial", commercialUse: true },
  "Qwen Research": { tier: "restricted", commercialUse: false },
  "Krea 2 Community": { tier: "partial", commercialUse: true },
  "Ideogram 4 Non-Commercial": { tier: "restricted", commercialUse: false },
  "Ideogram 4.6 Non-Commercial": { tier: "partial", commercialUse: true },
  "MAGI Model Community": { tier: "restricted", commercialUse: false },
  "Qwen Community 1.0": { tier: "partial", commercialUse: true },
  "Mistral Ecosystem": { tier: "partial", commercialUse: true },
  "Mistral 5 Ecosystem": { tier: "partial", commercialUse: true },
  "GLM-5.4": { tier: "partial", commercialUse: true },
  "Tencent Hy": { tier: "partial", commercialUse: true },
  "Amazon Ergo": { tier: "partial", commercialUse: true },
  "Muse": { tier: "partial", commercialUse: true },
  "Modified MIT": { tier: "partial", commercialUse: true },
  "Kimi K3.1 Pro": { tier: "partial", commercialUse: true },
  "MiniMax Community": { tier: "partial", commercialUse: true },
  "MiniMax H3 Community": { tier: "restricted", commercialUse: true },
  "MiniMax-H3-Image Community": { tier: "restricted", commercialUse: true },
};

export const OPEN_LICENSES = new Set(
  Object.entries(LICENSE_POLICIES).filter(([, policy]) => policy.tier === "open").map(([name]) => name),
);
export const PARTIAL_LICENSES = new Set(
  Object.entries(LICENSE_POLICIES).filter(([, policy]) => policy.tier === "partial").map(([name]) => name),
);
export const COMMERCIAL_LICENSES = new Set(
  Object.entries(LICENSE_POLICIES).filter(([, policy]) => policy.commercialUse).map(([name]) => name),
);

export function getLicensePolicy(license: string): LicensePolicy {
  return LICENSE_POLICIES[license] ?? { tier: "restricted", commercialUse: false };
}

export function isCommercialLicense(license?: string): boolean {
  if (!license) return false;
  return COMMERCIAL_LICENSES.has(license);
}

export function getLicenseTier(license?: string): LicenseTier {
  if (!license) return "restricted";
  if (OPEN_LICENSES.has(license)) return "open";
  if (PARTIAL_LICENSES.has(license)) return "partial";
  return "restricted";
}
