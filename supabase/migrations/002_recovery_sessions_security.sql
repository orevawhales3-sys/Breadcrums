-- Breadcrumb Phase 1B.5: Recovery Sessions Security Hardening
-- Enforces at most one active recovery session per match, strict database-level
-- status transitions, expiry enforcement, and serialized match eligibility checks.

CREATE UNIQUE INDEX IF NOT EXISTS uq_recovery_sessions_one_active_per_match
  ON public.recovery_sessions (match_id)
  WHERE status IN ('pending', 'verified');

CREATE OR REPLACE FUNCTION public.guard_recovery_session_match_eligible()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  current_match_status TEXT;
BEGIN
  -- Serialize all recovery_sessions writes for this match against each other
  -- and against concurrent match status updates (e.g. rejected/expired).
  SELECT status INTO current_match_status
  FROM public.matches
  WHERE id = NEW.match_id
  FOR UPDATE;

  IF current_match_status IS NULL THEN
    RAISE EXCEPTION 'Recovery session references missing match (%)', NEW.match_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New recovery sessions must start in ''pending'' status (got ''%'')',
        NEW.status;
    END IF;

    IF NEW.expires_at <= NOW() THEN
      RAISE EXCEPTION 'Cannot create an already-expired recovery session for match (%)',
        NEW.match_id;
    END IF;

    IF current_match_status IN ('rejected', 'expired') THEN
      RAISE EXCEPTION 'Cannot create recovery session for % match (%)',
        current_match_status,
        NEW.match_id;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.recovery_sessions rs
      WHERE rs.match_id = NEW.match_id
        AND rs.status IN ('completed', 'failed')
    ) THEN
      RAISE EXCEPTION 'Cannot create a new recovery session for match (%) after a completed or failed recovery session',
        NEW.match_id;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.match_id IS DISTINCT FROM OLD.match_id THEN
    RAISE EXCEPTION 'Cannot reassign recovery_sessions.match_id (%)', OLD.id;
  END IF;

  -- Terminal states are immutable: failed, completed, and expired sessions cannot be reopened or modified.
  IF OLD.status IN ('completed', 'failed', 'expired') THEN
    RAISE EXCEPTION 'Recovery session (%) is in terminal status ''%'' and cannot be modified',
      OLD.id,
      OLD.status;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'pending' AND NEW.status NOT IN ('verified', 'failed', 'expired') THEN
      RAISE EXCEPTION 'Invalid recovery session status transition: ''pending'' -> ''%''',
        NEW.status;
    END IF;

    IF OLD.status = 'verified' AND NEW.status NOT IN ('completed', 'failed', 'expired') THEN
      RAISE EXCEPTION 'Invalid recovery session status transition: ''verified'' -> ''%''',
        NEW.status;
    END IF;
  END IF;

  IF NEW.status IN ('pending', 'verified', 'completed') THEN
    IF current_match_status IN ('rejected', 'expired') THEN
      RAISE EXCEPTION 'Cannot advance recovery session (%) for % match (%)',
        OLD.id,
        current_match_status,
        NEW.match_id;
    END IF;

    IF NEW.status IN ('verified', 'completed') AND NEW.expires_at <= NOW() THEN
      RAISE EXCEPTION 'Cannot transition expired recovery session (%) to ''%''',
        OLD.id,
        NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_recovery_session_match_eligible ON public.recovery_sessions;
CREATE TRIGGER trg_guard_recovery_session_match_eligible
  BEFORE INSERT OR UPDATE
  ON public.recovery_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_recovery_session_match_eligible();
