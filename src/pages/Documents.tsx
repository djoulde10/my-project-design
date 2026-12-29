import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { indexDocument, searchDocuments, snippetParts } from "@/lib/documentIndex";
import { supabase } from "@/integrations/supabase/client";
import { openPrivateDocument } from "@/lib/privateDocuments";
import EntityPermissionsDialog from "@/components/EntityPermissionsDialog";
import { useAuth } from "@/lib/auth";
import { useCompanyId } from "@/hooks/useCompanyId";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Upload, FileIcon, Download, FolderOpen, FileText, Gavel, BookOpen, Scale, Presentation, File, MessageSquare, ExternalLink, Cloud, Search, ScanText, Loader2 } from "lucide-react";
import { getGoogleDriveLink, getOneDriveLink } from "@/lib/calendarIntegrations";
import { showSuccess, showError } from "@/lib/toastHelpers";
import CommentThread from "@/components/CommentThread";
import { usePermissions } from "@/hooks/usePermissions";
import { DataTable, type DataTableColumn, type DataTableFilter } from "@/components/ui/data-table";
import PageSkeleton from "@/components/PageSkeleton";

const categories = [
  { value: "pv", label: "Procès-verbaux", icon: FileText },
  { value: "politique", label: "Politiques internes", icon: BookOpen },
  { value: "rapport", label: "Rapports", icon: Gavel },
  { value: "juridique", label: "Documents juridiques", icon: Scale },
  { value: "presentation", label: "Présentations", icon: Presentation },
  { value: "autre", label: "Autres", icon: File },
] as const;

const categoryLabels: Record<string, string> = {
  pv: "Procès-verbal", politique: "Politique interne", rapport: "Rapport",
  juridique: "Juridique", presentation: "Présentation", autre: "Autre",
};

const INDEX_STATUS: Record<string, { label: string; variant: "success" | "info" | "warning" | "neutral" }> = {
  indexed: { label: "Recherchable", variant: "success" },
  empty: { label: "Sans texte lisible", variant: "warning" },
  unsupported: { label: "Format non lu", variant: "neutral" },
  failed: { label: "Lecture échouée", variant: "warning" },
};

const categoryColors: Record<string, string> = {
  pv: "bg-info/15 text-info",
  politique: "bg-primary/15 text-primary",
  rapport: "bg-warning/15 text-warning",
  juridique: "bg-destructive/15 text-destructive",
  presentation: "bg-success/15 text-success",
  autre: "bg-muted text-muted-foreground",
};

export default function Documents() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const canManageDocs = hasPermission("gerer_documents");
  const companyId = useCompanyId();
  const [documents, setDocuments] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ session_id: "", name: "", category: "autre" });
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [activeCategory, setActiveCategory] = useState("all");
  const [commentingId, setCommentingId] = useState<string | null>(null);
  const [permDocId, setPermDocId] = useState<string | null>(null);
  const [permDocName, setPermDocName] = useState("");
  const [indexStatus, setIndexStatus] = useState<Record<string, { status: string; used_ocr: boolean }>>({});
  const [indexing, setIndexing] = useState<{ done: number; total: number } | null>(null);
  // The searched words stay in memory: a page address is kept in browser history and server logs.
  const incomingSearch = (useLocation().state as { contentSearch?: string } | null)?.contentSearch ?? "";
  const [contentQuery, setContentQuery] = useState(incomingSearch);
  const [contentInput, setContentInput] = useState(incomingSearch);
  useEffect(() => {
    if (incomingSearch) { setContentQuery(incomingSearch); setContentInput(incomingSearch); }
  }, [incomingSearch]);
  const contentSearch = useQuery({
    queryKey: ["documents-content-search", contentQuery],
    queryFn: () => searchDocuments(contentQuery),
    enabled: contentQuery.trim().length >= 2,
  });
  const runContentSearch = (value: string) => setContentQuery(value.trim());

  const fetchAll = async () => {
    setLoading(true);
    const [docsRes, sessionsRes, contentsRes] = await Promise.all([
      supabase.from("documents").select("*, sessions(title)").order("created_at", { ascending: false }),
      supabase.from("sessions").select("id, title").order("session_date", { ascending: false }),
      supabase.from("document_contents").select("document_id, status, used_ocr"),
    ]);
    setDocuments(docsRes.data ?? []);
    setIndexStatus(Object.fromEntries((contentsRes.data ?? []).map((c) => [c.document_id, { status: c.status, used_ocr: c.used_ocr }])));
    setSessions(sessionsRes.data ?? []);
    setLoading(false);
  };

  useEffect(() => { fetchAll(); }, []);

  const handleUpload = async () => {
    if (!file || !form.session_id) return;
    setUploading(true);
    const filePath = `${companyId}/${form.session_id}/${Date.now()}_${file.name}`;
    const { error: uploadError } = await supabase.storage.from("session-documents").upload(filePath, file);
    if (uploadError) { showError(uploadError, "Impossible de téléverser le fichier"); setUploading(false); return; }
    const { data: created, error } = await supabase.from("documents").insert({
      session_id: form.session_id, name: form.name || file.name, file_path: filePath, company_id: companyId,
      file_size: file.size, mime_type: file.type, uploaded_by: user?.id, category: form.category,
    }).select("id").maybeSingle();
    if (error) showError(error, "Impossible d'enregistrer le document");
    else {
      showSuccess("document_uploaded");
      setOpen(false); setForm({ session_id: "", name: "", category: "autre" }); setFile(null); fetchAll();
      // The text is read in the background so the document becomes searchable.
      if (created) void indexDocument(created.id).then(() => fetchAll());
    }
    setUploading(false);
  };

  const handleDownload = async (doc: any) => {
    if (await openPrivateDocument(doc.file_path)) {
      if (user && companyId) {
        await supabase.from("document_downloads" as any).insert({ document_id: doc.id, user_id: user.id, company_id: companyId });
      }
    } else {
      showError(null, "Impossible de télécharger le document");
    }
  };

  const notIndexed = documents.filter((d) => !indexStatus[d.id] || indexStatus[d.id].status === "failed");
  const indexAll = async () => {
    setIndexing({ done: 0, total: notIndexed.length });
    // One at a time: reading a scan can take several seconds.
    for (let i = 0; i < notIndexed.length; i++) {
      await indexDocument(notIndexed[i].id, true);
      setIndexing({ done: i + 1, total: notIndexed.length });
    }
    setIndexing(null);
    fetchAll();
  };

  const formatSize = (bytes: number) => {
    if (!bytes) return "—";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const stats = categories.map(c => ({ ...c, count: documents.filter(d => d.category === c.value).length }));
  const filteredData = activeCategory === "all" ? documents : documents.filter((d) => d.category === activeCategory);

  const columns: DataTableColumn<any>[] = [
    {
      key: "name", label: "Document", alwaysVisible: true,
      accessor: (d) => d.name,
      render: (d) => (
        <div className="flex items-center gap-2">
          <FileIcon className="w-4 h-4 text-primary flex-shrink-0" />
          <span className="font-medium truncate max-w-xs">{d.name}</span>
        </div>
      ),
    },
    {
      key: "category", label: "Catégorie", width: "w-[160px]",
      accessor: (d) => categoryLabels[d.category] ?? d.category,
      render: (d) => (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${categoryColors[d.category] || categoryColors.autre}`}>
          {categoryLabels[d.category] || d.category}
        </span>
      ),
    },
    {
      key: "session", label: "Session",
      accessor: (d) => d.sessions?.title ?? "",
      render: (d) => <span className="text-sm">{d.sessions?.title ?? "—"}</span>,
    },
    {
      key: "size", label: "Taille", width: "w-[100px]",
      accessor: (d) => d.file_size ?? 0,
      render: (d) => <span className="text-sm text-muted-foreground">{formatSize(d.file_size)}</span>,
    },
    {
      key: "version", label: "Version", width: "w-[90px]", hiddenByDefault: true,
      accessor: (d) => d.version ?? 1,
      render: (d) => <Badge variant="outline">v{d.version}</Badge>,
    },
    {
      key: "date", label: "Date", width: "w-[120px]",
      accessor: (d) => d.created_at,
      render: (d) => <span className="text-sm text-muted-foreground">{new Date(d.created_at).toLocaleDateString("fr-FR")}</span>,
    },
    {
      key: "search", label: "Recherche", width: "w-[150px]",
      accessor: (d) => indexStatus[d.id]?.status ?? "",
      render: (d) => {
        const state = indexStatus[d.id];
        const config = state ? INDEX_STATUS[state.status] : null;
        if (!config) return <Badge variant="neutral">À analyser</Badge>;
        return <Badge variant={config.variant}>{state.status === "indexed" && state.used_ocr ? "Recherchable (scan)" : config.label}</Badge>;
      },
    },
    {
      key: "actions", label: "Actions", width: "w-[100px]", alwaysVisible: true,
      render: (d) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); handleDownload(d); }}>
            <Download className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); setCommentingId(commentingId === d.id ? null : d.id); }}>
            <MessageSquare className="w-4 h-4" />
          </Button>
        </div>
      ),
    },
  ];

  const filters: DataTableFilter[] = [
    {
      key: "category", label: "Catégorie",
      options: categories.map((c) => ({ value: c.value, label: c.label, count: documents.filter((d) => d.category === c.value).length })),
      predicate: (d, v) => d.category === v,
    },
  ];

  if (loading) return <PageSkeleton />;

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="page-title">Centre de documentation</h1>
          <p className="text-sm text-muted-foreground">Stockez, organisez et consultez tous les documents</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={getGoogleDriveLink()} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm"><Cloud className="w-4 h-4 mr-1" />Google Drive<ExternalLink className="w-3 h-3 ml-1" /></Button>
          </a>
          <a href={getOneDriveLink()} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm"><Cloud className="w-4 h-4 mr-1" />OneDrive<ExternalLink className="w-3 h-3 ml-1" /></Button>
          </a>
          {canManageDocs && (
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild><Button><Upload className="w-4 h-4 mr-2" />Uploader un document</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Uploader un document</DialogTitle></DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Catégorie</Label>
                    <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{categories.map((c) => (<SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>))}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Session associée</Label>
                    <Select value={form.session_id} onValueChange={(v) => setForm({ ...form, session_id: v })}>
                      <SelectTrigger><SelectValue placeholder="Sélectionner une session" /></SelectTrigger>
                      <SelectContent>{sessions.map((s) => (<SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>))}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2"><Label>Nom du document</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Optionnel — le nom du fichier sera utilisé par défaut" /></div>
                  <div className="space-y-2"><Label>Fichier</Label><Input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
                  <Button onClick={handleUpload} disabled={!form.session_id || !file || uploading}>{uploading ? "Upload en cours..." : "Uploader"}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>

      {/* Cartes catégories cliquables */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {stats.map((s) => (
          <Card
            key={s.value}
            className={`cursor-pointer transition-all hover:shadow-md ${activeCategory === s.value ? "ring-2 ring-primary" : ""}`}
            onClick={() => setActiveCategory(activeCategory === s.value ? "all" : s.value)}
          >
            <CardContent className="p-4 flex flex-col items-center gap-2">
              <s.icon className="w-5 h-5 text-muted-foreground" />
              <span className="text-xs text-muted-foreground text-center">{s.label}</span>
              <span className="text-lg font-bold">{s.count}</span>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <form className="flex-1 space-y-2" onSubmit={(e) => { e.preventDefault(); runContentSearch(contentInput); }}>
              <Label htmlFor="content-search">Rechercher dans le contenu des documents</Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input id="content-search" className="pl-9" value={contentInput} onChange={(e) => setContentInput(e.target.value)} placeholder="Ex. : budget d'investissement, convention de prêt…" />
                </div>
                <Button type="submit" disabled={contentInput.trim().length < 2}>Rechercher</Button>
                {contentQuery && <Button type="button" variant="ghost" onClick={() => { setContentInput(""); runContentSearch(""); }}>Effacer</Button>}
              </div>
            </form>
            {canManageDocs && notIndexed.length > 0 && (
              <Button variant="outline" onClick={indexAll} disabled={!!indexing}>
                {indexing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ScanText className="w-4 h-4 mr-2" />}
                {indexing ? `Analyse ${indexing.done} / ${indexing.total}…` : `Analyser ${notIndexed.length} document(s)`}
              </Button>
            )}
          </div>
          {contentQuery.trim().length >= 2 && (
            <div className="border-t pt-3" aria-live="polite">
              {contentSearch.isLoading ? (
                <p className="text-sm text-muted-foreground">Recherche en cours…</p>
              ) : contentSearch.error ? (
                <p className="text-sm text-destructive">La recherche n'a pas abouti. Réessayez.</p>
              ) : (contentSearch.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun document ne contient « {contentQuery} ».</p>
              ) : (
                <ul className="divide-y" data-testid="content-results">
                  {(contentSearch.data ?? []).map((hit) => {
                    const doc = documents.find((d) => d.id === hit.id);
                    return (
                      <li key={hit.id} className="py-2.5 flex items-start gap-3">
                        <FileIcon className="w-4 h-4 mt-1 text-primary shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-sm truncate">{hit.name}</p>
                          <p className="text-xs text-muted-foreground">{hit.session_title ?? "Sans session"} · {new Date(hit.created_at).toLocaleDateString("fr-FR")}</p>
                          {hit.snippet && (
                            <p className="text-sm mt-1 text-muted-foreground">
                              {snippetParts(hit.snippet).map((part, i) =>
                                part.match ? <mark key={i} className="bg-accent/40 text-foreground rounded px-0.5">{part.text}</mark> : <span key={i}>{part.text}</span>)}
                            </p>
                          )}
                        </div>
                        {doc && <Button variant="ghost" size="icon" aria-label={`Ouvrir ${hit.name}`} onClick={() => handleDownload(doc)}><Download className="w-4 h-4" /></Button>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <DataTable
        storageKey="documents"
        data={filteredData}
        columns={columns}
        rowKey={(d) => d.id}
        filters={filters}
        searchPlaceholder="Rechercher par nom ou session…"
        emptyMessage="Aucun document trouvé"
        defaultPageSize={20}
      />

      {commentingId && (
        <Card><CardContent className="p-4"><CommentThread entityType="document" entityId={commentingId} /></CardContent></Card>
      )}

      {permDocId && (
        <EntityPermissionsDialog
          open={!!permDocId}
          onOpenChange={(open) => { if (!open) setPermDocId(null); }}
          entityType="document" entityId={permDocId} entityName={permDocName}
        />
      )}
    </div>
  );
}
