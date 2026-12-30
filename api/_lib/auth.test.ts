// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cookieSession, creerJeton, exigerAdmin, motDePasseConfigure, origineValide, sessionValide, verifierMotDePasse } from "./auth";

const req = (headers: Record<string, string> = {}) => new Request("https://site.test/api/admin/creneaux", { headers });

describe("auth admin", () => {
  beforeEach(() => vi.stubEnv("ADMIN_PASSWORD", "mot-de-passe-de-test"));
  afterEach(() => vi.unstubAllEnvs());

  it("refuse un mot de passe trop court ou absent", () => {
    vi.stubEnv("ADMIN_PASSWORD", "court");
    expect(motDePasseConfigure()).toBeNull();
    expect(verifierMotDePasse("court")).toBe(false);
  });

  it("vérifie le mot de passe exact seulement", () => {
    expect(verifierMotDePasse("mot-de-passe-de-test")).toBe(true);
    expect(verifierMotDePasse("mot-de-passe-de-tes")).toBe(false);
    expect(verifierMotDePasse(" mot-de-passe-de-test ")).toBe(false);
  });

  it("accepte un jeton signé et refuse expiré ou falsifié", () => {
    const jeton = creerJeton("mot-de-passe-de-test");
    expect(sessionValide(req({ cookie: `orane_admin=${jeton}` }))).toBe(true);
    expect(sessionValide(req({ cookie: `orane_admin=${jeton}x` }))).toBe(false);
    expect(sessionValide(req({ cookie: "orane_admin=1.signature" }))).toBe(false);
    expect(sessionValide(req())).toBe(false);
  });

  it("cookie HttpOnly SameSite Strict et Secure en HTTPS", () => {
    const cookie = cookieSession(req(), creerJeton("mot-de-passe-de-test"));
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");
    expect(cookieSession(req(), null)).toContain("Max-Age=0");
  });

  it("origine et garde admin", () => {
    const jeton = creerJeton("mot-de-passe-de-test");
    expect(origineValide(req({ origin: "https://site.test", host: "site.test" }))).toBe(true);
    expect(origineValide(req({ origin: "https://evil.test", host: "site.test" }))).toBe(false);
    expect(exigerAdmin(req({ cookie: `orane_admin=${jeton}` }), false)).toBeNull();
    expect(exigerAdmin(req(), false)?.status).toBe(401);
    expect(exigerAdmin(req({ cookie: `orane_admin=${jeton}`, origin: "https://evil.test", host: "site.test" }), true)?.status).toBe(403);
  });
});
