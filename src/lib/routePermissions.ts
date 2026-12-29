import type { PermissionName } from "@/hooks/usePermissions";

/**
 * Maps route paths to required permissions.
 * Routes not listed here are accessible to all authenticated users.
 * If multiple permissions are listed, ANY of them grants access.
 */
export const routePermissionMap: Record<string, PermissionName[]> = {
  "/sessions": ["creer_session", "modifier_session", "consulter_documents"],
  "/members": ["gerer_membres", "consulter_documents"],
  
  "/meetings": ["valider_pv", "consulter_documents"],
  "/decisions": ["creer_decisions", "consulter_documents"],
  "/actions": ["suivre_actions", "consulter_documents"],
  "/documents": ["consulter_documents", "gerer_documents"],
  "/audit-meetings": ["creer_session", "modifier_session", "consulter_documents"],
  "/archives": ["consulter_documents"],
  "/agenda": ["creer_session", "modifier_session", "consulter_documents"],
  "/conflicts": ["gerer_conflits", "gerer_membres", "consulter_documents"],
  "/fiscal-year": ["valider_pv", "consulter_audit", "consulter_documents"],
  "/audit": ["consulter_audit"],
  "/users": ["gerer_utilisateurs"],
  "/calendar": ["consulter_documents"],
  "/api-keys": ["gerer_api"],
  "/api-docs": ["gerer_api"],
  
};

export function getRequiredPermissions(path: string): PermissionName[] | null {
  // Exact match first
  if (routePermissionMap[path]) return routePermissionMap[path];
  
  // Check prefix matches (e.g., /members/:id)
  for (const [route, perms] of Object.entries(routePermissionMap)) {
    if (path.startsWith(route + "/")) return perms;
  }

  return null; // No restriction
}
