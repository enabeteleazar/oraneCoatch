# Paiement visio Monetico (CIC) — état et informations à demander

Préparé le 2 janvier 2027 sur `develop`, **inactif par défaut** : aucun
paiement n'est demandé tant que les variables ci-dessous ne sont pas
renseignées et `MONETICO_PAIEMENT_VISIO_ACTIF=1`. Aucun secret dans le code.

## Ce qui est prêt côté site

- Séance individuelle : choix **visioconférence** ou **à domicile**.
- Visio (une fois activée) : lien de paiement envoyé par **SMS** (et e-mail,
  et affiché à l'écran), montant = tarif séance en vigueur (60 € par défaut),
  délai **24 h** (au plus tard 1 h avant la séance), créneau bloqué pendant
  l'attente, rendez-vous Google créé **seulement après paiement confirmé**
  par la notification serveur Monetico, lien de visioconférence envoyé
  ensuite (`VISIO_LIEN`).
- Sans paiement dans le délai : créneau libéré, cliente prévenue par SMS et
  e-mail (expiration opportuniste + tâche planifiée toutes les 15 min).
- Page de paiement du site : récapitulatif, échéance, conditions
  d'annulation **48 h** affichées avant redirection vers Monetico.
- Formulaire Monetico scellé côté serveur (HMAC-SHA1, version 3.0),
  retour serveur vérifié (sceau, TPE, référence, montant), idempotent.
- Paiement reçu après expiration avec créneau repris : marqué
  « à rembourser », alerte à Marie, pas de confirmation automatique.
- Domicile : règlement le jour même (carte, espèces, virement, supplément
  déplacement), aucun lien d'avance. Découverte gratuite : aucun paiement.

## Informations exactes à demander au conseiller CIC / support Monetico

Contrat :
1. Type exact du contrat (Monetico Online Starter/Premium, Retail, Pay Pro…)
   et confirmation qu'il couvre un site de réservation avec paiement
   d'avance de visioconférences.
2. Frais exacts, délai de versement, libellé bancaire.

Accès techniques (test ET production, valeurs différentes) :
3. Numéro de TPE virtuel de test et de production.
4. Code société de test et de production.
5. Clés de sécurité test et production, par le canal sécurisé Monetico —
   **jamais en clair dans un chat ou un e-mail ordinaire**.
6. Accès au tableau de bord commerçant test et production.
7. Documentation / kit d'intégration correspondant exactement au contrat,
   cartes de test, procédure de validation sandbox, conditions de passage
   du TPE en production.

URLs à déclarer :
8. URL de confirmation serveur (interface Retour) :
   `https://orane-coach-therapeutique.fr/api/paiement/retour`
   (confirmer si la même URL sert en test et production, ou s'il en faut
   deux).
9. URLs de retour navigateur succès/échec, ou confirmation qu'elles peuvent
   être fournies dans le formulaire (`url_retour_ok` / `url_retour_err`).
10. E-mail de surveillance pour les échecs d'accusé de réception.

Paiement :
11. Moyens activés : CB, Visa, Mastercard, Apple Pay, autres.
12. Capture immédiate ou différée.
13. Annulation et remboursement : services disponibles, conditions, accès
    techniques, restrictions d'adresse IP éventuelles.
14. Champs obligatoires exacts dans `contexte_commande` (nom, adresse de
    facturation, ville, code postal, pays, e-mail, téléphone…) : le site ne
    collecte aujourd'hui que nom, e-mail et téléphone ; si l'adresse est
    exigée, il faudra l'ajouter au formulaire de réservation.

Lien de paiement et SMS (point décisif) :
15. Le contrat inclut-il la création d'un **lien de paiement par API**
    depuis le site, et son **envoi automatique par SMS** par Monetico ?
    (Le lien de paiement est inclus dans certaines formules Online, mais
    l'automatisation par API n'est pas prouvée.)
16. Si non : fournisseur SMS recommandé ou imposé, nom d'expéditeur, coût,
    limites, accès API. Le site sait déjà envoyer via un webhook SMS
    générique (`SMS_WEBHOOK_URL`).
17. Durée de validité d'un lien de paiement, réglable à 24 h ?
18. Notification serveur pour un paiement par lien créé hors formulaire du
    site, et référence transmise pour relier le paiement au rendez-vous.
19. Traitement d'un paiement après expiration du lien.

## Activation (une fois les informations reçues)

Variables Vercel (Production, et Preview avec les valeurs test) :
`MONETICO_PAIEMENT_VISIO_ACTIF=1`, `MONETICO_MODE=test|production`,
`MONETICO_TPE`, `MONETICO_SOCIETE`, `MONETICO_CLE_SECURITE`, `VISIO_LIEN`,
`SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN`, `SMS_EXPEDITEUR`, `CRON_SECRET`.

Ordre : sandbox d'abord (paiement accepté, refus, expiration, doublon de
notification), puis production après validation CIC.
