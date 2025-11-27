import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import type { Project, Block } from "@shared/schema";
import SkillsTagInput from "./SkillsTagInput";

interface AIAssessmentModalProps {
  isOpen: boolean;
  project: Project | null;
  onClose: () => void;
  onSuccess?: () => void;
}

// Block types matching BuilderSidebar
const blockTypes: Array<{ type: Block["type"]; label: string; description: string }> = [
  { type: "multiple_choice", label: "Multiple Choice", description: "Single-select question" },
  { type: "multi_select", label: "Multi-Select", description: "Multiple selection question" },
  { type: "free_text", label: "Free Text", description: "Text response question" },
  { type: "coding_block", label: "Coding Block", description: "Code editor with syntax highlighting" },
  { type: "latex_block", label: "LaTeX Block", description: "LaTeX equation and math notation editor" },
  { type: "audio_response", label: "Audio Response", description: "Record audio answer" },
  { type: "video_response", label: "Video Response", description: "Record video answer" },
  { type: "media_stimulus", label: "Media Block", description: "Image, video, or audio with questions" },
  { type: "comparison_block", label: "Comparison Block", description: "Compare up to 4 media items with questions below each" },
];

type Level = "junior" | "semi-senior" | "senior" | "pro";
type IntendedUse = "recruiting" | "employee-development";

export default function AIAssessmentModal({ isOpen, project, onClose, onSuccess }: AIAssessmentModalProps) {
  const [assessmentName, setAssessmentName] = useState("");
  const [jobRole, setJobRole] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [skills, setSkills] = useState<string[]>([]);
  const [level, setLevel] = useState<Level>("junior");
  const [intendedUse, setIntendedUse] = useState<IntendedUse>("recruiting");
  const [selectedBlockTypes, setSelectedBlockTypes] = useState<Set<Block["type"]>>(
    new Set(["multiple_choice", "free_text", "coding_block"])
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const queryClient = useQueryClient();

  // Reset form when modal opens/closes
  useEffect(() => {
    if (!isOpen) {
      setAssessmentName("");
      setJobRole("");
      setJobDescription("");
      setSkills([]);
      setLevel("junior");
      setIntendedUse("recruiting");
      setSelectedBlockTypes(new Set(["multiple_choice", "free_text", "coding_block"]));
      setErrors({});
    }
  }, [isOpen]);

  const generateAssessment = useMutation({
    mutationFn: async (data: {
      projectId: string;
      name: string;
      jobRole: string;
      jobDescription: string;
      skills: string[];
      level: Level;
      intendedUse: IntendedUse;
      blockTypes: Block["type"][];
    }) => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/assessments/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to generate assessment" }));
        throw new Error(errorData.error || `Failed to generate assessment: ${res.status}`);
      }

      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assessments", project?.id] });
      onClose();
      if (onSuccess) {
        onSuccess();
      }
    },
    onError: (error) => {
      console.error("Error generating assessment:", error);
      setErrors({ submit: error instanceof Error ? error.message : "Failed to generate assessment" });
    },
  });

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!assessmentName.trim()) {
      newErrors.assessmentName = "Assessment name is required";
    }
    if (!jobRole.trim()) {
      newErrors.jobRole = "Job role is required";
    }
    if (!jobDescription.trim()) {
      newErrors.jobDescription = "Job description is required";
    }
    if (skills.length === 0) {
      newErrors.skills = "At least one skill is required";
    }
    if (selectedBlockTypes.size === 0) {
      newErrors.blockTypes = "At least one block type must be selected";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!project) {
      setErrors({ submit: "No project selected" });
      return;
    }

    if (!validateForm()) {
      return;
    }

    generateAssessment.mutate({
      projectId: project.id,
      name: assessmentName.trim(),
      jobRole: jobRole.trim(),
      jobDescription: jobDescription.trim(),
      skills,
      level,
      intendedUse,
      blockTypes: Array.from(selectedBlockTypes),
    });
  };

  const toggleBlockType = (blockType: Block["type"]) => {
    const newSet = new Set(selectedBlockTypes);
    if (newSet.has(blockType)) {
      newSet.delete(blockType);
    } else {
      newSet.add(blockType);
    }
    setSelectedBlockTypes(newSet);
    // Clear error when user selects a block type
    if (newSet.size > 0 && errors.blockTypes) {
      setErrors({ ...errors, blockTypes: "" });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
      <div className="bg-white rounded-lg shadow-xl max-w-3xl w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
          <h2 className="text-2xl font-bold text-gray-900">Create AI Assessment</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 transition-colors"
            aria-label="Close"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Assessment Name */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Assessment Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={assessmentName}
              onChange={(e) => {
                setAssessmentName(e.target.value);
                if (errors.assessmentName) {
                  setErrors({ ...errors, assessmentName: "" });
                }
              }}
              className={`w-full px-3 py-2 border rounded-lg ${
                errors.assessmentName ? "border-red-500" : "border-gray-300"
              }`}
              placeholder="e.g., Senior Frontend Developer Assessment"
            />
            {errors.assessmentName && (
              <p className="text-xs text-red-500 mt-1">{errors.assessmentName}</p>
            )}
          </div>

          {/* Job Role */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Job Role <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={jobRole}
              onChange={(e) => {
                setJobRole(e.target.value);
                if (errors.jobRole) {
                  setErrors({ ...errors, jobRole: "" });
                }
              }}
              className={`w-full px-3 py-2 border rounded-lg ${
                errors.jobRole ? "border-red-500" : "border-gray-300"
              }`}
              placeholder="e.g., Senior Frontend Developer"
            />
            {errors.jobRole && (
              <p className="text-xs text-red-500 mt-1">{errors.jobRole}</p>
            )}
          </div>

          {/* Job Description */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Job Description <span className="text-red-500">*</span>
            </label>
            <textarea
              value={jobDescription}
              onChange={(e) => {
                setJobDescription(e.target.value);
                if (errors.jobDescription) {
                  setErrors({ ...errors, jobDescription: "" });
                }
              }}
              rows={6}
              className={`w-full px-3 py-2 border rounded-lg ${
                errors.jobDescription ? "border-red-500" : "border-gray-300"
              }`}
              placeholder="Paste the job description here..."
            />
            {errors.jobDescription && (
              <p className="text-xs text-red-500 mt-1">{errors.jobDescription}</p>
            )}
          </div>

          {/* Skills Needed */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Skills Needed <span className="text-red-500">*</span>
            </label>
            <SkillsTagInput
              skills={skills}
              onChange={(newSkills) => {
                setSkills(newSkills);
                if (errors.skills && newSkills.length > 0) {
                  setErrors({ ...errors, skills: "" });
                }
              }}
              required
            />
            {errors.skills && (
              <p className="text-xs text-red-500 mt-1">{errors.skills}</p>
            )}
          </div>

          {/* Level */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Level <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              {([
                { value: "junior", label: "Junior", description: "Easy" },
                { value: "semi-senior", label: "Semi Senior", description: "Medium" },
                { value: "senior", label: "Senior", description: "Hard" },
                { value: "pro", label: "Pro", description: "Expert" },
              ] as const).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setLevel(option.value)}
                  className={`p-3 border-2 rounded-lg text-left transition-colors ${
                    level === option.value
                      ? "border-blue-500 bg-blue-50"
                      : "border-gray-300 hover:border-gray-400"
                  }`}
                >
                  <div className="font-medium text-gray-900">{option.label}</div>
                  <div className="text-xs text-gray-500">{option.description}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Intended Use */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Intended Use <span className="text-red-500">*</span>
            </label>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setIntendedUse("recruiting")}
                className={`flex-1 p-4 border-2 rounded-lg text-left transition-colors ${
                  intendedUse === "recruiting"
                    ? "border-blue-500 bg-blue-50"
                    : "border-gray-300 hover:border-gray-400"
                }`}
              >
                <div className="font-medium text-gray-900 mb-1">Recruiting</div>
                <div className="text-xs text-gray-600">
                  Create an assessment for {jobRole || "[job role]"} to evaluate candidates of {level} level, focusing on {skills.length > 0 ? skills.join(", ") : "[skills]"}
                </div>
              </button>
              <button
                type="button"
                disabled
                className="flex-1 p-4 border-2 rounded-lg text-left bg-gray-100 border-gray-300 opacity-60 cursor-not-allowed relative"
                title="Coming soon"
              >
                <div className="font-medium text-gray-900 mb-1">Employee/Contractor Development</div>
                <div className="text-xs text-gray-600">
                  Create an assessment that contains instructional materials and knowledge checks for {jobRole || "[job role]"} to enhance {skills.length > 0 ? skills.join(", ") : "[skills]"} for employees with {level} experience.
                </div>
              </button>
            </div>
          </div>

          {/* Block Types Selection */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Select Block Types to Include <span className="text-red-500">*</span>
            </label>
            <p className="text-xs text-gray-500 mb-3">
              Choose which types of questions/blocks the AI should use when generating the assessment
            </p>
            <div className="grid grid-cols-3 gap-3">
              {blockTypes.map((blockType) => (
                <button
                  key={blockType.type}
                  type="button"
                  onClick={() => toggleBlockType(blockType.type)}
                  className={`p-3 border-2 rounded-lg text-left transition-colors ${
                    selectedBlockTypes.has(blockType.type)
                      ? "border-blue-500 bg-blue-50"
                      : "border-gray-300 hover:border-gray-400"
                  }`}
                >
                  <div className="font-medium text-gray-900 text-sm">{blockType.label}</div>
                  <div className="text-xs text-gray-500 mt-1">{blockType.description}</div>
                </button>
              ))}
            </div>
            {errors.blockTypes && (
              <p className="text-xs text-red-500 mt-1">{errors.blockTypes}</p>
            )}
          </div>

          {/* Error Message */}
          {errors.submit && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-sm text-red-800">{errors.submit}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
              disabled={generateAssessment.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={generateAssessment.isPending}
            >
              {generateAssessment.isPending ? "Generating..." : "Generate Assessment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

