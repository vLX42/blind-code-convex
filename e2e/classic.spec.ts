import { expect, test } from "@playwright/test";

// Classic games still get the classic screens (the Christmas wrappers only
// switch on gameMode === "christmas").
test("a classic game still shows the classic reveal and play redirect", async ({ page, request }) => {
  const key = process.env.SIMULATE_SECRET ? `&key=${encodeURIComponent(process.env.SIMULATE_SECRET)}` : "";
  const res = await request.get(`/api/simulate?players=3&advance=reveal${key}`, { timeout: 60_000 });
  const sim = await res.json();
  expect(res.ok(), sim.error).toBe(true);
  const code = sim.game.shortCode as string;

  await page.goto(`/results/${code}`);
  await expect(page.getByText("The votes are in...")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("christmas-results")).toHaveCount(0);

  // The game has ended, so the classic play page sends players to results.
  await page.goto(`/play/${code}`);
  await expect(page).toHaveURL(new RegExp(`/results/${code}$`), { timeout: 30_000 });
});
