# Mise en service du magasin

## Ce qui est prêt

L'application possède les parcours stock, réceptions, sorties guidées, inventaire, péremptions, produits, fournisseurs, journal, graphiques et import Excel. Le guide court du commerçant est dans **Autres options → Aide du magasin**, en français et en arabe.

La démonstration publique et l'installation privée sont distinctes. Ne pas remettre les identifiants publics de démonstration comme accès du magasin.

## Installation locale privée — Windows

Prérequis : Node.js 22 ou supérieur et dépendances installées (`npm install`). Docker et Qwen ne sont pas nécessaires pour faire fonctionner la gestion de stock : ils servent uniquement à préparer l'Excel avec l'outil séparé.

1. Fermer le serveur de développement qui utiliserait déjà le port 4004.
2. Double-cliquer sur **Demarrer-magasin.cmd**.
3. Au premier démarrage, choisir l'identifiant du responsable et un mot de passe privé de 16 à 128 caractères, saisi deux fois sans affichage. Un compte de consultation seule peut être ajouté.
4. Ouvrir **http://127.0.0.1:4004/**. Garder la fenêtre du serveur ouverte pendant l'utilisation.
5. Se connecter, régler la langue et importer le fichier réel seulement après sa relecture.

Les empreintes des mots de passe sont conservées dans `.private-client/access.json`, avec un sel aléatoire et scrypt. Aucun mot de passe en clair n'est enregistré par l'assistant de configuration. Ce dossier est exclu de Git et n'est pas servi au navigateur. Le responsable conserve ses mots de passe dans son gestionnaire de mots de passe.

La nouvelle base privée est `.private-client/stock.sqlite`. Elle est créée sans données de démonstration. La base historique `db.sqlite`, les imports Kiry et les sauvegardes existantes ne sont ni copiés, ni effacés, ni remplacés. Leur reprise doit se faire par une opération contrôlée, pas par une réinitialisation.

Cette version locale écoute uniquement sur le PC (`127.0.0.1`). Le téléphone du commerçant ne peut pas y accéder directement. Pour plusieurs appareils et la PWA Android, utiliser l'installation privée HTTPS en ligne.

## Sauvegardes et accès

- Une sauvegarde SQLite vérifiée est créée au démarrage si aucune n'existe depuis 24 heures, puis quotidiennement tant que l'application tourne.
- Une sauvegarde supplémentaire est créée après un import Excel confirmé et validé par la transaction.
- Les fichiers restent dans `.private-client/backups/`. Ils ne sont pas chiffrés par l'application et restent sur le même disque : le responsable doit conserver une copie privée sur un autre support. Un disque en panne ou un PC volé peut sinon emporter la base et les sauvegardes.
- Une erreur de sauvegarde au premier démarrage bloque le lancement. Une erreur ultérieure est affichée par l'indicateur de sauvegarde ; les données déjà validées ne sont pas annulées.
- Les tentatives erronées sur un compte privé sont limitées temporairement dans le processus du serveur. En serverless, ce compteur ne constitue pas une protection distribuée entre toutes les instances : compléter par une protection d'accès de l'hébergement pour une exposition importante.
- L'écran est rechargé après 15 minutes sans activité, ce qui efface les identifiants gardés en mémoire dans le navigateur. L'authentification reste vérifiée à chaque requête, sans mot de passe placé dans le stockage du navigateur.

Pour remplacer volontairement les accès, arrêter le serveur puis exécuter `npm run client:setup -- --reset-access` et redémarrer. Cette opération remplace les comptes configurés, pas les données.

La restauration reste une opération du responsable technique, serveur arrêté, sur une copie de secours et un schéma compatible. Ne jamais remplacer le fichier ouvert par une ancienne sauvegarde sans vérification.

Pour vérifier une sauvegarde privée sans toucher au magasin : `npm run client:check-restore`. Cette commande travaille sur une copie temporaire de la dernière sauvegarde, modifie un produit uniquement dans cette copie, restaure toutes les tables et vérifie la sauvegarde de secours. Aucun contenu métier n'est affiché ou transmis. La copie temporaire est ensuite supprimée.

Pour créer une sauvegarde privée immédiatement : `npm run client:backup`. Pour une restauration réelle décidée par le responsable, arrêter toutes les instances du magasin, puis utiliser `npm run client:restore -- "chemin-complet-sauvegarde.sqlite" --confirm`. Cette dernière commande remplace les données privées actuelles par l'état sauvegardé, après création d'une sauvegarde de secours. Les commandes historiques `db:backup` et `db:restore` concernent seulement l'ancienne base `db.sqlite`.

## Installation privée en ligne

Utiliser un projet Netlify distinct et une base PostgreSQL Neon distincte, vides à leur initialisation, sur des offres gratuites vérifiées au moment de la création. Ne jamais connecter la base privée au site public de démonstration.

Configuration serveur uniquement :

- `STOCK_DEMO_MODE=false`
- `DATABASE_URL` : connexion privée à la nouvelle base, avec TLS.
- `STOCK_AUTH_USERS_JSON` : configuration d'empreintes des accès privés générée localement. Ne pas la coller dans le chat, le frontend ou GitHub.

`npm run db:init-private-web` initialise uniquement une base vide et n'y charge aucun produit fictif. Une base déjà remplie est refusée sans modification. La construction `npm run build:web` génère l'interface privée selon le mode choisi. Les sauvegardes SQLite du poste local ne protègent pas cette base PostgreSQL : prévoir et vérifier séparément sa procédure de sauvegarde/export et de restauration avant d'y mettre les données réelles.

La mise en service web reste à valider sur sa propre adresse HTTPS : comptes publics refusés, responsable autorisé, consultation sans écriture, import fictif, sortie, inventaire et restauration. L'installation Android physique doit aussi être vérifiée si le commerçant l'utilise. Les offres gratuites ont des quotas et ne garantissent pas une disponibilité permanente.

## Réception par le commerçant

### Vérification du site privé le 13 décembre 2026

Adresse du magasin : https://atelier-stock-client.netlify.app/ (distincte de la démonstration). Connexion avec le compte privé confirmée. Sans authentification et avec les deux comptes publics de démonstration, les lectures renvoient 401. Mode serveur privé confirmé.

Essai avec le classeur fictif : 2 produits, 1 fournisseur et 1 lot importés ; sucre initial à 6 kg, sortie FEFO de 1 kg, correction de comptage à 4,5 kg. Actualisation de la base active et affichage français/arabe vérifiés. Ces deux produits restent explicitement fictifs et ne constituent pas le catalogue réel du commerçant. Le compte de consultation n'a pas été reconnecté manuellement sur cette installation ; ses restrictions restent couvertes par les tests automatisés.

Un instantané Neon de la production a été créé à `2026-12-13 17:32:32 UTC`, puis restauré par **Multi-step restore**, dans la branche distincte `br-muddy-truth-bg2enzfp`. Contrôle SQL de cette copie : 2 produits, 1 lot, 3 mouvements, 4,500 kg. Aucune migration de connexion ni restauration sur place de la production n'a été effectuée ; le site conserve sa base initiale `br-muddy-waterfall-bgcd9ypl`.

Limites constatées dans la console Free : historique récupérable de 6 heures, un instantané manuel sans expiration, pas de planning de sauvegarde actif. Cet instantané fixe ne sauvegarde pas les changements futurs et une copie chez le même hébergeur ne remplace pas un export conservé ailleurs. Avant utilisation réelle quotidienne, établir une sauvegarde PostgreSQL régulière sur un support privé distinct, puis vérifier sa restauration. Les sauvegardes SQLite du PC concernent uniquement le stock local et ne protègent pas automatiquement le site.

Avant le premier jour réel : accès privés choisis, fichier réel relu, inventaire initial confirmé sur place, unités/prix/seuils validés, sauvegarde sur un autre support et coordonnées du responsable technique connues. Un essai sur des produits fictifs prouve le parcours logiciel ; il ne valide pas l'exactitude des quantités du magasin.
