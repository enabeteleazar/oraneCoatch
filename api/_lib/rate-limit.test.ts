// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

let compteur = 0;
vi.mock("./store.js", () => ({
  incrementer: async () => {
    compteur += 1;
    return compteur;
  },
}));

const { reponseLimite } = await import("./rate-limit");

const requete = () =>
  new Request("https://site.test/api/rdv", { headers: { "x-forwarded-for": "203.0.113.7" } });

describe("limitation des routes publiques", () => {
  it("autorise jusqu'au maximum puis renvoie 429 avec Retry-After", async () => {
    compteur = 0;
    expect(await reponseLimite(requete(), "test", 2, 600)).toBeNull();
    expect(await reponseLimite(requete(), "test", 2, 600)).toBeNull();
    const refusee = await reponseLimite(requete(), "test", 2, 600);
    expect(refusee?.status).toBe(429);
    expect(refusee?.headers.get("Retry-After")).toBe("600");
  });
});
