import { createHash, randomBytes } from "node:crypto";
import { enIso, requete, type Ligne } from "./db.js";
import type { StatutPaiement } from "../../shared/paiement.js";

/**
 * Demandes de paiement visio (table payment_requests).
 * - Une demande « en_attente » bloque le créneau (index unique partiel).
 * - Passée l'échéance sans paiement, elle passe « expire » et libère le
 *   créneau ; la cliente est prévenue par l'appelant (SMS/e-mail).
 * - Le jeton du lien de paiement n'existe en base qu'en empreinte SHA-256.
 */

export type DemandePaiement = {
  id: string;
  reference: string;
  creneauId: string;
  cleIdempotence: string;
  nom: string;
  email: string;
  telephone: string;
  message: string;
  montantCentimes: number;
  statut: StatutPaiement;
  debut: string;
  fin: string;
  expireLe: string;
  smsEnvoye: boolean;
  evenementId: string | null;
  creeLe: string;
};

const COLONNES =
  "id, reference, slot_id, idempotency_key, client_name, client_email, client_phone, client_message, " +
  "amount_cents, status, starts_at, ends_at, expires_at, sms_sent, google_event_id, created_at";

const versDemande = (l: Ligne): DemandePaiement => ({
  id: String(l.id),
  reference: String(l.reference),
  creneauId: String(l.slot_id),
  cleIdempotence: String(l.idempotency_key),
  nom: String(l.client_name ?? ""),
  email: String(l.client_email ?? ""),
  telephone: String(l.client_phone ?? ""),
  message: String(l.client_message ?? ""),
  montantCentimes: Number(l.amount_cents),
  statut: l.status as StatutPaiement,
  debut: enIso(l.starts_at),
  fin: enIso(l.ends_at),
  expireLe: enIso(l.expires_at),
  smsEnvoye: l.sms_sent === true,
  evenementId: l.google_event_id ? String(l.google_event_id) : null,
  creeLe: enIso(l.created_at),
});

export const empreinteJeton = (jeton: string) => createHash("sha256").update(jeton).digest("hex");
export const nouveauJeton = () => randomBytes(32).toString("base64url");

/** Référence Monetico : 12 caractères alphanumériques (conseil doc : lisible sur la remise). */
export function nouvelleReference(): string {
  return `OR${randomBytes(5).toString("hex").toUpperCase()}`;
}

export async function creerDemandePaiement(entree: {
  reference: string;
  creneauId: string;
  cleIdempotence: string;
  jeton: string;
  nom: string;
  email: string;
  telephone: string;
  message: string;
  montantCentimes: number;
  debut: string;
  fin: string;
  expireLe: string;
}): Promise<DemandePaiement | null> {
  const lignes = await requete(
    `INSERT INTO payment_requests (
       reference, slot_id, idempotency_key, token_hash, client_name, client_email,
       client_phone, client_message, amount_cents, status, starts_at, ends_at, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'en_attente', $10, $11, $12)
     ON CONFLICT DO NOTHING
     RETURNING ${COLONNES}`,
    [
      entree.reference,
      entree.creneauId,
      entree.cleIdempotence,
      empreinteJeton(entree.jeton),
      entree.nom,
      entree.email,
      entree.telephone,
      entree.message,
      entree.montantCentimes,
      entree.debut,
      entree.fin,
      entree.expireLe,
    ],
  );
  return lignes[0] ? versDemande(lignes[0]) : null;
}

export async function demandeParCle(cleIdempotence: string): Promise<DemandePaiement | null> {
  const lignes = await requete(`SELECT ${COLONNES} FROM payment_requests WHERE idempotency_key = $1`, [cleIdempotence]);
  return lignes[0] ? versDemande(lignes[0]) : null;
}

export async function demandeParReference(reference: string): Promise<DemandePaiement | null> {
  const lignes = await requete(`SELECT ${COLONNES} FROM payment_requests WHERE reference = $1`, [reference]);
  return lignes[0] ? versDemande(lignes[0]) : null;
}

/** Demande accessible par le lien reçu par SMS : référence + jeton doivent correspondre. */
export async function demandeParLien(reference: string, jeton: string): Promise<DemandePaiement | null> {
  if (!reference || !jeton) return null;
  const lignes = await requete(
    `SELECT ${COLONNES} FROM payment_requests WHERE reference = $1 AND token_hash = $2`,
    [reference, empreinteJeton(jeton)],
  );
  return lignes[0] ? versDemande(lignes[0]) : null;
}

/** Renouvelle le jeton (réessai de la même demande : l'ancien lien SMS ne vaut plus). */
export async function renouvelerJeton(id: string, jeton: string): Promise<void> {
  await requete(`UPDATE payment_requests SET token_hash = $2, updated_at = now() WHERE id = $1 AND status = 'en_attente'`, [
    id,
    empreinteJeton(jeton),
  ]);
}

export async function marquerSmsEnvoye(id: string): Promise<void> {
  await requete(`UPDATE payment_requests SET sms_sent = true, updated_at = now() WHERE id = $1`, [id]);
}

/** Créneaux bloqués par un paiement en attente non expiré. */
export async function creneauxBloquesPaiement(): Promise<Set<string>> {
  const lignes = await requete(
    `SELECT slot_id FROM payment_requests WHERE status = 'en_attente' AND expires_at > now()`,
  );
  return new Set(lignes.map((l) => String(l.slot_id)));
}

export async function paiementEnAttentePourCreneau(creneauId: string): Promise<boolean> {
  const lignes = await requete(
    `SELECT id FROM payment_requests WHERE slot_id = $1 AND status = 'en_attente' AND expires_at > now() LIMIT 1`,
    [creneauId],
  );
  return lignes.length > 0;
}

/**
 * Expire les demandes en attente dont l'échéance est passée et renvoie
 * celles qui viennent d'expirer (pour prévenir les clientes). Atomique :
 * deux appels simultanés ne renvoient jamais la même demande.
 */
export async function expirerDemandesPaiement(): Promise<DemandePaiement[]> {
  const lignes = await requete(
    `UPDATE payment_requests SET status = 'expire', updated_at = now()
     WHERE status = 'en_attente' AND expires_at <= now()
     RETURNING ${COLONNES}`,
  );
  return lignes.map(versDemande);
}

/**
 * Marque payée (notification Monetico vérifiée). Renvoie la demande si la
 * transition a eu lieu, null si déjà payée/annulée. Une demande expirée
 * payée en retard passe « paye_a_rembourser » si le créneau n'est plus
 * libre, sinon « paye » : tranché par l'appelant via `creneauEncoreLibre`.
 */
export async function marquerPayee(
  reference: string,
  codeRetour: string,
  numauto: string | null,
  creneauEncoreLibre: boolean,
): Promise<DemandePaiement | null> {
  const lignes = await requete(
    `UPDATE payment_requests
     SET status = CASE WHEN status = 'expire' AND NOT $4 THEN 'paye_a_rembourser' ELSE 'paye' END,
         monetico_code_retour = $2, monetico_numauto = $3, paid_at = now(), updated_at = now()
     WHERE reference = $1 AND status IN ('en_attente', 'expire')
     RETURNING ${COLONNES}`,
    [reference, codeRetour, numauto, creneauEncoreLibre],
  );
  return lignes[0] ? versDemande(lignes[0]) : null;
}

export async function attacherEvenement(id: string, evenementId: string): Promise<void> {
  await requete(`UPDATE payment_requests SET google_event_id = $2, updated_at = now() WHERE id = $1`, [id, evenementId]);
}

/** Annulation admin d'un rendez-vous visio payé : trace le statut (remboursement hors site). */
export async function annulerPaiementPourCreneau(creneauId: string): Promise<boolean> {
  const lignes = await requete(
    `UPDATE payment_requests SET status = 'annule', updated_at = now()
     WHERE slot_id = $1 AND status IN ('en_attente', 'paye')
     RETURNING id`,
    [creneauId],
  );
  return lignes.length > 0;
}
