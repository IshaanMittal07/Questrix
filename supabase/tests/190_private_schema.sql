-- #52 / H19: the private schema is out of the API's reach.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

select has_schema('private');

-- No API role (nor the role PostgREST logs in as) can look up names in it.
select ok(not has_schema_privilege(r, 'private', 'usage'), r || ' has no USAGE on private')
from unnest(array['anon', 'authenticated', 'service_role', 'authenticator']) r;
select ok(not has_schema_privilege(r, 'private', 'create'), r || ' has no CREATE on private')
from unnest(array['anon', 'authenticated', 'service_role']) r;

-- The schema is the barrier, not the objects' grants: even with EXECUTE
-- and SELECT granted (as by mistake), calls and reads fail on the schema.
create function private.pgtap_probe() returns int language sql as $$ select 1 $$;
create table private.pgtap_probe_t (id int);
grant execute on function private.pgtap_probe() to anon, authenticated, service_role;
grant select on private.pgtap_probe_t to anon, authenticated, service_role;

-- The error message, so a missing object grant can't pass for the schema.
-- On an error the handler's rollback undoes set local role; on success it
-- would outlive the call, so reset it.
create function pg_temp.call_as(p_role text, p_sql text) returns text
language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  execute p_sql;
  reset role;
  return 'ok';
exception when others then
  return sqlstate || ': ' || sqlerrm;
end $$;

select is(pg_temp.call_as(r, 'select private.pgtap_probe()'),
          '42501: permission denied for schema private',
          r || ' cannot call a private function, even with EXECUTE')
from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(pg_temp.call_as(r, 'select * from private.pgtap_probe_t'),
          '42501: permission denied for schema private',
          r || ' cannot read a private table, even with SELECT')
from unnest(array['anon', 'authenticated', 'service_role']) r;

-- The owner (what SECURITY DEFINER callers run as) still can.
select is(private.pgtap_probe(), 1, 'postgres can call a private helper');

-- And through a SECURITY DEFINER caller, an API role can use the helper.
create function public.pgtap_probe_caller() returns int
language sql security definer set search_path = '' as $$ select private.pgtap_probe() $$;
grant execute on function public.pgtap_probe_caller() to authenticated;
select is(pg_temp.call_as('authenticated', 'select public.pgtap_probe_caller()'), 'ok',
          'a SECURITY DEFINER caller reaches a private helper for authenticated');
select is(current_user::text, 'postgres', 'call_as leaves the role as it found it');

select * from finish();
rollback;
