import { NextResponse } from "next/server";
import {
  GuestSessionConfigError,
  attachGuestSessionCookie,
  getOrCreateGuestSession,
} from "../../../lib/auth/guest-session";
import { isValidHubId } from "../../../lib/hubs";
import { PREVIEWS_BUCKET } from "../../../lib/storage/images";
import { createSupabaseAdminClient } from "../../../lib/supabase/admin";
import type {
  HubId,
  ItemKind,
  ItemStatus,
  MatchStatus,
  PublicGalleryItem,
} from "../../../lib/types";

export const runtime = "nodejs";

function errorResponse(
  status: number,
  message: string,
  code: string
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: {
        code,
        message,
      },
    },
    { status }
  );
}

export async function GET(request: Request): Promise<NextResponse> {
  // 1. Retrieve or mint signed HttpOnly guest session cookie (and upgrade legacy v1 -> v2).
  let guestSession: {
    guestId: string;
    token: string;
    isNew: boolean;
    shouldSetCookie: boolean;
  };
  try {
    guestSession = await getOrCreateGuestSession();
  } catch (error) {
    if (error instanceof GuestSessionConfigError) {
      return errorResponse(
        500,
        "Guest session service is not properly configured.",
        "SESSION_CONFIG_ERROR"
      );
    }
    return errorResponse(
      500,
      "Unable to initialize guest session.",
      "SESSION_ERROR"
    );
  }

  // 2. Parse optional hub_id filter.
  const url = new URL(request.url);
  const rawHubId = url.searchParams.get("hub_id")?.trim() ?? "";
  const activeHub: HubId = isValidHubId(rawHubId) ? rawHubId : "college_campus";

  let supabaseAdmin: ReturnType<typeof createSupabaseAdminClient>;
  try {
    supabaseAdmin = createSupabaseAdminClient();
  } catch {
    return errorResponse(
      500,
      "Database service is not properly configured.",
      "SERVER_CONFIG_ERROR"
    );
  }

  const toPreviewUrl = (previewPath: string | null): string | null => {
    if (!previewPath) {
      return null;
    }
    return supabaseAdmin.storage.from(PREVIEWS_BUCKET).getPublicUrl(previewPath)
      .data.publicUrl;
  };

  // 3. Query safe public gallery view and ONLY this guest's own items.
  const [galleryRes, itemsRes] = await Promise.all([
    supabaseAdmin
      .from("public_gallery_items")
      .select(
        "id, kind, title, category, brand, color, public_description, hub_id, zone_id, occurred_at, preview_image_path, status, created_at"
      )
      .eq("kind", "found")
      .eq("hub_id", activeHub)
      .order("created_at", { ascending: false })
      .limit(12),
    supabaseAdmin
      .from("items")
      .select(
        "id, kind, title, category, hub_id, zone_id, occurred_at, preview_image_path, status, created_at"
      )
      .eq("user_id", guestSession.guestId)
      .order("created_at", { ascending: false })
      .limit(25),
  ]);

  if (galleryRes.error || itemsRes.error) {
    return errorResponse(
      500,
      "Failed to load dashboard data.",
      "DATABASE_ERROR"
    );
  }

  const publicItems = ((galleryRes.data ?? []) as PublicGalleryItem[]).map(
    (item) => ({
      ...item,
      preview_url: toPreviewUrl(item.preview_image_path),
    })
  );

  const ownItems = (itemsRes.data ?? []) as Array<{
    id: string;
    kind: ItemKind;
    title: string;
    category: string;
    hub_id: HubId;
    zone_id: string;
    occurred_at: string;
    preview_image_path: string | null;
    status: ItemStatus;
    created_at: string;
  }>;

  const recentReports = ownItems.map((report) => ({
    ...report,
    preview_url: toPreviewUrl(report.preview_image_path),
  }));

  const ownItemMap = new Map(recentReports.map((item) => [item.id, item]));
  const ownItemIds = ownItems.map((item) => item.id);

  // 4. Query ONLY matches where this guest owns either the lost or found item.
  let detectiveCases: Array<{
    id: string;
    lost_item_id: string;
    found_item_id: string;
    total_score: number;
    status: MatchStatus;
    created_at: string;
    item_title?: string;
    preview_url: string | null;
  }> = [];

  if (ownItemIds.length > 0) {
    const idList = ownItemIds.join(",");
    const { data: matchRows, error: matchError } = await supabaseAdmin
      .from("matches")
      .select(
        "id, lost_item_id, found_item_id, total_score, status, created_at"
      )
      .or(`lost_item_id.in.(${idList}),found_item_id.in.(${idList})`)
      .order("created_at", { ascending: false })
      .limit(20);

    if (matchError) {
      return errorResponse(
        500,
        "Failed to load detective cases.",
        "DATABASE_ERROR"
      );
    }

    detectiveCases = (matchRows ?? []).map((match) => {
      const ownItem =
        ownItemMap.get(match.lost_item_id) ??
        ownItemMap.get(match.found_item_id);
      return {
        id: match.id,
        lost_item_id: match.lost_item_id,
        found_item_id: match.found_item_id,
        total_score: Number(match.total_score),
        status: match.status,
        created_at: match.created_at,
        item_title: ownItem?.title,
        preview_url: ownItem?.preview_url ?? null,
      };
    });
  }

  const stats = {
    total_reports: recentReports.length,
    potential_matches: detectiveCases.filter(
      (c) => c.status === "pending" || c.status === "verified"
    ).length,
    items_recovered: recentReports.filter((r) => r.status === "recovered")
      .length,
  };

  const response = NextResponse.json(
    {
      success: true,
      guest_label: `Guest #${guestSession.guestId.slice(0, 6).toUpperCase()}`,
      active_hub: activeHub,
      stats,
      public_items: publicItems,
      recent_reports: recentReports,
      detective_cases: detectiveCases,
    },
    { status: 200 }
  );

  if (guestSession.shouldSetCookie) {
    attachGuestSessionCookie(response, guestSession.token);
  }

  return response;
}
