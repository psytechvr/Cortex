import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import ProjectManager from "@/components/admin/ProjectManager";
import AssessmentBuilder from "@/components/builder/AssessmentBuilder";
import type { Assessment } from "@shared/schema";

export default function Admin() {
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [openInReviewMode, setOpenInReviewMode] = useState(false);
  const [builderSidebarCollapsed, setBuilderSidebarCollapsed] = useState(false);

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
      <div className="flex flex-1 overflow-hidden min-h-0">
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
          builderSidebarCollapsed={builderSidebarCollapsed}
          onToggleBuilderSidebar={() => setBuilderSidebarCollapsed(!builderSidebarCollapsed)}
          selectedAssessment={selectedAssessment}
        />
        {selectedAssessment && (
          <div className="flex-1 flex overflow-hidden min-h-0">
            <AssessmentBuilder 
              assessment={selectedAssessment} 
              initialView={openInReviewMode ? "review" : "builder"}
              onClose={() => {
                setSelectedAssessment(null);
                setOpenInReviewMode(false);
              }}
              builderSidebarCollapsed={builderSidebarCollapsed}
              onToggleBuilderSidebar={() => setBuilderSidebarCollapsed(!builderSidebarCollapsed)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
