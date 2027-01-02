import { normaliserTelephone } from "./decouverte.js";

/**
 * Envoi de SMS via un fournisseur générique en HTTPS (JSON), à brancher
 * quand le fournisseur est choisi (voir docs/MONETICO-CIC.md : demander au
 * CIC si le lien de paiement par SMS Monetico est inclus au contrat, sinon
 * choisir un fournisseur SMS séparé).
 *
 * Variables serveur :
 *   SMS_WEBHOOK_URL   = URL HTTPS du fournisseur
 *   SMS_WEBHOOK_TOKEN = jeton d'authentification (en-tête Bearer)
 *   SMS_EXPEDITEUR    = nom d'expéditeur affiché (facultatif)
 * Corps envoyé : { "to": "+336…", "message": "…", "sender": "ORANE" }
 * Sans configuration, aucun SMS n'est envoyé et l'appelant le sait
 * (retour false) : le lien reste affiché à l'écran et envoyé par e-mail.
 */

export const smsConfigure = () =>
  Boolean(process.env.SMS_WEBHOOK_URL?.startsWith("https://") && process.env.SMS_WEBHOOK_TOKEN);

/** Numéro au format international +33… (réutilise la normalisation découverte). */
export const telephoneInternational = (telephone: string) => normaliserTelephone(telephone);

/** Renvoie true si le SMS est parti, false sinon (jamais d'exception). */
export async function envoyerSms(telephone: string, message: string): Promise<boolean> {
  if (!smsConfigure()) {
    if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
      console.log(`[SMS non envoyé : fournisseur non configuré]\nÀ : ${telephoneInternational(telephone)}\n${message}\n`);
    }
    return false;
  }
  try {
    const reponse = await fetch(process.env.SMS_WEBHOOK_URL as string, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.SMS_WEBHOOK_TOKEN}`,
      },
      body: JSON.stringify({
        to: telephoneInternational(telephone),
        message,
        sender: process.env.SMS_EXPEDITEUR || "ORANE",
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!reponse.ok) console.error(`SMS fournisseur HTTP ${reponse.status}`);
    return reponse.ok;
  } catch (erreur) {
    console.error("Envoi SMS impossible", erreur);
    return false;
  }
}
