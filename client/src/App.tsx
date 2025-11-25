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

    // In production, also check if user is authenticated
    if (process.env.NODE_ENV === "production" && !isLoading && !currentUser && token) {
      // Token exists but user fetch failed - might be invalid token
      setLocation("/login");
    }
  }, [currentUser, isLoading, setLocation]);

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

  // In development, allow access if token exists (mock user will be returned)
  // In production, require authenticated user
  if (process.env.NODE_ENV === "production" && !currentUser) {
    return null; // Will redirect to login
  }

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

