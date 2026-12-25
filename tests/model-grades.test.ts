import { describe, expect, it } from "bun:test";
import { catalogHardware, evaluateModelComplete, getDeviceOverrides } from "../src/lib/hardware";
import { gradeGroup, summarizeGrades } from "../src/lib/model-grades";

describe("model list grades", () => {
  it("uses the same groups for the highlights, filters and summary", () => {
    const grades = ["S", "A", "B", "C", "D", "F", "?"] as const;
    expect(grades.map(gradeGroup)).toEqual([
      "can-run", "can-run", "can-run", "tight", "tight", "cannot-run", "unknown",
    ]);
    expect(summarizeGrades([...grades])).toEqual({
      counts: { S: 1, A: 1, B: 1, C: 1, D: 1, F: 1 },
      fit: 3, tight: 2, total: 6,
    });
  });

  it("does not highlight a grade C even when the GTX 1650 has enough VRAM", () => {
    const hw = catalogHardware(getDeviceOverrides("gpu:GTX 1650")!);
    const model = evaluateModelComplete(3.12, hw, 2);
    expect(model.status).toBe("can-run");
    expect(model.grade).toBe("C");
    expect(gradeGroup(model.grade)).toBe("tight");
    expect(summarizeGrades([model.grade])).toMatchObject({ fit: 0, tight: 1, total: 1 });
  });

  it("clears every count when the filters hide all models", () => {
    expect(summarizeGrades([])).toEqual({
      counts: { S: 0, A: 0, B: 0, C: 0, D: 0, F: 0 },
      fit: 0, tight: 0, total: 0,
    });
  });
});
