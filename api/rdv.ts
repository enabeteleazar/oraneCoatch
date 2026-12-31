import { DELAI_MIN_RESERVATION_HEURES, LIBELLE_TYPE, TELEPHONE_CONTACT, formaterHeure, formaterJourComplet, validerReservation } from "../shared/rdv.js";
import "./_lib/config.js";
import { json, lireJson } from "./_lib/http.js";
import { origineValide } from "./_lib/auth.js";
import { reponseLimite } from "./_lib/rate-limit.js";
import { agendaConfigure, chevauche, creerEvenement, evenementDuCreneau, occupations } from "./_lib/google.js";
import { adresseNotification, emailConfigure, envoyerEmail } from "./_lib/email.js";
import { emailConfirmation, emailNotification } from "./_lib/emails-rdv.js";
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

const MAX_DEMANDES_PAR_HEURE = 8;
const MAX_LECTURES_PAR_10_MIN = 60;
const HORIZON_JOURS = 60;
const delaiMs = () => DELAI_MIN_RESERVATION_HEURES * 3_600_000;
const APPELER = `appelez le ${TELEPHONE_CONTACT}`;

/** Public : créneaux libres. Un créneau est occupé dès qu'un événement Google Agenda chevauche son horaire. */
export async function GET(request: Request) {
  // `confirmationEmail` : la page ne promet un e-mail que si le serveur peut réellement en envoyer.
  const base = { delaiMinHeures: DELAI_MIN_RESERVATION_HEURES, confirmationEmail: emailConfigure() };
  if (modeStockage() === "aucune" || !agendaConfigure()) return json({ creneaux: [], reservationDisponible: false, ...base });
  const limite = await reponseLimite(request, "rdv-lecture", MAX_LECTURES_PAR_10_MIN, 600);
  if (limite) return limite;

  try {
    const debut = new Date(Date.now() + delaiMs()).toISOString();
    const fin = new Date(Date.now() + HORIZON_JOURS * 86_400_000).toISOString();
    const creneaux = await lireCreneauxEntre(debut, fin, true, true);
    if (creneaux.length === 0) return json({ creneaux: [], reservationDisponible: true, ...base });

    const premier = creneaux[0]; const dernier = creneaux[creneaux.length - 1]; if (!premier || !dernier) return json({ creneaux: [], reservationDisponible: true, ...base }); const occupees = await occupations(premier.debut, dernier.fin);
    const libres = creneaux.filter((c) => !occupees.some((o) => chevauche(o, c.debut, c.fin))).slice(0, 300);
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
    .update(JSON.stringify([demande.creneauId, demande.email, demande.nom, demande.telephone, demande.message]))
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

  let reprise = false;
  let confirmee = false;
  try {
    if (cleFournie) {
      const existante = await lireDemande(cle);
      if (existante) {
        if (existante.empreinte !== empreinte) {
          return json({ erreur: "Demande déjà utilisée pour un autre rendez-vous.", code: "cle_reutilisee" }, { status: 409 });
        }
        if (existante.statut === "confirmee") return reponseDeja(existante);
        const ev = await evenementDejaCree();
        if (ev) {
          await marquerDemande(cle, "confirmee", ev.id);
          return reponseDeja(existante);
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
        await marquerDemande(cle, "confirmee", ev.id);
        confirmee = true;
      } else {
        const cree = await creerEvenement({
          titre: `ORANE : ${demande.nom} (${LIBELLE_TYPE[creneau.type]})`,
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
        // Confirmée en base avant les e-mails : un réessai rejoue cette confirmation
        // sans recréer d'événement ni renvoyer d'e-mails.
        await marquerDemande(cle, "confirmee", cree.id);
        confirmee = true;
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
      await marquerDemande(cle, "confirmee", ev.id);
      confirmee = true;
    }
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
