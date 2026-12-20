# Spécification — Carnet de mémoire collaboratif

Statut : v3 — décrit l'application telle qu'elle est implémentée
Dernière mise à jour : 2026-12-20

---

## 1. Vue d'ensemble

Application web permettant de créer et réviser des cartes de deux natures :

- **Association** — un indice (ex. un code) à associer à une réponse, révisé dans le désordre.
- **Récitation** — un texte long révisé phrase par phrase, dans l'ordre.

Le système est collaboratif : plusieurs utilisateurs peuvent co-éditer une même carte. La
progression d'apprentissage reste strictement individuelle.

Backend : **Supabase** (Postgres + Auth + Row Level Security + API auto-générée par PostgREST).
Il n'y a pas de couche serveur applicative : **toute règle de gestion vit en base**, sous forme de
policies, de triggers ou de fonctions. Le client exprime une intention et relaie l'erreur que la
base renvoie s'il n'en a pas le droit.

---

## 2. Décisions produit actées

| Sujet | Décision |
|---|---|
| Unification des types de cartes | Une seule entité `card` — pas de distinction structurelle deck/carte |
| Front/back | Non séparés en colonnes — un seul champ **texte brut**, interprété à la volée |
| Format de saisie | Syntaxe markdown-pipe : `indice\|réponse` par ligne pour l'association ; une phrase par ligne, sans pipe, pour la récitation |
| Sous-unité (paire/ligne) | Pas d'`id` stocké — une paire est identifiée par son propre texte (`front\|back`), voir §3.4 |
| `order` explicite | Absent — l'ordre est la position de la ligne dans le texte |
| Statut d'apprentissage | Propriété de l'utilisateur, au niveau de la carte entière (`progress`) |
| Mémorisation ligne à ligne | **Uniquement pour l'association** (`pair_progress`) : une ligne est mémorisée ou reste à réviser (§3.4) |
| Collaboration | Édition ouverte à tout utilisateur authentifié — pas de liste de collaborateurs |
| Gestion des conflits d'édition | Détection optimiste : une écriture n'aboutit que si la carte n'a pas changé depuis son chargement (`updated_at`) ; sinon l'auteur est prévenu et choisit de réenregistrer — voir §8 |
| Backend | Supabase (Postgres, Auth, RLS) |
| Modération / suppression | Suppression douce par statut (`normal` / `signalee` / `deleted`) plutôt qu'un `delete` SQL — voir §4.3 |
| Rôles utilisateur | Trois rôles (`membre`, `manager`, `admin`), stockés dans `user_roles`, gérés uniquement en base — jamais via l'application front |
| Authentification | Email + mot de passe **et** lien magique, au choix de l'utilisateur |
| Visibilité | `public` (listée et lisible), `unlisted` (lisible par lien direct, absente de la liste), `private` (propriétaire seulement). Modifiable par le propriétaire et par manager/admin uniquement |

> **Évolution depuis la v1** : la v1 excluait explicitement tout suivi par ligne, et acceptait
> qu'une session de révision remette systématiquement en jeu la totalité des paires. Les
> migrations `0005` et `0006` sont revenues sur ce point pour les cartes d'association
> uniquement — c'est la principale différence entre cette spécification et la précédente.

---

## 3. Modèle de données

### 3.1 Principes

- Le **contenu** d'une carte est un champ texte brut, jamais du JSON, interprété côté client à
  chaque lecture avec la syntaxe pipe/ligne définie en §3.3.
- La **progression** est une table séparée, une ligne par (utilisateur, carte), jamais mutable par
  quelqu'un d'autre que son propriétaire.
- La **mémorisation ligne à ligne** est une seconde table, une ligne par (utilisateur, carte,
  clé de ligne) : sa présence signifie « mémorisée », son absence « à réviser ».
- Édition ouverte : n'importe quel utilisateur authentifié peut modifier le titre, la langue et
  le contenu de n'importe quelle carte qu'il peut lire. Son identité (`id`, `owner_id`,
  `created_at`, `type`) est figée, sa visibilité appartient au propriétaire, ses transitions de
  statut dépendent du rôle, et `updated_at` / `updated_by` sont tenus par la base.

### 3.2 Schéma

```sql
create table cards (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  type          text not null check (type in ('association', 'recitation')),
  lang          text not null default 'fr',       -- ISO 639-1
  content       text not null default '',         -- texte brut, voir §3.3
  visibility    text not null default 'public'    check (visibility in ('public', 'unlisted', 'private')),
  status        text not null default 'normal'    check (status in ('normal', 'signalee', 'deleted')),
  owner_id      uuid not null references auth.users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users(id)
);

-- Rôles utilisateur — gérés exclusivement en base, jamais depuis le front.
create table user_roles (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  role        text not null default 'membre' check (role in ('membre', 'manager', 'admin')),
  created_at  timestamptz not null default now()
);

-- Progression individuelle, au niveau de la carte entière.
create table progress (
  user_id           uuid not null references auth.users(id) on delete cascade,
  card_id           uuid not null references cards(id) on delete cascade,
  status            text not null default 'en_cours' check (status in ('en_cours', 'termine')),
  last_reviewed_at  timestamptz,   -- écrit par record_review uniquement (R4)
  review_count      integer not null default 0,
  primary key (user_id, card_id)
);

-- Mémorisation ligne à ligne (cartes d'association).
create table pair_progress (
  user_id      uuid not null references auth.users(id) on delete cascade,
  card_id      uuid not null references cards(id) on delete cascade,
  line_key     text not null,                     -- 'front|back', voir §3.4
  mastered_at  timestamptz not null default now(),
  primary key (user_id, card_id, line_key)
);

-- Historique des versions — filet anti-vandalisme (§8). Chaque ligne est une
-- version antérieure complète (contenu, titre, langue), avec SON auteur et SA
-- date. title / lang sont nuls pour les versions archivées avant 0008.
create table card_revisions (
  id            bigint generated always as identity primary key,
  card_id       uuid not null references cards(id) on delete cascade,
  content       text not null,
  title         text,
  lang          text,
  edited_by     uuid references auth.users(id),   -- nul : écriture d'administration (SQL)
  edited_at     timestamptz not null default now()
);
```

### 3.3 Syntaxe du champ `content`

**`type = 'association'`**

```
13|Bouches-du-Rhône
06|Alpes-Maritimes
```

Chaque ligne non vide contenant un `|` produit une paire `{front, back}` : tout ce qui précède le
premier `|` est `front`, tout ce qui suit est `back`. Les lignes sans `|` sont ignorées.

**`type = 'recitation'`**

```
Maître Corbeau, sur un arbre perché,
Tenait en son bec un fromage.
```

Chaque ligne non vide **sans** `|` produit un item `{text}`, dans l'ordre d'apparition — cet ordre
porte l'information de séquence. Les lignes contenant un `|` sont ignorées.

Le parsing vit dans `app/src/lib/parseContent.ts` et n'a aucune contrepartie en base : la base ne
connaît que du texte.

### 3.4 Clé de ligne (`line_key`)

`line_key = front + '|' + back` (`pairLineKey`), une fois les deux moitiés détourées des espaces.
Elle dépend du **contenu de la ligne, pas de sa position** :

- réordonner les lignes ou en ajouter n'affecte pas la mémorisation déjà acquise ;
- corriger le texte d'une ligne crée une nouvelle clé : la ligne redevient à réviser, et
  l'ancienne clé reste en base sans jamais réapparaître.

Deux lignes rigoureusement identiques partagent la même clé : les mémoriser revient au même geste.

---

## 4. Authentification, permissions et modération

### 4.1 Authentification

Supabase Auth, provider « email » : mot de passe ou lien magique, au choix, sans distinction en
base. Un compte créé reçoit le rôle `membre` par un trigger `after insert on auth.users`.

### 4.2 Lecture et écriture (RLS)

| Table | Lecture | Écriture |
|---|---|---|
| `cards` | `public` et `unlisted` pour tout le monde ; `private` pour son propriétaire. Une carte `deleted` n'est visible que de son propriétaire et des manager/admin | Insertion : tout utilisateur authentifié, comme `owner_id`, en statut `normal`. Mise à jour : tout utilisateur authentifié, sur les cartes qu'il peut lire (§4.3 pour le statut, la visibilité et les colonnes figées) |
| `progress` | Ses propres lignes | Ses propres lignes, sur une carte qu'on peut lire |
| `pair_progress` | Ses propres lignes | Ses propres lignes, sur une carte qu'on peut lire |
| `card_revisions` | Les révisions des cartes que l'on a le droit de lire | Aucune écriture cliente — alimentée par trigger |
| `user_roles` | Soi-même, ou tout le monde pour un manager/admin | Aucune écriture cliente — SQL uniquement |

`unlisted` relève de la discrétion, pas de la confidentialité : la carte n'apparaît pas dans la
liste (filtre côté client) mais reste lisible par l'API pour qui connaît — ou devine — son `id`.
Seul `private` restreint réellement la lecture.

### 4.3 Suppression douce, statuts et rôles

- Pas de `delete` SQL sur `cards` : la suppression est un changement de `status`, réversible.
- Rôles (un par utilisateur, `membre` par défaut) :
  - **membre** : crée des cartes, et peut faire passer une carte `normal` → `signalee`. Rien
    d'autre : il ne peut ni supprimer, ni restaurer, ni « re-signaler » une carte déjà supprimée.
  - **manager / admin** : toutes les transitions, dont `deleted` (suppression douce) et le retour
    à `normal` (restauration).
- Contrôle appliqué par le trigger `enforce_card_status_transition` (`before update on cards`) :
  **la logique de droits vit entièrement en base**. Le front affiche l'action et relaie l'erreur.
- Ces contrôles ne s'appliquent qu'aux requêtes de l'API (rôles `anon` et `authenticated`) :
  l'éditeur SQL et la clé `service_role` changent un statut sans restriction.
- L'identité d'une carte (`id`, `owner_id`, `created_at`, `type`) est figée par le trigger
  `freeze_card_identity` : l'édition ouverte porte sur le contenu, pas sur la propriété ni sur
  l'interprétation du texte.
- La visibilité n'est modifiable que par le propriétaire et par manager/admin (trigger
  `enforce_card_visibility_change`) : sans cela, n'importe qui pouvait retirer une carte de la
  liste en la passant `unlisted`, sans trace dans l'historique.
- `created_at`, `updated_at` et `updated_by` sont écrits par la base (`stamp_card_creation`,
  `archive_card_revision`) ; un changement de statut ne les touche pas.
- L'attribution des rôles se fait par écriture SQL directe dans `user_roles`.

---

## 5. Règles de progression (portées par la base)

Migration `0006`, corrigée par `0007`. Le client n'exprime qu'une intention ; l'horodatage, les
compteurs et les purges sont calculés en base, ce qui supprime tout cycle lecture-puis-écriture
côté client et la condition de course associée.

| Règle | Énoncé | Mise en œuvre |
|---|---|---|
| **R1** | Mémoriser une ligne implique que la carte est en cours d'étude. Une carte achevée puis reprise repasse « en cours », sans que son compteur de révisions ni sa date de dernière révision soient touchés | Trigger `pair_progress_marks_card_in_progress` |
| **R2** | Démarquer une ligne ne change pas le statut : on ne « dé-commence » pas une étude entamée | Absence de règle — aucun trigger |
| **R3** | Achever une carte purge ses lignes mémorisées : le suivi ligne à ligne n'a plus d'objet | Trigger `progress_clears_pair_progress_on_completion` |
| **R4** | Enregistrer une révision horodate la carte et incrémente son compteur. La carte doit être lisible par l'appelant | Fonction `record_review(p_card_id, p_status)`, `security invoker` |

`last_reviewed_at` n'est écrit que par R4 : une carte peut donc être « en cours » avec
`review_count = 0` et aucune date, si elle n'a été qu'effleurée depuis l'écran Visualiser.

---

## 6. Parcours utilisateur

L'interface est conçue pour le téléphone d'abord : une colonne, une barre supérieure par écran
(retour, titre, une action), et l'action principale de chaque écran fixée en bas, à portée de
pouce. Depuis la liste, une révision démarre en **un geste** (bouton ▶ de chaque carte, ou
section « À reprendre »).

1. **Liste** (`/`) : recherche par titre (sans accents ni casse), filtres en puces (toutes, en
   cours, terminées, associations, récitations, corbeille s'il y a des cartes supprimées visibles),
   section « À reprendre » (cartes en cours), rendu progressif par lots de 40. Seules la
   progression et la modération sont signalées par carte ; la langue et la visibilité publique
   ne sont plus affichées.
2. **Créer une carte** (`/cards/new`, connecté uniquement — un visiteur est renvoyé vers la
   connexion puis ramené ici) : type choisi par deux tuiles (fixé à la création), titre, contenu
   avec compteur en direct des paires/phrases et des lignes ignorées ; langue (liste fermée de
   codes ISO 639-1) et visibilité repliées sous « Réglages ».
3. **Visualiser** (`/cards/:id`) : titre, type, nombre d'éléments, contenu parsé. Pour une carte
   d'association et un utilisateur connecté : progression « x / n sues », filtre « Toutes / À
   revoir », et un tap sur une ligne bascule sa mémorisation (case cochée visible). Le menu ⋯
   regroupe modifier, signaler, et pour la modération restaurer / lever le signalement /
   supprimer, chaque geste sensible étant confirmé.
4. **Éditer** (`/cards/:id/edit`) : mêmes champs qu'à la création (sans le type). Une seule
   requête `update`, conditionnée à `updated_at` : si quelqu'un a modifié la carte entre-temps,
   rien n'est écrit, la version courante est rechargée et le formulaire garde la saisie
   (réenregistrer remplace l'autre version, qui part dans l'historique). Un enregistrement réussi
   ramène à la carte. Le trigger `archive_card_revision` archive la version précédente (contenu,
   titre, langue, auteur, date). L'historique, replié, se consulte et se restaure après
   confirmation. La visibilité n'est modifiable que par le propriétaire et la modération.
5. **Réviser une association** (`/cards/:id/review`) : la session démarre directement sur les
   lignes qui restent à apprendre, ou sur toutes s'il n'en reste aucune. La carte se retourne au
   toucher ; on y répond en la glissant (droite : je savais, gauche : à revoir), par les deux
   boutons du bas ou au clavier (espace, ← →). « Je savais » mémorise la ligne ; « à revoir » la
   fait revenir 4 à 7 cartes plus loin (en dernier s'il en reste moins — `src/lib/reviewQueue.ts`)
   et la remet à réviser si elle était mémorisée. Les écritures partent sans bloquer
   l'enchaînement, dans l'ordre des gestes ; la fin de session attend qu'elles soient passées.
6. **Fin de session d'association — statut automatique** : un **sans-faute** (aucune carte « à
   revoir » pendant la session) enregistre la révision en `termine` (R4, qui purge les lignes
   mémorisées par R3) ; sinon en `en_cours`. L'écran affiche le score du premier coup et propose
   « Revoir mes erreurs » (s'il y en a) et « Tout rejouer ».
7. **Réciter** : la première phrase se récite de tête, puis chaque tap (n'importe où sur le
   texte, ou le bouton du bas) dévoile la phrase suivante. En fin de parcours, la révision est
   enregistrée sans rétrograder une récitation déjà `termine` (sinon `en_cours`) ; faute de mesure
   ligne à ligne, l'utilisateur déclare lui-même « Je la connais par cœur » (`termine`).
8. **Signaler / supprimer / restaurer / lever un signalement** : changement de `status`, accepté
   ou refusé par la base selon le rôle (§4.3), après confirmation.

---

## 7. Frontend

- React 19 (SPA) + React Router, client `@supabase/supabase-js`, build Vite, PWA
  (`vite-plugin-pwa`, mise à jour automatique vérifiée au démarrage puis toutes les heures ;
  icônes SVG, PNG 192/512, maskable et `apple-touch-icon` dans `public/`).
- Pas de bibliothèque d'état : l'état serveur est rechargé par écran, la session vit dans
  `AuthContext`.
- Identité visuelle « papier et encre » (`src/index.css`) : fond papier chaud, indigo pour les
  associations, vermillon pour les récitations ; Fraunces (titres, axe SOFT) et Figtree (texte),
  polices variables embarquées. Mode sombre par `prefers-color-scheme`, encoches gérées
  (`viewport-fit=cover`, `safe-area-inset`), cibles tactiles ≥ 44 px, champs à 16 px (pas de
  zoom iOS), animations coupées par `prefers-reduced-motion`.

| Fichier | Rôle |
|---|---|
| `src/App.tsx` | Routes : liste, login, création, et carte (`/cards/:id`) avec ses sous-écrans |
| `src/context/AuthContext.tsx` | Fournisseur de session Supabase, rôle de l'utilisateur, méthodes de connexion |
| `src/context/auth.ts` | Contexte d'authentification et hook `useAuth` |
| `src/components/AppBar.tsx` | Barre supérieure de chaque écran (retour, titre, action) |
| `src/components/Sheet.tsx` | Panneau du bas : menu d'actions (`SheetAction`) et confirmation (`ConfirmSheet`) |
| `src/components/CardFields.tsx` | Champs communs à la création et à l'édition |
| `src/components/Toaster.tsx` | Messages éphémères, émis par `toast()` (`src/lib/toast.ts`) |
| `src/components/Icons.tsx`, `Logo.tsx`, `ProgressBar.tsx` | Icônes au trait, logo, barre de progression |
| `src/pages/CardsList.tsx` | Liste, recherche, filtres, « À reprendre » |
| `src/pages/CardPage.tsx` | Chargement de la carte, menu d'actions et modération ; fournit le contexte d'`Outlet` |
| `src/pages/CardView.tsx` | Visualiser, mémorisation ligne à ligne |
| `src/pages/CardEditForm.tsx` | Éditer, historique et restauration |
| `src/pages/ReviewSession.tsx` | Réviser (association : glissement et statut automatique ; récitation) |
| `src/lib/parseContent.ts` | Parsing du contenu, clé de ligne, mélange |
| `src/lib/languages.ts` | Liste fermée des langues et leurs noms en français |

---

## 8. Risques connus et limites acceptées

- **Édition simultanée** : détectée, pas fusionnée. Le second auteur est prévenu et peut
  réenregistrer, ce qui remplace la carte entière ; la version écrasée reste dans l'historique.
- **Édition totalement ouverte, sans validation préalable** : modèle wiki assumé ; l'historique est
  le seul garde-fou (a posteriori, jamais de blocage a priori).
- **`unlisted` n'est pas une protection** : voir §4.2. Une carte qui ne doit pas être lue doit être
  `private`.
- **Pas de co-édition temps réel** : hors périmètre.
- **Modération sans file dédiée** : ni liste des cartes signalées, ni blocage d'utilisateur.
- **Pas de suivi par ligne pour la récitation** : le parcours est toujours intégral.
- **Mémorisation attachée au texte exact d'une ligne** : corriger une faute de frappe dans une
  ligne remet cette ligne à réviser (§3.4).
- **`review_count` et `last_reviewed_at` ne sont affichés nulle part** : ils sont tenus à jour par
  R4 mais aucun écran ne les expose encore.
- **Tests** : les règles de la base sont couvertes par `supabase/tests/` (CI `db-tests.yml`) ;
  le client n'a aucun test automatisé, son filet est le typecheck (`tsc -b`) et le linter.
- **Historique antérieur à `0008`** : les révisions archivées avant cette migration n'ont ni titre
  ni langue (la restauration garde ceux de la carte). Leur auteur et leur date ont été recalés
  exactement ; en revanche `cards.updated_by` d'une carte dont le dernier geste fut une
  modération ou un changement de titre désigne cet acteur-là.
- **Dépendances de build** : 4 avis `moderate` restent ouverts sur la chaîne
  `vite-plugin-pwa` → `workbox-build` → `glob` / `minimatch` (déni de service sur motifs de
  fichiers, au build seulement). Le seul correctif proposé par `npm audit` est une rétrogradation
  de `vite-plugin-pwa` vers 1.1.0, refusée.
- **Avertissements du linter Supabase assumés** : `current_user_role()` reste exécutable en RPC
  par `anon` et `authenticated` — c'est nécessaire, les policies l'évaluent avec les droits de
  l'appelant, et elle ne renvoie jamais que le rôle de celui qui appelle. Restent aussi, en
  attente d'un volume qui les justifie, les optimisations `auth_rls_initplan`
  (`auth.uid()` → `(select auth.uid())` dans chaque policy) et les index de clés étrangères
  (`cards.owner_id`, `cards.updated_by`, `progress.card_id`, `pair_progress.card_id`,
  `card_revisions.edited_by`).
- **Protection contre les mots de passe compromis désactivée** : option d'Auth (vérification
  HaveIBeenPwned), à activer dans le dashboard Supabase — elle ne relève d'aucune migration.

---

## 9. Hors périmètre

- Co-édition temps réel (CRDT / WebSockets).
- Répétition espacée algorithmique (SM-2/FSRS) : le statut de carte reste binaire (automatique en fin de session d'association, déclaré par l'utilisateur pour une récitation), et la
  mémorisation par ligne reste un simple booléen sans planification.
- Classements ou comparaison sociale des scores.
- Export/import multi-format (CSV, Anki `.apkg`, etc.).
- Gestion des rôles depuis l'interface.

---

## 10. Corrections apportées par la migration `0007`

| # | Symptôme | Correction |
|---|---|---|
| C1 | La policy de lecture de `user_roles` s'interrogeait elle-même : Postgres refusait la requête (`42P17`, récursion infinie). Personne ne pouvait lire son rôle, donc les actions de modération n'apparaissaient jamais, y compris pour un admin | La policy passe par `public.current_user_role()` (`security definer`), qui casse le cycle |
| C2 | Un membre pouvait « signaler » une carte supprimée, ce qui la remettait en circulation | Un membre ne peut signaler qu'une carte `normal` |
| C3 | L'édition étant ouverte, `owner_id` pouvait être réécrit : on pouvait s'approprier une carte privée, donc la lire | `id`, `owner_id` et `created_at` sont figés par trigger |
| C4 | `unlisted` se comportait exactement comme `private` | Lecture ouverte pour `unlisted`, exclusion de la liste côté client |
| C5 | Mémoriser une ligne horodatait `last_reviewed_at` alors qu'aucune révision n'avait eu lieu | R1 n'écrit plus que le statut ; rattrapage des lignes existantes |
| C6 | Les fonctions de trigger `security definer` étaient appelables en RPC par n'importe qui | `revoke execute` sur ces fonctions |
| C7 | L'historique était lisible par tout le monde : le contenu d'une carte privée fuitait par ses révisions | La lecture d'une révision suit la visibilité de sa carte (+ index sur `card_revisions.card_id`) |

---

## 11. Corrections apportées par la migration `0008`

| # | Symptôme | Correction |
|---|---|---|
| D1 | Seul `content` était historisé : un titre ou une langue vandalisés étaient irrécupérables | Les révisions archivent `content`, `title` et `lang` ; la restauration les rétablit |
| D2 | N'importe quel membre pouvait passer la carte d'autrui en `unlisted`, la retirant de la liste de tous sans trace (le passage en `private` était déjà refusé par la policy de lecture) | Visibilité réservée au propriétaire et aux manager/admin (trigger `enforce_card_visibility_change`) |
| D3 | Le type, « fixé à la création », restait modifiable par l'API, ce qui rendait le contenu illisible | `type` rejoint les colonnes figées par `freeze_card_identity` |
| D4 | Une révision attribuait l'ancienne version à celui qui la remplaçait, à la date du remplacement | La révision porte l'auteur (`updated_by`) et la date (`updated_at`) de la version archivée ; l'historique existant est recalé par décalage d'un cran, exact puisque tout changement de `content` passe par le trigger depuis `0001` |
| D5 | Le contrôle des statuts bloquait l'éditeur SQL et `service_role` (« Aucun rôle défini ») | Fonction passée en `security invoker`, contrôle limité aux rôles `anon` / `authenticated` |
| D6 | `record_review` et les écritures de progression acceptaient une carte illisible (oracle d'existence d'une carte privée) | La carte doit être lisible par l'appelant ; même message pour une carte inexistante ou illisible |
| D7 | Une modération touchait `updated_at` / `updated_by` (la carte remontait en tête et la modération passait pour une modification) ; le client pouvait écrire ces colonnes | Seules les modifications éditoriales les mettent à jour ; elles ne sont jamais écrites par le client et servent à détecter les éditions concurrentes |
