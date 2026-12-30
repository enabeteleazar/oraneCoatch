import { useEffect } from "react";
import { Link } from "wouter";
import { Leaf } from "lucide-react";

export default function NotFound() {
  useEffect(() => {
    const ancienTitre = document.title;
    document.title = "Page introuvable | ORANE – Coach thérapeutique";
    return () => {
      document.title = ancienTitre;
    };
  }, []);

  return (
    <main className="site-shell flex min-h-[100dvh] flex-col items-center justify-center bg-[#f7f4ec] px-6 py-16 text-center text-foreground">
      <span className="flex h-14 w-14 items-center justify-center rounded-full border border-primary/35 text-primary">
        <Leaf size={24} strokeWidth={1.3} aria-hidden="true" />
      </span>
      <h1 className="display-serif mt-8 text-5xl leading-[1.02] md:text-6xl">
        Cette page <span className="italic text-primary">n'existe pas.</span>
      </h1>
      <p className="mt-5 max-w-[420px] text-base leading-[1.9] text-foreground/75">
        L'adresse a peut-être changé. Vous pouvez revenir à l'accueil ou prendre rendez-vous directement.
      </p>
      <div className="mt-8 flex flex-col items-center gap-4 sm:flex-row">
        <Link href="/" className="inline-flex min-h-[50px] items-center rounded-full bg-primary px-7 text-sm font-medium text-primary-foreground hover:bg-[#4f5940]">Retour à l'accueil</Link>
        <Link href="/rendez-vous" className="px-3 py-3 text-sm text-primary underline underline-offset-4">Prendre rendez-vous</Link>
      </div>
    </main>
  );
}
