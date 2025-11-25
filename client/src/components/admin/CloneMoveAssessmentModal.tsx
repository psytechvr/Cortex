import { useState } from "react";
import { X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { Campaign, Project, Assessment } from "@shared/schema";
import AlertModal from "../common/AlertModal";

interface CloneMoveAssessmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  assessment: Assessment | null;
  mode: "clone" | "move";
  onConfirm: (targetProjectId: string, newName?: string) => void;
  isLoading?: boolean;
}

export default function CloneMoveAssessmentModal({
  isOpen,
  onClose,
  assessment,
  mode,
  onConfirm,
  isLoading = false,
}: CloneMoveAssessmentModalProps) {
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [newName, setNewName] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  // Fetch campaigns
  const { data: campaigns = [] } = useQuery<Campaign[]>({
    queryKey: ["campaigns"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch("/api/admin/campaigns", { headers });
      if (!res.ok) throw new Error("Failed to fetch campaigns");
      return res.json();
    },
  });

  // Fetch projects for selected campaign
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["projects", selectedCampaignId],
    queryFn: async () => {
      if (!selectedCampaignId) return [];
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/projects?campaignId=${selectedCampaignId}`, { headers });
      if (!res.ok) throw new Error("Failed to fetch projects");
      return res.json();
    },
    enabled: !!selectedCampaignId,
  });

  if (!isOpen || !assessment) return null;

  const handleConfirm = () => {
    if (!selectedProjectId) {
      setError("Please select a project");
      return;
    }

    if (mode === "clone" && !newName.trim()) {
      setError("Please enter a name for the cloned assessment");
      return;
    }

    setError(null);
    onConfirm(selectedProjectId, mode === "clone" ? newName.trim() : undefined);
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl p-6 max-w-md w-full mx-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">
            {mode === "clone" ? "Clone Assessment" : "Move Assessment"}
          </h3>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
            disabled={isLoading}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mb-4">
          <p className="text-sm text-gray-600 mb-2">
            {mode === "clone" 
              ? `Cloning: "${assessment.name}"` 
              : `Moving: "${assessment.name}"`}
          </p>
          {mode === "clone" && (
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                New Assessment Name
              </label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={`${assessment.name} (Copy)`}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                disabled={isLoading}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && selectedProjectId && newName.trim()) {
                    handleConfirm();
                  }
                }}
              />
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Select Campaign
            </label>
            <select
              value={selectedCampaignId}
              onChange={(e) => {
                setSelectedCampaignId(e.target.value);
                setSelectedProjectId(""); // Reset project when campaign changes
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              disabled={isLoading}
            >
              <option value="">Select a campaign...</option>
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Select Project
            </label>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={!selectedCampaignId || isLoading}
            >
              <option value="">Select a project...</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-sm text-red-800">{error}</p>
          </div>
        )}

        <div className="flex gap-3 justify-end mt-6">
          <button
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={isLoading || !selectedProjectId || (mode === "clone" && !newName.trim())}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoading ? (mode === "clone" ? "Cloning..." : "Moving...") : (mode === "clone" ? "Clone" : "Move")}
          </button>
        </div>
      </div>
    </div>
  );
}

