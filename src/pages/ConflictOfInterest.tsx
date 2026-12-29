import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCompanyId } from "@/hooks/useCompanyId";
import { usePermissions } from "@/hooks/usePermissions";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, ShieldAlert, CheckCircle2, AlertTriangle, XCircle, Download } from "lucide-react";
import { showSuccess, showError } from "@/lib/toastHelpers";
import { exportTableToCSV, exportTableToPDF } from "@/lib/exportUtils";
import PageSkeleton from "@/components/PageSkeleton";

const STATUS = {
  active: { label: "En cours", variant: "warning", icon: AlertTriangle },
  resolved: { label: "Résolu", variant: "success", icon: CheckCircle2 },
  waived: { label: "Levé", variant: "neutral", icon: XCircle },
} as const;
type StatusKey = keyof typeof STATUS;

const conflictsKey = ["page-data", "conflicts"] as const;

async function fetchConflicts() {
  const [conflictsRes, membersRes, decisionsRes] = await Promise.all([
    supabase.from("conflict_of_interests").select("*, members(full_name)").order("declared_at", { ascending: false }).order("id"),
    supabase.from("members_directory").select("id, full_name").eq("is_active", true).order("full_name"),
    supabase.from("decisions").select("id, numero_decision, texte").order("created_at", { ascending: false }).order("id").limit(200),
  ]);
  if (conflictsRes.error) throw conflictsRes.error;
  return { conflicts: conflictsRes.data ?? [], members: membersRes.data ?? [], decisions: decisionsRes.data ?? [] };
}

const plain = (html: string | null) => (html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("fr-FR") : "—");

export default function ConflictOfInterest() {
  const companyId = useCompanyId();
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission("gerer_conflits");
  const [params, setParams] = useSearchParams();
  const statusFilter = params.get("statut") ?? "all";
  const { data, isLoading, error } = useQuery({ queryKey: conflictsKey, queryFn: fetchConflicts });
  const refresh = () => queryClient.invalidateQueries({ queryKey: conflictsKey });

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ member_id: "", subject: "", description: "", decision_id: "" });

  const conflicts = data?.conflicts ?? [];
  const decisionOf = useMemo(() => new Map((data?.decisions ?? []).map((d) => [d.id, d])), [data]);
  const shown = statusFilter === "all" ? conflicts : conflicts.filter((c) => c.status === statusFilter);
  const decisionLabel = (c: any) =>
    (c.related_decisions ?? []).map((id: string) => decisionOf.get(id)?.numero_decision ?? "Résolution").join(", ") || "—";

  const setStatusFilter = (value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value === "all") next.delete("statut"); else next.set("statut", value);
      return next;
    }, { replace: true });

  const handleCreate = async () => {
    setSaving(true);
    const { error: insertError } = await supabase.from("conflict_of_interests").insert([{
      company_id: companyId, member_id: form.member_id, subject: form.subject.trim(),
      description: form.description.trim() || null, related_decisions: form.decision_id ? [form.decision_id] : [],
    }]);
    setSaving(false);
    if (insertError) return showError(insertError, "Impossible de déclarer le conflit d'intérêts");
    showSuccess("conflict_declared");
    setOpen(false);
    setForm({ member_id: "", subject: "", description: "", decision_id: "" });
    refresh();
  };

  const updateStatus = async (id: string, status: "resolved" | "waived") => {
    const { error: updateError } = await supabase.from("conflict_of_interests")
      .update({ status, resolved_at: new Date().toISOString() }).eq("id", id);
    if (updateError) return showError(updateError, "Impossible de modifier ce conflit d'intérêts");
    showSuccess(status === "resolved" ? "conflict_resolved" : "conflict_waived");
    refresh();
  };

  const headers = ["Membre", "Objet", "Description", "Résolution concernée", "Déclaré le", "Statut", "Clos le"];
  const rows = () => shown.map((c: any) => [
    c.members?.full_name ?? "—", c.subject, c.description ?? "", decisionLabel(c), day(c.declared_at),
    STATUS[c.status as StatusKey]?.label ?? c.status, day(c.resolved_at),
  ]);

  if (isLoading) return <PageSkeleton />;

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="page-title flex items-center gap-2"><ShieldAlert />Registre des conflits d'intérêts</h1>
          <p>Déclarations des membres, résolutions concernées et suites données</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={shown.length === 0} onClick={() => exportTableToCSV(headers, rows(), "registre-conflits-interets.csv")}>
            <Download className="w-4 h-4 mr-1" />Excel (CSV)
          </Button>
          <Button variant="outline" size="sm" disabled={shown.length === 0} onClick={() => exportTableToPDF("Registre des conflits d'intérêts", headers, rows(), "registre-conflits-interets.pdf")}>
            <Download className="w-4 h-4 mr-1" />PDF
          </Button>
          {canManage && <Button onClick={() => setOpen(true)}><Plus className="w-4 h-4 mr-2" />Nouvelle déclaration</Button>}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {(Object.keys(STATUS) as StatusKey[]).map((key) => {
          const config = STATUS[key];
          const active = statusFilter === key;
          return (
            <button key={key} type="button" aria-pressed={active} onClick={() => setStatusFilter(active ? "all" : key)} className="text-left">
              <Card className={active ? "ring-2 ring-primary" : "hover:shadow-md transition-shadow"}>
                <CardContent className="flex items-center gap-3">
                  <config.icon className="w-5 h-5 text-muted-foreground" />
                  <div>
                    <p className="text-2xl font-bold tabular-nums">{conflicts.filter((c) => c.status === key).length}</p>
                    <p className="text-xs text-muted-foreground">{config.label}</p>
                  </div>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table className="min-w-[820px]">
            <TableHeader>
              <TableRow>
                <TableHead>Membre</TableHead>
                <TableHead>Objet</TableHead>
                <TableHead>Résolution concernée</TableHead>
                <TableHead>Déclaré le</TableHead>
                <TableHead>Statut</TableHead>
                {canManage && <TableHead>Suite</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {error ? (
                <TableRow><TableCell colSpan={6} className="text-center text-destructive py-8">Le registre n'a pas pu être chargé. Rechargez la page.</TableCell></TableRow>
              ) : shown.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">Aucun conflit d'intérêts dans le registre</TableCell></TableRow>
              ) : shown.map((c: any) => {
                const config = STATUS[c.status as StatusKey] ?? STATUS.active;
                return (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.members?.full_name ?? "—"}</TableCell>
                    <TableCell className="max-w-sm">
                      <p>{c.subject}</p>
                      {c.description && <p className="text-xs text-muted-foreground mt-0.5 whitespace-pre-line">{c.description}</p>}
                    </TableCell>
                    <TableCell className="text-sm">{decisionLabel(c)}</TableCell>
                    <TableCell className="text-sm">{day(c.declared_at)}</TableCell>
                    <TableCell>
                      <Badge variant={config.variant}>{config.label}</Badge>
                      {c.resolved_at && <p className="text-xs text-muted-foreground mt-1">le {day(c.resolved_at)}</p>}
                    </TableCell>
                    {canManage && (
                      <TableCell>
                        {c.status === "active" && (
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => updateStatus(c.id, "resolved")}><CheckCircle2 className="w-3 h-3 mr-1" />Résoudre</Button>
                            <Button size="sm" variant="ghost" onClick={() => updateStatus(c.id, "waived")}>Lever</Button>
                          </div>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Déclarer un conflit d'intérêts</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Membre concerné</Label>
              <Select value={form.member_id} onValueChange={(v) => setForm({ ...form, member_id: v })}>
                <SelectTrigger aria-label="Membre concerné"><SelectValue placeholder="Sélectionner un membre" /></SelectTrigger>
                <SelectContent>{(data?.members ?? []).map((m) => (<SelectItem key={m.id} value={m.id!}>{m.full_name}</SelectItem>))}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="conflict-subject">Objet du conflit</Label>
              <Input id="conflict-subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Ex. : intérêt financier dans la société XYZ" />
            </div>
            <div className="space-y-2">
              <Label>Résolution concernée</Label>
              <Select value={form.decision_id || "none"} onValueChange={(v) => setForm({ ...form, decision_id: v === "none" ? "" : v })}>
                <SelectTrigger aria-label="Résolution concernée"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Aucune</SelectItem>
                  {(data?.decisions ?? []).map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.numero_decision ?? "Résolution"} — {plain(d.texte).slice(0, 60)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="conflict-description">Description</Label>
              <Textarea id="conflict-description" className="min-h-[100px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Nature du conflit et mesures proposées (abstention, retrait des débats…)" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
            <Button onClick={handleCreate} disabled={!form.member_id || !form.subject.trim() || saving}>Déclarer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
