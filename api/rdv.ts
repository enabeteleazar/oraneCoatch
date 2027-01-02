import { DELAI_MIN_RESERVATION_HEURES, LIBELLE_TYPE, TELEPHONE_CONTACT, formaterHeure, formaterJourComplet, validerReservation } from "../shared/rdv.js";
import "./_lib/config.js";
import { json, lireJson } from "./_lib/http.js";
import { origineValide } from "./_lib/auth.js";
import { reponseLimite } from "./_lib/rate-limit.js";
import { agendaConfigure, chevauche, creerEvenement, evenementDuCreneau, evenements, occupations, supprimerEvenement } from "./_lib/google.js";
import {
  LIEN_SEANCE_INDIVIDUELLE,
  MESSAGE_DECOUVERTE_DEJA_UTILISEE,
  decouverteDejaUtilisee,
  enregistrerDecouverte,
  synchroDecouvertesFaite,
  synchroniserDecouvertes,
} from "./_lib/decouverte.js";
import { adresseNotification, emailConfigure, envoyerEmail } from "./_lib/email.js";
import { emailConfirmation, emailLienPaiement, emailNotification } from "./_lib/emails-rdv.js";
import { alerter } from "./_lib/notifier.js";
import { lireTarifs, modeStockage } from "./_lib/store.js";
import { TARIFS_PAR_DEFAUT } from "../shared/tarifs.js";
import {
  libererVerrou,
  lireCreneau,
  lireCreneauxEntre,
  lireDemande,
  marquerDemande,
  prendreVerrou,
  reclamerDemande,
  reprendreDemande,
  type DemandeEnregistree,
} from "./_lib/rdv-store.js";
import { createHash, randomUUID } from "node:crypto";
import { ANNULATION_GRATUITE_HEURES, DELAI_PAIEMENT_HEURES, echeancePaiement } from "../shared/paiement.js";
import { formaterPrix } from "../shared/tarifs.js";
import { paiementVisioActif } from "./_lib/monetico.js";
import { envoyerSms } from "./_lib/sms.js";
import {
  creerDemandePaiement,
  creneauxBloquesPaiement,
  demandeParCle,
  marquerSmsEnvoye,
  nouvelleReference,
  nouveauJeton,
  paiementEnAttentePourCreneau,
  renouvelerJeton,
} from "./_lib/paiement-store.js";
import { traiterExpirationsPaiement } from "./_lib/paiement-service.js";

const MAX_DEMANDES_PAR_HEURE = 8;
const MAX_LECTURES_PAR_10_MIN = 60;
const HORIZON_JOURS = 60;
const delaiMs = () => DELAI_MIN_RESERVATION_HEURES * 3_600_000;
const APPELER = `appelez le ${TELEPHONE_CONTACT}`;

/** Public : créneaux libres. Un créneau est occupé dès qu'un événement Google Agenda chevauche son horaire. */
export async function GET(request: Request) {
  // `confirmationEmail` : la page ne promet un e-mail que si le serveur peut réellement en envoyer.
  const base = {
    delaiMinHeures: DELAI_MIN_RESERVATION_HEURES,
    confirmationEmail: emailConfigure(),
    paiementVisio: {
      actif: paiementVisioActif(),
      delaiHeures: DELAI_PAIEMENT_HEURES,
      annulationHeures: ANNULATION_GRATUITE_HEURES,
    },
  };
  if (modeStockage() === "aucune" || !agendaConfigure()) return json({ creneaux: [], reservationDisponible: false, ...base });
  const limite = await reponseLimite(request, "rdv-lecture", MAX_LECTURES_PAR_10_MIN, 600);
  if (limite) return limite;

  try {
    const debut = new Date(Date.now() + delaiMs()).toISOString();
    const fin = new Date(Date.now() + HORIZON_JOURS * 86_400_000).toISOString();
    const creneaux = await lireCreneauxEntre(debut, fin, true, true);
    if (creneaux.length === 0) return json({ creneaux: [], reservationDisponible: true, ...base });

    const premier = creneaux[0]; const dernier = creneaux[creneaux.length - 1]; if (!premier || !dernier) return json({ creneaux: [], reservationDisponible: true, ...base }); const occupees = await occupations(premier.debut, dernier.fin);
    await traiterExpirationsPaiement().catch(() => 0);
    const bloques = await creneauxBloquesPaiement().catch(() => new Set<string>());
    const libres = creneaux
      .filter((c) => !bloques.has(c.id) && !occupees.some((o) => chevauche(o, c.debut, c.fin)))
      .slice(0, 300);
    return json({ creneaux: libres, reservationDisponible: true, ...base });
  } catch (erreur) {
    console.error("Lecture des créneaux impossible", erreur);
    return json({ erreur: `Les créneaux sont momentanément indisponibles : ${APPELER}.` }, { status: 503 });
  }
}

/** Public : réservation d'un créneau (création d'un événement dans Google Agenda). */
export async function POST(request: Request) {
  if (!origineValide(request)) return json({ erreur: "Origine non autorisée." }, { status: 403 });

  const validation = validerReservation(await lireJson(request, 3000));
  if (validation.ok === false) return json({ erreur: validation.erreur }, { status: 400 });
  const demande = validation.demande;

  // Champ piège : un robot le remplit, une personne ne le voit pas. Faux succès, rien n'est enregistré.
  if (demande.site) return json({ ok: true });

  if (modeStockage() === "aucune" || !agendaConfigure()) {
    return json({ erreur: `La réservation en ligne est indisponible : ${APPELER}.` }, { status: 503 });
  }

  // Idempotence : le navigateur génère une clé par soumission et la conserve entre
  // les réessais. Une même clé ne crée qu'un seul événement Google (identifiant
  // déterministe) et rejoue la même confirmation, même si une réponse s'est perdue
  // après la création de l'événement.
  const cleFournie = demande.cleIdempotence;
  const cle = cleFournie ?? randomUUID();
  const empreinte = createHash("sha256")
    .update(JSON.stringify([demande.creneauId, demande.email, demande.nom, demande.telephone, demande.message, demande.mode ?? null]))
    .digest("hex");
  const idEvenement = `orane${createHash("sha256").update(cle).digest("hex").slice(0, 40)}`;

  const reponseDeja = (d: DemandeEnregistree) =>
    json({
      ok: true,
      dejaEnregistre: true,
      rdv: { debut: d.debut, fin: d.fin, type: d.type, jour: formaterJourComplet(d.debut), heure: formaterHeure(d.debut) },
      // Le premier essai a déjà prévenu ORANE : ne pas renvoyer d'e-mail ni de Formspree.
      emailEnvoye: false,
      notificationEnvoyee: true,
    });

  // L'événement Google de cette demande existe-t-il déjà (réponse perdue après création) ?
  const evenementDejaCree = async () => {
    const ev = await evenementDuCreneau(demande.creneauId).catch(() => null);
    if (!ev) return null;
    if (ev.cleIdempotence === cle) return ev;
    if (!ev.cleIdempotence && ev.client?.email === demande.email) return ev;
    return null;
  };

  // Visio payée d'avance : pas encore confirmé, lien de paiement par SMS.
  const reponsePaiementEnAttente = async (d: {
    id: string; reference: string; debut: string; fin: string; expireLe: string; montantCentimes: number;
  }, request: Request) => {
    const jeton = nouveauJeton();
    await renouvelerJeton(d.id, jeton);
    const origine = process.env.SITE_URL?.replace(/\/+$/, "") ?? new URL(request.url).origin;
    const lien = `${origine}/paiement?ref=${d.reference}&jeton=${jeton}`;
    const montant = formaterPrix(d.montantCentimes / 100);
    const echeance = `${formaterJourComplet(d.expireLe)} à ${formaterHeure(d.expireLe)}`;
    const smsEnvoye = await envoyerSms(
      demande.telephone,
      `ORANE : pour confirmer votre seance en visioconference du ${formaterJourComplet(d.debut)} a ${formaterHeure(d.debut)}, reglez ${montant} avant le ${echeance} : ${lien} Sans paiement, le creneau sera libere.`,
    );
    if (smsEnvoye) await marquerSmsEnvoye(d.id).catch(() => undefined);
    const emailEnvoye = await envoyerEmail({
      ...emailLienPaiement({ id: demande.creneauId, debut: d.debut, fin: d.fin, type: "seance" }, demande, lien, montant, echeance),
      a: demande.email,
      repondreA: adresseNotification(),
    });
    return json({
      ok: true,
      enAttentePaiement: true,
      rdv: { debut: d.debut, fin: d.fin, type: "seance", mode: "visio", jour: formaterJourComplet(d.debut), heure: formaterHeure(d.debut) },
      paiement: { reference: d.reference, montant, lien, expireLe: d.expireLe, echeance, smsEnvoye },
      emailEnvoye,
      notificationEnvoyee: true,
    });
  };

  const reponseDecouverteDejaUtilisee = () =>
    json(
      { erreur: MESSAGE_DECOUVERTE_DEJA_UTILISEE, code: "decouverte_deja_utilisee", lienSeanceIndividuelle: LIEN_SEANCE_INDIVIDUELLE },
      { status: 409 },
    );

  // Découverte offerte : une seule fois par personne. L'enregistrement en base
  // (index uniques e-mail/téléphone normalisés) fait foi, même en cas de
  // réservations simultanées sur deux créneaux différents.
  const enregistrerSiDecouverte = async (entree: {
    type: string;
    creneauId: string;
    evenementId: string;
    debut: string;
    fin: string;
  }): Promise<boolean> => {
    if (entree.type !== "decouverte") return true;
    const enregistree = await enregistrerDecouverte({
      nom: demande.nom,
      email: demande.email,
      telephone: demande.telephone,
      creneauId: entree.creneauId,
      evenementId: entree.evenementId,
      cleIdempotence: cle,
      debut: entree.debut,
      fin: entree.fin,
    });
    return enregistree !== null;
  };

  let reprise = false;
  let confirmee = false;
  try {
    if (cleFournie) {
      const existante = await lireDemande(cle);
      if (existante) {
        if (existante.empreinte !== empreinte) {
          return json({ erreur: "Demande déjà utilisée pour un autre rendez-vous.", code: "cle_reutilisee" }, { status: 409 });
        }
        if (existante.statut === "confirmee") {
          // Réservation confirmée avant la mise en place du registre : on l'y inscrit.
          await enregistrerSiDecouverte({
            type: existante.type,
            creneauId: existante.creneauId,
            evenementId: existante.eventId ?? idEvenement,
            debut: existante.debut,
            fin: existante.fin,
          }).catch((erreur) => console.error("Inscription de la découverte au registre impossible", erreur));
          return reponseDeja(existante);
        }
        const ev = await evenementDejaCree();
        if (ev) {
          const ok = await enregistrerSiDecouverte({
            type: existante.type,
            creneauId: existante.creneauId,
            evenementId: ev.id,
            debut: existante.debut,
            fin: existante.fin,
          });
          if (!ok) {
            await supprimerEvenement(ev.id).catch(() => undefined);
            await marquerDemande(cle, "echouee").catch(() => undefined);
            return reponseDecouverteDejaUtilisee();
          }
          await marquerDemande(cle, "confirmee", ev.id);
          return reponseDeja(existante);
        }
        const paiementExistant = await demandeParCle(cle).catch(() => null);
        if (paiementExistant?.statut === "en_attente") {
          await traiterExpirationsPaiement().catch(() => 0);
          const encore = await demandeParCle(cle).catch(() => null);
          if (encore?.statut === "en_attente") return reponsePaiementEnAttente(encore, request);
        }
        if (!(await reprendreDemande(cle))) {
          return json(
            { erreur: "Votre réservation est déjà en cours d'enregistrement. Réessayez dans un instant.", code: "en_cours" },
            { status: 409 },
          );
        }
        reprise = true;
      }
    }

    // Un réessai de la même demande ne consomme pas le quota.
    if (!reprise) {
      const limite = await reponseLimite(
        request,
        "rdv",
        MAX_DEMANDES_PAR_HEURE,
        3600,
        "Trop de demandes. Réessayez plus tard ou appelez-nous.",
      );
      if (limite) return limite;
    }

    const creneau = await lireCreneau(demande.creneauId);
    if (!creneau) {
      if (reprise) await marquerDemande(cle, "echouee").catch(() => undefined);
      return json({ erreur: "Ce créneau n'existe plus. Choisissez-en un autre." }, { status: 404 });
    }
    if (Date.parse(creneau.debut) <= Date.now() + delaiMs()) {
      if (reprise) await marquerDemande(cle, "echouee").catch(() => undefined);
      return json({ erreur: `Ce créneau est trop proche pour être réservé en ligne : ${APPELER}.` }, { status: 409 });
    }

    if (creneau.type === "decouverte") {
      // Import unique des découvertes déjà réservées avant le registre.
      if (!(await synchroDecouvertesFaite())) {
        const debutSynchro = new Date(Date.now() - 3 * 365 * 86_400_000).toISOString();
        const finSynchro = new Date(Date.now() + 180 * 86_400_000).toISOString();
        await synchroniserDecouvertes(await evenements(debutSynchro, finSynchro));
      }
      if (await decouverteDejaUtilisee(demande.email, demande.telephone, cle)) {
        if (reprise) await marquerDemande(cle, "echouee").catch(() => undefined);
        return reponseDecouverteDejaUtilisee();
      }
    }

    if (!reprise) {
      const reclamee = await reclamerDemande({
        cle,
        creneauId: creneau.id,
        empreinte,
        debut: creneau.debut,
        fin: creneau.fin,
        type: creneau.type,
      });
      if (!reclamee) {
        // Double soumission simultanée : l'autre essai a réclamé la clé en premier.
        const existante = await lireDemande(cle);
        if (existante?.statut === "confirmee" && existante.empreinte === empreinte) return reponseDeja(existante);
        return json(
          { erreur: "Votre réservation est déjà en cours d'enregistrement. Réessayez dans un instant.", code: "en_cours" },
          { status: 409 },
        );
      }
    }

    // Verrou court : un seul visiteur à la fois peut réserver ce créneau.
    if (!(await prendreVerrou(creneau.id))) {
      await marquerDemande(cle, "echouee").catch(() => undefined);
      return json({ erreur: "Ce créneau vient d'être réservé par quelqu'un d'autre. Choisissez-en un autre." }, { status: 409 });
    }

    const client = { nom: demande.nom, telephone: demande.telephone, email: demande.email, message: demande.message };
    let evenementConfirmeId: string | null = null;

    try {
      // Google Agenda fait foi : si un événement occupe déjà ce créneau, il n'est plus disponible
      // (sauf si c'est celui de cette demande, créé lors d'un essai dont la réponse s'est perdue).
      const occupees = await occupations(creneau.debut, creneau.fin);
      if (occupees.some((o) => chevauche(o, creneau.debut, creneau.fin))) {
        const ev = await evenementDejaCree();
        if (!ev) {
          await libererVerrou(creneau.id);
          await marquerDemande(cle, "echouee").catch(() => undefined);
          return json({ erreur: "Ce créneau n'est plus disponible. Choisissez-en un autre." }, { status: 409 });
        }
        evenementConfirmeId = ev.id;
      } else if (creneau.type === "seance" && demande.mode === "visio" && paiementVisioActif()) {
        // Visioconférence payée d'avance : aucun événement Google avant
        // paiement. Le créneau est bloqué par la demande de paiement
        // jusqu'à l'échéance (24 h), puis libéré sans règlement.
        await traiterExpirationsPaiement().catch(() => 0);
        if (await paiementEnAttentePourCreneau(creneau.id)) {
          await libererVerrou(creneau.id);
          await marquerDemande(cle, "echouee").catch(() => undefined);
          return json({ erreur: "Ce créneau n'est plus disponible. Choisissez-en un autre." }, { status: 409 });
        }
        const tarifs = await lireTarifs().then((t) => t?.tarifs ?? TARIFS_PAR_DEFAUT).catch(() => TARIFS_PAR_DEFAUT);
        const expireMs = echeancePaiement(Date.now(), Date.parse(creneau.debut));
        const demandePaiement = await creerDemandePaiement({
          reference: nouvelleReference(),
          creneauId: creneau.id,
          cleIdempotence: cle,
          jeton: nouveauJeton(),
          nom: demande.nom,
          email: demande.email,
          telephone: demande.telephone,
          message: demande.message,
          montantCentimes: Math.round(tarifs.seance.prix * 100),
          debut: creneau.debut,
          fin: creneau.fin,
          expireLe: new Date(expireMs).toISOString(),
        });
        if (!demandePaiement) {
          await libererVerrou(creneau.id);
          await marquerDemande(cle, "echouee").catch(() => undefined);
          return json({ erreur: "Ce créneau n'est plus disponible. Choisissez-en un autre." }, { status: 409 });
        }
        confirmee = true; // en attente de paiement : ne pas marquer « echouee »
        return reponsePaiementEnAttente(demandePaiement, request);
      } else {
        const cree = await creerEvenement({
          titre: `ORANE : ${demande.nom} (${LIBELLE_TYPE[creneau.type]}${creneau.type === "seance" ? (demande.mode === "visio" ? " en visioconférence" : " à domicile") : ""})`,
          description: [
            "Rendez-vous réservé sur le site.",
            `Nom : ${demande.nom}`,
            `Téléphone : ${demande.telephone}`,
            `E-mail : ${demande.email}`,
            ...(demande.message ? [`Message : ${demande.message}`] : []),
          ].join("\n"),
          debutIso: creneau.debut,
          finIso: creneau.fin,
          ...(process.env.RDV_LIEU ? { lieu: process.env.RDV_LIEU } : {}),
          creneauId: creneau.id,
          client,
          idEvenement,
          cleIdempotence: cle,
        });
        evenementConfirmeId = cree.id;
      }
    } catch (erreur) {
      // Google a pu créer l'événement puis perdre la réponse : on vérifie avant d'échouer.
      const ev = await evenementDejaCree();
      if (!ev) {
        console.error("Réservation Google Agenda impossible", erreur);
        await libererVerrou(creneau.id);
        await marquerDemande(cle, "echouee").catch(() => undefined);
        return json({ erreur: `La réservation n'a pas pu être enregistrée : ${APPELER}.` }, { status: 502 });
      }
      evenementConfirmeId = ev.id;
    }

    if (!evenementConfirmeId) throw new Error("Événement Google introuvable après réservation");

    // Découverte : inscription au registre avant confirmation. Si une autre
    // réservation simultanée a gagné la course, on supprime cet événement et
    // on bloque avec le message prévu. Les séances individuelles payantes
    // ne sont jamais concernées.
    const decouverteOk = await enregistrerSiDecouverte({
      type: creneau.type,
      creneauId: creneau.id,
      evenementId: evenementConfirmeId,
      debut: creneau.debut,
      fin: creneau.fin,
    });
    if (!decouverteOk) {
      await supprimerEvenement(evenementConfirmeId).catch((erreur) =>
        console.error("Suppression de la découverte en doublon impossible", erreur),
      );
      await libererVerrou(creneau.id);
      await marquerDemande(cle, "echouee").catch(() => undefined);
      return reponseDecouverteDejaUtilisee();
    }

    // Confirmée en base avant les e-mails : un réessai rejoue cette confirmation
    // sans recréer d'événement ni renvoyer d'e-mails.
    await marquerDemande(cle, "confirmee", evenementConfirmeId);
    confirmee = true;
    // Le verrou n'est pas libéré : il expire seul (60 s), le temps que l'événement soit visible partout.

    // E-mails optionnels (Resend). Si ORANE n'a pas pu être prévenue par e-mail ici (`notificationEnvoyee: false`),
    // le site la prévient via Formspree depuis le navigateur.
    const tarifs = await lireTarifs()
      .then((t) => t?.tarifs ?? TARIFS_PAR_DEFAUT)
      .catch((erreur) => {
        console.error("Tarifs illisibles pour l'e-mail de confirmation", erreur);
        return null;
      });
    const notification = adresseNotification();
    const [, emailEnvoye, notificationEnvoyee] = await Promise.all([
      // Alerte instantanée pour ORANE (WhatsApp / ntfy) : sans coordonnées du client, détails dans Google Agenda.
      alerter({ jour: formaterJourComplet(creneau.debut), heure: formaterHeure(creneau.debut), type: LIBELLE_TYPE[creneau.type], lien: `${new URL(request.url).origin}/admin` }),
      envoyerEmail({ ...emailConfirmation(creneau, client, tarifs), a: client.email, repondreA: notification }),
      notification ? envoyerEmail({ ...emailNotification(creneau, client), a: notification, repondreA: client.email }) : Promise.resolve(false),
    ]);

    return json({
      ok: true,
      dejaEnregistre: false,
      rdv: { debut: creneau.debut, fin: creneau.fin, type: creneau.type, jour: formaterJourComplet(creneau.debut), heure: formaterHeure(creneau.debut) },
      emailEnvoye,
      notificationEnvoyee,
    });
  } catch (erreur) {
    console.error("Réservation impossible", erreur);
    if (!confirmee) await marquerDemande(cle, "echouee").catch(() => undefined);
    return json({ erreur: `La réservation a échoué : ${APPELER}.` }, { status: 502 });
  }
}
