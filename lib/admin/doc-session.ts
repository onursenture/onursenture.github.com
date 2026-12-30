import type { Issue } from "@/lib/content/issues";
import type { DocKey } from "@/lib/content/keys";
import type { ActionResult, DocEditorInit } from "./results";

// One document's editing session (spec §2.3) without React, so its rules can
// be tested: local value, a draft written only when the user saves (Save draft
// or Cmd/Ctrl+S), optimistic concurrency through draftUpdatedAt, publish ordered
// after the saves in flight (and saving the unsaved edit first), and a preview
// version that bumps after each write so the preview reloads only then. A
// failed save is not retried: the edit stays unsaved and the user saves again.
// components/admin/use-doc-editor.ts binds it to React.

export type EditorStatus =
  | "idle"
  | "dirty"
  | "saving"
  | "saved"
  | "publishing"
  | "published"
  | "offline"
  | "conflict"
  | "signed-out"
  | "unavailable"
  | "invalid";

// A conflict or a lost session ends the session's writes until the page is
// reloaded or signed in again, and so does a database that was missing from
// the start. A database error during the session is treated like the network:
// the edit stays unsaved and the user can save again.

export interface DocActions {
  save: (key: DocKey, value: unknown, expected: string | null) => Promise<ActionResult<{ draftUpdatedAt: string }>>;
  publish: (key: DocKey, expected: string | null) => Promise<ActionResult<{ publishedAt: string }>>;
  discard: (key: DocKey) => Promise<ActionResult>;
  reset: (key: DocKey) => Promise<ActionResult>;
}

export interface SessionSnapshot<T> {
  value: T;
  status: EditorStatus;
  hasDraft: boolean;
  savedAt: string | null;
  publishedAt: string | null;
  issues: Issue[];
  previewVersion: number;
  canPublish: boolean;
  // Writes are stopped for good (conflict, signed out, no database at all).
  blocked: boolean;
  // There is an unsaved edit and nothing stops a save now (Save draft, Cmd+S).
  canSave: boolean;
  // The page is off the site (Unpublish); a publish puts it back.
  unpublished: boolean;
}

// A request that threw (the network, not the server).
type Outcome<R> = R | { status: "network" };

export class DocSession<T> {
  readonly docKey: DocKey;
  private snapshot: SessionSnapshot<T>;
  private listeners = new Set<() => void>();
  private expected: string | null;
  private pending = false;
  // A save request is on its way: its edit isn't stored yet.
  private saving = false;
  private blocked: boolean;
  private chain: Promise<unknown> = Promise.resolve();
  // Requests queued or running (save, publish, discard, reset). Save draft
  // waits for all of them, so repeated presses can't stack saves.
  private busy = 0;
  // The save queued or running, returned to a second save() instead of
  // queueing another.
  private queuedSave: Promise<void> | null = null;
  // What abandon() goes back to: the init value, then each saved draft. That
  // is the stored value, except after a dirty init, where the init value is
  // the loaded one (aligned), not stored until the first save lands.
  private baseline: T;
  // The baseline is what the server holds. False after a dirty init until a
  // save succeeds: abandon() then keeps it as an unsaved edit.
  private baselineStored: boolean;

  constructor(
    init: DocEditorInit<T>,
    private actions: DocActions,
  ) {
    this.docKey = init.docKey;
    this.expected = init.draftUpdatedAt;
    this.blocked = !init.available;
    // With init.dirty the value is the loaded one, not the stored one; the
    // session starts with it unsaved. The baseline stays the loaded value, so
    // abandon() never brings back the stored, misaligned one; it stays unsaved
    // until a save lands.
    this.baseline = init.value;
    this.pending = !!init.dirty && init.available;
    this.baselineStored = !this.pending;
    this.snapshot = {
      value: init.value,
      status: !init.available ? "unavailable" : this.pending ? "dirty" : "idle",
      hasDraft: init.hasDraft,
      savedAt: init.draftUpdatedAt,
      publishedAt: init.publishedAt,
      issues: [],
      previewVersion: 0,
      canPublish: false,
      blocked: this.blocked,
      canSave: this.pending,
      unpublished: init.unpublished ?? false,
    };
    this.snapshot.canPublish = this.computeCanPublish(this.snapshot);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  // An edit is not stored yet (typed, in flight, or failed): leaving loses it.
  get hasUnsaved() {
    return this.pending || this.saving;
  }

  setValue = (update: (previous: T) => T) => {
    const value = update(this.snapshot.value);
    this.pending = true;
    this.set({ value, ...(this.blocked ? {} : { status: "dirty" as const }) });
  };

  // Writes the unsaved edit as the draft, after the work in flight. Nothing to
  // write (or a stopped session) is a no-op that still waits for that work. A
  // save already queued or running is returned rather than queued again.
  save = (): Promise<void> => {
    if (this.queuedSave) return this.queuedSave;
    const run = this.enqueue(() => this.write()).finally(() => {
      if (this.queuedSave === run) this.queuedSave = null;
    });
    this.queuedSave = run;
    return run;
  };

  // Waits for the requests queued or running, writing nothing.
  idle = (): Promise<void> => this.enqueue(async () => undefined);

  // Leave without saving: back to the baseline, nothing unsaved. A save
  // already in flight still lands (and its value is then shown). A baseline
  // that was never stored (a dirty init) stays unsaved, so Save draft and
  // Publish still write it rather than the stored draft; a save in flight
  // covers it (a failed one leaves it unsaved again).
  abandon = () => {
    this.pending = !this.baselineStored && !this.saving;
    this.set({ value: this.baseline, ...(this.blocked ? {} : { status: this.pending ? ("dirty" as const) : ("idle" as const) }) });
  };

  publish = (): Promise<void> => {
    return this.enqueue(async () => {
      await this.write();
      // An edit that did not reach the server, or a stopped session: no publish.
      if (this.blocked || this.pending) return;
      this.set({ status: "publishing" });
      const result = await this.attempt(() => this.actions.publish(this.docKey, this.expected));
      if (result.status === "ok") {
        this.expected = null;
        // An edit made while publishing stays unsaved, for the next save.
        this.set({
          issues: [],
          hasDraft: this.pending,
          savedAt: null,
          publishedAt: result.publishedAt,
          status: this.pending ? "dirty" : "published",
          unpublished: false,
          previewVersion: this.snapshot.previewVersion + 1,
        });
        return;
      }
      this.failed(result);
      if (this.pending && !this.blocked) this.set({ status: "dirty" });
    });
  };

  // Discard and reset: run after the saves in flight, drop the unsaved edit.
  // The caller reloads on "ok" and calls failed() otherwise.
  replace = (action: (key: DocKey) => Promise<ActionResult>): Promise<ActionResult | { status: "network" }> => {
    const hadPending = this.pending;
    this.pending = false;
    this.set({});
    return this.enqueue(async () => {
      const result = await this.attempt(() => action(this.docKey));
      // Keep an edit made while the action ran, as well as the one it dropped.
      if (result.status !== "ok" && hadPending && !this.pending) {
        this.pending = true;
        this.set({});
      }
      return result;
    });
  };

  discard = () => this.replace(this.actions.discard);
  reset = () => this.replace(this.actions.reset);

  // The page was just taken off the site: "Published" no longer holds. The
  // draft and an unsaved edit stay as they are.
  markUnpublished = () => {
    this.set({ unpublished: true, ...(this.snapshot.status === "published" ? { status: "idle" as const } : {}) });
  };

  // Show issues that came from another action (delete page, upload).
  report = (issues: Issue[]) => {
    this.set({ issues, ...(issues.length ? { status: "invalid" as const } : {}) });
  };

  // Shows a failed request. Nothing is retried: the user tries again.
  failed(result: ActionResult | { status: "network" }) {
    if (result.status === "invalid") {
      this.set({ issues: result.issues, status: "invalid" });
    } else if (result.status === "network") {
      this.set({ status: "offline" });
    } else if (result.status === "unavailable") {
      // Not blocking: the database was there when the session started.
      this.set({ status: "unavailable" });
    } else if (result.status === "conflict" || result.status === "unauthorized") {
      this.blocked = true;
      this.set({ status: result.status === "conflict" ? "conflict" : "signed-out" });
    }
  }

  private async write(): Promise<void> {
    if (!this.pending || this.blocked) return;
    this.pending = false;
    this.saving = true;
    this.set({ status: "saving" });
    const sent = this.snapshot.value;
    const result = await this.attempt(() => this.actions.save(this.docKey, sent, this.expected));
    this.saving = false;
    if (result.status === "ok") {
      this.expected = result.draftUpdatedAt;
      this.baseline = sent;
      this.baselineStored = true;
      this.set({
        // Abandoned while it ran: show what was stored.
        ...(this.pending ? {} : { value: sent }),
        savedAt: result.draftUpdatedAt,
        hasDraft: true,
        status: this.pending ? "dirty" : "saved",
        previewVersion: this.snapshot.previewVersion + 1,
      });
      return;
    }
    // The edit is still only in memory: keep it unsaved so leaving warns and
    // the next save sends the latest value.
    this.pending = true;
    this.failed(result);
  }

  private async attempt<R extends { status: string }>(request: () => Promise<R>): Promise<Outcome<R>> {
    try {
      return await request();
    } catch {
      return { status: "network" };
    }
  }

  private enqueue<R>(work: () => Promise<R>): Promise<R> {
    this.busy++;
    this.set({});
    const run = this.chain.then(work).finally(() => {
      this.busy--;
      this.set({});
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private computeCanPublish(snapshot: SessionSnapshot<T>) {
    const busy = snapshot.status === "saving" || snapshot.status === "publishing" || snapshot.status === "invalid" || this.blocked;
    return !busy && (snapshot.hasDraft || snapshot.unpublished || this.pending || snapshot.status === "dirty");
  }

  private set(patch: Partial<SessionSnapshot<T>>) {
    const next = { ...this.snapshot, ...patch, blocked: this.blocked };
    const canSave = this.pending && this.busy === 0 && !this.blocked;
    this.snapshot = { ...next, canPublish: this.computeCanPublish(next), canSave };
    for (const listener of this.listeners) listener();
  }
}
