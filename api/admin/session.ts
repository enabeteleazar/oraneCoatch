import { json, lireJson } from "../_lib/http.js";
import {
  FENETRE_ECHECS_S,
  MAX_ECHECS,
  MIN_LONGUEUR_MOT_DE_PASSE,
  attendre,
  cleEchecs,
  cookieSession,
  creerJeton,
  motDePasseConfigure,
  origineValide,
  sessionValide,
  verifierMotDePasse,
} from "../_lib/auth.js";
import { modeStockage, supprimer } from "../_lib/store.js";
import { reponseLimite } from "../_lib/rate-limit.js";
import { agendaConfigure } from "../_lib/google.js";
import { emailConfigure } from "../_lib/email.js";
import { canauxAlerte } from "../_lib/notifier.js";

/** État de la session : sert à afficher le formulaire de connexion ou le tableau de bord. */
export async function GET(request: Request) {
  const limite = await reponseLimite(request, "session-lecture", 60, 600);
  if (limite) return limite;
  return json({
    configure: motDePasseConfigure() !== null,
    authentifie: sessionValide(request),
    stockage: modeStockage(),
    agenda: agendaConfigure(),
    email: emailConfigure(),
    formspree: Boolean(process.env.VITE_FORMSPREE_ENDPOINT),
    alertes: canauxAlerte(),
  });
}

/** Connexion. */
export async function POST(request: Request) {
  if (!origineValide(request)) return json({ erreur: "Origine non autorisée." }, { status: 403 });

  const motDePasse = motDePasseConfigure();
  if (!motDePasse) {
    return json(
      { erreur: `La variable ADMIN_PASSWORD n'est pas définie sur le serveur (${MIN_LONGUEUR_MOT_DE_PASSE} caractères minimum).` },
      { status: 503 },
    );
  }

  const corps = (await lireJson(request, 1000)) as { motDePasse?: unknown } | undefined;
  const saisi = typeof corps?.motDePasse === "string" ? corps.motDePasse : "";
  if (saisi.length === 0 || saisi.length > 200) return json({ erreur: "Saisissez votre mot de passe." }, { status: 400 });

  // Compté avant la vérification, de façon atomique : les tentatives
  // parallèles sont limitées aussi. Réinitialisé en cas de succès ci-dessous.
  const limite = await reponseLimite(
    request,
    "echecs",
    MAX_ECHECS,
    FENETRE_ECHECS_S,
    "Trop de tentatives. Réessayez dans quelques minutes.",
  );
  if (limite) return limite;
  const cle = cleEchecs(request);

  if (verifierMotDePasse(saisi)) {
    try {
      await supprimer(cle);
    } catch (erreur) {
      console.warn("Réinitialisation du compteur de tentatives impossible", erreur);
    }
    return json({ authentifie: true }, { headers: { "Set-Cookie": cookieSession(request, creerJeton(motDePasse)) } });
  }

  await attendre(600);
  return json({ erreur: "Mot de passe incorrect." }, { status: 401 });
}

/** Déconnexion. */
export async function DELETE(request: Request) {
  if (!origineValide(request)) return json({ erreur: "Origine non autorisée." }, { status: 403 });
  return json({ authentifie: false }, { headers: { "Set-Cookie": cookieSession(request, null) } });
}
