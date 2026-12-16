import { revalidateTag } from "next/cache";
import { sourceTag } from "../sources/tags";
import type { SyncResult } from "./run";

// 502 turns the hourly GitHub Actions run red, which emails. `"alert"` (the
// scheduled run) fails once per outage, on the first failure that finds the
// source late: one timed-out fetch, with the last good snapshot still served
// and the next run likely to succeed, isn't worth an email, and neither is
// the same outage an hour later. `"any"` (a manual one-source sync) fails on
// every error. The body always lists every result.
export type FailOn = "any" | "alert";

export function syncStatusCode(results: SyncResult[], failOn: FailOn = "alert"): number {
  const failed = results.some((r) => r.status === "error" && (failOn === "any" || r.alert));
  return failed ? 502 : 200;
}

// Stale-while-revalidate for every source that synced, plus the archive tags
// (life:<source>, enrichments) its archive step reported.
export function revalidateResults(results: SyncResult[]): void {
  for (const result of results) {
    if (result.status !== "ok") continue;
    revalidateTag(sourceTag(result.source), "max");
    for (const tag of result.archive?.tags ?? []) revalidateTag(tag, "max");
  }
}

// Only the JSON and its status: the routes revalidate each result as it
// comes in (revalidateResults), so a run killed later keeps what it did.
export function syncResponse(results: SyncResult[], failOn: FailOn = "alert"): Response {
  return Response.json({ results }, { status: syncStatusCode(results, failOn) });
}
