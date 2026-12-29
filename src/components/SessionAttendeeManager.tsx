import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { Trash2, UserPlus, Users } from "lucide-react";
import { showSuccess, showError } from "@/lib/toastHelpers";
import { carriesProxy, eligibleProxyHolders, proxySummary } from "@/lib/proxies";

interface Attendee {
  id: string;
  member_id: string;
  is_present: boolean | null;
  proxy_member_id: string | null;
  members: { full_name: string; quality: string } | null;
}

interface Member { id: string; full_name: string; quality: string; organ_id: string }

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  organId: string;
  /** False for readers: presence and proxies are shown but cannot be changed. */
  canEdit?: boolean;
  onUpdated?: () => void;
}

export default function SessionAttendeeManager({ open, onOpenChange, sessionId, organId, canEdit = true, onUpdated }: Props) {
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [allMembers, setAllMembers] = useState<Member[]>([]);
  const [addMemberId, setAddMemberId] = useState("");
  const [loading, setLoading] = useState(false);

  const fetchData = async () => {
    const [attRes, memRes] = await Promise.all([
      supabase.from("session_attendees").select("*, members!session_attendees_member_id_fkey(full_name, quality)").eq("session_id", sessionId),
      supabase.from("members_directory").select("id, full_name, quality, organ_id").eq("is_active", true).order("full_name"),
    ]);
    if (attRes.error) showError(attRes.error, "Impossible de charger les participants");
    setAttendees(((attRes.data ?? []) as Attendee[]).sort((a, b) => (a.members?.full_name ?? "").localeCompare(b.members?.full_name ?? "")));
    setAllMembers((memRes.data ?? []) as Member[]);
  };

  useEffect(() => {
    if (open) fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  const attendeeIds = new Set(attendees.map((a) => a.member_id));
  const nameOf = useMemo(() => new Map(attendees.map((a) => [a.member_id, a.members?.full_name ?? "—"])), [attendees]);
  const organMembers = allMembers.filter((m) => m.organ_id === organId && !attendeeIds.has(m.id));
  const otherMembers = allMembers.filter((m) => m.organ_id !== organId && !attendeeIds.has(m.id));
  const summary = proxySummary(attendees);

  const run = async (action: PromiseLike<{ error: unknown }>, failure: string, done?: () => void) => {
    setLoading(true);
    const { error } = await action;
    if (error) showError(error, failure);
    else done?.();
    await fetchData();
    onUpdated?.();
    setLoading(false);
  };

  const addAttendee = () => addMemberId && run(
    supabase.from("session_attendees").insert([{ session_id: sessionId, member_id: addMemberId }]),
    "Impossible d'ajouter le participant",
    () => { showSuccess("attendee_added"); setAddMemberId(""); },
  );

  const addWholeOrgan = () => run(
    supabase.from("session_attendees").insert(organMembers.map((m) => ({ session_id: sessionId, member_id: m.id }))),
    "Impossible d'ajouter les membres",
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Users className="w-5 h-5" />Présences et procurations</DialogTitle>
          <DialogDescription>
            Un membre absent peut donner procuration à un autre participant. Chaque membre ne porte qu'une seule procuration par séance.
          </DialogDescription>
        </DialogHeader>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={addMemberId} onValueChange={setAddMemberId}>
              <SelectTrigger className="flex-1 min-w-[200px]" aria-label="Participant à ajouter"><SelectValue placeholder="Ajouter un participant…" /></SelectTrigger>
              <SelectContent>
                {organMembers.length > 0 && <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Membres de l'organe</div>}
                {organMembers.map((m) => (<SelectItem key={m.id} value={m.id}>{m.full_name}</SelectItem>))}
                {otherMembers.length > 0 && <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Invités (autres organes)</div>}
                {otherMembers.map((m) => (<SelectItem key={m.id} value={m.id}>{m.full_name}</SelectItem>))}
                {organMembers.length + otherMembers.length === 0 && (
                  <div className="px-2 py-3 text-sm text-muted-foreground text-center">Tous les membres sont déjà ajoutés</div>
                )}
              </SelectContent>
            </Select>
            <Button onClick={addAttendee} disabled={!addMemberId || loading} size="sm"><UserPlus className="w-4 h-4 mr-1" />Ajouter</Button>
            {organMembers.length > 1 && (
              <Button onClick={addWholeOrgan} disabled={loading} size="sm" variant="outline">Ajouter tout l'organe ({organMembers.length})</Button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center" data-testid="attendance-summary">
          {[
            { label: "Présents", value: summary.present },
            { label: "Représentés", value: summary.represented },
            { label: "Absents", value: summary.absent },
            { label: "Voix exprimables", value: summary.votes },
          ].map((stat) => (
            <div key={stat.label} className="rounded-lg border bg-muted/30 px-3 py-2">
              <p className="text-xl font-semibold tabular-nums">{stat.value}</p>
              <p className="text-xs text-muted-foreground">{stat.label}</p>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto">
          <Table className="min-w-[620px]">
            <TableHeader>
              <TableRow>
                <TableHead>Nom</TableHead>
                <TableHead>Présent</TableHead>
                <TableHead>Procuration donnée à</TableHead>
                <TableHead>Voix</TableHead>
                {canEdit && <TableHead className="w-10" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {attendees.map((att) => {
                const holders = eligibleProxyHolders(attendees, att.member_id);
                const carrying = carriesProxy(attendees, att.member_id);
                const givers = attendees.filter((a) => a.proxy_member_id === att.member_id).map((a) => a.members?.full_name ?? "—");
                const proxyDisabled = !canEdit || loading || !!att.is_present || carrying;
                return (
                  <TableRow key={att.id}>
                    <TableCell>
                      <p className="font-medium">{att.members?.full_name ?? "—"}</p>
                      {givers.length > 0 && <p className="text-xs text-muted-foreground">Porte la procuration de {givers.join(", ")}</p>}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={!!att.is_present} disabled={!canEdit || loading}
                        aria-label={`Présence de ${att.members?.full_name ?? ""}`}
                        onCheckedChange={(checked) => run(
                          supabase.from("session_attendees").update({ is_present: checked }).eq("id", att.id),
                          "Impossible de modifier la présence",
                        )}
                      />
                    </TableCell>
                    <TableCell>
                      {att.is_present ? (
                        <span className="text-xs text-muted-foreground">Vote en personne</span>
                      ) : carrying ? (
                        <span className="text-xs text-muted-foreground">Porte déjà une procuration</span>
                      ) : (
                        <Select
                          value={att.proxy_member_id ?? "none"} disabled={proxyDisabled}
                          onValueChange={(v) => run(
                            supabase.from("session_attendees").update({ proxy_member_id: v === "none" ? null : v }).eq("id", att.id),
                            "Impossible d'enregistrer la procuration",
                          )}
                        >
                          <SelectTrigger className="h-8 text-xs w-52" aria-label={`Procuration de ${att.members?.full_name ?? ""}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Aucune</SelectItem>
                            {att.proxy_member_id && !holders.includes(att.proxy_member_id) && (
                              <SelectItem value={att.proxy_member_id}>{nameOf.get(att.proxy_member_id) ?? "—"}</SelectItem>
                            )}
                            {holders.map((id) => (<SelectItem key={id} value={id}>{nameOf.get(id)}</SelectItem>))}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell>
                      {att.is_present
                        ? <Badge variant="success">{summary.votesByMember[att.member_id] ?? 1}</Badge>
                        : att.proxy_member_id
                          ? <Badge variant={summary.votesByMember[att.proxy_member_id] ? "info" : "warning"}>{summary.votesByMember[att.proxy_member_id] ? "Représenté" : "Mandataire absent"}</Badge>
                          : <Badge variant="neutral">0</Badge>}
                    </TableCell>
                    {canEdit && (
                      <TableCell>
                        <Button variant="ghost" size="icon" className="h-7 w-7" disabled={loading} aria-label={`Retirer ${att.members?.full_name ?? ""}`}
                          onClick={() => run(supabase.from("session_attendees").delete().eq("id", att.id), "Impossible de retirer le participant", () => showSuccess("attendee_removed"))}>
                          <Trash2 className="w-3.5 h-3.5 text-destructive" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
              {attendees.length === 0 && (
                <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6">Aucun participant ajouté.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Fermer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
