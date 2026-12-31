// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const creneau = { id: "11111111-1111-4111-8111-111111111111", debut: "2099-01-07T08:00:00.000Z", fin: "2099-01-07T09:30:00.000Z", type: "seance" };

vi.mock("./google.js", () => ({ agendaConfigure: () => true, chevauche: () => false, occupations: async () => [], evenementDuCreneau: async () => null, creerEvenement: vi.fn(async () => ({ id: "evt", deja: false })) }));
vi.mock("./rdv-store.js", () => ({
  libererVerrou: async () => undefined,
  lireCreneau: async () => creneau,
  lireCreneauxEntre: async () => [],
  prendreVerrou: async () => true,
  lireDemande: async () => null,
  reclamerDemande: async (d: Record<string, unknown>) => ({ ...d, statut: "en_cours", eventId: null, majLe: "" }),
  reprendreDemande: async () => true,
  marquerDemande: async () => undefined,
}));
vi.mock("./store.js", () => ({ incrementer: async () => 1, lireTarifs: async () => null, modeStockage: () => "neon" }));

const { GET, POST } = await import("../rdv");

const reserver = async () => {
  const r = await POST(
    new Request("https://site.test/api/rdv", {
      method: "POST",
      headers: { origin: "https://site.test", host: "site.test", "Content-Type": "application/json" },
      body: JSON.stringify({ creneauId: creneau.id, nom: "Test Fictif", telephone: "0600000000", email: "cliente@example.org", message: "", consentement: true, site: "" }),
    }),
  );
  return { status: r.status, data: (await r.json()) as Record<string, unknown> };
};

describe("e-mails de réservation", () => {
  let envois: { to: string[]; subject: string; text: string; attachments?: unknown[] }[];
  let statut: (destinataire: string) => number;

  beforeEach(() => {
    envois = [];
    statut = () => 200;
    vi.stubEnv("RESEND_API_KEY", "cle-de-test");
    vi.stubEnv("EMAIL_FROM", "ORANE <rdv@example.org>");
    vi.stubEnv("NOTIFY_EMAIL", "orane@example.org");
    vi.stubEnv("NTFY_TOPIC", "");
    vi.stubEnv("WHATSAPP_CLOUD_TOKEN", "");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const corps = JSON.parse(String(init.body));
      envois.push(corps);
      return new Response("{}", { status: statut(corps.to[0]) });
    }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("écrit à la cliente (date, tarif, invitation) et à ORANE", async () => {
    const { status, data } = await reserver();
    expect(status).toBe(200);
    expect(data).toMatchObject({ ok: true, emailEnvoye: true, notificationEnvoyee: true });
    const cliente = envois.find((e) => e.to[0] === "cliente@example.org");
    expect(cliente?.text).toContain("7 janvier 2099");
    expect(cliente?.text).toContain("09:00");
    expect(cliente?.text).toMatch(/Tarif : 60\s€ \(\+ 10\s€ à domicile\)/);
    expect(cliente?.attachments).toHaveLength(1);
    expect(envois.some((e) => e.to[0] === "orane@example.org")).toBe(true);
  });

  it("signale qu'ORANE n'est pas prévenue quand NOTIFY_EMAIL manque ou que son e-mail échoue", async () => {
    vi.stubEnv("NOTIFY_EMAIL", "");
    expect((await reserver()).data).toMatchObject({ emailEnvoye: true, notificationEnvoyee: false });
    vi.stubEnv("NOTIFY_EMAIL", "orane@example.org");
    statut = (a) => (a === "orane@example.org" ? 500 : 200);
    expect((await reserver()).data).toMatchObject({ emailEnvoye: true, notificationEnvoyee: false });
  });

  it("garde le rendez-vous si l'envoi échoue", async () => {
    statut = () => 500;
    expect(await reserver()).toMatchObject({ status: 200, data: { ok: true, emailEnvoye: false } });
  });

  it("n'annonce un e-mail de confirmation que si le service est configuré", async () => {
    expect(await (await GET(new Request("https://site.test/api/rdv"))).json()).toMatchObject({ confirmationEmail: true });
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await (await GET(new Request("https://site.test/api/rdv"))).json()).toMatchObject({ confirmationEmail: false });
  });
});
