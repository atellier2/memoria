-- Tests des règles portées par la base (RLS, triggers, fonctions).
-- Exécuté par run.sh après toutes les migrations ; s'arrête à la première
-- assertion fausse. Comptes : A (propriétaire, membre), B (membre),
-- M (manager). Les fixtures de before_0008.sql créent A, B et une carte.

create schema tests;
grant usage on schema tests to anon, authenticated;

-- Se connecter comme un utilisateur (null = visiteur anonyme).
create procedure tests.login(uid uuid) language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false);
  execute format('set role %I', case when uid is null then 'anon' else 'authenticated' end);
end $$;

-- Revenir en administrateur (éditeur SQL : pas de JWT).
create procedure tests.admin() language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', '', false);
end $$;

create function tests.expect_error(stmt text, pattern text, label text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'ÉCHEC [%] : aucune erreur levée', label;
exception
  when raise_exception or insufficient_privilege or foreign_key_violation or check_violation then
    if sqlerrm like 'ÉCHEC [%' then raise; end if;
    if sqlerrm not ilike '%' || pattern || '%' then
      raise exception 'ÉCHEC [%] : erreur inattendue « % »', label, sqlerrm;
    end if;
end $$;

create function tests.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'ÉCHEC [%]', label; end if;
end $$;

-- Exécuter une écriture et renvoyer le nombre de lignes touchées.
create function tests.rows(stmt text) returns int language plpgsql as $$
declare n int;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on all functions in schema tests to anon, authenticated;
grant execute on all procedures in schema tests to anon, authenticated;

\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''
\set M '''00000000-0000-0000-0000-00000000000c'''
\set H '''aaaaaaaa-0000-0000-0000-000000000001'''
\set PUB '''bbbbbbbb-0000-0000-0000-000000000001'''
\set PRIV '''bbbbbbbb-0000-0000-0000-000000000002'''
\set UNL '''bbbbbbbb-0000-0000-0000-000000000003'''

insert into auth.users values (:M);
update user_roles set role = 'manager' where user_id = :M;

-- ===============================================================
-- D4 — recalage de l'historique écrit avant 0008.
select tests.expect(
  (select array_agg(content || '@' || right(edited_by::text, 1) order by id) from card_revisions where card_id = :H)
    = array['v0|A@a', 'v1|A@a'],
  'D4 recalage : chaque révision porte l''auteur de sa version');
select tests.expect(
  (select edited_at from card_revisions where card_id = :H order by id limit 1)
    = (select created_at from cards where id = :H),
  'D4 recalage : la première révision est datée de la création');

-- ===============================================================
-- Création
call tests.login(:A);
insert into cards (id, title, type, content, owner_id, created_at, updated_by)
values (:PUB, 'Départements', 'association', '13|Bouches-du-Rhône', :A, '2000-01-01', :B);
insert into cards (id, title, type, content, owner_id, visibility)
values (:PRIV, 'Privée', 'association', 'secret|x', :A, 'private');
insert into cards (id, title, type, content, owner_id, visibility)
values (:UNL, 'Discrète', 'recitation', 'Une phrase.', :A, 'unlisted');

call tests.admin();
select tests.expect((select updated_by = :A and created_at > '2001-01-01' from cards where id = :PUB),
  'création : auteur et date fixés par la base, pas par le client');

call tests.login(:B);
select tests.expect_error(
  format('insert into cards (title, type, owner_id) values (%L, %L, %L)', 'x', 'association', :A::uuid),
  'row-level security', 'création au nom d''un autre refusée');
select tests.expect_error(
  format('insert into cards (title, type, owner_id, status) values (%L, %L, %L, %L)', 'x', 'association', :B::uuid, 'deleted'),
  'row-level security', 'création directement en statut deleted refusée');

-- ===============================================================
-- Lecture (C4, C7)
call tests.login(null);
select tests.expect((select count(*) from cards where id in (:PUB, :UNL)) = 2, 'anonyme : public et unlisted lisibles');
select tests.expect((select count(*) from cards where id = :PRIV) = 0, 'anonyme : private illisible');
call tests.login(:B);
select tests.expect((select count(*) from cards where id = :PRIV) = 0, 'membre : carte privée d''autrui illisible');

-- ===============================================================
-- D1 / D4 — historique du titre et de la langue, attribution exacte
call tests.login(:B);
update cards set title = 'vandalisé', lang = 'xx' where id = :PUB;
call tests.admin();
select tests.expect(
  (select title = 'Départements' and lang = 'fr' and content = '13|Bouches-du-Rhône' and edited_by = :A
     from card_revisions where card_id = :PUB order by id desc limit 1),
  'D1 : un changement de titre archive titre, langue et contenu, attribués à l''auteur de la version');
select tests.expect((select updated_by = :B from cards where id = :PUB), 'D4 : updated_by = auteur de la version courante');

-- C7 — l'historique d'une carte privée ne fuit pas
call tests.login(:A);
update cards set content = 'secret|y' where id = :PRIV;
call tests.login(:B);
select tests.expect((select count(*) from card_revisions where card_id = :PRIV) = 0, 'C7 : révisions d''une carte privée illisibles');
call tests.login(:A);
select tests.expect((select count(*) from card_revisions where card_id = :PRIV) = 1, 'C7 : le propriétaire lit ses révisions');

-- ===============================================================
-- D2 — visibilité réservée au propriétaire et à la modération
call tests.login(:B);
select tests.expect_error(format('update cards set visibility = %L where id = %L', 'unlisted', :PUB::uuid),
  'Seul le propriétaire', 'D2 : un membre ne retire pas la carte d''autrui de la liste');
select tests.expect_error(format('update cards set visibility = %L where id = %L', 'private', :PUB::uuid),
  'Seul le propriétaire', 'D2 : un membre ne privatise pas la carte d''autrui');
call tests.login(:A);
select tests.expect(tests.rows(format('update cards set visibility = %L where id = %L', 'unlisted', :PUB::uuid)) = 1,
  'D2 : le propriétaire change la visibilité');
call tests.login(:M);
select tests.expect(tests.rows(format('update cards set visibility = %L where id = %L', 'public', :PUB::uuid)) = 1,
  'D2 : un manager change la visibilité');

-- ===============================================================
-- C3 / D3 — identité et type figés
call tests.login(:B);
update cards set type = 'recitation', owner_id = :B, created_at = '2000-01-01' where id = :PUB;
call tests.admin();
select tests.expect((select type = 'association' and owner_id = :A and created_at > '2001-01-01' from cards where id = :PUB),
  'C3/D3 : type, propriétaire et date de création figés');

-- ===============================================================
-- D7 — horodatage : ni écrit par le client, ni touché par la modération
call tests.admin();
create temp table snap as select updated_at, updated_by from cards where id = :PUB;
grant select on snap to authenticated;
call tests.login(:B);
update cards set updated_at = '2000-01-01', updated_by = :M where id = :PUB;
call tests.admin();
select tests.expect((select c.updated_at = s.updated_at and c.updated_by = s.updated_by from cards c, snap s where c.id = :PUB),
  'D7 : updated_at / updated_by non écrits par le client');

-- ===============================================================
-- Statuts (C2, D5)
call tests.login(:B);
select tests.expect_error(format('update cards set status = %L where id = %L', 'deleted', :PUB::uuid),
  'ne peut que signaler', 'membre : suppression refusée');
select tests.expect(tests.rows(format('update cards set status = %L where id = %L', 'signalee', :PUB::uuid)) = 1,
  'membre : signalement accepté');
select tests.expect_error(format('update cards set status = %L where id = %L', 'normal', :PUB::uuid),
  'ne peut que signaler', 'membre : levée du signalement refusée');
call tests.admin();
select tests.expect((select c.updated_at = s.updated_at and c.updated_by = s.updated_by from cards c, snap s where c.id = :PUB),
  'D7 : un signalement ne touche pas updated_at / updated_by');
call tests.login(:M);
select tests.expect(tests.rows(format('update cards set status = %L where id = %L', 'normal', :PUB::uuid)) = 1,
  'manager : levée du signalement');
select tests.expect(tests.rows(format('update cards set status = %L where id = %L', 'deleted', :PUB::uuid)) = 1,
  'manager : suppression');
call tests.login(:B);
select tests.expect((select count(*) from cards where id = :PUB) = 0, 'carte supprimée invisible pour un membre');
select tests.expect(tests.rows(format('update cards set status = %L where id = %L', 'signalee', :PUB::uuid)) = 0,
  'C2 : un membre ne remet pas en circulation une carte supprimée');
call tests.login(:A);
select tests.expect((select count(*) from cards where id = :PUB) = 1, 'carte supprimée visible de son propriétaire');
select tests.expect_error(format('update cards set status = %L where id = %L', 'normal', :PUB::uuid),
  'ne peut que signaler', 'propriétaire membre : restauration refusée');
call tests.admin();
select tests.expect(tests.rows(format('update cards set status = %L where id = %L', 'normal', :PUB::uuid)) = 1,
  'D5 : l''administration SQL change un statut');

-- ===============================================================
-- Rôles (C1)
call tests.login(:B);
select tests.expect((select role from user_roles where user_id = :B) = 'membre', 'C1 : un membre lit son rôle');
select tests.expect((select count(*) from user_roles) = 1, 'un membre ne lit que son rôle');
call tests.login(:M);
select tests.expect((select count(*) from user_roles) = 3, 'un manager lit tous les rôles');
call tests.login(:B);
select tests.expect(tests.rows(format('update user_roles set role = %L where user_id = %L', 'admin', :B::uuid)) = 0,
  'un membre ne s''élève pas');

-- ===============================================================
-- Progression (R1–R4, C5, D6)
call tests.login(:B);
insert into pair_progress (user_id, card_id, line_key) values (:B, :PUB, '13|Bouches-du-Rhône');
select tests.expect((select status = 'en_cours' and review_count = 0 and last_reviewed_at is null
                       from progress where user_id = :B and card_id = :PUB),
  'R1/C5 : mémoriser une ligne met en cours sans horodater de révision');
select tests.expect((select review_count from record_review(:PUB, 'en_cours')) = 1, 'R4 : compteur incrémenté');
select tests.expect((select review_count = 2 and status = 'termine' and last_reviewed_at is not null
                       from record_review(:PUB, 'termine')),
  'R4 : révision horodatée');
select tests.expect((select count(*) from pair_progress where user_id = :B and card_id = :PUB) = 0,
  'R3 : achever purge les lignes mémorisées');
insert into pair_progress (user_id, card_id, line_key) values (:B, :PUB, '13|Bouches-du-Rhône');
select tests.expect((select status = 'en_cours' and review_count = 2 from progress where user_id = :B and card_id = :PUB),
  'R1 : une carte reprise repasse en cours, compteur préservé');
delete from pair_progress where user_id = :B and card_id = :PUB;
select tests.expect((select status from progress where user_id = :B and card_id = :PUB) = 'en_cours',
  'R2 : démarquer ne change pas le statut');

select tests.expect_error(format('select record_review(%L, %L)', :PRIV::uuid, 'en_cours'),
  'Carte introuvable', 'D6 : record_review refuse une carte illisible');
select tests.expect_error(format('select record_review(%L, %L)', gen_random_uuid(), 'en_cours'),
  'Carte introuvable', 'D6 : même message pour une carte inexistante');
select tests.expect_error(
  format('insert into pair_progress (user_id, card_id, line_key) values (%L, %L, %L)', :B::uuid, :PRIV::uuid, 'k'),
  'row-level security', 'D6 : pas de mémorisation sur une carte illisible');
select tests.expect_error(
  format('insert into pair_progress (user_id, card_id, line_key) values (%L, %L, %L)', :A::uuid, :PUB::uuid, 'k'),
  'row-level security', 'progression d''autrui non inscriptible');
call tests.login(:A);
select tests.expect((select count(*) from progress where user_id = :B) = 0, 'progression d''autrui illisible');
call tests.login(null);
select tests.expect_error(format('select record_review(%L, %L)', :PUB::uuid, 'en_cours'),
  'Authentification requise', 'anonyme : pas de révision enregistrée');

-- ===============================================================
-- C6 — les fonctions de trigger ne sont pas appelables en RPC
call tests.login(:B);
select tests.expect_error('select public.stamp_card_creation()', 'permission denied', 'C6 : stamp_card_creation');
select tests.expect_error('select public.freeze_card_identity()', 'permission denied', 'C6 : freeze_card_identity');
select tests.expect_error('select public.enforce_card_visibility_change()', 'permission denied', 'C6 : enforce_card_visibility_change');

call tests.admin();
