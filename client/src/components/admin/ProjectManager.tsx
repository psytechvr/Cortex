import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import AlertModal from "../common/AlertModal";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Folder, FolderPlus, FileText, Plus, ChevronRight, ChevronDown, Trash2, Edit2, Menu, X, Settings, LogOut, Copy, Move, Building2, ChevronDown as ChevronDownIcon, BarChart3, Home } from "lucide-react";
import type { Campaign, Project, Assessment } from "@shared/schema";
import AssessmentSettingsModal from "./AssessmentSettingsModal";
import PlatformSettingsModal from "./PlatformSettingsModal";
import CloneMoveAssessmentModal from "./CloneMoveAssessmentModal";
import AIAssessmentModal from "./AIAssessmentModal";
import AnalyticsModal from "./AnalyticsModal";
import AssessmentList from "./AssessmentList";
import { useCurrentUser, useUserPermissions, useHasAccessToAssessment, useCanEditAssessment } from "../../hooks/useCurrentUser";
import { useSuperAdmin } from "../../hooks/useSuperAdmin";
import ClientManagementModal from "./ClientManagementModal";
import CreditBalance from "./CreditBalance";

interface DeleteConfirmState {
  type: "campaign" | "project" | "assessment";
  id: string;
  name: string;
}

interface ProjectManagerProps {
  onSelectAssessment?: (assessment: Assessment | null, options?: { openInReview?: boolean }) => void;
}

export default function ProjectManager({ onSelectAssessment }: ProjectManagerProps) {
  const { t } = useTranslation();
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [expandedCampaigns, setExpandedCampaigns] = useState<Set<string>>(new Set());
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());
  const [expandedClients, setExpandedClients] = useState<Set<string>>(new Set()); // For super admin hierarchical view
  const [showCreateCampaign, setShowCreateCampaign] = useState(false);
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [showCreateAssessment, setShowCreateAssessment] = useState(false);
  const [showAIAssessmentModal, setShowAIAssessmentModal] = useState(false);
  const [selectedProjectForAI, setSelectedProjectForAI] = useState<Project | null>(null);
  const [newCampaignName, setNewCampaignName] = useState("");
  const [newProjectName, setNewProjectName] = useState("");
  const [newAssessmentName, setNewAssessmentName] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [settingsAssessment, setSettingsAssessment] = useState<Assessment | null>(null);
  const [projectsSectionCollapsed, setProjectsSectionCollapsed] = useState(false);
  const [assessmentsListCollapsed, setAssessmentsListCollapsed] = useState(false);
  const [alert, setAlert] = useState<{ message: string; variant?: "success" | "error" | "warning" | "info" } | null>(null);
  const [showPlatformSettings, setShowPlatformSettings] = useState(false);
  const [platformSettingsSection, setPlatformSettingsSection] = useState<"api-keys" | "models" | "access" | "media" | "user-management">("api-keys");
  const [showClientManagement, setShowClientManagement] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [cloneAssessment, setCloneAssessment] = useState<Assessment | null>(null);
  const [moveAssessment, setMoveAssessment] = useState<Assessment | null>(null);
  const [showClientSwitcher, setShowClientSwitcher] = useState(false);
  const [switchingClient, setSwitchingClient] = useState(false);
  
  const { isSuperAdmin } = useSuperAdmin();

  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  
  // Get current user and permissions
  const { data: currentUser } = useCurrentUser();
  const { data: userPermissions = [] } = useUserPermissions();
  
  // Check if user is owner, admin, or editor (can create/delete)
  // Use clientRole if available, otherwise fall back to role
  const userRole = currentUser?.clientRole || currentUser?.role;
  const canCreateDelete = userRole === "owner" || userRole === "admin" || userRole === "editor";

  // Close client switcher when clicking outside
  const clientSwitcherRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (clientSwitcherRef.current && !clientSwitcherRef.current.contains(event.target as Node)) {
        setShowClientSwitcher(false);
      }
    };

    if (showClientSwitcher) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [showClientSwitcher]);

  // For super admin: fetch campaigns, projects, and assessments for each client
  // We'll use a Map to store the data for each client
  const [clientData, setClientData] = useState<Map<string, {
    campaigns: Campaign[];
    projects: Map<string, Project[]>;
    assessments: Map<string, Assessment[]>;
  }>>(new Map());

  // Fetch all clients (for super admin hierarchical view)
  const { data: allClients = [] } = useQuery<any[]>({
    queryKey: ["super-admin-clients"],
    queryFn: async () => {
      if (!isSuperAdmin) return [];
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch("/api/super-admin/clients", { headers });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(errorData.error || `Failed to fetch clients: ${res.status}`);
      }
      return res.json();
    },
    enabled: isSuperAdmin,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Fetch data for expanded clients
  useEffect(() => {
    if (!isSuperAdmin) return;

    const fetchClientHierarchy = async (clientId: string) => {
      try {
        const token = localStorage.getItem("token");
        const headers: HeadersInit = {
          "Content-Type": "application/json",
        };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        
        // Fetch campaigns
        const campaignsRes = await fetch(`/api/super-admin/clients/${clientId}/campaigns`, { headers });
        if (!campaignsRes.ok) throw new Error("Failed to fetch campaigns");
        const campaigns = await campaignsRes.json();
        
        // Fetch projects for each campaign
        const projectsMap = new Map<string, Project[]>();
        const assessmentsMap = new Map<string, Assessment[]>();
        
        for (const campaign of campaigns) {
          // Fetch projects
          const projectsRes = await fetch(`/api/super-admin/clients/${clientId}/campaigns/${campaign.id}/projects`, { headers });
          if (projectsRes.ok) {
            const projects = await projectsRes.json();
            projectsMap.set(campaign.id, projects);
            
            // Fetch assessments for each project
            for (const project of projects) {
              const assessmentsRes = await fetch(`/api/super-admin/clients/${clientId}/projects/${project.id}/assessments`, { headers });
              if (assessmentsRes.ok) {
                const assessments = await assessmentsRes.json();
                assessmentsMap.set(project.id, assessments);
              }
            }
          }
        }
        
        setClientData(prev => {
          const newMap = new Map(prev);
          newMap.set(clientId, { campaigns, projects: projectsMap, assessments: assessmentsMap });
          return newMap;
        });
      } catch (error) {
        console.error(`[ProjectManager] Error fetching hierarchy for client ${clientId}:`, error);
      }
    };

    // Fetch data for newly expanded clients
    expandedClients.forEach(clientId => {
      if (!clientData.has(clientId)) {
        fetchClientHierarchy(clientId);
      }
    });
  }, [expandedClients, isSuperAdmin, clientData]);

  // Fetch campaigns
  const { data: campaigns = [], error: campaignsError } = useQuery<Campaign[]>({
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
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
        const errorMessage = errorData.error || `Failed to fetch campaigns: ${res.status}`;
        console.error("[ProjectManager] Error fetching campaigns:", errorMessage);
        throw new Error(errorMessage);
      }
      return res.json();
    },
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Fetch projects for a campaign
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["projects", selectedCampaign?.id],
    queryFn: async () => {
      if (!selectedCampaign) return [];
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/projects?campaignId=${selectedCampaign.id}`, { headers });
      if (!res.ok) throw new Error("Failed to fetch projects");
      return res.json();
    },
    enabled: !!selectedCampaign,
  });

  // Fetch assessments for a project
  const { data: allAssessments = [] } = useQuery<Assessment[]>({
    queryKey: ["assessments", selectedProject?.id],
    queryFn: async () => {
      if (!selectedProject) return [];
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments?projectId=${selectedProject.id}`, { headers });
      if (!res.ok) throw new Error("Failed to fetch assessments");
      return res.json();
    },
    enabled: !!selectedProject,
  });

  // Filter assessments based on user permissions
  const assessments = allAssessments.filter((assessment) => {
    // Owners, Admins, and Editors can see all assessments
    if (userRole === "owner" || userRole === "admin" || userRole === "editor") {
      return true;
    }
    // Viewers need explicit permission
    return userPermissions.some(
      (p) => p.resourceType === "assessment" && p.resourceId === assessment.id
    );
  });

  // Create campaign mutation
  const createCampaign = useMutation({
    mutationFn: async (name: string) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch("/api/admin/campaigns", {
        method: "POST",
        headers,
        body: JSON.stringify({ name, description: "" }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(errorData.error || `Failed to create campaign: ${res.status} ${res.statusText}`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      setShowCreateCampaign(false);
      setNewCampaignName("");
    },
    onError: (error) => {
      console.error("Error creating campaign:", error);
      setAlert({ message: `Failed to create campaign: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  // Create project mutation
  const createProject = useMutation({
    mutationFn: async (name: string) => {
      if (!selectedCampaign) throw new Error("No campaign selected");
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch("/api/admin/projects", {
        method: "POST",
        headers,
        body: JSON.stringify({ 
          name, 
          description: "",
          campaignId: selectedCampaign.id 
        }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(errorData.error || `Failed to create project: ${res.status} ${res.statusText}`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects", selectedCampaign?.id] });
      setShowCreateProject(false);
      setNewProjectName("");
    },
    onError: (error) => {
      console.error("Error creating project:", error);
      setAlert({ message: `Failed to create project: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  // Create assessment mutation
  const createAssessment = useMutation({
    mutationFn: async (name: string) => {
      if (!selectedProject) {
        throw new Error("No project selected. Please select a project first.");
      }
      
      console.log("[ProjectManager] Creating assessment:", {
        name,
        projectId: selectedProject.id,
        projectName: selectedProject.name
      });
      
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      
      const res = await fetch("/api/admin/assessments", {
        method: "POST",
        headers,
        body: JSON.stringify({ 
          name, 
          description: "",
          projectId: selectedProject.id 
        }),
      });
      
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(errorData.error || `Failed to create assessment: ${res.status} ${res.statusText}`);
      }
      
      const assessment = await res.json();
      console.log("[ProjectManager] Assessment created:", assessment);
      return assessment;
    },
    onSuccess: (data) => {
      console.log("[ProjectManager] Assessment creation success, refreshing list");
      queryClient.invalidateQueries({ queryKey: ["assessments", selectedProject?.id] });
      setShowCreateAssessment(false);
      setNewAssessmentName("");
      // Don't auto-select the assessment - let user click on it
      // setSelectedAssessment(data);
      // if (onSelectAssessment) {
      //   onSelectAssessment(data);
      // }
    },
    onError: (error) => {
      console.error("[ProjectManager] Error creating assessment:", error);
      setAlert({ message: `Failed to create assessment: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  // Delete mutations
  const deleteCampaign = useMutation({
    mutationFn: async (id: string) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/campaigns/${id}`, {
        method: "DELETE",
        headers,
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: `HTTP ${res.status}: ${res.statusText}` }));
        const errorMessage = errorData.error || errorData.details || `Failed to delete campaign: ${res.status}`;
        console.error("[ProjectManager] Delete campaign error:", errorData);
        throw new Error(errorMessage);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      setDeleteConfirm(null);
      setSelectedCampaign(null);
      setSelectedProject(null);
      setSelectedAssessment(null);
    },
    onError: (error) => {
      console.error("Error deleting campaign:", error);
      setAlert({ message: `Failed to delete campaign: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const deleteProject = useMutation({
    mutationFn: async (id: string) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/projects/${id}`, {
        method: "DELETE",
        headers,
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: `HTTP ${res.status}: ${res.statusText}` }));
        const errorMessage = errorData.error || errorData.details || `Failed to delete project: ${res.status}`;
        console.error("[ProjectManager] Delete project error:", errorData);
        throw new Error(errorMessage);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects", selectedCampaign?.id] });
      setDeleteConfirm(null);
      setSelectedProject(null);
      setSelectedAssessment(null);
    },
    onError: (error) => {
      console.error("Error deleting project:", error);
      setAlert({ message: `Failed to delete project: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const deleteAssessment = useMutation({
    mutationFn: async (id: string) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${id}`, {
        method: "DELETE",
        headers,
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: `HTTP ${res.status}: ${res.statusText}` }));
        const errorMessage = errorData.error || errorData.details || `Failed to delete assessment: ${res.status}`;
        console.error("[ProjectManager] Delete assessment error:", errorData);
        throw new Error(errorMessage);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assessments", selectedProject?.id] });
      setDeleteConfirm(null);
      setSelectedAssessment(null);
    },
    onError: (error) => {
      console.error("Error deleting assessment:", error);
      setAlert({ message: `Failed to delete assessment: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const handleDelete = () => {
    if (!deleteConfirm) return;
    
    if (deleteConfirm.type === "campaign") {
      deleteCampaign.mutate(deleteConfirm.id);
    } else if (deleteConfirm.type === "project") {
      deleteProject.mutate(deleteConfirm.id);
    } else if (deleteConfirm.type === "assessment") {
      deleteAssessment.mutate(deleteConfirm.id);
    }
  };

  // Clone assessment mutation
  const cloneAssessmentMutation = useMutation({
    mutationFn: async ({ assessmentId, targetProjectId, newName }: { assessmentId: string; targetProjectId: string; newName?: string }) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${assessmentId}/clone`, {
        method: "POST",
        headers,
        body: JSON.stringify({ targetProjectId, newName }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to clone assessment" }));
        throw new Error(errorData.error || "Failed to clone assessment");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assessments"] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setCloneAssessment(null);
      setAlert({ message: "Assessment cloned successfully", variant: "success" });
    },
    onError: (error) => {
      setAlert({ message: error instanceof Error ? error.message : "Failed to clone assessment", variant: "error" });
    },
  });

  // Move assessment mutation
  const moveAssessmentMutation = useMutation({
    mutationFn: async ({ assessmentId, targetProjectId }: { assessmentId: string; targetProjectId: string }) => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${assessmentId}/move`, {
        method: "POST",
        headers,
        body: JSON.stringify({ targetProjectId }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to move assessment" }));
        throw new Error(errorData.error || "Failed to move assessment");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assessments"] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setMoveAssessment(null);
      setAlert({ message: "Assessment moved successfully", variant: "success" });
    },
    onError: (error) => {
      setAlert({ message: error instanceof Error ? error.message : "Failed to move assessment", variant: "error" });
    },
  });

  const toggleCampaign = (campaignId: string) => {
    setExpandedCampaigns(prev => {
      const next = new Set(prev);
      if (next.has(campaignId)) {
        next.delete(campaignId);
        setSelectedCampaign(null);
        setSelectedProject(null);
        setSelectedAssessment(null);
      } else {
        next.add(campaignId);
        const campaign = campaigns.find(c => c.id === campaignId);
        if (campaign) setSelectedCampaign(campaign);
      }
      return next;
    });
  };

  const toggleProject = (projectId: string) => {
    setExpandedProjects(prev => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
        setSelectedProject(null);
        setSelectedAssessment(null);
      } else {
        next.add(projectId);
        const project = projects.find(p => p.id === projectId);
        if (project) setSelectedProject(project);
      }
      return next;
    });
  };

  const handleSelectAssessment = (assessment: Assessment) => {
    // Check if user has access to this assessment
    const hasAccess = userRole === "owner" || userRole === "admin" || userRole === "editor" ||
      userPermissions.some(p => p.resourceType === "assessment" && p.resourceId === assessment.id);
    
    if (!hasAccess) {
      setAlert({ 
        message: "You do not have permission to access this assessment.", 
        variant: "error" 
      });
      return;
    }
    
    setSelectedAssessment(assessment);
    if (onSelectAssessment) {
      onSelectAssessment(assessment);
    }
  };

  return (
    <div className="h-screen flex relative">
      {/* Collapsed State - Show button to reopen */}
      {sidebarCollapsed && (
        <button
          onClick={() => setSidebarCollapsed(false)}
          className="absolute left-0 top-4 z-20 p-2 bg-white border border-gray-200 rounded-r-lg shadow-md hover:bg-gray-50 transition-all duration-300"
          title="Show Projects sidebar"
        >
          <Menu className="w-5 h-5 text-gray-600" />
        </button>
      )}

      {/* Sidebar */}
      <div className={`${sidebarCollapsed ? 'w-0' : 'w-80'} bg-white border-r border-gray-200 flex flex-col transition-all duration-300 overflow-hidden relative`}>
        {/* Logo at top of sidebar */}
        {!sidebarCollapsed && (
          <div className="px-4 py-2 border-b border-gray-200 flex-shrink-0 flex items-center justify-center gap-3">
            <img 
              src="/faro-logo.png" 
              alt="Faro" 
              className="h-auto"
              style={{ width: '174px' }}
            />
            <button
              onClick={() => {
                // Clear any selected assessment to return to home (assessment list)
                setSelectedAssessment(null);
                if (onSelectAssessment) {
                  onSelectAssessment(null, { openInReview: false });
                }
              }}
              className="p-2 rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors flex-shrink-0"
              title="Return to home"
            >
              <Home className="w-5 h-5 text-gray-600" />
            </button>
          </div>
        )}
        
        <div className="p-4 border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center justify-between mb-4">
            {!sidebarCollapsed && (
              <>
                <button
                  onClick={() => setProjectsSectionCollapsed(!projectsSectionCollapsed)}
                  className="flex items-center gap-2 flex-1 text-left hover:bg-gray-50 rounded-lg p-2 -ml-2 -mr-2"
                >
                  {projectsSectionCollapsed ? (
                    <ChevronRight className="w-4 h-4 text-gray-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-gray-400" />
                  )}
                  <h2 className="text-lg font-semibold text-gray-900">Projects</h2>
                </button>
                <div className="flex items-center gap-2">
                  {!projectsSectionCollapsed && canCreateDelete && (
                    <button
                      onClick={() => setShowCreateCampaign(true)}
                      className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded"
                      title="Create Campaign"
                    >
                      <FolderPlus className="w-5 h-5" />
                    </button>
                  )}
                  <button
                    onClick={() => setSidebarCollapsed(true)}
                    className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
                    title="Hide sidebar"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </>
            )}
          </div>
          
          {showCreateCampaign && (
            <div className="mb-3 p-2 bg-gray-50 rounded border border-gray-200">
              <input
                type="text"
                value={newCampaignName}
                onChange={(e) => setNewCampaignName(e.target.value)}
                placeholder={t("projectManager.campaignName")}
                className="w-full px-2 py-1 text-sm border border-gray-300 rounded mb-2"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newCampaignName.trim()) {
                    createCampaign.mutate(newCampaignName.trim());
                  } else if (e.key === "Escape") {
                    setShowCreateCampaign(false);
                    setNewCampaignName("");
                  }
                }}
                autoFocus
              />
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    if (newCampaignName.trim()) {
                      createCampaign.mutate(newCampaignName.trim());
                    }
                  }}
                  className="flex-1 px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
                >
                  Create
                </button>
                <button
                  onClick={() => {
                    setShowCreateCampaign(false);
                    setNewCampaignName("");
                  }}
                  className="px-2 py-1 text-xs bg-gray-200 text-gray-700 rounded hover:bg-gray-300"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {!sidebarCollapsed && !projectsSectionCollapsed && (
          <div className="flex-1 overflow-y-auto p-2">
          {/* Super Admin Hierarchical View */}
          {isSuperAdmin ? (
            allClients.length === 0 ? (
              <div className="text-center text-gray-500 text-sm py-8">
                <Building2 className="w-12 h-12 mx-auto mb-2 text-gray-400" />
                <p>No clients yet</p>
              </div>
            ) : (
              <div className="space-y-1">
                {allClients.map((client: any) => {
                  const clientDataForClient = clientData.get(client.id);
                  const isClientExpanded = expandedClients.has(client.id);
                  
                  return (
                    <div key={client.id}>
                      <div
                        className="flex items-center gap-2 p-2 hover:bg-gray-50 rounded cursor-pointer group"
                        onClick={() => {
                          const newExpanded = new Set(expandedClients);
                          if (isClientExpanded) {
                            newExpanded.delete(client.id);
                          } else {
                            newExpanded.add(client.id);
                          }
                          setExpandedClients(newExpanded);
                        }}
                      >
                        {isClientExpanded ? (
                          <ChevronDown className="w-4 h-4 text-gray-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-gray-400" />
                        )}
                        <Building2 className="w-4 h-4 text-purple-500" />
                        <span className="flex-1 text-sm font-medium text-gray-900">{client.name}</span>
                      </div>
                      
                      {isClientExpanded && clientDataForClient && (
                        <div className="ml-6 mt-1 space-y-1">
                          {clientDataForClient.campaigns.length === 0 ? (
                            <div className="text-xs text-gray-500 p-2">{t("projectManager.noCampaigns")}</div>
                          ) : (
                            clientDataForClient.campaigns.map((campaign: Campaign) => {
                              const isCampaignExpanded = expandedCampaigns.has(campaign.id);
                              const projects = clientDataForClient.projects.get(campaign.id) || [];
                              
                              return (
                                <div key={campaign.id}>
                                  <div
                                    className="flex items-center gap-2 p-2 hover:bg-gray-50 rounded cursor-pointer group"
                                    onClick={() => {
                                      const newExpanded = new Set(expandedCampaigns);
                                      if (isCampaignExpanded) {
                                        newExpanded.delete(campaign.id);
                                      } else {
                                        newExpanded.add(campaign.id);
                                      }
                                      setExpandedCampaigns(newExpanded);
                                    }}
                                  >
                                    {isCampaignExpanded ? (
                                      <ChevronDown className="w-4 h-4 text-gray-400" />
                                    ) : (
                                      <ChevronRight className="w-4 h-4 text-gray-400" />
                                    )}
                                    <Folder className="w-4 h-4 text-gray-500" />
                                    <span className="flex-1 text-sm text-gray-900">{campaign.name}</span>
                                  </div>
                                  
                                  {isCampaignExpanded && (
                                    <div className="ml-6 mt-1 space-y-1">
                                      {projects.length === 0 ? (
                                        <div className="text-xs text-gray-500 p-2">{t("projectManager.noProjects")}</div>
                                      ) : (
                                        projects.map((project: Project) => {
                                          const isProjectExpanded = expandedProjects.has(project.id);
                                          const assessments = clientDataForClient.assessments.get(project.id) || [];
                                          
                                          return (
                                            <div key={project.id}>
                                              <div
                                                className="flex items-center gap-2 p-2 hover:bg-gray-50 rounded cursor-pointer group"
                                                onClick={() => {
                                                  const newExpanded = new Set(expandedProjects);
                                                  if (isProjectExpanded) {
                                                    newExpanded.delete(project.id);
                                                  } else {
                                                    newExpanded.add(project.id);
                                                  }
                                                  setExpandedProjects(newExpanded);
                                                }}
                                              >
                                                {isProjectExpanded ? (
                                                  <ChevronDown className="w-4 h-4 text-gray-400" />
                                                ) : (
                                                  <ChevronRight className="w-4 h-4 text-gray-400" />
                                                )}
                                                <Folder className="w-4 h-4 text-blue-500" />
                                                <span className="flex-1 text-sm text-gray-700">{project.name}</span>
                                              </div>
                                              
                                              {isProjectExpanded && (
                                                <div className="ml-6 mt-1 space-y-1">
                                                  {assessments.length === 0 ? (
                                                    <div className="text-xs text-gray-500 p-2">No assessments</div>
                                                  ) : (
                                                    assessments.map((assessment: Assessment) => (
                                                      <div
                                                        key={assessment.id}
                                                        className="flex items-center gap-2 p-2 hover:bg-gray-50 rounded cursor-pointer group"
                                                        onClick={() => handleSelectAssessment(assessment)}
                                                      >
                                                        <FileText className="w-4 h-4 text-gray-500" />
                                                        <span className="flex-1 text-sm text-gray-700">{assessment.name}</span>
                                                        <span className={`text-xs px-1.5 py-0.5 rounded ${
                                                          assessment.status === "published" ? "bg-green-100 text-green-700" :
                                                          assessment.status === "draft" ? "bg-gray-100 text-gray-700" :
                                                          "bg-yellow-100 text-yellow-700"
                                                        }`}>
                                                          {t(`projectManager.status.${assessment.status}`)}
                                                        </span>
                                                      </div>
                                                    ))
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : campaignsError ? (
            <div className="text-center text-gray-500 text-sm py-8 px-4">
              <Folder className="w-12 h-12 mx-auto mb-2 text-gray-400" />
              <p className="text-red-600 mb-2">{t("projectManager.errorLoadingCampaigns")}</p>
              <p className="text-xs">{campaignsError instanceof Error ? campaignsError.message : t("projectManager.checkConnection")}</p>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="text-center text-gray-500 text-sm py-8">
              <Folder className="w-12 h-12 mx-auto mb-2 text-gray-400" />
              <p>{t("projectManager.noCampaigns")}</p>
              <p className="text-xs mt-1">{t("projectManager.noCampaignsHint")}</p>
            </div>
          ) : (
            <div className="space-y-1">
              {campaigns.map((campaign) => (
                <div key={campaign.id}>
                  <div
                    className="flex items-center gap-2 p-2 hover:bg-gray-50 rounded cursor-pointer group"
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('.delete-btn')) return;
                      toggleCampaign(campaign.id);
                    }}
                  >
                    {expandedCampaigns.has(campaign.id) ? (
                      <ChevronDown className="w-4 h-4 text-gray-400" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-gray-400" />
                    )}
                    <Folder className="w-4 h-4 text-gray-500" />
                    <span className="flex-1 text-sm text-gray-900">{campaign.name}</span>
                    {canCreateDelete && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteConfirm({ type: "campaign", id: campaign.id, name: campaign.name });
                        }}
                        className="delete-btn opacity-0 group-hover:opacity-100 p-1 hover:bg-red-50 rounded text-red-600 hover:text-red-700 transition-opacity"
                        title={t("projectManager.deleteCampaign")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {expandedCampaigns.has(campaign.id) && selectedCampaign?.id === campaign.id && (
                    <div className="ml-6 mt-1 space-y-1">
                      {showCreateProject && (
                            <div className="mb-2 p-2 bg-gray-50 rounded border border-gray-200">
                              <input
                                type="text"
                                value={newProjectName}
                                onChange={(e) => setNewProjectName(e.target.value)}
                                placeholder={t("projectManager.projectName")}
                                className="w-full px-2 py-1 text-sm border border-gray-300 rounded mb-2"
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && newProjectName.trim()) {
                                    createProject.mutate(newProjectName.trim());
                                  } else if (e.key === "Escape") {
                                    setShowCreateProject(false);
                                    setNewProjectName("");
                                  }
                                }}
                                autoFocus
                              />
                              <div className="flex gap-2">
                                <button
                                  onClick={() => {
                                    if (newProjectName.trim()) {
                                      createProject.mutate(newProjectName.trim());
                                    }
                                  }}
                                  className="flex-1 px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
                                >
                                  {t("common.create")}
                                </button>
                                <button
                                  onClick={() => {
                                    setShowCreateProject(false);
                                    setNewProjectName("");
                                  }}
                                  className="px-2 py-1 text-xs bg-gray-200 text-gray-700 rounded hover:bg-gray-300"
                                >
                                  {t("common.cancel")}
                                </button>
                              </div>
                            </div>
                          )}
                      {!showCreateProject && canCreateDelete && (
                        <button
                          onClick={() => setShowCreateProject(true)}
                          className="w-full flex items-center gap-2 p-2 text-sm text-gray-600 hover:bg-gray-50 rounded"
                        >
                          <Plus className="w-4 h-4" />
                          <span>{t("projectManager.newProject")}</span>
                        </button>
                      )}

                      {projects.map((project) => (
                        <div key={project.id}>
                          <div
                            className="flex items-center gap-2 p-2 hover:bg-gray-50 rounded cursor-pointer group"
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest('.delete-btn')) return;
                              toggleProject(project.id);
                            }}
                          >
                            {expandedProjects.has(project.id) ? (
                              <ChevronDown className="w-4 h-4 text-gray-400" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-gray-400" />
                            )}
                            <Folder className="w-4 h-4 text-blue-500" />
                            <span className="flex-1 text-sm text-gray-700">{project.name}</span>
                            {canCreateDelete && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteConfirm({ type: "project", id: project.id, name: project.name });
                                }}
                                className="delete-btn opacity-0 group-hover:opacity-100 p-1 hover:bg-red-50 rounded text-red-600 hover:text-red-700 transition-opacity"
                                        title={t("projectManager.deleteProject")}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>

                          {expandedProjects.has(project.id) && selectedProject?.id === project.id && (
                            <div className="ml-6 mt-1 space-y-1">
                              {showCreateAssessment && (
                                <div className="mb-2 p-2 bg-gray-50 rounded border border-gray-200">
                                  <input
                                    type="text"
                                    value={newAssessmentName}
                                    onChange={(e) => setNewAssessmentName(e.target.value)}
                                    placeholder={t("projectManager.assessmentName")}
                                    className="w-full px-2 py-1 text-sm border border-gray-300 rounded mb-2"
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && newAssessmentName.trim()) {
                                        createAssessment.mutate(newAssessmentName.trim());
                                      } else if (e.key === "Escape") {
                                        setShowCreateAssessment(false);
                                        setNewAssessmentName("");
                                      }
                                    }}
                                    autoFocus
                                  />
                                  <div className="flex gap-2">
                                    <button
                                      onClick={() => {
                                        if (newAssessmentName.trim()) {
                                          createAssessment.mutate(newAssessmentName.trim());
                                        }
                                      }}
                                      className="flex-1 px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
                                    >
                                      {t("common.create")}
                                    </button>
                                    <button
                                      onClick={() => {
                                        setShowCreateAssessment(false);
                                        setNewAssessmentName("");
                                      }}
                                      className="px-2 py-1 text-xs bg-gray-200 text-gray-700 rounded hover:bg-gray-300"
                                    >
                                      {t("common.cancel")}
                                    </button>
                                  </div>
                                </div>
                              )}
                              {canCreateDelete && (
                                <div className="space-y-2 mt-2">
                                  <button
                                    onClick={() => setShowCreateAssessment(true)}
                                    className="w-full flex items-center justify-center px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 transition-colors shadow-sm"
                                  >
                                    <span>{t("projectManager.newManualAssessment")}</span>
                                  </button>
                                  <button
                                    onClick={() => {
                                      setSelectedProjectForAI(selectedProject);
                                      setShowAIAssessmentModal(true);
                                    }}
                                    className="w-full flex items-center justify-center px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 hover:border-blue-300 transition-colors shadow-sm"
                                  >
                                    <span>{t("projectManager.newAIAssessment")}</span>
                                  </button>
                                </div>
                              )}

                              {assessments.map((assessment) => (
                                <div
                                  key={assessment.id}
                                  className="p-2 hover:bg-gray-50 rounded cursor-pointer group"
                                  onClick={(e) => {
                                    if ((e.target as HTMLElement).closest('.delete-btn') || (e.target as HTMLElement).closest('.action-buttons')) return;
                                    handleSelectAssessment(assessment);
                                  }}
                                >
                                  <div className="flex items-center gap-2 mb-1">
                                    <FileText className="w-4 h-4 text-gray-500 flex-shrink-0" />
                                    <span className="flex-1 text-sm text-gray-700 min-w-0 truncate">{assessment.name}</span>
                                    <span className={`text-xs px-1.5 py-0.5 rounded flex-shrink-0 ${
                                      assessment.status === "published" ? "bg-green-100 text-green-700" :
                                      assessment.status === "draft" ? "bg-gray-100 text-gray-700" :
                                      "bg-yellow-100 text-yellow-700"
                                    }`}>
                                      {assessment.status}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 ml-6 opacity-0 group-hover:opacity-100 transition-opacity action-buttons">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setCloneAssessment(assessment);
                                      }}
                                      className="p-1 hover:bg-blue-50 rounded text-blue-600 hover:text-blue-700"
                                      title={t("projectManager.cloneAssessment")}
                                    >
                                      <Copy className="w-4 h-4" />
                                    </button>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setMoveAssessment(assessment);
                                      }}
                                      className="p-1 hover:bg-purple-50 rounded text-purple-600 hover:text-purple-700"
                                      title={t("projectManager.moveAssessment")}
                                    >
                                      <Move className="w-4 h-4" />
                                    </button>
                                    {/* Only show Settings button for Editors and above */}
                                    {(userRole === "owner" || userRole === "admin" || userRole === "editor") && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSettingsAssessment(assessment);
                                        }}
                                        className="p-1 hover:bg-gray-100 rounded text-gray-600 hover:text-gray-700"
                                        title={t("projectManager.assessmentSettings")}
                                      >
                                        <Settings className="w-4 h-4" />
                                      </button>
                                    )}
                                    {canCreateDelete && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setDeleteConfirm({ type: "assessment", id: assessment.id, name: assessment.name });
                                        }}
                                        className="delete-btn p-1 hover:bg-red-50 rounded text-red-600 hover:text-red-700"
                                        title={t("projectManager.deleteAssessment")}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          </div>
        )}

        {/* Credit Balance */}
        {!sidebarCollapsed && (
          <div className="border-t border-gray-200 p-4 flex-shrink-0">
            <CreditBalance />
          </div>
        )}

        {/* Client Switcher - Only show if user has multiple clients */}
        {!sidebarCollapsed && currentUser?.availableClients && currentUser.availableClients.length > 1 && (
          <div className="border-t border-gray-200 p-4 flex-shrink-0">
            <div className="relative" ref={clientSwitcherRef}>
              <button
                onClick={() => setShowClientSwitcher(!showClientSwitcher)}
                className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-gray-600" />
                  <span className="truncate">
                    {currentUser.availableClients.find(c => c.id === currentUser.clientId)?.name || t("projectManager.switchClient")}
                  </span>
                </div>
                <ChevronDownIcon className={`w-4 h-4 text-gray-600 transition-transform ${showClientSwitcher ? "rotate-180" : ""}`} />
              </button>
              
              {showClientSwitcher && (
                <div className="absolute bottom-full left-0 right-0 mb-2 bg-white border border-gray-200 rounded-lg shadow-lg z-50 max-h-64 overflow-y-auto">
                  {currentUser.availableClients.map((client) => (
                    <button
                      key={client.id}
                      onClick={async () => {
                        if (switchingClient || client.id === currentUser.clientId) {
                          setShowClientSwitcher(false);
                          return;
                        }
                        
                        setSwitchingClient(true);
                        try {
                          const token = localStorage.getItem("token");
                          const res = await fetch("/api/auth/switch-client", {
                            method: "POST",
                            headers: {
                              "Content-Type": "application/json",
                              Authorization: `Bearer ${token}`,
                            },
                            body: JSON.stringify({ clientId: client.id }),
                          });

                          if (!res.ok) {
                            const errorData = await res.json().catch(() => ({ error: "Failed to switch client" }));
                            throw new Error(errorData.error || "Failed to switch client");
                          }

                          const data = await res.json();
                          
                          // Update token in localStorage
                          if (data.token) {
                            localStorage.setItem("token", data.token);
                            localStorage.setItem("selectedClientId", client.id);
                          }

                          // Invalidate queries to refresh user data
                          queryClient.invalidateQueries({ queryKey: ["current-user"] });
                          queryClient.invalidateQueries({ queryKey: ["campaigns"] });
                          queryClient.invalidateQueries({ queryKey: ["projects"] });
                          queryClient.invalidateQueries({ queryKey: ["assessments"] });
                          
                          setShowClientSwitcher(false);
                          
                          // Reload page to ensure all data is refreshed
                          window.location.reload();
                        } catch (err: any) {
                          console.error("[ProjectManager] Error switching client:", err);
                          setAlert({ 
                            message: err.message || "Failed to switch client", 
                            variant: "error" 
                          });
                          setSwitchingClient(false);
                        }
                      }}
                      disabled={switchingClient || client.id === currentUser.clientId}
                      className={`w-full text-left px-3 py-2.5 text-sm hover:bg-gray-50 transition-colors ${
                        client.id === currentUser.clientId
                          ? "bg-blue-50 text-blue-700 font-medium"
                          : "text-gray-700"
                      } ${
                        switchingClient ? "opacity-50 cursor-not-allowed" : ""
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">{client.name}</p>
                          <p className="text-xs text-gray-500 capitalize">{t("platformSettings.sections.userManagement.role")}: {t(`platformSettings.roles.${client.role}`)}</p>
                        </div>
                        {client.id === currentUser.clientId && (
                          <span className="text-xs text-blue-600 font-medium">{t("projectManager.current")}</span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Super Admin & Platform Settings Section */}
        {!sidebarCollapsed && (
          <div className="border-t border-gray-200 p-4 flex-shrink-0 space-y-2">
            {isSuperAdmin && (
              <button
                onClick={() => setShowClientManagement(true)}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-purple-700 bg-white border border-purple-300 rounded-lg hover:bg-purple-50 hover:border-purple-400 transition-colors"
              >
                <Building2 className="w-5 h-5 text-purple-600" />
                <span>{t("projectManager.clientManagement")}</span>
              </button>
            )}
            {/* Show Analytics button for editor, admin, or owner roles */}
            {(userRole === "editor" || userRole === "admin" || userRole === "owner") && (
              <button
                onClick={() => setShowAnalytics(true)}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-blue-700 bg-white border border-blue-300 rounded-lg hover:bg-blue-50 hover:border-blue-400 transition-colors"
              >
                <BarChart3 className="w-5 h-5 text-blue-600" />
                <span>Analytics</span>
              </button>
            )}
            {/* Only show Platform Settings button for admin and owner roles */}
            {(userRole === "owner" || userRole === "admin") && (
              <button
                onClick={() => {
                  setPlatformSettingsSection("api-keys");
                  setShowPlatformSettings(true);
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 transition-colors"
              >
                <Settings className="w-5 h-5 text-gray-600" />
                <span>{t("projectManager.platformSettings")}</span>
              </button>
            )}
            <button
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                
                console.log("[ProjectManager] Logout button clicked");
                
                try {
                  // Try to call logout endpoint (non-blocking)
                  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {
                    // Ignore errors, we'll logout locally anyway
                  });
                } catch (error) {
                  console.error("[ProjectManager] Logout API error:", error);
                }
                
                // Clear token
                localStorage.removeItem("token");
                console.log("[ProjectManager] Token cleared from localStorage");
                
                // Invalidate all queries to clear cached user data
                queryClient.clear();
                console.log("[ProjectManager] Query cache cleared");
                
                // Redirect to login
                setLocation("/login");
                console.log("[ProjectManager] Redirecting to login");
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 hover:border-red-400 transition-colors mt-2"
            >
              <LogOut className="w-5 h-5 text-red-600" />
              <span>{t("projectManager.logout")}</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Content Area - Only show when no assessment is selected */}
      {!selectedAssessment && (
        <div className="relative flex">
          {/* Collapsed State - Show button to reopen */}
          {assessmentsListCollapsed && (
            <button
              onClick={() => setAssessmentsListCollapsed(false)}
              className="absolute left-0 top-4 z-20 p-2 bg-white border border-gray-200 rounded-r-lg shadow-md hover:bg-gray-50 transition-all duration-300"
              title="Show Assessments"
            >
              <Menu className="w-5 h-5 text-gray-600" />
            </button>
          )}

          {/* Content Area */}
          <div className={`${assessmentsListCollapsed ? 'w-0 overflow-hidden' : 'flex-1'} bg-gray-50 transition-all duration-300`}>
            {!assessmentsListCollapsed && (
              <>
                {/* Header with title and X button */}
                <div className="bg-white border-b border-gray-200 p-4 flex items-center justify-between">
                  <h2 className="text-lg font-semibold text-gray-900">{t("assessmentList.title")}</h2>
                  <button
                    onClick={() => setAssessmentsListCollapsed(true)}
                    className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
                    title="Hide assessments"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {/* AssessmentList component */}
                <AssessmentList 
                  onSelectAssessment={(assessment) => {
                    if (onSelectAssessment) {
                      onSelectAssessment(assessment, { openInReview: true });
                    }
                  }}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Assessment Settings Modal */}
      {settingsAssessment && (
        <AssessmentSettingsModal
          assessment={settingsAssessment}
          onClose={() => setSettingsAssessment(null)}
        />
      )}

      {/* Client Management Modal */}
      {showClientManagement && (
        <ClientManagementModal
          onClose={() => setShowClientManagement(false)}
        />
      )}

      {/* Analytics Modal */}
      {showAnalytics && (
        <AnalyticsModal 
          onClose={() => setShowAnalytics(false)}
        />
      )}

      {/* Platform Settings Modal */}
      {showPlatformSettings && (
        <PlatformSettingsModal 
          onClose={() => setShowPlatformSettings(false)}
          initialSection={platformSettingsSection}
        />
      )}

      {/* AI Assessment Modal */}
      <AIAssessmentModal
        isOpen={showAIAssessmentModal}
        project={selectedProjectForAI}
        onClose={() => {
          setShowAIAssessmentModal(false);
          setSelectedProjectForAI(null);
        }}
        onSuccess={() => {
          // Optionally refresh or select the generated assessment
        }}
      />

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl p-6 max-w-md w-full mx-4">
            <h3 className="text-lg font-semibold text-gray-900 mb-2">
              {deleteConfirm.type === "campaign" ? t("projectManager.deleteCampaign") : deleteConfirm.type === "project" ? t("projectManager.deleteProject") : t("projectManager.deleteAssessment")}
            </h3>
            <p className="text-sm text-gray-600 mb-4">
              {t(`projectManager.deleteConfirm.${deleteConfirm.type}`, { name: deleteConfirm.name })}
            </p>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setDeleteConfirm(null)}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleDelete}
                disabled={deleteCampaign.isPending || deleteProject.isPending || deleteAssessment.isPending}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {deleteCampaign.isPending || deleteProject.isPending || deleteAssessment.isPending ? t("common.processing") : t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}
      
      {/* Clone Assessment Modal */}
      {cloneAssessment && (
        <CloneMoveAssessmentModal
          isOpen={!!cloneAssessment}
          onClose={() => setCloneAssessment(null)}
          assessment={cloneAssessment}
          mode="clone"
          onConfirm={(targetProjectId, newName) => {
            cloneAssessmentMutation.mutate({
              assessmentId: cloneAssessment.id,
              targetProjectId,
              newName,
            });
          }}
          isLoading={cloneAssessmentMutation.isPending}
        />
      )}

      {/* Move Assessment Modal */}
      {moveAssessment && (
        <CloneMoveAssessmentModal
          isOpen={!!moveAssessment}
          onClose={() => setMoveAssessment(null)}
          assessment={moveAssessment}
          mode="move"
          onConfirm={(targetProjectId) => {
            moveAssessmentMutation.mutate({
              assessmentId: moveAssessment.id,
              targetProjectId,
            });
          }}
          isLoading={moveAssessmentMutation.isPending}
        />
      )}

      {/* Alert Modal */}
      {alert && (
        <AlertModal
          isOpen={!!alert}
          onClose={() => setAlert(null)}
          message={alert.message}
          variant={alert.variant || "error"}
        />
      )}
    </div>
  );
}

