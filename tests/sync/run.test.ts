import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { MemoryEnrichmentStore, MemoryLifeLogStore } from "@/lib/life-log/memory-store";
import { ChallengeError } from "@/lib/sources/http";
import type { ArchiveArgs, SourceDefinition, SourceId } from "@/lib/sources/types";
import { MemorySnapshotStore } from "@/lib/sync/memory-store";
import { isDue, syncAll, syncSource } from "@/lib/sync/run";

const ctx = { fetch: globalThis.fetch, env: {} };
const t0 = new Date("2026-10-02T12:00:00Z");
const minutes = (n: number) => new Date(t0.getTime() + n * 60_000);
// No time budget, for tests that aren't about the deadline.
const FAR = Number.POSITIVE_INFINITY;

function source(
  fetchImpl: () => Promise<string[]>,
  intervalMinutes = 60,
  id: SourceId = "writing",
): SourceDefinition<string[]> {
  return {
    id,
    intervalMinutes,
    empty: [],
    schema: z.array(z.string()),
    fetch: fetchImpl,
    count: (items) => items.length,
  };
}

describe("syncSource", () => {
  it("marks a failure stale once the last success is older than 2× the interval", async () => {
    const store = new MemorySnapshotStore();
    const failing = source(async () => {
      throw new Error("timeout");
    });
    await syncSource(source(async () => ["a"]), store, ctx, t0, null, FAR);
    const late = await syncSource(failing, store, ctx, minutes(120), await store.get("writing"), FAR);
    expect(late).toMatchObject({ status: "error", stale: false });
    const later = await syncSource(failing, store, ctx, minutes(121), await store.get("writing"), FAR);
    expect(later).toMatchObject({ status: "error", stale: true });
  });

  it("marks a failure stale when the source never synced", async () => {
    const failing = source(async () => {
      throw new Error("timeout");
    });
    expect(await syncSource(failing, new MemorySnapshotStore(), ctx, t0, null, FAR)).toMatchObject({ stale: true });
  });

  describe("alert", () => {
    const failing = source(async () => {
      throw new Error("down");
    });
    const working = source(async () => ["a"]);

    // Syncs at each [minute, definition] in turn; returns the last result.
    async function run(...steps: [number, SourceDefinition<string[]>][]) {
      const store = new MemorySnapshotStore();
      let result;
      for (const [at, definition] of steps) {
        result = await syncSource(definition, store, ctx, minutes(at), await store.get("writing"), FAR);
      }
      return result;
    }

    it("is off while the source isn't late yet", async () => {
      expect(await run([0, working], [60, failing])).toMatchObject({ stale: false, alert: false });
    });

    it("is on for the first failure that finds the source late", async () => {
      expect(await run([0, working], [60, failing], [121, failing])).toMatchObject({ stale: true, alert: true });
    });

    it("is off for every later failure of the same outage", async () => {
      const outage: [number, SourceDefinition<string[]>][] = [[0, working], [60, failing], [121, failing]];
      expect(await run(...outage, [181, failing])).toMatchObject({ stale: true, alert: false });
      expect(await run(...outage, [181, failing], [5000, failing])).toMatchObject({ stale: true, alert: false });
    });

    it("is on again for a new outage after a recovery", async () => {
      expect(
        await run([0, working], [121, failing], [181, working], [241, failing], [302, failing]),
      ).toMatchObject({ stale: true, alert: true });
    });

    it("is on once for a source that never synced", async () => {
      expect(await run([0, failing])).toMatchObject({ alert: true });
      expect(await run([0, failing], [60, failing])).toMatchObject({ alert: false });
    });
  });

  it("stores the payload on success", async () => {
    const store = new MemorySnapshotStore();
    const result = await syncSource(source(async () => ["a", "b"]), store, ctx, t0, null, FAR);
    expect(result).toEqual({ source: "writing", status: "ok", itemCount: 2 });
    expect(await store.get("writing")).toMatchObject({
      payload: ["a", "b"],
      itemCount: 2,
      lastSuccessAt: t0,
      lastError: null,
    });
  });

  it("keeps the last good payload when a later sync fails", async () => {
    const store = new MemorySnapshotStore();
    await syncSource(source(async () => ["a"]), store, ctx, t0, null, FAR);
    const result = await syncSource(
      source(async () => {
        throw new Error("upstream down");
      }),
      store,
      ctx,
      minutes(60),
      await store.get("writing"),
      FAR,
    );
    expect(result).toEqual({ source: "writing", status: "error", error: "upstream down", stale: false, alert: false });
    expect(await store.get("writing")).toMatchObject({
      payload: ["a"],
      itemCount: 1,
      lastSuccessAt: t0,
      lastAttemptAt: minutes(60),
      lastError: "upstream down",
    });
  });

  it("hands the fetch the stored payload and the run's clock", async () => {
    const store = new MemorySnapshotStore();
    await syncSource(source(async () => ["a"]), store, ctx, t0, null, FAR);
    const seen: unknown[] = [];
    const definition: SourceDefinition<string[]> = {
      ...source(async () => []),
      fetch: async ({ previous, now }) => {
        seen.push(previous, now);
        return ["a", "b"];
      },
    };
    await syncSource(definition, store, ctx, minutes(60), await store.get("writing"), FAR);
    expect(seen).toEqual([["a"], minutes(60)]);
  });

  it("hands the fetch null when nothing is stored", async () => {
    let seen: unknown = "unset";
    const definition: SourceDefinition<string[]> = {
      ...source(async () => []),
      fetch: async ({ previous }) => {
        seen = previous;
        return ["a"];
      },
    };
    await syncSource(definition, new MemorySnapshotStore(), ctx, t0, null, FAR);
    expect(seen).toBeNull();
  });

  it("treats a schema mismatch as a failure", async () => {
    const store = new MemorySnapshotStore();
    const bad = source(async () => [42] as unknown as string[]);
    const result = await syncSource(bad, store, ctx, t0, null, FAR);
    expect(result.status).toBe("error");
    expect((await store.get("writing"))?.payload).toBeNull();
  });

  it("ok then empty keeps the previous snapshot and records an error", async () => {
    const store = new MemorySnapshotStore();
    await syncSource(source(async () => ["a", "b"]), store, ctx, t0, null, FAR);
    const result = await syncSource(
      source(async () => []),
      store,
      ctx,
      minutes(60),
      await store.get("writing"),
      FAR,
    );
    expect(result).toEqual({
      source: "writing",
      status: "error",
      error: "upstream returned 0 items; kept previous 2",
      stale: false,
      alert: false,
    });
    expect(await store.get("writing")).toMatchObject({
      payload: ["a", "b"],
      itemCount: 2,
      lastSuccessAt: t0,
      lastAttemptAt: minutes(60),
      lastError: "upstream returned 0 items; kept previous 2",
    });
  });

  it("empty with no previous data is ok", async () => {
    // The writing source is legitimately empty until the first post.
    const store = new MemorySnapshotStore();
    const result = await syncSource(
      source(async () => []),
      store,
      ctx,
      t0,
      await store.get("writing"),
      FAR,
    );
    expect(result).toEqual({ source: "writing", status: "ok", itemCount: 0 });
    expect(await store.get("writing")).toMatchObject({
      payload: [],
      itemCount: 0,
      lastSuccessAt: t0,
      lastError: null,
    });
  });

  it("empty after an empty snapshot is still ok", async () => {
    const store = new MemorySnapshotStore();
    await syncSource(source(async () => []), store, ctx, t0, null, FAR);
    const result = await syncSource(
      source(async () => []),
      store,
      ctx,
      minutes(60),
      await store.get("writing"),
      FAR,
    );
    expect(result).toEqual({ source: "writing", status: "ok", itemCount: 0 });
  });
});

describe("isDue", () => {
  const def = source(async () => [], 60);

  it("is due when never attempted", () => {
    expect(isDue(def, null, t0)).toBe(true);
  });

  it("allows five minutes of cron slack", () => {
    const snapshot = {
      source: "writing" as const,
      payload: [],
      itemCount: 0,
      lastSuccessAt: t0,
      lastAttemptAt: t0,
      lastError: null,
      archiveNote: null,
    };
    expect(isDue(def, snapshot, minutes(54))).toBe(false);
    expect(isDue(def, snapshot, minutes(55))).toBe(true);
  });

  it("retries a failed daily source on the next hourly run, not a day later", () => {
    const daily = source(async () => [], 24 * 60);
    const failed = {
      source: "theatre" as const,
      payload: [],
      itemCount: 1,
      lastSuccessAt: t0,
      lastAttemptAt: minutes(24 * 60),
      lastError: "The operation was aborted due to timeout",
      archiveNote: null,
    };
    expect(isDue(daily, failed, minutes(24 * 60 + 54))).toBe(false);
    expect(isDue(daily, failed, minutes(24 * 60 + 55))).toBe(true);
    // A healthy daily source still waits its full interval.
    const healthy = { ...failed, lastAttemptAt: t0, lastError: null };
    expect(isDue(daily, healthy, minutes(60))).toBe(false);
    expect(isDue(daily, healthy, minutes(24 * 60 - 5))).toBe(true);
  });

  it("tries a source behind a bot challenge once a day, whatever its interval", async () => {
    const store = new MemorySnapshotStore();
    const challenged = source(async () => {
      throw new ChallengeError("https://a.test/x", 403, "challenge");
    });
    await syncSource(challenged, store, ctx, t0, null, FAR);
    const snapshot = await store.get("writing");
    expect(isDue(challenged, snapshot, minutes(60))).toBe(false);
    expect(isDue(challenged, snapshot, minutes(24 * 60 - 6))).toBe(false);
    expect(isDue(challenged, snapshot, minutes(24 * 60 - 5))).toBe(true);
  });
});

describe("syncAll", () => {
  it("skips sources that are not due unless forced", async () => {
    const store = new MemorySnapshotStore();
    const def = source(async () => ["a"]);
    await syncAll([def], store, ctx, t0, { deadline: FAR });
    expect(await syncAll([def], store, ctx, minutes(10), { deadline: FAR })).toEqual([
      { source: "writing", status: "skipped" },
    ]);
    expect(await syncAll([def], store, ctx, minutes(10), { force: true, deadline: FAR })).toEqual([
      { source: "writing", status: "ok", itemCount: 1 },
    ]);
  });

  it("never fetches a paused source, even when forced", async () => {
    const store = new MemorySnapshotStore();
    let calls = 0;
    const paused = {
      ...source(async () => {
        calls++;
        return ["a"];
      }),
      paused: true,
    };
    const skipped = [{ source: "writing", status: "skipped", reason: "paused" }];
    expect(await syncAll([paused], store, ctx, t0, { deadline: FAR })).toEqual(skipped);
    expect(await syncAll([paused], store, ctx, t0, { force: true, deadline: FAR })).toEqual(skipped);
    expect(calls).toBe(0);
    expect(await store.get("writing")).toBeNull();
  });

  it("keeps syncing the other sources when one fails", async () => {
    const store = new MemorySnapshotStore();
    const defs = [
      source(async () => ["film"], 60, "letterboxd"),
      source(async () => {
        throw new Error("goodreads down");
      }, 60, "goodreads"),
      source(async () => ["post"], 60, "writing"),
    ];
    expect(await syncAll(defs, store, ctx, t0, { deadline: FAR })).toEqual([
      { source: "letterboxd", status: "ok", itemCount: 1 },
      { source: "goodreads", status: "error", error: "goodreads down", stale: true, alert: true },
      { source: "writing", status: "ok", itemCount: 1 },
    ]);
    expect(await store.get("letterboxd")).toMatchObject({ payload: ["film"], lastError: null });
    expect(await store.get("goodreads")).toMatchObject({
      payload: null,
      lastError: "goodreads down",
    });
    expect(await store.get("writing")).toMatchObject({ payload: ["post"], lastError: null });
  });

  it("passes the stored snapshot through, so an empty fetch cannot overwrite it", async () => {
    const store = new MemorySnapshotStore();
    await syncAll([source(async () => ["a"])], store, ctx, t0, { deadline: FAR });
    const results = await syncAll([source(async () => [])], store, ctx, minutes(60), { deadline: FAR });
    expect(results).toEqual([
      {
        source: "writing",
        status: "error",
        error: "upstream returned 0 items; kept previous 1",
        stale: false,
        alert: false,
      },
    ]);
    expect((await store.get("writing"))?.payload).toEqual(["a"]);
  });
});

describe("syncAll time budget", () => {
  afterEach(() => vi.restoreAllMocks());

  it("doesn't start a due source with less than 10 s left; it stays due", async () => {
    const store = new MemorySnapshotStore();
    let clock = 100_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const defs = [
      source(async () => {
        clock = 191_000; // the first source takes 91 s of a 100 s budget
        return ["film"];
      }, 60, "letterboxd"),
      source(async () => ["book"], 60, "goodreads"),
    ];
    const results = await syncAll(defs, store, ctx, t0, { deadline: 200_000 });
    expect(results).toEqual([
      { source: "letterboxd", status: "ok", itemCount: 1 },
      { source: "goodreads", status: "skipped", reason: "deadline" },
    ]);
    expect(await store.get("goodreads")).toBeNull();
  });

  it("passes the deadline to the archive step", async () => {
    const store = new MemorySnapshotStore();
    const seen: number[] = [];
    const def = {
      ...source(async () => ["a"]),
      archive: async (_data: string[], args: ArchiveArgs) => {
        seen.push(args.deadline);
        return { note: "", tags: [] };
      },
    };
    const stores = { lifeLog: new MemoryLifeLogStore(), enrichments: new MemoryEnrichmentStore() };
    await syncAll([def], store, { ...ctx, stores }, t0, { deadline: Date.now() + 45_000 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeGreaterThan(Date.now());
  });

  it("reports each result as soon as it is known", async () => {
    const store = new MemorySnapshotStore();
    const reported: string[] = [];
    const seenByGoodreads: string[][] = [];
    const defs = [
      source(async () => ["film"], 60, "letterboxd"),
      source(async () => {
        seenByGoodreads.push([...reported]);
        throw new Error("down");
      }, 60, "goodreads"),
    ];
    await syncAll(defs, store, ctx, t0, { deadline: FAR, onResult: (r) => reported.push(`${r.source}:${r.status}`) });
    await syncAll(defs, store, ctx, minutes(10), { deadline: FAR, onResult: (r) => reported.push(`${r.source}:${r.status}`) });
    expect(seenByGoodreads).toEqual([["letterboxd:ok"]]);
    expect(reported).toEqual(["letterboxd:ok", "goodreads:error", "letterboxd:skipped", "goodreads:skipped"]);
  });
});

describe("syncSource archive step", () => {
  const stores = () => ({ lifeLog: new MemoryLifeLogStore(), enrichments: new MemoryEnrichmentStore() });

  it("runs after a successful sync and records its note", async () => {
    const store = new MemorySnapshotStore();
    const seen: unknown[] = [];
    const def = {
      ...source(async () => ["a"]),
      archive: async (data: string[], args: ArchiveArgs) => {
        seen.push(data, args.now);
        return { note: "+1 thing", tags: ["life:letterboxd"] };
      },
    };
    const result = await syncSource(def, store, { ...ctx, stores: stores() }, t0, null, FAR);
    expect(result).toEqual({ source: "writing", status: "ok", itemCount: 1, archive: { note: "+1 thing", tags: ["life:letterboxd"] } });
    expect(seen).toEqual([["a"], t0]);
    expect((await store.get("writing"))?.archiveNote).toBe("+1 thing");
  });

  it("is skipped without stores and never runs after a failed fetch", async () => {
    let calls = 0;
    const archive = async () => {
      calls++;
      return { note: "x", tags: [] };
    };
    const store = new MemorySnapshotStore();
    await syncSource({ ...source(async () => ["a"]), archive }, store, ctx, t0, null, FAR);
    await syncSource({ ...source(async () => { throw new Error("down"); }), archive }, store, { ...ctx, stores: stores() }, t0, null, FAR);
    expect(calls).toBe(0);
  });

  it("keeps the sync ok when the archive step throws, and notes the error", async () => {
    const store = new MemorySnapshotStore();
    const def = { ...source(async () => ["a"]), archive: async () => { throw new Error("db gone"); } };
    const result = await syncSource(def, store, { ...ctx, stores: stores() }, t0, null, FAR);
    expect(result).toEqual({ source: "writing", status: "ok", itemCount: 1, archive: { note: "archive failed: db gone", tags: [] } });
  });

  it("keeps a good sync ok when the archive note can't be written", async () => {
    const store = new MemorySnapshotStore();
    store.recordArchive = async () => {
      throw new Error("note write failed");
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const def = { ...source(async () => ["a"]), archive: async () => ({ note: "+1", tags: ["life:letterboxd"] }) };
    const result = await syncSource(def, store, { ...ctx, stores: stores() }, t0, null, FAR);
    expect(result).toEqual({ source: "writing", status: "ok", itemCount: 1, archive: { note: "+1", tags: ["life:letterboxd"] } });
    expect((await store.get("writing"))?.lastError).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
