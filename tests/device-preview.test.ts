import { describe, expect, it } from "bun:test";
import { getDeviceFaqs, getDevicePreview, getModelDevices } from "../src/lib/device-preview";
import { getDeviceListing, getDeviceListings } from "../src/lib/devices";
import { catalogHardware, evaluateModel, getDeviceOverrides } from "../src/lib/hardware";
import { recommendationModels } from "../src/data/recommendations";
import { getRecommendations } from "../src/lib/recommendations";
import { recommendationCards } from "../src/lib/recommendation-card";

describe("prerendered device recommendations", () => {
  it("uses the same picks as the editable panel, without needing browser detection", () => {
    const preview = getDevicePreview(getDeviceListing("gpu:RTX 4090")!);
    const hardware = catalogHardware(getDeviceOverrides(preview.device.key)!);
    const clientPicks = getRecommendations(recommendationModels, hardware);
    expect(preview.picks).toEqual(clientPicks);
    expect(preview.picks.text.length).toBeGreaterThan(0);
    for (const picks of Object.values(preview.picks)) {
      expect(picks.length).toBeLessThanOrEqual(3);
      for (const model of picks) {
        expect(["can-run", "tight"]).toContain(model.status);
        expect(recommendationCards(picks, "/logos.svg")).toContain(`href="/model/${model.id}"`);
      }
    }
  });

  it("uses a real small model in the 2 GB FAQ and excludes CPU offload", () => {
    const preview = getDevicePreview(getDeviceListing("gpu:Quadro P600")!);
    const answer = getDeviceFaqs(preview)[0].answer;
    const top = preview.picks.text.find((model) => model.status === "can-run")!;
    expect(answer).toContain(top.name);
    expect(answer).toContain(`${top.vramGB.toFixed(1)} GB at ${top.quant}`);
    expect(answer).not.toContain("1B–9B");
    expect(preview.picks.text.every((m) => m.status !== "can-run-slow")).toBe(true);
  });

  it("labels variable mobile and integrated memory as examples", () => {
    const device = getDeviceListing("mobile:Adreno 750")!;
    const preview = getDevicePreview(device);
    expect(preview.memory).toContain("8 GB RAM example");
    expect(getDeviceFaqs(preview)[0].answer).toContain(preview.memory!);
    expect(getDeviceOverrides(device.key)?.ramGB).toBeUndefined();
    expect(getDevicePreview(getDeviceListing("gpu:Radeon 890M")!).memory).toContain("16 GB shared memory example");
    expect(getDevicePreview(getDeviceListing("apple:m1")!).example).toBe(false);
  });

  it("links only hardware with headroom and skips models too large for any device", () => {
    const devices = getModelDevices(18.9);
    expect(devices.length).toBeGreaterThan(0);
    expect(new Set(devices.map((device) => device.vendor)).size).toBe(devices.length);
    for (const device of devices) {
      const hardware = catalogHardware(getDeviceOverrides(device.key)!);
      expect(evaluateModel(18.9, hardware)).toBe("can-run");
    }
    expect(getModelDevices(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it("escapes card text and keeps diffusion estimates free of token speeds", () => {
    const { picks } = getDevicePreview(getDeviceListing("gpu:RTX 4090")!);
    const html = recommendationCards([{ ...picks.image[0], name: '<img alt="example">' }], "/logos.svg");
    expect(html).toContain("&lt;img alt=&quot;example&quot;&gt;");
    expect(html).not.toContain("tok/s");
    expect(html).not.toContain("slow");
  });
});

it("keeps coding and lightweight picks relevant on every device", () => {
  for (const device of getDeviceListings()) {
    const { picks } = getDevicePreview(device);
    expect(picks.code.every(m => m.uses.includes("code"))).toBe(true);
    expect(picks.small.every(m => m.params <= 5 && m.memoryProfile !== "diffusion")).toBe(true);
  }
  expect(getDevicePreview(getDeviceListing("gpu:RTX 4090")!).picks.code.length).toBe(3);
});
