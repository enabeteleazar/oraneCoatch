/**
 * Paiement d'avance des séances individuelles en visioconférence (Monetico CIC).
 * Constantes et textes partagés entre le site et l'API.
 *
 * Le dispositif est inactif tant que MONETICO_PAIEMENT_VISIO_ACTIF n'est pas
 * positionné côté serveur (voir docs/MONETICO-CIC.md) : domicile et séance
 * découverte ne sont jamais concernés.
 */

export const DELAI_PAIEMENT_HEURES = 24;
export const ANNULATION_GRATUITE_HEURES = 48;

export const CONDITIONS_ANNULATION =
  "Annulation ou report gratuit jusqu'à 48 h avant la séance : pour une visioconférence déjà réglée, remboursement intégral ou report. " +
  "À moins de 48 h, ou en cas d'absence sans prévenir, la séance est due, sauf empêchement réel et justifié vu ensemble.";

export const TEXTE_PAIEMENT_VISIO =
  "Séance en visioconférence : un lien de paiement sécurisé vous est envoyé par SMS. " +
  "Le rendez-vous n'est confirmé qu'après réception du paiement, à effectuer sous 24 h. " +
  "Sans paiement dans ce délai, le créneau est libéré. Le lien de visioconférence vous est envoyé après confirmation.";

/**
 * Échéance de paiement : 24 h après la demande, sans dépasser 1 h avant le
 * début de la séance (un créneau réservé à moins de 25 h reste payable).
 */
export function echeancePaiement(demandeMs: number, debutSeanceMs: number): number {
  return Math.min(demandeMs + DELAI_PAIEMENT_HEURES * 3_600_000, debutSeanceMs - 3_600_000);
}

/** Vrai si l'annulation/report est encore gratuit (48 h ou plus avant la séance). */
export function annulationGratuite(debutSeanceMs: number, maintenantMs: number): boolean {
  return debutSeanceMs - maintenantMs >= ANNULATION_GRATUITE_HEURES * 3_600_000;
}

export type StatutPaiement =
  | "en_attente"
  | "paye"
  | "expire"
  | "annule"
  | "paye_a_rembourser";
