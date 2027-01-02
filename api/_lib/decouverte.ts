import { enIso, requete, type Ligne } from "./db.js";
import type { EvenementAgenda } from "./google.js";

/**
 * Séance découverte offerte : une seule fois par personne.
 *
 * Le registre est en base (table discovery_bookings), pas seulement dans
 * Google Agenda : deux réservations simultanées sur deux créneaux différents
 * ne peuvent pas passer toutes les deux, grâce aux index uniques partiels sur
 * l'e-mail et le téléphone normalisés (statut « confirmee » uniquement).
 * Une découverte annulée avant d'avoir lieu, ou retirée manuellement depuis
 * l'administration, libère donc la personne.
 */

export const MESSAGE_DECOUVERTE_DEJA_UTILISEE =
  "Vous avez déjà bénéficié de votre séance découverte offerte. Pour continuer votre accompagnement, vous pouvez réserver une séance individuelle.";
export const LIEN_SEANCE_INDIVIDUELLE = "/rendez-vous?type=seance";

/** E-mail comparable : sans espaces, en minuscules. */
export function normaliserEmail(email: string): string {
  return email.replace(/\s+/g, "").toLowerCase();
}

/**
 * Téléphone comparable : espaces, points, tirets et parenthèses retirés.
 * Les formes françaises 06…, +336… et 00336… donnent le même résultat.
 */
export function normaliserTelephone(telephone: string): string {
  const propre = telephone.replace(/[\s().-]/g, "");
  const chiffres = propre.replace(/\D/g, "");
  if (propre.startsWith("+33") && chiffres.length === 11) return `+${chiffres}`;
  if (chiffres.startsWith("0033") && chiffres.length === 13) return `+${chiffres.slice(2)}`;
  if (chiffres.startsWith("33") && chiffres.length === 11) return `+${chiffres}`;
  if (chiffres.startsWith("0") && chiffres.length === 10) return `+33${chiffres.slice(1)}`;
  return propre.startsWith("+") ? `+${chiffres}` : chiffres;
}

export type DecouverteUtilisee = {
  id: string;
  nom: string;
  email: string;
  telephone: string;
  debut: string;
  fin: string;
  creeLe: string;
};

const versDecouverte = (l: Ligne): DecouverteUtilisee => ({
  id: String(l.id),
  nom: String(l.client_name ?? ""),
  email: String(l.client_email ?? ""),
  telephone: String(l.client_phone ?? ""),
  debut: enIso(l.starts_at),
  fin: enIso(l.ends_at),
  creeLe: enIso(l.created_at),
});

const COLONNES = "id, client_name, client_email, client_phone, starts_at, ends_at, created_at";

/** Découverte déjà confirmée (non annulée, non retirée) pour cet e-mail ou ce téléphone. */
export async function decouverteDejaUtilisee(
  email: string,
  telephone: string,
  cleIdempotence?: string,
): Promise<DecouverteUtilisee | null> {
  const lignes = await requete(
    `SELECT ${COLONNES} FROM discovery_bookings
     WHERE status = 'confirmee'
       AND (email_normalized = $1 OR phone_normalized = $2)
       AND ($3::text IS NULL OR idempotency_key IS DISTINCT FROM $3)
     ORDER BY starts_at
     LIMIT 1`,
    [normaliserEmail(email), normaliserTelephone(telephone), cleIdempotence ?? null],
  );
  return lignes[0] ? versDecouverte(lignes[0]) : null;
}

export type EntreeDecouverte = {
  nom: string;
  email: string;
  telephone: string;
  creneauId: string;
  evenementId: string;
  cleIdempotence: string;
  debut: string;
  fin: string;
};

/**
 * Enregistre la découverte confirmée. Renvoie l'enregistrement, ou null si
 * une autre découverte confirmée existe déjà pour le même e-mail ou le même
 * téléphone (course entre deux réservations simultanées : l'index unique
 * tranche, le perdant doit annuler son événement Google).
 * Un réessai de la même demande (même clé ou même événement) renvoie
 * l'enregistrement existant sans conflit.
 */
export async function enregistrerDecouverte(e: EntreeDecouverte): Promise<DecouverteUtilisee | null> {
  const lignes = await requete(
    `INSERT INTO discovery_bookings (
       email_normalized, phone_normalized, client_name, client_email, client_phone,
       slot_id, google_event_id, idempotency_key, starts_at, ends_at, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'confirmee')
     ON CONFLICT DO NOTHING
     RETURNING ${COLONNES}`,
    [
      normaliserEmail(e.email),
      normaliserTelephone(e.telephone),
      e.nom,
      e.email,
      e.telephone,
      e.creneauId,
      e.evenementId,
      e.cleIdempotence,
      e.debut,
      e.fin,
    ],
  );
  if (lignes[0]) return versDecouverte(lignes[0]);

  const existantes = await requete(
    `SELECT ${COLONNES} FROM discovery_bookings
     WHERE status = 'confirmee' AND (idempotency_key = $1 OR google_event_id = $2)
     LIMIT 1`,
    [e.cleIdempotence, e.evenementId],
  );
  return existantes[0] ? versDecouverte(existantes[0]) : null;
}

/** Liste admin : personnes ayant déjà utilisé leur découverte (non annulée, non retirée). */
export async function listerDecouvertes(): Promise<DecouverteUtilisee[]> {
  const lignes = await requete(
    `SELECT ${COLONNES} FROM discovery_bookings
     WHERE status = 'confirmee'
     ORDER BY starts_at DESC`,
  );
  return lignes.map(versDecouverte);
}

/** Retrait manuel par l'administration : la personne pourra réserver une nouvelle découverte. */
export async function retirerDecouverte(id: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return false;
  const lignes = await requete(
    `UPDATE discovery_bookings
     SET status = 'retiree', updated_at = now()
     WHERE id = $1 AND status = 'confirmee'
     RETURNING id`,
    [id],
  );
  return lignes.length > 0;
}

/**
 * Annulation d'un rendez-vous découverte avant qu'il ait lieu : la personne
 * peut en réserver un autre. Une découverte déjà passée reste comptée.
 */
export async function annulerDecouverte(creneauId: string, evenementId: string): Promise<boolean> {
  const lignes = await requete(
    `UPDATE discovery_bookings
     SET status = 'annulee', updated_at = now()
     WHERE status = 'confirmee'
       AND starts_at > now()
       AND (slot_id::text = $1 OR google_event_id = $2)
     RETURNING id`,
    [creneauId, evenementId],
  );
  return lignes.length > 0;
}

const CLE_SYNCHRO = "discovery_backfill_v1";

/**
 * Import unique des découvertes déjà réservées via le site avant la mise en
 * place du registre (événements Google « Séance découverte » avec les
 * coordonnées du client). Sans cet import, une personne ayant déjà eu sa
 * découverte pourrait en réserver une deuxième dès le déploiement.
 * L'import ne se fait qu'une fois : un retrait manuel ultérieur n'est donc
 * jamais réimporté.
 */
export async function synchroniserDecouvertes(evenements: EvenementAgenda[]): Promise<number> {
  const deja = await requete(`SELECT key FROM site_settings WHERE key = $1`, [CLE_SYNCHRO]);
  if (deja.length > 0) return 0;

  let importees = 0;
  for (const e of evenements) {
    if (!e.client?.email || !e.client.telephone || !e.creneauId) continue;
    if (!e.titre.includes("Séance découverte")) continue;
    const lignes = await requete(
      `INSERT INTO discovery_bookings (
         email_normalized, phone_normalized, client_name, client_email, client_phone,
         slot_id, google_event_id, idempotency_key, starts_at, ends_at, status
       )
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'confirmee'
       WHERE NOT EXISTS (
         SELECT 1 FROM discovery_bookings
         WHERE status = 'retiree' AND (email_normalized = $1 OR phone_normalized = $2)
       )
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        normaliserEmail(e.client.email),
        normaliserTelephone(e.client.telephone),
        e.client.nom,
        e.client.email,
        e.client.telephone,
        e.creneauId,
        e.id,
        e.cleIdempotence,
        new Date(e.debut).toISOString(),
        new Date(e.fin).toISOString(),
      ],
    );
    importees += lignes.length;
  }

  await requete(
    `INSERT INTO site_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO NOTHING`,
    [CLE_SYNCHRO, JSON.stringify({ importees, le: new Date().toISOString() })],
  );
  return importees;
}

/** Vrai si l'import historique a déjà été fait (évite de relire tout l'agenda à chaque réservation). */
export async function synchroDecouvertesFaite(): Promise<boolean> {
  const lignes = await requete(`SELECT key FROM site_settings WHERE key = $1`, [CLE_SYNCHRO]);
  return lignes.length > 0;
}
