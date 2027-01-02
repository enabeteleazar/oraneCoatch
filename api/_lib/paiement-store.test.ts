// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

describe("demandes de paiement visio (base locale)", () => {
  let dossier: string;
  let store: typeof import("./paiement-store");
  const variables = ["DATABASE_URL", "PGLITE_DIR", "VERCEL"] as const;
  const originales = new Map(variables.map((c) => [c, process.env[c]]));
  const entree = {
    reference: "ORTEST0001",
    creneauId: "11111111-1111-4111-8111-111111111111",
    cleIdempotence: "cle-paiement-1",
    jeton: "jeton-secret-1",
    nom: "Test Fictif",
    email: "cliente@example.org",
    telephone: "06 12 34 56 78",
    message: "",
    montantCentimes: 6000,
    debut: "2099-01-07T08:00:00.000Z",
    fin: "2099-01-07T09:00:00.000Z",
    expireLe: "2099-01-06T08:00:00.000Z",
  };

  beforeAll(async () => {
    dossier = await mkdtemp(join(tmpdir(), "orane-paiement-"));
    delete process.env.DATABASE_URL;
    delete process.env.VERCEL;
    process.env.PGLITE_DIR = dossier;
    vi.resetModules();
    store = await import("./paiement-store");
  });

  afterAll(async () => {
    for (const [c, v] of originales) {
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
    }
    vi.resetModules();
    await rm(dossier, { recursive: true, force: true });
  });

  it("bloque le créneau, lien par jeton, doublon refusé, paiement idempotent", async () => {
    const creee = await store.creerDemandePaiement(entree);
    expect(creee?.statut).toBe("en_attente");
    expect(creee?.montantCentimes).toBe(6000);
    // Même créneau, autre cliente : refusé tant que le paiement est en attente.
    expect(
      await store.creerDemandePaiement({ ...entree, reference: "ORTEST0002", cleIdempotence: "cle-2", jeton: "j2" }),
    ).toBeNull();
    expect(await store.paiementEnAttentePourCreneau(entree.creneauId)).toBe(true);
    expect((await store.creneauxBloquesPaiement()).has(entree.creneauId)).toBe(true);
    // Lien : bon jeton seulement.
    expect((await store.demandeParLien(entree.reference, entree.jeton))?.id).toBe(creee?.id);
    expect(await store.demandeParLien(entree.reference, "mauvais")).toBeNull();
    // Paiement accepté, puis notification rejouée : une seule transition.
    const payee = await store.marquerPayee(entree.reference, "payetest", "123456", true);
    expect(payee?.statut).toBe("paye");
    expect(await store.marquerPayee(entree.reference, "payetest", "123456", true)).toBeNull();
    expect(await store.paiementEnAttentePourCreneau(entree.creneauId)).toBe(false);
  }, 60_000);

  it("expiration libère le créneau ; paiement tardif créneau repris = à rembourser", async () => {
    const tardive = {
      ...entree,
      reference: "ORTEST0003",
      creneauId: "22222222-2222-4222-8222-222222222222",
      cleIdempotence: "cle-paiement-3",
      jeton: "jeton-3",
      expireLe: "2020-01-01T00:00:00.000Z",
    };
    expect(await store.creerDemandePaiement(tardive)).not.toBeNull();
    const expirees = await store.expirerDemandesPaiement();
    expect(expirees.map((d) => d.reference)).toContain("ORTEST0003");
    // Deuxième passage : plus rien à expirer (atomique).
    expect(await store.expirerDemandesPaiement()).toHaveLength(0);
    // Créneau de nouveau réservable.
    expect(
      await store.creerDemandePaiement({ ...tardive, reference: "ORTEST0004", cleIdempotence: "cle-4", jeton: "j4", expireLe: "2099-01-06T08:00:00.000Z" }),
    ).not.toBeNull();
    // L'ancien paiement arrive après coup, créneau repris : à rembourser.
    const rembourser = await store.marquerPayee("ORTEST0003", "paiement", "999", false);
    expect(rembourser?.statut).toBe("paye_a_rembourser");
  }, 60_000);
});
