import { useQuery } from "@tanstack/react-query";
import { CreditCard, AlertTriangle } from "lucide-react";
import { useCurrentUser } from "../../hooks/useCurrentUser";

interface ClientCredits {
  balance: number;
  lastRefillAt: string | null;
  nextRefillAt: string | null;
}

export default function CreditBalance() {
  const { data: currentUser } = useCurrentUser();
  const token = localStorage.getItem("token");

  const { data: credits, isLoading } = useQuery<ClientCredits>({
    queryKey: ["client-credits", currentUser?.clientId],
    queryFn: async () => {
      if (!currentUser?.clientId) return { balance: 0, lastRefillAt: null, nextRefillAt: null };
      
      const res = await fetch(`/api/admin/credits`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        // If endpoint doesn't exist yet, return default
        return { balance: 0, lastRefillAt: null, nextRefillAt: null };
      }
      const data = await res.json();
      return data.credits || { balance: 0, lastRefillAt: null, nextRefillAt: null };
    },
    enabled: !!currentUser?.clientId,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="border border-gray-200 rounded-lg p-4 bg-white">
        <div className="flex items-center gap-2 text-gray-500">
          <CreditCard className="w-4 h-4" />
          <span className="text-sm">Loading credits...</span>
        </div>
      </div>
    );
  }

  const balance = credits?.balance || 0;
  const isLow = balance < 10; // Consider low if less than 10 credits

  return (
    <div className={`border rounded-lg p-4 bg-white ${isLow ? "border-yellow-300 bg-yellow-50" : "border-gray-200"}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className={`w-4 h-4 ${isLow ? "text-yellow-600" : "text-gray-600"}`} />
          <div>
            <p className="text-xs text-gray-500">Credits</p>
            <p className={`text-lg font-semibold ${isLow ? "text-yellow-700" : "text-gray-900"}`}>
              {balance}
            </p>
          </div>
        </div>
        {isLow && (
          <div className="flex items-center gap-1 text-yellow-600">
            <AlertTriangle className="w-4 h-4" />
            <span className="text-xs">Low</span>
          </div>
        )}
      </div>
      {credits?.nextRefillAt && (
        <p className="text-xs text-gray-500 mt-2">
          Next refill: {new Date(credits.nextRefillAt).toLocaleDateString()}
        </p>
      )}
    </div>
  );
}

