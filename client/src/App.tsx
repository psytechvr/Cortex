import { Switch, Route, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import "./lib/i18n"; // Initialize i18n
import { I18nProvider } from "./contexts/I18nContext";
import Admin from "./pages/admin";
import Assessment from "./pages/assessment";
import Login from "./pages/login";
import AuthCallback from "./pages/auth-callback";
import SelectClient from "./pages/select-client";
import NotFound from "./pages/not-found";
import { useCurrentUser } from "./hooks/useCurrentUser";
import { useEffect } from "react";

// Protected route component
function ProtectedRoute({ component: Component }: { component: React.ComponentType<any> }) {
  const { data: currentUser, isLoading } = useCurrentUser();
  const [, setLocation] = useLocation();

  useEffect(() => {
    // Check if token exists - if not, redirect to login (even in dev mode after logout)
    const token = localStorage.getItem("token");
    console.log("[ProtectedRoute] Token check:", token ? "exists" : "missing", "isLoading:", isLoading);
    
    if (!token && !isLoading) {
      console.log("[ProtectedRoute] No token and not loading, redirecting to login");
      setLocation("/login");
      return;
    }

    // In production, only redirect if token is completely invalid (can't be decoded at all)
    // Don't redirect just because API call failed - useCurrentUser has JWT fallback
    if (process.env.NODE_ENV === "production" && !isLoading && token) {
      // Check if token can be decoded as a fallback
      try {
        // JWT format: header.payload.signature
        const parts = token.split(".");
        if (parts.length !== 3) {
          console.error("[ProtectedRoute] Invalid token format (not 3 parts), redirecting to login");
          setLocation("/login");
          return;
        }
        
        const payload = JSON.parse(atob(parts[1]));
        console.log("[ProtectedRoute] Token decoded successfully, payload:", { id: payload.id, email: payload.email });
        
        // Check if token is expired (if exp field exists)
        if (payload.exp && payload.exp * 1000 < Date.now()) {
          console.error("[ProtectedRoute] Token expired, redirecting to login");
          localStorage.removeItem("token");
          setLocation("/login");
          return;
        }
        
        // If token is expired or invalid format, redirect
        if (!payload || !payload.id || !payload.email) {
          console.error("[ProtectedRoute] Invalid token payload (missing id or email), redirecting to login");
          setLocation("/login");
          return;
        }
        
        // If token is valid, allow access even if API call failed
        // The useCurrentUser hook will use the decoded payload as fallback
        console.log("[ProtectedRoute] Token is valid, allowing access");
      } catch (e) {
        // Token can't be decoded - it's invalid
        console.error("[ProtectedRoute] Token decode failed, redirecting to login:", e);
        localStorage.removeItem("token");
        setLocation("/login");
      }
    }
  }, [isLoading, setLocation]);

  // Show loading while checking auth
  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  // Check if token exists - if not, don't render (will redirect)
  const token = localStorage.getItem("token");
  if (!token) {
    return null; // Will redirect to login
  }

  // Allow access if token exists and is valid
  // The useCurrentUser hook will handle API errors and use JWT fallback if needed
  // We already checked token validity in useEffect above
  return <Component />;
}

function App() {
  // Log route changes for debugging
  useEffect(() => {
    const logRoute = () => {
      console.log("[App] Current route:", window.location.pathname, window.location.search);
    };
    logRoute();
    window.addEventListener("popstate", logRoute);
    return () => window.removeEventListener("popstate", logRoute);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <Switch>
          <Route path="/login" component={Login} />
          <Route path="/auth/callback" component={AuthCallback} />
          <Route path="/select-client" component={SelectClient} />
          <Route path="/assessment/:publicUrl" component={Assessment} />
          <Route path="/admin">
            <ProtectedRoute component={Admin} />
          </Route>
          <Route path="/">
            <ProtectedRoute component={Admin} />
          </Route>
          <Route component={NotFound} />
        </Switch>
      </I18nProvider>
    </QueryClientProvider>
  );
}

export default App;

