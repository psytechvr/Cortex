import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AssessmentSubmission } from "@shared/schema";
import { Home } from "lucide-react";
import SubmissionsTable from "./SubmissionsTable";
import ReviewerView from "./ReviewerView";
import { useCurrentUser, useCanReviewAssessment } from "../../hooks/useCurrentUser";
import AlertModal from "../common/AlertModal";

interface ReviewPageProps {
  assessmentId?: string;
  onBackToBuilder?: () => void;
  onNavigateHome?: () => void;
  onToggleAssessments?: () => void;
  showAssessmentsButton?: boolean;
}

export default function ReviewPage({ assessmentId, onBackToBuilder, onNavigateHome, onToggleAssessments, showAssessmentsButton }: ReviewPageProps) {
  const { t } = useTranslation();
  const [selectedSubmission, setSelectedSubmission] = useState<AssessmentSubmission | null>(null);
  const { data: currentUser, isLoading: userLoading } = useCurrentUser();
  const canReview = useCanReviewAssessment(assessmentId);
  
  // Get user role (prefer clientRole over role)
  const userRole = currentUser?.clientRole || currentUser?.role;
  
  // Owners, Admins, and Editors can always review, even without a specific assessmentId
  const isOwnerAdminOrEditor = userRole === "owner" || userRole === "admin" || userRole === "editor";
  const hasAccess = isOwnerAdminOrEditor || canReview;

  // Show loading state while checking permissions (but don't block rendering)
  // If user is loading, assume access is granted (will be checked once loaded)
  if (userLoading) {
    return (
      <div className="flex flex-col h-full">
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
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mb-6">
            <h1 className="text-2xl font-bold text-gray-900">{t("review.title")}</h1>
            <p className="text-gray-600 mt-1">{t("review.subtitle")}</p>
          </div>
          <div className="flex items-center justify-center h-64">
            <div className="text-gray-500">{t("review.loadingPermissions")}</div>
          </div>
        </div>
      </div>
    );
  }

  // Only show access denied if user is loaded and doesn't have access
  if (currentUser && !hasAccess) {
    return (
      <div className="flex flex-col h-full">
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
        <div className="flex-1 overflow-y-auto p-6">
          <AlertModal
            isOpen={true}
            onClose={() => {}}
            title={t("review.accessDenied")}
            message={t("review.accessDeniedMessage")}
            variant="error"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Persistent Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex-shrink-0">
        <div className="flex items-center justify-between">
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
          {onBackToBuilder && (
            <button
              onClick={onBackToBuilder}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
            >
              {t("review.backToBuilder")}
            </button>
          )}
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900">{t("review.title")}</h1>
          <p className="text-gray-600 mt-1">{t("review.subtitle")}</p>
        </div>

        <SubmissionsTable
          assessmentId={assessmentId}
          onSelectSubmission={setSelectedSubmission}
        />

        {selectedSubmission && (
          <ReviewerView
            submission={selectedSubmission}
            assessmentId={selectedSubmission.assessmentId}
            onClose={() => setSelectedSubmission(null)}
          />
        )}
      </div>
    </div>
  );
}

