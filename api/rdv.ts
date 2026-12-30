import { DELAI_MIN_RESERVATION_HEURES, LIBELLE_TYPE, TELEPHONE_CONTACT, formaterHeure, formaterJourComplet, validerReservation } from "../shared/rdv.js";
import "./_lib/config.js";
import { json, lireJson } from "./_lib/http.js";
import { origineValide } from "./_lib/auth.js";
import { reponseLimite } from "./_lib/rate-limit.js";
import { agendaConfigure, chevauche, creerEvenement, occupations } from "./_lib/google.js";
import { adresseNotification, emailConfigure, envoyerEmail } from "./_lib/email.js";
import { emailConfirmation, emailNotification } from "./_lib/emails-rdv.js";
import { alerter } from "./_lib/notifier.js";
import { lireTarifs, modeStockage } from "./_lib/store.js";
import { TARIFS_PAR_DEFAUT } from "../shared/tarifs.js";
import { libererVerrou, lireCreneau, lireCreneauxEntre, prendreVerrou } from "./_lib/rdv-store.js";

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

  const limite = await reponseLimite(
    request,
    "rdv",
    MAX_DEMANDES_PAR_HEURE,
    3600,
    "Trop de demandes. Réessayez plus tard ou appelez-nous.",
  );
  if (limite) return limite;

  try {
    const creneau = await lireCreneau(demande.creneauId);
    if (!creneau) return json({ erreur: "Ce créneau n'existe plus. Choisissez-en un autre." }, { status: 404 });
    if (Date.parse(creneau.debut) <= Date.now() + delaiMs()) {
      return json({ erreur: `Ce créneau est trop proche pour être réservé en ligne : ${APPELER}.` }, { status: 409 });
    }

    // Verrou court : un seul visiteur à la fois peut réserver ce créneau.
    if (!(await prendreVerrou(creneau.id))) {
      return json({ erreur: "Ce créneau vient d'être réservé par quelqu'un d'autre. Choisissez-en un autre." }, { status: 409 });
    }

    const client = { nom: demande.nom, telephone: demande.telephone, email: demande.email, message: demande.message };

    try {
      // Google Agenda fait foi : si un événement occupe déjà ce créneau, il n'est plus disponible.
      const occupees = await occupations(creneau.debut, creneau.fin);
      if (occupees.some((o) => chevauche(o, creneau.debut, creneau.fin))) {
        await libererVerrou(creneau.id);
        return json({ erreur: "Ce créneau n'est plus disponible. Choisissez-en un autre." }, { status: 409 });
      }
      await creerEvenement({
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
      });
    } catch (erreur) {
      console.error("Réservation Google Agenda impossible", erreur);
      await libererVerrou(creneau.id);
      return json({ erreur: `La réservation n'a pas pu être enregistrée : ${APPELER}.` }, { status: 502 });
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
      rdv: { debut: creneau.debut, fin: creneau.fin, type: creneau.type, jour: formaterJourComplet(creneau.debut), heure: formaterHeure(creneau.debut) },
      emailEnvoye,
      notificationEnvoyee,
    });
  } catch (erreur) {
    console.error("Réservation impossible", erreur);
    return json({ erreur: `La réservation a échoué : ${APPELER}.` }, { status: 502 });
  }
}
