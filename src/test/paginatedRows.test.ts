import { expect, it } from "vitest";
import { allRows } from "@/lib/paginatedRows";
it("un export complet continue même si la limite du serveur réduit la page", async () => {
  const records = [1,2,3,4,5];
  const got = await allRows(async (from) => ({data: records.slice(from, from + 2), error: null}));
  expect(got).toEqual(records);
});
it("un export échoué ne se présente pas comme complet", async () => {
  await expect(allRows(async () => ({data: null, error: new Error("refus")}))).rejects.toThrow("refus");
});
