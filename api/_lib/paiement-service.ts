import { formaterHeure, formaterJourComplet, type Creneau } from "../../shared/rdv.js";
import { formaterPrix } from "../../shared/tarifs.js";
import { adresseNotification, envoyerEmail } from "./email.js";
import { emailConfirmationVisioPayee, emailNotification, emailPaiementExpire } from "./emails-rdv.js";
import { creerEvenement, evenementDuCreneau, occupations, chevauche } from "./google.js";
import { alerter } from "./notifier.js";
import { envoyerSms } from "./sms.js";
import {
  attacherEvenement,
  expirerDemandesPaiement,
  marquerPayee,
  type DemandePaiement,
} from "./paiement-store.js";
import { marquerDemande } from "./rdv-store.js";

/**
 * Suite d'un paiement visio : confirmation après paiement reçu, expiration
 * sans paiement. Le rendez-vous Google n'est créé qu'après paiement.
 */

const creneauDe = (d: DemandePaiement): Creneau => ({
  id: d.creneauId,
  debut: d.debut,
  fin: d.fin,
  type: "seance",
});
const clientDe = (d: DemandePaiement) => ({
  nom: d.nom,
  telephone: d.telephone,
  email: d.email,
  message: d.message,
});
const montant = (d: DemandePaiement) => formaterPrix(d.montantCentimes / 100);

/**
 * Paiement Monetico accepté et vérifié : marque payé, crée l'événement
 * Google, envoie confirmation (e-mail + SMS) avec lien de visioconférence
 * (VISIO_LIEN). Idempotent : une notification rejouée ne recrée rien.
 * Renvoie "confirme", "deja", "a_rembourser" ou "introuvable".
 */
export async function confirmerPaiementVisio(
  demande: DemandePaiement,
  codeRetour: string,
  numauto: string | null,
): Promise<"confirme" | "deja" | "a_rembourser"> {
  if (demande.statut === "paye") return "deja";

  // Payé après expiration : le créneau est-il encore libre ?
  let libre = true;
  if (demande.statut === "expire") {
    const occupees = await occupations(demande.debut, demande.fin).catch(() => []);
    libre = !occupees.some((o) => chevauche(o, demande.debut, demande.fin));
  }

  const payee = await marquerPayee(demande.reference, codeRetour, numauto, libre);
  if (!payee) return "deja";
  if (payee.statut === "paye_a_rembourser") {
    await alerter({
      jour: formaterJourComplet(payee.debut),
      heure: formaterHeure(payee.debut),
      type: "Paiement visio reçu après expiration, créneau repris : remboursement à faire",
      lien: "/admin",
    }).catch(() => undefined);
    return "a_rembourser";
  }

  const idEvenement = `orane${payee.reference.toLowerCase()}`;
  const existant = await evenementDuCreneau(payee.creneauId).catch(() => null);
  const evenementId =
    existant?.id ??
    (
      await creerEvenement({
        titre: `ORANE : ${payee.nom} (Séance individuelle en visioconférence, payée)`,
        description: [
          "Rendez-vous en visioconférence réservé et payé sur le site (Monetico).",
          `Nom : ${payee.nom}`,
          `Téléphone : ${payee.telephone}`,
          `E-mail : ${payee.email}`,
          `Référence paiement : ${payee.reference}`,
          ...(payee.message ? [`Message : ${payee.message}`] : []),
        ].join("\n"),
        debutIso: payee.debut,
        finIso: payee.fin,
        lieu: "Visioconférence",
        creneauId: payee.creneauId,
        client: clientDe(payee),
        idEvenement,
        cleIdempotence: payee.cleIdempotence,
      })
    ).id;
  await attacherEvenement(payee.id, evenementId);
  await marquerDemande(payee.cleIdempotence, "confirmee", evenementId).catch(() => undefined);

  const lienVisio = process.env.VISIO_LIEN?.trim() || null;
  const notification = adresseNotification();
  await Promise.all([
    envoyerEmail({
      ...emailConfirmationVisioPayee(creneauDe(payee), clientDe(payee), montant(payee), lienVisio),
      a: payee.email,
      repondreA: notification,
    }),
    notification
      ? envoyerEmail({ ...emailNotification(creneauDe(payee), clientDe(payee)), a: notification, repondreA: payee.email })
      : Promise.resolve(false),
    envoyerSms(
      payee.telephone,
      `ORANE : paiement recu, votre seance en visioconference du ${formaterJourComplet(payee.debut)} a ${formaterHeure(payee.debut)} est confirmee.` +
        (lienVisio ? ` Lien visio : ${lienVisio}` : " Le lien visio vous sera envoye par e-mail."),
    ),
    alerter({
      jour: formaterJourComplet(payee.debut),
      heure: formaterHeure(payee.debut),
      type: "Séance individuelle en visioconférence (payée)",
      lien: "/admin",
    }),
  ]).catch((erreur) => console.error("Notifications paiement visio impossibles", erreur));
  return "confirme";
}

/**
 * Expire les demandes sans paiement à échéance, libère les créneaux et
 * prévient chaque cliente par SMS et e-mail. Appelée en opportuniste
 * (lecture des créneaux, nouvelle réservation) et par le cron Vercel.
 */
export async function traiterExpirationsPaiement(): Promise<number> {
  const expirees = await expirerDemandesPaiement();
  for (const d of expirees) {
    await marquerDemande(d.cleIdempotence, "echouee").catch(() => undefined);
    await Promise.all([
      envoyerEmail({ ...emailPaiementExpire(creneauDe(d), clientDe(d)), a: d.email }),
      envoyerSms(
        d.telephone,
        `ORANE : sans paiement dans le delai, votre creneau en visioconference du ${formaterJourComplet(d.debut)} a ${formaterHeure(d.debut)} a ete libere. Vous pouvez reprendre rendez-vous sur le site.`,
      ),
    ]).catch((erreur) => console.error("Notification expiration paiement impossible", erreur));
  }
  return expirees.length;
}
