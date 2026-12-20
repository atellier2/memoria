-- Memoria — garde-fous de l'édition ouverte et fiabilité de l'historique.
--
--   D1. Le titre et la langue n'étaient pas historisés : un vandalisme sur ces
--       champs était irréversible. Les révisions archivent désormais
--       `content`, `title` et `lang`.
--   D2. La visibilité était modifiable par n'importe quel membre : passer une
--       carte publique en `unlisted` la retirait de la liste de tous, sans
--       laisser de trace. Elle est réservée au propriétaire et aux
--       manager/admin.
--   D3. Le type, « fixé à la création » selon la spécification, ne l'était
--       que dans le formulaire : il rejoint les colonnes figées.
--   D4. Une révision attribuait l'ancienne version à celui qui la remplaçait,
--       et la datait du remplacement. Elle porte désormais l'auteur et la date
--       de la version archivée ; l'historique existant est recalé.
--   D5. Le contrôle des transitions de statut bloquait aussi l'éditeur SQL et
--       la clé service_role (auth.uid() nul → « aucun rôle ») : il ne
--       s'applique plus qu'aux rôles de l'API (anon, authenticated).
--   D6. `record_review` et les écritures de progression acceptaient une carte
--       que l'appelant ne peut pas lire (oracle d'existence d'une carte
--       privée) : la carte doit être lisible.
--   D7. Un changement de statut (modération) touchait `updated_at` et
--       `updated_by` : la carte remontait en tête de liste et la modération
--       passait pour une modification. Seule une modification du contenu ou
--       des métadonnées éditoriales les met à jour, et ces deux colonnes ne
--       sont plus jamais écrites par le client (elles servent aussi à détecter
--       les éditions concurrentes, voir CardEditForm).

-- ---------------------------------------------------------------
-- D1 — colonnes de l'historique.
-- Nulles pour les révisions antérieures à cette migration : on ne connaît pas
-- le titre de l'époque, la restauration garde alors le titre courant.
alter table card_revisions add column title text, add column lang text;

-- ---------------------------------------------------------------
-- D4 — recalage de l'historique existant.
-- Avec l'ancien trigger, la révision n de chaque carte contient la version
-- écrite par l'auteur enregistré sur la révision n-1 (à la date de n-1), et la
-- première contient la version de création (propriétaire, created_at). Tout
-- changement de `content` passant par le trigger depuis 0001, ce décalage est
-- exact.
with shifted as (
  select r.id,
         case when row_number() over w = 1 then c.owner_id else lag(r.edited_by) over w end as author,
         case when row_number() over w = 1 then c.created_at else lag(r.edited_at) over w end as written_at
    from card_revisions r
    join cards c on c.id = r.card_id
  window w as (partition by r.card_id order by r.id)
)
update card_revisions r
   set edited_by = s.author, edited_at = s.written_at
  from shifted s
 where s.id = r.id;

-- Une carte jamais modifiée n'a pas d'auteur de version : c'est son
-- propriétaire. (Trigger d'archivage neutralisé le temps du rattrapage, sans
-- quoi il réécrirait updated_at / updated_by.)
alter table cards disable trigger cards_archive_revision;
update cards set updated_by = owner_id where updated_by is null;
alter table cards enable trigger cards_archive_revision;

-- ---------------------------------------------------------------
-- D1 / D4 / D7 — archivage et horodatage.
create or replace function archive_card_revision() returns trigger as $$
begin
  if new.content is distinct from old.content
     or new.title is distinct from old.title
     or new.lang is distinct from old.lang then
    insert into card_revisions (card_id, content, title, lang, edited_by, edited_at)
    values (old.id, old.content, old.title, old.lang, old.updated_by, old.updated_at);
  end if;

  if new.content is distinct from old.content
     or new.title is distinct from old.title
     or new.lang is distinct from old.lang
     or new.visibility is distinct from old.visibility then
    new.updated_at := now();
    new.updated_by := auth.uid();   -- nul pour une écriture d'administration (SQL)
  else
    new.updated_at := old.updated_at;
    new.updated_by := old.updated_by;
  end if;
  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- L'auteur de la version de création est fixé en base, pas par le client.
create function public.stamp_card_creation() returns trigger as $$
begin
  new.created_at := now();
  new.updated_at := new.created_at;
  new.updated_by := coalesce(auth.uid(), new.owner_id);
  return new;
end;
$$ language plpgsql security definer set search_path = public;

create trigger cards_stamp_creation
  before insert on cards
  for each row execute function public.stamp_card_creation();

-- ---------------------------------------------------------------
-- D5 — transitions de statut : seules les requêtes de l'API sont contrôlées.
-- La fonction passe en `security invoker` pour que `current_user` désigne le
-- rôle de l'appelant (anon / authenticated via PostgREST ; postgres ou
-- service_role pour l'administration), et non le propriétaire de la fonction.
create or replace function enforce_card_status_transition() returns trigger as $$
declare
  actor_role text;
begin
  if new.status is distinct from old.status
     and current_user in ('anon', 'authenticated') then
    actor_role := public.current_user_role();

    if actor_role is null then
      raise exception 'Aucun rôle défini pour cet utilisateur.';
    elsif actor_role = 'membre'
      and not (old.status = 'normal' and new.status = 'signalee') then
      raise exception 'Un membre ne peut que signaler une carte normale.';
    end if;
  end if;
  return new;
end;
$$ language plpgsql security invoker set search_path = public;

-- ---------------------------------------------------------------
-- D2 — la visibilité appartient au propriétaire (et à la modération).
create function public.enforce_card_visibility_change() returns trigger as $$
begin
  if new.visibility is distinct from old.visibility
     and current_user in ('anon', 'authenticated')
     and auth.uid() is distinct from old.owner_id
     and coalesce(public.current_user_role(), '') not in ('manager', 'admin') then
    raise exception 'Seul le propriétaire de la carte peut changer sa visibilité.';
  end if;
  return new;
end;
$$ language plpgsql security invoker set search_path = public;

create trigger cards_enforce_visibility_change
  before update on cards
  for each row execute function public.enforce_card_visibility_change();

-- ---------------------------------------------------------------
-- D3 — le type rejoint l'identité figée de la carte.
create or replace function public.freeze_card_identity() returns trigger as $$
begin
  new.id := old.id;
  new.owner_id := old.owner_id;
  new.created_at := old.created_at;
  new.type := old.type;
  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------------------------------------------------------------
-- D6 — on ne suit sa progression que sur une carte qu'on peut lire.
-- Le `exists` est évalué avec les droits de l'appelant : la policy de lecture
-- de `cards` s'y applique. Les triggers `security definer` (R1) n'y sont pas
-- soumis. Le `using` reste inchangé : on peut toujours lire et effacer sa
-- progression sur une carte devenue illisible.
drop policy "progress_owner_only" on progress;
create policy "progress_owner_only" on progress
  for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.cards c where c.id = card_id));

drop policy "pair_progress_owner_only" on pair_progress;
create policy "pair_progress_owner_only" on pair_progress
  for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.cards c where c.id = card_id));

create or replace function public.record_review(p_card_id uuid, p_status text)
returns public.progress as $$
declare
  result public.progress;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise pour enregistrer une révision.';
  end if;

  if p_status not in ('en_cours', 'termine') then
    raise exception 'Statut de révision invalide : %', p_status;
  end if;

  -- Même message pour une carte inexistante et une carte illisible.
  if not exists (select 1 from public.cards where id = p_card_id) then
    raise exception 'Carte introuvable.';
  end if;

  insert into public.progress (user_id, card_id, status, last_reviewed_at, review_count)
  values (auth.uid(), p_card_id, p_status, now(), 1)
  on conflict (user_id, card_id) do update
    set status = excluded.status,
        last_reviewed_at = excluded.last_reviewed_at,
        review_count = progress.review_count + 1
  returning * into result;

  return result;
end;
$$ language plpgsql security invoker set search_path = public;

-- ---------------------------------------------------------------
-- Les fonctions de trigger ne sont pas des points d'entrée de l'API (cf. C6).
revoke execute on function public.stamp_card_creation() from public, anon, authenticated;
revoke execute on function public.enforce_card_visibility_change() from public, anon, authenticated;
