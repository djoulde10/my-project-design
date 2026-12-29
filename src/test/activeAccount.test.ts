import { describe, expect, it } from "vitest";
import { isActiveAccount } from "../../supabase/functions/_shared/activeAccount";

const client = (answers: Record<string, { data: unknown; error: unknown }>) => ({
  rpc: (fn: string) => Promise.resolve(answers[fn] ?? { data: null, error: null }),
});

describe("compte actif pour les services payants", () => {
  it("accepte un compte actif dans une organisation active", async () => {
    expect(await isActiveAccount(client({ my_company_id: { data: "00000000-0000-0000-0000-000000000001", error: null } }))).toBe(true);
  });

  it("refuse un compte ou une organisation suspendu", async () => {
    expect(await isActiveAccount(client({ my_company_id: { data: null, error: null }, is_platform_admin: { data: false, error: null } }))).toBe(false);
  });

  it("refuse quand la vérification échoue", async () => {
    expect(await isActiveAccount(client({ my_company_id: { data: null, error: { message: "x" } }, is_platform_admin: { data: null, error: { message: "x" } } }))).toBe(false);
  });

  it("accepte un administrateur de la plateforme actif sans organisation", async () => {
    expect(await isActiveAccount(client({ is_platform_admin: { data: true, error: null } }))).toBe(true);
  });
});
