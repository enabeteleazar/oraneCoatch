import { useEffect, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeft, Leaf } from "lucide-react";

/**
 * N'y inscrire que des informations confirmées par Orane, jamais de texte provisoire.
 * - TODO : vérifier la région d'hébergement choisie pour Google, Neon, Formspree et Resend.
 * - Les durées de conservation sont des valeurs usuelles proposées : à confirmer.
 * - Les polices sont auto-hébergées : aucun élément externe n'est chargé par le site.
 *   Si un service tiers est ajouté un jour (statistiques, carte, vidéo, etc.), mettre à jour
 *   l'article 3 et ajouter un article dédié.
 */
const infos = {
  responsable: "ORANE – Coach thérapeutique",
  exploitant: "Orane-Marie JAMS",
  adresse: "Rue de Beaugis, 51260 Saron-sur-Aube",
  email: "contact@orane-coach-therapeutique.fr",
  telephone: "06 86 54 47 66",
  telephoneHref: "tel:+33686544766",
  hebergeur: "Vercel Inc.",
  // Repères : recommandation CNIL (3 ans après le dernier contact) et prescription civile (5 ans, art. 2224 du Code civil).
  dureeReservation: "3 ans après le dernier échange (demande sans suite) ou 5 ans après la dernière séance",
  dureeMessages: "3 ans après le dernier échange",
  dureeSuivi: "5 ans après la dernière séance (délai légal de prescription)",
  miseAJour: "2 janvier 2027",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-primary/20 py-8 first:border-t-0 first:pt-0">
      <h2 className="display-serif text-2xl md:text-[2rem]">{title}</h2>
      <div className="mt-4 space-y-3 text-[.97rem] leading-[1.85] text-foreground/75">{children}</div>
    </section>
  );
}

const strong = "font-medium text-foreground";
const ext = "text-primary underline underline-offset-4";

export default function PolitiqueConfidentialite() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Politique de confidentialité | ORANE – Coach thérapeutique";
    window.scrollTo(0, 0);
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <div className="site-shell min-h-[100dvh] bg-background text-foreground">
      <header className="border-b border-primary/15 bg-[#f7f4ec]">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between px-5 py-5 md:px-10 lg:px-[7.2%]">
          <Link href="/" aria-label="ORANE, retour à l'accueil" className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/35 text-primary">
              <Leaf size={19} strokeWidth={1.3} />
            </span>
            <span className="leading-none">
              <span className="block text-[1.18rem] font-medium tracking-[.28em]">ORANE</span>
              <span className="mt-1.5 block text-[.52rem] tracking-[.19em] text-muted-foreground">COACH THÉRAPEUTIQUE</span>
            </span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-foreground/75 transition-colors hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
          >
            <ArrowLeft size={15} /> Retour au site
          </Link>
        </div>
      </header>

      <main className="bg-[#f7f4ec] py-16 md:py-24">
        <div className="mx-auto max-w-[820px] px-6 md:px-10">
          <p className="eyebrow mb-5 text-primary">Vos données, votre confiance</p>
          <h1 className="display-serif text-5xl leading-[1] md:text-[4.5rem]">
            Politique de <span className="italic text-primary">confidentialité</span>
          </h1>
          <p className="mt-6 text-sm text-muted-foreground">Dernière mise à jour : {infos.miseAJour}</p>
          <p className="mt-8 text-[1.02rem] leading-[1.9] text-foreground/75">
            Vous confiez parfois des choses personnelles à ORANE. Cette page explique, simplement, quelles données
            sont recueillies, pourquoi, combien de temps elles sont conservées et comment exercer vos droits.
          </p>

          <div className="mt-12">
            <Section title="1. Qui est responsable de vos données ?">
              <p>
                Le responsable du traitement est <strong className={strong}>{infos.responsable}</strong>, exploité
                par {infos.exploitant}.
              </p>
              <ul className="space-y-1">
                <li><strong className={strong}>Adresse :</strong> {infos.adresse}</li>
                <li><strong className={strong}>E-mail :</strong> <a href={`mailto:${infos.email}`} className={`${ext} break-words`}>{infos.email}</a></li>
                <li>
                  <strong className={strong}>Téléphone :</strong>{" "}
                  <a href={infos.telephoneHref} className={ext}>{infos.telephone}</a>
                </li>
              </ul>
              <p>
                Les informations complètes sur l'éditeur figurent dans les{" "}
                <Link href="/mentions-legales" className={ext}>mentions légales</Link>.
              </p>
            </Section>

            <Section title="2. Quelles données, pour quoi faire ?">
              <p>Les données ne sont recueillies que lorsque vous prenez contact ou que vous êtes accompagné(e).</p>
              <ul className="list-disc space-y-3 pl-5">
                <li>
                  <strong className={strong}>Prise de contact.</strong> Par le formulaire du site : nom, adresse e-mail et
                  message. Par téléphone, e-mail ou WhatsApp : les informations que vous communiquez. Finalité : vous
                  répondre et organiser un rendez-vous. Base légale : mesures précontractuelles prises à votre
                  demande.
                </li>
                <li>
                  <strong className={strong}>Réservation en ligne.</strong> Lorsque vous réservez un créneau sur ce
                  site : nom, téléphone, adresse e-mail, message facultatif et créneau choisi. Finalité : enregistrer
                  votre rendez-vous dans l'agenda de l'exploitant et le prévenir. Pour la séance découverte offerte,
                  votre nom, votre e-mail et votre téléphone sont aussi conservés dans un registre afin de vérifier
                  qu'elle n'est réservée qu'une seule fois par personne. Base légale : mesures
                  précontractuelles prises à votre demande.
                </li>
                <li>
                  <strong className={strong}>Accompagnement.</strong> Informations utiles au suivi de vos séances
                  (dates, éléments que vous choisissez de partager). Finalité : assurer l'accompagnement. Base
                  légale : exécution du contrat.
                </li>
                <li>
                  <strong className={strong}>Facturation et comptabilité.</strong> Identité, adresse, montants des
                  séances. Base légale : obligation légale.
                </li>
                <li>
                  <strong className={strong}>Témoignages (facultatif).</strong> Si vous acceptez de publier un
                  témoignage sur ce site : votre prénom ou initiale et le texte que vous avez validé. Base légale :
                  votre consentement, que vous pouvez retirer à tout moment en nous écrivant, ce qui entraîne le
                  retrait du témoignage.
                </li>
              </ul>
              <p>
                Au cours des séances, vous pouvez être amené(e) à évoquer des éléments très personnels, notamment
                votre état de santé ou votre vie privée. Ce sont des données dites sensibles. Elles ne sont
                recueillies que si vous les partagez volontairement, avec votre accord, et uniquement pour
                l'accompagnement. Vous êtes libre de ne rien dire que vous ne souhaitez pas partager.
              </p>
            </Section>

            <Section title="3. Ce que ce site ne fait pas">
              <p>
                Hormis le formulaire de contact et le formulaire de réservation d'un rendez-vous, ce site ne
                contient aucun formulaire de collecte. Il n'utilise aucun outil de mesure d'audience, aucune publicité et ne dépose aucun cookie
                de suivi. Les polices de caractères sont hébergées avec le site : votre
                navigateur ne contacte aucun service tiers pour les afficher. Vous n'avez donc aucun bandeau de
                consentement à renseigner.
              </p>
            </Section>

            <Section title="4. Qui peut accéder à vos données ?">
              <p>
                Vos données sont destinées à l'exploitant du site. Elles ne sont ni vendues, ni louées, ni cédées à
                des fins commerciales.
              </p>
              <p>
                Seul l'hébergeur technique du site ({infos.hebergeur}) peut y avoir accès, au titre de sa mission
                d'hébergement.
              </p>
              <p>
                Le fonctionnement du site s'appuie sur des prestataires techniques qui traitent des données pour le
                compte de l'exploitant : Google (Google Agenda, où sont enregistrés les rendez-vous), Neon (base de
                données des créneaux proposés, des tarifs, du registre des séances découverte déjà utilisées et des
                demandes de paiement des séances en visioconférence : nom, e-mail et téléphone), Monetico (CIC,
                paiement par carte des séances en visioconférence : aucune donnée bancaire ne transite par ce site)
                et le fournisseur d'envoi de SMS (lien de paiement et confirmation), Formspree (réception du formulaire de contact et des notifications de rendez-vous par
                e-mail) et Resend (envoi des e-mails de confirmation). Pour prévenir l'exploitant d'une nouvelle réservation, un message ne contenant que la date, l'heure et
                le type de séance (aucune coordonnée) peut être envoyé via WhatsApp (Meta) ou ntfy. Si vous cliquez sur
                le bouton WhatsApp, votre échange est ensuite soumis aux conditions de WhatsApp. Certains de ces
                prestataires peuvent traiter des données hors de l'Union européenne, dans le cadre des garanties
                prévues par le RGPD.
              </p>
            </Section>

            <Section title="5. Combien de temps sont-elles conservées ?">
              <ul className="list-disc space-y-2 pl-5">
                <li><strong className={strong}>Demande de contact sans suite :</strong> 3 ans après le dernier échange.</li>
                <li><strong className={strong}>Réservation en ligne :</strong> l'événement inscrit à l'agenda de l'exploitant est conservé {infos.dureeReservation}.</li>
                <li><strong className={strong}>Registre des séances découverte :</strong> nom, e-mail et téléphone sont conservés 5 ans après la séance découverte, puis supprimés.</li>
                <li><strong className={strong}>Demandes de paiement (visioconférence) :</strong> nom, e-mail, téléphone, montant et statut du paiement sont conservés 5 ans, puis supprimés ; les pièces comptables associées 10 ans.</li>
                <li><strong className={strong}>Messages reçus par le formulaire de contact :</strong> {infos.dureeMessages}.</li>
                <li><strong className={strong}>Données de suivi d'accompagnement :</strong> pendant la durée de l'accompagnement, puis {infos.dureeSuivi}.</li>
                <li><strong className={strong}>Pièces comptables (factures) :</strong> 10 ans, conformément à la loi.</li>
              </ul>
              <p>À l'issue de ces délais, les données sont supprimées ou anonymisées.</p>
            </Section>

            <Section title="6. Comment sont-elles protégées ?">
              <p>
                L'exploitant met en œuvre des mesures raisonnables pour protéger vos données contre l'accès, la
                perte ou la divulgation non autorisés. Les échanges de séance sont tenus
                confidentiels.
              </p>
            </Section>

            <Section title="7. Quels sont vos droits ?">
              <p>Vous disposez à tout moment des droits suivants sur vos données :</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>accès et copie de vos données ;</li>
                <li>rectification des informations inexactes ;</li>
                <li>effacement, dans les conditions prévues par la loi ;</li>
                <li>limitation du traitement et opposition, pour des motifs légitimes ;</li>
                <li>portabilité des données que vous avez fournies ;</li>
                <li>retrait de votre consentement, à tout moment, lorsque le traitement repose dessus ;</li>
                <li>définition de directives sur le sort de vos données après votre décès.</li>
              </ul>
              <p>
                Pour exercer ces droits, utilisez les coordonnées indiquées à l'article 1. Une
                réponse vous est apportée dans un délai d'un mois. Un justificatif d'identité peut être demandé en
                cas de doute raisonnable.
              </p>
              <p>
                Si vous estimez que vos droits ne sont pas respectés, vous pouvez introduire une réclamation auprès
                de la CNIL :{" "}
                <a href="https://www.cnil.fr/fr/plaintes" target="_blank" rel="noreferrer" className={ext}>cnil.fr/fr/plaintes</a>
                {" "}(Commission nationale de l'informatique et des libertés, 3 place de Fontenoy, TSA 80715,
                75334 Paris Cedex 07).
              </p>
            </Section>

            <Section title="8. Évolution de cette politique">
              <p>
                Cette politique peut être mise à jour, notamment si le site évolue (par exemple l'ajout d'un
                formulaire de contact). La date de dernière mise à jour figure en haut de cette page.
              </p>
            </Section>
          </div>

          <Link
            href="/"
            className="group mt-6 inline-flex items-center gap-3 border-b border-primary/40 pb-2 text-sm font-medium text-primary transition-colors hover:border-primary hover:text-[#4f5940]"
          >
            <ArrowLeft size={15} className="transition-transform group-hover:-translate-x-1" /> Retour à l'accueil
          </Link>
        </div>
      </main>
    </div>
  );
}
