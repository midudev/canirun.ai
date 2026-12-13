import type { Grade } from "@canirun/compatibility"

export function gradeGroup(grade: Grade) {
  switch (grade) {
    case "S":
    case "A":
    case "B":
      return "can-run"
    case "C":
    case "D":
      return "tight"
    case "F":
      return "cannot-run"
    case "?":
      return "unknown"
  }
}

export function summarizeGrades(grades: Grade[]) {
  const counts = { S: 0, A: 0, B: 0, C: 0, D: 0, F: 0 }
  let fit = 0
  let tight = 0
  for (const grade of grades) {
    if (grade === "?") continue
    counts[grade]++
    const group = gradeGroup(grade)
    if (group === "can-run") fit++
    if (group === "tight") tight++
  }
  return { counts, fit, tight, total: fit + tight + counts.F }
}
