import { useEffect } from "react";
import { useLocation } from "wouter";

export default function AuthCallback() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    console.log("[AuthCallback] Component mounted");
    console.log("[AuthCallback] Current URL:", window.location.href);
    console.log("[AuthCallback] Search params:", window.location.search);
    
    // Get token from URL params
    const params = new URLSearchParams(window.location.search);
    let token = params.get("token");

    console.log("[AuthCallback] Token from URL (raw):", token ? `${token.substring(0, 50)}... (length: ${token?.length})` : "none");

    // URL decode the token if it was encoded
    if (token) {
      try {
        token = decodeURIComponent(token);
        console.log("[AuthCallback] Token after decode:", `${token.substring(0, 50)}... (length: ${token.length})`);
      } catch (e) {
        console.warn("[AuthCallback] Failed to decode token, using as-is:", e);
      }
    }

    console.log("[AuthCallback] Final token:", token ? `${token.substring(0, 20)}... (length: ${token.length})` : "none");

    if (token) {
      // Validate token format (should be a JWT with 3 parts)
      const parts = token.split(".");
      if (parts.length !== 3) {
        console.error("[AuthCallback] Invalid token format, expected 3 parts, got:", parts.length);
        setLocation("/login?error=invalid_token");
        return;
      }

      // Store token in localStorage
      localStorage.setItem("token", token);
      console.log("[AuthCallback] Token stored in localStorage");
      
      // Small delay to ensure localStorage is written before redirect
      setTimeout(() => {
        console.log("[AuthCallback] Redirecting to /admin");
        setLocation("/admin");
      }, 100);
    } else {
      // No token, redirect to login
      console.error("[AuthCallback] No token in URL, redirecting to login");
      setLocation("/login?error=no_token");
    }
  }, [setLocation]);

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
        <p className="text-gray-600">Completing sign in...</p>
      </div>
    </div>
  );
}

