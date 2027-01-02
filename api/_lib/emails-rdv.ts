import { LIBELLE_TYPE, TELEPHONE_CONTACT, formaterHeure, formaterJourComplet, type Creneau } from "../../shared/rdv.js";
import { creerIcs } from "../../shared/ics.js";
import "./config.js";
import { formaterDuree, formaterPrix, type Tarifs } from "../../shared/tarifs.js";
import type { EmailEntree } from "./email.js";
import type { Client } from "./google.js";

const lieu = () => process.env.RDV_LIEU || undefined;
const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const duree = (c: Creneau) => formaterDuree(Math.round((Date.parse(c.fin) - Date.parse(c.debut)) / 60_000));
const minuscule = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const quand = (c: Creneau) => `${minuscule(formaterJourComplet(c.debut))} à ${formaterHeure(c.debut)}`;

function habillage(titre: string, corpsHtml: string): string {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f4f1e8;font-family:Arial,Helvetica,sans-serif;color:#2f3a2a">
<div style="max-width:560px;margin:0 auto;padding:32px 20px">
<p style="letter-spacing:.28em;font-size:18px;margin:0 0 4px">ORANE</p>
<p style="letter-spacing:.18em;font-size:10px;margin:0 0 24px;color:#6b7060">COACH THÉRAPEUTIQUE</p>
<div style="background:#fbf9f3;border:1px solid #ddd8c6;border-radius:16px;padding:28px">
<h1 style="font-family:Georgia,serif;font-weight:normal;font-size:26px;margin:0 0 16px">${titre}</h1>
${corpsHtml}</div>
<p style="font-size:12px;color:#6b7060;margin:20px 0 0">Une question ? Appelez le ${TELEPHONE_CONTACT}.</p>
</div></body></html>`;
}

const ligne = (libelle: string, valeur: string) =>
  `<tr><td style="padding:6px 16px 6px 0;color:#6b7060;vertical-align:top">${libelle}</td><td style="padding:6px 0"><strong>${echapper(valeur)}</strong></td></tr>`;

function tarif(c: Creneau, t: Tarifs): string {
  if (c.type === "decouverte") return t.decouverte.prix === 0 ? "Offerte" : formaterPrix(t.decouverte.prix);
  const supplement = t.domicile.supplement > 0 ? ` (+ ${formaterPrix(t.domicile.supplement)} à domicile)` : "";
  return `${formaterPrix(t.seance.prix)}${supplement}`;
}

/** E-mail envoyé à la personne qui réserve (avec invitation .ics). Le tarif est omis s'il n'a pas pu être lu. */
export function emailConfirmation(c: Creneau, r: Client, t: Tarifs | null = null): Omit<EmailEntree, "a" | "repondreA"> {
  const type = LIBELLE_TYPE[c.type];
  const detail: [string, string][] = [
    ["Rendez-vous", type],
    ["Date", formaterJourComplet(c.debut)],
    ["Heure", `${formaterHeure(c.debut)} (durée ${duree(c)})`],
    ...(lieu() ? [ ["Lieu", lieu() as string] as [string,string] ] : []),
    ...(t ? [ ["Tarif", tarif(c, t)] as [string,string] ] : []),
  ];
  const texte = [
    `Bonjour ${r.nom},`,
    "",
    "Votre rendez-vous est confirmé.",
    "",
    ...detail.map(([a, b]) => `${a} : ${b}`),
    "",
    `Pour modifier ou annuler, appelez le ${TELEPHONE_CONTACT}.`,
    "",
    "À très bientôt,",
    "ORANE",
  ].join("\n");
  const html = habillage(
    "Votre rendez-vous est confirmé",
    `<p style="margin:0 0 16px;line-height:1.6">Bonjour ${echapper(r.nom)},<br>voici les détails de votre rendez-vous&nbsp;:</p>
<table style="border-collapse:collapse;font-size:15px">${detail.map(([a, b]) => ligne(a, b)).join("")}</table>
<p style="margin:20px 0 0;line-height:1.6;font-size:14px">Pour modifier ou annuler, appelez le <strong>${TELEPHONE_CONTACT}</strong>.<br>Une invitation calendrier est jointe à ce message.</p>`,
  );
  return {
    sujet: `Votre rendez-vous du ${minuscule(formaterJourComplet(c.debut))} à ${formaterHeure(c.debut)}`,
    texte,
    html,
    pieceJointe: {
      nom: "rendez-vous-orane.ics",
      contenu: creerIcs({
        uid: c.id,
        debutIso: c.debut,
        finIso: c.fin,
        titre: `${type} : ORANE`,
        description: `Rendez-vous avec ORANE. Pour modifier ou annuler : ${TELEPHONE_CONTACT}.`,
        ...(lieu() ? { lieu: lieu() as string } : {}),
      }),
    },
  };
}

/** E-mail envoyé à l'exploitant à chaque nouvelle réservation. */
export function emailNotification(c: Creneau, r: Client): Omit<EmailEntree, "a" | "repondreA"> {
  const type = LIBELLE_TYPE[c.type];
  const detail: [string, string][] = [
    ["Rendez-vous", `${type}, ${quand(c)} (${duree(c)})`],
    ["Nom", r.nom],
    ["Téléphone", r.telephone],
    ["E-mail", r.email],
    ...(r.message ? [ ["Message", r.message] as [string,string] ] : []),
  ];
  return {
    sujet: `Nouveau rendez-vous : ${r.nom}, ${minuscule(formaterJourComplet(c.debut))} ${formaterHeure(c.debut)}`,
    texte: ["Nouveau rendez-vous réservé sur le site.", "", ...detail.map(([a, b]) => `${a} : ${b}`)].join("\n"),
    html: habillage("Nouveau rendez-vous", `<table style="border-collapse:collapse;font-size:15px">${detail.map(([a, b]) => ligne(a, b)).join("")}</table>`),
  };
}

/** E-mail envoyé quand l'exploitant annule un rendez-vous. */
export function emailAnnulation(c: Creneau, r: Client): Omit<EmailEntree, "a" | "repondreA"> {
  return {
    sujet: `Annulation de votre rendez-vous du ${minuscule(formaterJourComplet(c.debut))}`,
    texte: [
      `Bonjour ${r.nom},`,
      "",
      `Votre rendez-vous du ${quand(c)} a dû être annulé. Je suis désolé(e) pour la gêne occasionnée.`,
      `N'hésitez pas à reprendre rendez-vous sur le site ou à m'appeler au ${TELEPHONE_CONTACT}.`,
      "",
      "ORANE",
    ].join("\n"),
    html: habillage(
      "Votre rendez-vous est annulé",
      `<p style="margin:0;line-height:1.6">Bonjour ${echapper(r.nom)},<br>votre rendez-vous du <strong>${echapper(quand(c))}</strong> a dû être annulé. Je suis désolé(e) pour la gêne occasionnée.<br><br>N'hésitez pas à reprendre rendez-vous sur le site ou à appeler le <strong>${TELEPHONE_CONTACT}</strong>.</p>`,
    ),
  };
}


/* ------------------------------------------------------------------ */
/* Paiement visio Monetico                                             */
/* ------------------------------------------------------------------ */

import { CONDITIONS_ANNULATION } from "../../shared/paiement.js";

/** E-mail avec le lien de paiement (en plus du SMS) : rendez-vous pas encore confirmé. */
export function emailLienPaiement(
  c: Creneau,
  r: Client,
  lien: string,
  montant: string,
  echeance: string,
): Omit<EmailEntree, "a" | "repondreA"> {
  const texte = [
    `Bonjour ${r.nom},`,
    "",
    `Votre demande de séance en visioconférence du ${quand(c)} est bien reçue.`,
    `Pour confirmer le rendez-vous, réglez ${montant} avant le ${echeance} via ce lien de paiement sécurisé :`,
    lien,
    "",
    "Sans paiement dans ce délai, le créneau sera libéré. Le lien de visioconférence vous sera envoyé après confirmation du paiement.",
    "",
    CONDITIONS_ANNULATION,
    "",
    "ORANE",
  ].join("\n");
  const html = habillage(
    "Plus qu'une étape : le paiement",
    `<p style="margin:0 0 16px;line-height:1.6">Bonjour ${echapper(r.nom)},<br>votre demande de séance en visioconférence du <strong>${echapper(quand(c))}</strong> est bien reçue.</p>
<p style="margin:0 0 16px;line-height:1.6">Pour confirmer le rendez-vous, réglez <strong>${echapper(montant)}</strong> avant le <strong>${echapper(echeance)}</strong> :</p>
<p style="margin:0 0 16px"><a href="${echapper(lien)}" style="display:inline-block;background:#5c6b4c;color:#fff;text-decoration:none;padding:12px 24px;border-radius:999px">Payer ma séance</a></p>
<p style="margin:0 0 16px;line-height:1.6;font-size:14px">Sans paiement dans ce délai, le créneau sera libéré. Le lien de visioconférence vous sera envoyé après confirmation du paiement.</p>
<p style="margin:0;line-height:1.6;font-size:14px">${echapper(CONDITIONS_ANNULATION)}</p>`,
  );
  return { sujet: `Paiement de votre séance en visioconférence du ${minuscule(formaterJourComplet(c.debut))}`, texte, html };
}

/** Confirmation après paiement reçu, avec le lien de visioconférence s'il est configuré. */
export function emailConfirmationVisioPayee(
  c: Creneau,
  r: Client,
  montant: string,
  lienVisio: string | null,
): Omit<EmailEntree, "a" | "repondreA"> {
  const base = emailConfirmation(c, r, null);
  const lignes = [
    `Paiement reçu : ${montant}. Votre rendez-vous en visioconférence est confirmé.`,
    ...(lienVisio ? [`Lien de visioconférence : ${lienVisio}`] : ["Le lien de visioconférence vous sera envoyé avant la séance."]),
    "",
    CONDITIONS_ANNULATION,
  ];
  return {
    sujet: base.sujet,
    texte: `${base.texte}\n\n${lignes.join("\n")}`,
    html: base.html.replace(
      "</div>",
      `<p style="margin:20px 0 0;line-height:1.6;font-size:14px">${lignes.map((l) => echapper(l)).join("<br>")}</p></div>`,
    ),
    ...(base.pieceJointe ? { pieceJointe: base.pieceJointe } : {}),
  };
}

/** Sans paiement dans le délai : créneau libéré, cliente prévenue. */
export function emailPaiementExpire(c: Creneau, r: Client): Omit<EmailEntree, "a" | "repondreA"> {
  const texte = [
    `Bonjour ${r.nom},`,
    "",
    `Le paiement de votre séance en visioconférence du ${quand(c)} n'a pas été reçu dans le délai imparti : le créneau a été libéré et le rendez-vous n'est pas confirmé.`,
    `Vous pouvez reprendre rendez-vous sur le site ou appeler le ${TELEPHONE_CONTACT}.`,
    "",
    "ORANE",
  ].join("\n");
  const html = habillage(
    "Créneau libéré faute de paiement",
    `<p style="margin:0;line-height:1.6">Bonjour ${echapper(r.nom)},<br>le paiement de votre séance en visioconférence du <strong>${echapper(quand(c))}</strong> n'a pas été reçu dans le délai imparti : le créneau a été libéré et le rendez-vous n'est pas confirmé.<br><br>Vous pouvez reprendre rendez-vous sur le site ou appeler le <strong>${TELEPHONE_CONTACT}</strong>.</p>`,
  );
  return { sujet: `Votre créneau du ${minuscule(formaterJourComplet(c.debut))} a été libéré`, texte, html };
}
