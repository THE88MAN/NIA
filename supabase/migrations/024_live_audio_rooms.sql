-- NIA — 024 : salons vocaux (audio seul, LiveKit).
--
-- Validée par le fondateur le 16/12/2026 (colonne « kind » + table
-- live_room_members). À exécuter APRÈS 023 (SQL Editor Supabase), et
-- seulement après la fusion de la PR. Idempotente : rejouable deux fois sans
-- effet (vérifié sur un Postgres local jetable, voir
-- supabase/tests/024_live_audio_rooms.test.sql). Aucune donnée existante
-- modifiée : les lives existants deviennent kind = 'video' (valeur par défaut).
--
-- Contenu :
--   1. live_streams.kind : 'video' | 'audio' (défaut 'video'), fixé à la
--      création (non modifiable ensuite par l'app).
--   2. live_room_members : membres d'un salon vocal (hôte, intervenants,
--      auditeurs, mains levées, micro coupé par l'hôte).
--   3. Garde (trigger) : ce que l'app peut écrire, colonne par colonne.
--      - auditeur : s'ajoute lui-même en « listener », lève / baisse sa main,
--        quitte la scène ou le salon ;
--      - hôte (créateur du live) : accepte (speaker), coupe / rend le micro,
--        retire de la scène (listener), retire du salon (delete).
--      Personne d'autre ne change un rôle ; personne ne se promeut lui-même.
--   4. RLS : on voit les membres des lives que l'on voit (RLS de
--      live_streams réutilisée : public / abonnés / blocage / modération).
--
-- Le jeton LiveKit « speaker » (micro seul) est délivré par live-token
-- uniquement si role = 'speaker', approved_at non nul et muted_at nul.
-- Rollback : en bas du fichier (commenté).

-- ===========================================================================
-- 1. live_streams.kind
-- ===========================================================================
alter table public.live_streams add column if not exists kind text not null default 'video';

alter table public.live_streams drop constraint if exists live_streams_kind_check;
alter table public.live_streams add constraint live_streams_kind_check
  check (kind in ('video', 'audio'));

comment on column public.live_streams.kind is
  'video (caméra + micro) | audio (salon vocal, micro seul). Fixé à la création.';

create or replace function public.nia_live_streams_kind_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'authenticated' or pg_catalog.pg_trigger_depth() > 1 then
    return new;
  end if;
  if new.kind is distinct from old.kind then
    raise exception 'live_kind_read_only' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.nia_live_streams_kind_guard() from public, anon, authenticated;

drop trigger if exists live_streams_12_kind_guard on public.live_streams;
create trigger live_streams_12_kind_guard
  before update on public.live_streams
  for each row execute function public.nia_live_streams_kind_guard();

-- ===========================================================================
-- 2. live_room_members
-- ===========================================================================
create table if not exists public.live_room_members (
  id uuid primary key default gen_random_uuid(),
  live_id uuid not null references public.live_streams (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'listener',
  hand_raised_at timestamptz,
  approved_at timestamptz,
  muted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.live_room_members drop constraint if exists live_room_members_role_check;
alter table public.live_room_members add constraint live_room_members_role_check
  check (role in ('host', 'speaker', 'listener'));

alter table public.live_room_members drop constraint if exists live_room_members_live_user_key;
alter table public.live_room_members add constraint live_room_members_live_user_key
  unique (live_id, user_id);

-- Un intervenant est toujours accepté ; un auditeur n'a ni accord ni micro coupé.
alter table public.live_room_members drop constraint if exists live_room_members_state_check;
alter table public.live_room_members add constraint live_room_members_state_check
  check ((role = 'listener' and approved_at is null and muted_at is null)
         or (role in ('host', 'speaker') and approved_at is not null));

create index if not exists live_room_members_user_id_idx on public.live_room_members (user_id);
create index if not exists live_room_members_hands_idx
  on public.live_room_members (live_id, hand_raised_at)
  where hand_raised_at is not null;

comment on table public.live_room_members is
  'Membres des salons vocaux (live_streams.kind = audio) : hôte, intervenants, auditeurs.';
comment on column public.live_room_members.hand_raised_at is
  'Demande de prise de parole (auditeur) ; null = main baissée.';
comment on column public.live_room_members.approved_at is
  'Accord de l''hôte (intervenant). Requis par live-token pour le micro.';
comment on column public.live_room_members.muted_at is
  'Micro coupé par l''hôte ; null = micro autorisé. live-token refuse le micro sinon.';

-- ===========================================================================
-- 3. Garde des écritures de l'app (rôle authenticated)
-- ===========================================================================
-- security definer : lit le créateur / le type / le statut du live sans
-- dépendre de la RLS (la visibilité est contrôlée par la policy d'insertion).
create or replace function public.nia_live_room_members_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_kind text;
  v_status text;
  v_is_host boolean;
  v_speakers integer;
begin
  -- Serveur (service_role, SQL Editor), cascades : pas de contrôle.
  if coalesce(auth.role(), '') <> 'authenticated' or pg_catalog.pg_trigger_depth() > 1 then
    if tg_op = 'UPDATE' then new.updated_at := pg_catalog.now(); end if;
    return new;
  end if;
  if v_uid is null then
    raise exception 'live_room_auth_required' using errcode = '42501';
  end if;

  select l.user_id, l.kind, l.status into v_owner, v_kind, v_status
    from public.live_streams l where l.id = new.live_id;
  if v_owner is null then
    raise exception 'live_room_not_found' using errcode = '42501';
  end if;
  v_is_host := v_owner = v_uid;

  if tg_op = 'INSERT' then
    if v_kind <> 'audio' then
      raise exception 'live_room_not_audio' using errcode = '42501';
    end if;
    if v_status not in ('scheduled', 'live') then
      raise exception 'live_room_finished' using errcode = '42501';
    end if;
    if new.user_id is distinct from v_uid then
      raise exception 'live_room_self_only' using errcode = '42501';
    end if;
    new.created_at := pg_catalog.now();
    new.updated_at := pg_catalog.now();
    new.muted_at := null;
    if v_is_host then
      new.role := 'host';
      new.approved_at := pg_catalog.now();
      new.hand_raised_at := null;
    else
      new.role := 'listener';
      new.approved_at := null;
      new.hand_raised_at := case when new.hand_raised_at is null then null else pg_catalog.now() end;
    end if;
    return new;
  end if;

  -- UPDATE
  if new.live_id is distinct from old.live_id or new.user_id is distinct from old.user_id
     or new.created_at is distinct from old.created_at then
    raise exception 'live_room_member_read_only' using errcode = '42501';
  end if;
  new.updated_at := pg_catalog.now();

  if old.role = 'host' then
    -- La ligne de l'hôte ne change pas de rôle.
    if new.role <> 'host' or new.approved_at is distinct from old.approved_at then
      raise exception 'live_room_host_fixed' using errcode = '42501';
    end if;
    new.hand_raised_at := null;
    return new;
  end if;

  if v_is_host then
    -- Hôte : accepter, couper / rendre le micro, retirer de la scène,
    -- baisser une main. Jamais de second hôte.
    if new.role = 'host' then
      raise exception 'live_room_role_forbidden' using errcode = '42501';
    end if;
    if new.role = 'speaker' then
      if old.role <> 'speaker' then
        if v_status not in ('scheduled', 'live') then
          raise exception 'live_room_finished' using errcode = '42501';
        end if;
        select count(*) into v_speakers from public.live_room_members m
          where m.live_id = new.live_id and m.role = 'speaker';
        if v_speakers >= 8 then
          raise exception 'live_room_stage_full' using errcode = '42501';
        end if;
        new.approved_at := pg_catalog.now();
        new.muted_at := null;
      else
        new.approved_at := old.approved_at;
        new.muted_at := case
          when new.muted_at is null then null
          when old.muted_at is not null then old.muted_at
          else pg_catalog.now() end;
      end if;
      new.hand_raised_at := null;
    else
      new.approved_at := null;
      new.muted_at := null;
      if new.hand_raised_at is not null then new.hand_raised_at := old.hand_raised_at; end if;
    end if;
    return new;
  end if;

  if new.user_id <> v_uid then
    -- Défense en profondeur (la policy le refuse déjà).
    raise exception 'live_room_host_only' using errcode = '42501';
  end if;

  -- Membre lui-même : lever / baisser la main, quitter la scène.
  if new.approved_at is distinct from old.approved_at and new.role = old.role then
    raise exception 'live_room_host_only' using errcode = '42501';
  end if;
  if new.muted_at is distinct from old.muted_at and new.role = old.role then
    raise exception 'live_room_host_only' using errcode = '42501';
  end if;
  if new.role <> old.role then
    if not (old.role = 'speaker' and new.role = 'listener') then
      raise exception 'live_room_host_only' using errcode = '42501';
    end if;
    new.approved_at := null;
    new.muted_at := null;
    new.hand_raised_at := null;
    return new;
  end if;
  if old.role = 'listener' then
    if new.hand_raised_at is not null and old.hand_raised_at is null then
      if v_status not in ('scheduled', 'live') then
        raise exception 'live_room_finished' using errcode = '42501';
      end if;
      new.hand_raised_at := pg_catalog.now();
    elsif new.hand_raised_at is not null then
      new.hand_raised_at := old.hand_raised_at;
    end if;
  else
    new.hand_raised_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.nia_live_room_members_guard() from public, anon, authenticated;

drop trigger if exists live_room_members_10_guard on public.live_room_members;
create trigger live_room_members_10_guard
  before insert or update on public.live_room_members
  for each row execute function public.nia_live_room_members_guard();

-- ===========================================================================
-- 4. RLS et droits
-- ===========================================================================
alter table public.live_room_members enable row level security;

revoke all on table public.live_room_members from anon;
revoke all on table public.live_room_members from authenticated;
grant select, insert, update, delete on table public.live_room_members to authenticated;
grant all on table public.live_room_members to service_role;

-- Lecture : ses propres lignes, et les membres des lives visibles (la
-- sous-requête passe par la RLS de live_streams : 017 / 019 / 020).
drop policy if exists "live_room_members_select_visible" on public.live_room_members;
create policy "live_room_members_select_visible"
  on public.live_room_members for select
  to authenticated
  using (
    auth.uid() = user_id
    or exists (select 1 from public.live_streams l where l.id = live_id)
  );

-- Insertion : soi-même uniquement, dans un live visible (le trigger force le
-- rôle : host pour le créateur, listener pour les autres).
drop policy if exists "live_room_members_insert_self" on public.live_room_members;
create policy "live_room_members_insert_self"
  on public.live_room_members for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.live_streams l where l.id = live_id)
  );

-- Mise à jour : sa propre ligne (main, quitter la scène) ou, pour l'hôte,
-- toutes les lignes de son live (le trigger contrôle chaque colonne).
drop policy if exists "live_room_members_update_self_or_host" on public.live_room_members;
create policy "live_room_members_update_self_or_host"
  on public.live_room_members for update
  to authenticated
  using (
    auth.uid() = user_id
    or exists (select 1 from public.live_streams l where l.id = live_id and l.user_id = auth.uid())
  )
  with check (
    auth.uid() = user_id
    or exists (select 1 from public.live_streams l where l.id = live_id and l.user_id = auth.uid())
  );

-- Suppression : quitter le salon, ou l'hôte retire quelqu'un (pas sa propre
-- ligne d'hôte, qui disparaît avec le live).
drop policy if exists "live_room_members_delete_self_or_host" on public.live_room_members;
create policy "live_room_members_delete_self_or_host"
  on public.live_room_members for delete
  to authenticated
  using (
    (auth.uid() = user_id and role <> 'host')
    or (role <> 'host'
        and exists (select 1 from public.live_streams l where l.id = live_id and l.user_id = auth.uid()))
  );

-- ===========================================================================
-- Rollback (à exécuter à la main si nécessaire, dans cet ordre)
-- ===========================================================================
-- drop table if exists public.live_room_members;
-- drop function if exists public.nia_live_room_members_guard();
-- drop trigger if exists live_streams_12_kind_guard on public.live_streams;
-- drop function if exists public.nia_live_streams_kind_guard();
-- alter table public.live_streams drop constraint if exists live_streams_kind_check;
-- alter table public.live_streams drop column if exists kind;
