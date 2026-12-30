import { useEffect } from "react";
import { useLocation } from "wouter";

const SITE = "https://orane-coach-therapeutique.fr";
const PAGES_INDEXEES = ["/", "/rendez-vous", "/mentions-legales", "/politique-de-confidentialite"];

/** Adresse officielle de chaque page (évite les doublons avec l'adresse *.vercel.app) et exclusion des pages inconnues. */
export default function Seo() {
  const [chemin] = useLocation();

  useEffect(() => {
    const indexee = PAGES_INDEXEES.includes(chemin);
    document.querySelector('meta[name="robots"]')?.setAttribute("content", indexee ? "index, follow" : "noindex");

    let lien = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!indexee) {
      lien?.remove();
      return;
    }
    if (!lien) {
      lien = document.createElement("link");
      lien.rel = "canonical";
      document.head.appendChild(lien);
    }
    lien.href = `${SITE}${chemin}`;
  }, [chemin]);

  return null;
}
