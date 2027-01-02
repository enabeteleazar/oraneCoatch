import "./_lib/config.js";
import { CONDITIONS_ANNULATION } from "../shared/paiement.js";
import { json } from "./_lib/http.js";
import { configMonetico, construireFormulaire } from "./_lib/monetico.js";
import { demandeParLien } from "./_lib/paiement-store.js";
import { traiterExpirationsPaiement } from "./_lib/paiement-service.js";

/**
 * GET /api/paiement?ref=…&jeton=…
 * Détails de la demande (lien reçu par SMS) + formulaire Monetico scellé.
 * Le sceau est calculé côté serveur : la clé ne quitte jamais le serveur.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const reference = url.searchParams.get("ref") ?? "";
  const jeton = url.searchParams.get("jeton") ?? "";
  try {
    await traiterExpirationsPaiement().catch(() => 0);
    const demande = await demandeParLien(reference, jeton);
    if (!demande) return json({ erreur: "Lien de paiement introuvable ou expiré." }, { status: 404 });
    const config = configMonetico();
    const origine = process.env.SITE_URL?.replace(/\/+$/, "") ?? url.origin;
    const formulaire =
      demande.statut === "en_attente" && config
        ? construireFormulaire(config, {
            reference: demande.reference,
            montantCentimes: demande.montantCentimes,
            email: demande.email,
            telephone: demande.telephone,
            nom: demande.nom,
            urlRetourOk: `${origine}/paiement?ref=${demande.reference}&jeton=${jeton}&retour=ok`,
            urlRetourErr: `${origine}/paiement?ref=${demande.reference}&jeton=${jeton}&retour=err`,
            urlNotification: `${origine}/api/paiement/retour`,
          })
        : null;
    return json({
      reference: demande.reference,
      statut: demande.statut,
      montantCentimes: demande.montantCentimes,
      debut: demande.debut,
      fin: demande.fin,
      expireLe: demande.expireLe,
      conditionsAnnulation: CONDITIONS_ANNULATION,
      formulaire,
    });
  } catch (erreur) {
    console.error("Lecture paiement impossible", erreur);
    return json({ erreur: "Paiement momentanément indisponible." }, { status: 500 });
  }
}
