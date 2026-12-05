import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useState } from "react";

let announce: (event: string, session: unknown) => void = () => {};

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: typeof announce) => {
        announce = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: () => Promise.resolve({ data: { session: null } }),
      signOut: () => Promise.resolve(),
    },
    // Every table read resolves empty; the chain accepts any filter.
    from: () => {
      const chain: any = new Proxy(() => chain, {
        get: (_t, prop) =>
          prop === "then" ? (resolve: (v: unknown) => void) => resolve({ data: null }) : chain,
        apply: () => chain,
      });
      return chain;
    },
  },
}));

import { AuthProvider, useAuth } from "@/lib/auth";
import { AppDataProvider, useAppData } from "@/contexts/AppDataContext";

let mounts = 0;
function OpenForm() {
  useState(() => { mounts += 1; });
  return <p>formulaire ouvert</p>;
}

// Same guard as the app's routes: a skeleton replaces the page while loading.
function Guarded() {
  const { user } = useAuth();
  const { loading } = useAppData();
  return loading || !user ? <p>chargement</p> : <OpenForm />;
}

const sessionFor = (id: string) => ({ access_token: Math.random().toString(), user: { id, updated_at: "2026-01-01" } });

describe("returning to the tab", () => {
  it("keeps the open page mounted when the same account is announced again", async () => {
    const view = render(<AuthProvider><AppDataProvider><Guarded /></AppDataProvider></AuthProvider>);
    await act(async () => {}); // let the initial empty session settle
    await act(async () => { announce("SIGNED_IN", sessionFor("u1")); });
    await view.findByText("formulaire ouvert");
    const before = mounts;

    // What the browser does after the file picker closes or a token refresh.
    await act(async () => { announce("SIGNED_IN", sessionFor("u1")); });
    await act(async () => { announce("TOKEN_REFRESHED", sessionFor("u1")); });
    expect(view.queryByText("chargement")).toBeNull();
    expect(mounts).toBe(before);
  });

  it("still reloads for a different account", async () => {
    mounts = 0;
    const view = render(<AuthProvider><AppDataProvider><Guarded /></AppDataProvider></AuthProvider>);
    await act(async () => {}); // let the initial empty session settle
    await act(async () => { announce("SIGNED_IN", sessionFor("u1")); });
    await view.findByText("formulaire ouvert");
    const before = mounts;
    await act(async () => { announce("SIGNED_IN", sessionFor("u2")); });
    await view.findByText("formulaire ouvert");
    expect(mounts).toBe(before + 1);
  });
});
