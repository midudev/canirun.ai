import { parseArgs } from "node:util";
import { positiveInteger } from "./args";
import { catalogTasks, type CatalogFilters } from "./recommend";

export function parseCatalogOptions(command: "recommend" | "browse", args: string[]) {
  const browse = command === "browse";
  const { values, positionals } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    allowPositionals: browse,
    options: {
      task: { type: "string" },
      sort: { type: "string" },
      quant: { type: "string" },
      "max-size": { type: "string" },
      fit: { type: "boolean" },
      json: { type: "boolean" },
      limit: { type: "string" },
      top: { type: "string" },
      install: { type: "string" },
      "dry-run": { type: "boolean" },
    },
  });
  const unsupported = (browse ? ["top", "install", "dry-run"] : ["limit"])
    .find(flag => Object.hasOwn(values, flag));
  if (unsupported) throw new Error(`Unknown option for ${command}: --${unsupported}`);
  const task = values.task?.toLowerCase();
  if (task !== undefined && !catalogTasks.includes(task)) throw new Error(`--task must be one of ${catalogTasks.join(", ")}.`);
  const sort = values.sort ?? "best";
  if (sort !== "best" && sort !== "size" && sort !== "speed" && sort !== "intelligence" && sort !== "newest") {
    throw new Error("--sort must be best, speed, size, intelligence or newest.");
  }
  const maxSize = values["max-size"] === undefined ? undefined : Number(values["max-size"]);
  if (maxSize !== undefined && (!Number.isFinite(maxSize) || maxSize <= 0)) {
    throw new Error("--max-size must be a positive number of GiB.");
  }

  const filters: CatalogFilters = { task, sort, maxSize, fit: values.fit, quant: values.quant?.toUpperCase() };
  const limit = browse ? positiveInteger(values.limit, "limit", 25) : positiveInteger(values.top, "top", 3);
  const dryRun = Boolean(values["dry-run"]);
  if (values.install !== undefined && !values.install.trim()) throw new Error("--install needs a selection.");
  if (values.json && values.install && !dryRun) throw new Error("Add --dry-run to preview --install with --json.");
  return { query: positionals.join(" "), filters, limit, dryRun, json: values.json, install: values.install };
}
