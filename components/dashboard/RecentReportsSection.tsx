"use client";

import React from "react";
import { getHubById, getZoneById } from "../../lib/hubs";
import type { HubId, ItemKind, ItemStatus } from "../../lib/types";

export interface SafeUserReportRow {
  id: string;
  kind: ItemKind;
  title: string;
  category: string;
  hub_id: HubId;
  zone_id: string;
  occurred_at: string;
  preview_image_path: string | null;
  preview_url: string | null;
  status: ItemStatus;
  created_at: string;
}

interface RecentReportsSectionProps {
  reports: SafeUserReportRow[];
  loading: boolean;
}

const STATUS_BADGE: Record<ItemStatus, string> = {
  active: "bg-[#DDF0FF] text-[#1A65B5]",
  matched: "bg-[#FEF3C7] text-[#B45309]",
  pending_handover: "bg-[#EDE9FE] text-[#6D28D9]",
  recovered: "bg-[#DCFCE7] text-[#15803D]",
};

const STATUS_LABEL: Record<ItemStatus, string> = {
  active: "Active",
  matched: "Matched",
  pending_handover: "Pending Handover",
  recovered: "Recovered",
};

function formatReportDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function RecentReportsSection({
  reports,
  loading,
}: RecentReportsSectionProps) {
  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            My Recent Reports
          </h2>
          <p className="text-xs text-slate-500">
            Lost and found item reports submitted from this browser session.
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
          {reports.length}
        </span>
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-xl border border-slate-100 bg-slate-50"
            />
          ))}
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-7 text-center">
          <p className="text-sm font-medium text-slate-700">
            You haven&apos;t submitted any reports yet.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Use &ldquo;I Found Something&rdquo; or &ldquo;I Lost Something&rdquo;
            above to create your first report.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {reports.slice(0, 5).map((report) => {
            const hubName = getHubById(report.hub_id).name;
            const zoneName =
              getZoneById(report.hub_id, report.zone_id)?.name ?? report.zone_id;

            return (
              <div
                key={report.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50">
                    {report.preview_url ? (
                      <img
                        src={report.preview_url}
                        alt={`Preview of ${report.title}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <svg
                        className="h-5 w-5 text-slate-300"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="3" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <path d="m21 15-5-5L5 21" />
                      </svg>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {report.title}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                          report.kind === "lost"
                            ? "bg-amber-50 text-amber-700"
                            : "bg-[#EAF5FE] text-[#1A65B5]"
                        }`}
                      >
                        {report.kind}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {report.category} • {zoneName} ({hubName}) •{" "}
                      {formatReportDate(report.occurred_at)}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex shrink-0 items-center self-start rounded-full px-2.5 py-1 text-xs font-semibold sm:self-center ${STATUS_BADGE[report.status]}`}
                >
                  {STATUS_LABEL[report.status]}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
