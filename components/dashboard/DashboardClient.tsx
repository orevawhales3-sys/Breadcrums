"use client";

import React, { useEffect, useState } from "react";
import { getHubById } from "../../lib/hubs";
import type { HubId, ItemKind } from "../../lib/types";
import { ReportItemModal } from "../reporting/ReportItemModal";
import {
  DetectiveCasesSection,
  type SafeDetectiveCaseRow,
} from "./DetectiveCasesSection";
import { HeroSection } from "./HeroSection";
import {
  PublicGallerySection,
  type DashboardGalleryItem,
} from "./PublicGallerySection";
import {
  RecentReportsSection,
  type SafeUserReportRow,
} from "./RecentReportsSection";
import { Sidebar, type DashboardSection } from "./Sidebar";
import { StatsRow } from "./StatsRow";
import { TopBar } from "./TopBar";

interface DashboardApiPayload {
  success: boolean;
  guest_label?: string;
  stats?: {
    total_reports: number;
    potential_matches: number;
    items_recovered: number;
  };
  public_items?: DashboardGalleryItem[];
  recent_reports?: SafeUserReportRow[];
  detective_cases?: SafeDetectiveCaseRow[];
  error?: { code?: string; message?: string };
}

export function DashboardClient() {
  const [activeSection, setActiveSection] =
    useState<DashboardSection>("dashboard");
  const [activeHub, setActiveHub] = useState<HubId>("college_campus");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [guestLabel, setGuestLabel] = useState<string | null>(null);
  const [publicItems, setPublicItems] = useState<DashboardGalleryItem[]>([]);
  const [userReports, setUserReports] = useState<SafeUserReportRow[]>([]);
  const [detectiveCases, setDetectiveCases] = useState<SafeDetectiveCaseRow[]>(
    []
  );
  const [stats, setStats] = useState({
    total_reports: 0,
    potential_matches: 0,
    items_recovered: 0,
  });

  const [dataLoading, setDataLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [reportModalKind, setReportModalKind] = useState<ItemKind | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadDashboardData() {
      setDataLoading(true);
      setErrorBanner(null);

      try {
        const response = await fetch(
          `/api/dashboard?hub_id=${encodeURIComponent(activeHub)}`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          }
        );

        const payload = (await response
          .json()
          .catch(() => null)) as DashboardApiPayload | null;

        if (cancelled) {
          return;
        }

        if (!response.ok || !payload?.success) {
          setErrorBanner(
            payload?.error?.message ?? "Unable to load dashboard data."
          );
          setDataLoading(false);
          return;
        }

        setGuestLabel(payload.guest_label ?? null);
        setPublicItems(payload.public_items ?? []);
        setUserReports(payload.recent_reports ?? []);
        setDetectiveCases(payload.detective_cases ?? []);
        setStats(
          payload.stats ?? {
            total_reports: 0,
            potential_matches: 0,
            items_recovered: 0,
          }
        );
      } catch {
        if (!cancelled) {
          setErrorBanner("Network error while loading dashboard data.");
        }
      } finally {
        if (!cancelled) {
          setDataLoading(false);
        }
      }
    }

    void loadDashboardData();

    return () => {
      cancelled = true;
    };
  }, [activeHub, refreshTick]);

  return (
    <div className="flex min-h-screen bg-[#F6F8FB] text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={(section) => {
          setActiveSection(section);
          setStatusMessage(null);
        }}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 px-4 py-5 sm:px-6 lg:px-8">
          <TopBar
            guestLabel={guestLabel}
            activeHub={activeHub}
            onChangeHub={(hub) => {
              setActiveHub(hub);
              setStatusMessage(null);
            }}
            notificationCount={stats.potential_matches}
            onOpenNotifications={() => setActiveSection("detective_cases")}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />

          {errorBanner && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
              {errorBanner}
            </div>
          )}

          {statusMessage && (
            <div className="flex items-center justify-between rounded-xl border border-[#BFE3FD] bg-[#EAF5FE] px-4 py-2.5 text-xs font-medium text-[#1A65B5]">
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                className="ml-3 font-bold"
              >
                ×
              </button>
            </div>
          )}

          {activeSection === "dashboard" && (
            <>
              <HeroSection
                onFoundClick={() => setReportModalKind("found")}
                onLostClick={() => setReportModalKind("lost")}
              />

              <StatsRow
                totalReports={stats.total_reports}
                potentialMatches={stats.potential_matches}
                itemsRecovered={stats.items_recovered}
                loading={dataLoading}
              />

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="space-y-5 lg:col-span-8">
                  <PublicGallerySection
                    items={publicItems}
                    activeHub={activeHub}
                    loading={dataLoading}
                    onSelectItem={(item) =>
                      setStatusMessage(
                        `Selected "${item.title}" in ${getHubById(activeHub).name}. Use Detective Cases to review matches.`
                      )
                    }
                  />

                  <RecentReportsSection
                    reports={userReports}
                    loading={dataLoading}
                  />
                </div>

                <div className="lg:col-span-4">
                  <DetectiveCasesSection
                    cases={detectiveCases}
                    loading={dataLoading}
                    onViewAll={() => setActiveSection("detective_cases")}
                  />
                </div>
              </div>
            </>
          )}

          {activeSection === "public_gallery" && (
            <PublicGallerySection
              items={publicItems}
              activeHub={activeHub}
              loading={dataLoading}
              onSelectItem={(item) =>
                setStatusMessage(
                  `Selected "${item.title}" in ${getHubById(activeHub).name}.`
                )
              }
            />
          )}

          {activeSection === "my_reports" && (
            <RecentReportsSection reports={userReports} loading={dataLoading} />
          )}

          {activeSection === "detective_cases" && (
            <DetectiveCasesSection
              cases={detectiveCases}
              loading={dataLoading}
              onViewAll={() => setActiveSection("dashboard")}
            />
          )}

          {activeSection === "profile_settings" && (
            <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs">
              <h2 className="text-base font-bold text-slate-900">
                Guest Session &amp; Settings
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Your browser uses a signed HttpOnly guest session cookie to
                securely track ownership of your reports and cases.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                  <div className="text-xs font-medium text-slate-500">
                    Active Session
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    {guestLabel ?? "Initializing guest session..."}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                  <div className="text-xs font-medium text-slate-500">
                    Selected Hub
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    {getHubById(activeHub).name}
                  </div>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {reportModalKind !== null && (
        <ReportItemModal
          initialKind={reportModalKind}
          initialHubId={activeHub}
          sessionReady={Boolean(guestLabel)}
          onClose={() => setReportModalKind(null)}
          onSuccess={() => setRefreshTick((tick) => tick + 1)}
        />
      )}
    </div>
  );
}
