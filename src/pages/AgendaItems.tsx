import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { openPrivateDocument } from "@/lib/privateDocuments";
import { indexDocument } from "@/lib/documentIndex";
import { downloadBlob } from "@/lib/minuteExport";
import { useIsDirectionMember } from "@/hooks/useIsDirectionMember";
import { useAuth } from "@/lib/auth";
import { useCompanyId } from "@/hooks/useCompanyId";
import { useCompanyBranding } from "@/hooks/useCompanyBranding";
import { usePermissions } from "@/hooks/usePermissions";
import { useRealtimeTables } from "@/hooks/useRealtimeTable";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import RichTextEditor from "@/components/RichTextEditor";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Plus, Pencil, FileIcon, Trash2, Paperclip, Search, ArrowUp, ArrowDown, BookOpen, ListOrdered, Loader2 } from "lucide-react";
import { showSuccess, showError, showInfo } from "@/lib/toastHelpers";
import PageSkeleton from "@/components/PageSkeleton";

const emptyForm = {
  session_id: "", title: "", description: "", presenter_member_id: "",
  nature: "information" as "information" | "decision",
};

const agendaKey = ["page-data", "agenda"] as const;

async function fetchAgenda() {
  const [itemsRes, sessionsRes, membersRes, docsRes] = await Promise.all([
    supabase.from("agenda_items").select("*, members(full_name)").order("order_index").order("id"),
    supabase.from("sessions").select("id, title, session_date, status, organs(name, type)").order("session_date", { ascending: false }).order("id"),
    supabase.from("members_directory").select("id, full_name").eq("is_active", true).order("full_name"),
    supabase.from("documents").select("id, name, file_path, agenda_item_id").not("agenda_item_id", "is", null),
  ]);
  const failed = itemsRes.error ?? sessionsRes.error ?? membersRes.error ?? docsRes.error;
  if (failed) throw failed;
  return { items: itemsRes.data ?? [], sessions: sessionsRes.data ?? [], members: membersRes.data ?? [], docs: docsRes.data ?? [] };
}

export default function AgendaItems() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isDirectionMember = useIsDirectionMember();
  const companyId = useCompanyId();
  const { displayName } = useCompanyBranding();
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission("modifier_session");
  const canAttach = hasPermission("gerer_documents");
  const [params, setParams] = useSearchParams();
  const selectedSession = params.get("session") ?? "all";
  const search = params.get("q") ?? "";
  const setParam = (key: string, value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value && value !== "all") next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });

  const { data, isLoading, error } = useQuery({ queryKey: agendaKey, queryFn: fetchAgenda });
  const refresh = () => queryClient.invalidateQueries({ queryKey: agendaKey });
  useRealtimeTables(["agenda_items", "documents"], refresh);

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [docItem, setDocItem] = useState<any | null>(null);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docName, setDocName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [packing, setPacking] = useState<string | null>(null);

  const sessions = useMemo(
    () => (data?.sessions ?? []).filter((s: any) => !isDirectionMember || s.organs?.type === "comite_audit"),
    [data, isDirectionMember],
  );
  const sessionOf = useMemo(() => new Map(sessions.map((s: any) => [s.id, s])), [sessions]);
  const docsOf = useMemo(() => {
    const grouped: Record<string, any[]> = {};
    (data?.docs ?? []).forEach((d) => { (grouped[d.agenda_item_id!] ??= []).push(d); });
    return grouped;
  }, [data]);

  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return sessions
      .filter((s: any) => selectedSession === "all" || s.id === selectedSession)
      .map((session: any) => ({
        session,
        items: (data?.items ?? []).filter((i) => i.session_id === session.id),
      }))
      .map((group) => ({
        ...group,
        shown: group.items.filter((i) => !needle || i.title.toLowerCase().includes(needle) || group.session.title.toLowerCase().includes(needle)),
      }))
      // A chosen session is shown even when empty, so its first point can be added.
      .filter((group) => group.shown.length > 0 || (selectedSession !== "all" && !needle));
  }, [sessions, data, selectedSession, search]);

  const openCreate = (sessionId?: string) => {
    setEditingId(null);
    setForm({ ...emptyForm, session_id: sessionId ?? (selectedSession !== "all" ? selectedSession : "") });
    setOpen(true);
  };

  const openEdit = (item: any) => {
    setEditingId(item.id);
    setForm({
      session_id: item.session_id, title: item.title, description: item.description ?? "",
      presenter_member_id: item.presenter_member_id ?? "", nature: item.nature,
    });
    setOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    const payload = {
      session_id: form.session_id, title: form.title.trim(), description: form.description || null,
      nature: form.nature, presenter_member_id: form.presenter_member_id || null,
    };
    const { error: saveError } = editingId
      ? await supabase.from("agenda_items").update(payload).eq("id", editingId)
      : await supabase.from("agenda_items").insert([{
          ...payload, company_id: companyId,
          order_index: (data?.items ?? []).filter((i) => i.session_id === form.session_id).length,
        }]);
    setSaving(false);
    if (saveError) return showError(saveError, "Impossible d'enregistrer le point d'ordre du jour");
    showSuccess("saved");
    setOpen(false);
    refresh();
  };

  // Moving a point renumbers the whole session, so two points never share a rank.
  const move = async (items: any[], index: number, delta: number) => {
    const reordered = [...items];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(index + delta, 0, moved);
    const changes = reordered.map((item, rank) => ({ item, rank })).filter(({ item, rank }) => item.order_index !== rank);
    const results = await Promise.all(changes.map(({ item, rank }) => supabase.from("agenda_items").update({ order_index: rank }).eq("id", item.id)));
    const failed = results.find((r) => r.error);
    if (failed) showError(failed.error, "Impossible de déplacer ce point");
    refresh();
  };

  const handleDelete = async () => {
    if (!deleting) return;
    const { error: deleteError } = await supabase.from("agenda_items").delete().eq("id", deleting.id);
    setDeleting(null);
    if (deleteError) return showError(deleteError, "Impossible de supprimer ce point");
    showSuccess("deleted");
    refresh();
  };

  const handleDocUpload = async () => {
    if (!docFile || !docItem) return;
    setUploading(true);
    const filePath = `${companyId}/${docItem.session_id}/${docItem.id}/${Date.now()}_${docFile.name}`;
    const { error: uploadError } = await supabase.storage.from("session-documents").upload(filePath, docFile);
    if (uploadError) {
      setUploading(false);
      return showError(uploadError, "Impossible de téléverser le document");
    }
    const { data: created, error: insertError } = await supabase.from("documents").insert({
      session_id: docItem.session_id, agenda_item_id: docItem.id, name: docName || docFile.name, company_id: companyId,
      file_path: filePath, file_size: docFile.size, mime_type: docFile.type, uploaded_by: user?.id,
    }).select("id").maybeSingle();
    setUploading(false);
    if (insertError) return showError(insertError, "Impossible d'enregistrer le document");
    showSuccess("document_uploaded");
    setDocItem(null);
    refresh();
    if (created) void indexDocument(created.id);
  };

  const handleDocDelete = async (doc: any) => {
    const { error: deleteError } = await supabase.from("documents").delete().eq("id", doc.id);
    if (deleteError) return showError(deleteError, "Impossible de supprimer le document");
    await supabase.storage.from("session-documents").remove([doc.file_path]);
    showSuccess("deleted");
    refresh();
  };

  const handleBoardPack = async (session: any) => {
    setPacking(session.id);
    try {
      const { buildBoardPack } = await import("@/lib/boardPack");
      const { safeFileName } = await import("@/lib/pdfPages");
      const pack = await buildBoardPack(session.id, displayName);
      downloadBlob(pack.blob, `Dossier_${safeFileName(session.title)}.pdf`);
      showInfo(
        "Dossier de séance téléchargé",
        pack.skipped.length
          ? `${pack.included} pièce(s) incluse(s). ${pack.skipped.length} document(s) à consulter séparément : ${pack.skipped.join(", ")}.`
          : `${pack.included} pièce(s) incluse(s).`,
      );
    } catch (packError) {
      showError(packError, "Impossible de préparer le dossier de séance");
    }
    setPacking(null);
  };

  if (isLoading) return <PageSkeleton />;

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="page-title flex items-center gap-2"><ListOrdered />Ordre du jour</h1>
          <p>Points à traiter, présentateurs et pièces de chaque séance</p>
        </div>
        {canEdit && <Button onClick={() => openCreate()}><Plus className="w-4 h-4 mr-2" />Nouveau point</Button>}
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Rechercher un point ou une séance…" aria-label="Rechercher" value={search} onChange={(e) => setParam("q", e.target.value)} />
        </div>
        <Select value={selectedSession} onValueChange={(v) => setParam("session", v)}>
          <SelectTrigger className="sm:w-[300px]" aria-label="Séance"><SelectValue placeholder="Filtrer par séance" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les séances</SelectItem>
            {sessions.map((s: any) => (<SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>))}
          </SelectContent>
        </Select>
      </div>

      {error && (
        <Card><CardContent className="py-8 text-center text-destructive">L'ordre du jour n'a pas pu être chargé. Rechargez la page.</CardContent></Card>
      )}

      {!error && groups.length === 0 && (
        <Card><CardContent className="py-10 text-center text-muted-foreground">Aucun point d'ordre du jour trouvé</CardContent></Card>
      )}

      {groups.map(({ session, items, shown }) => (
        <Card key={session.id}>
          <CardContent className="p-0">
            <div className="px-4 py-3 border-b bg-muted/30 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-semibold text-sm truncate">{session.title}</h2>
                <p className="text-xs text-muted-foreground">
                  {new Date(session.session_date).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}
                  {session.organs?.name ? ` · ${session.organs.name}` : ""} · {items.length} point(s)
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={packing === session.id} onClick={() => handleBoardPack(session)}>
                  {packing === session.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <BookOpen className="w-4 h-4 mr-1" />}
                  Dossier de séance
                </Button>
                {canEdit && <Button size="sm" variant="ghost" onClick={() => openCreate(session.id)}><Plus className="w-4 h-4 mr-1" />Point</Button>}
              </div>
            </div>
            {shown.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted-foreground text-center">Aucun point inscrit pour cette séance.</p>
            ) : (
              <ol className="divide-y">
                {shown.map((item) => {
                  const rank = items.indexOf(item);
                  const docs = docsOf[item.id] ?? [];
                  return (
                    <li key={item.id} className="px-4 py-3 flex gap-3">
                      <span className="mt-0.5 w-7 h-7 shrink-0 rounded-full bg-primary/10 text-primary text-xs font-semibold flex items-center justify-center">{rank + 1}</span>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium">{item.title}</p>
                          <Badge variant={item.nature === "decision" ? "info" : "neutral"}>{item.nature === "decision" ? "Décision" : "Information"}</Badge>
                        </div>
                        {(item as any).members?.full_name && <p className="text-xs text-muted-foreground">Présenté par {(item as any).members.full_name}</p>}
                        {item.description && (
                          <p className="text-sm text-muted-foreground line-clamp-2">{item.description.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").trim()}</p>
                        )}
                        {docs.length > 0 && (
                          <ul className="flex flex-wrap gap-2 pt-1">
                            {docs.map((doc) => (
                              <li key={doc.id} className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs">
                                <FileIcon className="w-3 h-3 text-primary" />
                                <button className="hover:underline max-w-[180px] truncate" onClick={async () => { if (!(await openPrivateDocument(doc.file_path))) showError(null, "Impossible d'ouvrir le document"); }}>{doc.name}</button>
                                {canAttach && (
                                  <button className="text-destructive" aria-label={`Supprimer ${doc.name}`} onClick={() => handleDocDelete(doc)}><Trash2 className="w-3 h-3" /></button>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      {(canEdit || canAttach) && (
                        <div className="flex items-start shrink-0">
                          {canEdit && !search && (
                            <>
                              <Button variant="ghost" size="icon" className="h-8 w-8" disabled={rank === 0} aria-label="Monter" title="Monter" onClick={() => move(items, rank, -1)}><ArrowUp className="w-4 h-4" /></Button>
                              <Button variant="ghost" size="icon" className="h-8 w-8" disabled={rank === items.length - 1} aria-label="Descendre" title="Descendre" onClick={() => move(items, rank, 1)}><ArrowDown className="w-4 h-4" /></Button>
                            </>
                          )}
                          {canAttach && <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Joindre un document" title="Joindre un document" onClick={() => { setDocItem(item); setDocFile(null); setDocName(""); }}><Paperclip className="w-4 h-4" /></Button>}
                          {canEdit && <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Modifier" title="Modifier" onClick={() => openEdit(item)}><Pencil className="w-4 h-4" /></Button>}
                          {canEdit && <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Supprimer" title="Supprimer" onClick={() => setDeleting(item)}><Trash2 className="w-4 h-4 text-destructive" /></Button>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </CardContent>
        </Card>
      ))}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>{editingId ? "Modifier le point" : "Ajouter un point"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Séance</Label>
              <Select value={form.session_id} onValueChange={(v) => setForm({ ...form, session_id: v })} disabled={!!editingId}>
                <SelectTrigger><SelectValue placeholder="Sélectionner" /></SelectTrigger>
                <SelectContent>{sessions.map((s: any) => (<SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>))}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="agenda-title">Titre</Label>
              <Input id="agenda-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <RichTextEditor content={form.description} onChange={(html) => setForm({ ...form, description: html })} minHeight="120px" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Nature</Label>
                <Select value={form.nature} onValueChange={(v) => setForm({ ...form, nature: v as "information" | "decision" })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="information">Information</SelectItem>
                    <SelectItem value="decision">Décision</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Présentateur</Label>
                <Select value={form.presenter_member_id || "none"} onValueChange={(v) => setForm({ ...form, presenter_member_id: v === "none" ? "" : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Aucun</SelectItem>
                    {(data?.members ?? []).map((m) => (<SelectItem key={m.id} value={m.id!}>{m.full_name}</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
            <Button onClick={handleSave} disabled={!form.session_id || !form.title.trim() || saving}>{editingId ? "Enregistrer" : "Ajouter"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!docItem} onOpenChange={(o) => { if (!o) setDocItem(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Joindre un document</DialogTitle></DialogHeader>
          {docItem && <p className="text-sm text-muted-foreground">Point : <strong>{docItem.title}</strong></p>}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="agenda-doc-name">Nom du document</Label>
              <Input id="agenda-doc-name" value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="Optionnel" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="agenda-doc-file">Fichier</Label>
              <Input id="agenda-doc-file" type="file" onChange={(e) => setDocFile(e.target.files?.[0] ?? null)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDocItem(null)}>Annuler</Button>
            <Button onClick={handleDocUpload} disabled={!docFile || uploading}>{uploading ? "Envoi…" : "Joindre"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(o) => { if (!o) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce point ?</AlertDialogTitle>
            <AlertDialogDescription>« {deleting?.title} » sera retiré de l'ordre du jour. Ses documents restent dans l'espace Documents.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Supprimer</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
