import { HcRpcError, type Terminal } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { removeVerifiedLane } from "./lane-cleanup.ts";

const finished: Terminal = {
  address: "t99",
  argv: ["agent"],
  cwd: "/demo",
  cols: 80,
  rows: 24,
  screen: "exact",
  state: "finished",
  reason: "exited",
  exit_code: 0,
  created_ms: 42,
  finished_ms: 43,
  labels: { "dori.verified": "42:43" },
};

function fixture(pane: Terminal) {
  const panes = new Map([[pane.address, pane]]);
  return {
    panes,
    async get(address: string) {
      const found = panes.get(address);
      if (found) return found;
      throw new HcRpcError({ code: 3, message: "missing", data: { kind: "not_found" } });
    },
    async remove(address: string) {
      return panes.delete(address);
    },
  };
}

test.each([finished, { ...finished, reason: "killed", exit_code: 1 }])(
  "host receipts verified autonomous removal only after hc confirms absence: %j",
  async (pane) => {
    const core = fixture(pane);
    expect(await removeVerifiedLane(core, finished.address)).toBe("lane: removed t99@42:43; not_found");
    expect(core.panes.size).toBe(0);
  },
);

test.each([
  { state: "live" },
  { labels: {} },
  { created_ms: 41 },
  { finished_ms: 44 },
  { address: "machine/t8s" },
  { title: "OmO Workers" },
  { argv: ["viewer.mjs"] },
  { exit_code: 1 },
  { reason: "signaled", exit_code: null },
])("host preserves unsafe lane %j", async (change) => {
  const pane = { ...finished, ...change };
  const core = fixture(pane);
  expect(await removeVerifiedLane(core, pane.address)).toBeUndefined();
  expect(core.panes.get(pane.address)).toBe(pane);
});
