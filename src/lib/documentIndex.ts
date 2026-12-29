import { supabase } from "@/integrations/supabase/client";

export type IndexStatus = "indexed" | "empty" | "unsupported" | "failed";

/** Reads a stored document's text on the server so it can be searched. Never throws: search is a bonus, not a blocker. */
export async function indexDocument(documentId: string, force = false): Promise<IndexStatus | null> {
  try {
    const { data, error } = await supabase.functions.invoke("index-document", { body: { documentId, force } });
    if (error) return null;
    return (data?.status as IndexStatus) ?? null;
  } catch {
    return null;
  }
}

export interface DocumentHit {
  id: string;
  name: string;
  category: string;
  session_id: string | null;
  session_title: string | null;
  created_at: string;
  snippet: string | null;
  in_content: boolean;
}

export async function searchDocuments(query: string, limit = 20): Promise<DocumentHit[]> {
  const { data, error } = await supabase.rpc("search_documents", { _query: query, _limit: limit });
  if (error) throw error;
  return (data ?? []) as DocumentHit[];
}

/** Splits a snippet on the [[ ]] marks the search puts around matched words. */
export function snippetParts(snippet: string): { text: string; match: boolean }[] {
  return snippet.split(/(\[\[.*?\]\])/g).filter(Boolean).map((part) =>
    part.startsWith("[[") && part.endsWith("]]") ? { text: part.slice(2, -2), match: true } : { text: part, match: false });
}
