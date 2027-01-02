/**
 * Accès à la base Postgres.
 * - Production : Neon (variable DATABASE_URL), via le pilote HTTP serverless.
 * - Développement sans DATABASE_URL : base locale embarquée (PGlite) dans `.data/pglite`.
 * Les tables sont créées automatiquement au premier appel (voir aussi db/schema.sql).
 */

export type Ligne = Record<string, unknown>;
type Executeur = (texte: string, params: unknown[]) => Promise<Ligne[]>;

export type ModeBase = "neon" | "local" | "aucune";

export function modeBase(): ModeBase {
  if (process.env.DATABASE_URL) return "neon";
  if (!process.env.VERCEL && process.env.NODE_ENV !== "production") return "local";
  return "aucune";
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS booking_slots (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    starts_at     timestamptz NOT NULL,
    ends_at       timestamptz NOT NULL,
    slot_type     text NOT NULL CHECK (slot_type IN ('decouverte', 'seance')),
    enabled       boolean NOT NULL DEFAULT true,
    claimed_until timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT booking_slots_ordre CHECK (ends_at > starts_at),
    CONSTRAINT booking_slots_pas_de_chevauchement EXCLUDE USING gist (tstzrange(starts_at, ends_at) WITH &&)
  )`,
  `ALTER TABLE booking_slots ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true`,
  `CREATE INDEX IF NOT EXISTS booking_slots_starts_at_idx ON booking_slots (starts_at)`,
  `CREATE TABLE IF NOT EXISTS site_settings (
    key        text PRIMARY KEY,
    value      jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  // Idempotence des réservations : une clé = une seule demande, sans données personnelles
  // (empreinte de la demande seulement). Permet de rejouer une réponse sans double rendez-vous.
  `CREATE TABLE IF NOT EXISTS booking_requests (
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
  )`,
    // Séance découverte offerte : une seule fois par personne (e-mail ou téléphone normalisés).
  // Index uniques partiels : seules les découvertes confirmées bloquent ; annulée ou
  // retirée manuellement depuis l'admin, la personne est libérée.
  `CREATE TABLE IF NOT EXISTS discovery_bookings (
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
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_email_unique
     ON discovery_bookings (email_normalized) WHERE status = 'confirmee'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_phone_unique
     ON discovery_bookings (phone_normalized) WHERE status = 'confirmee'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_event_unique
     ON discovery_bookings (google_event_id) WHERE google_event_id IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS discovery_bookings_idempotency_unique
     ON discovery_bookings (idempotency_key) WHERE idempotency_key IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS discovery_bookings_starts_at_idx ON discovery_bookings (starts_at)`,

  // Paiement d'avance des séances en visioconférence (Monetico CIC).
  // Une demande en attente bloque le créneau jusqu'à son échéance ; passé
  // l'échéance sans paiement, elle expire et le créneau est libéré.
  // Le jeton du lien de paiement n'est stocké qu'en empreinte SHA-256.
  `CREATE TABLE IF NOT EXISTS payment_requests (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reference        text NOT NULL UNIQUE,
    slot_id          uuid NOT NULL,
    idempotency_key  text NOT NULL UNIQUE,
    token_hash       text NOT NULL,
    client_name      text NOT NULL,
    client_email     text NOT NULL,
    client_phone     text NOT NULL,
    client_message   text NOT NULL DEFAULT '',
    amount_cents     integer NOT NULL CHECK (amount_cents > 0),
    currency         text NOT NULL DEFAULT 'EUR',
    status           text NOT NULL CHECK (status IN ('en_attente', 'paye', 'expire', 'annule', 'paye_a_rembourser')),
    starts_at        timestamptz NOT NULL,
    ends_at          timestamptz NOT NULL,
    expires_at       timestamptz NOT NULL,
    sms_sent         boolean NOT NULL DEFAULT false,
    google_event_id  text,
    monetico_code_retour text,
    monetico_numauto text,
    paid_at          timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS payment_requests_slot_pending_unique
     ON payment_requests (slot_id) WHERE status = 'en_attente'`,
  `CREATE INDEX IF NOT EXISTS payment_requests_expires_at_idx
     ON payment_requests (expires_at) WHERE status = 'en_attente'`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key        text PRIMARY KEY,
    count      integer NOT NULL,
    expires_at timestamptz NOT NULL
  )`,
];

function migrerAnciensCreneaux(exec: Executeur): Promise<Ligne[]> {
  const fuseau = (process.env.BOOKING_TIME_ZONE || "Europe/Paris").replaceAll("'", "''");

  return exec(
    `DO $migration$
    DECLARE
      fuseau text := '${fuseau}';
      ancien record;
      debut timestamptz;
      fin timestamptz;
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtext('orane:legacy-cleanup-v1'));

      CREATE TABLE IF NOT EXISTS public.site_settings (
        key        text PRIMARY KEY,
        value      jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      -- Ancien schéma : booking_slots portait slot_date/start_time/end_time.
      IF to_regclass('public.booking_slots') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'booking_slots' AND column_name = 'slot_date'
        )
        AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'booking_slots' AND column_name = 'starts_at'
        )
      THEN
        IF to_regclass('public.booking_slots_legacy') IS NOT NULL THEN
          RAISE EXCEPTION 'Les tables booking_slots et booking_slots_legacy existent toutes deux; migration automatique interrompue.';
        END IF;
        ALTER TABLE public.booking_slots RENAME TO booking_slots_legacy;
      END IF;

      CREATE TABLE IF NOT EXISTS public.booking_slots (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        starts_at     timestamptz NOT NULL,
        ends_at       timestamptz NOT NULL,
        slot_type     text NOT NULL CHECK (slot_type IN ('decouverte', 'seance')),
        enabled       boolean NOT NULL DEFAULT true,
        claimed_until timestamptz,
        created_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT booking_slots_ordre CHECK (ends_at > starts_at),
        CONSTRAINT booking_slots_pas_de_chevauchement EXCLUDE USING gist (tstzrange(starts_at, ends_at) WITH &&)
      );
      ALTER TABLE public.booking_slots ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;

      -- Archive JSON avant suppression : aucune donnée legacy n'est perdue,
      -- mais les anciennes tables ne restent pas exposées ni divergentes.
      IF to_regclass('public.booking_slots_legacy') IS NOT NULL THEN
        INSERT INTO public.site_settings (key, value)
        SELECT 'legacy_booking_slots_archive',
               jsonb_build_object(
                 'archived_at', now(),
                 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.booking_slots_legacy t), '[]'::jsonb)
               )
        ON CONFLICT (key) DO NOTHING;

        -- Les créneaux déjà transférés par la version précédente ne sont pas recopiés :
        -- ils ont pu être supprimés depuis l'admin entre-temps.
        CREATE TABLE IF NOT EXISTS public.booking_slots_legacy_migrations (
          legacy_id   integer PRIMARY KEY,
          status      text NOT NULL,
          migrated_at timestamptz NOT NULL DEFAULT now()
        );

        FOR ancien IN
          SELECT l.slot_date, l.start_time, l.end_time, l.enabled
          FROM public.booking_slots_legacy l
          WHERE NOT EXISTS (
            SELECT 1 FROM public.booking_slots_legacy_migrations m WHERE m.legacy_id = l.id
          )
          ORDER BY l.slot_date, l.start_time
        LOOP
          IF ancien.end_time > ancien.start_time THEN
            debut := (ancien.slot_date + ancien.start_time) AT TIME ZONE fuseau;
            fin := (ancien.slot_date + ancien.end_time) AT TIME ZONE fuseau;
            IF NOT EXISTS (
              SELECT 1 FROM public.booking_slots
              WHERE tstzrange(starts_at, ends_at) && tstzrange(debut, fin)
            ) THEN
              INSERT INTO public.booking_slots (starts_at, ends_at, slot_type, enabled)
              VALUES (debut, fin, 'seance', ancien.enabled);
            END IF;
          END IF;
        END LOOP;

        DROP TABLE public.booking_slots_legacy;
      END IF;

      IF to_regclass('public.pricing_plans') IS NOT NULL THEN
        INSERT INTO public.site_settings (key, value)
        SELECT 'legacy_pricing_plans_archive',
               jsonb_build_object(
                 'archived_at', now(),
                 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.pricing_plans t), '[]'::jsonb)
               )
        ON CONFLICT (key) DO NOTHING;
        DROP TABLE public.pricing_plans;
      END IF;

      DROP TABLE IF EXISTS public.booking_slots_legacy_migrations;

      IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        INSERT INTO public.site_settings (key, value)
        SELECT 'legacy_schema_migrations_archive',
               jsonb_build_object(
                 'archived_at', now(),
                 'rows', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.schema_migrations t), '[]'::jsonb)
               )
        ON CONFLICT (key) DO NOTHING;
        DROP TABLE public.schema_migrations;
      END IF;
    END
    $migration$;`,
    [],
  );
}

let executeur: Promise<Executeur> | null = null;
let schemaPret: Promise<void> | null = null;

async function creerExecuteur(): Promise<Executeur> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(url);
    return async (texte, params) => (await sql.query(texte, params)) as Ligne[];
  }
  if (modeBase() === "local") {
    const nomPaquet = "@electric-sql/pglite"; // nom en variable : jamais embarqué dans les fonctions Vercel
    const { PGlite } = await import(/* @vite-ignore */ nomPaquet).catch(() => {
      throw new Error(
        "DATABASE_URL n'est pas défini et la base locale n'est pas installée : renseignez DATABASE_URL dans .env.local (connexion Neon) ou lancez « pnpm add -D @electric-sql/pglite ».",
      );
    });
    const dossier = process.env.PGLITE_DIR ?? ".data/pglite";
    const { mkdir } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    await mkdir(dirname(dossier), { recursive: true });
    const base = new PGlite(dossier);
    await base.waitReady;
    return async (texte, params) => (await base.query(texte, params)).rows as Ligne[];
  }
  throw new Error("DATABASE_URL n'est pas défini");
}

async function creerSchema(exec: Executeur): Promise<void> {
  try {
    await migrerAnciensCreneaux(exec);
  } catch (erreur) {
    await migrerAnciensCreneaux(exec).catch(() => {
      throw erreur;
    });
  }

  for (const instruction of SCHEMA) {
    try {
      await exec(instruction, []);
    } catch (erreur) {
      // Deux démarrages simultanés peuvent se disputer la création : on réessaie une fois.
      await exec(instruction, []).catch(() => {
        throw erreur;
      });
    }
  }
}

/** Exécute une requête paramétrée ($1, $2…) et renvoie les lignes. */
export async function requete(texte: string, params: unknown[] = []): Promise<Ligne[]> {
  executeur ??= creerExecuteur();
  const exec = await executeur.catch((erreur) => {
    executeur = null;
    throw erreur;
  });
  schemaPret ??= creerSchema(exec).catch((erreur) => {
    schemaPret = null;
    throw erreur;
  });
  await schemaPret;
  return exec(texte, params);
}

export const enIso = (v: unknown): string => new Date(v as string | number | Date).toISOString();
