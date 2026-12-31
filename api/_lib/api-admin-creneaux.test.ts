// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const actif = { id: "11111111-1111-4111-8111-111111111111", debut: "2099-01-07T08:00:00.000Z", fin: "2099-01-07T09:30:00.000Z", type: "seance" as const, actif: true };
const desactive = { id: "22222222-2222-4222-8222-222222222222", debut: "2099-01-07T10:00:00.000Z", fin: "2099-01-07T11:30:00.000Z", type: "seance" as const, actif: false };

const etat = vi.hoisted(() => ({
  appelsActif: [] as { id: string; actif: boolean }[],
  suppressions: [] as string[],
  reserve: false,
}));

vi.mock("./auth.js", () => ({ exigerAdmin: () => null }));
vi.mock("./store.js", () => ({ lireTarifs: async () => null, modeStockage: () => "neon" }));
vi.mock("./google.js", () => ({
  agendaConfigure: () => true,
  evenements: async () => [],
  evenementDuCreneau: async () => (etat.reserve ? { id: "evt" } : null),
}));
vi.mock("./rdv-store.js", () => ({
  creerCreneaux: async () => ({ crees: 0, ignores: 0 }),
  definirActifCreneau: async (id: string, a: boolean) => {
    etat.appelsActif.push({ id, actif: a });
    return id === actif.id || id === desactive.id;
  },
  lireCreneauxEntre: async (_debut: string, _fin: string, _libres: boolean, actifsSeulement: boolean) =>
    actifsSeulement ? [actif] : [actif, desactive],
  purgerAnciensCreneaux: async () => undefined,
  supprimerCreneau: async (id: string) => {
    etat.suppressions.push(id);
    return id === actif.id || id === desactive.id;
  },
}));

const { DELETE, GET, PATCH } = await import("../admin/creneaux");

const requete = (methode: string, id: string, corps?: unknown) =>
  new Request(`https://site.test/api/admin/creneaux?id=${id}`, {
    method: methode,
    headers: { origin: "https://site.test", host: "site.test", "Content-Type": "application/json" },
    ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
  });

describe("API admin créneaux", () => {
  beforeEach(() => {
    etat.appelsActif = [];
    etat.suppressions = [];
    etat.reserve = false;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("liste aussi les créneaux désactivés, avec leur état", async () => {
    const r = await GET(requete("GET", actif.id));
    expect(r.status).toBe(200);
    const data = (await r.json()) as { creneaux: { id: string; etat: string; actif: boolean }[] };
    expect(data.creneaux).toHaveLength(2);
    expect(data.creneaux.find((c) => c.id === desactive.id)).toMatchObject({ etat: "desactive", actif: false });
    expect(data.creneaux.find((c) => c.id === actif.id)).toMatchObject({ etat: "libre", actif: true });
  });

  it("réactive un créneau désactivé et désactive un créneau libre", async () => {
    const r1 = await PATCH(requete("PATCH", desactive.id, { actif: true }));
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ ok: true, actif: true });
    const r2 = await PATCH(requete("PATCH", actif.id, { actif: false }));
    expect(r2.status).toBe(200);
    expect(etat.appelsActif).toEqual([
      { id: desactive.id, actif: true },
      { id: actif.id, actif: false },
    ]);
  });

  it("refuse de désactiver un créneau réservé et les corps invalides", async () => {
    etat.reserve = true;
    expect((await PATCH(requete("PATCH", actif.id, { actif: false }))).status).toBe(409);
    expect(etat.appelsActif).toHaveLength(0);
    expect((await PATCH(requete("PATCH", actif.id, { actif: "oui" }))).status).toBe(400);
    expect((await PATCH(requete("PATCH", "33333333-3333-4333-8333-333333333333", { actif: true }))).status).toBe(404);
  });

  it("supprime un créneau désactivé", async () => {
    const r = await DELETE(requete("DELETE", desactive.id));
    expect(r.status).toBe(200);
    expect(etat.suppressions).toEqual([desactive.id]);
  });
});
