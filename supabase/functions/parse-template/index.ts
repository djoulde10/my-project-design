import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Buffer } from "node:buffer";
import { isTenantFilePath } from "../_shared/securityInputs.ts";
import {
  cleanTemplateHtml, linesToTemplateHtml, MAX_TEMPLATE_CHARS, templateOutline, textToTemplateHtml,
  type TemplateLine,
} from "../_shared/templateStructure.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Word document: headings, bold, lists, tables and centred or right-aligned paragraphs are kept. */
async function docxToHtml(bytes: Uint8Array): Promise<string> {
  const mammoth = (await import("npm:mammoth@1.8.0")).default;
  // deno-lint-ignore no-explicit-any
  const keepAlignment = mammoth.transforms.paragraph((p: any) =>
    (p.alignment === "center" || p.alignment === "right") && !p.styleName ? { ...p, styleName: `align-${p.alignment}` } : p);
  const result = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, {
    transformDocument: keepAlignment,
    styleMap: [
      "p[style-name='align-center'] => p.align-center:fresh",
      "p[style-name='align-right'] => p.align-right:fresh",
    ],
    convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: "" })),
  });
  return result.value;
}

/** PDF: text lines with their size and spacing, from which titles, paragraphs and lists are rebuilt. */
async function pdfToHtml(bytes: Uint8Array): Promise<string> {
  const { getDocumentProxy } = await import("npm:unpdf@0.12.1");
  const pdf = await getDocumentProxy(bytes);
  const lines: TemplateLine[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const rows = new Map<number, { y: number; size: number; parts: { x: number; str: string }[] }>();
    // deno-lint-ignore no-explicit-any
    for (const item of content.items as any[]) {
      if (typeof item.str !== "string" || !item.str.trim()) continue;
      const y = Math.round(item.transform[5]);
      const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
      const row = rows.get(key) ?? { y: key, size: 0, parts: [] };
      row.size = Math.max(row.size, Math.round((item.height || 0) * 10) / 10);
      row.parts.push({ x: item.transform[4], str: item.str });
      rows.set(key, row);
    }
    const ordered = [...rows.values()].sort((a, b) => b.y - a.y);
    ordered.forEach((row, index) => {
      const previous = ordered[index - 1];
      const gap = previous ? previous.y - row.y : Infinity;
      lines.push({
        text: row.parts.sort((a, b) => a.x - b.x).map((p) => p.str).join(" "),
        size: row.size,
        breakBefore: gap > Math.max(row.size, previous?.size ?? 0) * 1.7,
      });
    });
  }
  return linesToTemplateHtml(lines);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const userSupabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await userSupabase.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) return json({ error: "Unauthorized" }, 401);
    const userId = claimsData.claims.sub;

    const body = await req.json().catch(() => null);
    const templateId = body?.templateId;
    if (typeof templateId !== "string" || !/^[0-9a-f-]{36}$/i.test(templateId)) return json({ error: "Modèle invalide" }, 400);

    // Same right as a direct edit of a template: document management.
    const { data: canManage } = await userSupabase.rpc("user_has_permission", { _user_id: userId, _permission_nom: "gerer_documents" });
    if (canManage !== true) return json({ error: "Forbidden" }, 403);

    // Everything is read and written with the caller's own rights, so the access rules decide.
    const { data: profile } = await userSupabase.from("profiles").select("company_id").eq("id", userId).maybeSingle();
    const { data: template } = await userSupabase.from("meeting_templates").select("company_id, file_path").eq("id", templateId).maybeSingle();
    if (!profile?.company_id || !template || template.company_id !== profile.company_id ||
        !isTenantFilePath(template.file_path, profile.company_id)) {
      return json({ error: "Forbidden" }, 403);
    }

    const { data: fileData, error: downloadError } = await userSupabase.storage.from("pv-templates").download(template.file_path);
    if (downloadError || !fileData) return json({ error: "Le fichier du modèle est introuvable." }, 404);
    if (fileData.size > MAX_FILE_BYTES) return json({ error: "Ce fichier est trop volumineux (15 Mo maximum)." }, 413);

    const extension = template.file_path.split(".").pop()?.toLowerCase() ?? "";
    const bytes = new Uint8Array(await fileData.arrayBuffer());
    let rawHtml: string;
    try {
      if (extension === "docx") rawHtml = await docxToHtml(bytes);
      else if (extension === "pdf") rawHtml = await pdfToHtml(bytes);
      else if (extension === "txt") rawHtml = textToTemplateHtml(new TextDecoder().decode(bytes));
      else return json({ error: "Format non pris en charge. Importez un fichier Word (.docx), PDF ou texte." }, 415);
    } catch (conversionError) {
      console.error("parse-template conversion error:", conversionError);
      return json({ error: "Ce fichier n'a pas pu être lu. Enregistrez-le au format Word (.docx) et réessayez." }, 422);
    }

    const content = cleanTemplateHtml(rawHtml);
    if (content.replace(/<[^>]+>/g, "").trim().length < 20) {
      return json({ error: "Aucun texte lisible dans ce fichier. S'il s'agit d'un PDF scanné, importez plutôt la version Word (.docx)." }, 422);
    }
    if (content.length > MAX_TEMPLATE_CHARS) return json({ error: "Ce modèle est trop long. Importez un modèle plus court." }, 413);

    const { data: updated, error: updateError } = await userSupabase
      .from("meeting_templates")
      .update({ extracted_content: content })
      .eq("id", templateId)
      .select("id");
    if (updateError || !updated?.length) return json({ error: "Forbidden" }, 403);

    return json({ content, sections: templateOutline(content) });
  } catch (e) {
    console.error("parse-template error:", e);
    return json({ error: "Le modèle n'a pas pu être analysé." }, 500);
  }
});
