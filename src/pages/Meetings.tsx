import { useEffect, useState, useRef, useCallback } from "react";
import DOMPurify from "dompurify";
import { useCompanyBranding } from "@/hooks/useCompanyBranding";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import RichTextEditor from "@/components/RichTextEditor";
import CommentThread from "@/components/CommentThread";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Plus, Mic, MicOff, Upload, FileText, Download, Loader2, Volume2, BookOpen, Trash2, Eye, Wand2, Pause, Play, Square,
  ClipboardCheck, History, Edit, Save, FileDown, CheckCircle2, Brain, MessageSquare, Shield, Send, Sparkles, RefreshCw, AlertTriangle
} from "lucide-react";
import MinuteVersionHistory from "@/components/MinuteVersionHistory";
import EntityPermissionsDialog from "@/components/EntityPermissionsDialog";
import MeetingAIAnalysis from "@/components/MeetingAIAnalysis";
import { showSuccess, showError, showInfo } from "@/lib/toastHelpers";
import { useAuth } from "@/lib/auth";

import { usePermissions } from "@/hooks/usePermissions";
import { useIsDirectionMember } from "@/hooks/useIsDirectionMember";
import { useCompanyId } from "@/hooks/useCompanyId";
import { usePresidentOrganRestriction } from "@/hooks/usePresidentOrganRestriction";
import { useRealtimeTables } from "@/hooks/useRealtimeTable";
import { useRecording, formatDuration } from "@/contexts/RecordingContext";
import { clearPendingImport, readPendingImport, savePendingImport, type PendingAudioImport } from "@/lib/pendingAudioImport";
import { countTemplateImages, isTemplateHtml, templateOutline, withoutImages } from "../../supabase/functions/_shared/templateStructure";
import { escapeHtml, isFormattedMinute, minuteToPlainText, parseMinuteHtml } from "@/lib/minuteDocument";
import { buildMinuteFile, downloadBlob, minuteFileName } from "@/lib/minuteExport";
import { applyOptimization, chunkSegments, dialogueFromSegments, type BatchResult } from "@/lib/transcriptOptimize";

// PV status helpers
const pvStatusLabels: Record<string, string> = {
  brouillon: "Brouillon",
  en_attente_validation: "En attente de validation",
  valide: "Validé",
};
const pvStatusColors: Record<string, string> = {
  brouillon: "bg-muted text-muted-foreground",
  en_attente_validation: "bg-warning/15 text-warning",
  valide: "bg-primary/10 text-primary",
};
type PvStatus = "brouillon" | "en_attente_validation" | "valide";

export default function Meetings() {
  
  const { user } = useAuth();
  const companyId = useCompanyId();
  const { hasPermission, roleName } = usePermissions();
  const isDirectionMember = useIsDirectionMember();
  const { isPresident, isReadOnlyForOrgan } = usePresidentOrganRestriction();
  const isSecretariat = roleName === "Secrétariat juridique";
  const isReadOnly = !hasPermission("valider_pv") && !hasPermission("modifier_session") && !hasPermission("creer_session");
  const [templates, setTemplates] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [minutes, setMinutes] = useState<any[]>([]);
  const [exportingFormat, setExportingFormat] = useState<"pdf" | "docx" | null>(null);
  const [members, setMembers] = useState<{ id: string; full_name: string }[]>([]);
  const [activeTab, setActiveTab] = useState("pv");
  const [permEntityId, setPermEntityId] = useState<string | null>(null);
  const [permEntityName, setPermEntityName] = useState("");

  const { branding } = useCompanyBranding();

  // Global recording session (survives navigation)
  const recording = useRecording();
  const isLiveMode = recording.status === "recording";
  const isPaused = recording.status === "paused";
  const liveTranscript = recording.transcript;
  const partialText = recording.partialText;

  // Upload mode
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSessionId, setNewSessionId] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [pvMode, setPvMode] = useState<"professionnel" | "simplifie">("professionnel");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadTranscribing, setUploadTranscribing] = useState(false);
  // Size in Mo of the recording being sent; null when no upload is running.
  const [uploadingSize, setUploadingSize] = useState<number | null>(null);
  // A stored recording whose minutes were never produced (page closed, app switched).
  const [resumable, setResumable] = useState<PendingAudioImport | null>(null);
  const [transcriptionLang, setTranscriptionLang] = useState("fra");

  // Processing states
  const [generating, setGenerating] = useState(false);
  const [ttsLoading, setTtsLoading] = useState(false);

  // AI PV preview editor (before saving)
  const [pendingPV, setPendingPV] = useState<{ content: string; sessionId: string; title: string; templateId?: string } | null>(null);
  const [pendingSegments, setPendingSegments] = useState<{ speaker: string; timecode: string; text: string }[]>([]);
  const [showTranscript, setShowTranscript] = useState(false);
  const [optimizing, setOptimizing] = useState<{ done: number; total: number } | null>(null);
  const [transcriptOptimized, setTranscriptOptimized] = useState(false);
  const [pendingPVContent, setPendingPVContent] = useState("");

  // PV creation dialog (manual)
  const [pvOpen, setPvOpen] = useState(false);
  const [pvForm, setPvForm] = useState<{ session_id: string; content: string }>({ session_id: "", content: "" });

  // PV detail/edit view
  const [viewMinute, setViewMinute] = useState<any | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [isEditing, setIsEditing] = useState(false);

  // TTS
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // Template upload
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [parsingTemplate, setParsingTemplate] = useState(false);
  const [reparsingId, setReparsingId] = useState<string | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<any | null>(null);
  // How the generated minutes compare with the selected template's section titles.
  const [templateCheck, setTemplateCheck] = useState<{ name: string; sections: number; missing: string[]; images: number; missingImages: number } | null>(null);
  // Only a template whose document was read can be followed exactly.
  const readyTemplates = templates.filter((t) => isTemplateHtml(t.extracted_content));

  // Version history
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [versionHistoryMinuteId, setVersionHistoryMinuteId] = useState<string>("");
  const [versionHistoryContent, setVersionHistoryContent] = useState<string | null>(null);


  const fetchAll = useCallback(async () => {
    const [tplRes, sessRes, minRes, memRes] = await Promise.all([
      supabase.from("meeting_templates").select("*").order("created_at", { ascending: false }),
      supabase.from("sessions").select("id, title, organs(type)").order("session_date", { ascending: false }),
      supabase.from("minutes").select("*, sessions(title, organs(type))").order("created_at", { ascending: false }),
      supabase.from("members_directory").select("id, full_name").eq("is_active", true).order("full_name"),
    ]);
    
    // Filter for "Membre de la Direction": only comite_audit data
    if (isDirectionMember) {
      const auditSessions = (sessRes.data ?? []).filter((s: any) => s.organs?.type === "comite_audit");
      const auditMinutes = (minRes.data ?? []).filter((m: any) => m.sessions?.organs?.type === "comite_audit");
      setTemplates(tplRes.data ?? []);
      setSessions(auditSessions);
      setMinutes(auditMinutes);
    } else {
      setTemplates(tplRes.data ?? []);
      setSessions(sessRes.data ?? []);
      setMinutes(minRes.data ?? []);
    }
    setMembers(memRes.data ?? []);
  }, [isDirectionMember]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // An import interrupted earlier on this device can be resumed.
  useEffect(() => { setResumable(readPendingImport(companyId)); }, [companyId]);

  // Realtime: instantly reflect PV creation, edits, validations and publications
  useRealtimeTables(["minutes", "sessions", "meeting_ai_analysis"], fetchAll);

  // ========== REALTIME RECORDING ==========
  const startLiveTranscription = async () => {
    await recording.start({
      title: newTitle || `Réunion du ${new Date().toLocaleDateString("fr-FR")}`,
      sessionId: newSessionId || undefined,
      templateId: selectedTemplateId || undefined,
      mode: pvMode,
      language: transcriptionLang === "eng" ? "en" : "fr",
    });
  };

  const stopLiveTranscription = async () => {
    await recording.stop();
  };

  const resetForm = () => {
    setUploadedFile(null);
    setNewTitle("");
    setNewSessionId("");
    setSelectedTemplateId("");
    recording.reset();
  };

  // ========== GENERATE PV → SHOW IN EDITOR ==========
  const generateAndPreview = async (
    transcription: string,
    title: string,
    sessionId: string,
    segments: { speaker: string; timecode: string; text: string }[] = [],
    templateId: string = selectedTemplateId,
    optimized = false,
    mode: "professionnel" | "simplifie" = pvMode,
  ) => {
    setGenerating(true);
    try {
      const tpl = templateId ? templates.find((t) => t.id === templateId) : null;
      const usableTemplate = tpl && isTemplateHtml(tpl.extracted_content) ? tpl : null;
      if (tpl && !usableTemplate) {
        showInfo("Modèle non appliqué", `« ${tpl.name} » doit être réanalysé dans « Modèles de PV ». Le PV est rédigé sans modèle.`);
      }
      const { data: pvData, error: pvError } = await supabase.functions.invoke("generate-pv", {
        body: {
          transcription,
          meetingTitle: title || `Réunion du ${new Date().toLocaleDateString("fr-FR")}`,
          meetingDate: new Date().toLocaleDateString("fr-FR"),
          templateId: usableTemplate?.id,
          mode,
          sessionId: sessionId || undefined,
          orgName: branding.platform_name || branding.nom,
          orgLogoUrl: branding.logo_url,
          orgColor: branding.couleur_principale,
        },
      });
      if (pvError) {
        const details = await (pvError as any).context?.json?.().catch(() => null);
        throw new Error(details?.error || pvError.message);
      }
      const generatedPV = pvData?.pv || "";
      setTemplateCheck(usableTemplate && pvData?.templateCheck
        ? {
            name: usableTemplate.name, sections: pvData.templateCheck.sections ?? 0, missing: pvData.templateCheck.missing ?? [],
            images: pvData.templateCheck.images ?? 0, missingImages: pvData.templateCheck.missingImages ?? 0,
          }
        : null);
      // Show in editor for review
      setPendingPV({ content: generatedPV, sessionId, title, templateId });
      setPendingPVContent(generatedPV);
      setPendingSegments(segments);
      setTranscriptOptimized(optimized);
      setShowTranscript(false);
      showSuccess("pv_generated");
      return true;
    } catch (e: any) {
      showError(e, "Impossible de générer le procès-verbal");
      return false;
    } finally {
      setGenerating(false);
    }
  };

  // ========== HIGH-FIDELITY CORRECTION OF THE DETAILED TRANSCRIPT ==========
  const optimizeTranscript = async () => {
    if (!pendingPV || pendingSegments.length === 0 || optimizing) return;
    const batches = chunkSegments(pendingSegments);
    setOptimizing({ done: 0, total: batches.length });
    try {
      const results: BatchResult[] = [];
      let next = 0;
      const worker = async () => {
        while (next < batches.length) {
          const batch = batches[next++];
          const { data, error } = await supabase.functions.invoke("optimize-transcript", {
            body: {
              segments: batch,
              sessionId: pendingPV.sessionId || null,
              orgName: branding.platform_name || branding.nom || null,
            },
          });
          if (error) {
            const details = await (error as any).context?.json?.().catch(() => null);
            throw new Error(details?.error || "L'optimisation de la transcription a échoué");
          }
          results.push(data as BatchResult);
          setOptimizing((state) => (state ? { ...state, done: state.done + 1 } : state));
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, batches.length) }, worker));
      const corrected = results.reduce((total, r: any) => total + (r.corrected ?? 0), 0);
      setPendingSegments(applyOptimization(pendingSegments, results));
      setTranscriptOptimized(true);
      setShowTranscript(true);
      showInfo(
        "Transcription optimisée",
        corrected > 0 ? `${corrected} prise${corrected > 1 ? "s" : ""} de parole corrigée${corrected > 1 ? "s" : ""}.` : "Aucune correction n'était nécessaire.",
      );
    } catch (e: any) {
      showError(e, "Impossible d'optimiser la transcription");
    } finally {
      setOptimizing(null);
    }
  };

  const regeneratePVFromTranscript = async () => {
    if (!pendingPV || pendingSegments.length === 0) return;
    if (!window.confirm("Le procès-verbal affiché sera remplacé par une nouvelle version rédigée à partir de la transcription optimisée. Continuer ?")) return;
    await generateAndPreview(
      dialogueFromSegments(pendingSegments),
      pendingPV.title,
      pendingPV.sessionId,
      pendingSegments,
      pendingPV.templateId || "",
      true,
    );
  };

  // Generate from live transcription
  const generatePVFromLive = async () => {
    let finalTranscript = recording.transcript;
    let finalMeta = recording.meta;
    if (recording.status !== "idle") {
      const result = await recording.stop();
      finalTranscript = result.transcript;
      finalMeta = result.meta || finalMeta;
    }
    if (!finalTranscript) {
      showError("Aucune transcription disponible");
      return;
    }
    await generateAndPreview(
      finalTranscript,
      finalMeta?.title || newTitle,
      finalMeta?.sessionId || newSessionId,
    );
    recording.reset();
    resetForm();
  };

  // Generate from uploaded file
  const createWithUploadedFile = async () => {
    if (!uploadedFile || !newTitle) {
      showError("Le titre et le fichier audio sont requis.");
      return;
    }
    if (!companyId) {
      showError("Votre organisation n'est pas encore chargée. Réessayez dans un instant.");
      return;
    }
    setCreateOpen(false);

    const safeTitle = newTitle.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "reunion";
    const extension = (uploadedFile.name.split(".").pop() || "mp3").replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "mp3";
    const job: PendingAudioImport = {
      path: `${companyId}/${Date.now()}_${safeTitle}.${extension}`,
      title: newTitle,
      sessionId: newSessionId,
      templateId: selectedTemplateId,
      language: transcriptionLang,
      mode: pvMode,
      savedAt: Date.now(),
    };

    // Sending a long recording from a phone can take minutes: say so at once.
    setUploadingSize(Math.max(1, Math.round(uploadedFile.size / (1024 * 1024))));
    const release = await keepScreenAwake();
    try {
      const { error: uploadError } = await supabase.storage.from("meeting-audio").upload(job.path, uploadedFile);
      if (uploadError) {
        showError(uploadError, "Impossible de téléverser le fichier audio");
        return;
      }
      // From here the file is safe: an interruption can be resumed without sending it again.
      savePendingImport(job);
      setUploadingSize(null);
      await transcribeStoredAudio(job);
    } finally {
      setUploadingSize(null);
      release();
      resetForm();
    }
  };

  // The phone must not fall asleep in the middle of a long import.
  const keepScreenAwake = async (): Promise<() => void> => {
    try {
      const lock = await (navigator as any).wakeLock?.request?.("screen");
      return () => { lock?.release?.().catch(() => {}); };
    } catch {
      return () => {};
    }
  };

  // Transcribes a recording already stored, then drafts the minutes.
  const transcribeStoredAudio = async (job: PendingAudioImport) => {
    setResumable(null);
    showInfo("Transcription en cours…");
    setUploadTranscribing(true);
    try {
      const { data: { session: _authSession } } = await supabase.auth.getSession();
      const _accessToken = _authSession?.access_token;
      if (!_accessToken) { throw new Error("Vous devez être connecté."); }
      const tRes = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/transcribe-audio`,
        {
          method: "POST",
          headers: {
            apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
            Authorization: `Bearer ${_accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ path: job.path, language_code: job.language, session_id: job.sessionId || null }),
        }
      );
      if (!tRes.ok) {
        const err = await tRes.json().catch(() => ({}));
        // The stored file is gone or out of reach: nothing left to resume.
        if (tRes.status === 403 || tRes.status === 404) clearPendingImport();
        throw new Error(typeof err.error === "string" ? err.error : "La transcription a échoué");
      }
      const transcriptionData = await tRes.json();
      // Speaker-by-speaker text for the minutes; plain text when no voice could be separated.
      const transcriptionText = transcriptionData.dialogue || transcriptionData.text || "";
      if (!transcriptionText.trim()) {
        clearPendingImport();
        throw new Error("Aucune parole n'a été détectée dans ce fichier.");
      }
      setUploadTranscribing(false);
      showInfo("Transcription terminée", "Génération du PV en cours…");
      const drafted = await generateAndPreview(transcriptionText, job.title, job.sessionId, transcriptionData.segments ?? [], job.templateId, false, job.mode);
      if (drafted) clearPendingImport();
    } catch (e: any) {
      showError(e, "Impossible de transcrire le fichier audio");
    } finally {
      setUploadTranscribing(false);
      // Still stored after a failure: offer to try again.
      setResumable(readPendingImport(companyId));
    }
  };

  // ========== SAVE PENDING PV AS OFFICIAL MINUTE ==========
  const savePendingPV = async () => {
    if (!pendingPV) return;
    const sessionId = pendingPV.sessionId;
    if (!sessionId) {
      showError("Veuillez associer une session au procès-verbal.");
      return;
    }
    const { data, error } = await supabase.from("minutes").insert({
      session_id: sessionId,
      content: pendingPVContent,
      pv_status: "brouillon" as PvStatus,
    }).select().single();
    if (error) {
      showError(error, "Impossible d'enregistrer le procès-verbal");
      return;
    }
    if (data) {
      await supabase.from("minute_versions").insert({
        minute_id: data.id,
        version_number: 1,
        content: pendingPVContent,
        summary: "Génération initiale par IA",
        modified_by: user?.id,
      });
    }
    showSuccess("pv_updated");
    setPendingPV(null);
    setPendingPVContent("");
    fetchAll();
  };

  // ========== MANUAL PV CREATION ==========
  const createPV = async () => {
    const { data, error } = await supabase.from("minutes").insert([{ ...pvForm, pv_status: "brouillon" }]).select().single();
    if (error) {
      showError(error, "Impossible de créer le procès-verbal");
      return;
    }
    if (data) {
      await supabase.from("minute_versions").insert({
        minute_id: data.id,
        version_number: 1,
        content: pvForm.content,
        summary: "Création initiale",
        modified_by: user?.id,
      });
    }
    showSuccess("pv_created");
    setPvOpen(false);
    setPvForm({ session_id: "", content: "" });
    fetchAll();
  };

  // ========== UPDATE MINUTE CONTENT ==========
  const saveMinuteEdit = async () => {
    if (!viewMinute) return;
    if (viewMinute.pv_status !== "brouillon") { showError(null, "Ce PV est validé et ne peut plus être modifié"); return; }
    // Get next version number
    const { data: versions } = await supabase
      .from("minute_versions")
      .select("version_number")
      .eq("minute_id", viewMinute.id)
      .order("version_number", { ascending: false })
      .limit(1);
    const nextVersion = ((versions?.[0] as any)?.version_number ?? 0) + 1;

    const { error } = await supabase.from("minutes").update({ content: editingContent }).eq("id", viewMinute.id);
    if (error) {
      showError(error, "Impossible de sauvegarder les modifications du PV");
      return;
    }
    await supabase.from("minute_versions").insert({
      minute_id: viewMinute.id,
      version_number: nextVersion,
      content: editingContent,
      summary: "Modification manuelle",
      modified_by: user?.id,
    });
    showSuccess("saved");
    setViewMinute({ ...viewMinute, content: editingContent });
    setIsEditing(false);
    fetchAll();
  };


  const handleSendForValidation = async (id: string) => {
    const { error } = await supabase.from("minutes").update({ pv_status: "en_attente_validation" }).eq("id", id);
    if (error) showError(error, "Impossible d'envoyer le PV pour validation");
    else {
      showSuccess("pv_status_updated");
      fetchAll();
      setViewMinute((current: any) => current?.id === id ? { ...current, pv_status: "en_attente_validation" } : current);
    }
  };

  const handleValidateMinute = async (id: string) => {
    const { error } = await supabase.from("minutes").update({ pv_status: "valide", validated_at: new Date().toISOString() }).eq("id", id);
    if (error) showError(error, "Impossible de valider le PV");
    else {
      showSuccess("pv_status_updated");
      fetchAll();
      setViewMinute((current: any) => current?.id === id ? { ...current, pv_status: "valide", validated_at: new Date().toISOString() } : current);
    }
  };

  const handlePublishMinute = async (id: string) => {
    const { error } = await supabase.rpc("publish_minute", { _minute_id: id });
    if (error) showError(error, "Impossible de publier le PV");
    else {
      showSuccess("pv_status_updated");
      fetchAll();
      setViewMinute((current: any) => current?.id === id ? { ...current, is_published: true } : current);
    }
  };

  const openMinute = (minute: any, startEditing = false) => {
    setViewMinute(minute);
    setEditingContent(minute.content || "");
    setIsEditing(startEditing);
  };

  const closeRealtimeEditing = () => {
    setViewMinute((current: any) => current ? { ...current, content: editingContent } : current);
    setIsEditing(false);
    fetchAll();
  };

  const deleteMinute = async (id: string) => {
    await supabase.from("minute_versions").delete().eq("minute_id", id);
    await supabase.from("minutes").delete().eq("id", id);
    showSuccess("deleted");
    fetchAll();
  };

  // ========== EXPORTS ==========
  // PDF and Word are drawn from the minutes exactly as shown: nothing is added above a formatted document.
  const exportableContent = (minute: any) => {
    const content = minute.content || "";
    if (isFormattedMinute(content)) return content;
    const title = minute.sessions?.title || "Procès-verbal";
    const lines = content.replace(/\r/g, "").split("\n").map((l: string) => `<p>${escapeHtml(l)}</p>`).join("");
    return `<h1>${escapeHtml(title)}</h1><p>Date : ${new Date(minute.created_at).toLocaleDateString("fr-FR")}</p><hr>${lines}`;
  };

  const exportFile = async (minute: any, format: "pdf" | "docx") => {
    if (exportingFormat) return;
    setExportingFormat(format);
    try {
      const { blob, missingImages } = await buildMinuteFile(exportableContent(minute), format);
      downloadBlob(blob, minuteFileName(minute.sessions?.title || "Procès-verbal", format));
      if (missingImages > 0) {
        showInfo("Export incomplet", missingImages === 1 ? "Une image n'a pas pu être reprise dans le fichier." : `${missingImages} images n'ont pas pu être reprises dans le fichier.`);
      }
    } catch (error) {
      showError(error, "L'export du PV a échoué.");
    } finally {
      setExportingFormat(null);
    }
  };
  const exportPDF = (minute: any) => exportFile(minute, "pdf");
  const exportDOCX = (minute: any) => exportFile(minute, "docx");

  const exportTXT = (minute: any) => {
    const text = minuteToPlainText(parseMinuteHtml(minute.content || ""));
    downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), minuteFileName(minute.sessions?.title || "Procès-verbal", "txt"));
  };

  // ========== TTS ==========
  const playTTS = async (text: string) => {
    setTtsLoading(true);
    try {
      const truncatedText = text.substring(0, 5000);
      const { data: { session: _authSession } } = await supabase.auth.getSession();
      const _accessToken = _authSession?.access_token;
      if (!_accessToken) { throw new Error("Vous devez être connecté."); }
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/tts-pv`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
            Authorization: `Bearer ${_accessToken}`,
          },
          body: JSON.stringify({ text: truncatedText }),
        }
      );
      if (!response.ok) throw new Error("TTS failed");
      const audioBlob = await response.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      setTtsAudioUrl(audioUrl);
      const audio = new Audio(audioUrl);
      audioPlayerRef.current = audio;
      await audio.play();
    } catch (e: any) {
      showError(e, "Impossible de lire le procès-verbal (synthèse vocale)");
    } finally {
      setTtsLoading(false);
    }
  };

  // ========== TEMPLATE CRUD ==========
  const uploadTemplate = async () => {
    if (!templateFile || !templateName) return;
    setParsingTemplate(true);
    try {
      const sanitizedName = templateFile.name
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `${companyId}/${Date.now()}_${sanitizedName}`;
      const { error: upErr } = await supabase.storage.from("pv-templates").upload(filePath, templateFile);
      if (upErr) throw new Error(upErr.message);
      const { data: tpl, error: insErr } = await supabase
        .from("meeting_templates")
        .insert({ name: templateName, file_path: filePath, created_by: user?.id })
        .select()
        .single();
      if (insErr || !tpl) throw new Error(insErr?.message);
      try {
        const read = await analyseTemplate(tpl.id);
        showInfo("Modèle importé", `${read.sections} rubrique${read.sections > 1 ? "s" : ""} repérée${read.sections > 1 ? "s" : ""}. ${imagesNote(read)}Le PV suivra ce modèle à l'identique.`);
      } catch (parseError) {
        // An unreadable file is not kept: it could never be followed.
        await supabase.from("meeting_templates").delete().eq("id", tpl.id);
        await supabase.storage.from("pv-templates").remove([filePath]);
        throw parseError;
      }
      setTemplateOpen(false);
      setTemplateName("");
      setTemplateFile(null);
      fetchAll();
    } catch (e: any) {
      showError(e, "Impossible d'importer le modèle");
    } finally {
      setParsingTemplate(false);
    }
  };

  // What was done with the pictures of the file, in the owner's words.
  const imagesNote = ({ images, skippedImages }: { images: number; skippedImages: number }) =>
    (images > 0 ? `${images} image${images > 1 ? "s" : ""} reprise${images > 1 ? "s" : ""}. ` : "") +
    (skippedImages > 0 ? `${skippedImages} image${skippedImages > 1 ? "s" : ""} non reprise${skippedImages > 1 ? "s" : ""} (trop lourde${skippedImages > 1 ? "s" : ""} ou format non affichable) : compressez-la dans Word puis réimportez. ` : "");

  // Reads the stored file again and returns what was found in it: section titles and pictures.
  const analyseTemplate = async (id: string) => {
    const { data, error } = await supabase.functions.invoke("parse-template", { body: { templateId: id } });
    if (error) {
      const details = await (error as any).context?.json?.().catch(() => null);
      throw new Error(details?.error || "Le modèle n'a pas pu être analysé.");
    }
    return {
      sections: Array.isArray(data?.sections) ? data.sections.length : 0,
      images: Number(data?.images) || 0,
      skippedImages: Number(data?.skippedImages) || 0,
    };
  };

  const reanalyseTemplate = async (id: string) => {
    setReparsingId(id);
    try {
      const read = await analyseTemplate(id);
      showInfo("Modèle réanalysé", `${imagesNote(read)}Le PV suivra ce modèle à l'identique.`);
      fetchAll();
    } catch (e: any) {
      showError(e, "Impossible de réanalyser le modèle");
    } finally {
      setReparsingId(null);
    }
  };

  const deleteTemplate = async (id: string, filePath: string, name: string) => {
    if (!window.confirm(`Supprimer le modèle « ${name} » ?`)) return;
    await supabase.storage.from("pv-templates").remove([filePath]);
    await supabase.from("meeting_templates").delete().eq("id", id);
    showSuccess("deleted");
    fetchAll();
  };

  // ========== PENDING PV EDITOR (AI preview before save) ==========
  if (pendingPV) {
    return (
      <div className="p-6 lg:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <Button variant="ghost" onClick={() => { setPendingPV(null); setPendingPVContent(""); }} className="mb-2">
              ← Annuler
            </Button>
            <h1 className="page-title">Révision du procès-verbal généré</h1>
            <p className="text-muted-foreground">
              Relisez et modifiez le contenu avant de l'enregistrer comme PV officiel.
            </p>
          </div>
        </div>

        {!pendingPV.sessionId && (
          <Card className="border-warning/30 bg-warning/10">
            <CardContent className="p-4">
              <Label className="mb-2 block">Session associée *</Label>
              <Select value={pendingPV.sessionId} onValueChange={(v) => setPendingPV({ ...pendingPV, sessionId: v })}>
                <SelectTrigger className="w-full max-w-sm"><SelectValue placeholder="Sélectionnez une session" /></SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => <SelectItem key={s.id} value={s.id}>{s.title} {s.organs?.type === "comite_audit" ? "(Comité d'Audit)" : "(CA)"}</SelectItem>)}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>
        )}

        {templateCheck && (
          <Card className={templateCheck.missing.length || templateCheck.missingImages ? "border-warning/30 bg-warning/10" : "border-success/30 bg-success/10"}>
            <CardContent className="p-4 flex items-start gap-3 text-sm">
              {templateCheck.missing.length || templateCheck.missingImages
                ? <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                : <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-success" />}
              <div className="space-y-1">
                <p className="font-medium">Modèle suivi : {templateCheck.name}</p>
                {templateCheck.missing.length === 0 ? (
                  <p className="text-muted-foreground">
                    Les {templateCheck.sections} rubriques du modèle figurent dans le PV, dans la présentation du modèle.
                  </p>
                ) : (
                  <>
                    <p className="text-muted-foreground">
                      {templateCheck.missing.length} rubrique{templateCheck.missing.length > 1 ? "s" : ""} du modèle sur {templateCheck.sections} n'apparai{templateCheck.missing.length > 1 ? "ssent" : "t"} pas mot pour mot. C'est normal pour les points propres à une ancienne réunion ; sinon, ajoutez-les avant d'enregistrer.
                    </p>
                    <ul className="list-disc pl-5">
                      {templateCheck.missing.slice(0, 8).map((title) => <li key={title}>{title}</li>)}
                    </ul>
                  </>
                )}
                {templateCheck.images > 0 && (
                  <p className="text-muted-foreground">
                    {templateCheck.missingImages === 0
                      ? `${templateCheck.images > 1 ? `Les ${templateCheck.images} images` : "L'image"} du modèle ${templateCheck.images > 1 ? "sont reprises" : "est reprise"} à ${templateCheck.images > 1 ? "leur" : "sa"} place.`
                      : `${templateCheck.missingImages} image${templateCheck.missingImages > 1 ? "s" : ""} du modèle sur ${templateCheck.images} n'${templateCheck.missingImages > 1 ? "ont" : "a"} pas pu être replacée${templateCheck.missingImages > 1 ? "s" : ""}. Ajoutez-${templateCheck.missingImages > 1 ? "les" : "la"} avec le bouton image de l'éditeur, ou relancez la rédaction.`}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Edit className="w-4 h-4" />
                Éditeur de procès-verbal
              </CardTitle>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => { setPendingPV(null); setPendingPVContent(""); }}>
                  Annuler
                </Button>
                <Button onClick={savePendingPV} disabled={!pendingPV.sessionId}>
                  <Save className="w-4 h-4 mr-2" />
                  Enregistrer le procès-verbal
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <RichTextEditor content={pendingPVContent} onChange={setPendingPVContent} minHeight="500px" />
          </CardContent>
        </Card>

        {pendingSegments.length > 0 && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Mic className="w-4 h-4" />
                  Transcription détaillée
                  <Badge variant="neutral">{new Set(pendingSegments.map((s) => s.speaker)).size} voix</Badge>
                  {transcriptOptimized && <Badge variant="success">Optimisée</Badge>}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  {transcriptOptimized && (
                    <Button variant="outline" size="sm" onClick={regeneratePVFromTranscript} disabled={generating || !!optimizing}>
                      {generating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                      Régénérer le PV
                    </Button>
                  )}
                  <Button size="sm" onClick={optimizeTranscript} disabled={!!optimizing || generating}>
                    {optimizing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
                    {optimizing
                      ? `Optimisation… ${optimizing.done}/${optimizing.total}`
                      : transcriptOptimized ? "Optimiser à nouveau" : "Optimiser la transcription"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setShowTranscript((v) => !v)}>
                    {showTranscript ? "Masquer" : "Afficher"}
                  </Button>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                L'optimisation corrige les noms, sigles et mots mal reconnus sans modifier ce qui a été dit, et nomme les voix clairement identifiées.
              </p>
            </CardHeader>
            {showTranscript && (
              <CardContent>
                <ScrollArea className="h-[360px] rounded-md border bg-muted/30">
                  <ol className="divide-y">
                    {pendingSegments.map((s, i) => (
                      <li key={i} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:gap-3">
                        <span className="shrink-0 whitespace-nowrap font-medium sm:w-44">
                          <span className="mr-2 tabular-nums text-muted-foreground">{s.timecode}</span>
                          {s.speaker}
                        </span>
                        <span className="min-w-0">{s.text}</span>
                      </li>
                    ))}
                  </ol>
                </ScrollArea>
              </CardContent>
            )}
          </Card>
        )}

        {/* AI Analysis in preview - only if session is set */}
        {pendingPV.sessionId && pendingPVContent && (
          <MeetingAIAnalysis
            minuteId="preview"
            sessionId={pendingPV.sessionId}
            pvContent={pendingPVContent}
            members={members}
            onDecisionCreated={() => fetchAll()}
            onActionCreated={() => fetchAll()}
          />
        )}
      </div>
    );
  }

  // Fetch signatures when viewing a minute

  // ========== MINUTE DETAIL VIEW ==========
  if (viewMinute) {
    return (
      <div className="p-6 lg:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <Button variant="ghost" onClick={() => { setViewMinute(null); setTtsAudioUrl(null); setIsEditing(false); }} className="mb-2">
              ← Retour
            </Button>
            <h1 className="page-title">{viewMinute.sessions?.title || "Procès-verbal"}</h1>
            <div className="flex items-center gap-2 mt-1">
              <Badge className={pvStatusColors[viewMinute.pv_status] ?? "bg-muted text-muted-foreground"}>
                {pvStatusLabels[viewMinute.pv_status] ?? viewMinute.pv_status}
              </Badge>
              <span className="text-sm text-muted-foreground">
                {new Date(viewMinute.created_at).toLocaleDateString("fr-FR")}
              </span>
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            {/* Secretariat: edit brouillon */}
            {!isEditing && isSecretariat && viewMinute.pv_status === "brouillon" && (
              <Button variant="outline" onClick={() => { setIsEditing(true); setEditingContent(viewMinute.content || ""); }}>
                <Edit className="w-4 h-4 mr-2" />Éditer
              </Button>
            )}
            {isEditing && (
              <>
                <Button onClick={saveMinuteEdit}><Save className="w-4 h-4 mr-2" />Sauvegarder</Button>
                <Button variant="outline" onClick={closeRealtimeEditing}>Fermer l'édition</Button>
              </>
            )}
            {/* Secretariat: send for validation */}
            {isSecretariat && viewMinute.pv_status === "brouillon" && (
              <Button variant="outline" onClick={() => handleSendForValidation(viewMinute.id)} className="gap-1 text-warning border-warning/30 hover:bg-warning/10">
                <Send className="w-3.5 h-3.5 mr-1" />Envoyer pour validation
              </Button>
            )}
            {/* President: validate */}
            {isPresident && viewMinute.pv_status === "en_attente_validation" && (
              <Button variant="outline" onClick={() => handleValidateMinute(viewMinute.id)} className="gap-1 text-primary border-primary/30 hover:bg-primary/10">
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Valider
              </Button>
            )}
            {/* Secretariat: publish */}
            {isSecretariat && viewMinute.pv_status === "valide" && !viewMinute.is_published && (
              <Button variant="outline" onClick={() => handlePublishMinute(viewMinute.id)} className="gap-1 text-success border-success/30 hover:bg-success/10">
                <Send className="w-3.5 h-3.5 mr-1" />Publier
              </Button>
            )}
            <Button variant="outline" disabled={!!exportingFormat} onClick={() => exportPDF(viewMinute)}>{exportingFormat === "pdf" ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}PDF</Button>
            <Button variant="outline" disabled={!!exportingFormat} onClick={() => exportDOCX(viewMinute)}>{exportingFormat === "docx" ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileDown className="w-4 h-4 mr-2" />}Word</Button>
            <Button variant="outline" onClick={() => exportTXT(viewMinute)}><FileText className="w-4 h-4 mr-2" />TXT</Button>
            <Button
              variant="outline"
              onClick={() => playTTS(withoutImages(viewMinute.content || ""))}
              disabled={ttsLoading || !viewMinute.content}
            >
              {ttsLoading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Volume2 className="w-4 h-4 mr-2" />}
              Écouter
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setVersionHistoryMinuteId(viewMinute.id);
                setVersionHistoryContent(viewMinute.content);
                setVersionHistoryOpen(true);
              }}
            >
              <History className="w-4 h-4 mr-2" />Versions
            </Button>
          </div>
        </div>

        {ttsAudioUrl && (
          <Card>
            <CardContent className="p-4">
              <audio controls src={ttsAudioUrl} className="w-full" />
            </CardContent>
          </Card>
        )}

        {isEditing && (
          <Card className="border-primary/20 bg-primary/5">
            <CardContent className="p-4 text-sm text-muted-foreground">
              Collaboration en direct active — présence, synchronisation et sauvegarde automatique sont activées.
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="p-6">
            {isEditing ? (
              <RichTextEditor
                content={editingContent}
                onChange={setEditingContent}
                minHeight="500px"
                placeholder="Modifiez le procès-verbal..."
              />
            ) : (
              <ScrollArea className="h-[500px]">
                <div className="text-sm prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(viewMinute.content || "<p>Contenu vide</p>", {
                  ALLOWED_TAGS: ['p','br','strong','em','u','h1','h2','h3','h4','ul','ol','li','blockquote','a','table','thead','tbody','tr','th','td','img','figure','span','div','sub','sup','s','hr'],
                  ALLOWED_ATTR: ['href','class','style','src','alt','width','height','target','rel','colspan','rowspan','data-type']
                }) }} />
              </ScrollArea>
            )}
          </CardContent>
        </Card>

        {/* AI Analysis */}
        {viewMinute.session_id && viewMinute.content && (
          <MeetingAIAnalysis
            minuteId={viewMinute.id}
            sessionId={viewMinute.session_id}
            pvContent={viewMinute.content}
            members={members}
            onDecisionCreated={() => fetchAll()}
            onActionCreated={() => fetchAll()}
          />
        )}

        <CommentThread entityType="minute" entityId={viewMinute.id} />


        <MinuteVersionHistory
          minuteId={versionHistoryMinuteId}
          currentContent={versionHistoryContent}
          open={versionHistoryOpen}
          onOpenChange={setVersionHistoryOpen}
          onRestore={async (content) => {
            const { data: currentVersions } = await supabase
              .from("minute_versions")
              .select("version_number")
              .eq("minute_id", versionHistoryMinuteId)
              .order("version_number", { ascending: false })
              .limit(1);
            const nextVersion = ((currentVersions?.[0] as any)?.version_number ?? 0) + 1;
            await supabase.from("minutes").update({ content }).eq("id", versionHistoryMinuteId);
            await supabase.from("minute_versions").insert({
              minute_id: versionHistoryMinuteId,
              version_number: nextVersion,
              content,
              summary: "Restauration d'une ancienne version",
              modified_by: user?.id,
            });
            setViewMinute({ ...viewMinute, content });
            setVersionHistoryContent(content);
            fetchAll();
          }}
        />
      </div>
    );
  }

  // ========== MAIN VIEW ==========
  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div>
        <h1 className="page-title">Réunions & Procès-verbaux</h1>
        <p className="text-muted-foreground">Enregistrement, transcription et gestion des procès-verbaux</p>
      </div>

      {/* ===== RECORDING SECTION ===== */}
      {!isReadOnly && !isPresident && (
      <Card>
        <CardContent className="p-6 space-y-4">
          <div className="flex items-center gap-2 mb-1">
            <Mic className="w-5 h-5 text-primary" />
            <h2 className="text-lg font-semibold">Enregistrement de la réunion</h2>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {recording.status === "idle" && (
              <Button onClick={startLiveTranscription} className="gap-2">
                <Mic className="w-4 h-4" />Démarrer l'écoute
              </Button>
            )}
            {isLiveMode && (
              <>
                <Button variant="secondary" onClick={recording.pause} className="gap-2">
                  <Pause className="w-4 h-4" />Pause
                </Button>
                <Button variant="destructive" onClick={stopLiveTranscription} className="gap-2">
                  <Square className="w-4 h-4" />Arrêter
                </Button>
              </>
            )}
            {isPaused && (
              <>
                <Button onClick={recording.resume} className="gap-2">
                  <Play className="w-4 h-4" />Reprendre
                </Button>
                <Button variant="destructive" onClick={stopLiveTranscription} className="gap-2">
                  <Square className="w-4 h-4" />Arrêter
                </Button>
              </>
            )}
            {(isLiveMode || isPaused) && (
              <Badge variant="outline" className="font-mono">
                {formatDuration(recording.elapsedMs)}
              </Badge>
            )}

            <Button
              variant="outline"
              onClick={generatePVFromLive}
              disabled={!liveTranscript || generating}
              className="gap-2"
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              Générer le PV
            </Button>

            {readyTemplates.length > 0 && (
              <Select value={selectedTemplateId} onValueChange={setSelectedTemplateId}>
                <SelectTrigger className="w-[200px]">
                  <SelectValue placeholder="Modèle (optionnel)" />
                </SelectTrigger>
                <SelectContent>
                  {readyTemplates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}

            <Select value={pvMode} onValueChange={(v) => setPvMode(v as "professionnel" | "simplifie")}>
              <SelectTrigger className="w-[200px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="professionnel">PV Professionnel</SelectItem>
                <SelectItem value="simplifie">PV Simplifié</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {recording.status === "idle" && !liveTranscript && (
            <p className="text-sm text-muted-foreground">
              Cliquez sur "Démarrer l'écoute" pour transcrire en temps réel. L'écoute continue même si vous changez de page.
            </p>
          )}

          {(isLiveMode || isPaused) && (
            <div className="space-y-3">
              <div className={`flex items-center gap-2 text-sm ${isPaused ? "text-warning" : "text-destructive"}`}>
                <span className={`w-2 h-2 rounded-full ${isPaused ? "bg-warning" : "bg-destructive animate-pulse"}`} />
                {isPaused ? "Écoute en pause" : "Écoute en cours — parlez maintenant..."}
              </div>
              <ScrollArea className="h-[150px] rounded-md border bg-muted/30 p-3">
                <p className="text-sm whitespace-pre-wrap">
                  {liveTranscript}
                  {partialText && <span className="text-muted-foreground italic"> {partialText}</span>}
                  {!liveTranscript && !partialText && <span className="text-muted-foreground">En attente de parole...</span>}
                </p>
              </ScrollArea>
            </div>
          )}

          {recording.status === "idle" && liveTranscript && (
            <div className="space-y-2">
              <Badge variant="secondary">✓ Transcription capturée</Badge>
              <ScrollArea className="h-[120px] rounded-md border bg-muted/30 p-3">
                <p className="text-sm whitespace-pre-wrap">{liveTranscript}</p>
              </ScrollArea>
            </div>
          )}
        </CardContent>
      </Card>
      )}

      {(uploadingSize !== null || uploadTranscribing || generating) && (
        <Card className="border-primary/20 bg-primary/5" role="status">
          <CardContent className="p-4 flex items-center gap-3">
            <Loader2 className="w-5 h-5 animate-spin text-primary shrink-0" />
            <div className="text-sm">
              <p className="font-medium">
                {uploadingSize !== null
                  ? `Étape 1/3 — Envoi du fichier audio (${uploadingSize} Mo)…`
                  : uploadTranscribing
                    ? "Étape 2/3 — Transcription de l'audio en cours…"
                    : "Étape 3/3 — Génération du procès-verbal par l'IA…"}
              </p>
              <p className="text-muted-foreground">
                Cela peut prendre plusieurs minutes. Gardez cette page ouverte jusqu'à l'affichage du PV.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {resumable && uploadingSize === null && !uploadTranscribing && !generating && (
        <Card className="border-warning/30 bg-warning/5">
          <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm">
              <p className="font-medium">L'import « {resumable.title} » n'a pas été terminé</p>
              <p className="text-muted-foreground">Le fichier audio est bien enregistré. Vous pouvez reprendre sans le renvoyer.</p>
            </div>
            <div className="flex gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => { clearPendingImport(); setResumable(null); }}>Ignorer</Button>
              <Button size="sm" onClick={() => transcribeStoredAudio(resumable)}>
                <Wand2 className="w-4 h-4 mr-2" />Reprendre la transcription
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ===== TABS ===== */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="pv" className="gap-2">
            <ClipboardCheck className="w-4 h-4" />Procès-verbaux
          </TabsTrigger>
          {!isReadOnly && !isPresident && (
            <TabsTrigger value="templates" className="gap-2">
              <BookOpen className="w-4 h-4" />Modèles de PV
            </TabsTrigger>
          )}
        </TabsList>

        {/* ===== UNIFIED PV TAB ===== */}
        <TabsContent value="pv" className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            {isSecretariat && (<>

            {/* Import audio dialog */}
            <Dialog open={createOpen} onOpenChange={(open) => {
              setCreateOpen(open);
              if (!open) resetForm();
            }}>
                <DialogTrigger asChild>
                  <Button variant="outline"><Upload className="w-4 h-4 mr-2" />Importer un audio</Button>
                </DialogTrigger>
              <DialogContent className="max-w-2xl">
                <DialogHeader><DialogTitle>Importer un fichier audio</DialogTitle></DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Titre de la réunion *</Label>
                    <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Ex: CA du 15 mars 2026" />
                  </div>
                  <div className="space-y-2">
                    <Label>Session associée (optionnel)</Label>
                    <Select value={newSessionId} onValueChange={setNewSessionId}>
                      <SelectTrigger><SelectValue placeholder="Aucune" /></SelectTrigger>
                      <SelectContent>
                        {sessions.map((s) => <SelectItem key={s.id} value={s.id}>{s.title} {s.organs?.type === "comite_audit" ? "(Comité d'Audit)" : "(CA)"}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Modèle de PV (optionnel)</Label>
                    <Select value={selectedTemplateId} onValueChange={setSelectedTemplateId}>
                      <SelectTrigger><SelectValue placeholder="Aucun modèle" /></SelectTrigger>
                      <SelectContent>
                        {readyTemplates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Mode de rédaction</Label>
                    <Select value={pvMode} onValueChange={(v) => setPvMode(v as "professionnel" | "simplifie")}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="professionnel">PV Professionnel (complet)</SelectItem>
                        <SelectItem value="simplifie">PV Simplifié (synthétique)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Langue de transcription</Label>
                    <Select value={transcriptionLang} onValueChange={setTranscriptionLang}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="fra">Français</SelectItem>
                        <SelectItem value="eng">Anglais</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Separator />
                  <div className="space-y-2">
                    <Label>Fichier audio *</Label>
                    <Input
                      type="file"
                      accept="audio/mp3,audio/wav,audio/m4a,audio/mpeg,audio/webm,audio/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) setUploadedFile(file);
                      }}
                    />
                    {uploadedFile && <p className="text-sm text-muted-foreground">Fichier : {uploadedFile.name}</p>}
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => { setCreateOpen(false); resetForm(); }}>Annuler</Button>
                  <Button onClick={createWithUploadedFile} disabled={!newTitle || !uploadedFile}>
                    <Wand2 className="w-4 h-4 mr-2" />Transcrire & Générer
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Manual PV dialog */}
            <Dialog open={pvOpen} onOpenChange={setPvOpen}>
                <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />Nouveau PV manuel</Button></DialogTrigger>
              <DialogContent className="max-w-2xl">
                <DialogHeader><DialogTitle>Rédiger un procès-verbal</DialogTitle></DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Session *</Label>
                    <Select value={pvForm.session_id} onValueChange={(v) => setPvForm({ ...pvForm, session_id: v })}>
                      <SelectTrigger><SelectValue placeholder="Sélectionner" /></SelectTrigger>
                      <SelectContent>{sessions.map((s) => <SelectItem key={s.id} value={s.id}>{s.title} {s.organs?.type === "comite_audit" ? "(Comité d'Audit)" : "(CA)"}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Contenu du PV</Label>
                    <RichTextEditor content={pvForm.content} onChange={(html) => setPvForm({ ...pvForm, content: html })} minHeight="200px" />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setPvOpen(false)}>Annuler</Button>
                  <Button onClick={createPV} disabled={!pvForm.session_id}>Enregistrer</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            </>)}
          </div>

          {/* PV split by organ type */}
          {(() => {
            const getOrganType = (m: any): string => m?.sessions?.organs?.type ?? "ca";
            const canPresidentValidate = (organType: string): boolean => {
              if (!isPresident) return false;
              return !isReadOnlyForOrgan(organType);
            };

            const caMinutesAll = minutes.filter((m: any) => getOrganType(m) === "ca");
            const auditMinutesAll = minutes.filter((m: any) => getOrganType(m) === "comite_audit");

            const filterVisible = (list: any[], organType: string) => {
              if (isReadOnly && !isPresident && !isSecretariat) {
                return list.filter((m: any) => m.is_published === true);
              }
              if (isPresident && isReadOnlyForOrgan(organType)) {
                return list.filter((m: any) => m.is_published === true);
              }
              return list;
            };

            const caMinutes = filterVisible(caMinutesAll, "ca");
            const auditMinutes = filterVisible(auditMinutesAll, "comite_audit");

            const renderPVTable = (list: any[], organType: string) => {
              const displayMinutes = list;

              return (
                <Card>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Session</TableHead>
                          <TableHead>Statut</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {displayMinutes.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                              <FileText className="w-10 h-10 mx-auto mb-2 opacity-40" />
                              <p className="font-medium">Aucun procès-verbal</p>
                              {!isReadOnly && <p className="text-sm">Créez un PV manuellement ou utilisez l'enregistrement IA.</p>}
                            </TableCell>
                          </TableRow>
                        ) : displayMinutes.map((m: any) => (
                          <TableRow key={m.id}>
                            <TableCell className="font-medium">
                              {m.sessions?.title || "—"}
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <Badge className={pvStatusColors[m.pv_status] ?? "bg-muted text-muted-foreground"}>
                                  {pvStatusLabels[m.pv_status] ?? m.pv_status ?? "Brouillon"}
                                </Badge>
                                {m.is_published && <Badge className="bg-success/15 text-success text-[10px]">Publié</Badge>}
                              </div>
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {new Date(m.created_at).toLocaleDateString("fr-FR")}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap gap-1">
                                {isSecretariat && m.pv_status === "brouillon" && (
                                  <Button variant="outline" size="sm" onClick={() => handleSendForValidation(m.id)} className="gap-1 text-warning border-warning/30 hover:bg-warning/10">
                                    <Send className="w-3.5 h-3.5" />Envoyer
                                  </Button>
                                )}
                                {canPresidentValidate(getOrganType(m)) && m.pv_status === "en_attente_validation" && (
                                  <Button variant="outline" size="sm" onClick={() => handleValidateMinute(m.id)} className="gap-1 text-primary border-primary/30 hover:bg-primary/10">
                                    <CheckCircle2 className="w-3.5 h-3.5" />Valider
                                  </Button>
                                )}
                                {isSecretariat && m.pv_status === "valide" && !m.is_published && (
                                  <Button variant="outline" size="sm" onClick={() => handlePublishMinute(m.id)} className="gap-1 text-success border-success/30 hover:bg-success/10">
                                    <Send className="w-3.5 h-3.5" />Publier
                                  </Button>
                                )}
                                <Button variant="ghost" size="sm" onClick={() => openMinute(m, false)}>
                                  <Eye className="w-4 h-4" />
                                </Button>
                                {isSecretariat && m.pv_status === "brouillon" && (
                                  <Button variant="ghost" size="sm" onClick={() => openMinute(m, true)}>
                                    <Edit className="w-4 h-4 mr-1" />Éditer
                                  </Button>
                                )}
                                <Button variant="ghost" size="sm" onClick={() => openMinute(m, false)}>
                                  <MessageSquare className="w-4 h-4 mr-1" />Commentaires
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => exportPDF(m)}>
                                  <Download className="w-4 h-4" />
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => {
                                  setVersionHistoryMinuteId(m.id);
                                  setVersionHistoryContent(m.content);
                                  setVersionHistoryOpen(true);
                                }}>
                                  <History className="w-4 h-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              );
            };

            // If direction member, only show audit
            if (isDirectionMember) {
              return renderPVTable(auditMinutes, "comite_audit");
            }

            return (
              <Tabs defaultValue="pv_ca" className="w-full">
                <TabsList className="grid h-auto w-full grid-cols-2 [&>button]:whitespace-normal [&>button]:text-xs sm:[&>button]:text-sm">
                  <TabsTrigger value="pv_ca">Conseil d'Administration ({caMinutes.length})</TabsTrigger>
                  <TabsTrigger value="pv_audit">Comité d'Audit ({auditMinutes.length})</TabsTrigger>
                </TabsList>
                <TabsContent value="pv_ca" className="mt-4">
                  {renderPVTable(caMinutes, "ca")}
                </TabsContent>
                <TabsContent value="pv_audit" className="mt-4">
                  {renderPVTable(auditMinutes, "comite_audit")}
                </TabsContent>
              </Tabs>
            );
          })()}
        </TabsContent>

        {/* ===== TEMPLATES TAB ===== */}
        <TabsContent value="templates" className="space-y-4">
          <div className="flex justify-between items-start">
            <p className="text-sm text-muted-foreground max-w-lg">
              Importez le procès-verbal qui sert de référence. Lorsqu'un modèle est choisi, le PV reprend ses rubriques, leur ordre, ses formules et sa présentation à l'identique ; seul le contenu de la réunion change.
            </p>
            <Dialog open={templateOpen} onOpenChange={setTemplateOpen}>
                <DialogTrigger asChild>
                  <Button><Plus className="w-4 h-4 mr-2" />Importer un modèle</Button>
                </DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Importer un modèle de PV</DialogTitle></DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Nom du modèle</Label>
                    <Input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Ex: PV CA standard" />
                  </div>
                  <div className="space-y-2">
                    <Label>Fichier (Word .docx, PDF ou texte)</Label>
                    <Input type="file" accept=".docx,.pdf,.txt" onChange={(e) => setTemplateFile(e.target.files?.[0] || null)} />
                    <p className="text-xs text-muted-foreground">
                      Le format Word (.docx) est recommandé : titres, tableaux, gras, alignements et images (logo, en-tête, cachet, signature) sont repris tels quels. Un PDF ne conserve que les titres, paragraphes et listes, sans images.
                    </p>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setTemplateOpen(false)}>Annuler</Button>
                  <Button onClick={uploadTemplate} disabled={!templateName || !templateFile || parsingTemplate}>
                    {parsingTemplate ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
                    {parsingTemplate ? "Lecture du modèle…" : "Importer"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {templates.length === 0 ? (
              <Card className="col-span-full">
                <CardContent className="p-8 text-center text-muted-foreground">
                  <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-40" />
                  <p>Aucun modèle importé</p>
                  <p className="text-sm">Importez votre PV de référence pour que chaque nouveau PV le suive à l'identique.</p>
                </CardContent>
              </Card>
            ) : (
              templates.map((t) => {
                const ready = isTemplateHtml(t.extracted_content);
                const sections = ready ? templateOutline(t.extracted_content) : [];
                const pictures = ready ? countTemplateImages(t.extracted_content) : 0;
                return (
                  <Card key={t.id}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-medium truncate">{t.name}</h3>
                          <p className="text-xs text-muted-foreground">
                            {new Date(t.created_at).toLocaleDateString("fr-FR")}
                            {ready && ` · ${sections.length} rubrique${sections.length > 1 ? "s" : ""}`}
                            {pictures > 0 && ` · ${pictures} image${pictures > 1 ? "s" : ""}`}
                          </p>
                        </div>
                        <Badge variant={ready ? "success" : "warning"}>{ready ? "Prêt" : "À réanalyser"}</Badge>
                      </div>
                      {ready ? (
                        sections.length > 0 && (
                          <ol className="text-xs text-muted-foreground space-y-0.5 list-decimal pl-4">
                            {sections.slice(0, 5).map((title, i) => <li key={i} className="truncate">{title}</li>)}
                            {sections.length > 5 && <li className="list-none -ml-4">+ {sections.length - 5} autres</li>}
                          </ol>
                        )
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Ce modèle n'a pas encore été lu tel quel. Réanalysez-le pour que le PV le suive à l'identique.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {ready && (
                          <Button variant="outline" size="sm" className="flex-1" onClick={() => setPreviewTemplate(t)}>
                            <Eye className="w-4 h-4 mr-2" />Aperçu
                          </Button>
                        )}
                        <Button variant="outline" size="sm" className="flex-1" onClick={() => reanalyseTemplate(t.id)} disabled={reparsingId === t.id}>
                          {reparsingId === t.id ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                          Réanalyser
                        </Button>
                        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => deleteTemplate(t.id, t.file_path, t.name)} aria-label={`Supprimer ${t.name}`}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>

          <Dialog open={!!previewTemplate} onOpenChange={(open) => { if (!open) setPreviewTemplate(null); }}>
            <DialogContent className="max-w-3xl">
              <DialogHeader><DialogTitle>Modèle : {previewTemplate?.name}</DialogTitle></DialogHeader>
              <p className="text-sm text-muted-foreground">
                Voici le modèle tel qu'il sera suivi. Si une rubrique manque ou est mal placée, corrigez le fichier d'origine puis importez-le à nouveau.
              </p>
              <div
                className="prose prose-sm max-w-none rounded-md border bg-card p-4 [&_table]:w-full [&_td]:border [&_td]:p-1.5 [&_th]:border [&_th]:p-1.5"
                dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(previewTemplate?.extracted_content || "", {
                  ALLOWED_TAGS: ['p','br','strong','em','u','h1','h2','h3','h4','ul','ol','li','blockquote','table','thead','tbody','tr','th','td','sub','sup','hr','img'],
                  ALLOWED_ATTR: ['style','colspan','rowspan','src','alt','width'],
                }) }}
              />
            </DialogContent>
          </Dialog>
        </TabsContent>
      </Tabs>

      {/* Version history dialog (from main list) */}
      <MinuteVersionHistory
        minuteId={versionHistoryMinuteId}
        currentContent={versionHistoryContent}
        open={versionHistoryOpen}
        onOpenChange={setVersionHistoryOpen}
        onRestore={async (content) => {
          const { data: currentVersions } = await supabase
            .from("minute_versions")
            .select("version_number")
            .eq("minute_id", versionHistoryMinuteId)
            .order("version_number", { ascending: false })
            .limit(1);
          const nextVersion = ((currentVersions?.[0] as any)?.version_number ?? 0) + 1;
          await supabase.from("minutes").update({ content }).eq("id", versionHistoryMinuteId);
          await supabase.from("minute_versions").insert({
            minute_id: versionHistoryMinuteId,
            version_number: nextVersion,
            content,
            summary: "Restauration d'une ancienne version",
            modified_by: user?.id,
          });
          fetchAll();
        }}
      />
      {permEntityId && (
        <EntityPermissionsDialog
          open={!!permEntityId}
          onOpenChange={(open) => { if (!open) setPermEntityId(null); }}
          entityType="meeting"
          entityId={permEntityId}
          entityName={permEntityName}
        />
      )}
    </div>
  );
}
