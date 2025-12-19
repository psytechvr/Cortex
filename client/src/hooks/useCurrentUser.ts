import { useQuery } from "@tanstack/react-query";

export interface CurrentUser {
  id: string;
  email: string;
  clientId: string;
  role: "owner" | "admin" | "editor" | "viewer" | "super-admin";
  clientRole?: string;
  firstName?: string;
  lastName?: string;
  isSuperAdmin?: boolean;
  availableClients?: Array<{ id: string; name: string; role: string }>;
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
      
      // Only log in development mode to reduce console noise
      if (import.meta.env.DEV) {
        console.log("[useCurrentUser] Fetching user, token exists:", !!token);
      }
      
      if (token) {
        if (import.meta.env.DEV) {
          console.log("[useCurrentUser] Token preview:", `${token.substring(0, 30)}... (length: ${token.length})`);
          // Check token format
          const parts = token.split(".");
          console.log("[useCurrentUser] Token parts:", parts.length);
          if (parts.length === 3) {
            try {
              const payload = JSON.parse(atob(parts[1]));
              console.log("[useCurrentUser] Token payload:", { id: payload.id, email: payload.email, exp: payload.exp });
            } catch (e) {
              console.error("[useCurrentUser] Failed to decode token payload:", e);
            }
          }
        }
      }
      
      // In development, try to fetch from API first (handles mock user)
      // If no token, still try the API (development mode may not require token)
      try {
        const headers: HeadersInit = {};
        if (token) {
          headers.Authorization = `Bearer ${token}`;
          if (import.meta.env.DEV) {
            console.log("[useCurrentUser] Sending Authorization header:", `Bearer ${token.substring(0, 30)}...`);
          }
        } else {
          // Only log warning in development - 401 is expected when not logged in
          if (import.meta.env.DEV) {
            console.warn("[useCurrentUser] No token, making request without Authorization header");
          }
        }
        
        const res = await fetch("/api/admin/users/me", { headers });
        
        if (import.meta.env.DEV) {
          console.log("[useCurrentUser] Response status:", res.status, res.statusText);
        }
        
        if (res.ok) {
          const user = await res.json();
          if (import.meta.env.DEV) {
            console.log("[useCurrentUser] User fetched from API:", user.email);
          }
          return user;
        }
        
        // Only log errors in development - 401 is expected when not logged in
        if (import.meta.env.DEV) {
          try {
            const errorData = await res.json();
            console.warn("[useCurrentUser] API call failed:", res.status, errorData);
          } catch (e) {
            console.warn("[useCurrentUser] API call failed:", res.status, res.statusText);
          }
        }
      } catch (error) {
        // Only log errors in development
        if (import.meta.env.DEV) {
          console.warn("[useCurrentUser] API call error:", error);
        }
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
  
  // Get user role (prefer clientRole over role)
  const userRole = user.clientRole || user.role;
  
  // Owners, Admins, and Editors have access to all assessments
  if (userRole === "owner" || userRole === "admin" || userRole === "editor") {
    return true;
  }
  
  // Viewers need explicit permission
  return permissions.some(
    (p) => p.resourceType === "assessment" && p.resourceId === assessmentId
  );
}

export function useCanEditAssessment(assessmentId: string | null | undefined): boolean {
  const { data: user } = useCurrentUser();
  const { data: permissions = [] } = useUserPermissions();
  
  if (!user || !assessmentId) return false;
  
  // Get user role (prefer clientRole over role)
  const userRole = user.clientRole || user.role;
  
  // Owners, Admins, and Editors can edit all assessments
  if (userRole === "owner" || userRole === "admin" || userRole === "editor") {
    return true;
  }
  
  // Viewers cannot edit
  return false;
}

export function useCanReviewAssessment(assessmentId: string | null | undefined): boolean {
  const { data: user } = useCurrentUser();
  const { data: permissions = [] } = useUserPermissions();
  
  if (!user) return false;
  
  // Get user role (prefer clientRole over role)
  const userRole = user.clientRole || user.role;
  
  // Owners, Admins, and Editors can review all assessments (even without assessmentId)
  if (userRole === "owner" || userRole === "admin" || userRole === "editor") {
    return true;
  }
  
  // If no assessmentId provided, only owners/admins/editors can review
  if (!assessmentId) {
    return false;
  }
  
  // Viewers can review assessments they have access to
  if (userRole === "viewer") {
    return permissions.some(
      (p) => p.resourceType === "assessment" && p.resourceId === assessmentId
    );
  }
  
  return false;
}

