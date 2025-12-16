import { useState } from "react";
import { AssessmentSubmission } from "@shared/schema";
import SubmissionsTable from "./SubmissionsTable";
import ReviewerView from "./ReviewerView";
import { useCurrentUser, useCanReviewAssessment } from "../../hooks/useCurrentUser";
import AlertModal from "../common/AlertModal";

interface ReviewPageProps {
  assessmentId?: string;
}

export default function ReviewPage({ assessmentId }: ReviewPageProps) {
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
      <div className="p-6">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Review Submissions</h1>
          <p className="text-gray-600 mt-1">Review and score assessment submissions</p>
        </div>
        <div className="flex items-center justify-center h-64">
          <div className="text-gray-500">Loading permissions...</div>
        </div>
      </div>
    );
  }

  // Only show access denied if user is loaded and doesn't have access
  if (currentUser && !hasAccess) {
    return (
      <div className="p-6">
        <AlertModal
          isOpen={true}
          onClose={() => {}}
          title="Access Denied"
          message="You do not have permission to review submissions for this assessment. Only users with explicit access or Owners/Admins can review assessments."
          variant="error"
        />
      </div>
    );
  }

  return (
    <div className="p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Review Submissions</h1>
        <p className="text-gray-600 mt-1">Review and score assessment submissions</p>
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
  );
}

