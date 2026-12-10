"use client";

import React, { useMemo, useState } from "react";
import { getHubById, getZoneById } from "../../lib/hubs";
import type { HubId, PublicGalleryItem } from "../../lib/types";

export interface DashboardGalleryItem extends PublicGalleryItem {
  preview_url: string | null;
}

interface PublicGallerySectionProps {
  items: DashboardGalleryItem[];
  activeHub: HubId;
  loading: boolean;
  onSelectItem?: (item: DashboardGalleryItem) => void;
}

type FilterCategory = "All" | "Electronics" | "Accessories" | "Others";

const FILTER_TABS: readonly FilterCategory[] = [
  "All",
  "Electronics",
  "Accessories",
  "Others",
];

function classifyCategory(category: string): Exclude<FilterCategory, "All"> {
  const norm = category.trim().toLowerCase();
  if (
    norm.includes("electron") ||
    norm.includes("phone") ||
    norm.includes("laptop") ||
    norm.includes("headphone") ||
    norm.includes("earbud") ||
    norm.includes("watch") ||
    norm.includes("charger") ||
    norm.includes("tablet")
  ) {
    return "Electronics";
  }
  if (
    norm.includes("accessor") ||
    norm.includes("bag") ||
    norm.includes("backpack") ||
    norm.includes("wallet") ||
    norm.includes("key") ||
    norm.includes("glasses") ||
    norm.includes("card")
  ) {
    return "Accessories";
  }
  return "Others";
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function PublicGallerySection({
  items,
  activeHub,
  loading,
  onSelectItem,
}: PublicGallerySectionProps) {
  const [selectedFilter, setSelectedFilter] = useState<FilterCategory>("All");

  const filteredItems = useMemo(() => {
    if (selectedFilter === "All") {
      return items;
    }
    return items.filter(
      (item) => classifyCategory(item.category) === selectedFilter
    );
  }, [items, selectedFilter]);

  const hubName = getHubById(activeHub).name;

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EAF5FE] text-[#5EB5F7]">
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            </svg>
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Public Found Gallery
            </h2>
            <p className="text-xs text-slate-500">
              Safe blurred previews of found items in {hubName}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 p-1">
          {FILTER_TABS.map((tab) => {
            const active = selectedFilter === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setSelectedFilter(tab)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#5EB5F7] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-56 animate-pulse rounded-2xl border border-slate-100 bg-slate-50"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-8 text-center">
          <p className="text-sm font-medium text-slate-700">
            No public found items in {hubName}
            {selectedFilter !== "All" ? ` under ${selectedFilter}` : ""}.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Found reports appear here with privacy-safe blurred previews once
            submitted.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          {filteredItems.slice(0, 4).map((item) => {
            const zoneName =
              getZoneById(item.hub_id, item.zone_id)?.name ?? item.zone_id;

            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-[#F9FBFD] p-3 transition-colors hover:border-[#5EB5F7]/60"
              >
                <div>
                  <div className="relative mb-3 flex h-28 items-center justify-center overflow-hidden rounded-xl bg-white">
                    <span className="absolute right-2 top-2 z-10 rounded-full bg-[#DDF0FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1A65B5]">
                      Found
                    </span>
                    {item.preview_url ? (
                      <img
                        src={item.preview_url}
                        alt={`Blurred preview of ${item.title}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center text-slate-300">
                        <svg
                          className="h-8 w-8"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                        >
                          <rect x="3" y="3" width="18" height="18" rx="3" />
                          <circle cx="8.5" cy="8.5" r="1.5" />
                          <path d="m21 15-5-5L5 21" />
                        </svg>
                        <span className="mt-1 text-[10px] text-slate-400">
                          No preview
                        </span>
                      </div>
                    )}
                  </div>

                  <h3 className="line-clamp-1 text-sm font-bold text-slate-900">
                    {item.title}
                  </h3>
                  <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#5EB5F7]" />
                    <span className="truncate">{zoneName}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {item.category} • {formatDate(item.occurred_at)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectItem?.(item)}
                  className="mt-3 w-full rounded-xl bg-[#5EB5F7] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#49A7F0]"
                >
                  Inspect Match →
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
