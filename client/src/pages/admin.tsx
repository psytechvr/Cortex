import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X, Home } from "lucide-react";
import ProjectManager from "@/components/admin/ProjectManager";
import AssessmentBuilder from "@/components/builder/AssessmentBuilder";
import AnalyticsPage from "@/components/admin/AnalyticsPage";
import type { Assessment } from "@shared/schema";

export default function Admin() {
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [openInReviewMode, setOpenInReviewMode] = useState(false);
  const [assessmentsListCollapsed, setAssessmentsListCollapsed] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);

  // Initialize dev client in development only
  useQuery({
    queryKey: ["dev-init"],
    queryFn: async () => {
      // In development mode, initialize dev client
      try {
        const res = await fetch("/api/dev/init", { method: "POST" });
        if (res.ok) {
          const data = await res.json();
          console.log("Dev client initialized:", data);
        } else if (res.status === 404) {
          // Endpoint doesn't exist (expected in production), silently ignore
        }
      } catch (error) {
        // Silently fail if endpoint doesn't exist (production)
        // Don't log errors for missing endpoints
      }
      return null;
    },
    retry: false,
    enabled: import.meta.env.DEV, // Only run in development (Vite env var)
  });

  // Test API connection
  useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const res = await fetch("/api/health");
      const data = await res.json();
      return data;
    },
  });

  return (
    <div className="h-screen bg-gray-50 flex flex-col overflow-hidden">
      {/* Header with Logo, Home Button, and Assessments Button - spans full width */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex-shrink-0 relative w-full min-h-[80px]">
        {/* Logo and navigation buttons at upper left */}
        <div className="flex items-center gap-2">
          <img 
            src="/faro-logo.png" 
            alt="Faro" 
            className="h-auto"
            style={{ width: '174px' }}
          />
          <button
            onClick={() => {
              setSelectedAssessment(null);
              setOpenInReviewMode(false);
            }}
            className="p-2 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors flex-shrink-0 z-50 relative"
            title="Return to home"
          >
            <Home className="w-5 h-5 text-gray-600" />
          </button>
          {!selectedAssessment && !showAnalytics && (
            <button
              onClick={() => setAssessmentsListCollapsed(!assessmentsListCollapsed)}
              className="px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors flex items-center gap-2 z-50 relative"
              title={assessmentsListCollapsed ? "Show Assessments" : "Hide Assessments"}
            >
              <span className="text-sm font-medium text-gray-700">Assessments</span>
            </button>
          )}
        </div>
      </div>
      
      {/* Content Area - below header */}
      <div className="flex flex-1 overflow-hidden min-h-0 relative">
        <ProjectManager 
          onSelectAssessment={(assessment, options) => {
            if (assessment) {
              setSelectedAssessment(assessment);
              setOpenInReviewMode(options?.openInReview || false);
            } else {
              // Clear selection to return to home
              setSelectedAssessment(null);
              setOpenInReviewMode(false);
            }
          }}
          selectedAssessment={selectedAssessment}
          assessmentsListCollapsed={assessmentsListCollapsed}
          setAssessmentsListCollapsed={setAssessmentsListCollapsed}
          showAnalytics={showAnalytics}
          setShowAnalytics={setShowAnalytics}
        />
        {selectedAssessment && (
          <div 
            className="absolute inset-0 bg-white z-40 flex" 
            style={{ left: '220px' }}
          >
            <AssessmentBuilder 
              assessment={selectedAssessment} 
              initialView={openInReviewMode ? "review" : "builder"}
              onClose={() => {
                setSelectedAssessment(null);
                setOpenInReviewMode(false);
              }}
            />
          </div>
        )}
        {showAnalytics && (
          <div 
            className="absolute inset-0 bg-white z-40 flex" 
            style={{ left: '220px' }}
          >
            <AnalyticsPage 
              onNavigateHome={() => {
                setShowAnalytics(false);
                setSelectedAssessment(null);
                setOpenInReviewMode(false);
              }}
              onToggleAssessments={() => setAssessmentsListCollapsed(!assessmentsListCollapsed)}
              showAssessmentsButton={true}
            />
          </div>
        )}
      </div>
    </div>
  );
}
