import { ReactNode, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { usePermissions } from "@/hooks/usePermissions";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCompanyBranding } from "@/hooks/useCompanyBranding";
import { routePermissionMap } from "@/lib/routePermissions";
import { useIsDirectionMember } from "@/hooks/useIsDirectionMember";
import NotificationCenter from "@/components/notifications/NotificationCenter";
import GlobalSearch from "@/components/GlobalSearch";
import ThemeToggle from "@/components/ThemeToggle";
import {
  LayoutDashboard,
  CalendarDays,
  Users,
  FileText,
  FolderOpen,
  ListTodo,
  Mic,
  Archive,
  LogOut,
  Shield,
  Gavel,
  Menu,
  Calendar,
  ClipboardCheck,
  Key,
  Settings,
  HelpCircle,
  ListOrdered,
  ShieldAlert,
  BookLock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

const navSections = [
  {
    label: "Principal",
    items: [
      { label: "Tableau de bord", icon: LayoutDashboard, path: "/" },
      { label: "Sessions", icon: CalendarDays, path: "/sessions" },
      { label: "Ordre du jour", icon: ListOrdered, path: "/agenda" },
      { label: "Réunion Comité d'Audit", icon: ClipboardCheck, path: "/audit-meetings" },
      { label: "Membres", icon: Users, path: "/members" },
      { label: "Calendrier", icon: Calendar, path: "/calendar" },
    ],
  },
  {
    label: "Gouvernance",
    items: [
      { label: "Réunions & PV", icon: Mic, path: "/meetings" },
      { label: "Résolutions", icon: Gavel, path: "/decisions" },
      { label: "Suivi des résolutions", icon: ListTodo, path: "/actions" },
      { label: "Conflits d'intérêts", icon: ShieldAlert, path: "/conflicts" },
      { label: "Clôture d'exercice", icon: BookLock, path: "/fiscal-year" },
    ],
  },
  {
    label: "Gestion",
    items: [
      { label: "Documents", icon: FolderOpen, path: "/documents" },
      
      { label: "Archives", icon: Archive, path: "/archives" },
      { label: "Journal d'audit", icon: Shield, path: "/audit" },
      { label: "Utilisateurs", icon: Users, path: "/users" },
      
      { label: "API", icon: Key, path: "/api-keys" },
      { label: "Personnalisation", icon: Settings, path: "/settings" },
      { label: "Centre d'aide", icon: HelpCircle, path: "/help" },
    ],
  },
];

// Routes hidden for "Membre de la Direction" (CA-only routes)
const caOnlyPaths = ["/sessions", "/members", "/calendar"];

function SidebarContent({ user, signOut, location, navigateTo, onNavigate, isSuperAdmin, branding, permissions, isDirectionMember }: {
  user: any;
  signOut: () => void;
  location: any;
  navigateTo: (path: string) => void;
  onNavigate?: () => void;
  isSuperAdmin?: boolean;
  branding?: { displayName: string; logoUrl: string | null; primaryColor: string };
  permissions: string[];
  isDirectionMember?: boolean;
}) {
  const name = branding?.displayName || "GrigraBoard";
  const logoUrl = branding?.logoUrl;
  const primaryColor = branding?.primaryColor;

  return (
    <>
      <Link to="/settings" onClick={onNavigate} className="px-5 py-5 flex items-center gap-3 hover:bg-sidebar-accent/30 transition-colors rounded-lg cursor-pointer">
        {logoUrl ? (
          <img src={logoUrl} alt={name} className="w-9 h-9 rounded-lg object-contain" />
        ) : (
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center"
            style={primaryColor ? { backgroundColor: primaryColor } : undefined}
          >
            <Shield className="w-5 h-5 text-sidebar-primary-foreground" />
          </div>
        )}
        <div>
          <p className="font-bold text-base text-sidebar-accent-foreground font-['Space_Grotesk'] tracking-tight truncate max-w-[160px]">{name}</p>
          <p className="text-[11px] text-sidebar-foreground/50 leading-none mt-0.5">Gouvernance d'entreprise</p>
        </div>
      </Link>

      <Separator className="bg-sidebar-border/60" />

      <ScrollArea className="flex-1 px-3 py-3">
        <nav className="space-y-5">
          {navSections.map((section) => {
            const visibleItems = section.items.filter((item) => {
              // Hide CA-only routes for "Membre de la Direction"
              if (isDirectionMember && caOnlyPaths.includes(item.path)) return false;
              const required = routePermissionMap[item.path];
              if (!required) return true;
              return required.some((p) => permissions.includes(p));
            });
            if (visibleItems.length === 0) return null;
            return (
              <div key={section.label}>
                <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/45">
                  {section.label}
                </p>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const isActive = location.pathname === item.path;
                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          onNavigate?.();
                          navigateTo(item.path);
                        }}
                        onMouseEnter={() => {
                          const preload = (window as any).__preload?.[item.path];
                          if (typeof preload === "function") preload();
                          const prefetch = (window as any).__prefetchRouteData;
                          if (typeof prefetch === "function") prefetch(item.path);
                        }}
                        onFocus={() => {
                          const preload = (window as any).__preload?.[item.path];
                          if (typeof preload === "function") preload();
                          const prefetch = (window as any).__prefetchRouteData;
                          if (typeof prefetch === "function") prefetch(item.path);
                        }}
                        aria-current={isActive ? "page" : undefined}
                        className={cn(
                          "relative flex items-center gap-3 px-3 py-2 rounded-md text-[13px] transition-colors duration-150",
                          isActive
                            ? "bg-sidebar-foreground/10 text-sidebar-accent-foreground font-medium before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-sidebar-primary"
                            : "text-sidebar-foreground/70 hover:bg-sidebar-foreground/5 hover:text-sidebar-accent-foreground"
                        )}
                      >
                        <item.icon className={cn("w-[18px] h-[18px] flex-shrink-0", isActive ? "text-sidebar-primary" : "")} />
                        <span className="flex-1">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </ScrollArea>

      {isSuperAdmin && (
        <div className="px-3 pb-1">
          <Link
            to="/admin"
            onClick={onNavigate}
            className="flex items-center gap-3 px-3 py-2 rounded-md text-[13px] border border-sidebar-border text-sidebar-accent-foreground hover:bg-sidebar-accent/60 transition-colors font-medium"
          >
            <Shield className="w-[18px] h-[18px] text-sidebar-primary" />
            <span>Super Admin</span>
          </Link>
        </div>
      )}

      <div className="p-3 border-t border-sidebar-border/60">
        <div className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-sidebar-accent/30 transition-colors">
          <div className="w-8 h-8 rounded-full bg-sidebar-primary/20 flex items-center justify-center text-xs font-semibold text-sidebar-primary">
            {user?.email?.[0]?.toUpperCase() ?? "U"}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[12px] font-medium text-sidebar-accent-foreground truncate">{user?.email}</p>
            <p className="text-[11px] text-sidebar-foreground/50 leading-tight">Connecté</p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Se déconnecter" title="Se déconnecter" className="h-8 w-8 text-sidebar-foreground/50 hover:text-sidebar-accent-foreground hover:bg-sidebar-accent/50" onClick={signOut}>
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { isSuperAdmin } = useSuperAdmin();
  const { permissions } = usePermissions();
  const isDirectionMember = useIsDirectionMember();
  const { branding, displayName } = useCompanyBranding();
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navigateWhenReady = async (path: string) => {
    if (location.pathname === path) return;
    const preload = (window as any).__preload?.[path];
    const prefetch = (window as any).__prefetchRouteData;
    await Promise.allSettled([
      typeof preload === "function" ? preload() : Promise.resolve(),
      typeof prefetch === "function" ? prefetch(path) : Promise.resolve(),
    ]);
    navigate(path);
  };

  const currentPage = navSections.flatMap((s) => s.items).find((i) => i.path === location.pathname);

  const brandingProps = {
    displayName,
    logoUrl: branding.logo_url,
    primaryColor: branding.couleur_principale,
  };

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* Desktop Sidebar */}
      {!isMobile && (
        <aside className="w-[260px] flex-shrink-0 bg-sidebar text-sidebar-foreground flex flex-col border-r border-sidebar-border/40">
          <SidebarContent user={user} signOut={signOut} location={location} navigateTo={navigateWhenReady} isSuperAdmin={isSuperAdmin} branding={brandingProps} permissions={permissions} isDirectionMember={isDirectionMember} />
        </aside>
      )}

      {/* Mobile Sheet Sidebar */}
      {isMobile && (
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="w-72 p-0 bg-sidebar text-sidebar-foreground flex flex-col">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SidebarContent user={user} signOut={signOut} location={location} navigateTo={navigateWhenReady} onNavigate={() => setMobileOpen(false)} isSuperAdmin={isSuperAdmin} branding={brandingProps} permissions={permissions} isDirectionMember={isDirectionMember} />
          </SheetContent>
        </Sheet>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="flex items-center px-4 lg:px-8 h-14 border-b bg-card/80 backdrop-blur-sm gap-4 shrink-0">
          {isMobile && (
            <Button variant="ghost" size="icon" className="shrink-0" onClick={() => setMobileOpen(true)}>
              <Menu className="w-5 h-5" />
            </Button>
          )}
          {currentPage && (
            <p className="hidden lg:block shrink-0 text-sm font-semibold text-foreground font-['Space_Grotesk'] pr-4 border-r border-border">
              {currentPage.label}
            </p>
          )}
          <div className="flex-1 min-w-0 max-w-xl">
            <GlobalSearch />
          </div>
          <div className="ml-auto shrink-0 flex items-center gap-1">
            <ThemeToggle />
            <NotificationCenter />
          </div>
        </header>
        <main className="flex-1 overflow-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
