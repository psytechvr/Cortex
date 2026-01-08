import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { TrendingUp, BarChart3, FileText, Download, RefreshCw, Users, DollarSign, CreditCard, FileCheck, Activity, Home } from "lucide-react";
import { useSuperAdmin } from "../../hooks/useSuperAdmin";
import { useCurrentUser } from "../../hooks/useCurrentUser";

interface AnalyticsPageProps {
  onNavigateHome?: () => void;
  onToggleAssessments?: () => void;
  showAssessmentsButton?: boolean;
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

export default function AnalyticsPage({ onNavigateHome, onToggleAssessments, showAssessmentsButton }: AnalyticsPageProps) {
  const { t } = useTranslation();
  const { isSuperAdmin } = useSuperAdmin();
  const { data: currentUser } = useCurrentUser();
  const queryClient = useQueryClient();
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToCheckRefresh"));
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToRefresh"));
      return res.json();
    },
    onMutate: () => {
      setIsRefreshing(true);
    },
    onSuccess: () => {
      // Invalidate all analytics queries to refetch
      queryClient.invalidateQueries({ queryKey: ["analytics-summary"] });
      queryClient.invalidateQueries({ queryKey: ["analytics-trends"] });
      queryClient.invalidateQueries({ queryKey: ["analytics-assessments"] });
      queryClient.invalidateQueries({ queryKey: ["analytics-export"] });
      queryClient.invalidateQueries({ queryKey: ["super-admin-analytics-clients"] });
      queryClient.invalidateQueries({ queryKey: ["super-admin-analytics-time-series"] });
      setTimeout(() => {
        setIsRefreshing(false);
      }, 1000);
    },
    onError: () => {
      setIsRefreshing(false);
    },
  });

  // Auto-trigger refresh if needed
  useEffect(() => {
    if (refreshStatus?.needs_refresh && !isRefreshing && !refreshMutation.isPending) {
      refreshMutation.mutate();
    }
  }, [refreshStatus, isRefreshing, refreshMutation]);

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
      if (!res.ok) throw new Error(t("analytics.errors.failedToFetchSummary"));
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToFetchTrends"));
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToFetchAssessments"));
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToFetchExport"));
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToFetchClients"));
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
      if (!res.ok) throw new Error(t("analytics.errors.failedToFetchTimeSeries"));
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
        { id: "summary", label: t("analytics.tabs.summary"), icon: BarChart3 },
        { id: "trends", label: t("analytics.tabs.trends"), icon: TrendingUp },
        { id: "clients", label: t("analytics.tabs.clients"), icon: Users },
      ]
    : [
        { id: "summary", label: t("analytics.tabs.summary"), icon: BarChart3 },
        { id: "trends", label: t("analytics.tabs.trends"), icon: TrendingUp },
        { id: "assessments", label: t("analytics.tabs.assessments"), icon: FileText },
        { id: "export", label: t("analytics.tabs.export"), icon: Download },
      ];

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Persistent Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex-shrink-0">
        <div className="flex items-center gap-2">
          <img 
            src="/faro-logo.png" 
            alt="Faro" 
            className="h-auto"
            style={{ width: '174px' }}
          />
          {onNavigateHome && (
            <button
              onClick={onNavigateHome}
              className="p-2 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors flex-shrink-0 z-50 relative"
              title="Return to home"
            >
              <Home className="w-5 h-5 text-gray-600" />
            </button>
          )}
          {showAssessmentsButton && onToggleAssessments && (
            <button
              onClick={onToggleAssessments}
              className="px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors flex items-center gap-2 z-50 relative"
              title="Toggle Assessments"
            >
              <span className="text-sm font-medium text-gray-700">Assessments</span>
            </button>
          )}
        </div>
      </div>

      {/* Content Area */}
      <div className="flex flex-col flex-1 overflow-hidden">
        {/* Title and Refresh */}
        <div className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-gray-900">{t("analytics.title")}</h2>
          <div className="flex items-center gap-2">
            {isRefreshing && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>{t("analytics.refreshing")}</span>
              </div>
            )}
            <button
              onClick={() => refreshMutation.mutate()}
              disabled={isRefreshing}
              className="px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`} />
              {t("analytics.refresh")}
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 bg-white px-6">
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
        <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
          {isSuperAdmin ? (
            <>
              {/* Super-Admin Summary */}
              {activeTab === "summary" && (
                <div>
                  {clientsLoading ? (
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="bg-blue-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-blue-600 mb-2">
                          <Users className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.superAdmin.summary.totalClients")}</span>
                        </div>
                        <p className="text-2xl font-bold text-blue-900">{clientsData?.length || 0}</p>
                      </div>
                      <div className="bg-green-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-green-600 mb-2">
                          <CreditCard className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.superAdmin.summary.totalCreditsSpent")}</span>
                        </div>
                        <p className="text-2xl font-bold text-green-900">
                          {clientsData?.reduce((sum, c) => sum + (c.total_credits_spent || 0), 0).toLocaleString() || 0}
                        </p>
                      </div>
                      <div className="bg-purple-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-purple-600 mb-2">
                          <DollarSign className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.superAdmin.summary.totalRevenue")}</span>
                        </div>
                        <p className="text-2xl font-bold text-purple-900">
                          ${(clientsData?.reduce((sum, c) => sum + (parseFloat(String(c.total_money_spent || 0)) || 0), 0) || 0).toFixed(2)}
                        </p>
                      </div>
                      <div className="bg-orange-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-orange-600 mb-2">
                          <FileText className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.superAdmin.summary.totalAssessments")}</span>
                        </div>
                        <p className="text-2xl font-bold text-orange-900">
                          {clientsData?.reduce((sum, c) => sum + (c.total_assessments_created || 0), 0).toLocaleString() || 0}
                        </p>
                      </div>
                      <div className="bg-indigo-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-indigo-600 mb-2">
                          <FileCheck className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.superAdmin.summary.totalSubmissions")}</span>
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
                    <label className="block text-sm font-medium text-gray-700 mb-2">{t("analytics.superAdmin.trends.filterByClient")}</label>
                    <select
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                      className="w-full md:w-64 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      <option value="">{t("analytics.superAdmin.trends.allClients")}</option>
                      {clientsData?.map((client) => (
                        <option key={client.client_id} value={client.client_id}>
                          {client.client_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {timeSeriesLoading ? (
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600 mb-4">{t("analytics.superAdmin.trends.timeSeriesData")}</p>
                      <div className="space-y-2">
                        {timeSeriesData?.slice(0, 30).map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between p-2 bg-white rounded">
                            <span className="text-sm text-gray-700">{item.metric_date}</span>
                            <div className="flex gap-4 text-sm">
                              <span>{t("analytics.superAdmin.trends.credits")}: {item.credits_spent}</span>
                              <span>{t("analytics.superAdmin.trends.submissions")}: {item.submissions_completed}</span>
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
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.superAdmin.clients.clientName")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.superAdmin.clients.creditsSpent")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.superAdmin.clients.moneySpent")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.superAdmin.clients.assessments")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.superAdmin.clients.submissions")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.superAdmin.clients.status")}</th>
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
                                  {client.subscription_status || t("analytics.superAdmin.clients.na")}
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
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div className="bg-blue-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-blue-600 mb-2">
                          <CreditCard className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.client.summary.creditsSpentThisMonth")}</span>
                        </div>
                        <p className="text-2xl font-bold text-blue-900">{summaryData?.credits_spent_this_month || 0}</p>
                      </div>
                      <div className="bg-green-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-green-600 mb-2">
                          <DollarSign className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.client.summary.moneySpentThisMonth")}</span>
                        </div>
                        <p className="text-2xl font-bold text-green-900">${(parseFloat(String(summaryData?.money_spent_this_month || 0)) || 0).toFixed(2)}</p>
                      </div>
                      <div className="bg-purple-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-purple-600 mb-2">
                          <FileText className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.client.summary.assessmentsCreated")}</span>
                        </div>
                        <p className="text-2xl font-bold text-purple-900">{summaryData?.assessments_created_this_month || 0}</p>
                      </div>
                      <div className="bg-orange-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-orange-600 mb-2">
                          <FileCheck className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.client.summary.submissionsCompleted")}</span>
                        </div>
                        <p className="text-2xl font-bold text-orange-900">{summaryData?.submissions_completed_this_month || 0}</p>
                      </div>
                      <div className="bg-indigo-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-indigo-600 mb-2">
                          <Activity className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.client.summary.completionRate")}</span>
                        </div>
                        <p className="text-2xl font-bold text-indigo-900">{(parseFloat(String(summaryData?.completion_rate_percent || 0)) || 0).toFixed(1)}%</p>
                      </div>
                      <div className="bg-teal-50 p-4 rounded-lg">
                        <div className="flex items-center gap-2 text-teal-600 mb-2">
                          <CreditCard className="w-5 h-5" />
                          <span className="text-sm font-medium">{t("analytics.client.summary.currentCreditBalance")}</span>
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
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <p className="text-sm text-gray-600 mb-4">{t("analytics.client.trends.last30Days")}</p>
                      <div className="space-y-2">
                        {trendsData?.map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between p-2 bg-white rounded">
                            <span className="text-sm text-gray-700">{item.metric_date}</span>
                            <div className="flex gap-4 text-sm">
                              <span>{t("analytics.client.trends.credits")}: {item.credits_spent}</span>
                              <span>{t("analytics.client.trends.submissions")}: {item.submissions_completed}</span>
                              <span>{t("analytics.client.trends.assessments")}: {item.assessments_created}</span>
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
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.assessments.assessmentName")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.assessments.submissions")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.assessments.completed")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.assessments.completionRate")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.assessments.avgScore")}</th>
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
                                  : t("analytics.client.assessments.na")}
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
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("analytics.client.export.dateFrom")}</label>
                        <input
                          type="date"
                          value={exportFilters.dateFrom}
                          onChange={(e) => setExportFilters({ ...exportFilters, dateFrom: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("analytics.client.export.dateTo")}</label>
                        <input
                          type="date"
                          value={exportFilters.dateTo}
                          onChange={(e) => setExportFilters({ ...exportFilters, dateTo: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("analytics.client.export.status")}</label>
                        <select
                          value={exportFilters.status}
                          onChange={(e) => setExportFilters({ ...exportFilters, status: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        >
                          <option value="">{t("analytics.client.export.all")}</option>
                          <option value="in_progress">{t("analytics.client.export.inProgress")}</option>
                          <option value="reviewed">{t("analytics.client.export.reviewed")}</option>
                          <option value="abandoned">{t("analytics.client.export.abandoned")}</option>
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
                        {t("analytics.client.export.downloadCSV")}
                      </button>
                    </div>
                  </div>
                  {exportLoading ? (
                    <div className="text-center py-8 text-gray-500">{t("analytics.loading")}</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.export.assessment")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.export.email")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.export.name")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.export.status")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.export.score")}</th>
                            <th className="px-4 py-3 text-left font-medium text-gray-700">{t("analytics.client.export.submitted")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {exportData?.data.map((row) => (
                            <tr key={row.submission_id} className="hover:bg-gray-50">
                              <td className="px-4 py-3">{row.assessment_name}</td>
                              <td className="px-4 py-3">{row.email || t("analytics.client.assessments.na")}</td>
                              <td className="px-4 py-3">
                                {row.first_name || row.last_name
                                  ? `${row.first_name || ""} ${row.last_name || ""}`.trim()
                                  : t("analytics.client.assessments.na")}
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
                                {row.total_score !== null ? `${row.total_score}/${row.max_score}` : t("analytics.client.assessments.na")}
                              </td>
                              <td className="px-4 py-3">{row.submitted_at ? new Date(row.submitted_at).toLocaleDateString() : t("analytics.client.assessments.na")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {exportData && exportData.total > exportFilters.limit && (
                        <div className="mt-4 flex items-center justify-between">
                          <p className="text-sm text-gray-600">
                            {t("analytics.client.export.showing", {
                              from: exportFilters.offset + 1,
                              to: Math.min(exportFilters.offset + exportFilters.limit, exportData.total),
                              total: exportData.total
                            })}
                          </p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setExportFilters({ ...exportFilters, offset: Math.max(0, exportFilters.offset - exportFilters.limit) })}
                              disabled={exportFilters.offset === 0}
                              className="px-3 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                            >
                              {t("analytics.client.export.previous")}
                            </button>
                            <button
                              onClick={() => setExportFilters({ ...exportFilters, offset: exportFilters.offset + exportFilters.limit })}
                              disabled={exportFilters.offset + exportFilters.limit >= exportData.total}
                              className="px-3 py-1 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                            >
                              {t("analytics.client.export.next")}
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

