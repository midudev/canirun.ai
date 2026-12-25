import { recommendationModels } from "@/data/recommendations"
import { type DeviceListing, formatMemory, getDeviceListings } from "./devices"
import { applyOverrides, catalogHardware, evaluateModel, getDeviceOverrides } from "./hardware"
import { getRecommendations, type RecModel } from "./recommendations"

export function getDevicePreview(device: DeviceListing) {
  const overrides = getDeviceOverrides(device.key)
  if (!overrides) throw new Error(`Missing hardware for ${device.key}`)
  // Some mobile GPU families ship in phones with different amounts of RAM.
  // Integrated GPUs already have a shared-memory example in getDeviceOverrides.
  const example = device.memoryGB === null
  if (overrides.isMobile && !overrides.ramGB) overrides.ramGB = 8
  const hardware = applyOverrides(catalogHardware(overrides), overrides)
  const picks = getRecommendations(recommendationModels, hardware)
  const memory = example
    ? `${hardware.ramGB} GB ${hardware.isMobile ? "RAM" : "shared memory"} example`
    : formatMemory(device)
  return { device, hardware, picks, memory, example }
}

export type DevicePreview = ReturnType<typeof getDevicePreview>

// Show one example per vendor with known memory and enough headroom to
// run the displayed quantization without relying on CPU offloading.
const examples = getDeviceListings()
  .flatMap((device) => {
    if (!device.memoryGB || (device.memoryKind !== "vram" && device.vendor !== "apple")) return []
    const overrides = getDeviceOverrides(device.key)
    if (!overrides) return []
    return [{ device, memory: device.memoryGB, hardware: catalogHardware(overrides) }]
  })
  .sort((a, b) => a.memory - b.memory || b.device.bandwidth - a.device.bandwidth)

export function getModelDevices(vramGB: number): DeviceListing[] {
  const selected: DeviceListing[] = []
  for (const { device, hardware } of examples) {
    if (selected.some((d) => d.vendor === device.vendor)) continue
    if (evaluateModel(vramGB, hardware) === "can-run") selected.push(device)
  }
  const mac = selected.find((device) => device.vendor === "apple")
  return mac ? [...selected.filter((d) => d !== mac).slice(0, 2), mac] : selected.slice(0, 3)
}

function modelSize(model: RecModel) {
  return `${model.name} (${model.vramGB.toFixed(1)} GB at ${model.quant})`
}

function generationExample(kind: "image" | "video", picks: RecModel[]) {
  const model = picks.find((pick) => pick.status === "can-run") ?? picks[0]
  if (!model) return `No ${kind} generator fits at the default settings.`
  const fit = model.status === "tight" ? "is a tight fit" : "fits the estimated memory budget"
  return `For ${kind} generation, ${modelSize(model)} ${fit}.`
}

export function getDeviceFaqs({ device, hardware, picks, memory, example }: DevicePreview) {
  const { name } = device
  const top = picks.text.find((m) => m.status === "can-run") ?? picks.text[0]
  const lighter = picks.small.find((m) => top && m.vramGB < top.vramGB && m.uses.includes("chat"))
  const configuration = example
    ? `Memory varies by configuration. This ${memory} uses ${device.bandwidth} GB/s of bandwidth.`
    : `The default ${name} configuration has ${memory}${device.memoryKind === "unified" ? " memory" : ""} and ${device.bandwidth} GB/s of memory bandwidth.`
  const speed = top?.toks ? ` Estimated generation speed is about ${top.toks} tokens per second.` : ""
  const nextStep = top?.status === "tight"
    ? "This is a tight fit. Try a lower quantization or a shorter context."
    : "Leave room for the context window and other applications."

  return [
    {
      question: `Which local LLM can I run on ${name}?`,
      answer: top
        ? `${configuration} ${modelSize(top)} is rated ${top.grade}.${speed} ${nextStep}`
        : `${configuration} No text model in the current selection fits at its default quantization.`,
    },
    {
      question: `How much memory should I reserve for a model on ${name}?`,
      answer: [
        hardware.isMobile || hardware.isAppleSilicon || hardware.isUnifiedMemory
          ? `The CPU and GPU share ${hardware.ramGB} GB in this configuration. The operating system uses part of that memory.`
          : `The GPU has ${hardware.ramGB} GB of dedicated VRAM. Offloading weights to system RAM can slow down generation.`,
        lighter ? `A lighter chat option is ${modelSize(lighter)}.` : "Check the memory estimate for each quantization before downloading.",
      ].join(" "),
    },
    {
      question: `Can ${name} generate images or video locally?`,
      answer: [
        generationExample("image", picks.image),
        generationExample("video", picks.video),
        "Memory use also depends on resolution and the runtime.",
      ].join(" "),
    },
  ]
}
