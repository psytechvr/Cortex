import { useEffect, useState } from "react";
import { useLocation } from "wouter";

export default function AuthCallback() {
  const [, setLocation] = useLocation();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    console.log("[AuthCallback] Component mounted");
    console.log("[AuthCallback] Current URL:", window.location.href);
    console.log("[AuthCallback] Search params:", window.location.search);
    
    const params = new URLSearchParams(window.location.search);
    const sessionToken = params.get("sessionToken");
    const urlToken = params.get("token");

    // Primary method: Fetch token from session using sessionToken
    if (sessionToken) {
      console.log("[AuthCallback] Session token found, fetching from server");
      fetch(`/api/auth/token?sessionToken=${encodeURIComponent(sessionToken)}`)
        .then(async (res) => {
          console.log("[AuthCallback] Token fetch response status:", res.status);
          
          if (!res.ok) {
            const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
            console.error("[AuthCallback] Token fetch failed:", res.status, errorData);
            throw new Error(errorData.error || "Failed to fetch token");
          }
          
          const data = await res.json();
          const token = data.token;
          
          if (!token) {
            throw new Error("No token in response");
          }
          
          console.log("[AuthCallback] Token received from server, length:", token.length);
          return token;
        })
        .then((token) => {
          // Validate token format (should be a JWT with 3 parts)
          const parts = token.split(".");
          if (parts.length !== 3) {
            throw new Error(`Invalid token format, expected 3 parts, got: ${parts.length}`);
          }
          
          // Store token in localStorage
          localStorage.setItem("token", token);
          console.log("[AuthCallback] Token stored in localStorage");
          
          // Small delay to ensure localStorage is written before redirect
          setTimeout(() => {
            console.log("[AuthCallback] Redirecting to /admin");
            setLocation("/admin");
          }, 100);
        })
        .catch((error) => {
          console.error("[AuthCallback] Error fetching token from session:", error);
          setError(error.message || "Failed to retrieve token");
          // Fallback to URL token if available
          if (urlToken) {
            console.log("[AuthCallback] Falling back to URL token");
            handleUrlToken(urlToken);
          } else {
            console.error("[AuthCallback] No fallback token available, redirecting to login");
            setLocation("/login?error=token_fetch_failed");
          }
        });
      return;
    }
    
    // Fallback method: Extract token from URL parameter (for backwards compatibility)
    if (urlToken) {
      console.log("[AuthCallback] URL token found, using fallback method");
      handleUrlToken(urlToken);
      return;
    }
    
    // No token found in either method
    console.error("[AuthCallback] No token found in URL (neither sessionToken nor token)");
    setError("No authentication token found");
    setLocation("/login?error=no_token");
    
    function handleUrlToken(token: string) {
      console.log("[AuthCallback] Processing URL token, length:", token.length);
      
      // URL decode the token if it was encoded
      try {
        token = decodeURIComponent(token);
        console.log("[AuthCallback] Token after decode, length:", token.length);
      } catch (e) {
        console.warn("[AuthCallback] Failed to decode token, using as-is:", e);
      }
      
      // Validate token format (should be a JWT with 3 parts)
      const parts = token.split(".");
      if (parts.length !== 3) {
        console.error("[AuthCallback] Invalid token format, expected 3 parts, got:", parts.length);
        setError("Invalid token format");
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
    }
  }, [setLocation]);

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="text-center">
        {error ? (
          <>
            <div className="text-red-600 mb-4">
              <svg className="w-12 h-12 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p className="text-red-600 mb-2">Error: {error}</p>
            <p className="text-gray-600 text-sm">Redirecting to login...</p>
          </>
        ) : (
          <>
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
            <p className="text-gray-600">Completing sign in...</p>
          </>
        )}
      </div>
    </div>
  );
}

