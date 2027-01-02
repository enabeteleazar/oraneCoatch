// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { normaliserEmail, normaliserTelephone } from "./decouverte";

describe("normalisation découverte", () => {
  it("e-mail insensible aux majuscules et aux espaces", () => {
    expect(normaliserEmail("  Marie.Dupont @ Example.ORG ")).toBe("marie.dupont@example.org");
  });
  it("téléphone français : 06, +336 et 00336 identiques", () => {
    const attendu = "+33612345678";
    expect(normaliserTelephone("06 12 34 56 78")).toBe(attendu);
    expect(normaliserTelephone("06.12.34.56.78")).toBe(attendu);
    expect(normaliserTelephone("06-12-34-56-78")).toBe(attendu);
    expect(normaliserTelephone("+33 6 12 34 56 78")).toBe(attendu);
    expect(normaliserTelephone("0033612345678")).toBe(attendu);
    expect(normaliserTelephone("33612345678")).toBe(attendu);
  });
});

describe("registre des découvertes (base locale)", () => {
  let dossier: string;
  let decouverte: typeof import("./decouverte");
  const variables = ["DATABASE_URL", "PGLITE_DIR", "VERCEL"] as const;
  const originales = new Map(variables.map((c) => [c, process.env[c]]));
  const entree = {
    nom: "Test Fictif",
    email: "Cliente@Example.org",
    telephone: "06 12 34 56 78",
    creneauId: "11111111-1111-4111-8111-111111111111",
    evenementId: "evt-1",
    cleIdempotence: "cle-1",
    debut: "2099-01-07T08:00:00.000Z",
    fin: "2099-01-07T08:30:00.000Z",
  };

  beforeAll(async () => {
    dossier = await mkdtemp(join(tmpdir(), "orane-decouverte-"));
    delete process.env.DATABASE_URL;
    delete process.env.VERCEL;
    process.env.PGLITE_DIR = dossier;
    vi.resetModules();
    decouverte = await import("./decouverte");
  });

  afterAll(async () => {
    for (const [c, v] of originales) {
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
    }
    vi.resetModules();
    await rm(dossier, { recursive: true, force: true });
  });

  it("enregistre, bloque même e-mail ou même téléphone, libère après annulation future", async () => {
    const creee = await decouverte.enregistrerDecouverte(entree);
    expect(creee).not.toBeNull();
    // Réessai même demande : pas de conflit.
    expect(await decouverte.enregistrerDecouverte(entree)).not.toBeNull();
    // Même e-mail (autre casse/espaces), autre téléphone.
    expect(await decouverte.decouverteDejaUtilisee(" cliente@example.org ", "07 98 76 54 32")).not.toBeNull();
    // Même téléphone au format international, autre e-mail.
    expect(await decouverte.decouverteDejaUtilisee("autre@example.org", "+33612345678")).not.toBeNull();
    // Course : deuxième enregistrement refusé par l'index unique.
    expect(
      await decouverte.enregistrerDecouverte({
        ...entree,
        email: "autre@example.org",
        telephone: "0033612345678",
        creneauId: "22222222-2222-4222-8222-222222222222",
        evenementId: "evt-2",
        cleIdempotence: "cle-2",
      }),
    ).toBeNull();
    expect(await decouverte.listerDecouvertes()).toHaveLength(1);

    // Annulation avant la séance : libère la personne.
    expect(await decouverte.annulerDecouverte(entree.creneauId, entree.evenementId)).toBe(true);
    expect(await decouverte.decouverteDejaUtilisee(entree.email, entree.telephone)).toBeNull();
    expect(await decouverte.listerDecouvertes()).toHaveLength(0);
  }, 60_000);

  it("retrait manuel admin libère, découverte passée annulée reste comptée", async () => {
    const passee = {
      ...entree,
      email: "passee@example.org",
      telephone: "07 11 22 33 44",
      creneauId: "33333333-3333-4333-8333-333333333333",
      evenementId: "evt-passee",
      cleIdempotence: "cle-passee",
      debut: "2020-01-07T08:00:00.000Z",
      fin: "2020-01-07T08:30:00.000Z",
    };
    const creee = await decouverte.enregistrerDecouverte(passee);
    expect(creee).not.toBeNull();
    // Annulation après coup : ne libère pas.
    expect(await decouverte.annulerDecouverte(passee.creneauId, passee.evenementId)).toBe(false);
    expect(await decouverte.decouverteDejaUtilisee(passee.email, passee.telephone)).not.toBeNull();
    // Retrait manuel : libère.
    expect(await decouverte.retirerDecouverte(creee?.id ?? "")).toBe(true);
    expect(await decouverte.decouverteDejaUtilisee(passee.email, passee.telephone)).toBeNull();
  }, 60_000);
});
