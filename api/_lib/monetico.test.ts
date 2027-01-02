// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import {
  calculerSceau,
  configMonetico,
  construireFormulaire,
  formaterMontantMonetico,
  lireMontantMonetico,
  paiementAccepte,
  paiementVisioActif,
  sceauValide,
  type ConfigMonetico,
} from "./monetico";
import { annulationGratuite, echeancePaiement, CONDITIONS_ANNULATION } from "../../shared/paiement";
import { validerReservation } from "../../shared/rdv";

const CLE = "0123456789abcdef0123456789abcdef01234567";
const config: ConfigMonetico = { mode: "test", tpe: "1234567", societe: "orane", cleSecurite: CLE };

describe("sceau Monetico", () => {
  it("tri ASCII, nom=valeur joints par *, MAC exclu", () => {
    const a = calculerSceau({ b: "2", A: "1", MAC: "ignore" }, CLE);
    const b = calculerSceau({ A: "1", b: "2" }, CLE);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{40}$/);
  });
  it("vérifie un sceau valide et rejette une altération", () => {
    const champs: Record<string, string> = { TPE: "1234567", montant: "60.00EUR", reference: "ORABC" };
    champs.MAC = calculerSceau(champs, CLE);
    expect(sceauValide(champs, CLE)).toBe(true);
    expect(sceauValide({ ...champs, montant: "1.00EUR" }, CLE)).toBe(false);
    // Un champ inconnu ajouté après coup invalide aussi le sceau.
    expect(sceauValide({ ...champs, inconnu: "x" }, CLE)).toBe(false);
    expect(sceauValide({ ...champs, MAC: "" }, CLE)).toBe(false);
  });
});

describe("montant Monetico", () => {
  it("60 € = 6000 centimes", () => {
    expect(formaterMontantMonetico(6000)).toBe("60.00EUR");
    expect(lireMontantMonetico("60.00EUR")).toBe(6000);
    expect(lireMontantMonetico("60EUR")).toBe(6000);
    expect(lireMontantMonetico("60.5EUR")).toBe(6050);
    expect(lireMontantMonetico("60.00USD")).toBeNull();
    expect(lireMontantMonetico(undefined)).toBeNull();
  });
});

describe("formulaire Aller", () => {
  it("champs obligatoires scellés, sandbox en mode test", () => {
    const f = construireFormulaire(config, {
      reference: "ORABC123",
      montantCentimes: 6000,
      email: "cliente@example.org",
      telephone: "+33612345678",
      nom: "Test Fictif",
      urlRetourOk: "https://exemple.fr/paiement?retour=ok",
      urlRetourErr: "https://exemple.fr/paiement?retour=err",
      urlNotification: "https://exemple.fr/api/paiement/retour",
      maintenantMs: Date.UTC(2027, 0, 2, 11, 0, 0),
    });
    expect(f.action).toBe("https://p.monetico-services.com/test/paiement.cgi");
    expect(f.champs.version).toBe("3.0");
    expect(f.champs.montant).toBe("60.00EUR");
    expect(f.champs.TPE).toBe("1234567");
    expect(f.champs.date).toBe("02/01/2027:12:00:00"); // heure de Paris
    const contexte = JSON.parse(Buffer.from(f.champs.contexte_commande ?? "", "base64").toString("utf8"));
    expect(contexte.billing.email).toBe("cliente@example.org");
    expect(sceauValide(f.champs, CLE)).toBe(true);
  });
  it("code-retour accepté selon l'environnement", () => {
    expect(paiementAccepte("payetest", "test")).toBe(true);
    expect(paiementAccepte("paiement", "test")).toBe(false);
    expect(paiementAccepte("paiement", "production")).toBe(true);
    expect(paiementAccepte("Annulation", "production")).toBe(false);
  });
});

describe("activation", () => {
  const noms = ["MONETICO_PAIEMENT_VISIO_ACTIF", "MONETICO_MODE", "MONETICO_TPE", "MONETICO_SOCIETE", "MONETICO_CLE_SECURITE"];
  afterEach(() => noms.forEach((n) => delete process.env[n]));
  it("inactif sans demande explicite ni configuration complète", () => {
    expect(paiementVisioActif()).toBe(false);
    process.env.MONETICO_PAIEMENT_VISIO_ACTIF = "1";
    expect(paiementVisioActif()).toBe(false); // pas de TPE/clé
    process.env.MONETICO_MODE = "test";
    process.env.MONETICO_TPE = "1234567";
    process.env.MONETICO_SOCIETE = "orane";
    process.env.MONETICO_CLE_SECURITE = CLE;
    expect(configMonetico()).not.toBeNull();
    expect(paiementVisioActif()).toBe(true);
    process.env.MONETICO_CLE_SECURITE = "trop-court";
    expect(paiementVisioActif()).toBe(false);
  });
});

describe("délai et annulation", () => {
  it("échéance 24 h, au plus tard 1 h avant la séance", () => {
    const demande = Date.UTC(2027, 0, 2, 10, 0, 0);
    expect(echeancePaiement(demande, demande + 72 * 3_600_000)).toBe(demande + 24 * 3_600_000);
    expect(echeancePaiement(demande, demande + 10 * 3_600_000)).toBe(demande + 9 * 3_600_000);
  });
  it("annulation gratuite jusqu'à 48 h avant", () => {
    const debut = Date.UTC(2027, 0, 10, 10, 0, 0);
    expect(annulationGratuite(debut, debut - 48 * 3_600_000)).toBe(true);
    expect(annulationGratuite(debut, debut - 47 * 3_600_000)).toBe(false);
    expect(CONDITIONS_ANNULATION).toContain("48 h");
  });
});

describe("mode de séance", () => {
  const base = {
    creneauId: "11111111-1111-4111-8111-111111111111",
    nom: "Test Fictif",
    telephone: "06 12 34 56 78",
    email: "cliente@example.org",
    message: "",
    consentement: true,
    site: "",
  };
  it("visio et domicile acceptés, autre mode refusé, absent accepté", () => {
    expect(validerReservation({ ...base, mode: "visio" }).ok).toBe(true);
    expect(validerReservation({ ...base, mode: "domicile" }).ok).toBe(true);
    expect(validerReservation(base).ok).toBe(true);
    expect(validerReservation({ ...base, mode: "cabinet" }).ok).toBe(false);
  });
});
