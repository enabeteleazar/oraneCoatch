// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

type Demande = {
  cle: string;
  creneauId: string;
  empreinte: string;
  statut: string;
  eventId: string | null;
  debut: string;
  fin: string;
  type: string;
  majLe: string;
};

const etat = vi.hoisted(() => ({
  verrou: true,
  occupe: false,
  agendaOk: true,
  creneau: true,
  /** Google crée l'événement, puis la réponse se perd (échec côté client). */
  creePuisEchoue: false,
  evenement: null as { id: string; cleIdempotence: string; client: { email: string } } | null,
  demandes: new Map<string, Demande>(),
  creations: [] as { idEvenement?: string; cleIdempotence?: string }[],
}));
const creneau = { id: "11111111-1111-4111-8111-111111111111", debut: "2099-01-07T08:00:00.000Z", fin: "2099-01-07T09:30:00.000Z", type: "seance" as const };

vi.mock("./google.js", () => ({
  agendaConfigure: () => true,
  chevauche: () => etat.occupe,
  occupations: async () => (etat.occupe ? [{ debut: 0, fin: 1 }] : []),
  evenementDuCreneau: async () => etat.evenement,
  creerEvenement: vi.fn(async (e: { idEvenement?: string; cleIdempotence?: string }) => {
    etat.creations.push(e);
    if (!etat.agendaOk) {
      if (etat.creePuisEchoue) {
        etat.evenement = { id: e.idEvenement ?? "evt", cleIdempotence: e.cleIdempotence ?? "", client: { email: "cliente@example.org" } };
      }
      throw new Error("agenda");
    }
    return { id: e.idEvenement ?? "evt", deja: false };
  }),
}));
vi.mock("./rdv-store.js", () => ({
  libererVerrou: vi.fn(async () => undefined),
  lireCreneau: async () => (etat.creneau ? creneau : null),
  lireCreneauxEntre: async () => [creneau],
  prendreVerrou: async () => etat.verrou,
  lireDemande: async (cle: string) => etat.demandes.get(cle) ?? null,
  reclamerDemande: async (d: Omit<Demande, "statut" | "eventId" | "majLe">) => {
    if (etat.demandes.has(d.cle)) return null;
    const demande: Demande = { ...d, statut: "en_cours", eventId: null, majLe: new Date().toISOString() };
    etat.demandes.set(d.cle, demande);
    return demande;
  },
  reprendreDemande: async (cle: string) => {
    const d = etat.demandes.get(cle);
    if (!d || d.statut !== "echouee") return false;
    d.statut = "en_cours";
    return true;
  },
  marquerDemande: async (cle: string, statut: string, eventId?: string) => {
    const d = etat.demandes.get(cle);
    if (d) {
      d.statut = statut;
      if (eventId) d.eventId = eventId;
    }
  },
}));
vi.mock("./store.js", () => ({ incrementer: async () => 1, lireTarifs: async () => null, modeStockage: () => "neon" }));

const { GET, POST } = await import("../rdv");
const corps = {
  creneauId: creneau.id,
  nom: "Test Fictif",
  telephone: "0600000000",
  email: "cliente@example.org",
  message: "",
  consentement: true,
  site: "",
  cleIdempotence: "22222222-2222-4222-8222-222222222222",
};
const poster = (body: unknown = corps, origin = "https://site.test") =>
  POST(new Request("https://site.test/api/rdv", { method: "POST", headers: { origin, host: "site.test", "Content-Type": "application/json" }, body: JSON.stringify(body) }));

describe("API réservation", () => {
  beforeEach(() => {
    etat.verrou = true;
    etat.occupe = false;
    etat.agendaOk = true;
    etat.creneau = true;
    etat.creePuisEchoue = false;
    etat.evenement = null;
    etat.demandes.clear();
    etat.creations = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("liste les créneaux libres", async () => {
    const r = await GET(new Request("https://site.test/api/rdv"));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ reservationDisponible: true, creneaux: [{ id: creneau.id }] });
  });
  it("refuse origine étrangère et demande invalide", async () => {
    expect((await poster(corps, "https://evil.test")).status).toBe(403);
    expect((await poster({ ...corps, email: "invalide" })).status).toBe(400);
    expect((await poster({ ...corps, consentement: false })).status).toBe(400);
    expect((await poster({ ...corps, cleIdempotence: "trop-court" })).status).toBe(400);
  });
  it("champ piège : faux succès sans réservation", async () => {
    const r = await poster({ ...corps, site: "spam" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(etat.creations).toHaveLength(0);
  });
  it("créneau inconnu, verrou pris, occupé : 404/409", async () => {
    etat.creneau = false; expect((await poster()).status).toBe(404);
    etat.creneau = true; etat.verrou = false; expect((await poster()).status).toBe(409);
    etat.verrou = true; etat.occupe = true; expect((await poster()).status).toBe(409);
    expect(etat.creations).toHaveLength(0);
  });
  it("échec Google Agenda : 502, puis réessai avec la même clé et le même identifiant d'événement", async () => {
    etat.agendaOk = false;
    expect((await poster()).status).toBe(502);
    etat.agendaOk = true;
    const r = await poster();
    expect(r.status).toBe(200);
    expect(etat.creations).toHaveLength(2);
    expect(etat.creations[0]?.idEvenement).toBeTruthy();
    expect(etat.creations[1]?.idEvenement).toBe(etat.creations[0]?.idEvenement);
  });
  it("double soumission avec la même clé : un seul événement, confirmation rejouée", async () => {
    const r1 = await poster();
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ ok: true, dejaEnregistre: false });
    const r2 = await poster();
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({ ok: true, dejaEnregistre: true, rdv: { debut: creneau.debut } });
    expect(etat.creations).toHaveLength(1);
  });
  it("Google crée l'événement mais la réponse échoue : pas de doublon, confirmation retrouvée", async () => {
    etat.agendaOk = false;
    etat.creePuisEchoue = true;
    const r = await poster();
    expect(r.status).toBe(200);
    expect(etat.creations).toHaveLength(1);
    // Réessai de la cliente : même clé, aucun nouvel événement.
    const r2 = await poster();
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({ ok: true, dejaEnregistre: true });
    expect(etat.creations).toHaveLength(1);
  });
  it("même clé réutilisée pour une autre demande : 409", async () => {
    expect((await poster()).status).toBe(200);
    const r = await poster({ ...corps, email: "autre@example.org" });
    expect(r.status).toBe(409);
    expect(etat.creations).toHaveLength(1);
  });
});
