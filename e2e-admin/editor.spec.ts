import { type Page, expect, test } from "@playwright/test";
import { bookingEnabled } from "../content/booking";

test.describe.configure({ mode: "serial" });

async function signIn(page: Page, next: string) {
  await page.goto(`/api/auth/test-signin/?next=${encodeURIComponent(next)}`);
  await expect(page).toHaveURL(new RegExp(`${next.replaceAll("/", "\\/")}$`));
}

// The toolbar status. dnd-kit adds its own role="status" element, so the
// selector names the paragraph; Next keeps a route it left mounted but hidden,
// hence :visible.
const status = (page: Page) => page.locator('p[role="status"]:visible').first();
// The admin's in-page confirmation (a native modal <dialog>, not window.confirm).
const ask = (page: Page) => page.getByRole("dialog");

// Drafts are saved only by hand: Save draft (or Cmd/Ctrl+S). Publish saves an
// unsaved edit first, so a test that publishes needs no save of its own.
async function saveDraft(page: Page) {
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
}

async function publish(page: Page) {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(status(page)).toContainText("Published", { timeout: 15_000 });
}

test("the admin home lists pages, home documents, Selected work and sources", async ({ page }) => {
  await signIn(page, "/admin/");
  for (const name of ["Pages", "Home", "Selected work", "Notes", "Sources"]) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const nebuu = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Nebuu", exact: true }) });
  await expect(nebuu).toContainText("repo");
  await expect(page.getByText("Database unavailable.")).toBeVisible();
});

test("Lab: edits stay unsaved until saved by hand, leaving warns, publish to the home", async ({ page }) => {
  await signIn(page, "/admin/lab/");
  const preview = page.frameLocator('iframe[title="Preview"]').locator("#lab");
  await expect(preview).toBeVisible();
  await page.getByRole("button", { name: "Add entry" }).click();
  const row = page.getByTestId("lab-row").last();
  await row.getByLabel("Title").fill("E2E Lab");
  await row.getByLabel("Description").fill("Added by the admin e2e.");
  await row.getByLabel("Year").fill("2026");

  // No autosave: the edit stays local and the preview keeps the last draft.
  await expect(status(page)).toHaveText("Unsaved changes");
  await expect(page.getByRole("button", { name: "Save draft" })).toBeEnabled();
  await page.waitForTimeout(2000);
  await expect(status(page)).toHaveText("Unsaved changes");
  await expect(preview).not.toContainText("E2E Lab");

  // The shortcut saves, and the preview reloads with the draft.
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await expect(preview).toContainText("E2E Lab");

  // Leaving with an unsaved edit asks first; Cancel stays on the page.
  await row.getByLabel("Description").fill("Edited again by the admin e2e.");
  await expect(status(page)).toHaveText("Unsaved changes");
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Admin" }).click();
  await expect(ask(page)).toHaveAccessibleName("You have unsaved changes. Leave without saving?");
  await ask(page).getByRole("button", { name: "Cancel" }).click();
  await expect(ask(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/lab\/$/);
  await expect(row.getByLabel("Description")).toHaveValue("Edited again by the admin e2e.");

  // Accepting leaves and drops the edit: coming back (in-app, then after a
  // reload) shows the saved draft, with nothing unsaved.
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Admin" }).click();
  await expect(ask(page)).toHaveAccessibleName("You have unsaved changes. Leave without saving?");
  await ask(page).getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
  await page.getByRole("link", { name: "Lab", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/lab\/$/);
  const back = page.getByTestId("lab-row").filter({ visible: true }).last();
  await expect(back.getByLabel("Description")).toHaveValue("Added by the admin e2e.");
  await expect(status(page)).not.toHaveText("Unsaved changes");
  await page.reload();
  await expect(page.getByTestId("lab-row").last().getByLabel("Description")).toHaveValue("Added by the admin e2e.");
  await expect(status(page)).toContainText("Draft saved");

  // Cmd/Ctrl+S inside the preview saves too.
  await page.getByTestId("lab-row").last().getByLabel("Description").fill("Edited again by the admin e2e.");
  await page.frameLocator('iframe[title="Preview"]').locator("#lab h2").click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
  await expect(preview).toContainText("Edited again by the admin e2e.");

  await publish(page);
  await page.goto("/");
  await expect(page.locator("#lab")).toContainText("E2E Lab");
  await expect(page.locator("#lab")).toContainText("Edited again by the admin e2e.");
});

test("Nebuu: add, move and delete blocks, upload an image, publish", async ({ page }) => {
  await signIn(page, "/admin/work/nebuu/");

  await page.getByRole("button", { name: "+ Text" }).click();
  await page.getByLabel("Heading", { exact: true }).fill("E2E notes");
  await page.getByLabel("Body 1", { exact: true }).fill("Written by the admin e2e.");
  const notes = page.locator("li", { has: page.locator('[data-block="e2e-notes"]') });
  await notes.getByRole("button", { name: "Move up" }).first().click();
  await page.getByRole("button", { name: "Delete block Editions" }).click();
  await expect(ask(page)).toHaveAccessibleName('Delete "Editions"?');
  await ask(page).getByRole("button", { name: "Delete", exact: true }).click();

  // Each card's toggle is its only button with aria-expanded (the remove
  // buttons also carry the card's name).
  await page.locator('[data-block="highlights"] button[aria-expanded]').first().click();
  const cards = page.locator('[data-image="cards"]');
  await cards.locator("button[aria-expanded]").click();
  await cards.getByLabel("Upload image").setInputFiles(".e2e-admin/fixtures/wide.png");
  await expect(cards.locator("img")).toBeVisible({ timeout: 20_000 });
  // A HEIC replaces it, converted to a JPEG in the browser.
  const pngSrc = await cards.locator("img").getAttribute("src");
  await cards.getByLabel("Upload image").setInputFiles(".e2e-admin/fixtures/wide.heic");
  await expect(cards.locator("img")).not.toHaveAttribute("src", pngSrc ?? "", { timeout: 30_000 });
  await expect(cards.getByRole("alert")).toHaveCount(0);
  // Publish saves the unsaved edits first.
  await publish(page);

  await page.goto("/work/nebuu/");
  await expect(page.getByRole("heading", { name: "E2E notes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Editions" })).toHaveCount(0);
  const ids = await page.locator("main section[id]").evaluateAll((sections) => sections.map((section) => section.id));
  expect(ids.indexOf("e2e-notes")).toBeLessThan(ids.indexOf("highlights"));
  await expect(page.locator('#highlights img[src*="/api/media-dev/media/work/nebuu/cards-"]')).toHaveCount(1);
});

test("Nebuu: a GIF becomes a looping clip with a poster, paused by its button without opening the viewer", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "/admin/work/nebuu/");
  await page.locator('[data-block="highlights"] button[aria-expanded]').first().click();
  const cards = page.locator('[data-image="cards"]');
  await cards.locator("button[aria-expanded]").click();
  await cards.getByLabel("Upload image").setInputFiles("e2e-admin/fixtures/clip.gif");
  await expect(cards.getByText("Motion", { exact: true })).toBeVisible({ timeout: 90_000 });
  await publish(page);

  await page.goto("/work/nebuu/");
  const video = page.locator("#highlights video[poster]");
  await expect(video).toHaveCount(1);
  await expect(video).toHaveAttribute("src", /\.mp4$/);
  await expect(video).toHaveAttribute("poster", /.+/);
  // The source must actually be served (and seekable), not just named.
  await video.scrollIntoViewIfNeeded();
  await video.evaluate((el: HTMLVideoElement) => el.load()); // preload="none" waits for play otherwise
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);

  // The pause button sits above the viewer opener: a real click must pause the
  // clip and leave the viewer closed.
  await video.hover({ force: true });
  await page.getByRole("button", { name: "Pause animation" }).click();
  await expect(page.getByRole("button", { name: "Play animation" })).toBeVisible();
  expect(await video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  await expect(page).not.toHaveURL(/fig=/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Selected work shows stills only.
  await page.goto("/");
  await expect(page.locator("#selected-work video")).toHaveCount(0);
});

test("Nebuu: a 4:3 still is Frame on the wash, a portrait clip Natural with no wash", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "/admin/work/nebuu/");
  await page.locator('[data-block="highlights"] button[aria-expanded]').first().click();

  const site = page.locator('[data-image="site"]');
  await site.locator("button[aria-expanded]").click();
  await site.getByLabel("Upload image").setInputFiles(".e2e-admin/fixtures/four-three.png");
  await expect(site.getByText("1600×1200 · 4:3")).toBeVisible();
  await expect(site.getByRole("radio", { name: "Frame" })).toBeChecked();
  // The cards draw the picked file at once; wait for the processed upload (its
  // rendition in the card header) so publishing doesn't race the upload result.
  await expect(site.locator('img[src*="/api/media-dev/"]').first()).toBeVisible({ timeout: 30_000 });

  const game = page.locator('[data-image="game"]');
  await game.locator("button[aria-expanded]").click();
  await game.getByLabel("Upload image").setInputFiles(".e2e-admin/fixtures/portrait.mp4");
  await expect(game.getByText("480×854")).toBeVisible();
  await expect(game.getByText("Under 1280px wide: it shows at its own size, never enlarged.")).toBeVisible();
  await game.getByRole("radio", { name: "Natural" }).check({ force: true });
  await expect(game.getByText("Motion", { exact: true })).toBeVisible({ timeout: 90_000 });
  await publish(page);

  await page.goto("/work/nebuu/");
  const frame = page.locator('#highlights [data-drawing="frame"]');
  await expect(frame).toHaveCount(1);
  await expect(frame.locator("img")).toHaveCount(1);
  // The Nebuu clip from the test before plus this portrait one; neither sits on the wash.
  const videos = page.locator("#highlights video");
  await expect(videos).toHaveCount(2);
  await expect(page.locator('#highlights [data-drawing="frame"] video')).toHaveCount(0);
  // The portrait clip keeps its own shape: taller than wide.
  const shapes = await videos.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return r.height > r.width; }));
  expect(shapes.filter(Boolean)).toHaveLength(1);
});

test("Beatografi: a full-page screenshot set to Crop matches a 16:10 neighbour and scrolls in the viewer", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "/admin/work/beatografi/");
  await page.locator('[data-block="highlights"] button[aria-expanded]').first().click();

  const tall = page.locator('[data-image="marketplace"]');
  await tall.locator("button[aria-expanded]").click();
  await tall.getByLabel("Upload image").setInputFiles(".e2e-admin/fixtures/full-page.png");
  await tall.getByRole("radio", { name: "Crop" }).check({ force: true });
  await expect(tall.locator('img[src*="/api/media-dev/"]').first()).toBeVisible({ timeout: 30_000 });

  const wide = page.locator('[data-image="beat-page"]');
  await wide.locator("button[aria-expanded]").click();
  await wide.getByLabel("Upload image").setInputFiles(".e2e-admin/fixtures/wide.png");
  await expect(wide.locator('img[src*="/api/media-dev/"]').first()).toBeVisible({ timeout: 30_000 });
  await publish(page);

  // The two stay the same size at every width.
  await page.goto("/work/beatografi/");
  const box = (id: string) => page.locator(`#highlights [data-media="${id}"] img`).evaluate((el) => {
    const { width, height } = el.getBoundingClientRect();
    return { width, height };
  });
  for (const width of [390, 1440, 2200]) {
    await page.setViewportSize({ width, height: 900 });
    const [a, b] = [await box("marketplace"), await box("beat-page")];
    expect(Math.abs(a.width - b.width)).toBeLessThan(1);
    expect(Math.abs(a.height - b.height)).toBeLessThan(1);
  }

  // The viewer shows all of it, wide, inside a stage that scrolls by key and wheel.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator("[data-viewer-ready]")).toBeAttached();
  await page.locator('#highlights [data-media="marketplace"]').click();
  const stage = page.getByRole("region", { name: "full image" });
  await expect(stage).toBeVisible();
  const size = await stage.evaluate((el) => {
    const img = el.querySelector("img")!.getBoundingClientRect();
    return { client: el.clientHeight, scroll: el.scrollHeight, width: img.width, ratio: img.height / img.width, bottom: el.getBoundingClientRect().bottom };
  });
  expect(size.width).toBeGreaterThan(1200);
  expect(size.ratio).toBeCloseTo(2745 / 1440, 1);
  expect(size.scroll).toBeGreaterThan(size.client * 2);
  expect(size.bottom).toBeLessThan(900);
  const top = () => stage.evaluate((el) => el.scrollTop);
  await page.keyboard.press("ArrowDown");
  await expect.poll(top).toBeGreaterThan(0);
  await stage.hover();
  await page.mouse.wheel(0, 5000);
  await expect.poll(() => stage.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop))).toBeLessThanOrEqual(1);

  // ← → still step, and the 16:10 figure fits the stage as before.
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/fig=beat-page$/);
  await expect(stage).toHaveCount(0);
});

// A cancelable beforeunload, as closing the tab sends: true when the page asks.
const asksBeforeUnload = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test("Bio: an edit left by Back still warns on close, then publish it to the home", async ({ page }) => {
  await signIn(page, "/admin/");
  await page.getByRole("link", { name: "Bio", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/bio\/$/);
  await page.getByLabel("Lead, continued").fill("Edited by the admin e2e.");
  await expect(status(page)).toHaveText("Unsaved changes");
  expect(await asksBeforeUnload(page)).toBe(true);
  // Back is a soft navigation with no prompt; the edit stays in the hidden
  // editor, so closing the tab still asks, and Forward shows it again.
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/$/);
  expect(await asksBeforeUnload(page)).toBe(true);
  await page.goForward();
  await expect(page).toHaveURL(/\/admin\/bio\/$/);
  await expect(page.getByLabel("Lead, continued")).toHaveValue("Edited by the admin e2e.");
  await saveDraft(page);
  expect(await asksBeforeUnload(page)).toBe(false);
  await publish(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Edited by the admin e2e.");
});

test("Selected work: move Nebuu up one place", async ({ page }) => {
  await signIn(page, "/admin/");
  await page.locator("li", { has: page.locator('[data-pin="nebuu/game"]') }).getByRole("button", { name: "Move up" }).click();
  await expect(status(page)).toHaveText("Unsaved changes");
  await publish(page);
  await page.goto("/");
  await expect(page.locator("#selected-work li").nth(3)).toContainText("Nebuu");
});

test("New page: create, publish, see it live, then delete it", async ({ page }) => {
  await signIn(page, "/admin/work/new/");
  await page.getByLabel("Title").fill("E2E Page");
  await page.getByLabel("Kind").fill("test page");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/admin\/work\/e2e-page\/$/);
  await expect(page.getByText("New page: not on the site until you publish it.")).toBeVisible();
  // Never published: nothing to go back to, so no Discard draft.
  await expect(page.getByRole("button", { name: "Discard draft" })).toHaveCount(0);

  await page.getByLabel("Intro").fill("A page made by the admin e2e.");
  await page.getByLabel("Facts 2 Value").fill("2026");
  await page.locator('[data-block="what-i-did"] button[aria-expanded]').click();
  await page.getByLabel("Body 1", { exact: true }).fill("Built it.");
  await saveDraft(page);
  await publish(page);
  // The publish refreshes the server props: the page is live now.
  await expect(page.getByText("New page: not on the site until you publish it.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open page ↗" })).toHaveAttribute("href", "/work/e2e-page/");
  await expect(page.getByRole("button", { name: "Discard draft" })).toBeVisible();

  await page.goto("/work/e2e-page/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("E2E Page.");

  await signIn(page, "/admin/work/e2e-page/");
  await page.getByRole("button", { name: "Delete page" }).click();
  await expect(ask(page)).toHaveAccessibleName("Delete E2E Page? It leaves the site at once.");
  await ask(page).getByRole("button", { name: "Delete page" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
  expect((await page.request.get("/work/e2e-page/")).status()).toBe(404);
});

test("Unpublish takes a page off the site with its links and pin, and Publish brings it back", async ({ page }) => {
  await page.goto("/");
  const row = page.locator("#experience li li").filter({ hasText: "Beatografi" });
  await expect(row.getByRole("link", { name: "Beatografi" })).toBeVisible();
  const before = await row.innerText();
  await expect(page.locator("#selected-work")).toContainText("Beatografi");

  await signIn(page, "/admin/work/beatografi/");
  await page.getByRole("button", { name: "Unpublish" }).click();
  await expect(ask(page)).toHaveAccessibleName("Unpublish Beatografi? It leaves the site at once. Its content stays here, and Publish brings it back.");
  await ask(page).getByRole("button", { name: "Unpublish" }).click();
  await expect(status(page)).toContainText("Unpublished");
  await expect(page.getByText("Unpublished: not on the site")).toBeVisible();
  await expect(page.getByRole("button", { name: "Unpublish" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open page ↗" })).toHaveCount(0);

  expect((await page.request.get("/work/beatografi/")).status()).toBe(404);
  await page.goto("/");
  await expect(row).toHaveText(/Beatografi/);
  await expect(row.getByRole("link")).toHaveCount(0);
  expect(await row.innerText()).toBe(before);
  await expect(page.locator("#selected-work")).not.toContainText("Beatografi");

  await page.goto("/admin/");
  const listed = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Beatografi", exact: true }) });
  await expect(listed).toContainText("unpublished · not live");
  await listed.getByRole("link").click();
  await expect(status(page)).toContainText("Unpublished");
  // Nothing was edited: Publish is on, and the page comes back as it was.
  await publish(page);
  await expect(page.getByRole("link", { name: "Open page ↗" })).toBeVisible();
  await page.goto("/work/beatografi/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Beatografi");
  await page.goto("/");
  await expect(row.getByRole("link", { name: "Beatografi" })).toBeVisible();
  await expect(page.locator("#selected-work")).toContainText("Beatografi");
});

test("the footer offers Edit after sign-in", async ({ page }) => {
  await signIn(page, "/admin/");
  await page.goto("/work/nebuu/");
  await expect(page.locator("footer").getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/admin/work/nebuu/");
});

test("Gonna: a publish issue names its field, opens its card, and a pin publishes without a note", async ({ page }) => {
  await signIn(page, "/admin/work/gonna/");
  const block = page.locator('[data-block="highlights"]');
  await block.locator("button[aria-expanded]").first().click();
  const card = page.locator('[data-image="gonna-iphone"]');
  await card.locator("button[aria-expanded]").click();
  await card.getByLabel("Pin to Selected work").check();
  await card.getByLabel("Pin title").fill("");
  await expect(card.getByText("One line, optional")).toBeVisible();
  // Close both cards: the banner has to open them again.
  await block.locator("button[aria-expanded]").first().click();
  // Publish saves first, then refuses.
  await page.getByRole("button", { name: "Publish", exact: true }).click();

  const banner = page.getByRole("alert").filter({ hasText: "Publishing is blocked:" });
  const issue = banner.getByRole("button", { name: "Gonna › Highlights › Gonna for iPhone › Pin title: is required" });
  await expect(issue).toBeVisible();
  await issue.click();
  const toggle = card.locator("button[aria-expanded]");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toBeFocused();
  await expect(card).toContainText("Pin title: is required");
  // The form column scrolled, not the document.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(card).toBeInViewport();

  await card.getByLabel("Pin title").fill("Gonna for iPhone");
  // After an edit the banner keeps the label as text, no longer a button.
  const found = page.getByRole("alert").filter({ hasText: "The last publish attempt found:" });
  await expect(found).toContainText("Gonna › Highlights › Gonna for iPhone › Pin title: is required");
  await expect(found.getByRole("button")).toHaveCount(0);
  await saveDraft(page);
  await publish(page);
  await expect(page.getByRole("alert").filter({ hasText: "Gonna for iPhone" })).toHaveCount(0);

  await page.goto("/");
  const item = page.locator("#selected-work li").filter({ hasText: "Gonna for iPhone" });
  await expect(item).toHaveCount(1);
  await expect(item.locator("p.text-fg-muted")).toHaveCount(0);
});

test("Resume: add a bullet, publish, see it on /resume/ and in a new PDF", async ({ page, request }) => {
  const before = await (await request.get("/resume.pdf")).body();
  await signIn(page, "/admin/resume/");
  await expect(page.frameLocator('iframe[title="Preview"]').locator("#experience")).toBeVisible();
  const primetek = page.getByTestId("resume-role").filter({ hasText: "PrimeTek" });
  await primetek.getByRole("button", { name: "Add bullet" }).click();
  // A role name, not getByLabel: "Remove PrimeTek bullet N" buttons match that too.
  await primetek.getByRole("textbox", { name: /^PrimeTek bullet \d+$/ }).last().fill("Shipped an e2e bullet from the admin.");
  await publish(page);
  await page.goto("/resume/");
  await expect(page.locator("#experience")).toContainText("Shipped an e2e bullet from the admin.");
  await expect.poll(async () => (await (await request.get("/resume.pdf")).body()).equals(before), { timeout: 15_000 }).toBe(false);
  await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
});

test("Resume: the draft PDF preview opens for the signed-in admin", async ({ page }) => {
  await signIn(page, "/admin/resume/");
  const response = await page.request.get("/admin/preview/resume.pdf");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
});

test("Bio: Open to work and Book a call on home switch the home", async ({ page }) => {
  await signIn(page, "/admin/bio/");
  await page.getByLabel("Open to work").uncheck();
  if (bookingEnabled()) await page.getByLabel("Book a call on home").uncheck();
  await publish(page);
  await page.goto("/");
  await expect(page.locator("#identity")).not.toContainText("Open to work");
  await expect(page.locator("#identity").getByRole("link", { name: "Book a call" })).toHaveCount(0);
  if (bookingEnabled()) {
    await page.goto("/resume/");
    await expect(page.locator("#resume").getByRole("link", { name: "Book a call" })).toBeVisible();
  }
  // Back as they were, for the tests after this one.
  await signIn(page, "/admin/bio/");
  await page.getByLabel("Open to work").check();
  if (bookingEnabled()) await page.getByLabel("Book a call on home").check();
  await publish(page);
});
