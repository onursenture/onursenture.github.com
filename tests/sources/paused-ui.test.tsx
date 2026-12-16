import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SourceRow } from "@/lib/admin/sources";
import type { SourceStatus } from "@/lib/sources/health";

vi.mock("@/app/admin/actions", () => ({ syncNowAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { SourcesPanel } = await import("@/components/admin/sources-panel");
const { SourcesTable } = await import("@/components/sources/sources-table");

const lastSuccessAt = "2026-12-13T20:24:00.000Z";

describe("a paused source", () => {
  const status: SourceStatus = { id: "theatre", label: "tiyatrolar.com.tr", intervalMinutes: 1440, lastSuccessAt };

  it("reads paused in the public table, not synced or late", () => {
    const paused = renderToStaticMarkup(<SourcesTable statuses={[{ ...status, paused: true }]} />);
    expect(paused).toContain('<span data-health="paused">paused</span>');
    expect(renderToStaticMarkup(<SourcesTable statuses={[status]} />)).toContain('data-health="ok"');
  });

  it("reads paused in the admin instead of its last error", () => {
    const row: SourceRow = {
      id: "theatre",
      label: "tiyatrolar.com.tr",
      lastSuccessAt,
      lastError: "returned 403",
      itemCount: 5,
      archiveNote: null,
      paused: true,
    };
    const paused = renderToStaticMarkup(<SourcesPanel rows={[row]} />);
    expect(paused).toContain("paused");
    expect(paused).not.toContain("returned 403");
    expect(renderToStaticMarkup(<SourcesPanel rows={[{ ...row, paused: false }]} />)).toContain("returned 403");
  });
});
