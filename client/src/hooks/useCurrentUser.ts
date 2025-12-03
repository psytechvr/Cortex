import { useQuery } from "@tanstack/react-query";

export interface CurrentUser {
  id: string;
  email: string;
  clientId: string;
  role: "owner" | "admin" | "editor" | "viewer";
  clientRole?: string;
  firstName?: string;
  lastName?: string;
}

export interface UserPermission {
  id: string;
  resourceType: "campaign" | "project" | "assessment";
  resourceId: string;
  permission: "view" | "edit" | "review";
}

export function useCurrentUser() {
  return useQuery<CurrentUser>({
    queryKey: ["current-user"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      console.log("[useCurrentUser] Fetching user, token exists:", !!token);
      
      // In development, try to fetch from API first (handles mock user)
      // If no token, still try the API (development mode may not require token)
      try {
        const res = await fetch("/api/admin/users/me", {
          headers: token ? {
            Authorization: `Bearer ${token}`,
          } : {},
        });
        
        if (res.ok) {
          const user = await res.json();
          console.log("[useCurrentUser] User fetched from API:", user.email);
          return user;
        }
        
        console.warn("[useCurrentUser] API call failed:", res.status, res.statusText);
      } catch (error) {
        console.warn("[useCurrentUser] API call error:", error);
      }
      
      // Fallback: try to decode JWT if available
      if (token) {
        try {
          const parts = token.split(".");
          if (parts.length !== 3) {
            throw new Error("Invalid token format");
          }
          
          const payload = JSON.parse(atob(parts[1]));
          console.log("[useCurrentUser] Using JWT fallback, decoded payload:", payload.email);
          
          // Check if token is expired
          if (payload.exp && payload.exp * 1000 < Date.now()) {
            console.error("[useCurrentUser] Token expired");
            localStorage.removeItem("token");
            throw new Error("Token expired");
          }
          
          return {
            id: payload.id,
            email: payload.email,
            clientId: payload.clientId,
            role: payload.role || "owner", // Default to owner if not set
          } as CurrentUser;
        } catch (error) {
          // If decoding fails, throw error
          console.error("[useCurrentUser] JWT decode failed:", error);
          throw new Error("Failed to decode token");
        }
      }
      
      throw new Error("No authentication token");
    },
    retry: false,
  });
}

export function useUserPermissions() {
  const { data: user } = useCurrentUser();
  
  return useQuery<UserPermission[]>({
    queryKey: ["user-permissions", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/users/${user.id}/permissions`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: !!user?.id && (user.role === "editor" || user.role === "viewer"),
  });
}

export function useHasAccessToAssessment(assessmentId: string | null | undefined): boolean {
  const { data: user } = useCurrentUser();
  const { data: permissions = [] } = useUserPermissions();
  
  if (!user || !assessmentId) return false;
  
  // Owners and Admins have access to all assessments
  if (user.role === "owner" || user.role === "admin") {
    return true;
  }
  
  // Editors and Viewers need explicit permission
  return permissions.some(
    (p) => p.resourceType === "assessment" && p.resourceId === assessmentId
  );
}

export function useCanEditAssessment(assessmentId: string | null | undefined): boolean {
  const { data: user } = useCurrentUser();
  const { data: permissions = [] } = useUserPermissions();
  
  if (!user || !assessmentId) return false;
  
  // Owners and Admins can edit all assessments
  if (user.role === "owner" || user.role === "admin") {
    return true;
  }
  
  // Editors can edit assessments they have access to
  if (user.role === "editor") {
    return permissions.some(
      (p) => p.resourceType === "assessment" && p.resourceId === assessmentId
    );
  }
  
  // Viewers cannot edit
  return false;
}

export function useCanReviewAssessment(assessmentId: string | null | undefined): boolean {
  const { data: user } = useCurrentUser();
  const { data: permissions = [] } = useUserPermissions();
  
  if (!user) return false;
  
  // Owners and Admins can review all assessments (even without assessmentId)
  if (user.role === "owner" || user.role === "admin") {
    return true;
  }
  
  // If no assessmentId provided, only owners/admins can review
  if (!assessmentId) {
    return false;
  }
  
  // Editors and Viewers can review assessments they have access to
  if (user.role === "editor" || user.role === "viewer") {
    return permissions.some(
      (p) => p.resourceType === "assessment" && p.resourceId === assessmentId
    );
  }
  
  return false;
}

