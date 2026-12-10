-- Breadcrumb Phase 1A: Supabase Project Foundation
-- Creates core tables, indexes, validation triggers, RLS policies,
-- restricted public view, and storage buckets.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('lost', 'found')),
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  category TEXT NOT NULL CHECK (char_length(trim(category)) > 0),
  brand TEXT,
  color TEXT,
  public_description TEXT NOT NULL CHECK (char_length(trim(public_description)) > 0),
  hub_id TEXT NOT NULL CHECK (
    hub_id IN ('college_campus', 'city_metro_transit', 'mega_event_arena')
  ),
  zone_id TEXT NOT NULL CHECK (char_length(trim(zone_id)) > 0),
  occurred_at TIMESTAMPTZ NOT NULL,
  preview_image_path TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'matched', 'pending_handover', 'recovered')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.item_private_details (
  item_id UUID PRIMARY KEY REFERENCES public.items(id) ON DELETE CASCADE,
  original_image_path TEXT,
  private_identifying_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  vision_extraction JSONB,
  contact_name TEXT NOT NULL CHECK (char_length(trim(contact_name)) > 0),
  contact_email TEXT NOT NULL CHECK (char_length(trim(contact_email)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lost_item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  found_item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  visual_score NUMERIC(5, 4) NOT NULL CHECK (visual_score >= 0 AND visual_score <= 1),
  path_score NUMERIC(5, 4) NOT NULL CHECK (path_score >= 0 AND path_score <= 1),
  total_score NUMERIC(5, 4) NOT NULL CHECK (total_score >= 0 AND total_score <= 1),
  matching_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'verified', 'rejected', 'expired')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT matches_distinct_items CHECK (lost_item_id <> found_item_id),
  CONSTRAINT matches_unique_pair UNIQUE (lost_item_id, found_item_id)
);

CREATE TABLE IF NOT EXISTS public.verification_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  claimant_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  questions JSONB NOT NULL,
  private_answer_key JSONB NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'passed', 'failed', 'expired')
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.agent_traces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID REFERENCES public.items(id) ON DELETE CASCADE,
  match_id UUID REFERENCES public.matches(id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL CHECK (char_length(trim(agent_name)) > 0),
  message TEXT NOT NULL CHECK (char_length(trim(message)) > 0),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (
    status IN ('started', 'completed', 'failed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.recovery_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  pin_hash TEXT NOT NULL CHECK (char_length(trim(pin_hash)) > 0),
  pin_salt TEXT NOT NULL CHECK (char_length(trim(pin_salt)) > 0),
  attempts_remaining INTEGER NOT NULL DEFAULT 3 CHECK (attempts_remaining >= 0),
  safe_drop_zone TEXT NOT NULL CHECK (char_length(trim(safe_drop_zone)) > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'verified', 'completed', 'failed', 'expired')
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_items_user_id ON public.items(user_id);
CREATE INDEX IF NOT EXISTS idx_items_status_kind ON public.items(status, kind);
CREATE INDEX IF NOT EXISTS idx_items_hub_zone ON public.items(hub_id, zone_id);
CREATE INDEX IF NOT EXISTS idx_items_created_at ON public.items(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_matches_lost_item_id ON public.matches(lost_item_id);
CREATE INDEX IF NOT EXISTS idx_matches_found_item_id ON public.matches(found_item_id);
CREATE INDEX IF NOT EXISTS idx_matches_status ON public.matches(status);

CREATE INDEX IF NOT EXISTS idx_verification_sessions_match_id ON public.verification_sessions(match_id);
CREATE INDEX IF NOT EXISTS idx_verification_sessions_claimant_id ON public.verification_sessions(claimant_id);
CREATE INDEX IF NOT EXISTS idx_verification_sessions_status ON public.verification_sessions(status);

CREATE INDEX IF NOT EXISTS idx_agent_traces_item_id ON public.agent_traces(item_id);
CREATE INDEX IF NOT EXISTS idx_agent_traces_match_id ON public.agent_traces(match_id);
CREATE INDEX IF NOT EXISTS idx_agent_traces_created_at ON public.agent_traces(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_recovery_sessions_match_id ON public.recovery_sessions(match_id);
CREATE INDEX IF NOT EXISTS idx_recovery_sessions_status ON public.recovery_sessions(status);

-- ============================================================================
-- INTEGRITY VALIDATION TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_match_item_kinds()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  lost_kind TEXT;
  found_kind TEXT;
BEGIN
  SELECT kind INTO lost_kind
  FROM public.items
  WHERE id = NEW.lost_item_id;

  IF lost_kind IS DISTINCT FROM 'lost' THEN
    RAISE EXCEPTION 'matches.lost_item_id (%) must reference an item with kind = ''lost''', NEW.lost_item_id;
  END IF;

  SELECT kind INTO found_kind
  FROM public.items
  WHERE id = NEW.found_item_id;

  IF found_kind IS DISTINCT FROM 'found' THEN
    RAISE EXCEPTION 'matches.found_item_id (%) must reference an item with kind = ''found''', NEW.found_item_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_match_item_kinds ON public.matches;
CREATE TRIGGER trg_validate_match_item_kinds
  BEFORE INSERT OR UPDATE OF lost_item_id, found_item_id
  ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_match_item_kinds();

CREATE OR REPLACE FUNCTION public.validate_agent_trace_item_match()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.item_id IS NOT NULL AND NEW.match_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.matches m
      WHERE m.id = NEW.match_id
        AND (m.lost_item_id = NEW.item_id OR m.found_item_id = NEW.item_id)
    ) THEN
      RAISE EXCEPTION 'agent_traces.item_id (%) is not associated with match_id (%)', NEW.item_id, NEW.match_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_agent_trace_item_match ON public.agent_traces;
CREATE TRIGGER trg_validate_agent_trace_item_match
  BEFORE INSERT OR UPDATE OF item_id, match_id
  ON public.agent_traces
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_agent_trace_item_match();

CREATE OR REPLACE FUNCTION public.prevent_matched_item_kind_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    IF EXISTS (
      SELECT 1
      FROM public.matches m
      WHERE m.lost_item_id = OLD.id OR m.found_item_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'Cannot change items.kind from ''%'' to ''%'' for item (%) because it is already referenced in public.matches',
        OLD.kind,
        NEW.kind,
        OLD.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_matched_item_kind_change ON public.items;
CREATE TRIGGER trg_prevent_matched_item_kind_change
  BEFORE UPDATE OF kind
  ON public.items
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_matched_item_kind_change();

-- ============================================================================
-- ROW LEVEL SECURITY & RESTRICTIVE POLICIES
-- ============================================================================

ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_private_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_sessions ENABLE ROW LEVEL SECURITY;

-- Revoke direct anonymous access on base tables.
REVOKE ALL ON public.items FROM anon;
REVOKE ALL ON public.item_private_details FROM anon;
REVOKE ALL ON public.matches FROM anon;
REVOKE ALL ON public.agent_traces FROM anon;

-- Explicitly revoke all privileges from both anon and authenticated on private session tables.
-- Server-side operations must use the service_role / admin client.
REVOKE ALL ON public.verification_sessions FROM anon, authenticated;
REVOKE ALL ON public.recovery_sessions FROM anon, authenticated;

-- items: authenticated users can manage only their own items.
DROP POLICY IF EXISTS "items_owner_select" ON public.items;
CREATE POLICY "items_owner_select"
  ON public.items
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "items_owner_insert" ON public.items;
CREATE POLICY "items_owner_insert"
  ON public.items
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "items_owner_update" ON public.items;
CREATE POLICY "items_owner_update"
  ON public.items
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "items_owner_delete" ON public.items;
CREATE POLICY "items_owner_delete"
  ON public.items
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- item_private_details: only the owner of the parent item can access their own private details.
DROP POLICY IF EXISTS "item_private_details_owner_select" ON public.item_private_details;
CREATE POLICY "item_private_details_owner_select"
  ON public.item_private_details
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.items i
      WHERE i.id = item_private_details.item_id
        AND i.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "item_private_details_owner_insert" ON public.item_private_details;
CREATE POLICY "item_private_details_owner_insert"
  ON public.item_private_details
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.items i
      WHERE i.id = item_private_details.item_id
        AND i.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "item_private_details_owner_update" ON public.item_private_details;
CREATE POLICY "item_private_details_owner_update"
  ON public.item_private_details
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.items i
      WHERE i.id = item_private_details.item_id
        AND i.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.items i
      WHERE i.id = item_private_details.item_id
        AND i.user_id = auth.uid()
    )
  );

-- matches: authenticated owners of either the lost or found item may read; writes require admin client.
DROP POLICY IF EXISTS "matches_participant_select" ON public.matches;
CREATE POLICY "matches_participant_select"
  ON public.matches
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.items i
      WHERE (i.id = matches.lost_item_id OR i.id = matches.found_item_id)
        AND i.user_id = auth.uid()
    )
  );

-- agent_traces: authenticated owners of the referenced item or match may read; writes require admin client.
DROP POLICY IF EXISTS "agent_traces_owner_select" ON public.agent_traces;
CREATE POLICY "agent_traces_owner_select"
  ON public.agent_traces
  FOR SELECT
  TO authenticated
  USING (
    (
      item_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.items i
        WHERE i.id = agent_traces.item_id
          AND i.user_id = auth.uid()
      )
    )
    OR (
      match_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.matches m
        JOIN public.items i
          ON i.id = m.lost_item_id OR i.id = m.found_item_id
        WHERE m.id = agent_traces.match_id
          AND i.user_id = auth.uid()
      )
    )
  );

-- verification_sessions and recovery_sessions intentionally have no anon/authenticated policies
-- and all privileges revoked from anon/authenticated so private_answer_key, pin_hash, and pin_salt
-- are never exposed to client queries. All reads/writes must use the server-only admin client.

-- ============================================================================
-- RESTRICTED PUBLIC GALLERY VIEW
-- ============================================================================

-- Intentionally uses default view owner privileges (not security_invoker) so
-- anon can query only these safe active-item columns while direct SELECT on
-- public.items remains revoked from anon.
CREATE OR REPLACE VIEW public.public_gallery_items AS
SELECT
  id,
  kind,
  title,
  category,
  brand,
  color,
  public_description,
  hub_id,
  zone_id,
  occurred_at,
  preview_image_path,
  status,
  created_at
FROM public.items
WHERE status = 'active';

REVOKE ALL ON public.public_gallery_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_gallery_items TO anon, authenticated;

-- ============================================================================
-- STORAGE BUCKETS & POLICIES
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'item-originals',
  'item-originals',
  false,
  6291456,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'item-previews',
  'item-previews',
  true,
  2097152,
  ARRAY['image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Public read access for blurred previews only; item-originals has no public policies.
DROP POLICY IF EXISTS "item_previews_public_read" ON storage.objects;
CREATE POLICY "item_previews_public_read"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'item-previews');
