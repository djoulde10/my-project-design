import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { showSuccess, showError } from "@/lib/toastHelpers";
import { Shield, ArrowLeft, CalendarDays, FileText, Gavel, Lock } from "lucide-react";

const highlights = [
  { icon: CalendarDays, title: "Sessions et convocations", text: "Planifiez les réunions et suivez qui a consulté sa convocation." },
  { icon: FileText, title: "Procès-verbaux assistés", text: "Rédigez, faites valider et publiez les PV dans un circuit maîtrisé." },
  { icon: Gavel, title: "Résolutions suivies", text: "Chaque décision garde son responsable, son échéance et son état." },
];

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  
  const navigate = useNavigate();

  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetLoading, setResetLoading] = useState(false);

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(resetEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) {
      showError(error, "Impossible d'envoyer le lien de réinitialisation");
    } else {
      showSuccess("saved", "Un e-mail de réinitialisation a été envoyé. Vérifiez votre boîte de réception.");
      setShowForgotPassword(false);
    }
    setResetLoading(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    if (isLogin) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        showError(error, "Échec de la connexion");
      } else {
        const pendingToken = sessionStorage.getItem("pending_convocation_token");
        if (pendingToken) {
          sessionStorage.removeItem("pending_convocation_token");
          navigate(`/convocation/${pendingToken}`);
        } else {
          navigate("/");
        }
      }
    } else {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          emailRedirectTo: window.location.origin,
        },
      });
      if (error) {
        showError(error, "Échec de l'inscription");
      } else {
        showSuccess("user_created", "Vérifiez votre e-mail pour confirmer votre compte.");
      }
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.05fr_1fr] bg-background">
      {/* Brand panel */}
      <aside className="surface-brand relative hidden lg:flex flex-col justify-between p-12 xl:p-16">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-foreground/10 ring-1 ring-primary-foreground/20">
            <Shield className="h-5 w-5" />
          </div>
          <span className="text-lg font-semibold tracking-tight font-['Space_Grotesk']">GrigraBoard</span>
        </div>

        <div className="max-w-lg">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Gouvernance d'entreprise</p>
          <h2 className="mt-5 font-display text-4xl xl:text-5xl font-medium leading-[1.1] tracking-tight">
            Les décisions de votre conseil, claires et tracées.
          </h2>
          <ul className="mt-10 space-y-6">
            {highlights.map((h) => (
              <li key={h.title} className="flex gap-4">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-foreground/10 ring-1 ring-primary-foreground/15">
                  <h.icon className="h-4 w-4 text-accent" />
                </span>
                <div>
                  <p className="text-sm font-semibold">{h.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-primary-foreground/70">{h.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="flex items-center gap-2 text-xs text-primary-foreground/60">
          <Lock className="h-3.5 w-3.5" />
          Accès réservé aux membres autorisés de l'organisation
        </p>
      </aside>

      {/* Form panel */}
      <main className="flex flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <p className="text-lg font-semibold tracking-tight font-['Space_Grotesk'] leading-none">GrigraBoard</p>
              <p className="mt-1 text-xs text-muted-foreground">Plateforme de gouvernance d'entreprise</p>
            </div>
          </div>

          {!showForgotPassword ? (
            <>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">{isLogin ? "Connexion" : "Inscription"}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {isLogin ? "Accédez à votre espace de gouvernance" : "Créez votre compte"}
              </p>

              <form onSubmit={handleSubmit} className="mt-8 space-y-5">
                {!isLogin && (
                  <div className="space-y-2">
                    <Label htmlFor="fullName">Nom complet</Label>
                    <Input id="fullName" className="h-11" value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="Jean Dupont" autoComplete="name" />
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" className="h-11" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="vous@entreprise.com" autoComplete="email" />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Mot de passe</Label>
                    {isLogin && (
                      <button
                        type="button"
                        onClick={() => setShowForgotPassword(true)}
                        className="text-xs font-medium text-primary hover:underline underline-offset-4"
                      >
                        Mot de passe oublié ?
                      </button>
                    )}
                  </div>
                  <Input id="password" type="password" className="h-11" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} placeholder="••••••••" autoComplete={isLogin ? "current-password" : "new-password"} />
                </div>
                <Button type="submit" className="w-full h-11 text-sm font-semibold" disabled={loading}>
                  {loading ? "Chargement..." : isLogin ? "Se connecter" : "S'inscrire"}
                </Button>
              </form>

              <div className="mt-8 border-t pt-6 text-center">
                <button
                  type="button"
                  onClick={() => setIsLogin(!isLogin)}
                  className="text-sm text-muted-foreground hover:text-primary transition-colors"
                >
                  {isLogin ? "Pas de compte ? S'inscrire" : "Déjà un compte ? Se connecter"}
                </button>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Réinitialiser le mot de passe</h1>
              <p className="mt-2 text-sm text-muted-foreground">Entrez votre e-mail pour recevoir un lien de réinitialisation.</p>

              <form onSubmit={handleForgotPassword} className="mt-8 space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="resetEmail">Email</Label>
                  <Input
                    id="resetEmail"
                    type="email"
                    className="h-11"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    required
                    placeholder="vous@entreprise.com"
                    autoComplete="email"
                  />
                </div>
                <Button type="submit" className="w-full h-11 text-sm font-semibold" disabled={resetLoading}>
                  {resetLoading ? "Envoi..." : "Envoyer le lien"}
                </Button>
              </form>

              <div className="mt-8 border-t pt-6">
                <button
                  type="button"
                  onClick={() => setShowForgotPassword(false)}
                  className="text-sm text-muted-foreground hover:text-primary transition-colors inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Retour à la connexion
                </button>
              </div>
            </>
          )}

          <p className="mt-12 text-center text-[11px] text-muted-foreground">
            © {new Date().getFullYear()} GrigraBoard — Tous droits réservés
          </p>
        </div>
      </main>
    </div>
  );
}
