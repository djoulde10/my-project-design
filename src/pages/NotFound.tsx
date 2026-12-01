import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
          <Compass className="h-8 w-8 text-primary" />
        </div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Erreur 404</p>
        <h1 className="mb-2 font-display text-3xl text-foreground">Page introuvable</h1>
        <p className="mb-6 text-muted-foreground">
          Cette adresse ne correspond à aucune page de la plateforme. Elle a peut-être été déplacée ou supprimée.
        </p>
        <Button asChild>
          <Link to="/">Retour au tableau de bord</Link>
        </Button>
      </div>
    </div>
  );
};

export default NotFound;
