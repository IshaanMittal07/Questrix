-- #52: a home for internal helpers that PostgREST never exposes.
--
-- The 48 existing internal functions (15 of them trigger functions) stay
-- in public (owner decision, 2026-12-02): moving them would mean
-- re-creating nearly every caller, which names them as public.x under
-- search_path = '', for no gain beyond the generated types; EXECUTE is
-- already revoked from the API roles. From now on, a new helper called
-- only from SECURITY DEFINER functions (triggers included) goes here
-- instead (DECISIONS H19).
--
-- What protects it: private isn't one of the API's schemas
-- (supabase/config.toml), and no API role has USAGE on it, so an API role
-- can't call or read anything here directly, whatever an object's own
-- grants. SECURITY DEFINER callers run as the owner (postgres), which needs
-- no grant. Limits, so this isn't over-trusted:
-- - A SECURITY INVOKER function or trigger that calls private.x fails for
--   API roles (no USAGE). Make the caller SECURITY DEFINER.
-- - A CHECK or column DEFAULT skips the USAGE check but needs EXECUTE for
--   the writing role: grant it on that one function.
-- - A view in public over private objects exposes them, like any view.

create schema if not exists private;
comment on schema private is
  'Internal helpers. Not exposed by PostgREST; no API role has USAGE.';

-- A no-op on a fresh schema (only the owner has rights), kept so the
-- intent is explicit if the schema already existed.
revoke all on schema private from public, anon, authenticated, service_role;
