import { cleIp } from "./auth.js";
import { json } from "./http.js";
import { incrementer } from "./store.js";

/**
 * Limitation par IP des routes publiques.
 * Compteur atomique en base (un seul incrément qui renvoie le total) : les
 * requêtes parallèles ne peuvent pas passer entre la lecture et l'écriture.
 * Si la base est indisponible, repli sur un compteur mémoire de l'instance
 * (imparfait en serverless, mais jamais fail-open).
 */
const memoire = new Map<string, { count: number; expiresAt: number }>();

function incrementerMemoire(cle: string, fenetreSecondes: number): number {
  const maintenant = Date.now();
  if (memoire.size > 5000) {
    for (const [k, v] of memoire) if (v.expiresAt <= maintenant) memoire.delete(k);
  }
  const actuel = memoire.get(cle);
  if (!actuel || actuel.expiresAt <= maintenant) {
    memoire.set(cle, { count: 1, expiresAt: maintenant + fenetreSecondes * 1000 });
    return 1;
  }
  actuel.count += 1;
  return actuel.count;
}

/** Renvoie une réponse 429 si la limite est dépassée, sinon `null` (requête autorisée). */
export async function reponseLimite(
  request: Request,
  prefixe: string,
  max: number,
  fenetreSecondes: number,
  message = "Trop de demandes. Réessayez plus tard.",
): Promise<Response | null> {
  const cle = cleIp(request, prefixe);
  let count: number;
  try {
    count = await incrementer(cle, fenetreSecondes);
  } catch (erreur) {
    console.error("Compteur de limitation indisponible, repli mémoire", erreur);
    count = incrementerMemoire(cle, fenetreSecondes);
  }
  if (count > max) {
    return json({ erreur: message }, { status: 429, headers: { "Retry-After": String(fenetreSecondes) } });
  }
  return null;
}
