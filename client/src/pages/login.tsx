import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useCurrentUser } from "../hooks/useCurrentUser";

export default function Login() {
  const [, setLocation] = useLocation();
  const { data: currentUser } = useCurrentUser();
  const [error, setError] = useState<string | null>(null);

  // Check for error in URL params
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errorParam = params.get("error");
    const detailsParam = params.get("details");
    
    if (errorParam === "auth_failed") {
      setError(detailsParam ? decodeURIComponent(detailsParam) : "Authentication failed. Please try again.");
    } else if (errorParam === "user_not_registered") {
      setError(detailsParam ? decodeURIComponent(detailsParam) : "Your account is not registered. Please contact your administrator to be added to the platform.");
    } else if (errorParam === "no_user") {
      setError("User not found. Please contact an administrator.");
    } else if (errorParam === "server_error") {
      setError("Server error. Please try again later.");
    } else if (errorParam === "domain_not_allowed") {
      setError("Your email domain is not authorized to access this platform. Please contact an administrator.");
    } else if (errorParam === "invalid_state") {
      setError("Session expired. Please try logging in again.");
    } else if (errorParam === "database_error" || errorParam === "database_timeout") {
      setError("Database connection issue. Please try again in a moment.");
    }
  }, []);

  // Redirect if already logged in (only if token exists)
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (token && currentUser) {
      setLocation("/admin");
    }
  }, [currentUser, setLocation]);

  const handleGoogleLogin = () => {
    // Check if user has a preferred client stored
    const preferredClientId = localStorage.getItem("selectedClientId");
    const loginUrl = preferredClientId 
      ? `/api/auth/login?preferredClientId=${encodeURIComponent(preferredClientId)}`
      : "/api/auth/login";
    window.location.href = loginUrl;
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl p-8 w-full max-w-md">
        <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-gray-900 mb-2">Cortex</h1>
          <p className="text-gray-600">Sign in to continue</p>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-sm text-red-800">{error}</p>
          </div>
        )}

        <button
          onClick={handleGoogleLogin}
          className="w-full flex items-center justify-center gap-3 px-4 py-3 bg-white text-gray-700 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors shadow-sm font-medium"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          <span>Sign in with Google</span>
        </button>

        {process.env.NODE_ENV === "development" && (
          <div className="mt-6 pt-6 border-t border-gray-200">
            <p className="text-xs text-gray-500 text-center">
              Development mode: Mock authentication is enabled
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

