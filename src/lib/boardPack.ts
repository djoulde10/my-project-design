import { allRows } from "@/lib/paginatedRows";
import { supabase } from "@/integrations/supabase/client";
import { appendImage, appendPdf, htmlToPlainText, numberPages, PageWriter, pdfBlob } from "@/lib/pdfPages";

export interface BoardPackResult {
  blob: Blob;
  /** Documents whose pages are in the pack. */
  included: number;
  /** Names of documents that could not be merged (Word, Excel, protected PDF…). */
  skipped: string[];
}

const pictureType = (name: string): "png" | "jpeg" | null => {
  const extension = name.split(".").pop()?.toLowerCase();
  return extension === "png" ? "png" : extension === "jpg" || extension === "jpeg" ? "jpeg" : null;
};

const longDate = (value: string) =>
  new Date(value).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** One PDF for a session: cover, agenda, list of papers, then every paper in agenda order. */
export async function buildBoardPack(sessionId: string, organisation: string): Promise<BoardPackResult> {
  const [sessionRes, agendaRes, docsRes] = await Promise.all([
    supabase.from("sessions").select("title, session_date, location, numero_session, organs(name)").eq("id", sessionId).maybeSingle(),
    allRows((from, to) => supabase.from("agenda_items").select("id, title, description, nature, order_index, members(full_name)").eq("session_id", sessionId).order("order_index").order("id").range(from, to)),
    allRows((from, to) => supabase.from("documents").select("id, name, file_path, agenda_item_id, created_at").eq("session_id", sessionId).order("created_at").order("id").range(from, to)),
  ]);
  if (sessionRes.error || !sessionRes.data) throw sessionRes.error ?? new Error("Session introuvable");
  const session = sessionRes.data as any;
  const agenda = agendaRes as any[];
  const position = new Map(agenda.map((item, index) => [item.id, index]));
  // Papers follow the agenda; papers attached to the session as a whole come last.
  const documents = [...docsRes].sort((a, b) =>
    (position.get(a.agenda_item_id ?? "") ?? agenda.length) - (position.get(b.agenda_item_id ?? "") ?? agenda.length));

  const writer = await PageWriter.create();
  const { doc } = writer;

  // Cover
  writer.gap(150);
  writer.muted(organisation.toUpperCase(), { align: "center", size: 11 });
  writer.gap(14);
  writer.text("Dossier de séance", { size: 26, bold: true, align: "center", gap: 14 });
  writer.text(session.title, { size: 15, align: "center", gap: 10 });
  writer.muted([session.organs?.name, session.numero_session].filter(Boolean).join(" — "), { align: "center", size: 11 });
  writer.gap(24);
  writer.text(longDate(session.session_date), { align: "center", size: 12 });
  if (session.location) writer.text(session.location, { align: "center", size: 12 });
  writer.gap(40);
  writer.muted("Document confidentiel, réservé aux membres convoqués.", { align: "center" });

  // Agenda
  writer.newPage();
  writer.heading("Ordre du jour", 18);
  if (agenda.length === 0) writer.muted("Aucun point inscrit à l'ordre du jour.");
  agenda.forEach((item, index) => {
    writer.gap(4);
    writer.text(`${index + 1}. ${item.title}`, { bold: true, size: 12, gap: 2 });
    writer.muted([item.nature === "decision" ? "Pour décision" : "Pour information", item.members?.full_name && `Présenté par ${item.members.full_name}`].filter(Boolean).join(" · "), { indent: 14 });
    const description = htmlToPlainText(item.description);
    if (description) writer.text(description, { indent: 14 });
    const papers = documents.filter((d) => d.agenda_item_id === item.id);
    if (papers.length) writer.muted(`Pièces : ${papers.map((d) => d.name).join(" ; ")}`, { indent: 14 });
  });

  // Papers
  const skipped: string[] = [];
  let included = 0;
  for (const paper of documents) {
    const isPdf = paper.file_path.toLowerCase().endsWith(".pdf");
    const picture = pictureType(paper.file_path);
    if (!isPdf && !picture) { skipped.push(paper.name); continue; }
    const { data: file } = await supabase.storage.from("session-documents").download(paper.file_path);
    if (!file) { skipped.push(paper.name); continue; }
    const bytes = await file.arrayBuffer();
    const before = doc.getPageCount();
    writer.newPage();
    writer.gap(260);
    writer.muted(`Pièce ${included + 1}`, { align: "center", size: 11 });
    writer.text(paper.name, { size: 18, bold: true, align: "center", gap: 10 });
    const point = position.get(paper.agenda_item_id ?? "");
    if (point !== undefined) writer.muted(`Point ${point + 1} — ${agenda[point].title}`, { align: "center", size: 11 });
    const merged = isPdf ? await appendPdf(doc, bytes) : await appendImage(doc, bytes, picture!);
    if (merged) included++;
    else {
      // The divider page of a paper that could not be read is taken back out.
      while (doc.getPageCount() > before) doc.removePage(doc.getPageCount() - 1);
      skipped.push(paper.name);
    }
  }

  if (skipped.length) {
    writer.newPage();
    writer.heading("Pièces à consulter séparément", 16);
    writer.muted("Ces documents ne sont pas au format PDF ou image ; ils restent disponibles dans l'espace Documents.");
    writer.gap(6);
    skipped.forEach((name) => writer.text(`• ${name}`));
  }

  await numberPages(doc, `Dossier de séance — ${session.title}`);
  return { blob: await pdfBlob(doc), included, skipped };
}
