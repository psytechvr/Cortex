import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Home } from "lucide-react";
import BuilderSidebar from "./BuilderSidebar";
import BuilderCanvas from "./BuilderCanvas";
import BlockConfigModal from "./BlockConfigModal";
import BookmarkTab from "../common/BookmarkTab";
import { Block, Assessment } from "@shared/schema";
import { useCurrentUser, useCanEditAssessment, useHasAccessToAssessment } from "../../hooks/useCurrentUser";
import AlertModal from "../common/AlertModal";

interface AssessmentBuilderProps {
  assessment: Assessment | null;
  onClose?: () => void;
  initialView?: "builder" | "review";
}

export default function AssessmentBuilder({ assessment, onClose, initialView = "builder" }: AssessmentBuilderProps) {
  const [selectedBlock, setSelectedBlock] = useState<Block | null>(null);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [builderSidebarCollapsed, setBuilderSidebarCollapsed] = useState(false);
  const queryClient = useQueryClient();
  
  // Check if user can view and edit this assessment
  const { data: currentUser } = useCurrentUser();
  const canView = useHasAccessToAssessment(assessment?.id);
  const canEdit = useCanEditAssessment(assessment?.id);
  
  // Get user role (prefer clientRole over role)
  const userRole = currentUser?.clientRole || currentUser?.role;

  // Load blocks for the assessment (allow viewers to see blocks in read-only mode)
  const { data: blocks = [], isLoading: blocksLoading } = useQuery<Block[]>({
    queryKey: ["blocks", assessment?.id],
    queryFn: async () => {
      if (!assessment?.id) return [];
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${assessment.id}/blocks`, { headers });
      if (!res.ok) throw new Error("Failed to fetch blocks");
      return res.json();
    },
    enabled: !!assessment?.id && canView, // Allow viewers to load blocks
  });

  // Create block mutation
  const createBlock = useMutation({
    mutationFn: async (type: Block["type"]) => {
      if (!assessment?.id) throw new Error("No assessment selected");
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${assessment.id}/blocks`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          type,
          title: "",
          instructions: "",
          required: false,
          config: {},
        }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to create block" }));
        throw new Error(error.error || "Failed to create block");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blocks", assessment?.id] });
    },
  });

  // Update block mutation
  const updateBlock = useMutation({
    mutationFn: async (updatedBlock: Block) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/blocks/${updatedBlock.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          title: updatedBlock.title,
          instructions: updatedBlock.instructions,
          required: updatedBlock.required,
          timeLimitSeconds: updatedBlock.timeLimitSeconds,
          config: updatedBlock.config,
          order: updatedBlock.order,
          groupId: updatedBlock.groupId,
        }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to update block" }));
        throw new Error(error.error || "Failed to update block");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blocks", assessment?.id] });
      setIsConfigModalOpen(false);
      setSelectedBlock(null);
    },
  });

  // Update block order mutation
  const updateBlockOrder = useMutation({
    mutationFn: async (blockIds: string[]) => {
      if (!assessment?.id) throw new Error("No assessment selected");
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${assessment.id}/blocks/order`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ blockIds }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to update block order" }));
        throw new Error(error.error || "Failed to update block order");
      }
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["blocks", assessment?.id], data);
    },
  });

  // Delete block mutation
  const deleteBlock = useMutation({
    mutationFn: async (blockId: string) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/blocks/${blockId}`, {
        method: "DELETE",
        headers,
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to delete block" }));
        throw new Error(error.error || "Failed to delete block");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blocks", assessment?.id] });
    },
  });

  const handleAddBlock = (type: Block["type"]) => {
    createBlock.mutate(type);
  };

  const handleBlockClick = (block: Block) => {
    setSelectedBlock(block);
    setIsConfigModalOpen(true);
  };

  const handleSaveBlock = (updatedBlock: Block) => {
    updateBlock.mutate(updatedBlock);
  };

  const handleReorderBlocks = (newOrder: Block[]) => {
    const blockIds = newOrder.map(b => b.id);
    updateBlockOrder.mutate(blockIds);
  };

  const handleDeleteBlock = (blockId: string) => {
    deleteBlock.mutate(blockId);
  };

  if (!assessment) {
    return (
      <div className="flex items-center justify-center h-screen bg-gray-50">
        <div className="text-center">
          <p className="text-gray-500 text-lg">No assessment selected</p>
          <p className="text-gray-400 text-sm mt-2">Select an assessment from the sidebar to start building</p>
        </div>
      </div>
    );
  }

  // Check if user has access to view the assessment
  if (currentUser && !canView) {
    return (
      <div className="flex items-center justify-center h-screen bg-gray-50">
        <AlertModal
          isOpen={true}
          onClose={() => {
            setAccessDenied(false);
            if (onClose) onClose();
          }}
          title="Access Denied"
          message="You do not have permission to access this assessment."
          variant="error"
        />
      </div>
    );
  }

  if (blocksLoading) {
    return (
      <div className="flex items-center justify-center h-screen bg-gray-50">
        <div className="text-gray-500">Loading blocks...</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      {/* Header with Logo, Home, and Bookmark Tabs */}
      <div className="bg-white border-b border-gray-200 px-4 py-2 flex-shrink-0 relative">
        <div className="flex items-center justify-between">
          <img 
            src="/faro-logo.png" 
            alt="Faro" 
            className="h-auto"
            style={{ width: '174px' }}
          />
          <button
            onClick={onClose}
            className="p-2 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors"
            title="Return to home"
          >
            <Home className="w-5 h-5 text-gray-600" />
          </button>
        </div>
        {/* Bookmark tabs at bottom edge */}
        <div className="absolute bottom-0 left-0 right-0 flex gap-2" style={{ transform: 'translateY(100%)' }}>
          {canEdit && (
            <BookmarkTab 
              label="Builder" 
              isExpanded={!builderSidebarCollapsed} 
              onToggle={() => setBuilderSidebarCollapsed(!builderSidebarCollapsed)} 
              position="left" 
            />
          )}
        </div>
      </div>
      
      {/* Content Area - BuilderSidebar + BuilderCanvas */}
      <div className="flex flex-1 overflow-hidden">
        {canEdit && <BuilderSidebar onAddBlock={handleAddBlock} collapsed={builderSidebarCollapsed} />}
        <BuilderCanvas 
          blocks={blocks}
          onBlockClick={canEdit ? handleBlockClick : undefined}
          onReorderBlocks={canEdit ? handleReorderBlocks : undefined}
          onDeleteBlock={canEdit ? handleDeleteBlock : undefined}
          assessmentName={assessment.name}
          assessment={assessment}
          canEdit={canEdit}
          initialView={initialView}
        />
      </div>
      {isConfigModalOpen && selectedBlock && canEdit && (
        <BlockConfigModal
          block={selectedBlock}
          allBlocks={blocks}
          onSave={handleSaveBlock}
          onClose={() => {
            setIsConfigModalOpen(false);
            setSelectedBlock(null);
          }}
        />
      )}
    </div>
  );
}

