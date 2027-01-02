-- Schéma de la base Neon (Postgres).
-- Les tables sont créées automatiquement au premier appel de l'API : ce fichier sert de référence
-- (ou pour les créer à la main depuis la console SQL de Neon).
-- booking_slots est la seule table de créneaux. La migration de démarrage archive
-- puis supprime les anciennes tables legacy si elles existent encore.

-- Créneaux proposés par le coach. Les réservations réelles vivent dans Google Agenda :
-- un créneau est « réservé » lorsqu'un événement de l'agenda chevauche son horaire.
CREATE TABLE IF NOT EXISTS booking_slots (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  starts_at     timestamptz NOT NULL,
  ends_at       timestamptz NOT NULL,
  slot_type     text NOT NULL CHECK (slot_type IN ('decouverte', 'seance')),
  enabled       boolean NOT NULL DEFAULT true,
  claimed_until timestamptz,                 -- verrou de 60 s pendant une réservation en cours
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_slots_ordre CHECK (ends_at > starts_at),
  CONSTRAINT booking_slots_pas_de_chevauchement EXCLUDE USING gist (tstzrange(starts_at, ends_at) WITH &&)
);
CREATE INDEX IF NOT EXISTS booking_slots_starts_at_idx ON booking_slots (starts_at);


-- Réglages du site (tarifs modifiables depuis /admin).
CREATE TABLE IF NOT EXISTS site_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Séance découverte offerte : une seule fois par personne (e-mail ou téléphone
-- normalisés). Seules les découvertes confirmées bloquent (index uniques partiels) :
-- annulée avant d'avoir lieu ou retirée depuis l'admin, la personne est libérée.
CREATE TABLE IF NOT EXISTS discovery_bookings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_normalized text NOT NULL,
  phone_normalized text NOT NULL,
  client_name      text NOT NULL,
  client_email     text NOT NULL,
  client_phone     text NOT NULL,
  slot_id          uuid NOT NULL,
  google_event_id  text,
  idempotency_key  text,
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  status           text NOT NULL CHECK (status IN ('confirmee', 'annulee', 'retiree')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_email_unique
  ON discovery_bookings (email_normalized) WHERE status = 'confirmee';
CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_phone_unique
  ON discovery_bookings (phone_normalized) WHERE status = 'confirmee';
CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_event_unique
  ON discovery_bookings (google_event_id) WHERE google_event_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_idempotency_unique
  ON discovery_bookings (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS discovery_bookings_starts_at_idx ON discovery_bookings (starts_at);

-- Limitation des tentatives (connexion admin, réservations). Aucune adresse IP en clair : empreintes seulement.
CREATE TABLE IF NOT EXISTS rate_limits (
  key        text PRIMARY KEY,
  count      integer NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Idempotence des réservations : une clé (générée par le navigateur, conservée entre
-- les réessais) = une seule demande. Aucune donnée personnelle, empreinte seulement.
CREATE TABLE IF NOT EXISTS booking_requests (
  idempotency_key text PRIMARY KEY,
  slot_id         uuid NOT NULL,
  request_hash    text NOT NULL,
  status          text NOT NULL CHECK (status IN ('en_cours', 'confirmee', 'echouee')),
  google_event_id text,
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL,
  slot_type       text NOT NULL CHECK (slot_type IN ('decouverte', 'seance')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
