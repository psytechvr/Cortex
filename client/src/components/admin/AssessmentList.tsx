import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18n from "../../lib/i18n";
import { FileText, Clock } from "lucide-react";
import type { Assessment } from "@shared/schema";

interface AssessmentWithMetadata extends Assessment {
  submissionCount: number;
  lastActivity: Date | null;
}

interface AssessmentListProps {
  onSelectAssessment: (assessment: Assessment) => void;
}

export default function AssessmentList({ onSelectAssessment }: AssessmentListProps) {
  const { t } = useTranslation();

  const { data: assessments = [], isLoading, error } = useQuery<AssessmentWithMetadata[]>({
    queryKey: ["assessments-list"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch("/api/admin/assessments/list", { headers });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to fetch assessments" }));
        throw new Error(error.error || "Failed to fetch assessments");
      }
      return res.json();
    },
  });

  const formatDate = (date: Date | string | null | undefined): string => {
    if (!date) return "";
    const d = typeof date === "string" ? new Date(date) : date;
    const currentLanguage = i18n.language || 'en';
    // Map i18n language codes to locale codes
    const localeMap: Record<string, string> = {
      'en': 'en-US',
      'es': 'es-ES',
      'fr': 'fr-FR',
      'de': 'de-DE',
      'pt': 'pt-PT',
      'ja': 'ja-JP',
      'zh-CN': 'zh-CN'
    };
    const locale = localeMap[currentLanguage] || 'en-US';
    return d.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
  };

  const formatLastActivity = (date: Date | string | null | undefined): string => {
    if (!date) return t("assessmentList.never");
    const d = typeof date === "string" ? new Date(date) : date;
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return t("assessmentList.justNow");
    if (diffMins < 60) return t("assessmentList.minutesAgo", { count: diffMins, defaultValue: `${diffMins} min ago` });
    if (diffHours < 24) return t("assessmentList.hoursAgo", { count: diffHours, defaultValue: `${diffHours} hour${diffHours !== 1 ? "s" : ""} ago` });
    if (diffDays < 7) return t("assessmentList.daysAgo", { count: diffDays, defaultValue: `${diffDays} day${diffDays !== 1 ? "s" : ""} ago` });
    return formatDate(d);
  };

  if (isLoading) {
    return (
      <div className="flex-1 bg-gray-50 flex items-center justify-center" style={{ minHeight: 'calc(100vh - 200px)' }}>
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600">{t("assessmentList.loading")}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 bg-gray-50 flex items-center justify-center">
        <div className="text-center text-gray-500">
          <p className="text-lg font-medium mb-2">{t("assessmentList.errorLoading")}</p>
          <p className="text-sm">{error instanceof Error ? error.message : t("assessmentList.errorUnknown")}</p>
        </div>
      </div>
    );
  }

  if (assessments.length === 0) {
    return (
      <div className="flex-1 bg-gray-50 flex items-center justify-center">
        <div className="text-center text-gray-500">
          <FileText className="w-16 h-16 mx-auto mb-4 text-gray-400" />
          <p className="text-lg font-medium mb-2">{t("assessmentList.noAssessments")}</p>
          <p className="text-sm">{t("assessmentList.noAssessmentsHint")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="w-full max-w-7xl p-6 m-auto">
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("assessmentList.testName")}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("assessmentList.dateCreated")}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("assessmentList.lastActivity")}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("assessmentList.submissions")}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("assessmentList.status")}
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {assessments.map((assessment) => (
                <tr
                  key={assessment.id}
                  onClick={() => onSelectAssessment(assessment)}
                  className="hover:bg-gray-50 cursor-pointer transition-colors"
                >
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <FileText className="w-5 h-5 text-gray-400 mr-2" />
                      <div className="text-sm font-medium text-gray-900">{assessment.name}</div>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {formatDate(assessment.createdAt)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    <div className="flex items-center">
                      <Clock className="w-4 h-4 mr-1 text-gray-400" />
                      {formatLastActivity(assessment.lastActivity)}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {assessment.submissionCount || 0}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span
                      className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${
                        assessment.status === "published"
                          ? "bg-green-100 text-green-800"
                          : "bg-gray-100 text-gray-800"
                      }`}
                    >
                      {assessment.status === "published"
                        ? t("projectManager.status.published")
                        : t("projectManager.status.draft")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

