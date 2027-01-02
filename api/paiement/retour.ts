import "../_lib/config.js";
import {
  configMonetico,
  lireMontantMonetico,
  paiementAccepte,
  sceauValide,
} from "../_lib/monetico.js";
import { demandeParReference } from "../_lib/paiement-store.js";
import { confirmerPaiementVisio } from "../_lib/paiement-service.js";

/**
 * POST /api/paiement/retour : interface « Retour » Monetico.
 * Notification serveur à serveur après chaque tentative de paiement.
 * Le sceau est vérifié sur TOUS les paramètres reçus (y compris inconnus),
 * puis TPE, référence et montant. Le rendez-vous n'est confirmé qu'ici,
 * jamais sur le retour navigateur.
 * Accusé attendu par Monetico : « version=2 » puis « cdr=0 » (sceau valide)
 * ou « cdr=1 » (sceau invalide), en texte brut.
 */
export async function POST(request: Request) {
  const accuser = (cdr: 0 | 1) =>
    new Response(`version=2\ncdr=${cdr}\n`, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  const config = configMonetico();
  if (!config) return accuser(1);

  const brut = await request.text().catch(() => "");
  if (brut.length > 64_000) return accuser(1);
  const champs: Record<string, string> = {};
  for (const [nom, valeur] of new URLSearchParams(brut)) champs[nom] = valeur;

  if (!sceauValide(champs, config.cleSecurite)) {
    console.error("Retour Monetico : sceau invalide");
    return accuser(1);
  }
  if (champs.TPE !== config.tpe) {
    console.error("Retour Monetico : TPE inattendu");
    return accuser(1);
  }

  try {
    const demande = champs.reference ? await demandeParReference(champs.reference) : null;
    if (!demande) {
      console.error("Retour Monetico : référence inconnue", champs.reference);
      return accuser(0);
    }
    if (lireMontantMonetico(champs.montant) !== demande.montantCentimes) {
      console.error("Retour Monetico : montant inattendu", champs.reference);
      return accuser(0);
    }
    const codeRetour = champs["code-retour"];
    if (paiementAccepte(codeRetour, config.mode)) {
      await confirmerPaiementVisio(demande, codeRetour ?? "", champs.numauto || null);
    } else {
      // Refus (« Annulation ») ou attente partenaire : la demande reste en
      // attente jusqu'à son échéance, la cliente peut réessayer le lien.
      console.log(`Retour Monetico ${demande.reference} : ${codeRetour ?? "sans code"}`);
    }
  } catch (erreur) {
    console.error("Traitement retour Monetico impossible", erreur);
  }
  return accuser(0);
}
