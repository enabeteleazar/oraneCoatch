// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../_lib/store.js", () => ({ incrementer: async () => 1, modeStockage: () => "neon", supprimer: async () => undefined }));
vi.mock("../_lib/google.js", () => ({ agendaConfigure: () => true }));
vi.mock("../_lib/email.js", () => ({ emailConfigure: () => false }));
vi.mock("../_lib/notifier.js", () => ({ canauxAlerte: () => [] }));

const { DELETE, GET, POST } = await import("./session");
const poster = (motDePasse: string, origin = "https://site.test") =>
  POST(new Request("https://site.test/api/admin/session", { method: "POST", headers: { origin, host: "site.test", "Content-Type": "application/json" }, body: JSON.stringify({ motDePasse }) }));

describe("API session admin", () => {
  beforeEach(() => vi.stubEnv("ADMIN_PASSWORD", "mot-de-passe-de-test"));
  afterEach(() => vi.unstubAllEnvs());

  it("état non authentifié", async () => {
    const r = await GET(new Request("https://site.test/api/admin/session"));
    expect(await r.json()).toMatchObject({ configure: true, authentifie: false });
  });
  it("connexion OK pose le cookie, mauvais mot de passe 401, origine 403", async () => {
    const ok = await poster("mot-de-passe-de-test");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("HttpOnly");
    expect((await poster("mauvais-mot-de-passe")).status).toBe(401);
    expect((await poster("mot-de-passe-de-test", "https://evil.test")).status).toBe(403);
  });
  it("déconnexion efface le cookie", async () => {
    const r = await DELETE(new Request("https://site.test/api/admin/session", { method: "DELETE", headers: { origin: "https://site.test", host: "site.test" } }));
    expect(r.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
