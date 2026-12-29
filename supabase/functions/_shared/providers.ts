// Dependency-free provider resolution shared by every edge function.
// The same code runs on Lovable (gateway + connectors) and on a self-hosted
// stack (own AI key, direct Resend) depending only on environment variables.

export type EnvReader = (name: string) => string | undefined;

const LOVABLE_AI_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
const LOVABLE_RESEND_URL = "https://connector-gateway.lovable.dev/resend/emails";
const DEFAULT_OWN_AI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
const DIRECT_RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_APP_URL = "https://grigraboard.lovable.app";
const DEFAULT_EMAIL_FROM = "GrigraBoard <onboarding@resend.dev>";

const clean = (value: string | undefined) => {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export interface AiTarget {
  /** "own": the operator's OpenAI-compatible provider. "lovable": the Lovable AI Gateway. */
  mode: "own" | "lovable";
  url: string;
  apiKey: string;
  model: string;
}

/**
 * AI_API_KEY switches every AI call to the operator's own OpenAI-compatible
 * provider (AI_BASE_URL, AI_MODEL optional). Without it the Lovable gateway is used.
 */
export function resolveAiTarget(env: EnvReader, gatewayModel: string): AiTarget | null {
  const ownKey = clean(env("AI_API_KEY"));
  if (ownKey) {
    const base = (clean(env("AI_BASE_URL")) ?? DEFAULT_OWN_AI_BASE_URL).replace(/\/+$/, "");
    const model = clean(env("AI_MODEL")) ?? gatewayModel.split("/").pop()!;
    return { mode: "own", url: `${base}/chat/completions`, apiKey: ownKey, model };
  }
  const lovableKey = clean(env("LOVABLE_API_KEY"));
  if (lovableKey) return { mode: "lovable", url: LOVABLE_AI_URL, apiKey: lovableKey, model: gatewayModel };
  return null;
}

export interface EmailTarget {
  mode: "direct" | "lovable";
  url: string;
  headers: Record<string, string>;
  from: string;
}

/**
 * Emails go through the Lovable connector while LOVABLE_API_KEY exists, and
 * straight to Resend otherwise (or when EMAIL_PROVIDER=resend forces it).
 */
export function resolveEmailTarget(env: EnvReader): EmailTarget | null {
  const resendKey = clean(env("RESEND_API_KEY"));
  if (!resendKey) return null;
  const from = clean(env("EMAIL_FROM")) ?? DEFAULT_EMAIL_FROM;
  const lovableKey = clean(env("LOVABLE_API_KEY"));
  const forceDirect = clean(env("EMAIL_PROVIDER"))?.toLowerCase() === "resend";
  if (lovableKey && !forceDirect) {
    return {
      mode: "lovable",
      url: LOVABLE_RESEND_URL,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": resendKey,
      },
      from,
    };
  }
  return {
    mode: "direct",
    url: DIRECT_RESEND_URL,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendKey}` },
    from,
  };
}

/** Public address of the app, used in e-mail and convocation links. */
export function resolveAppUrl(env: EnvReader): string {
  return (clean(env("APP_URL")) ?? clean(env("PUBLIC_APP_URL")) ?? DEFAULT_APP_URL).replace(/\/+$/, "");
}

/** Errors raised by the gateway SDK carry the upstream HTTP status. */
export function upstreamStatus(error: unknown): number | null {
  if (typeof error === "object" && error !== null && "httpStatus" in error) {
    const status = (error as { httpStatus: unknown }).httpStatus;
    return typeof status === "number" ? status : null;
  }
  return null;
}
