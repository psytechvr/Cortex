import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X, Building2, Users, CreditCard, Settings, Plus, Edit2, Trash2, Key, DollarSign, Save } from "lucide-react";
import ConfirmModal from "../common/ConfirmModal";
import AlertModal from "../common/AlertModal";

interface Client {
  id: string;
  name: string;
  description?: string;
  active: boolean;
  subscription?: {
    id: string;
    planId: string;
    status: string;
    billingCycle: string;
    plan?: {
      id: string;
      name: string;
      monthlyCredits: number;
    };
  } | null;
  credits?: {
    balance: number;
    lastRefillAt: string | null;
    nextRefillAt: string | null;
  };
}

interface SubscriptionPlan {
  id: string;
  name: string;
  monthlyCredits: number;
  priceMonthly?: number;
  priceYearly?: number;
  active: boolean;
}

interface ClientUser {
  id: string;
  userId: string;
  clientId: string;
  role: string;
  user: {
    id: string;
    email: string;
    firstName?: string;
    lastName?: string;
  };
}

interface CreditTransaction {
  id: string;
  type: "refill" | "purchase" | "deduction" | "adjustment";
  amount: number;
  balanceAfter: number;
  description?: string;
  createdAt: string;
}

interface BlockCreditCost {
  id: string;
  blockType: string;
  creditCost: number;
}

interface ProctoringCreditCost {
  id: string;
  feature: string;
  creditCost: number;
}

interface ClientManagementModalProps {
  onClose: () => void;
  initialSection?: "clients" | "plans" | "credit-config";
}

export default function ClientManagementModal({ onClose, initialSection = "clients" }: ClientManagementModalProps) {
  const [activeSection, setActiveSection] = useState<"clients" | "plans" | "credit-config">(initialSection);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [clientTab, setClientTab] = useState<"overview" | "users" | "credits" | "subscription">("overview");
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [showEditClient, setShowEditClient] = useState(false);
  const [showCreatePlan, setShowCreatePlan] = useState(false);
  const [showEditPlan, setShowEditPlan] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientDescription, setNewClientDescription] = useState("");
  const [creditAdjustment, setCreditAdjustment] = useState({ amount: 0, description: "" });
  const [alert, setAlert] = useState<{ message: string; variant?: "success" | "error" | "warning" | "info" } | null>(null);

  const queryClient = useQueryClient();
  const token = localStorage.getItem("token");

  // Fetch all clients
  const { data: clients = [], isLoading: clientsLoading } = useQuery<Client[]>({
    queryKey: ["super-admin-clients"],
    queryFn: async () => {
      const res = await fetch("/api/super-admin/clients", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch clients");
      return res.json();
    },
  });

  // Fetch subscription plans
  const { data: plans = [] } = useQuery<SubscriptionPlan[]>({
    queryKey: ["subscription-plans"],
    queryFn: async () => {
      const res = await fetch("/api/super-admin/plans", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch plans");
      return res.json();
    },
  });

  // Fetch client users
  const { data: clientUsers = [] } = useQuery<ClientUser[]>({
    queryKey: ["client-users", selectedClient?.id],
    queryFn: async () => {
      if (!selectedClient) return [];
      const res = await fetch(`/api/super-admin/clients/${selectedClient.id}/users`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch client users");
      return res.json();
    },
    enabled: !!selectedClient && clientTab === "users",
  });

  // Fetch client credits and transactions
  const { data: creditsData } = useQuery<{ credits: Client["credits"]; transactions: CreditTransaction[] }>({
    queryKey: ["client-credits", selectedClient?.id],
    queryFn: async () => {
      if (!selectedClient) return { credits: null, transactions: [] };
      const res = await fetch(`/api/super-admin/clients/${selectedClient.id}/credits`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch credits");
      return res.json();
    },
    enabled: !!selectedClient && clientTab === "credits",
  });

  // Fetch credit costs
  const { data: creditCosts } = useQuery<{ blocks: BlockCreditCost[]; proctoring: ProctoringCreditCost[] }>({
    queryKey: ["credit-costs"],
    queryFn: async () => {
      const res = await fetch("/api/super-admin/credit-costs", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch credit costs");
      return res.json();
    },
    enabled: activeSection === "credit-config",
  });

  // Create client mutation
  const createClientMutation = useMutation({
    mutationFn: async (data: { name: string; description?: string }) => {
      const res = await fetch("/api/super-admin/clients", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to create client");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["super-admin-clients"] });
      setShowCreateClient(false);
      setNewClientName("");
      setNewClientDescription("");
      setAlert({ message: "Client created successfully", variant: "success" });
    },
  });

  // Update client mutation
  const updateClientMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<Client> }) => {
      const res = await fetch(`/api/super-admin/clients/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to update client");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["super-admin-clients"] });
      setShowEditClient(false);
      setAlert({ message: "Client updated successfully", variant: "success" });
    },
  });

  // Adjust credits mutation
  const adjustCreditsMutation = useMutation({
    mutationFn: async ({ clientId, amount, description }: { clientId: string; amount: number; description?: string }) => {
      const res = await fetch(`/api/super-admin/clients/${clientId}/credits/adjust`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ amount, description }),
      });
      if (!res.ok) throw new Error("Failed to adjust credits");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["client-credits", selectedClient?.id] });
      queryClient.invalidateQueries({ queryKey: ["super-admin-clients"] });
      setCreditAdjustment({ amount: 0, description: "" });
      setAlert({ message: "Credits adjusted successfully", variant: "success" });
    },
  });

  // Update subscription mutation
  const updateSubscriptionMutation = useMutation({
    mutationFn: async ({ clientId, planId, billingCycle }: { clientId: string; planId: string; billingCycle: string }) => {
      const res = await fetch(`/api/super-admin/clients/${clientId}/subscription`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ planId, billingCycle }),
      });
      if (!res.ok) throw new Error("Failed to update subscription");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["super-admin-clients"] });
      queryClient.invalidateQueries({ queryKey: ["client-credits", selectedClient?.id] });
      setAlert({ message: "Subscription updated successfully", variant: "success" });
    },
  });

  // Update credit costs mutation
  const updateCreditCostsMutation = useMutation({
    mutationFn: async ({ type, costs }: { type: "blocks" | "proctoring"; costs: Array<{ blockType?: string; feature?: string; creditCost: number }> }) => {
      const res = await fetch(`/api/super-admin/credit-costs/${type}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ costs }),
      });
      if (!res.ok) throw new Error("Failed to update credit costs");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-costs"] });
      setAlert({ message: "Credit costs updated successfully", variant: "success" });
    },
  });

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  const blockTypes = [
    "multiple_choice",
    "multi_select",
    "free_text",
    "audio_response",
    "video_response",
    "media_stimulus",
    "coding_block",
    "latex_block",
    "comparison_block",
  ];

  const proctoringFeatures = ["video_proctoring", "liveness_check"];

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-7xl h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <h2 className="text-2xl font-bold text-gray-900">Client Management</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Main Content with Sidebar */}
        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar */}
          <aside className="w-64 border-r border-gray-200 bg-gray-50 flex-shrink-0 overflow-y-auto">
            <nav className="p-4 space-y-1">
              <button
                onClick={() => {
                  setActiveSection("clients");
                  setSelectedClient(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  activeSection === "clients"
                    ? "bg-blue-100 text-blue-700"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <Building2 className="w-4 h-4" />
                Clients
              </button>
              <button
                onClick={() => {
                  setActiveSection("plans");
                  setSelectedClient(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  activeSection === "plans"
                    ? "bg-blue-100 text-blue-700"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <CreditCard className="w-4 h-4" />
                Plans
              </button>
              <button
                onClick={() => {
                  setActiveSection("credit-config");
                  setSelectedClient(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  activeSection === "credit-config"
                    ? "bg-blue-100 text-blue-700"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <DollarSign className="w-4 h-4" />
                Credit Configuration
              </button>
            </nav>
          </aside>

          {/* Content Area */}
          <main className="flex-1 overflow-y-auto p-6">
            {activeSection === "clients" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-xl font-semibold text-gray-900">Clients</h3>
                  <button
                    onClick={() => setShowCreateClient(true)}
                    className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Create Client
                  </button>
                </div>

                {clientsLoading ? (
                  <div className="text-center py-12 text-gray-500">Loading clients...</div>
                ) : clients.length === 0 ? (
                  <div className="text-center py-12 text-gray-500">No clients found</div>
                ) : (
                  <div className="space-y-4">
                    {clients.map((client) => (
                      <div
                        key={client.id}
                        className="border border-gray-200 rounded-lg p-4 hover:border-blue-300 transition-colors cursor-pointer"
                        onClick={() => {
                          setSelectedClient(client);
                          setClientTab("overview");
                        }}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <h4 className="font-semibold text-gray-900">{client.name}</h4>
                            {client.description && (
                              <p className="text-sm text-gray-500 mt-1">{client.description}</p>
                            )}
                            <div className="flex items-center gap-4 mt-2 text-sm text-gray-600">
                              <span>Plan: {client.subscription?.plan?.name || "No plan"}</span>
                              <span>Credits: {client.credits?.balance || 0}</span>
                              <span className={`px-2 py-1 rounded ${client.active ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                                {client.active ? "Active" : "Inactive"}
                              </span>
                            </div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedClient(client);
                              setClientTab("overview");
                            }}
                            className="px-3 py-1 text-sm text-blue-600 hover:bg-blue-50 rounded"
                          >
                            View Details
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSection === "plans" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-xl font-semibold text-gray-900">Subscription Plans</h3>
                  <button
                    onClick={() => setShowCreatePlan(true)}
                    className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Create Plan
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {plans.map((plan) => (
                    <div key={plan.id} className="border border-gray-200 rounded-lg p-4">
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="font-semibold text-gray-900">{plan.name}</h4>
                        <span className={`px-2 py-1 rounded text-xs ${plan.active ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-700"}`}>
                          {plan.active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <p className="text-2xl font-bold text-blue-600">{plan.monthlyCredits}</p>
                      <p className="text-sm text-gray-500">credits/month</p>
                      {plan.priceMonthly && (
                        <p className="text-sm text-gray-600 mt-2">
                          ${(plan.priceMonthly / 100).toFixed(2)}/month
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeSection === "credit-config" && creditCosts && (
              <div className="space-y-6">
                <h3 className="text-xl font-semibold text-gray-900">Credit Cost Configuration</h3>

                {/* Block Costs */}
                <div className="border border-gray-200 rounded-lg p-4">
                  <h4 className="font-semibold text-gray-900 mb-4">Block Credit Costs</h4>
                  <div className="space-y-2">
                    {blockTypes.map((blockType) => {
                      const cost = creditCosts.blocks.find((c) => c.blockType === blockType);
                      return (
                        <div key={blockType} className="flex items-center justify-between py-2 border-b border-gray-100">
                          <span className="text-sm text-gray-700 capitalize">{blockType.replace(/_/g, " ")}</span>
                          <input
                            type="number"
                            min="0"
                            defaultValue={cost?.creditCost || 1}
                            className="w-20 px-2 py-1 border border-gray-300 rounded text-sm"
                            onBlur={async (e) => {
                              const newCost = parseInt(e.target.value) || 1;
                              await updateCreditCostsMutation.mutateAsync({
                                type: "blocks",
                                costs: [{ blockType, creditCost: newCost }],
                              });
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Proctoring Costs */}
                <div className="border border-gray-200 rounded-lg p-4">
                  <h4 className="font-semibold text-gray-900 mb-4">Proctoring Credit Costs</h4>
                  <div className="space-y-2">
                    {proctoringFeatures.map((feature) => {
                      const cost = creditCosts.proctoring.find((c) => c.feature === feature);
                      return (
                        <div key={feature} className="flex items-center justify-between py-2 border-b border-gray-100">
                          <span className="text-sm text-gray-700 capitalize">{feature.replace(/_/g, " ")}</span>
                          <input
                            type="number"
                            min="0"
                            defaultValue={cost?.creditCost || 1}
                            className="w-20 px-2 py-1 border border-gray-300 rounded text-sm"
                            onBlur={async (e) => {
                              const newCost = parseInt(e.target.value) || 1;
                              await updateCreditCostsMutation.mutateAsync({
                                type: "proctoring",
                                costs: [{ feature, creditCost: newCost }],
                              });
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Client Details Modal */}
            {selectedClient && (
              <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
                <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl h-[90vh] flex flex-col">
                  <div className="flex items-center justify-between p-6 border-b border-gray-200">
                    <h3 className="text-xl font-semibold text-gray-900">{selectedClient.name}</h3>
                    <button
                      onClick={() => setSelectedClient(null)}
                      className="text-gray-400 hover:text-gray-600"
                    >
                      <X className="w-6 h-6" />
                    </button>
                  </div>

                  {/* Tabs */}
                  <div className="border-b border-gray-200 px-6">
                    <div className="flex space-x-4">
                      {(["overview", "users", "credits", "subscription"] as const).map((tab) => (
                        <button
                          key={tab}
                          onClick={() => setClientTab(tab)}
                          className={`px-4 py-2 border-b-2 font-medium text-sm ${
                            clientTab === tab
                              ? "border-blue-600 text-blue-600"
                              : "border-transparent text-gray-500 hover:text-gray-700"
                          }`}
                        >
                          {tab.charAt(0).toUpperCase() + tab.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-6">
                    {clientTab === "overview" && (
                      <div className="space-y-4">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
                          <input
                            type="text"
                            defaultValue={selectedClient.name}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                            onBlur={(e) => {
                              updateClientMutation.mutate({
                                id: selectedClient.id,
                                data: { name: e.target.value },
                              });
                            }}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                          <textarea
                            defaultValue={selectedClient.description || ""}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                            rows={3}
                            onBlur={(e) => {
                              updateClientMutation.mutate({
                                id: selectedClient.id,
                                data: { description: e.target.value },
                              });
                            }}
                          />
                        </div>
                        <div>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={selectedClient.active}
                              onChange={(e) => {
                                updateClientMutation.mutate({
                                  id: selectedClient.id,
                                  data: { active: e.target.checked },
                                });
                              }}
                            />
                            <span className="text-sm font-medium text-gray-700">Active</span>
                          </label>
                        </div>
                      </div>
                    )}

                    {clientTab === "users" && (
                      <div className="space-y-4">
                        <div className="text-sm text-gray-600">
                          {clientUsers.length} user(s) in this client
                        </div>
                        <div className="space-y-2">
                          {clientUsers.map((cu) => (
                            <div key={cu.id} className="border border-gray-200 rounded-lg p-3">
                              <div className="flex items-center justify-between">
                                <div>
                                  <p className="font-medium">{cu.user.email}</p>
                                  <p className="text-sm text-gray-500">Role: {cu.role}</p>
                                </div>
                                <select
                                  value={cu.role}
                                  onChange={async (e) => {
                                    const res = await fetch(`/api/super-admin/clients/${selectedClient.id}/users/${cu.userId}`, {
                                      method: "PUT",
                                      headers: {
                                        "Content-Type": "application/json",
                                        Authorization: `Bearer ${token}`,
                                      },
                                      body: JSON.stringify({ role: e.target.value }),
                                    });
                                    if (res.ok) {
                                      queryClient.invalidateQueries({ queryKey: ["client-users", selectedClient.id] });
                                    }
                                  }}
                                  className="px-2 py-1 border border-gray-300 rounded text-sm"
                                >
                                  <option value="owner">Owner</option>
                                  <option value="admin">Admin</option>
                                  <option value="editor">Editor</option>
                                  <option value="viewer">Viewer</option>
                                </select>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {clientTab === "credits" && creditsData && (
                      <div className="space-y-4">
                        <div className="border border-gray-200 rounded-lg p-4">
                          <h4 className="font-semibold text-gray-900 mb-2">Current Balance</h4>
                          <p className="text-3xl font-bold text-blue-600">{creditsData.credits?.balance || 0}</p>
                          <p className="text-sm text-gray-500 mt-1">
                            Next refill: {creditsData.credits?.nextRefillAt ? new Date(creditsData.credits.nextRefillAt).toLocaleDateString() : "N/A"}
                          </p>
                        </div>

                        <div className="border border-gray-200 rounded-lg p-4">
                          <h4 className="font-semibold text-gray-900 mb-4">Adjust Credits</h4>
                          <div className="space-y-3">
                            <div>
                              <label className="block text-sm font-medium text-gray-700 mb-1">Amount</label>
                              <input
                                type="number"
                                value={creditAdjustment.amount || ""}
                                onChange={(e) => setCreditAdjustment({ ...creditAdjustment, amount: parseInt(e.target.value) || 0 })}
                                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                                placeholder="Enter amount (positive or negative)"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                              <input
                                type="text"
                                value={creditAdjustment.description}
                                onChange={(e) => setCreditAdjustment({ ...creditAdjustment, description: e.target.value })}
                                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                                placeholder="Optional description"
                              />
                            </div>
                            <button
                              onClick={() => {
                                adjustCreditsMutation.mutate({
                                  clientId: selectedClient.id,
                                  amount: creditAdjustment.amount,
                                  description: creditAdjustment.description,
                                });
                              }}
                              className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                            >
                              Adjust Credits
                            </button>
                          </div>
                        </div>

                        <div className="border border-gray-200 rounded-lg p-4">
                          <h4 className="font-semibold text-gray-900 mb-4">Transaction History</h4>
                          <div className="space-y-2 max-h-64 overflow-y-auto">
                            {creditsData.transactions.map((tx) => (
                              <div key={tx.id} className="flex items-center justify-between py-2 border-b border-gray-100 text-sm">
                                <div>
                                  <p className="font-medium">{tx.description || tx.type}</p>
                                  <p className="text-gray-500 text-xs">{new Date(tx.createdAt).toLocaleString()}</p>
                                </div>
                                <div className="text-right">
                                  <p className={`font-medium ${tx.amount > 0 ? "text-green-600" : "text-red-600"}`}>
                                    {tx.amount > 0 ? "+" : ""}{tx.amount}
                                  </p>
                                  <p className="text-gray-500 text-xs">Balance: {tx.balanceAfter}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {clientTab === "subscription" && (
                      <div className="space-y-4">
                        <div className="border border-gray-200 rounded-lg p-4">
                          <h4 className="font-semibold text-gray-900 mb-4">Current Subscription</h4>
                          {selectedClient.subscription ? (
                            <div className="space-y-3">
                              <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Plan</label>
                                <select
                                  value={selectedClient.subscription.planId}
                                  onChange={async (e) => {
                                    await updateSubscriptionMutation.mutateAsync({
                                      clientId: selectedClient.id,
                                      planId: e.target.value,
                                      billingCycle: selectedClient.subscription?.billingCycle || "monthly",
                                    });
                                  }}
                                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                                >
                                  {plans.map((plan) => (
                                    <option key={plan.id} value={plan.id}>
                                      {plan.name} ({plan.monthlyCredits} credits/month)
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">Billing Cycle</label>
                                <select
                                  value={selectedClient.subscription.billingCycle}
                                  onChange={async (e) => {
                                    await updateSubscriptionMutation.mutateAsync({
                                      clientId: selectedClient.id,
                                      planId: selectedClient.subscription!.planId,
                                      billingCycle: e.target.value,
                                    });
                                  }}
                                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                                >
                                  <option value="monthly">Monthly</option>
                                  <option value="yearly">Yearly</option>
                                </select>
                              </div>
                              <div className="text-sm text-gray-600">
                                <p>Status: {selectedClient.subscription.status}</p>
                                <p>Period End: {new Date(selectedClient.subscription.currentPeriodEnd).toLocaleDateString()}</p>
                              </div>
                            </div>
                          ) : (
                            <div>
                              <p className="text-gray-500 mb-4">No subscription assigned</p>
                              <select
                                onChange={async (e) => {
                                  if (e.target.value) {
                                    await updateSubscriptionMutation.mutateAsync({
                                      clientId: selectedClient.id,
                                      planId: e.target.value,
                                      billingCycle: "monthly",
                                    });
                                  }
                                }}
                                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                                defaultValue=""
                              >
                                <option value="">Select a plan...</option>
                                {plans.map((plan) => (
                                  <option key={plan.id} value={plan.id}>
                                    {plan.name} ({plan.monthlyCredits} credits/month)
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Create Client Modal */}
            {showCreateClient && (
              <ConfirmModal
                title="Create Client"
                message=""
                onConfirm={() => {
                  createClientMutation.mutate({
                    name: newClientName,
                    description: newClientDescription || undefined,
                  });
                }}
                onCancel={() => {
                  setShowCreateClient(false);
                  setNewClientName("");
                  setNewClientDescription("");
                }}
                confirmText="Create"
                cancelText="Cancel"
              >
                <div className="space-y-4 mt-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
                    <input
                      type="text"
                      value={newClientName}
                      onChange={(e) => setNewClientName(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                      placeholder="Client name"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                    <textarea
                      value={newClientDescription}
                      onChange={(e) => setNewClientDescription(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                      rows={3}
                      placeholder="Optional description"
                    />
                  </div>
                </div>
              </ConfirmModal>
            )}
          </main>
        </div>

        {/* Alert Modal */}
        {alert && (
          <AlertModal
            message={alert.message}
            variant={alert.variant}
            onClose={() => setAlert(null)}
          />
        )}
      </div>
    </div>
  );
}

