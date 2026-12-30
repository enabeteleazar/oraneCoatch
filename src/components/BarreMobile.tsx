import { useEffect, useState } from "react";
import { Link } from "wouter";
import { CalendarDays, Phone } from "lucide-react";

/** Barre d'action fixe en bas d'écran, sur mobile uniquement. Elle apparaît une fois le bouton de l'en-tête dépassé. */
export default function BarreMobile({ telephoneHref }: { telephoneHref: string }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const mesurer = () => setVisible(window.scrollY > 520);
    mesurer();
    window.addEventListener("scroll", mesurer, { passive: true });
    return () => window.removeEventListener("scroll", mesurer);
  }, []);

  if (!visible) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 flex gap-3 border-t border-primary/20 bg-[#f7f4ec]/95 px-4 pb-[calc(.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur-sm md:hidden">
      <Link href="/rendez-vous" className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground">
        <CalendarDays size={16} aria-hidden="true" /> Prendre rendez-vous
      </Link>
      <a href={telephoneHref} aria-label="Appeler ORANE" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-white text-primary">
        <Phone size={18} aria-hidden="true" />
      </a>
    </div>
  );
}
