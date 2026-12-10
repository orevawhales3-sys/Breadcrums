-- Breadcrumb Phase 2B.1: Guest Identity Ownership Migration
-- Removes foreign-key dependencies on auth.users(id) so server-signed guest
-- UUIDs can own items and verification sessions while preserving all UUID NOT NULL
-- columns, other foreign keys, indexes, triggers, RLS policies, and storage rules.

ALTER TABLE public.items
  DROP CONSTRAINT IF EXISTS items_user_id_fkey;

ALTER TABLE public.verification_sessions
  DROP CONSTRAINT IF EXISTS verification_sessions_claimant_id_fkey;
