begin;

alter table ats_private.memberships add column is_admin boolean not null default false;

create table ats_private.visits (
  workspace text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (workspace, user_id)
);

create table ats_private.audit (
  id bigint generated always as identity primary key,
  workspace text not null,
  user_id uuid not null,
  event text not null,
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);

create index ats_audit_workspace_time on ats_private.audit (workspace, occurred_at desc);
alter table ats_private.visits enable row level security;
alter table ats_private.audit enable row level security;
revoke all on all tables in schema ats_private from public, anon, authenticated;

create function ats_private.log_event(p_workspace text, p_user uuid, p_event text, p_details jsonb)
returns void language sql set search_path = '' as $$
  delete from ats_private.audit where workspace = p_workspace and occurred_at < now() - interval '7 days';
  insert into ats_private.audit (workspace, user_id, event, details)
  values (p_workspace, p_user, p_event, p_details);
$$;

create function public.ats_register_session(p_workspace text)
returns table (may_read boolean, may_write boolean, is_admin boolean)
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or p_workspace is distinct from 'monitoreo' then
    raise exception 'Inicio de sesión requerido.' using errcode = '42501';
  end if;
  insert into ats_private.visits (workspace, user_id) values (p_workspace, actor)
  on conflict (workspace, user_id) do update set last_seen = now();
  perform ats_private.log_event(p_workspace, actor, 'ingreso', '{}'::jsonb);
  return query select m.user_id is not null, coalesce(m.may_write, false), coalesce(m.is_admin, false)
  from (select 1) seed left join ats_private.memberships m
    on m.workspace = p_workspace and m.user_id = actor;
end
$$;

create function public.ats_tracking_access(p_workspace text)
returns table (may_read boolean, may_write boolean, is_admin boolean)
language sql stable security definer set search_path = '' as $$
  select m.user_id is not null, coalesce(m.may_write, false), coalesce(m.is_admin, false)
  from (select 1) seed left join ats_private.memberships m
    on m.workspace = p_workspace and m.user_id = auth.uid();
$$;

create function ats_private.require_admin(p_workspace text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from ats_private.memberships m where m.workspace = p_workspace
    and m.user_id = auth.uid() and m.is_admin) then
    raise exception 'Permiso de administrador requerido.' using errcode = '42501';
  end if;
end
$$;

create function public.ats_admin_users(p_workspace text)
returns table (user_id uuid, email text, first_seen timestamptz, last_seen timestamptz, access text)
language plpgsql security definer set search_path = '' as $$
begin
  perform ats_private.require_admin(p_workspace);
  return query
  select u.id, u.email::text, v.first_seen, v.last_seen,
    case when m.is_admin then 'admin' when m.may_write then 'operador'
         when m.user_id is not null then 'lectura' else 'pendiente' end
  from ats_private.visits v
  join auth.users u on u.id = v.user_id
  left join ats_private.memberships m using (workspace, user_id)
  where v.workspace = p_workspace
  order by v.last_seen desc;
end
$$;

create function public.ats_admin_change_access(p_workspace text, p_user uuid, p_access text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform ats_private.require_admin(p_workspace);
  if p_access not in ('lectura', 'operador', 'pendiente')
    or not exists (select 1 from ats_private.visits v where v.workspace = p_workspace and v.user_id = p_user)
    or exists (select 1 from ats_private.memberships m where m.workspace = p_workspace and m.user_id = p_user and m.is_admin) then
    raise exception 'Cambio de acceso inválido.' using errcode = '22023';
  end if;
  if p_access = 'pendiente' then
    delete from ats_private.memberships where workspace = p_workspace and user_id = p_user;
  else
    insert into ats_private.memberships (workspace, user_id, may_write)
    values (p_workspace, p_user, p_access = 'operador')
    on conflict (workspace, user_id) do update set may_write = excluded.may_write;
  end if;
  perform ats_private.log_event(p_workspace, auth.uid(), 'acceso', jsonb_build_object('usuario', p_user, 'acceso', p_access));
end
$$;

create function public.ats_admin_audit(p_workspace text)
returns table (actor text, event text, details jsonb, occurred_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  perform ats_private.require_admin(p_workspace);
  return query
  select coalesce(u.email::text, 'Usuario eliminado'), a.event, a.details, a.occurred_at
  from ats_private.audit a left join auth.users u on u.id = a.user_id
  where a.workspace = p_workspace and a.occurred_at >= now() - interval '7 days'
  order by a.occurred_at desc, a.id desc
  limit 100;
end
$$;

create function ats_private.audit_tracking_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  before_data jsonb := '{}'::jsonb;
  after_data jsonb := new.snapshot -> 'seguimiento';
  summary jsonb;
begin
  if tg_op = 'UPDATE' then before_data := old.snapshot -> 'seguimiento'; end if;
  with maps(name) as (values ('VP'), ('PTSA')),
  lists(name) as (values ('crews'), ('vehicles')),
  previous_jobs as (
    select m.name as map, l.name as kind, item ->> 'id' as id, item
    from maps m cross join lists l
    cross join lateral jsonb_array_elements(coalesce(before_data #> array[m.name,l.name],'[]'::jsonb)) item
  ),
  current_jobs as (
    select m.name as map, l.name as kind, item ->> 'id' as id, item
    from maps m cross join lists l
    cross join lateral jsonb_array_elements(coalesce(after_data #> array[m.name,l.name],'[]'::jsonb)) item
  ),
  changes as (
    select coalesce(c.map, p.map) as map, coalesce(c.kind, p.kind) as kind, coalesce(c.id, p.id) as id,
      coalesce(c.item,p.item) ->> 'ot' as permit,
      case when p.id is null then 'agregó' when c.id is null then 'retiró' else 'editó' end as action
    from previous_jobs p full join current_jobs c using (map, kind, id)
    where (p.item - array['x','y','dir','trackDistance','walkPhase','workTimer','workCountdown','_spritePhase','_spriteFrame'])
      is distinct from
      (c.item - array['x','y','dir','trackDistance','walkPhase','workTimer','workCountdown','_spritePhase','_spriteFrame'])
  )
  select coalesce(jsonb_agg(to_jsonb(change)), '[]'::jsonb) into summary
  from (select * from changes order by map,kind,id limit 50) change;
  perform ats_private.log_event(new.workspace, new.updated_by, 'seguimiento',
    jsonb_build_object('revision', new.revision, 'fichas', summary));
  return new;
end
$$;

create trigger ats_tracking_audit
after insert or update on ats_private.tracking
for each row execute function ats_private.audit_tracking_change();

revoke all on function public.ats_register_session(text), public.ats_tracking_access(text),
  public.ats_admin_users(text), public.ats_admin_change_access(text, uuid, text), public.ats_admin_audit(text)
  from public, anon, authenticated;
grant execute on function public.ats_register_session(text), public.ats_tracking_access(text),
  public.ats_admin_users(text), public.ats_admin_change_access(text, uuid, text), public.ats_admin_audit(text)
  to authenticated;

commit;
