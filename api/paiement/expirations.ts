import "../_lib/config.js";
import { json } from "../_lib/http.js";
import { traiterExpirationsPaiement } from "../_lib/paiement-service.js";

/**
 * GET /api/paiement/expirations : tâche planifiée Vercel (voir vercel.json).
 * Expire les paiements visio sans règlement à échéance, libère les
 * créneaux et prévient les clientes. Protégée par CRON_SECRET (en-tête
 * Authorization: Bearer …, envoyé automatiquement par Vercel Cron).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return json({ erreur: "Non autorisé." }, { status: 401 });
  }
  try {
    const expirees = await traiterExpirationsPaiement();
    return json({ expirees });
  } catch (erreur) {
    console.error("Expiration des paiements impossible", erreur);
    return json({ erreur: "Expiration momentanément indisponible." }, { status: 500 });
  }
}
