import type { ActionResult } from "@/lib/admin/results";
import { isAdmin } from "@/lib/auth/admin";
import { getContentStore } from "@/lib/content/get-store";
import type { ContentStore } from "@/lib/content/store";

// The admin entry points (server actions and the processing route) check the
// session first, then the store; a store error reads as "unavailable" so the
// editor can say so.

type Context = { store: ContentStore } | { error: ActionResult<never> };

export async function context(): Promise<Context> {
  if (!(await isAdmin())) return { error: { status: "unauthorized" } };
  try {
    const store = getContentStore();
    return store ? { store } : { error: { status: "unavailable" } };
  } catch {
    return { error: { status: "unavailable" } };
  }
}

export async function run<T extends object>(work: (store: ContentStore) => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const ctx = await context();
  if ("error" in ctx) return ctx.error;
  try {
    return await work(ctx.store);
  } catch (e) {
    console.warn("[admin]", e instanceof Error ? e.message : e);
    return { status: "unavailable" };
  }
}
