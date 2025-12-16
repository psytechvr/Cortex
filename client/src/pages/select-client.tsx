import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Building2, Loader2 } from "lucide-react";

interface Client {
  id: string;
  name: string;
  role: string;
}

export default function SelectClient() {
  const [, setLocation] = useLocation();
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);

  useEffect(() => {
    // Fetch available clients
    fetch("/api/auth/clients")
      .then(async (res) => {
        if (!res.ok) {
          const errorData = await res.json().catch(() => ({ error: "Failed to fetch clients" }));
          throw new Error(errorData.error || "Failed to fetch clients");
        }
        return res.json();
      })
      .then((data) => {
        setClients(data.clients || []);
        setLoading(false);
      })
      .catch((err) => {
        console.error("[SelectClient] Error fetching clients:", err);
        setError(err.message || "Failed to load clients");
        setLoading(false);
      });
  }, []);

  const handleSelectClient = async (clientId: string) => {
    setSelecting(clientId);
    try {
      const res = await fetch("/api/auth/switch-client", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ clientId }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to switch client" }));
        throw new Error(errorData.error || "Failed to switch client");
      }

      const data = await res.json();
      
      // Store token in localStorage
      if (data.token) {
        localStorage.setItem("token", data.token);
        // Store selected client ID for future logins
        localStorage.setItem("selectedClientId", clientId);
      }

      // Redirect to admin
      setTimeout(() => {
        setLocation("/admin");
      }, 100);
    } catch (err: any) {
      console.error("[SelectClient] Error switching client:", err);
      setError(err.message || "Failed to switch client");
      setSelecting(null);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 w-full max-w-md text-center">
          <Loader2 className="w-12 h-12 text-blue-600 animate-spin mx-auto mb-4" />
          <p className="text-gray-600">Loading clients...</p>
        </div>
      </div>
    );
  }

  if (error && clients.length === 0) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 w-full max-w-md">
          <div className="text-center">
            <div className="text-red-600 mb-4">
              <svg className="w-12 h-12 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p className="text-red-600 mb-4">{error}</p>
            <button
              onClick={() => setLocation("/login")}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              Back to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl p-8 w-full max-w-2xl">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-900 mb-2">Select Client</h1>
          <p className="text-gray-600">You have access to multiple clients. Please select which one you'd like to access.</p>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-sm text-red-800">{error}</p>
          </div>
        )}

        <div className="space-y-3">
          {clients.map((client) => (
            <button
              key={client.id}
              onClick={() => handleSelectClient(client.id)}
              disabled={selecting !== null}
              className={`w-full flex items-center justify-between p-4 rounded-lg border-2 transition-all ${
                selecting === client.id
                  ? "border-blue-500 bg-blue-50 cursor-wait"
                  : selecting !== null
                  ? "border-gray-200 bg-gray-50 cursor-not-allowed opacity-50"
                  : "border-gray-200 bg-white hover:border-blue-500 hover:bg-blue-50"
              }`}
            >
              <div className="flex items-center gap-3">
                <Building2 className="w-6 h-6 text-gray-600" />
                <div className="text-left">
                  <p className="font-medium text-gray-900">{client.name}</p>
                  <p className="text-sm text-gray-500 capitalize">Role: {client.role}</p>
                </div>
              </div>
              {selecting === client.id && (
                <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
              )}
            </button>
          ))}
        </div>

        <div className="mt-6 text-center">
          <button
            onClick={() => setLocation("/login")}
            className="text-sm text-gray-600 hover:text-gray-900"
            disabled={selecting !== null}
          >
            Back to Login
          </button>
        </div>
      </div>
    </div>
  );
}

