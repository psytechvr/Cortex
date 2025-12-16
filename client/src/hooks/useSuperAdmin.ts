import { useCurrentUser } from "./useCurrentUser";

/**
 * Hook to check if current user is super admin
 */
export function useSuperAdmin(): { isSuperAdmin: boolean; isLoading: boolean } {
  const { data: user, isLoading } = useCurrentUser();

  return {
    isSuperAdmin: user?.isSuperAdmin || false,
    isLoading,
  };
}

/**
 * Hook that redirects non-super-admins
 * Use this in components that should only be accessible to super admins
 */
export function useSuperAdminAccess(): { isSuperAdmin: boolean; isLoading: boolean } {
  const { isSuperAdmin, isLoading } = useSuperAdmin();

  // In a real implementation, you might want to redirect here
  // For now, just return the status
  if (!isLoading && !isSuperAdmin) {
    console.warn("[useSuperAdminAccess] User is not a super admin");
  }

  return { isSuperAdmin, isLoading };
}

