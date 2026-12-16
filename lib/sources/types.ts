import type { z } from "zod";
import type { ArchiveStores } from "../life-log/types";

export const SOURCE_IDS = [
  "letterboxd",
  "goodreads",
  "instapaper",
  "writing",
  "github",
  "theatre",
] as const;

export type SourceId = (typeof SOURCE_IDS)[number];

// Display names, e.g. in the Sources panel.
export const SOURCE_LABELS: Record<SourceId, string> = {
  letterboxd: "Letterboxd",
  goodreads: "Goodreads",
  instapaper: "Instapaper",
  writing: "w00f.org",
  github: "GitHub",
  theatre: "tiyatrolar.com.tr",
};

export function isSourceId(value: string): value is SourceId {
  return (SOURCE_IDS as readonly string[]).includes(value);
}

// What a source's fetch receives. Injected so tests can pass a fake fetch
// and env instead of hitting the network. `stores` is set by the sync
// routes (and the admin's Sync now) when a database is available.
export interface SourceContext {
  fetch: typeof globalThis.fetch;
  env: Record<string, string | undefined>;
  stores?: ArchiveStores;
  // Set by syncSource: the stored snapshot's payload (unvalidated; null when
  // there is none) and the run's clock. Goodreads builds on its previous
  // snapshot because its public pages no longer list the whole read shelf.
  previous?: unknown;
  now?: Date;
}

export interface ArchiveArgs {
  stores: ArchiveStores;
  fetch: typeof globalThis.fetch;
  now: Date;
  // Epoch ms the run must finish by (the sync routes allow 45 s of their
  // 60 s limit). Slow per-item work (posters, enrichment) stops before an
  // item that might not finish in time; the rest waits for the next run.
  deadline: number;
}

// What an archive step reports: a one-line summary for the admin and the
// cache tags it made stale.
export interface ArchiveOutcome {
  note: string;
  tags: string[];
}

// `I` is the source's own id. It defaults to the whole union, so generic code
// can take any definition; each source module narrows it to its literal id
// so the registry can check that every key matches its definition's id.
export interface SourceDefinition<T, I extends SourceId = SourceId> {
  id: I;
  // How often the scheduled sync should refresh this source.
  intervalMinutes: number;
  // Set when the upstream can't be synced for now: syncAll (the hourly run and
  // the admin's Sync now) never fetches it and it never counts as late. Pages
  // keep its stored data. POST /api/sync/<id>/ still runs it, to test it.
  paused?: boolean;
  // Returned to pages when no snapshot exists yet.
  empty: T;
  // Validates both fresh fetches and snapshots read back from the database.
  schema: z.ZodType<T>;
  // Fetch upstream and return parsed data. Must THROW on any failure, so the
  // sync layer keeps the previous snapshot instead of saving an empty one.
  fetch: (ctx: SourceContext) => Promise<T>;
  // Number of items, recorded for the source-health panel.
  count: (data: T) => number;
  // Optional (Sprint 10): runs after a successful sync, with the stored
  // data, to write archive rows (life_log, link_enrichments). Must not throw
  // for one bad item; a thrown error is recorded as the note.
  archive?: (data: T, args: ArchiveArgs) => Promise<ArchiveOutcome>;
}

// Heterogeneous collections of sources (the registry, syncAll) need to
// accept definitions of any payload type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnySourceDefinition = SourceDefinition<any>;

// The shape of the registry: one definition per id, filed under its own id.
export type SourceRegistry = { [K in SourceId]: AnySourceDefinition & { id: K } };
