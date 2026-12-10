"use client";

import React from "react";
import type { MatchStatus } from "../../lib/types";

export interface SafeDetectiveCaseRow {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  total_score: number;
  status: MatchStatus;
  created_at: string;
  item_title?: string;
  preview_url?: string | null;
}

interface DetectiveCasesSectionProps {
  cases: SafeDetectiveCaseRow[];
  loading: boolean;
  onViewAll: () => void;
}

const CASE_STATUS_BADGE: Record<MatchStatus, string> = {
  pending: "bg-[#DDF0FF] text-[#1A65B5]",
  verified: "bg-[#DCFCE7] text-[#15803D]",
  rejected: "bg-slate-100 text-slate-600",
  expired: "bg-amber-50 text-amber-700",
};

const CASE_STATUS_LABEL: Record<MatchStatus, string> = {
  pending: "Investigating",
  verified: "Verified",
  rejected: "Rejected",
  expired: "Expired",
};

const CASE_SUBTITLE: Record<MatchStatus, string> = {
  pending: "Potential match found • Verification pending",
  verified: "Ownership verified • Ready for handover",
  rejected: "Match dismissed • Closed",
  expired: "Verification window expired",
};

export function DetectiveCasesSection({
  cases,
  loading,
  onViewAll,
}: DetectiveCasesSectionProps) {
  return (
    <section className="flex h-full flex-col rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF5FE] text-[#5EB5F7]">
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
            </svg>
          </span>
          <h2 className="text-base font-bold text-slate-900">Detective Cases</h2>
        </div>

        <button
          type="button"
          onClick={onViewAll}
          className="text-xs font-semibold text-[#5EB5F7] hover:text-[#3B9AE8]"
        >
          View All →
        </button>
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
      ) : cases.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center">
          <div>
            <p className="text-sm font-medium text-slate-700">
              No active detective cases yet.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Matches between your reports and other items will show here.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {cases.slice(0, 5).map((matchCase) => {
            const shortCode = matchCase.id.slice(0, 4).toUpperCase();
            const scorePct = Math.round(Number(matchCase.total_score) * 100);

            return (
              <div
                key={matchCase.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/70 bg-[#F9FBFD] p-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
                    {matchCase.preview_url ? (
                      <img
                        src={matchCase.preview_url}
                        alt={matchCase.item_title ?? "Matched item preview"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <svg
                        className="h-5 w-5 text-[#5EB5F7]"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                      >
                        <circle cx="11" cy="11" r="6" />
                        <path d="M20 20l-4.2-4.2" />
                      </svg>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">
                      Case #BC-{shortCode}
                      {matchCase.item_title ? ` • ${matchCase.item_title}` : ""}
                    </div>
                    <p className="truncate text-xs text-slate-500">
                      {CASE_SUBTITLE[matchCase.status]} ({scorePct}% match)
                    </p>
                  </div>
                </div>

                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${CASE_STATUS_BADGE[matchCase.status]}`}
                >
                  {CASE_STATUS_LABEL[matchCase.status]}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
