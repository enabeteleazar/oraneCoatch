import "../_lib/config.js";
import { json } from "../_lib/http.js";
import { exigerAdmin } from "../_lib/auth.js";
import { modeStockage } from "../_lib/store.js";
import { agendaConfigure, evenements } from "../_lib/google.js";
import { listerDecouvertes, retirerDecouverte, synchroDecouvertesFaite, synchroniserDecouvertes } from "../_lib/decouverte.js";

const SANS_BASE = { erreur: "La base de données n'est pas configurée sur le serveur : définissez DATABASE_URL (Neon)." };

/** Liste des personnes ayant déjà utilisé leur séance découverte offerte. */
export async function GET(request: Request) {
  const refus = exigerAdmin(request, false);
  if (refus) return refus;
  if (modeStockage() === "aucune") return json(SANS_BASE, { status: 503 });

  try {
    let synchroErreur: string | null = null;
    if (agendaConfigure() && !(await synchroDecouvertesFaite())) {
      try {
        const debut = new Date(Date.now() - 3 * 365 * 86_400_000).toISOString();
        const fin = new Date(Date.now() + 180 * 86_400_000).toISOString();
        await synchroniserDecouvertes(await evenements(debut, fin));
      } catch (erreur) {
        console.error("Import des anciennes découvertes impossible", erreur);
        synchroErreur = "Les anciennes séances découverte de Google Agenda n'ont pas pu être importées pour le moment.";
      }
    }
    return json({ decouvertes: await listerDecouvertes(), synchroErreur });
  } catch (erreur) {
    console.error("Lecture des découvertes impossible", erreur);
    return json({ erreur: "Lecture des séances découverte impossible." }, { status: 502 });
  }
}

/** Retrait manuel (?id=…) : la personne pourra réserver une nouvelle découverte offerte. */
export async function DELETE(request: Request) {
  const refus = exigerAdmin(request, true);
  if (refus) return refus;
  if (modeStockage() === "aucune") return json(SANS_BASE, { status: 503 });

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id || id.length > 64) return json({ erreur: "Enregistrement inconnu." }, { status: 400 });

  try {
    return (await retirerDecouverte(id))
      ? json({ ok: true })
      : json({ erreur: "Enregistrement introuvable." }, { status: 404 });
  } catch (erreur) {
    console.error("Retrait de découverte impossible", erreur);
    return json({ erreur: "Le retrait a échoué. Réessayez dans un instant." }, { status: 502 });
  }
}
