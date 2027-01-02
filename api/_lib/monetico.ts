import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Monetico Paiement (CIC / Crédit Mutuel), interface « Aller » + « Retour »,
 * version 3.0, selon la documentation technique Monetico v2.0 (octobre 2025).
 *
 * Aucun secret dans le code : tout vient des variables d'environnement
 * serveur (jamais VITE_*) :
 *   MONETICO_PAIEMENT_VISIO_ACTIF = "1" pour activer le paiement visio
 *   MONETICO_MODE = "test" (sandbox) ou "production"
 *   MONETICO_TPE = numéro de TPE virtuel (7 caractères)
 *   MONETICO_SOCIETE = code société
 *   MONETICO_CLE_SECURITE = clé de sécurité (40 caractères hexadécimaux)
 * Les valeurs test et production sont différentes. Voir docs/MONETICO-CIC.md.
 */

export type ModeMonetico = "test" | "production";

export type ConfigMonetico = {
  mode: ModeMonetico;
  tpe: string;
  societe: string;
  cleSecurite: string;
};

const URL_FORMULAIRE: Record<ModeMonetico, string> = {
  test: "https://p.monetico-services.com/test/paiement.cgi",
  production: "https://p.monetico-services.com/paiement.cgi",
};

/** Le paiement visio n'est actif que sur demande explicite ET configuration complète. */
export function paiementVisioDemande(): boolean {
  return process.env.MONETICO_PAIEMENT_VISIO_ACTIF === "1";
}

export function configMonetico(): ConfigMonetico | null {
  const mode = process.env.MONETICO_MODE;
  const tpe = process.env.MONETICO_TPE?.trim() ?? "";
  const societe = process.env.MONETICO_SOCIETE?.trim() ?? "";
  const cleSecurite = process.env.MONETICO_CLE_SECURITE?.trim() ?? "";
  if (mode !== "test" && mode !== "production") return null;
  if (!/^[A-Za-z0-9]{7}$/.test(tpe)) return null;
  if (!societe || societe.length > 64) return null;
  if (!/^[0-9A-Fa-f]{40}$/.test(cleSecurite)) return null;
  return { mode, tpe, societe, cleSecurite };
}

/** Actif = demandé + configuré. Sinon le site garde le comportement actuel. */
export function paiementVisioActif(): boolean {
  return paiementVisioDemande() && configMonetico() !== null;
}

/**
 * Sceau MAC Monetico : HMAC-SHA1 (RFC 2104) avec la clé convertie en
 * 20 octets, sur les champs « nom=valeur » triés par ordre ASCII croissant
 * (sensible à la casse) et joints par « * ». Le champ MAC lui-même est exclu.
 */
export function calculerSceau(champs: Record<string, string>, cleSecuriteHex: string): string {
  const chaine = Object.keys(champs)
    .filter((nom) => nom !== "MAC")
    .sort()
    .map((nom) => `${nom}=${champs[nom] ?? ""}`)
    .join("*");
  return createHmac("sha1", Buffer.from(cleSecuriteHex, "hex")).update(chaine, "utf8").digest("hex");
}

export function sceauValide(champs: Record<string, string>, cleSecuriteHex: string): boolean {
  const recu = (champs.MAC ?? "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(recu)) return false;
  const attendu = calculerSceau(champs, cleSecuriteHex);
  return timingSafeEqual(Buffer.from(recu), Buffer.from(attendu));
}

/** 6000 -> « 60.00EUR » (format Monetico). */
export function formaterMontantMonetico(centimes: number): string {
  return `${(centimes / 100).toFixed(2)}EUR`;
}

/** « 60.00EUR » -> 6000, ou null si illisible / autre devise. */
export function lireMontantMonetico(valeur: string | undefined): number | null {
  const m = /^([0-9]+)(?:\.([0-9]{1,2}))?EUR$/.exec((valeur ?? "").trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}

/** Date Monetico « JJ/MM/AAAA:HH:MM:SS » en heure de Paris. */
export function dateMonetico(ms: number): string {
  const p: Record<string, string> = {};
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  for (const part of f.formatToParts(ms)) p[part.type] = part.value;
  return `${p.day}/${p.month}/${p.year}:${p.hour}:${p.minute}:${p.second}`;
}

export type FormulaireMonetico = { action: string; champs: Record<string, string> };

/**
 * Formulaire scellé à poster vers la page de paiement Monetico.
 * `contexte_commande` (obligatoire) : JSON UTF-8 encodé en base64.
 * Aucune adresse postale n'est collectée par le site : seuls l'e-mail et le
 * téléphone (déjà fournis pour le rendez-vous) y figurent, sans inventer
 * d'adresse de facturation.
 */
export function construireFormulaire(
  config: ConfigMonetico,
  entree: {
    reference: string;
    montantCentimes: number;
    email: string;
    telephone: string;
    nom: string;
    urlRetourOk: string;
    urlRetourErr: string;
    urlNotification: string;
    maintenantMs?: number;
  },
): FormulaireMonetico {
  const contexte = {
    billing: { email: entree.email, phone: entree.telephone },
    client: { email: entree.email, phone: entree.telephone },
    shoppingCart: {
      items: [
        {
          name: "Seance individuelle en visioconference ORANE",
          quantity: 1,
          unitPrice: entree.montantCentimes,
        },
      ],
    },
  };
  const champs: Record<string, string> = {
    TPE: config.tpe,
    version: "3.0",
    date: dateMonetico(entree.maintenantMs ?? Date.now()),
    montant: formaterMontantMonetico(entree.montantCentimes),
    reference: entree.reference,
    lgue: "FR",
    societe: config.societe,
    contexte_commande: Buffer.from(JSON.stringify(contexte), "utf8").toString("base64"),
    "texte-libre": `Seance visioconference ORANE ${entree.reference}`,
    mail: entree.email,
    url_retour_ok: entree.urlRetourOk,
    url_retour_err: entree.urlRetourErr,
    url_notification: entree.urlNotification,
  };
  champs.MAC = calculerSceau(champs, config.cleSecurite);
  return { action: URL_FORMULAIRE[config.mode], champs };
}

/** Code-retour accepté selon l'environnement (payetest = sandbox uniquement). */
export function paiementAccepte(codeRetour: string | undefined, mode: ModeMonetico): boolean {
  return mode === "test" ? codeRetour === "payetest" : codeRetour === "paiement";
}
