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
    if (errorParam === "auth_failed") {
      setError("Authentication failed. Please try again.");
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

  const handleAuth0Login = () => {
    window.location.href = "/api/auth/login";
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
          onClick={handleAuth0Login}
          className="w-full flex items-center justify-center gap-3 px-4 py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors shadow-sm font-medium"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
            <path d="M21.98 7.448L19.62 0H4.347L2.02 7.448c-1.352 4.312.03 9.206 3.815 12.015L12.007 24l6.157-4.552c3.785-2.81 5.167-7.708 3.816-12.015zM12 19.552c-1.876 0-3.398-1.517-3.398-3.388 0-1.87 1.522-3.388 3.398-3.388s3.398 1.517 3.398 3.388c0 1.87-1.522 3.388-3.398 3.388zm5.77-5.996H6.232c-.31 0-.585-.28-.585-.626 0-.346.275-.626.585-.626h11.538c.31 0 .585.28.585.626 0 .346-.275.626-.585.626z"/>
          </svg>
          <span>Sign in with Auth0</span>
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

