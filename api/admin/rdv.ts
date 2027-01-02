import "../_lib/config.js";
import { json } from "../_lib/http.js";
import { exigerAdmin } from "../_lib/auth.js";
import { modeStockage } from "../_lib/store.js";
import { agendaConfigure, evenementDuCreneau, supprimerEvenement } from "../_lib/google.js";
import { annulerDecouverte } from "../_lib/decouverte.js";
import { annulerPaiementPourCreneau } from "../_lib/paiement-store.js";
import { envoyerEmail } from "../_lib/email.js";
import { emailAnnulation } from "../_lib/emails-rdv.js";
import { libererVerrou, lireCreneau } from "../_lib/rdv-store.js";

/** Annule un rendez-vous (?id=<id du créneau>) : supprime l'événement Google Agenda et rouvre le créneau. */
export async function DELETE(request: Request) {
  const refus = exigerAdmin(request, true);
  if (refus) return refus;
  if (modeStockage() === "aucune" || !agendaConfigure()) return json({ erreur: "Base de données ou Google Agenda non configurés." }, { status: 503 });

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id || id.length > 64) return json({ erreur: "Créneau inconnu." }, { status: 400 });

  try {
    const evenement = await evenementDuCreneau(id);
    if (!evenement) return json({ erreur: "Aucun rendez-vous sur ce créneau." }, { status: 404 });

    const creneau = await lireCreneau(id, true);
    await supprimerEvenement(evenement.id);
    await libererVerrou(id);

    // Découverte annulée avant d'avoir lieu : la personne peut en réserver une autre.
    // (Une découverte déjà passée reste comptée, voir annulerDecouverte.)
    let decouverteLiberee = false;
    try {
      decouverteLiberee = await annulerDecouverte(id, evenement.id);
    } catch (erreur) {
      console.error("Libération de la découverte impossible", erreur);
    }

    // Visio payée d'avance annulée : trace en base. Le remboursement (ou le
    // report) se fait dans le tableau de bord Monetico, pas depuis le site.
    let paiementAnnule = false;
    try {
      paiementAnnule = await annulerPaiementPourCreneau(id);
    } catch (erreur) {
      console.error("Annulation du paiement visio impossible", erreur);
    }

    // Prévenir la personne par e-mail n'est possible que si un service d'envoi (Resend) est configuré.
    const emailEnvoye =
      creneau && evenement.client?.email ? await envoyerEmail({ ...emailAnnulation(creneau, evenement.client), a: evenement.client.email }) : false;
    return json({ ok: true, agendaSupprime: true, emailEnvoye, decouverteLiberee, paiementAnnule });
  } catch (erreur) {
    console.error("Annulation impossible", erreur);
    return json({ erreur: "L'annulation a échoué (Google Agenda injoignable ?). Réessayez dans un instant." }, { status: 502 });
  }
}
