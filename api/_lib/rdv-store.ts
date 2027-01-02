import { TYPES_CRENEAU, type Creneau, type TypeCreneau } from "../../shared/rdv.js";
import "./config.js";
import { enIso, requete, type Ligne } from "./db.js";

/** Créneaux proposés par le coach (table booking_slots). Les réservations, elles, vivent dans Google Agenda. */

const versCreneau = (l: Ligne): Creneau => ({
  id: String(l.id),
  debut: enIso(l.starts_at),
  fin: enIso(l.ends_at),
  type: (TYPES_CRENEAU.includes(l.slot_type as TypeCreneau) ? l.slot_type : "seance") as TypeCreneau,
  actif: l.enabled !== false,
});

const COLONNES = "id, starts_at, ends_at, slot_type, enabled";

/** Créneaux commençant entre deux instants (ISO), triés par date. `libresDeVerrou` masque ceux en cours de réservation. */
export async function lireCreneauxEntre(
  debutIso: string,
  finIso: string,
  libresDeVerrou = false,
  actifsSeulement = false,
): Promise<Creneau[]> {
  const lignes = await requete(
    `SELECT ${COLONNES} FROM booking_slots
     WHERE starts_at >= $1 AND starts_at < $2
       ${actifsSeulement ? "AND enabled = true" : ""}
       ${libresDeVerrou ? "AND (claimed_until IS NULL OR claimed_until < now())" : ""}
     ORDER BY starts_at`,
    [debutIso, finIso],
  );
  return lignes.map(versCreneau);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const idValide = (id: string) => UUID.test(id);

export async function lireCreneau(id: string, inclureInactif = false): Promise<Creneau | null> {
  if (!idValide(id)) return null;
  const lignes = await requete(
    `SELECT ${COLONNES} FROM booking_slots WHERE id = $1 ${inclureInactif ? "" : "AND enabled = true"}`,
    [id],
  );
  return lignes[0] ? versCreneau(lignes[0]) : null;
}

/** Insère les créneaux ; ceux qui chevauchent un créneau existant sont ignorés (contrainte d'exclusion). */
export async function creerCreneaux(plages: { debut: number; fin: number }[], type: TypeCreneau): Promise<{ crees: number; ignores: number }> {
  const debuts = plages.map((p) => new Date(p.debut).toISOString());
  const fins = plages.map((p) => new Date(p.fin).toISOString());
  const lignes = await requete(
    `INSERT INTO booking_slots (starts_at, ends_at, slot_type)
     SELECT s, e, $3 FROM unnest($1::timestamptz[], $2::timestamptz[]) AS t(s, e)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [debuts, fins, type],
  );
  return { crees: lignes.length, ignores: plages.length - lignes.length };
}

/** Active ou désactive un créneau. Un créneau désactivé reste visible (et réactivable) dans l'admin. */
export async function definirActifCreneau(id: string, actif: boolean): Promise<boolean> {
  if (!idValide(id)) return false;
  return (await requete(`UPDATE booking_slots SET enabled = $2 WHERE id = $1 RETURNING id`, [id, actif])).length > 0;
}

export async function supprimerCreneau(id: string): Promise<boolean> {
  if (!idValide(id)) return false;
  return (await requete(`DELETE FROM booking_slots WHERE id = $1 RETURNING id`, [id])).length > 0;
}

/** Supprime les créneaux terminés depuis plus de 7 jours. */
export async function purgerAnciensCreneaux(): Promise<void> {
  await requete(`DELETE FROM booking_slots WHERE ends_at < now() - interval '7 days'`);
  await requete(`DELETE FROM booking_requests WHERE created_at < now() - interval '180 days'`);
  // Registre des découvertes : conservé 5 ans après la séance (voir politique de confidentialité).
  await requete(`DELETE FROM discovery_bookings WHERE starts_at < now() - interval '5 years'`);
}

/**
 * Verrou de 60 secondes pris pendant une réservation (vérification Google + création de l'événement) :
 * deux visiteurs ne peuvent pas réserver le même créneau en même temps. Renvoie false s'il est déjà pris.
 */
export async function prendreVerrou(id: string, secondes = 60): Promise<boolean> {
  if (!idValide(id)) return false;
  const lignes = await requete(
    `UPDATE booking_slots SET claimed_until = now() + make_interval(secs => $2)
     WHERE id = $1 AND (claimed_until IS NULL OR claimed_until < now()) RETURNING id`,
    [id, secondes],
  );
  return lignes.length > 0;
}

export async function libererVerrou(id: string): Promise<void> {
  if (idValide(id)) await requete(`UPDATE booking_slots SET claimed_until = NULL WHERE id = $1`, [id]);
}

/* ------------------------------------------------------------------ */
/* Idempotence des réservations (table booking_requests)               */
/* ------------------------------------------------------------------ */

export type StatutDemande = "en_cours" | "confirmee" | "echouee";

export type DemandeEnregistree = {
  cle: string;
  creneauId: string;
  empreinte: string;
  statut: StatutDemande;
  eventId: string | null;
  debut: string;
  fin: string;
  type: TypeCreneau;
  majLe: string;
};

const versDemande = (l: Ligne): DemandeEnregistree => ({
  cle: String(l.idempotency_key),
  creneauId: String(l.slot_id),
  empreinte: String(l.request_hash),
  statut: l.status as StatutDemande,
  eventId: l.google_event_id ? String(l.google_event_id) : null,
  debut: enIso(l.starts_at),
  fin: enIso(l.ends_at),
  type: (TYPES_CRENEAU.includes(l.slot_type as TypeCreneau) ? l.slot_type : "seance") as TypeCreneau,
  majLe: enIso(l.updated_at),
});

const COLONNES_DEMANDE =
  "idempotency_key, slot_id, request_hash, status, google_event_id, starts_at, ends_at, slot_type, updated_at";

export async function lireDemande(cle: string): Promise<DemandeEnregistree | null> {
  const lignes = await requete(`SELECT ${COLONNES_DEMANDE} FROM booking_requests WHERE idempotency_key = $1`, [cle]);
  return lignes[0] ? versDemande(lignes[0]) : null;
}

/**
 * Réclame une clé d'idempotence (insertion atomique, contrainte unique sur la clé).
 * Renvoie la demande si c'est un premier essai, `null` si la clé existe déjà.
 */
export async function reclamerDemande(d: {
  cle: string;
  creneauId: string;
  empreinte: string;
  debut: string;
  fin: string;
  type: TypeCreneau;
}): Promise<DemandeEnregistree | null> {
  const lignes = await requete(
    `INSERT INTO booking_requests (idempotency_key, slot_id, request_hash, status, starts_at, ends_at, slot_type)
     VALUES ($1, $2, $3, 'en_cours', $4, $5, $6)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING ${COLONNES_DEMANDE}`,
    [d.cle, d.creneauId, d.empreinte, d.debut, d.fin, d.type],
  );
  return lignes[0] ? versDemande(lignes[0]) : null;
}

/**
 * Reprend une demande échouée, ou bloquée en cours depuis plus de 2 minutes
 * (réponse perdue, processus interrompu). Renvoie false si un essai récent est en cours.
 */
export async function reprendreDemande(cle: string): Promise<boolean> {
  const lignes = await requete(
    `UPDATE booking_requests SET status = 'en_cours', updated_at = now()
     WHERE idempotency_key = $1
       AND (status = 'echouee' OR (status = 'en_cours' AND updated_at < now() - interval '2 minutes'))
     RETURNING idempotency_key`,
    [cle],
  );
  return lignes.length > 0;
}

export async function marquerDemande(cle: string, statut: StatutDemande, eventId?: string): Promise<void> {
  await requete(
    `UPDATE booking_requests
     SET status = $2, google_event_id = COALESCE($3, google_event_id), updated_at = now()
     WHERE idempotency_key = $1`,
    [cle, statut, eventId ?? null],
  );
}
