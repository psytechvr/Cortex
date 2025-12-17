import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X, TrendingUp, BarChart3, FileText, Download, RefreshCw, Users, DollarSign, CreditCard, FileCheck, Activity } from "lucide-react";
import { useSuperAdmin } from "../../hooks/useSuperAdmin";
import { useCurrentUser } from "../../hooks/useCurrentUser";

interface AnalyticsModalProps {
  onClose: () => void;
}

interface SummaryData {
  current_credit_balance?: number;
  credits_spent_this_month?: number;
  money_spent_this_month?: number;
  assessments_created_this_month?: number;
  submissions_completed_this_month?: number;
  submissions_all_this_month?: number;
  completion_rate_percent?: number;
}

interface TrendData {
  metric_date: string;
  credits_spent: number;
  money_spent: number;
  submissions_completed: number;
  assessments_created: number;
}

interface AssessmentPerformance {
  assessment_id: string;
  assessment_name: string;
  submission_count: number;
  completed_count: number;
  completion_rate_percent: number;
  avg_score: number;
  avg_max_score: number;
}

interface ExportResult {
  submission_id: string;
  assessment_id: string;
  assessment_name: string;
  email: string;
  first_name: string;
  last_name: string;
  status: string;
  progress: number;
  total_score: number;
  max_score: number;
  result: string;
  submitted_at: string;
  created_at: string;
}

interface ClientSummary {
  client_id: string;
  client_name: string;
  total_credits_spent: number;
  total_money_spent: number;
  total_assessments_created: number;
  total_submissions_completed: number;
  total_submissions_all: number;
  current_credit_balance: number;
  subscription_status: string;
}

export default function AnalyticsModal({ onClose }: AnalyticsModalProps) {
  const { t } = useTranslation();
  const { isSuperAdmin } = useSuperAdmin();
  const { data: currentUser } = useCurrentUser();
  const [activeTab, setActiveTab] = useState<"summary" | "trends" | "assessments" | "export" | "clients">("summary");
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Check if analytics need refresh
  const { data: refreshStatus } = useQuery({
    queryKey: ["analytics-refresh-status"],
    queryFn: async () => {
      if (isSuperAdmin) return null; // Super-admin doesn't need refresh check
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/analytics/check-refresh", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to check refresh status");
      return res.json();
    },
    enabled: !isSuperAdmin,
    refetchOnWindowFocus: false,
  });

  // Trigger refresh if needed
  const refreshMutation = useMutation({
    mutationFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/analytics/refresh", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to trigger refresh");
      return res.json();
    },
    onSuccess: () => {
      setIsRefreshing(true);
      // Wait a bit then refetch data
      setTimeout(() => {
        setIsRefreshing(false);
        // Invalidate queries to refetch data
        window.location.reload(); // Simple approach - could use queryClient.invalidateQueries
      }, 2000);
    },
  });

  // Auto-trigger refresh if needed
  useEffect(() => {
    if (refreshStatus?.needs_refresh && !isRefreshing && !refreshMutation.isPending) {
      refreshMutation.mutate();
    }
  }, [refreshStatus]);

  // Client-level summary
  const { data: summaryData, isLoading: summaryLoading } = useQuery<SummaryData>({
    queryKey: ["analytics-summary"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/analytics/summary", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch summary");
      return res.json();
    },
    enabled: !isSuperAdmin && activeTab === "summary",
  });

  // Client-level trends
  const { data: trendsData, isLoading: trendsLoading } = useQuery<TrendData[]>({
    queryKey: ["analytics-trends"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/analytics/trends", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch trends");
      return res.json();
    },
    enabled: !isSuperAdmin && activeTab === "trends",
  });

  // Client-level assessments
  const { data: assessmentsData, isLoading: assessmentsLoading } = useQuery<AssessmentPerformance[]>({
    queryKey: ["analytics-assessments"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/analytics/assessments", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch assessments");
      return res.json();
    },
    enabled: !isSuperAdmin && activeTab === "assessments",
  });

  // Export data
  const [exportFilters, setExportFilters] = useState({
    dateFrom: "",
    dateTo: "",
    assessmentId: "",
    status: "",
    limit: 100,
    offset: 0,
    orderBy: "created_at",
    orderDir: "DESC",
  });

  const { data: exportData, isLoading: exportLoading } = useQuery<{ data: ExportResult[]; total: number }>({
    queryKey: ["analytics-export", exportFilters],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const params = new URLSearchParams();
      if (exportFilters.dateFrom) params.append("dateFrom", exportFilters.dateFrom);
      if (exportFilters.dateTo) params.append("dateTo", exportFilters.dateTo);
      if (exportFilters.assessmentId) params.append("assessmentId", exportFilters.assessmentId);
      if (exportFilters.status) params.append("status", exportFilters.status);
      params.append("limit", exportFilters.limit.toString());
      params.append("offset", exportFilters.offset.toString());
      params.append("orderBy", exportFilters.orderBy);
      params.append("orderDir", exportFilters.orderDir);

      const res = await fetch(`/api/admin/analytics/export?${params.toString()}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch export data");
      return res.json();
    },
    enabled: !isSuperAdmin && activeTab === "export",
  });

  // Super-admin clients
  const { data: clientsData, isLoading: clientsLoading } = useQuery<ClientSummary[]>({
    queryKey: ["super-admin-analytics-clients"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/super-admin/analytics/clients", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch clients");
      return res.json();
    },
    enabled: isSuperAdmin && (activeTab === "clients" || activeTab === "summary"),
  });

  // Super-admin time series
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const { data: timeSeriesData, isLoading: timeSeriesLoading } = useQuery<TrendData[]>({
    queryKey: ["super-admin-analytics-time-series", selectedClientId],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const params = selectedClientId ? `?clientId=${selectedClientId}` : "";
      const res = await fetch(`/api/super-admin/analytics/time-series${params}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch time series");
      return res.json();
    },
    enabled: isSuperAdmin && activeTab === "trends",
  });

  // Download CSV
  const downloadCSV = () => {
    if (!exportData?.data) return;

    const headers = [
      "Submission ID",
      "Assessment ID",
      "Assessment Name",
      "Email",
      "First Name",
      "Last Name",
      "Status",
      "Progress",
      "Total Score",
      "Max Score",
      "Result",
      "Submitted At",
      "Created At",
    ];

    const rows = exportData.data.map((row) => [
      row.submission_id,
      row.assessment_id,
      row.assessment_name,
      row.email || "",
      row.first_name || "",
      row.last_name || "",
      row.status,
      row.progress.toString(),
      row.total_score?.toString() || "",
      row.max_score?.toString() || "",
      row.result || "",
      row.submitted_at || "",
      row.created_at,
    ]);

    const csvContent = [headers, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `assessment-results-${new Date().toISOString().split("T")[0]}.csv`;
    link.click();
  };

  const tabs = isSuperAdmin
    ? [
        { id: "summary", label: "Summary", icon: BarChart3 },
        { id: "trends", label: "Trends", icon: TrendingUp },
        { id: "clients", label: "Clients", icon: Users },
      ]
    : [
        { id: "summary", label: "Summary", icon: BarChart3 },
        { id: "trends", label: "Trends", icon: TrendingUp },
        { id: "assessments", label: "Assessments", icon: FileText },
        { id: "export", label: "Export", icon: Download },
      ];

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-6xl mx-4 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <h2 className="text-xl font-semibold text-gray-900">Analytics</h2>
          <div className="flex items-center gap-2">
            {isRefreshing && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Refreshing...</span>
              </div>
            )}
            <button
              onClick={onClose}
              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 px-6">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-gray-600 hover:text-gray-900 hover:border-gray-300"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {isSuperAdmin ? (
            <>
              {/* Super-Admin Summary */}
              {activeTab === "summary" && (
                <div>
                  {clientsLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="bg-blue-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-blue-600 mb-2">
                          <Users className="w-5 h-5" />
                          <span className="text-sm font-medium">Total Clients</span>
                        </div>
                        <p className="text-2xl font-bold text-blue-900">{clientsData?.length || 0}</p>
                      </div>
                      <div className="bg-green-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-green-600 mb-2">
                          <CreditCard className="w-5 h-5" />
                          <span className="text-sm font-medium">Total Credits Spent</span>
                        </div>
                        <p className="text-2xl font-bold text-green-900">
                          {clientsData?.reduce((sum, c) => sum + (c.total_credits_spent || 0), 0).toLocaleString() || 0}
                        </p>
                      </div>
                      <div className="bg-purple-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-purple-600 mb-2">
                          <DollarSign className="w-5 h-5" />
                          <span className="text-sm font-medium">Total Revenue</span>
                        </div>
                        <p className="text-2xl font-bold text-purple-900">
                          ${(clientsData?.reduce((sum, c) => sum + (parseFloat(String(c.total_money_spent || 0)) || 0), 0) || 0).toFixed(2)}
                        </p>
                      </div>
                      <div className="bg-orange-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-orange-600 mb-2">
                          <FileText className="w-5 h-5" />
                          <span className="text-sm font-medium">Total Assessments</span>
                        </div>
                        <p className="text-2xl font-bold text-orange-900">
                          {clientsData?.reduce((sum, c) => sum + (c.total_assessments_created || 0), 0).toLocaleString() || 0}
                        </p>
                      </div>
                      <div className="bg-indigo-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-indigo-600 mb-2">
                          <FileCheck className="w-5 h-5" />
                          <span className="text-sm font-medium">Total Submissions</span>
                        </div>
                        <p className="text-2xl font-bold text-indigo-900">
                          {clientsData?.reduce((sum, c) => sum + (c.total_submissions_completed || 0), 0).toLocaleString() || 0}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Super-Admin Trends */}
              {activeTab === "trends" && (
                <div>
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-2">Filter by Client (optional)</label>
                    <select
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                      className="w-full md:w-64 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      <option value="">All Clients</option>
                      {clientsData?.map((client) => (
                        <option key={client.client_id} value={client.client_id}>
                          {client.client_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {timeSeriesLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600 mb-4">Time series data (last 90 days)</p>
                      <div className="space-y-2">
                        {timeSeriesData?.slice(0, 30).map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between p-2 bg-white rounded">
                            <span className="text-sm text-gray-700">{item.metric_date}</span>
                            <div className="flex gap-4 text-sm">
                              <span>Credits: {item.credits_spent}</span>
                              <span>Submissions: {item.submissions_completed}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Super-Admin Clients */}
              {activeTab === "clients" && (
                <div>
                  {clientsLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Client Name</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Credits Spent</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Money Spent</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Assessments</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Submissions</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {clientsData?.map((client) => (
                            <tr key={client.client_id} className="hover:bg-gray-50">
                              <td className="px-4 py-3">{client.client_name}</td>
                              <td className="px-4 py-3">{client.total_credits_spent?.toLocaleString() || 0}</td>
                              <td className="px-4 py-3">${(parseFloat(String(client.total_money_spent || 0)) || 0).toFixed(2)}</td>
                              <td className="px-4 py-3">{client.total_assessments_created || 0}</td>
                              <td className="px-4 py-3">{client.total_submissions_completed || 0}</td>
                              <td className="px-4 py-3">
                                <span
                                  className={`px-2 py-1 rounded text-xs ${
                                    client.subscription_status === "active"
                                      ? "bg-green-100 text-green-700"
                                      : "bg-gray-100 text-gray-700"
                                  }`}
                                >
                                  {client.subscription_status || "N/A"}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Client-Level Summary */}
              {activeTab === "summary" && (
                <div>
                  {summaryLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div className="bg-blue-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-blue-600 mb-2">
                          <CreditCard className="w-5 h-5" />
                          <span className="text-sm font-medium">Credits Spent (This Month)</span>
                        </div>
                        <p className="text-2xl font-bold text-blue-900">{summaryData?.credits_spent_this_month || 0}</p>
                      </div>
                      <div className="bg-green-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-green-600 mb-2">
                          <DollarSign className="w-5 h-5" />
                          <span className="text-sm font-medium">Money Spent (This Month)</span>
                        </div>
                        <p className="text-2xl font-bold text-green-900">${(parseFloat(String(summaryData?.money_spent_this_month || 0)) || 0).toFixed(2)}</p>
                      </div>
                      <div className="bg-purple-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-purple-600 mb-2">
                          <FileText className="w-5 h-5" />
                          <span className="text-sm font-medium">Assessments Created</span>
                        </div>
                        <p className="text-2xl font-bold text-purple-900">{summaryData?.assessments_created_this_month || 0}</p>
                      </div>
                      <div className="bg-orange-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-orange-600 mb-2">
                          <FileCheck className="w-5 h-5" />
                          <span className="text-sm font-medium">Submissions Completed</span>
                        </div>
                        <p className="text-2xl font-bold text-orange-900">{summaryData?.submissions_completed_this_month || 0}</p>
                      </div>
                      <div className="bg-indigo-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-indigo-600 mb-2">
                          <Activity className="w-5 h-5" />
                          <span className="text-sm font-medium">Completion Rate</span>
                        </div>
                        <p className="text-2xl font-bold text-indigo-900">{(parseFloat(String(summaryData?.completion_rate_percent || 0)) || 0).toFixed(1)}%</p>
                      </div>
                      <div className="bg-teal-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-teal-600 mb-2">
                          <CreditCard className="w-5 h-5" />
                          <span className="text-sm font-medium">Current Credit Balance</span>
                        </div>
                        <p className="text-2xl font-bold text-teal-900">{summaryData?.current_credit_balance || 0}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Client-Level Trends */}
              {activeTab === "trends" && (
                <div>
                  {trendsLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600 mb-4">Last 30 days trends</p>
                      <div className="space-y-2">
                        {trendsData?.map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between p-2 bg-white rounded">
                            <span className="text-sm text-gray-700">{item.metric_date}</span>
                            <div className="flex gap-4 text-sm">
                              <span>Credits: {item.credits_spent}</span>
                              <span>Submissions: {item.submissions_completed}</span>
                              <span>Assessments: {item.assessments_created}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Client-Level Assessments */}
              {activeTab === "assessments" && (
                <div>
                  {assessmentsLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Assessment Name</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Submissions</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Completed</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Completion Rate</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Avg Score</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {assessmentsData?.map((assessment) => (
                            <tr key={assessment.assessment_id} className="hover:bg-gray-50">
                              <td className="px-4 py-3">{assessment.assessment_name}</td>
                              <td className="px-4 py-3">{assessment.submission_count}</td>
                              <td className="px-4 py-3">{assessment.completed_count}</td>
                              <td className="px-4 py-3">{(parseFloat(String(assessment.completion_rate_percent || 0)) || 0).toFixed(1)}%</td>
                              <td className="px-4 py-3">
                                {assessment.avg_score !== null
                                  ? `${assessment.avg_score}/${assessment.avg_max_score}`
                                  : "N/A"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Client-Level Export */}
              {activeTab === "export" && (
                <div>
                  <div className="mb-6 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Date From</label>
                        <input
                          type="date"
                          value={exportFilters.dateFrom}
                          onChange={(e) => setExportFilters({ ...exportFilters, dateFrom: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Date To</label>
                        <input
                          type="date"
                          value={exportFilters.dateTo}
                          onChange={(e) => setExportFilters({ ...exportFilters, dateTo: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                        <select
                          value={exportFilters.status}
                          onChange={(e) => setExportFilters({ ...exportFilters, status: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        >
                          <option value="">All</option>
                          <option value="in_progress">In Progress</option>
                          <option value="reviewed">Reviewed</option>
                          <option value="abandoned">Abandoned</option>
                        </select>
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <button
                        onClick={downloadCSV}
                        disabled={!exportData?.data || exportData.data.length === 0}
                        className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                      >
                        <Download className="w-4 h-4" />
                        Download CSV
                      </button>
                    </div>
                  </div>
                  {exportLoading ? (
                    <div className="text-center py-8 text-gray-500">Loading...</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Assessment</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Email</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Name</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Status</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Score</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">Submitted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {exportData?.data.map((row) => (
                            <tr key={row.submission_id} className="hover:bg-gray-50">
                              <td className="px-4 py-3">{row.assessment_name}</td>
                              <td className="px-4 py-3">{row.email || "N/A"}</td>
                              <td className="px-4 py-3">
                                {row.first_name || row.last_name
                                  ? `${row.first_name || ""} ${row.last_name || ""}`.trim()
                                  : "N/A"}
                              </td>
                              <td className="px-4 py-3">
                                <span
                                  className={`px-2 py-1 rounded text-xs ${
                                    row.status === "reviewed"
                                      ? "bg-green-100 text-green-700"
                                      : row.status === "in_progress"
                                      ? "bg-yellow-100 text-yellow-700"
                                      : "bg-gray-100 text-gray-700"
                                  }`}
                                >
                                  {row.status}
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                {row.total_score !== null ? `${row.total_score}/${row.max_score}` : "N/A"}
                              </td>
                              <td className="px-4 py-3">{row.submitted_at ? new Date(row.submitted_at).toLocaleDateString() : "N/A"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {exportData && exportData.total > exportFilters.limit && (
                        <div className="mt-4 flex items-center justify-between">
                          <p className="text-sm text-gray-600">
                            Showing {exportFilters.offset + 1}-{Math.min(exportFilters.offset + exportFilters.limit, exportData.total)} of {exportData.total}
                          </p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setExportFilters({ ...exportFilters, offset: Math.max(0, exportFilters.offset - exportFilters.limit) })}
                              disabled={exportFilters.offset === 0}
                              className="px-3 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                            >
                              Previous
                            </button>
                            <button
                              onClick={() => setExportFilters({ ...exportFilters, offset: exportFilters.offset + exportFilters.limit })}
                              disabled={exportFilters.offset + exportFilters.limit >= exportData.total}
                              className="px-3 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

