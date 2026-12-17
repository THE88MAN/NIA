-- Tests de 024 (salons vocaux : live_streams.kind, live_room_members, garde,
-- RLS). Postgres LOCAL jetable uniquement (run_local.sh). Chaque groupe tourne
-- dans une transaction annulée.
\set ON_ERROR_STOP 1

-- Crée un live (inséré par l'app, donc « scheduled ») et renvoie son id.
create or replace function nia_test.mk_live(p_owner uuid, p_kind text default 'audio',
  p_visibility text default 'public')
returns uuid language plpgsql as $$
declare r jsonb; v uuid; t text := 'Salon ' || left(gen_random_uuid()::text, 8);
begin
  r := nia_test.dml_as('authenticated', p_owner, format(
    'insert into public.live_streams (user_id, title, kind, visibility) values (%L, %L, %L, %L)',
    p_owner, t, p_kind, p_visibility));
  if not (r->>'ok')::boolean then
    raise exception 'not ok - mk_live : %', r->>'message';
  end if;
  select id into v from public.live_streams where user_id = p_owner and title = t;
  return v;
end $$;

-- Ajoute p_user comme membre de p_live (comme l'app) ; renvoie le résultat dml_as.
create or replace function nia_test.join_room(p_user uuid, p_live uuid, p_role text default 'listener')
returns jsonb language sql as $$
  select nia_test.dml_as('authenticated', p_user, format(
    'insert into public.live_room_members (live_id, user_id, role) values (%L, %L, %L)', p_live, p_user, p_role));
$$;

create or replace function nia_test.member(p_live uuid, p_user uuid)
returns public.live_room_members language sql as $$
  select * from public.live_room_members where live_id = p_live and user_id = p_user;
$$;

-- ===========================================================================
-- K1. live_streams.kind
-- ===========================================================================
begin;
do $$
declare a uuid := nia_test.mk_user('k_a'); l uuid; v uuid; r jsonb;
begin
  r := nia_test.dml_as('authenticated', a, format(
    'insert into public.live_streams (user_id, title) values (%L, ''Direct'')', a));
  perform nia_test.eq(r->>'ok', 'true', 'K1 insertion sans kind acceptée');
  v := (select id from public.live_streams where user_id = a);
  perform nia_test.eq((select kind from public.live_streams where id = v), 'video', 'K1 kind = video par défaut');
  l := nia_test.mk_live(a, 'audio');
  perform nia_test.eq((select kind from public.live_streams where id = l), 'audio', 'K1 kind = audio accepté');
  r := nia_test.dml_as('authenticated', a, format(
    'insert into public.live_streams (user_id, title, kind) values (%L, ''x'', ''radio'')', a));
  perform nia_test.eq(r->>'sqlstate', '23514', 'K1 kind inconnu refusé (check)');
  r := nia_test.dml_as('authenticated', a, format('update public.live_streams set kind = ''video'' where id = %L', l));
  perform nia_test.eq(r->>'sqlstate', '42501', 'K1 kind non modifiable par l''app');
  perform nia_test.eq(r->>'message', 'live_kind_read_only', 'K1 message live_kind_read_only');
  r := nia_test.dml_as('authenticated', a, format('update public.live_streams set title = ''Nouveau'' where id = %L', l));
  perform nia_test.eq(r->>'n', '1', 'K1 le titre reste modifiable');
  r := nia_test.dml_as('authenticated', a, format('update public.live_streams set status = ''ended'' where id = %L', l));
  perform nia_test.eq(r->>'n', '1', 'K1 la fin par l''hôte fonctionne toujours (019)');
  perform nia_test.ok('K1 live_streams.kind');
end $$;
rollback;

-- ===========================================================================
-- K2. Entrée dans un salon
-- ===========================================================================
begin;
do $$
declare h uuid := nia_test.mk_user('k2_h'); u uuid := nia_test.mk_user('k2_u'); o uuid := nia_test.mk_user('k2_o');
        l uuid; vl uuid; el uuid; r jsonb; m public.live_room_members;
begin
  l := nia_test.mk_live(h, 'audio');
  r := nia_test.join_room(h, l, 'listener');
  perform nia_test.eq(r->>'ok', 'true', 'K2 l''hôte rejoint son salon');
  perform nia_test.eq((nia_test.member(l, h)).role, 'host', 'K2 le créateur est forcé en host');
  perform nia_test.eq((nia_test.member(l, h)).approved_at is not null, true, 'K2 host accepté d''office');
  r := nia_test.join_room(u, l, 'speaker');
  perform nia_test.eq(r->>'ok', 'true', 'K2 un auditeur rejoint');
  m := nia_test.member(l, u);
  perform nia_test.eq(m.role, 'listener', 'K2 rôle forcé en listener (pas d''auto-promotion)');
  perform nia_test.eq(m.approved_at is null and m.muted_at is null, true, 'K2 ni accord ni micro coupé');
  r := nia_test.join_room(u, l, 'host');
  perform nia_test.eq(r->>'sqlstate', '23505', 'K2 une seule ligne par membre');
  r := nia_test.dml_as('authenticated', u, format(
    'insert into public.live_room_members (live_id, user_id) values (%L, %L)', l, o));
  perform nia_test.eq(r->>'sqlstate', '42501', 'K2 on n''ajoute personne d''autre');
  vl := nia_test.mk_live(o, 'video');
  r := nia_test.join_room(u, vl);
  perform nia_test.eq(r->>'message', 'live_room_not_audio', 'K2 pas de membres dans un live vidéo');
  el := nia_test.mk_live(o, 'audio');
  perform nia_test.dml_as('authenticated', o, format('update public.live_streams set status = ''ended'' where id = %L', el));
  r := nia_test.join_room(u, el);
  perform nia_test.eq(r->>'message', 'live_room_finished', 'K2 salon terminé : entrée refusée');
  r := nia_test.dml_as('anon', null, format(
    'insert into public.live_room_members (live_id, user_id) values (%L, %L)', l, u));
  perform nia_test.eq(r->>'sqlstate', '42501', 'K2 anon : aucun droit');
  perform nia_test.ok('K2 entrée dans un salon');
end $$;
rollback;

-- ===========================================================================
-- K3. Visibilité (RLS de live_streams réutilisée)
-- ===========================================================================
begin;
do $$
declare h uuid := nia_test.mk_user('k3_h'); u uuid := nia_test.mk_user('k3_u');
        f uuid := nia_test.mk_user('k3_f'); s uuid := nia_test.mk_user('k3_s'); b uuid := nia_test.mk_user('k3_b');
        lp uuid; lf uuid; r jsonb;
begin
  lp := nia_test.mk_live(h, 'audio', 'public');
  perform nia_test.join_room(h, lp);
  perform nia_test.join_room(u, lp);
  perform nia_test.eq(nia_test.seen('authenticated', s, format('select 1 from public.live_room_members where live_id = %L', lp)),
                      2, 'K3 un inconnu voit les membres d''un salon public');
  r := nia_test.exec_as('anon', null, format('select 1 from public.live_room_members where live_id = %L', lp));
  perform nia_test.eq(r->>'sqlstate', '42501', 'K3 anon ne lit rien (aucun droit)');
  insert into public.blocks (blocker_id, blocked_id) values (h, b);
  perform nia_test.eq(nia_test.seen('authenticated', b, format('select 1 from public.live_room_members where live_id = %L', lp)),
                      0, 'K3 un compte bloqué par l''hôte ne voit pas les membres');
  r := nia_test.join_room(b, lp);
  perform nia_test.eq(r->>'sqlstate', '42501', 'K3 un compte bloqué ne rejoint pas');
  lf := nia_test.mk_live(h, 'audio', 'followers');
  perform nia_test.join_room(h, lf);
  insert into public.follows (follower_id, following_id) values (f, h);
  r := nia_test.join_room(s, lf);
  perform nia_test.eq(r->>'sqlstate', '42501', 'K3 salon « Abonnés » : un non-abonné ne rejoint pas');
  r := nia_test.join_room(f, lf);
  perform nia_test.eq(r->>'ok', 'true', 'K3 salon « Abonnés » : un abonné rejoint');
  perform nia_test.eq(nia_test.seen('authenticated', s, format('select 1 from public.live_room_members where live_id = %L', lf)),
                      0, 'K3 salon « Abonnés » : un non-abonné ne voit pas les membres');
  perform nia_test.ok('K3 visibilité');
end $$;
rollback;

-- ===========================================================================
-- K4. Main levée, pas d'auto-promotion
-- ===========================================================================
begin;
do $$
declare h uuid := nia_test.mk_user('k4_h'); u uuid := nia_test.mk_user('k4_u'); o uuid := nia_test.mk_user('k4_o');
        l uuid; r jsonb; t timestamptz;
begin
  l := nia_test.mk_live(h, 'audio');
  perform nia_test.join_room(h, l);
  perform nia_test.join_room(u, l);
  perform nia_test.join_room(o, l);
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set hand_raised_at = ''2000-01-01'' where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'n', '1', 'K4 l''auditeur lève la main');
  t := (nia_test.member(l, u)).hand_raised_at;
  perform nia_test.eq(t > now() - interval '1 minute', true, 'K4 heure de la main posée par le serveur');
  r := nia_test.dml_as('authenticated', o, format(
    'update public.live_room_members set hand_raised_at = null where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'n', '0', 'K4 un autre membre ne touche pas la main (RLS)');
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set role = ''speaker'' where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'message', 'live_room_host_only', 'K4 pas d''auto-promotion');
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set approved_at = now() where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'sqlstate', '42501', 'K4 pas d''auto-accord');
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set live_id = %L where live_id = %L and user_id = %L', nia_test.mk_live(o, 'audio'), l, u));
  perform nia_test.eq(r->>'message', 'live_room_member_read_only', 'K4 live_id non modifiable');
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set hand_raised_at = null where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq((nia_test.member(l, u)).hand_raised_at is null, true, 'K4 l''auditeur baisse la main');
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set role = ''listener'' where live_id = %L and user_id = %L', l, h));
  perform nia_test.eq(r->>'n', '0', 'K4 la ligne de l''hôte est intouchable');
  perform nia_test.ok('K4 main levée, pas d''auto-promotion');
end $$;
rollback;

-- ===========================================================================
-- K5. L'hôte : accepter, couper / rendre le micro, retirer
-- ===========================================================================
begin;
do $$
declare h uuid := nia_test.mk_user('k5_h'); u uuid := nia_test.mk_user('k5_u'); l uuid; r jsonb; m public.live_room_members;
begin
  l := nia_test.mk_live(h, 'audio');
  perform nia_test.join_room(h, l);
  perform nia_test.join_room(u, l);
  perform nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set hand_raised_at = now() where live_id = %L and user_id = %L', l, u));
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set role = ''speaker'' where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'n', '1', 'K5 l''hôte accepte');
  m := nia_test.member(l, u);
  perform nia_test.eq(m.role || '/' || (m.approved_at is not null)::text || '/' || (m.hand_raised_at is null)::text
                      || '/' || (m.muted_at is null)::text, 'speaker/true/true/true', 'K5 intervenant accepté, main baissée');
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set muted_at = now() where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq((nia_test.member(l, u)).muted_at is not null, true, 'K5 l''hôte coupe le micro');
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set muted_at = null where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'message', 'live_room_host_only', 'K5 l''intervenant ne se rend pas le micro');
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set muted_at = null where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq((nia_test.member(l, u)).muted_at is null, true, 'K5 l''hôte rend le micro');
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set role = ''host'' where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'message', 'live_room_role_forbidden', 'K5 jamais de second hôte');
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set role = ''listener'' where live_id = %L and user_id = %L', l, u));
  m := nia_test.member(l, u);
  perform nia_test.eq(m.role || '/' || (m.approved_at is null)::text, 'listener/true', 'K5 l''hôte retire de la scène');
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set role = ''listener'' where live_id = %L and user_id = %L', l, h));
  perform nia_test.eq(r->>'message', 'live_room_host_fixed', 'K5 l''hôte reste hôte');
  r := nia_test.dml_as('authenticated', h, format(
    'delete from public.live_room_members where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'n', '1', 'K5 l''hôte retire du salon');
  r := nia_test.dml_as('authenticated', h, format(
    'delete from public.live_room_members where live_id = %L and user_id = %L', l, h));
  perform nia_test.eq(r->>'n', '0', 'K5 la ligne hôte ne se supprime pas');
  perform nia_test.ok('K5 hôte : accepter, couper, rendre, retirer');
end $$;
rollback;

-- ===========================================================================
-- K6. L'intervenant quitte la scène ou le salon ; scène limitée à 8
-- ===========================================================================
begin;
do $$
declare h uuid := nia_test.mk_user('k6_h'); u uuid := nia_test.mk_user('k6_u'); l uuid; r jsonb; x uuid; i int;
begin
  l := nia_test.mk_live(h, 'audio');
  perform nia_test.join_room(h, l);
  perform nia_test.join_room(u, l);
  perform nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set role = ''speaker'' where live_id = %L and user_id = %L', l, u));
  r := nia_test.dml_as('authenticated', u, format(
    'update public.live_room_members set role = ''listener'' where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq((nia_test.member(l, u)).role, 'listener', 'K6 l''intervenant quitte la scène');
  r := nia_test.dml_as('authenticated', u, format(
    'delete from public.live_room_members where live_id = %L and user_id = %L', l, u));
  perform nia_test.eq(r->>'n', '1', 'K6 le membre quitte le salon');
  for i in 1..8 loop
    x := nia_test.mk_user('k6_s' || i);
    perform nia_test.join_room(x, l);
    r := nia_test.dml_as('authenticated', h, format(
      'update public.live_room_members set role = ''speaker'' where live_id = %L and user_id = %L', l, x));
    perform nia_test.eq(r->>'n', '1', 'K6 intervenant ' || i || ' accepté');
  end loop;
  x := nia_test.mk_user('k6_s9');
  perform nia_test.join_room(x, l);
  r := nia_test.dml_as('authenticated', h, format(
    'update public.live_room_members set role = ''speaker'' where live_id = %L and user_id = %L', l, x));
  perform nia_test.eq(r->>'message', 'live_room_stage_full', 'K6 9e intervenant refusé');
  perform nia_test.ok('K6 quitter, scène limitée à 8');
end $$;
rollback;

-- ===========================================================================
-- K7. Serveur, cascade, idempotence
-- ===========================================================================
begin;
do $$
declare h uuid := nia_test.mk_user('k7_h'); u uuid := nia_test.mk_user('k7_u'); l uuid; r jsonb;
begin
  l := nia_test.mk_live(h, 'audio');
  perform nia_test.join_room(h, l);
  perform nia_test.join_room(u, l);
  r := nia_test.exec_as('service_role', null, format(
    'select count(*)::int as n from public.live_room_members where live_id = %L', l));
  perform nia_test.eq(r->'rows'->0->>'n', '2', 'K7 service_role lit les membres');
  delete from public.live_streams where id = l;
  perform nia_test.eq(nia_test.n(format('select 1 from public.live_room_members where live_id = %L', l)), 0::bigint,
                      'K7 supprimer le live supprime ses membres');
  perform nia_test.ok('K7 serveur et cascade');
end $$;
rollback;
