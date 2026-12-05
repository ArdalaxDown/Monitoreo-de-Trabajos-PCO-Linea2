begin;

create schema if not exists ats_private;
revoke all on schema ats_private from public, anon, authenticated;

create table ats_private.memberships (
  workspace text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  may_write boolean not null default false,
  primary key (workspace, user_id)
);

create table ats_private.tracking (
  workspace text primary key,
  revision bigint not null check (revision > 0),
  snapshot jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);

alter table ats_private.memberships enable row level security;
alter table ats_private.tracking enable row level security;
revoke all on all tables in schema ats_private from public, anon, authenticated;

create function public.ats_read_tracking(p_workspace text)
returns table(revision bigint, snapshot jsonb, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from ats_private.memberships m
    where m.workspace = p_workspace and m.user_id = auth.uid()
  ) then
    raise exception 'Acceso denegado al seguimiento.' using errcode = '42501';
  end if;

  return query
  select t.revision, t.snapshot, t.updated_at
  from ats_private.tracking t
  where t.workspace = p_workspace;
end
$$;

create function public.ats_write_tracking(p_workspace text, p_revision bigint, p_snapshot jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  next_revision bigint;
  map_name text;
  map_state jsonb;
  current_maps jsonb := '{}'::jsonb;
begin
  if not exists (
    select 1 from ats_private.memberships m
    where m.workspace = p_workspace and m.user_id = actor and m.may_write
  ) then
    raise exception 'Permiso de edición requerido.' using errcode = '42501';
  end if;

  if p_revision is null or p_revision < 0
      or p_snapshot #>> '{formato}' is distinct from 'ats-seguimiento-v1'
      or jsonb_typeof(p_snapshot -> 'seguimiento') is distinct from 'object'
      or coalesce(jsonb_typeof(p_snapshot #> '{seguimiento,borradorSPCO}'), '') not in ('array', 'null') then
    raise exception 'El respaldo de seguimiento no es válido.' using errcode = '22023';
  end if;

  foreach map_name in array array['VP', 'PTSA'] loop
    map_state := p_snapshot #> array['seguimiento', map_name];
    if jsonb_typeof(map_state) is distinct from 'null' and (
      jsonb_typeof(map_state) is distinct from 'object'
      or jsonb_typeof(map_state -> 'crews') is distinct from 'array'
      or jsonb_typeof(map_state -> 'vehicles') is distinct from 'array'
    ) then
      raise exception 'Seguimiento de mapa inválido.' using errcode = '22023';
    end if;

    -- Los registros de salida, concluidos y borradores se quedan en el navegador
    -- que prepara el reporte. La base remota conserva solo el estado vigente.
    if jsonb_typeof(map_state) = 'object' then
      map_state := jsonb_strip_nulls(jsonb_build_object(
        'crews', map_state -> 'crews',
        'vehicles', map_state -> 'vehicles',
        'catenary', map_state -> 'catenary',
        'switchesState', map_state -> 'switchesState'
      ));
    end if;
    current_maps := jsonb_set(current_maps, array[map_name], map_state, true);
  end loop;

  p_snapshot := jsonb_build_object('formato', 'ats-seguimiento-v1', 'seguimiento',
    current_maps || jsonb_build_object('borradorSPCO', null));

  -- Una revisión obsoleta jamás reemplaza el trabajo guardado por otro puesto.
  if p_revision = 0 then
    insert into ats_private.tracking (workspace, revision, snapshot, updated_by)
    values (p_workspace, 1, p_snapshot, actor)
    on conflict (workspace) do nothing
    returning tracking.revision into next_revision;
  else
    update ats_private.tracking t
    set revision = t.revision + 1, snapshot = p_snapshot, updated_at = now(), updated_by = actor
    where t.workspace = p_workspace and t.revision = p_revision
    returning t.revision into next_revision;
  end if;

  if next_revision is null then
    raise exception 'El seguimiento cambió en otro puesto. Carga la última revisión.' using errcode = '40001';
  end if;
  return next_revision;
end
$$;

revoke all on function public.ats_read_tracking(text) from public, anon, authenticated;
revoke all on function public.ats_write_tracking(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.ats_read_tracking(text) to authenticated;
grant execute on function public.ats_write_tracking(text, bigint, jsonb) to authenticated;

commit;
