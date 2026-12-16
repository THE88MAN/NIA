-- Vérification APRÈS application de 024 (lecture seule : à coller dans le
-- SQL Editor de Supabase). Chaque ligne doit afficher ok = true.
-- Catalogue + comptages agrégés uniquement (aucune donnée personnelle affichée).
with checks(name, ok) as (
  values
  ('live_streams.kind : text, NOT NULL, défaut video',
    (select count(*) = 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'live_streams' and column_name = 'kind'
        and data_type = 'text' and is_nullable = 'NO' and column_default like '''video''%')),
  ('live_streams.kind : contrainte video | audio validée',
    (select count(*) = 1 from pg_constraint
      where conrelid = 'public.live_streams'::regclass and conname = 'live_streams_kind_check' and convalidated)),
  ('lives existants : tous en video ou audio',
    (select count(*) = 0 from public.live_streams where kind not in ('video', 'audio'))),
  ('trigger live_streams_12_kind_guard : BEFORE UPDATE',
    (select count(*) = 1 from pg_trigger
      where tgrelid = 'public.live_streams'::regclass and tgname = 'live_streams_12_kind_guard'
        and not tgisinternal and tgenabled = 'O')),
  ('triggers de live_streams de 017 / 018 / 019 / 020 toujours en place',
    (select count(*) = 4 from pg_trigger
      where tgrelid = 'public.live_streams'::regclass and not tgisinternal
        and tgname in ('live_streams_05_mod_guard', 'live_streams_10_lifecycle_guard', 'live_streams_15_mature_guard', 'live_streams_30_keyword_filter'))),
  ('live_room_members : table, RLS active',
    (select relrowsecurity from pg_class where oid = to_regclass('public.live_room_members'))),
  ('live_room_members : contraintes rôle, état, unicité (live, membre)',
    (select count(*) = 3 from pg_constraint
      where conrelid = 'public.live_room_members'::regclass
        and conname in ('live_room_members_role_check', 'live_room_members_state_check', 'live_room_members_live_user_key'))),
  ('live_room_members : 4 policies (select, insert, update, delete)',
    (select count(*) = 4 from pg_policies
      where schemaname = 'public' and tablename = 'live_room_members')),
  ('live_room_members : aucun droit pour anon',
    (select not has_table_privilege('anon', 'public.live_room_members', 'select,insert,update,delete'))),
  ('live_room_members : droits authenticated (RLS + trigger)',
    (select has_table_privilege('authenticated', 'public.live_room_members', 'select,insert,update,delete'))),
  ('trigger live_room_members_10_guard : BEFORE INSERT OR UPDATE',
    (select count(*) = 1 from pg_trigger
      where tgrelid = 'public.live_room_members'::regclass and tgname = 'live_room_members_10_guard'
        and not tgisinternal and tgenabled = 'O'
        and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE ON public.live_room_members FOR EACH ROW%')),
  ('fonctions de garde : search_path vide, non exécutables par l''app',
    (select count(*) = 2 from pg_proc p
      where p.oid in (to_regprocedure('public.nia_live_streams_kind_guard()'),
                      to_regprocedure('public.nia_live_room_members_guard()'))
        and p.proconfig @> array['search_path=""']
        and not has_function_privilege('anon', p.oid, 'execute')
        and not has_function_privilege('authenticated', p.oid, 'execute'))),
  ('garde des membres : pas d''auto-promotion, scène limitée',
    (select p.prosrc like '%live_room_host_only%' and p.prosrc like '%live_room_stage_full%'
       from pg_proc p where p.oid = to_regprocedure('public.nia_live_room_members_guard()')))
)
select name, ok from checks;
