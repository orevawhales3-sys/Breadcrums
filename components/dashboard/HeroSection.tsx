"use client";

import React from "react";

interface HeroSectionProps {
  onLostClick: () => void;
  onFoundClick: () => void;
}

export function HeroSection({ onLostClick, onFoundClick }: HeroSectionProps) {
  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left Welcome Banner */}
      <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[#DCECFB] bg-gradient-to-br from-[#F1F8FF] via-[#E8F4FE] to-[#DCEEFF] p-6 sm:flex-row sm:items-center lg:col-span-8">
        <div className="relative z-10 max-w-md space-y-2">
          <div className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            Breadcrumb
          </div>
          <div className="text-base font-bold text-slate-800">
            The AI-Powered Lost &amp; Found Detective
          </div>
          <p className="text-sm leading-relaxed text-slate-600">
            Report lost or found items, match spatial-temporal trails, verify
            ownership privately, and coordinate safe-desk recovery.
          </p>
        </div>

        {/* Clean Scanner & Parcel Vector Graphic matching reference */}
        <div className="mt-4 flex shrink-0 items-center justify-center sm:mt-0 sm:pr-4">
          <svg
            className="h-28 w-36 text-[#5EB5F7]"
            viewBox="0 0 160 120"
            fill="none"
            aria-hidden="true"
          >
            {/* Corner scanner brackets */}
            <path
              d="M28 24V14h14M132 24V14h-14M28 96v10h14M132 96v10h-14"
              stroke="#5EB5F7"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Magnifying glass circle */}
            <circle
              cx="76"
              cy="58"
              r="30"
              fill="#FFFFFF"
              fillOpacity="0.65"
              stroke="#5EB5F7"
              strokeWidth="4.5"
            />
            {/* Handle */}
            <path
              d="M98 80l18 18"
              stroke="#2C8CE0"
              strokeWidth="6"
              strokeLinecap="round"
            />
            {/* Parcel inside lens */}
            <path
              d="M76 42l14 7.5v16L76 73l-14-7.5v-16L76 42z"
              fill="#BFE3FD"
              stroke="#2C8CE0"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M62 49.5L76 57l14-7.5M76 57v16"
              stroke="#2C8CE0"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>

      {/* Right Primary Action Cards */}
      <div className="flex flex-col justify-between gap-3.5 lg:col-span-4">
        <button
          type="button"
          onClick={onFoundClick}
          className="group flex flex-1 items-center justify-between rounded-2xl bg-[#5EB5F7] px-5 py-4 text-left text-white shadow-xs transition-colors hover:bg-[#49A7F0]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/20">
              <svg
                className="h-5 w-5 text-white"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                <line x1="12" y1="22.08" x2="12" y2="12" />
              </svg>
            </div>
            <div>
              <div className="text-base font-bold">I Found Something</div>
              <div className="text-xs text-white/90">
                Report an item you found
              </div>
            </div>
          </div>
          <span className="text-lg transition-transform group-hover:translate-x-0.5">
            →
          </span>
        </button>

        <button
          type="button"
          onClick={onLostClick}
          className="group flex flex-1 items-center justify-between rounded-2xl border border-slate-200/90 bg-white px-5 py-4 text-left text-slate-900 shadow-xs transition-colors hover:border-[#5EB5F7]/60 hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF5FE] text-[#5EB5F7]">
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </div>
            <div>
              <div className="text-base font-bold">I Lost Something</div>
              <div className="text-xs text-slate-500">
                Create a lost item request
              </div>
            </div>
          </div>
          <span className="text-lg text-[#5EB5F7] transition-transform group-hover:translate-x-0.5">
            →
          </span>
        </button>
      </div>
    </section>
  );
}
