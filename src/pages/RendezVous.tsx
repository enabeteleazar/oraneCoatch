import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarCheck, CalendarPlus, CalendarX, Check, Leaf, Phone } from "lucide-react";
import { LIBELLE_MODE, LIBELLE_TYPE, TELEPHONE_CONTACT, cleJour, formaterHeure, formaterJour, type Creneau, type ModeSeance, type TypeCreneau } from "../../shared/rdv";
import { CONDITIONS_ANNULATION, TEXTE_PAIEMENT_VISIO } from "../../shared/paiement";
import { appeler, messageErreur } from "@/lib/api";
import { envoyerFormspree, formspreeConfigure, whatsappUrl } from "@/lib/contact";
import { creerIcs } from "../../shared/ics";
import { Tarif, useTarifs } from "@/lib/tarifs";
import EncartUrgence from "@/components/EncartUrgence";

const telHref = "tel:+33686544766";
const JOURS_AFFICHES = 8;

type Confirmation = { jour: string; heure: string; type: TypeCreneau; debut: string; fin: string; emailEnvoye: boolean; prevenu: boolean; email: string };

type ReponseCreneaux = {
  creneaux: Creneau[];
  reservationDisponible: boolean;
  confirmationEmail?: boolean;
  paiementVisioActif?: boolean;
};
type AttentePaiement = { jour: string; heure: string; montant: string; lien: string; echeance: string; smsEnvoye: boolean; emailEnvoye: boolean };

async function chargerCreneaux(): Promise<ReponseCreneaux> {
  const r = await appeler("rdv");
  if (r.status === 404) return { creneaux: [], reservationDisponible: false }; // pas d'API (hébergement statique)
  if (!r.ok) throw new Error(messageErreur(r, "Créneaux indisponibles"));
  const pv = r.data?.paiementVisio as { actif?: boolean } | undefined;
  return { creneaux: (r.data?.creneaux as Creneau[]) ?? [], reservationDisponible: r.data?.reservationDisponible !== false, confirmationEmail: r.data?.confirmationEmail === true, paiementVisioActif: pv?.actif === true };
}

const champ =
  "h-12 w-full rounded-xl border border-primary/25 bg-[#fbf9f3] px-4 text-base outline-none transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30";
const bouton =
  "inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-primary px-8 text-sm font-medium text-primary-foreground transition duration-300 hover:-translate-y-0.5 hover:bg-[#4f5940] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-60";

export default function RendezVous() {
  const queryClient = useQueryClient();
  const tarifs = useTarifs();
  const whatsapp = whatsappUrl("Bonjour, je souhaite prendre rendez-vous avec ORANE.");
  const formRef = useRef<HTMLFormElement>(null);

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["creneaux"],
    queryFn: chargerCreneaux,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const creneaux = data?.creneaux;
  const reservationDisponible = data?.reservationDisponible !== false;

  const [filtre, setFiltre] = useState<TypeCreneau | "tous">(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("type") === "seance" ? "seance" : "tous",
  );
  const [joursVisibles, setJoursVisibles] = useState(JOURS_AFFICHES);
  const [choix, setChoix] = useState<string | null>(null);
  const [nom, setNom] = useState("");
  const [telephone, setTelephone] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [consentement, setConsentement] = useState(false);
  const [piege, setPiege] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [decouverteDejaUtilisee, setDecouverteDejaUtilisee] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [mode, setMode] = useState<ModeSeance>("visio");
  const [attentePaiement, setAttentePaiement] = useState<AttentePaiement | null>(null);
  // Clé d'idempotence d'une soumission : conservée entre les réessais pour le même
  // créneau, régénérée si le créneau change. Un double envoi ne crée qu'un rendez-vous.
  const cleIdempotence = useRef<{ creneauId: string; mode: ModeSeance; cle: string } | null>(null);

  useEffect(() => {
    const ancienTitre = document.title;
    document.title = "Prendre rendez-vous | ORANE – Coach thérapeutique";
    window.scrollTo(0, 0);
    return () => {
      document.title = ancienTitre;
    };
  }, []);

  const types = useMemo(() => [...new Set((creneaux ?? []).map((c) => c.type))], [creneaux]);
  const visibles = useMemo(() => (creneaux ?? []).filter((c) => filtre === "tous" || c.type === filtre), [creneaux, filtre]);
  const jours = useMemo(() => {
    const groupes = new Map<string, Creneau[]>();
    for (const c of visibles) groupes.set(cleJour(c.debut), [...(groupes.get(cleJour(c.debut)) ?? []), c]);
    return [...groupes.entries()];
  }, [visibles]);

  const creneauChoisi = (creneaux ?? []).find((c) => c.id === choix) ?? null;

  useEffect(() => {
    // si le créneau choisi n'est plus proposé (réservé entre-temps), on désélectionne
    if (choix && creneaux && !creneaux.some((c) => c.id === choix)) setChoix(null);
  }, [choix, creneaux]);

  const libelleType = (t: TypeCreneau) => (t === "decouverte" ? tarifs.decouverte.titre : LIBELLE_TYPE[t]);
  const detailType = (t: TypeCreneau) =>
    t === "decouverte" ? `${tarifs.decouverte.duree} · ${tarifs.decouverte.prix}` : `${tarifs.seance.duree} · ${tarifs.seance.prix}`;

  function telechargerIcs(c: Confirmation) {
    const contenu = creerIcs({
      uid: c.debut,
      debutIso: c.debut,
      finIso: c.fin,
      titre: `${libelleType(c.type)} : ORANE`,
      description: `Rendez-vous avec ORANE. Pour modifier ou annuler : ${TELEPHONE_CONTACT}.`,
    });
    const url = URL.createObjectURL(new Blob([contenu], { type: "text/calendar;charset=utf-8" }));
    const lien = document.createElement("a");
    lien.href = url;
    lien.download = "rendez-vous-orane.ics";
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
    URL.revokeObjectURL(url);
  }

  async function reserver(e: FormEvent) {
    e.preventDefault();
    if (!creneauChoisi) {
      setErreur("Choisissez d'abord un créneau.");
      return;
    }
    setEnvoi(true);
    setErreur("");
    setDecouverteDejaUtilisee(false);
    if (cleIdempotence.current?.creneauId !== creneauChoisi.id || cleIdempotence.current?.mode !== mode) {
      cleIdempotence.current = { creneauId: creneauChoisi.id, mode, cle: crypto.randomUUID() };
    }
    const r = await appeler("rdv", {
      method: "POST",
      body: JSON.stringify({
        creneauId: creneauChoisi.id,
        ...(creneauChoisi.type === "seance" ? { mode } : {}),
        nom,
        telephone,
        email,
        message,
        consentement,
        site: piege,
        cleIdempotence: cleIdempotence.current.cle,
      }),
    });
    setEnvoi(false);

    if (r.ok && r.data?.enAttentePaiement && r.data?.paiement && r.data?.rdv) {
      const rdv = r.data.rdv as { jour: string; heure: string };
      const paiement = r.data.paiement as { montant: string; lien: string; echeance: string; smsEnvoye: boolean };
      setAttentePaiement({ jour: rdv.jour, heure: rdv.heure, montant: paiement.montant, lien: paiement.lien, echeance: paiement.echeance, smsEnvoye: paiement.smsEnvoye, emailEnvoye: r.data.emailEnvoye === true });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (r.ok && r.data?.rdv) {
      const rdv = r.data.rdv as { jour: string; heure: string; type: TypeCreneau; debut: string; fin: string };
      const emailEnvoye = r.data.emailEnvoye === true;

      // Si le serveur n'a pas pu prévenir ORANE par e-mail, elle l'est par Formspree (depuis le navigateur).
      let prevenu = r.data.notificationEnvoyee === true || r.data.dejaEnregistre === true;
      if (!prevenu && formspreeConfigure()) {
        const envoi = await envoyerFormspree({
          _subject: `Nouveau rendez-vous : ${nom.trim()}, ${rdv.jour} à ${rdv.heure}`,
          name: nom.trim(),
          email: email.trim(),
          phone: telephone.trim(),
          rendez_vous: `${rdv.jour} à ${rdv.heure}`,
          type: libelleType(rdv.type),
          message: message.trim(),
          _gotcha: "",
        });
        prevenu = envoi.ok;
      }

      setConfirmation({ jour: rdv.jour, heure: rdv.heure, type: rdv.type, debut: rdv.debut, fin: rdv.fin, emailEnvoye, prevenu, email });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      setErreur(messageErreur(r, `La réservation a échoué. Réessayez ou appelez le ${TELEPHONE_CONTACT}.`));
      if (r.data?.code === "decouverte_deja_utilisee") {
        setDecouverteDejaUtilisee(true);
        setChoix(null);
      }
      // « en_cours » : même demande déjà en enregistrement, on garde le créneau et la clé pour réessayer.
      if ((r.status === 409 && r.data?.code !== "en_cours") || r.status === 404) {
        setChoix(null);
        await queryClient.invalidateQueries({ queryKey: ["creneaux"] });
      }
    }
  }

  const entete = (
    <header className="border-b border-primary/15 bg-[#f7f4ec]">
      <div className="mx-auto flex max-w-[1120px] items-center justify-between px-5 py-5 md:px-10">
        <Link href="/" aria-label="ORANE, retour à l'accueil" className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/35 text-primary">
            <Leaf size={19} strokeWidth={1.3} />
          </span>
          <span className="leading-none">
            <span className="block text-[1.18rem] font-medium tracking-[.28em]">ORANE</span>
            <span className="mt-1.5 block text-[.52rem] tracking-[.19em] text-muted-foreground">COACH THÉRAPEUTIQUE</span>
          </span>
        </Link>
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-foreground/75 transition-colors hover:text-primary">
          <ArrowLeft size={15} /> Retour au site
        </Link>
      </div>
    </header>
  );

  if (attentePaiement) {
    return (
      <div className="site-shell min-h-[100dvh] bg-background text-foreground">
        {entete}
        <main className="bg-[#f7f4ec] py-16 md:py-24">
          <div className="mx-auto max-w-[640px] px-6 text-center md:px-10">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/15 text-primary">
              <CalendarCheck size={30} strokeWidth={1.4} aria-hidden="true" />
            </span>
            <h1 className="display-serif mt-6 text-5xl leading-[1.02] md:text-6xl" role="status">
              Plus qu'une étape : <span className="italic text-primary">le paiement.</span>
            </h1>
            <div className="mx-auto mt-8 max-w-[420px] rounded-2xl border border-primary/20 bg-[#f1eee3] p-6">
              <p className="text-sm text-muted-foreground">Séance individuelle en visioconférence</p>
              <p className="display-serif mt-1 text-3xl">{attentePaiement.jour}</p>
              <p className="mt-1 text-xl font-medium text-primary">{attentePaiement.heure}</p>
              <p className="mt-3 text-sm">{attentePaiement.montant} à régler avant le {attentePaiement.echeance}</p>
            </div>
            <p className="mx-auto mt-7 max-w-[500px] text-base leading-[1.9] text-foreground/75">
              {attentePaiement.smsEnvoye
                ? "Un lien de paiement sécurisé vient de vous être envoyé par SMS"
                : "Voici votre lien de paiement sécurisé"}
              {attentePaiement.emailEnvoye ? ", et par e-mail" : ""}. Le rendez-vous ne sera confirmé qu'après réception
              du paiement ; sans paiement dans le délai, le créneau sera libéré. Le lien de visioconférence vous sera
              envoyé après confirmation.
            </p>
            <a href={attentePaiement.lien} className={`${bouton} mt-8`}>Payer ma séance ({attentePaiement.montant})</a>
            <p className="mx-auto mt-7 max-w-[500px] text-sm leading-[1.8] text-foreground/65">{CONDITIONS_ANNULATION}</p>
            <p className="mt-4 text-sm leading-[1.8] text-foreground/65">
              Une question ? Appelez le <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>.
            </p>
          </div>
        </main>
      </div>
    );
  }

  if (confirmation) {
    return (
      <div className="site-shell min-h-[100dvh] bg-background text-foreground">
        {entete}
        <main className="bg-[#f7f4ec] py-16 md:py-24">
          <div className="mx-auto max-w-[640px] px-6 text-center md:px-10">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/15 text-primary">
              <CalendarCheck size={30} strokeWidth={1.4} aria-hidden="true" />
            </span>
            <h1 className="display-serif mt-6 text-5xl leading-[1.02] md:text-6xl" role="status">
              Rendez-vous <span className="italic text-primary">confirmé.</span>
            </h1>
            <div className="mx-auto mt-8 max-w-[420px] rounded-2xl border border-primary/20 bg-[#f1eee3] p-6">
              <p className="text-sm text-muted-foreground">{libelleType(confirmation.type)}</p>
              <p className="display-serif mt-1 text-3xl">{confirmation.jour}</p>
              <p className="mt-1 text-xl font-medium text-primary">{confirmation.heure}</p>
            </div>
            <p className="mx-auto mt-7 max-w-[480px] text-base leading-[1.9] text-foreground/75">
              {confirmation.emailEnvoye ? (
                <>
                  Un e-mail de confirmation vient d'être envoyé à <strong className="font-medium text-foreground">{confirmation.email}</strong>.
                  Pensez à vérifier vos courriers indésirables.
                </>
              ) : (
                <>
                  Votre rendez-vous est bien enregistré. Notez la date et l'heure ci-dessus
                  {confirmation.prevenu ? " : ORANE en a été informé(e) par e-mail." : "."}
                </>
              )}
            </p>
            <button type="button" onClick={() => telechargerIcs(confirmation)} className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4">
              <CalendarPlus size={16} aria-hidden="true" /> Ajouter à mon agenda
            </button>
            <p className="mt-4 text-sm leading-[1.8] text-foreground/65">
              Pour modifier ou annuler, appelez le{" "}
              <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>.
            </p>
            <Link href="/" className={`${bouton} mt-9`}>Retour à l'accueil</Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="site-shell min-h-[100dvh] bg-background text-foreground">
      {entete}
      <main className="bg-[#f7f4ec] py-14 md:py-20">
        <div className="mx-auto max-w-[1120px] px-6 md:px-10">
          <p className="eyebrow mb-5 text-primary">Rendez-vous en ligne</p>
          <h1 className="display-serif text-5xl leading-[1] md:text-[4.6rem]">
            Prendre <span className="italic text-primary">rendez-vous.</span>
          </h1>
          <p className="mt-6 max-w-[560px] text-base leading-[1.9] text-foreground/72">
            Choisissez un créneau, puis laissez vos coordonnées. La confirmation s'affiche aussitôt à l'écran
            {data?.confirmationEmail ? " et vous est envoyée par e-mail" : ", et vous pouvez l'ajouter à votre agenda"}. Vous préférez en parler d'abord ?
            Appelez le{" "}
            <a href={telHref} className="whitespace-nowrap text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>
            {whatsapp && <> ou écrivez sur <a href={whatsapp} target="_blank" rel="noreferrer noopener" className="text-primary underline underline-offset-4">WhatsApp</a></>}.
          </p>

          <div className="mt-12 grid gap-12 lg:grid-cols-[1.1fr_.9fr] lg:gap-16">
            {/* Étape 1 : créneaux */}
            <section aria-labelledby="etape-creneau">
              <h2 id="etape-creneau" className="display-serif text-3xl md:text-4xl">1. Choisissez un créneau</h2>

              {types.length > 1 && (
                <div role="group" aria-label="Type de séance" className="mt-5 flex flex-wrap gap-2">
                  {(["tous", ...types] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={filtre === t}
                      onClick={() => setFiltre(t)}
                      className={`rounded-full border px-4 py-2 text-sm transition-colors ${
                        filtre === t ? "border-primary bg-primary text-primary-foreground" : "border-primary/30 text-primary hover:bg-primary/10"
                      }`}
                    >
                      {t === "tous" ? "Tous" : (
                        <>
                          {libelleType(t)} <span className="opacity-75">· <Tarif pret={tarifs.pret}>{detailType(t)}</Tarif></span>
                        </>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {types.length === 1 && types[0] && (
                <p className="mt-4 text-sm text-foreground/70">
                  {libelleType(types[0])} · <Tarif pret={tarifs.pret}>{detailType(types[0])}</Tarif>
                </p>
              )}

              {isPending && <p className="mt-8 text-sm text-muted-foreground">Chargement des créneaux…</p>}

              {isError && (
                <div role="alert" className="mt-8 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 text-sm leading-[1.8]">
                  Les créneaux ne peuvent pas être affichés pour le moment.{" "}
                  <button type="button" onClick={() => refetch()} className="text-primary underline underline-offset-4">Réessayer</button>{" "}
                  ou appelez le <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>.
                </div>
              )}

              {!isPending && !isError && jours.length === 0 && (
                <div className="mt-8 flex gap-4 rounded-2xl border border-primary/25 bg-[#f1eee3] p-6">
                  <CalendarX size={24} strokeWidth={1.4} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                  <div className="text-sm leading-[1.85] text-foreground/75">
                    <p className="font-medium text-foreground">
                      {reservationDisponible ? "Aucun créneau disponible pour le moment." : "La réservation en ligne n'est pas disponible pour le moment."}
                    </p>
                    <p className="mt-1">
                      {reservationDisponible ? "De nouveaux créneaux sont régulièrement ajoutés. Vous pouvez aussi appeler le" : "Vous pouvez prendre rendez-vous en appelant le"}{" "}
                      <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>.
                    </p>
                  </div>
                </div>
              )}

              <div className="mt-7 space-y-7">
                {jours.slice(0, joursVisibles).map(([cle, liste]) => (
                  <fieldset key={cle}>
                    <legend className="text-sm font-medium tracking-[.03em] text-primary">{formaterJour(liste[0]?.debut ?? cle)}</legend>
                    <div className="mt-3 flex flex-wrap gap-2.5">
                      {liste.map((c) => (
                        <label key={c.id} className="cursor-pointer">
                          <input
                            type="radio"
                            name="creneau"
                            value={c.id}
                            checked={choix === c.id}
                            onChange={() => {
                              setChoix(c.id);
                              setErreur("");
                              window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                            }}
                            className="peer sr-only"
                          />
                          <span className="inline-flex min-h-[48px] min-w-[84px] flex-col items-center justify-center rounded-xl border border-primary/30 bg-[#fbf9f3] px-4 py-2 text-center transition-colors hover:border-primary peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
                            <span className="text-base font-medium tabular-nums">{formaterHeure(c.debut)}</span>
                            {filtre === "tous" && types.length > 1 && <span className="text-[.68rem] opacity-75">{c.type === "decouverte" ? "Découverte" : "Séance"}</span>}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>

              {jours.length > joursVisibles && (
                <button type="button" onClick={() => setJoursVisibles((n) => n + JOURS_AFFICHES)} className="mt-7 text-sm font-medium text-primary underline underline-offset-4">
                  Afficher plus de dates
                </button>
              )}
            </section>

            {/* Étape 2 : coordonnées */}
            <section aria-labelledby="etape-coordonnees" className="lg:sticky lg:top-8 lg:self-start">
              <h2 id="etape-coordonnees" className="display-serif text-3xl md:text-4xl">2. Vos coordonnées</h2>

              <form ref={formRef} onSubmit={reserver} className="mt-5 scroll-mt-6 rounded-2xl border border-primary/20 bg-[#f1eee3] p-5 md:p-6" noValidate={false}>
                <div aria-live="polite" className="mb-5 rounded-xl border border-primary/25 bg-[#f8f5ed] p-4 text-sm">
                  {creneauChoisi ? (
                    <>
                      <span className="text-muted-foreground">Votre créneau</span>
                      <p className="mt-0.5 font-medium">
                        {formaterJour(creneauChoisi.debut)} à {formaterHeure(creneauChoisi.debut)}
                      </p>
                      <p className="text-xs text-foreground/65">{libelleType(creneauChoisi.type)}</p>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Choisissez d'abord un créneau (étape 1).</span>
                  )}
                </div>

                {creneauChoisi?.type === "seance" && (
                  <fieldset className="mb-5">
                    <legend className="text-sm font-medium">Comment se déroule la séance ?</legend>
                    <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Mode de séance">
                      {(["visio", "domicile"] as ModeSeance[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={mode === m}
                          onClick={() => setMode(m)}
                          className={`min-h-[48px] rounded-xl border px-3 py-2 text-sm transition-colors ${
                            mode === m ? "border-primary bg-primary text-primary-foreground" : "border-primary/30 text-primary hover:bg-primary/10"
                          }`}
                        >
                          {LIBELLE_MODE[m]}
                        </button>
                      ))}
                    </div>
                    {mode === "visio" && data?.paiementVisioActif && (
                      <p className="mt-3 text-sm leading-[1.75] text-foreground/75">
                        {TEXTE_PAIEMENT_VISIO}
                        <span className="mt-2 block">{CONDITIONS_ANNULATION}</span>
                      </p>
                    )}
                    {mode === "domicile" && (
                      <p className="mt-3 text-sm leading-[1.75] text-foreground/75">
                        Séance à domicile : règlement le jour même (carte, espèces ou virement), supplément déplacement selon tarif.
                      </p>
                    )}
                  </fieldset>
                )}

                <label htmlFor="nom" className="block text-sm font-medium">Nom et prénom</label>
                <input id="nom" name="nom" autoComplete="name" required minLength={2} maxLength={100} value={nom} onChange={(e) => setNom(e.target.value)} className={`${champ} mt-1.5`} />

                <label htmlFor="tel" className="mt-4 block text-sm font-medium">Téléphone</label>
                <input id="tel" name="tel" type="tel" inputMode="tel" autoComplete="tel" required value={telephone} onChange={(e) => setTelephone(e.target.value)} className={`${champ} mt-1.5`} />

                <label htmlFor="email" className="mt-4 block text-sm font-medium">E-mail</label>
                <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} className={`${champ} mt-1.5`} />

                <label htmlFor="message" className="mt-4 block text-sm font-medium">
                  Message <span className="font-normal text-muted-foreground">(facultatif)</span>
                </label>
                <textarea
                  id="message"
                  name="message"
                  rows={3}
                  maxLength={500}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  aria-describedby="message-aide"
                  className="mt-1.5 w-full rounded-xl border border-primary/25 bg-[#fbf9f3] px-4 py-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
                />
                <p id="message-aide" className="mt-1 text-xs text-muted-foreground">
                  Inutile de détailler votre situation ici : nous en parlerons ensemble.
                </p>

                {/* Champ piège pour les robots : invisible et hors du parcours clavier. */}
                <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                  <label htmlFor="site">Ne pas remplir</label>
                  <input id="site" name="site" tabIndex={-1} autoComplete="off" value={piege} onChange={(e) => setPiege(e.target.value)} />
                </div>

                <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm leading-[1.7] text-foreground/78">
                  <input type="checkbox" required checked={consentement} onChange={(e) => setConsentement(e.target.checked)} className="peer sr-only" />
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-primary/50 bg-[#fbf9f3] text-primary-foreground peer-checked:bg-primary peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
                    {consentement && <Check size={14} aria-hidden="true" />}
                  </span>
                  <span>
                    J'accepte que ces informations soient utilisées pour gérer mon rendez-vous (voir la{" "}
                    <Link href="/politique-de-confidentialite" className="text-primary underline underline-offset-4">politique de confidentialité</Link>).
                  </span>
                </label>

                {erreur && (
                  <div role="alert" className="mt-4 text-sm leading-[1.7] text-destructive">
                    <p>{erreur}</p>
                    {decouverteDejaUtilisee && (
                      <Link
                        href="/rendez-vous?type=seance"
                        onClick={() => {
                          setFiltre("seance");
                          setChoix(null);
                          setErreur("");
                          setDecouverteDejaUtilisee(false);
                        }}
                        className="mt-2 inline-flex font-medium text-primary underline underline-offset-4"
                      >
                        Réserver une séance individuelle
                      </Link>
                    )}
                  </div>
                )}

                <button type="submit" disabled={envoi || !creneauChoisi} className={`${bouton} mt-6 w-full`}>
                  {envoi ? "Réservation…" : creneauChoisi?.type === "seance" && mode === "visio" && data?.paiementVisioActif ? "Recevoir le lien de paiement" : "Confirmer le rendez-vous"}
                </button>
                <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Phone size={13} aria-hidden="true" /> Une question ? <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>
                </p>
              </form>
            </section>
          </div>
        </div>
      </main>
      <EncartUrgence />
    </div>
  );
}
