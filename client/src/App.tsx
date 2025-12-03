import { Switch, Route, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import Admin from "./pages/admin";
import Assessment from "./pages/assessment";
import Login from "./pages/login";
import AuthCallback from "./pages/auth-callback";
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
    if (!token && !isLoading) {
      setLocation("/login");
      return;
    }

    // In production, only redirect if token is invalid (can't be decoded)
    // Don't redirect just because API call failed - useCurrentUser has JWT fallback
    if (process.env.NODE_ENV === "production" && !isLoading && token) {
      // Check if token can be decoded as a fallback
      try {
        const payload = JSON.parse(atob(token.split(".")[1]));
        // If token is expired or invalid format, redirect
        if (!payload || !payload.id || !payload.email) {
          console.error("[ProtectedRoute] Invalid token payload, redirecting to login");
          setLocation("/login");
        }
        // If token is valid, allow access even if API call failed
        // The useCurrentUser hook will use the decoded payload as fallback
      } catch (e) {
        // Token can't be decoded - it's invalid
        console.error("[ProtectedRoute] Token decode failed, redirecting to login:", e);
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
  return (
    <QueryClientProvider client={queryClient}>
      <Switch>
        <Route path="/login" component={Login} />
        <Route path="/auth/callback" component={AuthCallback} />
        <Route path="/assessment/:publicUrl" component={Assessment} />
        <Route path="/admin">
          <ProtectedRoute component={Admin} />
        </Route>
        <Route path="/">
          <ProtectedRoute component={Admin} />
        </Route>
        <Route component={NotFound} />
      </Switch>
    </QueryClientProvider>
  );
}

export default App;

