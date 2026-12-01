import { describe, expect, it } from "vitest";
import { resolveAiTarget, resolveAppUrl, resolveEmailTarget, upstreamStatus } from "../../supabase/functions/_shared/providers";

const env = (values: Record<string, string>) => (name: string) => values[name];

describe("provider resolution for self-hosting", () => {
  it("uses the Lovable gateway while only its key exists", () => {
    const target = resolveAiTarget(env({ LOVABLE_API_KEY: "lk" }), "google/gemini-2.5-flash");
    expect(target).toMatchObject({ mode: "lovable", apiKey: "lk", model: "google/gemini-2.5-flash" });
    expect(target?.url).toContain("ai.gateway.lovable.dev");
  });
  it("prefers the operator's own AI key and never calls Lovable with it", () => {
    const target = resolveAiTarget(env({ LOVABLE_API_KEY: "lk", AI_API_KEY: "own" }), "google/gemini-2.5-flash");
    expect(target).toMatchObject({ mode: "own", apiKey: "own", model: "gemini-2.5-flash" });
    expect(target?.url).not.toContain("lovable");
  });
  it("honours a custom base URL and model", () => {
    const target = resolveAiTarget(env({ AI_API_KEY: "own", AI_BASE_URL: "https://api.openai.com/v1/", AI_MODEL: "gpt-x" }), "google/gemini-2.5-flash");
    expect(target).toMatchObject({ url: "https://api.openai.com/v1/chat/completions", model: "gpt-x" });
  });
  it("reports missing AI configuration", () => {
    expect(resolveAiTarget(env({ AI_API_KEY: "  " }), "google/gemini-2.5-flash")).toBeNull();
  });
  it("sends e-mail straight to Resend without a Lovable key", () => {
    const target = resolveEmailTarget(env({ RESEND_API_KEY: "re", EMAIL_FROM: "Board <no-reply@example.org>" }));
    expect(target).toMatchObject({ mode: "direct", url: "https://api.resend.com/emails", from: "Board <no-reply@example.org>" });
    expect(target?.headers.Authorization).toBe("Bearer re");
    expect(target?.headers["X-Connection-Api-Key"]).toBeUndefined();
  });
  it("keeps the connector on Lovable unless direct sending is forced", () => {
    expect(resolveEmailTarget(env({ RESEND_API_KEY: "re", LOVABLE_API_KEY: "lk" }))?.mode).toBe("lovable");
    expect(resolveEmailTarget(env({ RESEND_API_KEY: "re", LOVABLE_API_KEY: "lk", EMAIL_PROVIDER: "resend" }))?.mode).toBe("direct");
    expect(resolveEmailTarget(env({ LOVABLE_API_KEY: "lk" }))).toBeNull();
  });
  it("builds links from the configured address", () => {
    expect(resolveAppUrl(env({ APP_URL: "https://board.example.org/ " }))).toBe("https://board.example.org");
  });
  it("reads the upstream status of provider errors only", () => {
    expect(upstreamStatus({ httpStatus: 429 })).toBe(429);
    expect(upstreamStatus(new Error("boom"))).toBeNull();
  });
});
