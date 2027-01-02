import { useCallback, useEffect, useState } from "react";
import { Gift, Mail, Phone, Trash2 } from "lucide-react";
import { formaterHeure, formaterJourComplet } from "../../../shared/rdv";
import { appeler, messageErreur } from "@/lib/api";
import { boutonDiscretCss } from "./commun";

type Decouverte = { id: string; nom: string; email: string; telephone: string; debut: string; fin: string; creeLe: string };

/** Personnes ayant déjà utilisé leur séance découverte offerte, avec retrait manuel. */
export default function AdminDecouvertes({ onSessionExpiree }: { onSessionExpiree: () => void }) {
  const [liste, setListe] = useState<Decouverte[] | null>(null);
  const [erreur, setErreur] = useState("");
  const [avertissement, setAvertissement] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "ok" | "erreur"; texte: string } | null>(null);
  const [actionEnCours, setActionEnCours] = useState<string | null>(null);

  const charger = useCallback(async () => {
    const r = await appeler("admin/decouvertes");
    if (r.status === 401) return onSessionExpiree();
    if (r.ok) {
      setListe((r.data?.decouvertes as Decouverte[]) ?? []);
      setAvertissement(typeof r.data?.synchroErreur === "string" ? r.data.synchroErreur : null);
      setErreur("");
    } else {
      setErreur(messageErreur(r, "Impossible de charger les séances découverte."));
    }
  }, [onSessionExpiree]);

  useEffect(() => {
    void charger();
    const recharger = () => void charger();
    window.addEventListener("orane:decouvertes-a-recharger", recharger);
    return () => window.removeEventListener("orane:decouvertes-a-recharger", recharger);
  }, [charger]);

  async function retirer(d: Decouverte) {
    if (
      !window.confirm(
        `Retirer ${d.nom} de la liste des découvertes déjà utilisées ?\n\nCette personne pourra de nouveau réserver une séance découverte offerte.`,
      )
    ) {
      return;
    }
    setActionEnCours(d.id);
    const r = await appeler(`admin/decouvertes?id=${encodeURIComponent(d.id)}`, { method: "DELETE" });
    setActionEnCours(null);
    if (r.status === 401) return onSessionExpiree();
    setMessage(
      r.ok
        ? { type: "ok", texte: `${d.nom} peut de nouveau réserver une séance découverte offerte.` }
        : { type: "erreur", texte: messageErreur(r, "Le retrait a échoué.") },
    );
    await charger();
  }

  return (
    <section aria-labelledby="decouvertes-utilisees" className="mt-12">
      <h3 id="decouvertes-utilisees" className="display-serif flex items-center gap-2 text-2xl">
        <Gift size={20} className="text-primary" aria-hidden="true" /> Séances découverte déjà utilisées
        {liste ? <span className="text-base text-muted-foreground">({liste.length})</span> : null}
      </h3>
      <p className="mt-3 max-w-[600px] text-sm leading-[1.8] text-foreground/70">
        La séance découverte offerte n'est possible qu'une seule fois par personne : une deuxième réservation avec le même
        e-mail ou le même numéro de téléphone est bloquée. Retirez une personne de cette liste pour lui offrir une
        nouvelle découverte. Une découverte annulée avant d'avoir lieu libère automatiquement la personne.
      </p>

      {avertissement && <p role="alert" className="mt-3 text-sm text-destructive">{avertissement}</p>}
      {erreur && <p role="alert" className="mt-3 text-sm text-destructive">{erreur}</p>}
      {liste === null && !erreur && <p className="mt-3 text-sm text-muted-foreground">Chargement…</p>}
      {liste !== null && liste.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">Aucune séance découverte utilisée pour l'instant.</p>
      )}

      <p role="status" aria-live="polite" className={`mt-3 min-h-5 text-sm ${message?.type === "erreur" ? "text-destructive" : "text-primary"}`}>
        {message?.texte}
      </p>

      {liste !== null && liste.length > 0 && (
        <ul className="mt-2 divide-y divide-primary/15 rounded-2xl border border-primary/20">
          {liste.map((d) => (
            <li key={d.id} className="p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="font-medium">{d.nom}</span>
                <span className="text-xs text-muted-foreground">
                  {formaterJourComplet(d.debut)} à {formaterHeure(d.debut)}
                </span>
                <span className="ml-auto">
                  <button type="button" disabled={actionEnCours === d.id} onClick={() => retirer(d)} className={boutonDiscretCss}>
                    <Trash2 size={14} /> Retirer de la liste
                  </button>
                </span>
              </div>
              <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-foreground/75">
                <a href={`tel:${d.telephone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 text-primary underline underline-offset-4">
                  <Phone size={13} /> {d.telephone}
                </a>
                <a href={`mailto:${d.email}`} className="inline-flex items-center gap-1.5 text-primary underline underline-offset-4">
                  <Mail size={13} /> {d.email}
                </a>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
