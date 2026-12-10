-- Breadcrumb Phase 2B.2: Atomic Recovery Handover Completion
-- Atomically transitions recovery_sessions -> 'completed', matches -> 'verified',
-- and both associated items -> 'recovered' within a single PostgreSQL transaction.

CREATE OR REPLACE FUNCTION public.complete_recovery_handover(
  p_recovery_session_id UUID,
  p_match_id UUID,
  p_finder_id UUID,
  p_claimant_id UUID
)
RETURNS TABLE (
  recovery_session_id UUID,
  match_id UUID,
  recovery_status TEXT,
  match_status TEXT,
  lost_item_id UUID,
  found_item_id UUID,
  items_status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match RECORD;
  v_lost_item RECORD;
  v_found_item RECORD;
  v_session RECORD;
  v_updated_items INTEGER;
BEGIN
  IF p_finder_id = p_claimant_id THEN
    RAISE EXCEPTION 'UNAUTHORIZED_PARTICIPANT: Finder and claimant must be distinct users';
  END IF;

  -- 1. Lock match row first to serialize against concurrent match/recovery changes.
  SELECT m.id, m.lost_item_id, m.found_item_id, m.status
  INTO v_match
  FROM public.matches m
  WHERE m.id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND: Match % not found', p_match_id;
  END IF;

  IF v_match.status IN ('rejected', 'expired') THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_STATE: Match % is % and not eligible for completion',
      p_match_id,
      v_match.status;
  END IF;

  -- 2. Lock both associated items in deterministic ID order to avoid deadlocks.
  PERFORM 1
  FROM public.items i
  WHERE i.id IN (v_match.lost_item_id, v_match.found_item_id)
  ORDER BY i.id
  FOR UPDATE;

  SELECT i.id, i.user_id, i.kind, i.status
  INTO v_lost_item
  FROM public.items i
  WHERE i.id = v_match.lost_item_id;

  SELECT i.id, i.user_id, i.kind, i.status
  INTO v_found_item
  FROM public.items i
  WHERE i.id = v_match.found_item_id;

  IF v_lost_item.id IS NULL OR v_found_item.id IS NULL
     OR v_lost_item.kind <> 'lost' OR v_found_item.kind <> 'found' THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND: Associated lost or found item record is missing or invalid';
  END IF;

  IF v_found_item.user_id <> p_finder_id THEN
    RAISE EXCEPTION 'UNAUTHORIZED_PARTICIPANT: Only the finder can confirm physical handover';
  END IF;

  IF v_lost_item.user_id <> p_claimant_id THEN
    RAISE EXCEPTION 'UNAUTHORIZED_PARTICIPANT: Claimant does not match the lost item owner';
  END IF;

  IF v_lost_item.status = 'recovered' OR v_found_item.status = 'recovered' THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_STATE: One or both items are already marked as recovered';
  END IF;

  -- 3. Lock and validate the recovery session.
  SELECT rs.id, rs.match_id, rs.status, rs.expires_at
  INTO v_session
  FROM public.recovery_sessions rs
  WHERE rs.id = p_recovery_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Recovery session % not found', p_recovery_session_id;
  END IF;

  IF v_session.match_id <> p_match_id THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_STATE: Recovery session does not belong to the specified match';
  END IF;

  IF v_session.status = 'completed' THEN
    RAISE EXCEPTION 'SESSION_COMPLETED: Physical handover has already been confirmed for this recovery session';
  END IF;

  IF v_session.status = 'failed' THEN
    RAISE EXCEPTION 'SESSION_COMPLETED: Recovery session has failed and cannot be confirmed';
  END IF;

  IF v_session.status = 'expired' OR v_session.expires_at <= NOW() THEN
    RAISE EXCEPTION 'SESSION_EXPIRED: Recovery session has expired';
  END IF;

  IF v_session.status <> 'verified' THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_STATE: PIN verification must succeed before confirming physical handover';
  END IF;

  -- 4. Atomically update recovery_sessions, matches, and both items.
  UPDATE public.recovery_sessions
  SET status = 'completed'
  WHERE id = p_recovery_session_id
    AND match_id = p_match_id
    AND status = 'verified'
    AND expires_at > NOW();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONCURRENT_ATTEMPT_CONFLICT: Recovery session was modified or expired concurrently';
  END IF;

  UPDATE public.matches
  SET status = 'verified'
  WHERE id = p_match_id
    AND status NOT IN ('rejected', 'expired');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_STATE: Match status could not be updated to verified';
  END IF;

  UPDATE public.items
  SET status = 'recovered'
  WHERE id IN (v_match.lost_item_id, v_match.found_item_id)
    AND status <> 'recovered';

  GET DIAGNOSTICS v_updated_items = ROW_COUNT;
  IF v_updated_items <> 2 THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_STATE: Expected to mark 2 items as recovered, updated %', v_updated_items;
  END IF;

  RETURN QUERY
  SELECT
    p_recovery_session_id,
    p_match_id,
    'completed'::TEXT,
    'verified'::TEXT,
    v_match.lost_item_id,
    v_match.found_item_id,
    'recovered'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_recovery_handover(UUID, UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_recovery_handover(UUID, UUID, UUID, UUID)
  TO service_role;
