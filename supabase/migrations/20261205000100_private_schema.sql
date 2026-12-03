-- #52: a home for internal helpers that PostgREST never exposes.
--
-- The 48 existing helpers stay in public (owner decision, 2026-12-02):
-- moving them would mean re-creating nearly every caller, which names them
-- as public.x under search_path = '', for no gain beyond the generated
-- types; EXECUTE is already revoked from the API roles. From now on, a new
-- helper that only SECURITY DEFINER functions, triggers or CHECKs call goes
-- here instead (DECISIONS H19).
--
-- private isn't in the API's schemas (supabase/config.toml), and the API
-- roles get no USAGE, so even a grant made by mistake on an object in it
-- can't be reached by a client. SECURITY DEFINER callers run as the owner
-- (postgres), which needs no grant.

create schema if not exists private;
comment on schema private is
  'Internal helpers. Not exposed by PostgREST; no API role has USAGE.';

revoke all on schema private from public, anon, authenticated, service_role;

-- The missing USAGE is the barrier: without it no API role can call or
-- read anything here, whatever the object's own grants. (PostgreSQL's
-- built-in EXECUTE for PUBLIC on new functions is global and can't be
-- revoked per schema, so it isn't attempted; revoke it per function as in
-- public, for defence in depth.) Tables and sequences grant nothing.
alter default privileges for role postgres in schema private
  revoke all on tables from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private
  revoke all on sequences from public, anon, authenticated, service_role;
