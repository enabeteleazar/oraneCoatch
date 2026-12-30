// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ verrou: true, occupe: false, agendaOk: true, creneau: true }));
const creneau = { id: "11111111-1111-4111-8111-111111111111", debut: "2099-01-07T08:00:00.000Z", fin: "2099-01-07T09:30:00.000Z", type: "seance" as const };

vi.mock("./google.js", () => ({
  agendaConfigure: () => true,
  chevauche: () => etat.occupe,
  occupations: async () => (etat.occupe ? [{ debut: 0, fin: 1 }] : []),
  creerEvenement: vi.fn(async () => { if (!etat.agendaOk) throw new Error("agenda"); }),
}));
vi.mock("./rdv-store.js", () => ({
  libererVerrou: vi.fn(async () => undefined),
  lireCreneau: async () => (etat.creneau ? creneau : null),
  lireCreneauxEntre: async () => [creneau],
  prendreVerrou: async () => etat.verrou,
}));
vi.mock("./store.js", () => ({ incrementer: async () => 1, lireTarifs: async () => null, modeStockage: () => "neon" }));

const { GET, POST } = await import("../rdv");
const corps = { creneauId: creneau.id, nom: "Test Fictif", telephone: "0600000000", email: "cliente@example.org", message: "", consentement: true, site: "" };
const poster = (body: unknown = corps, origin = "https://site.test") =>
  POST(new Request("https://site.test/api/rdv", { method: "POST", headers: { origin, host: "site.test", "Content-Type": "application/json" }, body: JSON.stringify(body) }));

describe("API réservation", () => {
  beforeEach(() => { etat.verrou = true; etat.occupe = false; etat.agendaOk = true; etat.creneau = true; vi.spyOn(console, "error").mockImplementation(() => undefined); });

  it("liste les créneaux libres", async () => {
    const r = await GET(new Request("https://site.test/api/rdv"));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ reservationDisponible: true, creneaux: [{ id: creneau.id }] });
  });
  it("refuse origine étrangère et demande invalide", async () => {
    expect((await poster(corps, "https://evil.test")).status).toBe(403);
    expect((await poster({ ...corps, email: "invalide" })).status).toBe(400);
    expect((await poster({ ...corps, consentement: false })).status).toBe(400);
  });
  it("champ piège : faux succès sans réservation", async () => {
    const r = await poster({ ...corps, site: "spam" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });
  it("créneau inconnu, verrou pris, occupé : 404/409", async () => {
    etat.creneau = false; expect((await poster()).status).toBe(404);
    etat.creneau = true; etat.verrou = false; expect((await poster()).status).toBe(409);
    etat.verrou = true; etat.occupe = true; expect((await poster()).status).toBe(409);
  });
  it("échec Google Agenda : 502", async () => {
    etat.agendaOk = false;
    expect((await poster()).status).toBe(502);
  });
});
