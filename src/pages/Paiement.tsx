import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, CalendarCheck, CalendarX, Leaf } from "lucide-react";
import { TELEPHONE_CONTACT, formaterHeure, formaterJour } from "../../shared/rdv";
import { formaterPrix } from "../../shared/tarifs";
import { appeler, messageErreur } from "@/lib/api";

const telHref = "tel:+33686544766";
const bouton =
  "inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-primary px-8 text-sm font-medium text-primary-foreground transition duration-300 hover:-translate-y-0.5 hover:bg-[#4f5940] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-60";

type Details = {
  reference: string;
  statut: string;
  montantCentimes: number;
  debut: string;
  expireLe: string;
  conditionsAnnulation: string;
  formulaire: { action: string; champs: Record<string, string> } | null;
};

/**
 * Page du lien de paiement reçu par SMS : récapitulatif, échéance,
 * conditions d'annulation (48 h), puis redirection vers la page de
 * paiement sécurisée Monetico (formulaire scellé côté serveur).
 */
export default function Paiement() {
  const [details, setDetails] = useState<Details | null>(null);
  const [erreur, setErreur] = useState("");
  const [chargement, setChargement] = useState(true);
  const retour = new URLSearchParams(window.location.search).get("retour");

  useEffect(() => {
    document.title = "Paiement de votre séance | ORANE – Coach thérapeutique";
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("ref") ?? "";
    const jeton = params.get("jeton") ?? "";
    appeler(`paiement?ref=${encodeURIComponent(ref)}&jeton=${encodeURIComponent(jeton)}`)
      .then((r) => {
        if (r.ok && r.data) setDetails(r.data as unknown as Details);
        else setErreur(messageErreur(r, "Lien de paiement introuvable ou expiré."));
      })
      .catch(() => setErreur("Paiement momentanément indisponible. Réessayez dans un instant."))
      .finally(() => setChargement(false));
  }, []);

  const paye = details?.statut === "paye";
  const expire = details?.statut === "expire" || details?.statut === "annule";

  return (
    <div className="site-shell min-h-[100dvh] bg-background text-foreground">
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

      <main className="bg-[#f7f4ec] py-16 md:py-24">
        <div className="mx-auto max-w-[640px] px-6 text-center md:px-10">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/15 text-primary">
            {expire ? <CalendarX size={30} strokeWidth={1.4} aria-hidden="true" /> : <CalendarCheck size={30} strokeWidth={1.4} aria-hidden="true" />}
          </span>
          <h1 className="display-serif mt-6 text-5xl leading-[1.02] md:text-6xl" role="status">
            {paye ? (
              <>Séance <span className="italic text-primary">confirmée.</span></>
            ) : expire ? (
              <>Créneau <span className="italic text-primary">libéré.</span></>
            ) : (
              <>Paiement de votre <span className="italic text-primary">séance.</span></>
            )}
          </h1>

          {chargement && <p className="mt-8 text-sm text-muted-foreground">Chargement…</p>}
          {erreur && (
            <p role="alert" className="mx-auto mt-8 max-w-[480px] text-base leading-[1.9] text-foreground/75">
              {erreur} Appelez le <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>.
            </p>
          )}

          {details && (
            <>
              <div className="mx-auto mt-8 max-w-[420px] rounded-2xl border border-primary/20 bg-[#f1eee3] p-6">
                <p className="text-sm text-muted-foreground">Séance individuelle en visioconférence</p>
                <p className="display-serif mt-1 text-3xl">{formaterJour(details.debut)}</p>
                <p className="mt-1 text-xl font-medium text-primary">{formaterHeure(details.debut)}</p>
                <p className="mt-3 text-sm">
                  {formaterPrix(details.montantCentimes / 100)}
                  {!paye && !expire && (
                    <> à régler avant le {formaterJour(details.expireLe)} à {formaterHeure(details.expireLe)}</>
                  )}
                </p>
              </div>

              {paye && (
                <p className="mx-auto mt-7 max-w-[500px] text-base leading-[1.9] text-foreground/75">
                  Votre paiement a bien été reçu : le rendez-vous est confirmé. Le lien de visioconférence vous a été
                  envoyé par e-mail et SMS.
                </p>
              )}
              {expire && (
                <p className="mx-auto mt-7 max-w-[500px] text-base leading-[1.9] text-foreground/75">
                  Le paiement n'a pas été reçu dans le délai imparti : le créneau a été libéré. Vous pouvez{" "}
                  <Link href="/rendez-vous?type=seance" className="text-primary underline underline-offset-4">reprendre rendez-vous</Link>.
                </p>
              )}
              {!paye && !expire && (
                <>
                  {retour === "err" && (
                    <p role="alert" className="mx-auto mt-7 max-w-[500px] text-base leading-[1.9] text-foreground/75">
                      Le paiement n'a pas abouti. Vous pouvez réessayer ci-dessous tant que le délai n'est pas écoulé.
                    </p>
                  )}
                  <p className="mx-auto mt-7 max-w-[500px] text-base leading-[1.9] text-foreground/75">
                    Le rendez-vous ne sera confirmé qu'après réception du paiement. Sans paiement dans le délai, le
                    créneau sera libéré. Le lien de visioconférence vous sera envoyé après confirmation.
                  </p>
                  <p className="mx-auto mt-4 max-w-[500px] text-sm leading-[1.8] text-foreground/65">
                    {details.conditionsAnnulation}
                  </p>
                  {details.formulaire ? (
                    <form method="POST" action={details.formulaire.action} className="mt-8">
                      {Object.entries(details.formulaire.champs).map(([nom, valeur]) => (
                        <input key={nom} type="hidden" name={nom} value={valeur} />
                      ))}
                      <button type="submit" className={bouton}>
                        Payer {formaterPrix(details.montantCentimes / 100)} en toute sécurité
                      </button>
                      <p className="mt-4 text-xs text-muted-foreground">
                        Paiement par carte via Monetico (CIC). Aucune donnée bancaire ne transite par ce site.
                      </p>
                    </form>
                  ) : (
                    <p className="mt-8 text-sm text-foreground/75">
                      Paiement en ligne momentanément indisponible : appelez le{" "}
                      <a href={telHref} className="text-primary underline underline-offset-4">{TELEPHONE_CONTACT}</a>.
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
