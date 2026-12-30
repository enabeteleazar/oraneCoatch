import { motion } from "framer-motion";

const fade = {
  hidden: { opacity: 0, y: 22 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.7, ease: "easeOut" as const } },
};

/** Présentation de la Gestalt-thérapie. Aucune promesse de résultat : le cadre reste celui de la section « Mes engagements ». */
const reperes = [
  {
    titre: "En séance",
    texte:
      "Nous partons de ce qui est là pour vous ce jour-là : une émotion, une situation, une question. Vous dites ce que vous voulez, à votre rythme, et vous pouvez toujours refuser une proposition.",
  },
  {
    titre: "Ce que ce n'est pas",
    texte:
      "Ce n'est ni une consultation de psychologue, ni une psychothérapie au sens du titre réglementé, ni un acte médical. Ce n'est pas non plus un coaching de performance : il n'y a pas d'objectif à atteindre à tout prix.",
  },
];

export default function Gestalt() {
  return (
    <section id="gestalt" aria-labelledby="gestalt-titre" className="bg-[#efebde] py-20 md:py-28">
      <motion.div
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, margin: "-80px" }}
        variants={fade}
        className="mx-auto grid max-w-[1120px] gap-12 px-6 md:grid-cols-[1fr_1fr] md:gap-20 md:px-10"
      >
        <div>
          <p className="eyebrow mb-5 text-primary">Mon approche</p>
          <h2 id="gestalt-titre" className="display-serif text-5xl leading-[1] md:text-[4rem]">
            La Gestalt-thérapie, <span className="italic text-primary">simplement.</span>
          </h2>
          <p className="mt-7 text-base leading-[1.9] text-foreground/75">
            La Gestalt-thérapie s'intéresse à ce que vous vivez ici et maintenant : vos émotions, vos sensations, votre
            façon d'être en relation avec les autres. Plutôt que de chercher à tout expliquer, nous regardons ensemble
            comment les choses se passent pour vous aujourd'hui, et ce qui pourrait se vivre autrement.
          </p>
        </div>
        <div className="space-y-8 md:pt-10">
          {reperes.map(({ titre, texte }) => (
            <div key={titre} className="border-t border-primary/20 pt-6">
              <h3 className="display-serif text-3xl">{titre}</h3>
              <p className="mt-3 text-base leading-[1.85] text-foreground/75">{texte}</p>
            </div>
          ))}
        </div>
      </motion.div>
    </section>
  );
}
