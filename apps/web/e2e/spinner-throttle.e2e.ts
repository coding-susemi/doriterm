import { agentRow, endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

test("only visible foreground work animates, and resumes on the shared clock", async ({ page }) => {
  const address = startAgent("host", "spin-throttle", "working");
  try {
    await page.goto("/");
    const agents = page.getByRole("region", { name: "Agents", exact: true });
    const turn = agentRow(agents, "spin-throttle", false).locator('[data-slot="spinner-turn"]').first();
    await expect(turn).toBeVisible({ timeout: 20_000 });
    const state = () => turn.evaluate((el) => el.getAnimations().map((a) => a.playState));
    const visibility = (hidden: boolean) =>
      page.evaluate((value) => {
        Object.defineProperties(document, {
          hidden: { configurable: true, value },
          visibilityState: { configurable: true, value: value ? "hidden" : "visible" },
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);

    await expect.poll(state).toEqual(["running"]);
    await visibility(true);
    await expect.poll(state).toEqual(["paused"]);
    await visibility(false);
    await expect.poll(state).toEqual(["running"]);
    await turn.evaluate((el) => el.setAttribute("style", "translate: 0 200vh"));
    await expect.poll(state).toEqual(["paused"]);
    await turn.evaluate((el) => el.removeAttribute("style"));
    await expect.poll(state).toEqual(["running"]);
    const background = async (key: string) => {
      await agents.evaluate((el, name) => el.setAttribute(name, "false"), key);
      await expect.poll(state).toEqual(["paused"]);
      await agents.evaluate((el, name) => el.removeAttribute(name), key);
      await expect.poll(state).toEqual(["running"]);
    };
    await background("data-focused");
    await background("data-pane-shown");
    await page.evaluate(() => document.documentElement.setAttribute("data-motion", "off"));
    await expect.poll(state).toEqual(["paused"]);
    await expect(turn).toBeVisible();
    await page.evaluate(() => document.documentElement.removeAttribute("data-motion"));
    await expect.poll(state).toEqual(["running"]);
    await expect.poll(() => turn.evaluate((el) => el.getAnimations()[0]?.startTime)).toBe(0);
  } finally {
    endAgent("host", address);
  }
});
