import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCompanyId } from "@/hooks/useCompanyId";
import { useCompanyBranding } from "@/hooks/useCompanyBranding";
import { usePermissions } from "@/hooks/usePermissions";
import { useAuth } from "@/lib/auth";
import { fetchCompanyDirectory } from "@/lib/companyDirectory";
import { fetchFiscalYearData } from "@/lib/annualRegister";
import { downloadBlob } from "@/lib/minuteExport";
import { exportTableToCSV } from "@/lib/exportUtils";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { BookLock, Download, Loader2, Lock, LockOpen, AlertTriangle, CheckCircle2 } from "lucide-react";
import { showSuccess, showError, showInfo } from "@/lib/toastHelpers";
import PageSkeleton from "@/components/PageSkeleton";

const day = (value: string) => new Date(value).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const plain = (html: string | null) => (html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

async function fetchYear(year: number, userId: string | undefined) {
  const [data, closureRes, directory, adminRes] = await Promise.all([
    fetchFiscalYearData(year),
    supabase.from("fiscal_year_closures").select("*").eq("year", year).maybeSingle(),
    fetchCompanyDirectory(),
    // Same test as the database rule: an organisation administrator may close a year too.
    userId ? supabase.rpc("has_role", { _user_id: userId, _role: "admin" }) : Promise.resolve({ data: false }),
  ]);
  if (closureRes.error) throw closureRes.error;
  const closure = closureRes.data;
  return { ...data, closure, isAdmin: adminRes.data === true, closedByName: closure ? directory.data.find((p) => p.id === closure.closed_by)?.full_name ?? null : null };
}

export default function FiscalYear() {
  const companyId = useCompanyId();
  const { displayName } = useCompanyBranding();
  const { hasPermission } = usePermissions();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const currentYear = new Date().getFullYear();
  const parsedYear = Number(params.get("annee"));
  const year = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= currentYear + 1 ? parsedYear : currentYear;
  const years = Array.from({ length: 8 }, (_, i) => currentYear - i);

  const queryKey = ["page-data", "fiscal-year", year] as const;
  const { data, isLoading, error } = useQuery({ queryKey, queryFn: () => fetchYear(year, user?.id) });
  const [confirm, setConfirm] = useState<"close" | "reopen" | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  if (isLoading) return <PageSkeleton />;

  const sessions = data?.sessions ?? [];
  const minutes = data?.minutes ?? [];
  const decisions = data?.decisions ?? [];
  const closure = data?.closure ?? null;
  const canClose = hasPermission("valider_pv") || data?.isAdmin === true;
  const validated = minutes.filter((m) => m.pv_status === "valide").length;
  const withoutValidatedMinutes = sessions.filter((s) => !minutes.some((m) => m.session_id === s.id && m.pv_status === "valide"));
  const drafts = sessions.filter((s) => s.status === "brouillon");
  const sessionOf = new Map(sessions.map((s) => [s.id, s]));

  const handleConfirm = async () => {
    setBusy(true);
    const { error: writeError } = confirm === "close"
      ? await supabase.from("fiscal_year_closures").insert([{ company_id: companyId, year, notes: notes.trim() || null }])
      : await supabase.from("fiscal_year_closures").delete().eq("year", year);
    setBusy(false);
    if (writeError) return showError(writeError, confirm === "close" ? "Impossible de clôturer l'exercice" : "Impossible de rouvrir l'exercice");
    showSuccess(confirm === "close" ? "fiscal_year_closed" : "fiscal_year_reopened");
    setConfirm(null);
    setNotes("");
    queryClient.invalidateQueries({ queryKey });
  };

  const handleRegister = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const { buildAnnualRegister } = await import("@/lib/annualRegister");
      const register = await buildAnnualRegister(year, displayName, data, closure?.closed_at);
      downloadBlob(register.blob, `Registre_${year}.pdf`);
      showInfo(
        "Registre annuel téléchargé",
        `${sessions.length} séance(s), ${decisions.length} résolution(s), ${register.minutesIncluded} procès-verbal(aux) validé(s)` +
          (register.minutesUnreadable ? ` — ${register.minutesUnreadable} PV n'a pas pu être inséré.` : "."),
      );
    } catch (exportError) {
      showError(exportError, "Impossible de préparer le registre annuel");
    }
    setExporting(false);
  };

  const handleCsv = () => exportTableToCSV(
    ["N°", "Résolution", "Séance", "Date de séance", "Texte", "Statut", "Pour", "Contre", "Abstention"],
    decisions.map((d, i) => {
      const session = sessionOf.get(d.session_id);
      return [String(i + 1), d.numero_decision ?? "", session?.title ?? "", session ? new Date(session.session_date).toLocaleDateString("fr-FR") : "",
        plain(d.texte), d.statut ?? "", String(d.vote_pour ?? 0), String(d.vote_contre ?? 0), String(d.vote_abstention ?? 0)];
    }),
    `resolutions-${year}.csv`,
  );

  const stats = [
    { label: "Séances", value: sessions.length },
    { label: "PV validés", value: `${validated} / ${sessions.length}` },
    { label: "Résolutions", value: decisions.length },
    { label: "Résolutions adoptées", value: decisions.filter((d) => /adopt/i.test(d.statut ?? "")).length },
  ];

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="page-title flex items-center gap-2"><BookLock />Clôture d'exercice</h1>
          <p>Bilan de l'année, registre annuel et verrouillage des séances</p>
        </div>
        <Select value={String(year)} onValueChange={(v) => setParams({ annee: v }, { replace: true })}>
          <SelectTrigger className="w-40" aria-label="Exercice"><SelectValue /></SelectTrigger>
          <SelectContent>{years.map((y) => (<SelectItem key={y} value={String(y)}>Exercice {y}</SelectItem>))}</SelectContent>
        </Select>
      </div>

      {error ? (
        <Card><CardContent className="py-8 text-center text-destructive">Les données de l'exercice n'ont pas pu être chargées. Rechargez la page.</CardContent></Card>
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                {closure ? <Lock className="w-5 h-5 mt-0.5 text-success" /> : <LockOpen className="w-5 h-5 mt-0.5 text-muted-foreground" />}
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-semibold">Exercice {year}</p>
                    <Badge variant={closure ? "success" : "neutral"}>{closure ? "Clôturé" : "Ouvert"}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    {closure
                      ? `Clôturé le ${day(closure.closed_at)}${data?.closedByName ? ` par ${data.closedByName}` : ""}. Les séances, ordres du jour, procès-verbaux et résolutions de ${year} ne peuvent plus être modifiés.`
                      : `Du 1er janvier au 31 décembre ${year}. La clôture verrouille les séances, ordres du jour, procès-verbaux et résolutions de l'année.`}
                  </p>
                  {closure?.notes && <p className="text-sm mt-2 whitespace-pre-line">{closure.notes}</p>}
                </div>
              </div>
              {canClose && (
                closure
                  ? <Button variant="outline" onClick={() => setConfirm("reopen")}><LockOpen className="w-4 h-4 mr-2" />Rouvrir l'exercice</Button>
                  : <Button onClick={() => setConfirm("close")}><Lock className="w-4 h-4 mr-2" />Clôturer l'exercice</Button>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {stats.map((stat) => (
              <Card key={stat.label}><CardContent>
                <p className="text-2xl font-bold tabular-nums">{stat.value}</p>
                <p className="text-xs text-muted-foreground">{stat.label}</p>
              </CardContent></Card>
            ))}
          </div>

          <Card>
            <CardContent className="space-y-3">
              <h2 className="font-semibold">Points à vérifier avant la clôture</h2>
              {sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucune séance sur cet exercice.</p>
              ) : withoutValidatedMinutes.length === 0 && drafts.length === 0 ? (
                <p className="text-sm flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-success" />Toutes les séances ont un procès-verbal validé.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {drafts.length > 0 && (
                    <li className="flex gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                      <span>{drafts.length} séance(s) encore en brouillon : {drafts.map((s) => s.title).join(" ; ")}</span></li>
                  )}
                  {withoutValidatedMinutes.length > 0 && (
                    <li className="flex gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                      <span>{withoutValidatedMinutes.length} séance(s) sans procès-verbal validé : {withoutValidatedMinutes.map((s) => s.title).join(" ; ")}</span></li>
                  )}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-semibold">Exports de l'exercice</h2>
                <p className="text-sm text-muted-foreground mt-1">Le registre annuel réunit la liste des séances, les résolutions numérotées et tous les procès-verbaux validés, pages numérotées.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleRegister} disabled={exporting || sessions.length === 0}>
                  {exporting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}Registre annuel (PDF)
                </Button>
                <Button variant="outline" onClick={handleCsv} disabled={decisions.length === 0}><Download className="w-4 h-4 mr-2" />Résolutions (CSV)</Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "close" ? `Clôturer l'exercice ${year} ?` : `Rouvrir l'exercice ${year} ?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "close"
                ? `Les séances, ordres du jour, procès-verbaux et résolutions de ${year} ne pourront plus être créés, modifiés ni supprimés.${withoutValidatedMinutes.length ? ` ${withoutValidatedMinutes.length} séance(s) n'ont pas encore de procès-verbal validé.` : ""}`
                : `Les séances, procès-verbaux et résolutions de ${year} redeviendront modifiables. La réouverture est inscrite au journal d'audit.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirm === "close" && (
            <div className="space-y-2">
              <Label htmlFor="closure-notes">Observations (facultatif)</Label>
              <Textarea id="closure-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex. : clôture approuvée en séance du Conseil" />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annuler</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); handleConfirm(); }}>{confirm === "close" ? "Clôturer" : "Rouvrir"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
