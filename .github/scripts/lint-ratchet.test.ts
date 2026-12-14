import { describe, expect, test } from "bun:test";
import { ARGV_BUDGET, argvBatches } from "./lint-ratchet.ts";

describe("argvBatches", () => {
  test("keeps one short list in one batch", () => {
    expect(argvBatches(["a.ts", "b.ts"])).toEqual([["a.ts", "b.ts"]]);
  });

  test("splits before a command line could outgrow the Windows limit, and loses no file", () => {
    const long = `${"p".repeat(200)}.ts`;
    const files = Array.from({ length: 200 }, () => long);
    const batches = argvBatches(files);
    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) expect(batch.join(" ").length).toBeLessThan(ARGV_BUDGET);
    expect(batches.flat()).toEqual(files);
  });

  test("an empty list is no batch at all", () => {
    expect(argvBatches([])).toEqual([]);
  });
});
