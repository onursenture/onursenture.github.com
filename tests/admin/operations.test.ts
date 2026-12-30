import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { experience } from "@/content/experience";
import { productPages } from "@/content/work";
import type { OrgId } from "@/content/orgs";
import type { ProductPage } from "@/content/work/types";
import { createPage, deletePage, discardDraft, newPage, publishDoc, resetDoc, saveDraft, unpublishPage } from "@/lib/admin/operations";
import { FileContentStore } from "@/lib/content/file-store";
import { indexSlugs, publishedValues, repoSite, resolveSite } from "@/lib/content/site";
import type { ContentStore } from "@/lib/content/store";

const t0 = new Date("2026-10-04T10:00:00.000Z");
const t1 = new Date("2026-10-04T10:01:00.000Z");
const any = () => true;
const nebuu = productPages.find((p) => p.slug === "nebuu")!;
const repo = repoSite();

let store: ContentStore;
beforeEach(() => {
  store = new FileContentStore(join(mkdtempSync(join(tmpdir(), "ops-")), "store.json"));
});

const live = async () => resolveSite(publishedValues(await store.listDocs()));

describe("saveDraft", () => {
  it("saves, then refuses a stale expected time", async () => {
    const first = await saveDraft(store, "lab", [], null, t0);
    expect(first).toEqual({ status: "ok", draftUpdatedAt: t0.toISOString() });
    expect(await saveDraft(store, "lab", [], null, t1)).toEqual({ status: "conflict" });
    expect(await saveDraft(store, "lab", [], t0.toISOString(), t1)).toEqual({ status: "ok", draftUpdatedAt: t1.toISOString() });
  });

  it("refuses a draft over 1 MB", async () => {
    const result = await saveDraft(store, "lab", "x".repeat(1_000_001), null, t0);
    expect(result).toMatchObject({ status: "invalid" });
  });
});

describe("publishDoc", () => {
  it("needs a draft", async () => {
    expect(await publishDoc(store, "lab", t0, any)).toEqual({ status: "invalid", issues: [{ doc: "lab", at: "", message: "there is no draft to publish" }] });
  });

  it("reports schema problems with their path", async () => {
    await saveDraft(store, "lab", [{ title: "", description: "x" }], null, t0);
    const result = await publishDoc(store, "lab", t1, any);
    expect(result.status).toBe("invalid");
    expect(result.status === "invalid" && result.issues[0]).toMatchObject({ doc: "lab", at: "0/title" });
  });

  it("refuses to publish a draft newer than the caller saw", async () => {
    await saveDraft(store, "lab", [{ title: "A", description: "x" }], null, t0);
    await saveDraft(store, "lab", [{ title: "B", description: "x" }], t0.toISOString(), t1);
    expect(await publishDoc(store, "lab", t1, any, t0.toISOString())).toEqual({ status: "conflict" });
    expect((await store.getDoc("lab"))?.published).toBeNull();
    expect(await publishDoc(store, "lab", t1, any, t1.toISOString())).toEqual({ status: "ok", publishedAt: t1.toISOString() });
  });

  it("publishes an edited page and clears its draft", async () => {
    await saveDraft(store, "work/nebuu", { ...nebuu, intro: "New intro." }, null, t0);
    expect(await publishDoc(store, "work/nebuu", t1, any)).toEqual({ status: "ok", publishedAt: t1.toISOString() });
    expect((await live()).pages.find((p) => p.slug === "nebuu")?.intro).toBe("New intro.");
    expect((await store.getDoc("work/nebuu"))?.draft).toBeNull();
  });

  it("publishes a pin with an empty note, but not one without a title", async () => {
    const withPin = (pin: { title: string; note: string }): ProductPage => ({
      ...nebuu,
      blocks: nebuu.blocks.map((block) => (block.kind === "images" ? { ...block, images: block.images.map((image, i) => (i === 0 ? { ...image, pin } : image)) } : block)),
    });
    await saveDraft(store, "work/nebuu", withPin({ title: "", note: "" }), null, t0);
    expect(await publishDoc(store, "work/nebuu", t1, any)).toMatchObject({ status: "invalid", issues: [{ doc: "work/nebuu", at: expect.stringMatching(/\/pin\/title$/), message: "is required" }] });
    const doc = await store.getDoc("work/nebuu");
    await saveDraft(store, "work/nebuu", withPin({ title: "Cards", note: "" }), doc!.draftUpdatedAt!.toISOString(), t1);
    expect(await publishDoc(store, "work/nebuu", t1, any)).toEqual({ status: "ok", publishedAt: t1.toISOString() });
    const images = (await live()).pages.find((p) => p.slug === "nebuu")!.blocks.flatMap((block) => (block.kind === "images" ? block.images : []));
    expect(images.find((image) => image.pin?.title === "Cards")?.pin).toEqual({ title: "Cards", note: "" });
  });

  it("refuses a page that breaks another document", async () => {
    const noYears: ProductPage = { ...nebuu, facts: nebuu.facts.filter((f) => f.label !== "Years") };
    await saveDraft(store, "work/nebuu", noYears, null, t0);
    expect(await publishDoc(store, "work/nebuu", t1, any)).toEqual({
      status: "invalid",
      issues: [{ doc: "work/nebuu", at: "facts", message: "Experience links this page, so it needs a Years fact" }],
    });
    expect((await store.getDoc("work/nebuu"))?.published).toBeNull();
  });

  it("refuses a page whose slug changed", async () => {
    await saveDraft(store, "work/nebuu", { ...nebuu, slug: "nebuu-2" }, null, t0);
    expect(await publishDoc(store, "work/nebuu", t1, any)).toMatchObject({ status: "invalid", issues: [{ at: "slug" }] });
  });

  it("refuses an Experience publish that drops an org the resume uses", async () => {
    await saveDraft(store, "experience", experience.filter((entry) => entry.org !== "etiya"), null, t0);
    const result = await publishDoc(store, "experience", t1, any);
    expect(result).toEqual({ status: "invalid", issues: [{ doc: "resume", at: "roles/2", message: "Etiya has bullets on the resume but is not in Experience; clear them on the resume first" }] });
  });
});

describe("createPage", () => {
  it("creates a draft-only page that goes live, last in the index, on its first valid publish", async () => {
    expect(await createPage(store, { slug: "new-thing", org: "orkestra", title: "New Thing", kind: "game" }, t0)).toEqual({ status: "ok", slug: "new-thing" });
    expect(indexSlugs(publishedValues(await store.listDocs()))).not.toContain("new-thing");
    expect((await publishDoc(store, "work/new-thing", t1, any)).status).toBe("invalid");

    const doc = await store.getDoc("work/new-thing");
    const draft = doc!.draft as ProductPage;
    const filled: ProductPage = {
      ...draft,
      intro: "A new thing.",
      facts: draft.facts.map((fact) => (fact.label === "Years" ? { ...fact, value: "2026" } : fact)),
      blocks: [{ kind: "text", id: "what-i-did", heading: "What I did", body: ["Made it."] }],
    };
    await saveDraft(store, "work/new-thing", filled, doc!.draftUpdatedAt!.toISOString(), t1);
    expect((await publishDoc(store, "work/new-thing", t1, any)).status).toBe("ok");
    expect((await live()).pages.at(-1)?.slug).toBe("new-thing");
  });

  it("refuses a taken or malformed slug and a missing title", async () => {
    const result = await createPage(store, { slug: "nebuu", org: "orkestra", title: " ", kind: "" }, t0);
    expect(result).toMatchObject({ status: "invalid" });
    expect(result.status === "invalid" && result.issues.map((i) => i.at)).toEqual(["title", "slug"]);
    expect((await createPage(store, { slug: "Bad Slug", org: "orkestra", title: "X", kind: "" }, t0)).status).toBe("invalid");
  });

  it("refuses an org that is only an Object prototype key", async () => {
    const result = await createPage(store, { slug: "proto", org: "toString" as OrgId, title: "P", kind: "" }, t0);
    expect(result).toMatchObject({ status: "invalid", issues: [{ at: "org" }] });
    expect(await store.getDoc("work/proto")).toBeNull();
  });

  it("reserves the slug of the new-page form", async () => {
    expect((await createPage(store, { slug: "new", org: "orkestra", title: "New", kind: "" }, t0)).status).toBe("invalid");
  });

  it("starts from the org's role and name and one What I did block", () => {
    const page = newPage({ slug: "x", org: "primetek", title: "X", kind: "kit" });
    expect(page.facts).toEqual([
      { label: "Role", value: experience.find((e) => e.org === "primetek")!.role },
      { label: "Years", value: "" },
      { label: "At", value: "PrimeTek" },
    ]);
    expect(page.lead).toEqual({ strong: "X.", rest: "" });
    expect(page.blocks).toEqual([{ kind: "text", id: "what-i-did", heading: "What I did", body: [""] }]);
  });
});

describe("deletePage", () => {
  it("is blocked while Experience and Resume link the page", async () => {
    const result = await deletePage(store, "nebuu", t0, any);
    expect(result).toMatchObject({ status: "invalid" });
    expect(result.status === "invalid" && result.issues.map((i) => i.doc)).toContain("experience");
    expect(result.status === "invalid" && result.issues.map((i) => i.doc)).toContain("resume");
  });

  it("removes an unlinked page from the index and drops its row", async () => {
    const withoutNebuu = experience.map((entry) => ({ ...entry, children: entry.children.filter((c) => c.href !== "/work/nebuu/") }));
    await saveDraft(store, "experience", withoutNebuu, null, t0);
    await publishDoc(store, "experience", t0, any);
    const resumeWithoutNebuu = { ...repo.resume, projects: repo.resume.projects.filter((p) => p.href !== "/work/nebuu/") };
    await saveDraft(store, "resume", resumeWithoutNebuu, null, t0);
    await publishDoc(store, "resume", t0, any);
    await saveDraft(store, "work/nebuu", nebuu, null, t0);
    expect(await deletePage(store, "nebuu", t1, any)).toEqual({ status: "ok" });
    expect((await live()).pages.map((p) => p.slug)).not.toContain("nebuu");
    expect(await store.getDoc("work/nebuu")).toBeNull();
  });

  it("refuses a slug that is not kebab-case, and touches nothing", async () => {
    await saveDraft(store, "lab", [], null, t0);
    const result = await deletePage(store, "../lab", t1, any);
    expect(result).toMatchObject({ status: "invalid", issues: [{ at: "slug" }] });
    expect(await store.getDoc("lab")).not.toBeNull();
  });

  it("drops a page that was never published", async () => {
    await createPage(store, { slug: "draft-only", org: "orkestra", title: "Draft", kind: "" }, t0);
    expect(await deletePage(store, "draft-only", t1, any)).toEqual({ status: "ok" });
    expect(await store.getDoc("work/draft-only")).toBeNull();
  });
});

describe("discardDraft and resetDoc", () => {
  it("discards the draft and keeps the published value", async () => {
    await saveDraft(store, "lab", [{ title: "A", description: "B" }], null, t0);
    await publishDoc(store, "lab", t0, any);
    await saveDraft(store, "lab", [], null, t1);
    expect(await discardDraft(store, "lab")).toEqual({ status: "ok" });
    expect(await store.getDoc("lab")).toMatchObject({ draft: null, published: [{ title: "A", description: "B" }] });
  });

  it("resets a document to the repo, but not a page that only exists in the admin", async () => {
    await saveDraft(store, "work/nebuu", nebuu, null, t0);
    await publishDoc(store, "work/nebuu", t0, any);
    expect(await resetDoc(store, "work/nebuu", any)).toEqual({ status: "ok" });
    expect(await store.getDoc("work/nebuu")).toBeNull();
    await createPage(store, { slug: "admin-only", org: "orkestra", title: "A", kind: "" }, t0);
    expect((await resetDoc(store, "work/admin-only", any)).status).toBe("invalid");
  });

  it("refuses a reset that would leave the site invalid", async () => {
    // Experience without Nebuu, then Nebuu deleted: the repo Experience links
    // it again, so going back to the repo Experience must be refused.
    const withoutNebuu = experience.map((entry) => ({ ...entry, children: entry.children.filter((c) => c.href !== "/work/nebuu/") }));
    await saveDraft(store, "experience", withoutNebuu, null, t0);
    await publishDoc(store, "experience", t0, any);
    const resumeWithoutNebuu = { ...repo.resume, projects: repo.resume.projects.filter((p) => p.href !== "/work/nebuu/") };
    await saveDraft(store, "resume", resumeWithoutNebuu, null, t0);
    await publishDoc(store, "resume", t0, any);
    expect(await deletePage(store, "nebuu", t1, any)).toEqual({ status: "ok" });
    const result = await resetDoc(store, "experience", any);
    expect(result).toMatchObject({ status: "invalid", issues: [{ doc: "experience" }] });
    expect(await store.getDoc("experience")).not.toBeNull();
  });
});

describe("unpublishPage", () => {
  const slugs = async () => (await live()).pages.map((p) => p.slug);

  it("takes a page off the site and keeps its published value and its draft", async () => {
    await saveDraft(store, "work/nebuu", { ...nebuu, intro: "Published." }, null, t0);
    await publishDoc(store, "work/nebuu", t0, any);
    await saveDraft(store, "work/nebuu", { ...nebuu, intro: "Drafted." }, null, t0);
    // Experience and the resume link Nebuu: that does not stop it.
    expect(await unpublishPage(store, "nebuu", t1)).toEqual({ status: "ok" });
    expect(await slugs()).not.toContain("nebuu");
    expect(await store.getDoc("work/nebuu")).toMatchObject({ published: { intro: "Published." }, draft: { intro: "Drafted." } });
  });

  it("publishes an unpublished repo page again without a draft, in its old place", async () => {
    const before = await slugs();
    await unpublishPage(store, "nebuu", t0);
    expect(await publishDoc(store, "work/nebuu", t1, any, null)).toEqual({ status: "ok", publishedAt: t1.toISOString() });
    expect(await slugs()).toEqual(before);
    // No edit was made, so the page still follows the repo.
    expect(await store.getDoc("work/nebuu")).toBeNull();
    expect((await publishDoc(store, "work/nebuu", t1, any)).status).toBe("invalid");
  });

  it("publishes a draft of an unpublished page and puts the page back", async () => {
    await unpublishPage(store, "nebuu", t0);
    await saveDraft(store, "work/nebuu", { ...nebuu, intro: "Back." }, null, t0);
    expect((await publishDoc(store, "work/nebuu", t1, any)).status).toBe("ok");
    expect((await live()).pages.find((p) => p.slug === "nebuu")?.intro).toBe("Back.");
  });

  it("keeps other pages unpublished when one is published or deleted", async () => {
    await unpublishPage(store, "nebuu", t0);
    await unpublishPage(store, "gonna", t0);
    await publishDoc(store, "work/gonna", t1, any);
    expect(await slugs()).not.toContain("nebuu");
    expect(await slugs()).toContain("gonna");
    await createPage(store, { slug: "x", org: "orkestra", title: "X", kind: "" }, t0);
    await deletePage(store, "x", t1, any);
    expect(await slugs()).not.toContain("nebuu");
  });

  it("lets Experience publish while it links an unpublished page, and keeps the link", async () => {
    await unpublishPage(store, "nebuu", t0);
    await saveDraft(store, "experience", experience, null, t0);
    expect((await publishDoc(store, "experience", t1, any)).status).toBe("ok");
    expect((await store.getDoc("experience"))?.published).toEqual(experience);
  });

  it("refuses to delete an unpublished page that Experience still links", async () => {
    await unpublishPage(store, "nebuu", t0);
    expect(await deletePage(store, "nebuu", t1, any)).toMatchObject({ status: "invalid" });
  });

  it("refuses a page that is not on the site", async () => {
    expect((await unpublishPage(store, "ghost", t0)).status).toBe("invalid");
    expect((await unpublishPage(store, "../lab", t0)).status).toBe("invalid");
    expect(await store.listDocs()).toEqual([]);
  });
});
