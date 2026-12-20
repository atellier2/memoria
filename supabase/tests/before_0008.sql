-- Données écrites avec les règles d'avant 0008, pour vérifier le recalage de
-- l'historique (D4). A crée une carte, A puis B en modifient le contenu.
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b');

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
insert into cards (id, title, type, content, owner_id)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'Historique', 'association', 'v0|A', '00000000-0000-0000-0000-00000000000a');
update cards set content = 'v1|A' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
update cards set content = 'v2|B' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
reset role;
select set_config('request.jwt.claim.sub', '', false);
