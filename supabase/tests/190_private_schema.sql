-- #52 / H19: the private schema is out of the API's reach.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

select has_schema('private');

-- No API role can even look up names in it.
select ok(not has_schema_privilege(r, 'private', 'usage'), r || ' has no USAGE on private')
from unnest(array['anon', 'authenticated', 'service_role']) r;
select ok(not has_schema_privilege(r, 'private', 'create'), r || ' has no CREATE on private')
from unnest(array['anon', 'authenticated', 'service_role']) r;

-- A new function or table there can't be reached by an API role: calls
-- and reads fail on the schema (no USAGE), whatever the object's grants.
create function private.pgtap_probe() returns int language sql as $$ select 1 $$;
create table private.pgtap_probe_t (id int);

create function pg_temp.call_as(p_role text, p_sql text) returns text
language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  execute p_sql;
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate;
end $$;

select is(pg_temp.call_as(r, 'select private.pgtap_probe()'), '42501',
          r || ' cannot call a private function')
from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(pg_temp.call_as(r, 'select * from private.pgtap_probe_t'), '42501',
          r || ' cannot read a private table')
from unnest(array['anon', 'authenticated', 'service_role']) r;
select ok(not has_table_privilege(r, 'private.pgtap_probe_t', 'select'),
          r || ' has no grant on a new private table')
from unnest(array['anon', 'authenticated', 'service_role']) r;

-- The owner (what SECURITY DEFINER callers run as) still can.
select is(private.pgtap_probe(), 1, 'postgres can call a private helper');

select * from finish();
rollback;
