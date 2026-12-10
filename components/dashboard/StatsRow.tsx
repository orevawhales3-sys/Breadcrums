"use client";

import React from "react";

interface StatsRowProps {
  totalReports: number;
  potentialMatches: number;
  itemsRecovered: number;
  loading: boolean;
}

export function StatsRow({
  totalReports,
  potentialMatches,
  itemsRecovered,
  loading,
}: StatsRowProps) {
  const cards = [
    {
      label: "Total Reports",
      value: totalReports,
      bgClass: "bg-white",
      iconBg: "bg-[#EAF5FE]",
      iconColor: "text-[#5EB5F7]",
      icon: (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 17 12 22 22 17" />
          <polyline points="2 12 12 17 22 12" />
        </svg>
      ),
    },
    {
      label: "Potential Matches",
      value: potentialMatches,
      bgClass: "bg-white",
      iconBg: "bg-[#F3EEFF]",
      iconColor: "text-[#8B5CF6]",
      icon: (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
        </svg>
      ),
    },
    {
      label: "Items Recovered",
      value: itemsRecovered,
      bgClass: "bg-[#F2FBF5]",
      iconBg: "bg-[#DCFCE7]",
      iconColor: "text-[#16A34A]",
      icon: (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      ),
    },
  ];

  return (
    <section
      aria-label="Dashboard Statistics"
      className="grid grid-cols-1 gap-4 sm:grid-cols-3"
    >
      {cards.map((card) => (
        <div
          key={card.label}
          className={`flex items-center gap-4 rounded-2xl border border-slate-200/80 ${card.bgClass} px-5 py-4 shadow-xs`}
        >
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${card.iconBg} ${card.iconColor}`}
          >
            {card.icon}
          </div>

          <div>
            {loading ? (
              <div className="h-7 w-12 animate-pulse rounded-md bg-slate-200/80" />
            ) : (
              <div className="text-2xl font-bold tabular-nums text-slate-900">
                {card.value}
              </div>
            )}
            <div className="text-xs font-medium text-slate-500">
              {card.label}
            </div>
          </div>
        </div>
      ))}
    </section>
  );
}
