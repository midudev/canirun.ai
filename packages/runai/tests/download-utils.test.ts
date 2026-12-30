import { afterEach, describe, expect, test, vi } from "bun:test";
import { models } from "@canirun/models";
import {
  clearHfResolutionCaches,
  getRepoFromModelUrl,
  pickBestGGUFFile,
  resolveCatalogDownload,
  resolveHfGGUFDownload,
} from "../src/install";
import { parseContentRangeTotal } from "../src/pull";

describe("GGUF source resolution", () => {
  afterEach(() => {
    clearHfResolutionCaches();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("extracts a Hugging Face repository from a model URL", () => {
    expect(
      getRepoFromModelUrl("https://huggingface.co/lmstudio-community/Qwen3.5-4B-GGUF"),
    ).toBe("lmstudio-community/Qwen3.5-4B-GGUF");
  });

  test("rejects unsupported model hosts", () => {
    expect(() => getRepoFromModelUrl("https://example.com/model.gguf")).toThrow(
      "Only Hugging Face is supported",
    );
  });

  test("chooses the requested quant and ignores projectors", () => {
    expect(
      pickBestGGUFFile(
        [
          "mmproj-model-f16.gguf",
          "model-Q5_K_M.gguf",
          "model-Q4_K_M.gguf",
        ],
        "Q4_K_M",
      ),
    ).toBe("model-Q4_K_M.gguf");
  });

  test("ignores the shorter DFlash draft model in Meta's GGUF repository", () => {
    const main = "Muse-Glimmer-30B-KQuant-17GB-Q4_K_M.gguf";
    const draft = "dflash-Muse-Glimmer-30B-Q4_K_M.gguf";
    expect(pickBestGGUFFile([draft, main], "Q4_K_M")).toBe(main);
    expect(pickBestGGUFFile([draft], "Q4_K_M")).toBeUndefined();
  });

  test("never installs a projector or an individual shard as the model", () => {
    const partials = [
      "mmproj-f16.gguf", "model-Q4_K_M-00001-of-00002.gguf", "mtp-Mellum-BF16.gguf",
      "mtp/Mellum-MTP-Q4_K_M.gguf", "Bonsai-27B-dspark-Q4_1.gguf",
    ];
    expect(pickBestGGUFFile(partials, "Q4_K_M")).toBeUndefined();
    expect(pickBestGGUFFile([...partials, "full-Q5.gguf"], "Q4_K_M")).toBe("full-Q5.gguf");
  });

  test("never installs the bundled speech module of an omnimodal model", () => {
    const main = "MiniCPM-o-5_5-Q4_K_M.gguf";
    expect(pickBestGGUFFile(["tts/MiniCPM-o-5_5-tts-F16.gguf", main], "F16")).toBe(main);
  });

  test("falls back to the only file when a repository contains just a speech module", () => {
    const speech = "tts/MiniCPM-o-5_5-tts-F16.gguf";
    expect(pickBestGGUFFile([speech], "F16")).toBe(speech);
  });

  test("prioritizes curated repos and caches metadata and file size", async () => {
    const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-length": String(4 * 1024 ** 3) },
        });
      }
      if (url.endsWith("/api/models/Qwen/Qwen3-8B-GGUF?blobs=true")) {
        return Response.json({
          id: "Qwen/Qwen3-8B-GGUF",
          sha: "a".repeat(40),
          siblings: [{ rfilename: "qwen3-8b-Q4_K_M.gguf", size: 1024, lfs: { sha256: "b".repeat(64) } }],
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const model = {
      id: "qwen3-8b",
      name: "Qwen 3 8B",
      sourceUrl: "https://huggingface.co/Qwen/Qwen3-8B",
      ggufRepo: "Qwen/Qwen3-8B-GGUF",
      quant: "Q4_K_M",
    };

    const first = await resolveHfGGUFDownload(model);
    const second = await resolveHfGGUFDownload(model);

    expect(first.repo).toBe("Qwen/Qwen3-8B-GGUF");
    expect(second).toEqual(first);
    expect(first.sha256).toBe("b".repeat(64));
    expect(first.sizeBytes).toBe(1024);
    expect(first.url).toContain(`/resolve/${"a".repeat(40)}/`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "HEAD")).toHaveLength(0);
  });

  test("never substitutes a different file for a selected catalog quantization", async () => {
    const model = models.find(m => m.id === "qwen3-8b")!;
    const request = { ...model, sourceUrl: model.url, quant: "Q4_K_M" };
    const size = 5027783488;
    for (const [file, bytes] of [["Q8_0", size], ["Q4_K_M", size * 2], ["Q4_K_M", size]] as const) {
      clearHfResolutionCaches();
      vi.stubGlobal("fetch", async () => Response.json({
        id: model.ggufRepo, sha: "a".repeat(40),
        siblings: [{ rfilename: `qwen3-8b-${file}.gguf`, size: bytes, lfs: { sha256: "b".repeat(64) } }],
      }));
      if (file === request.quant && bytes === size) {
        expect((await resolveCatalogDownload(request)).sizeBytes).toBe(size);
      } else {
        await expect(resolveCatalogDownload(request)).rejects.toThrow("changed");
      }
    }
  });

  test("automatic installs only consider the original publisher and require a hash", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      id: "Qwen/Example", sha: "a".repeat(40), siblings: [{ rfilename: "example.gguf" }],
    }));
    await expect(resolveHfGGUFDownload({
      id: "example", name: "Example", sourceUrl: "https://huggingface.co/Qwen/Example",
      ggufRepo: "third-party/Example-GGUF", quant: "Q4_K_M",
    })).rejects.toThrow("No verifiable GGUF");
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("https://huggingface.co/api/models/Qwen/"))).toBe(true);
  });
});

describe("resumable downloads", () => {
  test("reads the total size from a valid content range", () => {
    expect(parseContentRangeTotal("bytes 1024-2047/4096")).toBe(4096);
  });

  test("rejects malformed and wildcard content ranges", () => {
    expect(parseContentRangeTotal("bytes */4096")).toBeNull();
    expect(parseContentRangeTotal("invalid")).toBeNull();
    expect(parseContentRangeTotal(null)).toBeNull();
  });
});
