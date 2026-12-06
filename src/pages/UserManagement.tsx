import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/hooks/usePermissions";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { showSuccess, showError } from "@/lib/toastHelpers";
import { Plus, UserCog, Shield, Ban, CheckCircle2, Link } from "lucide-react";
import { DataTable, type DataTableColumn, type DataTableFilter } from "@/components/ui/data-table";
import PageSkeleton from "@/components/PageSkeleton";

export default function UserManagement() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const { isSuperAdmin } = useSuperAdmin();
  const [profiles, setProfiles] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{ profileId: string; userId: string } | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState("");

  const [form, setForm] = useState({ email: "", password: "", full_name: "", role_id: "" });

  const fetchData = async () => {
    setLoading(true);
    const [profilesRes, rolesRes, membersRes] = await Promise.all([
      supabase.from("profiles").select("*, roles(nom)").order("created_at", { ascending: false }),
      supabase.from("roles").select("*").order("nom"),
      supabase.from("members").select("id, full_name, user_id, organs(name)").is("user_id", null),
    ]);
    setProfiles(profilesRes.data ?? []);
    setRoles(rolesRes.data ?? []);
    setMembers(membersRes.data ?? []);
    setLoading(false);
  };

  useEffect(() => { fetchData(); }, []);

  const handleCreate = async () => {
    if (!form.email || !form.password || !form.full_name || !form.role_id) {
      showError("Tous les champs sont requis pour créer un utilisateur.");
      return;
    }
    const { data, error } = await supabase.auth.signUp({
      email: form.email, password: form.password,
      options: { data: { full_name: form.full_name } },
    });
    if (error) { showError(error, "Impossible de créer l'utilisateur"); return; }
    if (data.user) {
      await new Promise((r) => setTimeout(r, 1000));
      await supabase.from("profiles").update({ role_id: form.role_id }).eq("id", data.user.id);
    }
    showSuccess("user_created", "Un e-mail de confirmation a été envoyé.");
    setOpen(false);
    setForm({ email: "", password: "", full_name: "", role_id: "" });
    fetchData();
  };

  const handleUpdateRole = async (profileId: string, roleId: string) => {
    const { error } = await supabase.from("profiles").update({ role_id: roleId }).eq("id", profileId);
    if (error) showError(error, "Impossible de modifier le rôle");
    else { showSuccess("user_updated"); fetchData(); }
  };

  const handleToggleStatus = async (profileId: string, currentStatus: string) => {
    const newStatus = currentStatus === "actif" ? "suspendu" : "actif";
    const { error } = await supabase.from("profiles").update({ statut: newStatus }).eq("id", profileId);
    if (error) showError(error, "Impossible de modifier le statut de l'utilisateur");
    else { showSuccess(newStatus === "suspendu" ? "user_suspended" : "user_activated"); fetchData(); }
  };

  const handleLinkMember = async () => {
    if (!linkDialog || !selectedMemberId) return;
    const { error } = await supabase.from("members").update({ user_id: linkDialog.userId } as any).eq("id", selectedMemberId);
    if (error) showError(error, "Impossible de lier le membre à l'utilisateur");
    else { showSuccess("user_linked"); setLinkDialog(null); setSelectedMemberId(""); fetchData(); }
  };

  if (!hasPermission("gerer_utilisateurs")) {
    return (
      <div className="p-6 lg:p-8">
        <Card>
          <CardContent className="p-8 text-center">
            <Shield className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <h2 className="text-xl font-semibold mb-2">Accès refusé</h2>
            <p className="text-muted-foreground">Vous n'avez pas la permission de gérer les utilisateurs.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const columns: DataTableColumn<any>[] = [
    {
      key: "user", label: "Utilisateur", alwaysVisible: true,
      accessor: (p) => p.full_name ?? "",
      render: (p) => (
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center"><UserCog className="w-4 h-4 text-primary" /></div>
          <div>
            <p className="font-medium">{p.full_name ?? "—"}</p>
            <p className="text-xs text-muted-foreground">{p.id.slice(0, 8)}…</p>
          </div>
        </div>
      ),
    },
    {
      key: "role", label: "Rôle", width: "w-[200px]",
      accessor: (p) => p.roles?.nom ?? "",
      render: (p) => (
        <Select value={p.role_id ?? ""} onValueChange={(v) => handleUpdateRole(p.id, v)} disabled={p.id === user?.id && !isSuperAdmin}>
          <SelectTrigger className="w-44 h-8" title={p.id === user?.id && !isSuperAdmin ? "Votre rôle doit être modifié par un autre gestionnaire" : undefined}><SelectValue placeholder="Aucun rôle" /></SelectTrigger>
          <SelectContent>{roles.map((r) => (<SelectItem key={r.id} value={r.id}>{r.nom}</SelectItem>))}</SelectContent>
        </Select>
      ),
    },
    {
      key: "statut", label: "Statut", width: "w-[110px]",
      accessor: (p) => p.statut,
      render: (p) => <Badge variant={p.statut === "actif" ? "success" : "danger"}>{p.statut === "actif" ? "Actif" : "Suspendu"}</Badge>,
    },
    {
      key: "created", label: "Date de création", width: "w-[150px]",
      accessor: (p) => p.created_at,
      render: (p) => <span className="text-sm text-muted-foreground">{new Date(p.created_at).toLocaleDateString("fr-FR")}</span>,
    },
    {
      key: "actions", label: "Actions", width: "w-[110px]", alwaysVisible: true,
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" title={p.statut === "actif" ? "Suspendre" : "Activer"} onClick={(e) => { e.stopPropagation(); handleToggleStatus(p.id, p.statut); }}>
            {p.statut === "actif" ? <Ban className="w-4 h-4 text-destructive" /> : <CheckCircle2 className="w-4 h-4 text-success" />}
          </Button>
          <Button variant="ghost" size="icon" title="Associer à un membre" onClick={(e) => { e.stopPropagation(); setLinkDialog({ profileId: p.id, userId: p.id }); }}>
            <Link className="w-4 h-4" />
          </Button>
        </div>
      ),
    },
  ];

  const filters: DataTableFilter[] = [
    {
      key: "statut", label: "Statut",
      options: [
        { value: "actif", label: "Actif", count: profiles.filter((p) => p.statut === "actif").length },
        { value: "suspendu", label: "Suspendu", count: profiles.filter((p) => p.statut === "suspendu").length },
      ],
      predicate: (p, v) => p.statut === v,
    },
    {
      key: "role", label: "Rôle",
      options: roles.map((r) => ({ value: r.id, label: r.nom, count: profiles.filter((p) => p.role_id === r.id).length })),
      predicate: (p, v) => p.role_id === v,
    },
  ];

  if (loading) return <PageSkeleton />;

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Gestion des utilisateurs</h1>
          <p className="text-muted-foreground">Créer, modifier et gérer les comptes utilisateurs</p>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />Nouvel utilisateur</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Créer un utilisateur</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2"><Label>Nom complet</Label><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></div>
              <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
              <div className="space-y-2">
                <Label>Mot de passe</Label>
                <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={8} />
                <p className="text-xs text-muted-foreground">Minimum 8 caractères</p>
              </div>
              <div className="space-y-2">
                <Label>Rôle</Label>
                <Select value={form.role_id} onValueChange={(v) => setForm({ ...form, role_id: v })}>
                  <SelectTrigger><SelectValue placeholder="Sélectionner un rôle" /></SelectTrigger>
                  <SelectContent>{roles.map((r) => (<SelectItem key={r.id} value={r.id}>{r.nom}</SelectItem>))}</SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
              <Button onClick={handleCreate}>Créer</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <DataTable
        storageKey="users"
        data={profiles}
        columns={columns}
        rowKey={(p) => p.id}
        filters={filters}
        searchPlaceholder="Rechercher un utilisateur…"
        emptyMessage="Aucun utilisateur"
        defaultPageSize={20}
      />

      <Card>
        <CardContent className="p-6">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2"><Shield className="w-5 h-5 text-primary" />Rôles disponibles</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {roles.map((r) => (
              <div key={r.id} className="border rounded-lg p-4">
                <h3 className="font-medium">{r.nom}</h3>
                <p className="text-xs text-muted-foreground mt-1">{r.description}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!linkDialog} onOpenChange={(v) => !v && setLinkDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Associer un membre</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Associez un membre d'organe à ce compte utilisateur.</p>
            <div className="space-y-2">
              <Label>Membre (sans compte associé)</Label>
              <Select value={selectedMemberId} onValueChange={setSelectedMemberId}>
                <SelectTrigger><SelectValue placeholder="Sélectionner un membre" /></SelectTrigger>
                <SelectContent>{members.map((m) => (<SelectItem key={m.id} value={m.id}>{m.full_name} ({(m as any).organs?.name ?? "—"})</SelectItem>))}</SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkDialog(null)}>Annuler</Button>
            <Button onClick={handleLinkMember} disabled={!selectedMemberId}>Associer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
