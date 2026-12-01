import { supabase } from "@/integrations/supabase/client";

// Read with the current session on every request; never issue a bearer link.
export async function openPrivateDocument(filePath: string): Promise<boolean> {
  const preview = window.open("about:blank", "_blank");
  if (preview) preview.opener = null;
  const { data, error } = await supabase.storage.from("session-documents").download(filePath);
  if (error || !data) {
    preview?.close();
    return false;
  }
  const url = URL.createObjectURL(data);
  if (preview) preview.location.replace(url);
  else {
    const link = document.createElement("a");
    link.href = url;
    link.download = filePath.split("/").pop() || "document";
    link.click();
  }
  // Only a local copy exists; this URL cannot be shared as a storage token.
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}