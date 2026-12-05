import { supabase } from "@/integrations/supabase/client";

export type DirectoryEntry = { id: string; full_name: string | null; avatar_url: string | null };

/**
 * Names of the caller's colleagues. Full account records (role, status) are
 * reserved to user managers, so every screen that only shows a name reads here.
 */
export async function fetchCompanyDirectory(activeOnly = false): Promise<{ data: DirectoryEntry[] }> {
  const { data, error } = await supabase.rpc("company_directory", { _active_only: activeOnly });
  if (error) console.error("company_directory:", error.message);
  return { data: (data ?? []) as DirectoryEntry[] };
}

/** Adds the `profiles` name object that screens expect next to a `user_id`. */
export function withDirectoryNames<T extends { user_id: string }>(rows: T[], directory: DirectoryEntry[]) {
  const byId = new Map(directory.map((entry) => [entry.id, entry]));
  return rows.map((row) => {
    const entry = byId.get(row.user_id);
    return { ...row, profiles: entry ? { full_name: entry.full_name, avatar_url: entry.avatar_url } : null };
  });
}
