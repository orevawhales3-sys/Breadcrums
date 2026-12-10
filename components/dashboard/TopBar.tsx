"use client";

import React from "react";
import { HUB_LIST } from "../../lib/hubs";
import type { HubId } from "../../lib/types";

interface TopBarProps {
  guestLabel: string | null;
  activeHub: HubId;
  onChangeHub: (hubId: HubId) => void;
  notificationCount: number;
  onOpenNotifications: () => void;
  onOpenMobileMenu: () => void;
}

export function TopBar({
  guestLabel,
  activeHub,
  onChangeHub,
  notificationCount,
  onOpenNotifications,
  onOpenMobileMenu,
}: TopBarProps) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="mt-0.5 rounded-xl border border-slate-200 bg-white p-2 text-slate-600 shadow-xs hover:bg-slate-50 lg:hidden"
        >
          <svg
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Welcome to Breadcrumb 👋
          </h1>
          <p className="text-sm text-slate-500">
            Track, report, and recover lost items with AI.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* Active Hub Selector Pill */}
        <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2 shadow-xs">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#EAF5FE] text-[#5EB5F7]">
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Active Hub
            </span>
            <select
              aria-label="Active Hub"
              value={activeHub}
              onChange={(event) => onChangeHub(event.target.value as HubId)}
              className="-mt-0.5 cursor-pointer bg-transparent pr-2 text-sm font-semibold text-slate-800 focus:outline-none"
            >
              {HUB_LIST.map((hub) => (
                <option key={hub.id} value={hub.id}>
                  {hub.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Notifications Bell */}
        <button
          type="button"
          onClick={onOpenNotifications}
          aria-label="View match notifications"
          className="relative flex h-10 w-10 items-center justify-center rounded-full border border-slate-200/90 bg-white text-slate-600 shadow-xs transition-colors hover:bg-slate-50 hover:text-slate-900"
        >
          <svg
            className="h-[18px] w-[18px]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
          {notificationCount > 0 && (
            <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#5EB5F7] ring-2 ring-white" />
          )}
        </button>

        {/* Guest Session Badge */}
        <div className="flex items-center gap-2 rounded-full border border-slate-200/90 bg-white py-1 pl-1 pr-3 shadow-xs">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#5EB5F7] text-xs font-semibold text-white">
            G
          </div>
          <span className="text-xs font-semibold text-slate-700">
            {guestLabel ?? "Guest Session"}
          </span>
        </div>
      </div>
    </header>
  );
}
