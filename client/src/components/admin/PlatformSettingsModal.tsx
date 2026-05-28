import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18n from "../../lib/i18n";
import { X, CheckCircle, Eye, EyeOff, Key, Shield, Plus, Trash2, Video, Settings, Users, Edit2, Mail, FileText, Save, Lock, Globe } from "lucide-react";
import type { PlatformSettings } from "@shared/schema";
import ConfirmModal from "../common/ConfirmModal";
import AlertModal from "../common/AlertModal";
import type { User, Campaign, Assessment } from "@shared/schema";
import { useCurrentUser } from "../../hooks/useCurrentUser";

interface PlatformSettingsModalProps {
  onClose: () => void;
  initialSection?: "api-keys" | "models" | "access" | "media" | "localization" | "system-prompts" | "user-management";
}

interface LLMConfig {
  openai: {
    apiKey?: string;
    enabled: boolean;
  };
  googleGemini: {
    apiKey?: string;
    enabled: boolean;
  };
  openRouter: {
    apiKey?: string;
    enabled: boolean;
  };
  visionModel?: string;
  aiBuilderModel?: string;
}

// ROLE_LABELS will be replaced with translations using t() function

interface UserWithRole extends Omit<User, "password"> {
  clientRole: string;
}

export default function PlatformSettingsModal({ onClose, initialSection = "api-keys" }: PlatformSettingsModalProps) {
  const { t } = useTranslation();
  const { data: currentUser, isLoading: userLoading } = useCurrentUser();
  const [activeSection, setActiveSection] = useState<"api-keys" | "models" | "access" | "media" | "localization" | "system-prompts" | "user-management">(initialSection);

  // Update active section when initialSection prop changes
  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  // Get user role (prefer clientRole over role)
  const userRole = currentUser?.clientRole || currentUser?.role;
  const canManageUsers = userRole === "admin" || userRole === "owner";

  // Redirect to access section if user tries to access hidden sections
  useEffect(() => {
    if (currentUser && !currentUser.isSuperAdmin) {
      if (activeSection === "api-keys" || activeSection === "models" || activeSection === "system-prompts" || activeSection === "media") {
        setActiveSection("access");
      }
    }
    // Redirect to access section if viewer/editor tries to access user-management
    if (currentUser && !canManageUsers && activeSection === "user-management") {
      setActiveSection("access");
    }
  }, [currentUser, activeSection, canManageUsers]);

  // Show loading state while checking user
  if (userLoading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
        <div className="bg-white rounded-lg shadow-xl p-6">
          <p className="text-gray-500">Loading...</p>
        </div>
      </div>
    );
  }

  // Show access denied if user is not admin or owner
  if (!currentUser || (userRole !== "owner" && userRole !== "admin")) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
        <div className="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 p-6">
          <div className="flex items-center gap-3 mb-4">
            <Lock className="w-6 h-6 text-red-600" />
            <h3 className="text-lg font-semibold text-gray-900">{t("platformSettings.accessDenied")}</h3>
          </div>
          <p className="text-sm text-gray-600 mb-6">
            {t("platformSettings.accessDeniedMessage")}
          </p>
          <button
            onClick={onClose}
            className="w-full px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 text-sm font-medium"
          >
            {t("common.close")}
          </button>
        </div>
      </div>
    );
  }
  const [llmConfig, setLlmConfig] = useState<LLMConfig>({
    openai: { apiKey: "", enabled: false },
    googleGemini: { apiKey: "", enabled: false },
    openRouter: { apiKey: "", enabled: false },
    visionModel: "",
    aiBuilderModel: "",
  });
  const [hasApiKeys, setHasApiKeys] = useState({
    openai: false,
    googleGemini: false,
    openRouter: false,
  });
  const [availableVisionModels, setAvailableVisionModels] = useState<Array<{ id: string; name: string; provider: string }>>([]);
  const [aiBuilderProvider, setAiBuilderProvider] = useState<"openai" | "googleGemini" | "openRouter" | "">("");
  const [availableAIBuilderModels, setAvailableAIBuilderModels] = useState<Array<{ id: string; name: string; provider: string }>>([]);
  const [showKeys, setShowKeys] = useState({
    openai: false,
    googleGemini: false,
    openRouter: false,
  });
  const [showSuccess, setShowSuccess] = useState(false);
  const [domainWhitelist, setDomainWhitelist] = useState<{
    enabled: boolean;
    domains: string[];
  }>({
    enabled: false,
    domains: [],
  });
  const [newDomain, setNewDomain] = useState("");
  const [videoRecordingResolution, setVideoRecordingResolution] = useState<"480p" | "720p" | "1080p">("480p");
  const [language, setLanguage] = useState<string>("en");
  
  // System Prompts state
  const [systemPrompts, setSystemPrompts] = useState<{
    assessmentGeneration?: string;
    mediaResponseReview?: string;
    aiReviewSystem?: string;
    videoAnalysis?: string;
    assessmentGenerationSystem?: string;
  }>({});
  const [editingPrompt, setEditingPrompt] = useState<string | null>(null);
  const [promptEditValue, setPromptEditValue] = useState<string>("");

  // User Management state
  const [userManagementTab, setUserManagementTab] = useState<"users" | "invites">("users");
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [showUserForm, setShowUserForm] = useState(false);
  const [editingUser, setEditingUser] = useState<UserWithRole | null>(null);
  const [userManagementAlert, setUserManagementAlert] = useState<{ message: string; variant?: "success" | "error" | "warning" | "info" } | null>(null);
  const [deleteUserConfirm, setDeleteUserConfirm] = useState<{ id: string; email: string } | null>(null);
  const [deleteInviteConfirm, setDeleteInviteConfirm] = useState<{ id: string; email: string } | null>(null);
  const [inviteForm, setInviteForm] = useState({ email: "", role: "viewer" });
  const [userForm, setUserForm] = useState({ email: "", firstName: "", lastName: "", role: "viewer", password: "" });

  const queryClient = useQueryClient();

  // Fetch current settings
  const { data: settings, isLoading } = useQuery<PlatformSettings>({
    queryKey: ["platform-settings"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/platform-settings", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch settings");
      return res.json();
    },
    refetchOnMount: true, // Ensure fresh data when modal opens
  });

  // Fetch available vision models
  const { data: visionModels } = useQuery({
    queryKey: ["vision-models", llmConfig.googleGemini.enabled, hasApiKeys.googleGemini],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/llm-models", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return [];
      const data = await res.json();
      // Filter for vision-capable models (Gemini models that support vision)
      const visionModels: Array<{ id: string; name: string; provider: string }> = [];
      // Only include Gemini models if Google Gemini is enabled and has an API key
      if ((llmConfig.googleGemini.apiKey || hasApiKeys.googleGemini) && data.googleGemini) {
        if (data.googleGemini) {
          visionModels.push(...data.googleGemini.map((m: any) => ({ ...m, provider: "googleGemini" })));
        }
      }
      return visionModels;
    },
    enabled: hasApiKeys.googleGemini,
  });

  // Fetch available LLM models for AI Builder
  // Refetch when OpenAI/Google/OpenRouter is enabled to ensure we get all models
  const { data: allLLMModels, refetch: refetchLLMModels } = useQuery<{
    openai: Array<{ id: string; name: string; provider: string }>;
    googleGemini: Array<{ id: string; name: string; provider: string }>;
    openRouter: Array<{ id: string; name: string; provider: string }>;
  }>({
    queryKey: ["llm-models", llmConfig.openai.enabled, llmConfig.googleGemini.enabled, llmConfig.openRouter.enabled, hasApiKeys.openai, hasApiKeys.googleGemini, hasApiKeys.openRouter],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/llm-models", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return { openai: [], googleGemini: [], openRouter: [] };
      const data = await res.json();
      return {
        openai: (data.openai || []).map((m: any) => ({ ...m, provider: "openai" })),
        googleGemini: (data.googleGemini || []).map((m: any) => ({ ...m, provider: "googleGemini" })),
        openRouter: (data.openRouter || []).map((m: any) => ({ ...m, provider: "openRouter" })),
      };
    },
    staleTime: 0, // Always refetch to ensure we get latest models
  });

  // Update settings when loaded
  useEffect(() => {
    if (settings?.llmConfig) {
      const openaiHasKey = !!(settings.llmConfig.openai as any)?.hasApiKey;
      const geminiHasKey = !!(settings.llmConfig.googleGemini as any)?.hasApiKey;
      const openRouterHasKey = !!(settings.llmConfig.openRouter as any)?.hasApiKey;

      setLlmConfig({
        openai: {
          apiKey: "", // Don't show existing keys for security
          enabled: settings.llmConfig.openai?.enabled || openaiHasKey,
        },
        googleGemini: {
          apiKey: "",
          enabled: settings.llmConfig.googleGemini?.enabled || geminiHasKey,
        },
        openRouter: {
          apiKey: "",
          enabled: settings.llmConfig.openRouter?.enabled || openRouterHasKey,
        },
        visionModel: settings.llmConfig.visionModel || "",
        aiBuilderModel: settings.llmConfig.aiBuilderModel || "",
      });
      
      setHasApiKeys({
        openai: openaiHasKey,
        googleGemini: geminiHasKey,
        openRouter: openRouterHasKey,
      });
      
      // Determine provider from aiBuilderModel
      const aiModel = settings.llmConfig.aiBuilderModel || "";
      if (aiModel) {
        // Check for OpenRouter format first (contains "/")
        if (aiModel.includes("/") && !aiModel.startsWith("openai/")) {
          setAiBuilderProvider("openRouter");
        } else if (aiModel.startsWith("openai/") || (aiModel.includes("gpt") && !aiModel.includes("/"))) {
          setAiBuilderProvider("openai");
        } else if (aiModel.includes("gemini")) {
          setAiBuilderProvider("googleGemini");
        }
      }
    }
    if (settings?.domainWhitelist) {
      setDomainWhitelist({
        enabled: settings.domainWhitelist.enabled || false,
        domains: settings.domainWhitelist.domains || [],
      });
    }
    if (settings?.systemPrompts) {
      setSystemPrompts(settings.systemPrompts || {});
    }
    if (settings?.language) {
      setLanguage(settings.language);
    } else {
      setLanguage("en"); // Default to English if not set
    }
    if (settings?.videoRecordingResolution) {
      const resolution = settings.videoRecordingResolution as "480p" | "720p" | "1080p";
      if (resolution === "480p" || resolution === "720p" || resolution === "1080p") {
        setVideoRecordingResolution(resolution);
      }
    }
  }, [settings]);

  useEffect(() => {
    if (visionModels) {
      setAvailableVisionModels(visionModels);
    }
  }, [visionModels]);

  // Update available AI Builder models based on selected provider
  useEffect(() => {
    if (!allLLMModels) return;
    
    if (aiBuilderProvider === "openai") {
      setAvailableAIBuilderModels(allLLMModels.openai || []);
      // If OpenAI is selected but no models are available, refetch to ensure we get them
      if ((allLLMModels.openai || []).length === 0 && llmConfig.openai.enabled && hasApiKeys.openai) {
        console.log("[PlatformSettings] OpenAI selected but no models, refetching...");
        refetchLLMModels();
      }
    } else if (aiBuilderProvider === "googleGemini") {
      setAvailableAIBuilderModels(allLLMModels.googleGemini || []);
    } else if (aiBuilderProvider === "openRouter") {
      setAvailableAIBuilderModels(allLLMModels.openRouter || []);
    } else {
      setAvailableAIBuilderModels([]);
    }
  }, [aiBuilderProvider, allLLMModels, llmConfig.openai.enabled, hasApiKeys.openai, refetchLLMModels]);
  
  // Refetch models when OpenAI is enabled (to ensure we get all models)
  useEffect(() => {
    if (llmConfig.openai.enabled && hasApiKeys.openai) {
      console.log("[PlatformSettings] OpenAI enabled with API key, refetching models...");
      refetchLLMModels();
    }
  }, [llmConfig.openai.enabled, hasApiKeys.openai, refetchLLMModels]);

  // User Management queries
  const { data: users = [], isLoading: usersLoading } = useQuery<UserWithRole[]>({
    queryKey: ["users"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/users", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch users");
      return res.json();
    },
  });

  const { data: invites = [], isLoading: invitesLoading } = useQuery({
    queryKey: ["user-invites"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/user-invites", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return [];
      return res.json();
    },
  });

  // User Management mutations
  const createInvite = useMutation({
    mutationFn: async (data: { email: string; role: string }) => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/user-invites", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to create invite");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user-invites"] });
      setShowInviteForm(false);
      setInviteForm({ email: "", role: "viewer" });
      setUserManagementAlert({ message: "Invite sent successfully!", variant: "success" });
      setTimeout(() => setUserManagementAlert(null), 2000);
    },
    onError: (error) => {
      setUserManagementAlert({ message: `Failed to send invite: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const createUser = useMutation({
    mutationFn: async (data: typeof userForm) => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to create user");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setShowUserForm(false);
      setUserForm({ email: "", firstName: "", lastName: "", role: "viewer", password: "" });
      setUserManagementAlert({ message: "User created successfully!", variant: "success" });
      setTimeout(() => setUserManagementAlert(null), 2000);
    },
    onError: (error) => {
      setUserManagementAlert({ message: `Failed to create user: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const updateUser = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<typeof userForm> }) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/users/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to update user");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setEditingUser(null);
      setUserForm({ email: "", firstName: "", lastName: "", role: "viewer", password: "" });
      setUserManagementAlert({ message: "User updated successfully!", variant: "success" });
      setTimeout(() => setUserManagementAlert(null), 2000);
    },
    onError: (error) => {
      setUserManagementAlert({ message: `Failed to update user: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const deleteUser = useMutation({
    mutationFn: async (id: string) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/users/${id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to delete user");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setUserManagementAlert({ message: "User removed successfully!", variant: "success" });
      setTimeout(() => setUserManagementAlert(null), 2000);
    },
    onError: (error) => {
      setUserManagementAlert({ message: `Failed to remove user: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
      setDeleteUserConfirm(null);
    },
  });

  const deleteInvite = useMutation({
    mutationFn: async (id: string) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/user-invites/${id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to delete invite");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user-invites"] });
      setUserManagementAlert({ message: "Invite cancelled successfully!", variant: "success" });
      setTimeout(() => setUserManagementAlert(null), 2000);
    },
    onError: (error) => {
      setUserManagementAlert({ message: `Failed to cancel invite: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
      setDeleteInviteConfirm(null);
    },
  });

  const handleEditUser = (user: UserWithRole) => {
    setEditingUser(user);
    setUserForm({
      email: user.email,
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      role: user.clientRole,
      password: "",
    });
    setShowUserForm(true);
  };

  const handleSaveUser = () => {
    if (editingUser) {
      updateUser.mutate({ id: editingUser.id, data: userForm });
    } else {
      createUser.mutate(userForm);
    }
  };

  const updateSettings = useMutation({
    mutationFn: async (data: { llmConfig: LLMConfig; domainWhitelist: { enabled: boolean; domains: string[] }; videoRecordingResolution: "480p" | "720p" | "1080p"; language?: string; systemPrompts?: any }) => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/platform-settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to update settings" }));
        throw new Error(errorData.error || `Failed to update settings: ${res.status}`);
      }

      return res.json();
    },
    onSuccess: (data) => {
      // Update local state optimistically from response
      if (data.language) {
        setLanguage(data.language);
      }

      if (data.llmConfig) {
        setHasApiKeys({
          openai: !!(data.llmConfig.openai as any)?.hasApiKey,
          googleGemini: !!(data.llmConfig.googleGemini as any)?.hasApiKey,
          openRouter: !!(data.llmConfig.openRouter as any)?.hasApiKey,
        });
        setLlmConfig((prev) => ({
          ...prev,
          openai: {
            ...prev.openai,
            apiKey: "",
            enabled: data.llmConfig?.openai?.enabled ?? prev.openai.enabled,
          },
          googleGemini: {
            ...prev.googleGemini,
            apiKey: "",
            enabled: data.llmConfig?.googleGemini?.enabled ?? prev.googleGemini.enabled,
          },
          openRouter: {
            ...prev.openRouter,
            apiKey: "",
            enabled: data.llmConfig?.openRouter?.enabled ?? prev.openRouter.enabled,
          },
          visionModel: data.llmConfig.visionModel || prev.visionModel || "",
          aiBuilderModel: data.llmConfig.aiBuilderModel || prev.aiBuilderModel || "",
        }));
      }
      
      // Update the query cache directly so I18nProvider picks it up immediately
      // This ensures the language change is reflected instantly without waiting for refetch
      queryClient.setQueryData<PlatformSettings>(["platform-settings"], (oldData) => {
        if (oldData) {
          return { ...oldData, ...data };
        }
        return data as PlatformSettings;
      });
      
      // Invalidate and refetch, but preserve language if refetch doesn't include it
      queryClient.invalidateQueries({ queryKey: ["platform-settings"] });
      queryClient.invalidateQueries({ queryKey: ["llm-models"] });
      queryClient.invalidateQueries({ queryKey: ["vision-models"] });
      queryClient.refetchQueries({ queryKey: ["platform-settings"] }).then((results) => {
        // Ensure language is preserved after refetch
        const refetchedData = queryClient.getQueryData<PlatformSettings>(["platform-settings"]);
        if (refetchedData && data.language && !refetchedData.language) {
          // If refetch lost the language, restore it
          queryClient.setQueryData<PlatformSettings>(["platform-settings"], {
            ...refetchedData,
            language: data.language,
          });
        }
        setShowSuccess(true);
        setTimeout(() => {
          setShowSuccess(false);
          onClose();
        }, 1500);
      });
    },
    onError: (error) => {
      console.error("Error updating settings:", error);
      alert(`Failed to save settings: ${error instanceof Error ? error.message : "Unknown error"}`);
    },
  });

  const handleSave = () => {
    // Always send language to ensure it's persisted
    // This ensures language selection is saved even if it matches the current value
    const languageToSend = language || "en";
    
    // Build settings to save
    const settingsToSave: any = {
      domainWhitelist: domainWhitelist,
      language: languageToSend,
      systemPrompts: systemPrompts,
    };
    
    // Only include llmConfig and videoRecordingResolution for super admins
    if (currentUser?.isSuperAdmin) {
      // Only send API keys if they were changed (not empty)
      // If a key already exists and user didn't enter a new one, don't send apiKey field at all
      const configToSave: LLMConfig = {
        openai: {
          ...llmConfig.openai,
          enabled:
            llmConfig.openai.enabled ||
            hasApiKeys.openai ||
            !!(llmConfig.openai.apiKey && llmConfig.openai.apiKey.trim()),
          apiKey: llmConfig.openai.apiKey && llmConfig.openai.apiKey.trim() !== "" 
            ? llmConfig.openai.apiKey 
            : undefined,
        },
        googleGemini: {
          ...llmConfig.googleGemini,
          enabled:
            llmConfig.googleGemini.enabled ||
            hasApiKeys.googleGemini ||
            !!(llmConfig.googleGemini.apiKey && llmConfig.googleGemini.apiKey.trim()),
          apiKey: llmConfig.googleGemini.apiKey && llmConfig.googleGemini.apiKey.trim() !== "" 
            ? llmConfig.googleGemini.apiKey 
            : undefined,
        },
        openRouter: {
          ...llmConfig.openRouter,
          enabled:
            llmConfig.openRouter.enabled ||
            hasApiKeys.openRouter ||
            !!(llmConfig.openRouter.apiKey && llmConfig.openRouter.apiKey.trim()),
          apiKey: llmConfig.openRouter.apiKey && llmConfig.openRouter.apiKey.trim() !== "" 
            ? llmConfig.openRouter.apiKey 
            : undefined,
        },
        visionModel: llmConfig.visionModel?.trim() || undefined,
        aiBuilderModel: llmConfig.aiBuilderModel?.trim() || undefined,
      };
      settingsToSave.llmConfig = configToSave;
      settingsToSave.videoRecordingResolution = videoRecordingResolution;
    }
    
    updateSettings.mutate(settingsToSave);
  };

  const addDomain = () => {
    const domain = newDomain.trim().toLowerCase();
    if (domain && !domainWhitelist.domains.includes(domain)) {
      // Validate domain format (basic validation)
      const domainRegex = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i;
      if (domainRegex.test(domain)) {
        setDomainWhitelist({
          ...domainWhitelist,
          domains: [...domainWhitelist.domains, domain],
        });
        setNewDomain("");
      } else {
        alert("Please enter a valid domain (e.g., example.com)");
      }
    }
  };

  const removeDomain = (domainToRemove: string) => {
    setDomainWhitelist({
      ...domainWhitelist,
      domains: domainWhitelist.domains.filter((d) => d !== domainToRemove),
    });
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
        <div className="bg-white rounded-lg shadow-xl p-6">
          <p>Loading settings...</p>
        </div>
      </div>
    );
  }

  // Render section content
  const renderSectionContent = () => {
    // Redirect hidden sections for non-super admins
    if (!currentUser?.isSuperAdmin) {
      if (activeSection === "api-keys" || activeSection === "models" || activeSection === "system-prompts" || activeSection === "media") {
        return (
          <div className="p-6 text-center text-gray-500">
            <p>{t("platformSettings.superAdminOnly")}</p>
          </div>
        );
      }
    }

    switch (activeSection) {
      case "api-keys":
        return (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">{t("platformSettings.sections.apiKeys.title")}</h3>
              <p className="text-sm text-gray-600 mb-4">
                {t("platformSettings.sections.apiKeys.description")}
              </p>

              {/* OpenAI */}
              <div className="mb-4 p-4 border border-gray-200 rounded-lg">
                <label className="flex items-center gap-3 cursor-pointer mb-3">
                  <input
                    type="checkbox"
                    checked={llmConfig.openai.enabled}
                    onChange={(e) =>
                      setLlmConfig({
                        ...llmConfig,
                        openai: { ...llmConfig.openai, enabled: e.target.checked },
                      })
                    }
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded"
                  />
                  <span className="font-medium text-gray-900">{t("platformSettings.sections.apiKeys.openai")}</span>
                </label>
                <div className="space-y-3 mt-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-sm font-medium text-gray-700">
                        {t("platformSettings.sections.apiKeys.apiKey")}
                      </label>
                      {hasApiKeys.openai && !llmConfig.openai.apiKey && (
                        <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                          <span className="w-2 h-2 bg-green-500 rounded-full"></span>
                          Key saved
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showKeys.openai ? "text" : "password"}
                        value={llmConfig.openai.apiKey}
                        onChange={(e) => {
                          setLlmConfig({
                            ...llmConfig,
                            openai: {
                              ...llmConfig.openai,
                              apiKey: e.target.value,
                              enabled: e.target.value.trim() ? true : llmConfig.openai.enabled,
                            },
                          });
                          if (e.target.value && hasApiKeys.openai) {
                            setHasApiKeys({ ...hasApiKeys, openai: false });
                          }
                        }}
                        placeholder={hasApiKeys.openai ? "Enter new key to replace existing..." : t("platformSettings.sections.apiKeys.apiKeyPlaceholder")}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg pr-10"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowKeys({ ...showKeys, openai: !showKeys.openai })
                        }
                        className="absolute right-2 top-2 text-gray-400 hover:text-gray-600"
                      >
                        {showKeys.openai ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      {t("platformSettings.sections.apiKeys.apiKeyHint")} Required for audio transcription (Whisper).
                    </p>
                  </div>
                </div>
              </div>

              {/* Google Gemini */}
              <div className="mb-4 p-4 border border-gray-200 rounded-lg">
                <label className="flex items-center gap-3 cursor-pointer mb-3">
                  <input
                    type="checkbox"
                    checked={llmConfig.googleGemini.enabled}
                    onChange={(e) =>
                      setLlmConfig({
                        ...llmConfig,
                        googleGemini: { ...llmConfig.googleGemini, enabled: e.target.checked },
                      })
                    }
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded"
                  />
                  <span className="font-medium text-gray-900">{t("platformSettings.sections.apiKeys.googleGemini")}</span>
                </label>
                <div className="space-y-3 mt-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-sm font-medium text-gray-700">
                        {t("platformSettings.sections.apiKeys.apiKey")}
                      </label>
                      {hasApiKeys.googleGemini && !llmConfig.googleGemini.apiKey && (
                        <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                          <span className="w-2 h-2 bg-green-500 rounded-full"></span>
                          Key saved
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showKeys.googleGemini ? "text" : "password"}
                        value={llmConfig.googleGemini.apiKey}
                        onChange={(e) => {
                          setLlmConfig({
                            ...llmConfig,
                            googleGemini: {
                              ...llmConfig.googleGemini,
                              apiKey: e.target.value,
                              enabled: e.target.value.trim() ? true : llmConfig.googleGemini.enabled,
                            },
                          });
                          if (e.target.value && hasApiKeys.googleGemini) {
                            setHasApiKeys({ ...hasApiKeys, googleGemini: false });
                          }
                        }}
                        placeholder={hasApiKeys.googleGemini ? "Enter new key to replace existing..." : "AIza..."}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg pr-10"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowKeys({ ...showKeys, googleGemini: !showKeys.googleGemini })
                        }
                        className="absolute right-2 top-2 text-gray-400 hover:text-gray-600"
                      >
                        {showKeys.googleGemini ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      {t("platformSettings.sections.apiKeys.apiKeyHint")}
                    </p>
                  </div>
                </div>
              </div>

              {/* OpenRouter */}
              <div className="mb-4 p-4 border border-gray-200 rounded-lg">
                <label className="flex items-center gap-3 cursor-pointer mb-3">
                  <input
                    type="checkbox"
                    checked={llmConfig.openRouter.enabled}
                    onChange={(e) =>
                      setLlmConfig({
                        ...llmConfig,
                        openRouter: { ...llmConfig.openRouter, enabled: e.target.checked },
                      })
                    }
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded"
                  />
                  <span className="font-medium text-gray-900">{t("platformSettings.sections.apiKeys.openRouter")}</span>
                </label>
                <div className="space-y-3 mt-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-sm font-medium text-gray-700">
                        {t("platformSettings.sections.apiKeys.apiKey")}
                      </label>
                      {hasApiKeys.openRouter && !llmConfig.openRouter.apiKey && (
                        <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                          <span className="w-2 h-2 bg-green-500 rounded-full"></span>
                          Key saved
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showKeys.openRouter ? "text" : "password"}
                        value={llmConfig.openRouter.apiKey}
                        onChange={(e) => {
                          setLlmConfig({
                            ...llmConfig,
                            openRouter: {
                              ...llmConfig.openRouter,
                              apiKey: e.target.value,
                              enabled: e.target.value.trim() ? true : llmConfig.openRouter.enabled,
                            },
                          });
                          if (e.target.value && hasApiKeys.openRouter) {
                            setHasApiKeys({ ...hasApiKeys, openRouter: false });
                          }
                        }}
                        placeholder={hasApiKeys.openRouter ? "Enter new key to replace existing..." : "sk-or-..."}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg pr-10"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowKeys({ ...showKeys, openRouter: !showKeys.openRouter })
                        }
                        className="absolute right-2 top-2 text-gray-400 hover:text-gray-600"
                      >
                        {showKeys.openRouter ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      {t("platformSettings.sections.apiKeys.apiKeyHint")}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );

      case "models":
        return (
          <div className="space-y-6">
            {/* Vision Model for Identity Verification */}
            <div>
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Vision Model for Identity Verification</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Vision Model
                  </label>
                  <select
                    value={llmConfig.visionModel || ""}
                    onChange={(e) =>
                      setLlmConfig({
                        ...llmConfig,
                        visionModel: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                    disabled={!hasApiKeys.googleGemini || availableVisionModels.length === 0}
                  >
                    <option value="">Select a vision model...</option>
                    {availableVisionModels.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.name} ({model.provider})
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-gray-500 mt-1">
                    Used for comparing screenshots (countdown vs 2-minute) and extracting names from Photo IDs during liveness verification.
                    {!hasApiKeys.googleGemini && (
                      <span className="text-yellow-600"> Configure a Google Gemini API key above to see available vision models.</span>
                    )}
                    {hasApiKeys.googleGemini && availableVisionModels.length === 0 && (
                      <span className="text-yellow-600"> Loading vision models... Make sure Google Gemini API key is configured.</span>
                    )}
                  </p>
                </div>
              </div>
            </div>

            {/* AI Model for Assessment Builder */}
            <div className="border-t border-gray-200 pt-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">AI Model for Assessment Builder</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Provider
                  </label>
                  <select
                    value={aiBuilderProvider}
                    onChange={(e) => {
                      const provider = e.target.value as "openai" | "googleGemini" | "openRouter" | "";
                      setAiBuilderProvider(provider);
                      // Clear model when provider changes
                      setLlmConfig({
                        ...llmConfig,
                        aiBuilderModel: "",
                      });
                      // Refetch models when provider changes to ensure we have the latest list
                      if (provider) {
                        console.log(`[PlatformSettings] Provider changed to ${provider}, refetching models...`);
                        refetchLLMModels();
                      }
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                  >
                    <option value="">Select a provider...</option>
                    <option value="openai">OpenAI</option>
                    <option value="googleGemini">Google Gemini</option>
                    <option value="openRouter">OpenRouter</option>
                  </select>
                </div>
                {aiBuilderProvider && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Model
                    </label>
                    <select
                      value={llmConfig.aiBuilderModel || ""}
                      onChange={(e) =>
                        setLlmConfig({
                          ...llmConfig,
                          aiBuilderModel: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                      disabled={availableAIBuilderModels.length === 0}
                    >
                      <option value="">Select a model...</option>
                      {availableAIBuilderModels.map((model) => (
                        <option key={model.id} value={model.id}>
                          {model.name}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500 mt-1">
                      Used for generating assessments automatically based on job descriptions and requirements.
                      {availableAIBuilderModels.length === 0 && (
                        <span className="text-yellow-600"> Configure {aiBuilderProvider === "openai" ? "OpenAI" : aiBuilderProvider === "googleGemini" ? "Google Gemini" : "OpenRouter"} API key above to see available models.</span>
                      )}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        );

      case "access":
        return (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 mb-4">{t("platformSettings.sections.access.title")}</h3>
              <p className="text-sm text-gray-600 mb-4">
                {t("platformSettings.sections.access.description")}
              </p>

              <div className="space-y-4">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={domainWhitelist.enabled}
                    onChange={(e) =>
                      setDomainWhitelist({
                        ...domainWhitelist,
                        enabled: e.target.checked,
                      })
                    }
                    className="w-4 h-4 text-blue-600 border-gray-300 rounded"
                  />
                  <span className="font-medium text-gray-900">{t("platformSettings.sections.access.enableWhitelist")}</span>
                </label>

                {domainWhitelist.enabled && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        {t("platformSettings.sections.access.domains")}
                      </label>
                      <div className="flex gap-2 mb-3">
                        <input
                          type="text"
                          value={newDomain}
                          onChange={(e) => setNewDomain(e.target.value)}
                          onKeyPress={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addDomain();
                            }
                          }}
                          placeholder={t("platformSettings.sections.access.domainPlaceholder")}
                          className="flex-1 px-3 py-2 border border-gray-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={addDomain}
                          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
                        >
                          <Plus className="w-4 h-4" />
                          {t("common.add")}
                        </button>
                      </div>

                      {domainWhitelist.domains.length > 0 ? (
                        <div className="space-y-2">
                          {domainWhitelist.domains.map((domain) => (
                            <div
                              key={domain}
                              className="flex items-center justify-between p-3 bg-gray-50 border border-gray-200 rounded-lg"
                            >
                              <span className="text-sm font-medium text-gray-900">{domain}</span>
                              <button
                                type="button"
                                onClick={() => removeDomain(domain)}
                                className="text-red-600 hover:text-red-800"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-gray-500 italic">No domains added yet. Add domains to restrict login access.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );

      case "media":
        return (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 mb-4">{t("platformSettings.sections.media.title")}</h3>
              <p className="text-sm text-gray-600 mb-4">
                {t("platformSettings.sections.media.description")}
              </p>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("platformSettings.sections.media.resolution")}
                </label>
                <select
                  value={videoRecordingResolution}
                  onChange={(e) => setVideoRecordingResolution(e.target.value as "480p" | "720p" | "1080p")}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                >
                  <option value="480p">{t("platformSettings.sections.media.resolution480p")}</option>
                  <option value="720p">{t("platformSettings.sections.media.resolution720p")}</option>
                  <option value="1080p">{t("platformSettings.sections.media.resolution1080p")}</option>
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  This setting applies to all video response blocks by default. You can override it in individual block settings.
                </p>
              </div>
            </div>
          </div>
        );

      case "localization":
        return (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 mb-4">{t("localization.title")}</h3>
              <p className="text-sm text-gray-600 mb-4">
                {t("localization.description")}
              </p>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("localization.defaultLanguage")}
                </label>
                <select
                  value={language}
                  onChange={(e) => {
                    const newLanguage = e.target.value;
                    setLanguage(newLanguage);
                    // Save to localStorage immediately for persistence
                    try {
                      localStorage.setItem('i18n_language', newLanguage);
                      // Also update i18n immediately for instant feedback
                      i18n.changeLanguage(newLanguage);
                    } catch (err) {
                      // Ignore localStorage errors
                    }
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                >
                  <option value="en">English</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                  <option value="de">German</option>
                  <option value="pt">Portuguese</option>
                  <option value="zh-CN">Chinese (Simplified)</option>
                  <option value="ja">Japanese</option>
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  {t("localization.description2")}
                </p>
              </div>
            </div>
          </div>
        );

      case "system-prompts":
        // Default prompts (fallback values)
        const defaultPrompts = {
          assessmentGeneration: `You are an expert assessment creator. Create a comprehensive assessment for evaluating candidates.

## Job Information
- **Role**: {jobRole}
- **Level**: {level}
- **Skills to Evaluate**: {skills}
- **Job Description**:
{jobDescription}

## Assessment Purpose
{assessmentPurpose}

## Block Types to Use
You must create blocks using ONLY these types: {blockTypes}

## Block Type Schema Documentation
{blockTypeSchema}

## Instructions
1. Create 5-10 blocks that comprehensively assess the required skills
2. Mix different block types appropriately
3. Assign points based on difficulty
4. Set reasonable time limits (30-300 seconds) based on block complexity
5. For multiple choice/multi-select: Create 3-5 options with clear correct/incorrect answers
   - **CRITICAL**: Ensure ALL options (both correct and incorrect) have similar lengths (within 20% of each other)
   - Incorrect answers should be plausible and well-written, not obviously wrong
6. For coding blocks: Specify the programming language
7. For free text: Include suggested response text in \`config.placeholder\` for grading (this is NOT shown to users)
8. Make questions progressively more challenging
9. Ensure questions are relevant to the job role and skills

## Response Format
Respond with a valid JSON object containing an array of blocks.`,
          mediaResponseReview: `Evaluate this {level} level candidate's response based on the following criteria. Your role is to assess candidates critically, fairly, and factually. Avoid sycophantic language, default agreement, or excessive praise. Focus on accuracy, clarity, and objective performance evaluation.

1. **Overall Response Quality**: Does the candidate's response effectively address the key components of the question? Assess whether all important aspects are covered and the response is complete. Be critical of incomplete or superficial responses.

2. **Relevance**: Is the candidate's response relevant to the question asked? Ensure the candidate is not answering unrelated topics or going off on tangents. The response should directly address what was asked. Flag any irrelevant content.

3. **Technical Accuracy**: Does the response demonstrate technical knowledge appropriate to the {level} level? Verify that technical concepts, terminology, and explanations are correct and at the appropriate depth. Identify and note any technical errors or misconceptions.

4. **Clarity**: Is the response clear and well-structured? Assess the candidate's ability to communicate ideas coherently, use appropriate language, and organize their thoughts logically. Be critical of unclear, disorganized, or poorly articulated responses.

5. **Understanding of Subject Matter**: Does the response show genuine understanding of the subject matter or role appropriate to the {level} level? Look for evidence of comprehension beyond surface-level knowledge, including practical application, problem-solving approach, or strategic thinking where relevant.

**Review Guidelines:**
- Be critical and objective in your assessment
- Avoid defaulting to agreement or praise
- Focus on factual accuracy and performance
- Identify weaknesses and areas for improvement
- Provide fair but honest feedback
- Do not use sycophantic or overly positive language unless genuinely warranted

Provide a comprehensive review that addresses each of these criteria and assign a score accordingly.`,
          aiReviewSystem: "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback.",
          videoAnalysis: `You are analyzing a video response from a candidate. Your task is to provide an objective, factual description of what you can see and hear in the video.

CRITICAL: Before describing the scene, confirm you can process the video:
- Can you see the video? (Briefly describe the first frame you see)
- Can you hear audio? (If yes, note that audio is present; if no, state "no audio")

If you cannot see or hear the video, state "ERROR: Cannot process video" and stop.

ANTI-HALLUCINATION RULES:
- Describe ONLY what you can actually see and hear
- Do NOT invent or infer content that is not visible/audible
- Be objective and factual - no interpretations or assessments
- If something is unclear, state that explicitly

TASK INSTRUCTIONS (What the candidate was asked to do):
{blockInstructions}

CUSTOM REVIEW INSTRUCTIONS:
{customReviewInstructions}

Provide a simple, objective scene description in plain language that addresses the task instructions above. Describe:
- Who or what is visible (person, objects, setting)
- The environment/background
- Any visible actions or movements
- What is said (if audio is audible)

Format: Write as a straightforward narrative description, like "A middle-aged man with glasses is in front of a computer. There is a large window behind him. [Continue describing what you see...]"

Do NOT include:
- Analysis or evaluation
- Structured sections or numbered lists
- Assessment of quality or performance
- Validation confirmations (just describe the scene)

Keep it simple and objective - just describe what's in the video.`,
          assessmentGenerationSystem: "You are an expert assessment creator. Always respond with valid JSON only, no markdown formatting.",
        };

        const promptLabels: Record<string, { label: string; description: string }> = {
          assessmentGeneration: {
            label: "Assessment Generation Prompt",
            description: "Main prompt used to generate AI assessments. Placeholders: {jobRole}, {level}, {skills}, {jobDescription}, {assessmentPurpose}, {blockTypes}, {blockTypeSchema}",
          },
          mediaResponseReview: {
            label: "Media Response Review Prompt",
            description: "Review prompt template for video/audio responses. Placeholder: {level} (junior, semi-senior, senior, pro)",
          },
          aiReviewSystem: {
            label: "AI Review System Message",
            description: "System message used when reviewing candidate responses (free text, coding, LaTeX blocks)",
          },
          videoAnalysis: {
            label: "Video Analysis Prompt",
            description: "Prompt used for analyzing video responses. Placeholders: {blockInstructions}, {customReviewInstructions}",
          },
          assessmentGenerationSystem: {
            label: "Assessment Generation System Message",
            description: "System message sent to AI models when generating assessments",
          },
        };

        const handleEditPrompt = (promptKey: string) => {
          const currentValue = systemPrompts[promptKey as keyof typeof systemPrompts] || defaultPrompts[promptKey as keyof typeof defaultPrompts] || "";
          setPromptEditValue(currentValue);
          setEditingPrompt(promptKey);
        };

        const handleSavePrompt = (promptKey: string) => {
          setSystemPrompts({
            ...systemPrompts,
            [promptKey]: promptEditValue,
          });
          setEditingPrompt(null);
          setPromptEditValue("");
        };

        const handleCancelEdit = () => {
          setEditingPrompt(null);
          setPromptEditValue("");
        };

        return (
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 mb-4">System Prompts</h3>
              <p className="text-sm text-gray-600 mb-4">
                Configure the prompts used by AI services. These prompts control how assessments are generated and how responses are reviewed. You can customize them to better match your needs.
              </p>

              <div className="space-y-4">
                {Object.entries(promptLabels).map(([key, { label, description }]) => {
                  const isEditing = editingPrompt === key;
                  const currentValue = systemPrompts[key as keyof typeof systemPrompts] || defaultPrompts[key as keyof typeof defaultPrompts] || "";
                  const displayValue = isEditing ? promptEditValue : currentValue;

                  return (
                    <div key={key} className="p-4 border border-gray-200 rounded-lg">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex-1">
                          <h4 className="text-sm font-semibold text-gray-900 mb-1">{label}</h4>
                          <p className="text-xs text-gray-500 mb-3">{description}</p>
                        </div>
                        {!isEditing && (
                          <button
                            onClick={() => handleEditPrompt(key)}
                            className="ml-4 p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                            title="Edit prompt"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      
                      {isEditing ? (
                        <div className="space-y-3">
                          <textarea
                            value={promptEditValue}
                            onChange={(e) => setPromptEditValue(e.target.value)}
                            rows={12}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg font-mono text-sm"
                            placeholder="Enter prompt text..."
                          />
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleSavePrompt(key)}
                              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium"
                            >
                              <Save className="w-4 h-4" />
                              Save
                            </button>
                            <button
                              onClick={handleCancelEdit}
                              className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 text-sm font-medium"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="bg-gray-50 border border-gray-200 rounded p-3">
                          <pre className="text-xs text-gray-700 whitespace-pre-wrap font-mono overflow-x-auto max-h-64 overflow-y-auto">
                            {displayValue}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );

      case "user-management":
        return (
          <div className="space-y-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-gray-900">User Management</h3>
            </div>

            {/* Tabs */}
            <div className="flex gap-4 border-b border-gray-200">
              <button
                onClick={() => setUserManagementTab("users")}
                className={`pb-2 px-1 text-sm font-medium transition-colors ${
                  userManagementTab === "users"
                    ? "text-blue-600 border-b-2 border-blue-600"
                    : "text-gray-500 hover:text-gray-700"
                }`}
              >
                Users ({users.length})
              </button>
              <button
                onClick={() => setUserManagementTab("invites")}
                className={`pb-2 px-1 text-sm font-medium transition-colors ${
                  userManagementTab === "invites"
                    ? "text-blue-600 border-b-2 border-blue-600"
                    : "text-gray-500 hover:text-gray-700"
                }`}
              >
                Invites ({invites.filter((i: any) => !i.acceptedAt).length})
              </button>
            </div>

            {userManagementAlert && (
              <div className={`flex items-center gap-3 p-4 rounded-lg ${
                userManagementAlert.variant === "success" ? "bg-green-50 border border-green-200" :
                userManagementAlert.variant === "error" ? "bg-red-50 border border-red-200" :
                "bg-blue-50 border border-blue-200"
              }`}>
                <CheckCircle className={`w-5 h-5 flex-shrink-0 ${
                  userManagementAlert.variant === "success" ? "text-green-600" :
                  userManagementAlert.variant === "error" ? "text-red-600" :
                  "text-blue-600"
                }`} />
                <p className={`text-sm font-medium ${
                  userManagementAlert.variant === "success" ? "text-green-900" :
                  userManagementAlert.variant === "error" ? "text-red-900" :
                  "text-blue-900"
                }`}>{userManagementAlert.message}</p>
              </div>
            )}

            {userManagementTab === "users" && (
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h4 className="text-md font-semibold text-gray-900">{t("platformSettings.sections.userManagement.users")}</h4>
                  {canManageUsers && (
                    <button
                      onClick={() => {
                        setEditingUser(null);
                        setUserForm({ email: "", firstName: "", lastName: "", role: "viewer", password: "" });
                        setShowUserForm(true);
                      }}
                      className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium"
                    >
                      <Users className="w-4 h-4" />
                      {t("common.add")} {t("platformSettings.sections.userManagement.users")}
                    </button>
                  )}
                </div>

                {showUserForm && canManageUsers && (
                  <div className="p-4 bg-gray-50 rounded-lg border border-gray-200">
                    <h5 className="font-medium text-gray-900 mb-4">
                      {editingUser ? t("common.edit") + " " + t("platformSettings.sections.userManagement.users").toLowerCase() : t("common.create") + " " + t("platformSettings.sections.userManagement.users").toLowerCase()}
                    </h5>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.email")} *</label>
                        <input
                          type="email"
                          value={userForm.email}
                          onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                          disabled={!!editingUser}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.firstName")}</label>
                        <input
                          type="text"
                          value={userForm.firstName}
                          onChange={(e) => setUserForm({ ...userForm, firstName: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.lastName")}</label>
                        <input
                          type="text"
                          value={userForm.lastName}
                          onChange={(e) => setUserForm({ ...userForm, lastName: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.role")}</label>
                        <select
                          value={userForm.role}
                          onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                        >
                          {(["owner", "admin", "editor", "viewer"] as const).map((role) => (
                            <option key={role} value={role}>
                              {t(`platformSettings.roles.${role}`)}
                            </option>
                          ))}
                          {/* Note: super-admin role is not available for client users.
                              Super admins are platform-level users and should be created
                              through a separate platform-level user management interface,
                              not through client user management. */}
                        </select>
                      </div>
                      {!editingUser && (
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.password")} *</label>
                          <input
                            type="password"
                            value={userForm.password}
                            onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                          />
                        </div>
                      )}
                      {editingUser && (
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">New Password (optional)</label>
                          <input
                            type="password"
                            value={userForm.password}
                            onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                            placeholder="Leave empty to keep current password"
                          />
                        </div>
                      )}
                    </div>
                    <div className="flex gap-3 mt-4">
                      <button
                        onClick={handleSaveUser}
                        disabled={createUser.isPending || updateUser.isPending}
                        className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm font-medium"
                      >
                        {createUser.isPending || updateUser.isPending ? t("common.saving") : editingUser ? t("common.update") : t("common.create")}
                      </button>
                      <button
                        onClick={() => {
                          setShowUserForm(false);
                          setEditingUser(null);
                          setUserForm({ email: "", firstName: "", lastName: "", role: "viewer", password: "" });
                        }}
                        className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 text-sm font-medium"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                )}

                {usersLoading ? (
                  <p className="text-gray-500 text-center py-8">{t("platformSettings.sections.userManagement.loadingUsers")}</p>
                ) : users.length === 0 ? (
                  <p className="text-gray-500 text-center py-8">{t("platformSettings.sections.userManagement.noUsers")}</p>
                ) : (
                  <div className="space-y-2">
                    {users.map((user) => (
                      <div
                        key={user.id}
                        className="p-4 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                                {user.avatarUrl ? (
                                  <img src={user.avatarUrl} alt="" className="w-10 h-10 rounded-full" />
                                ) : (
                                  <span className="text-blue-600 font-medium">
                                    {user.firstName?.[0] || user.email[0].toUpperCase()}
                                  </span>
                                )}
                              </div>
                              <div>
                                <div className="font-medium text-gray-900">
                                  {user.firstName && user.lastName
                                    ? `${user.firstName} ${user.lastName}`
                                    : user.email}
                                </div>
                                <div className="text-sm text-gray-500">{user.email}</div>
                              </div>
                              <span className={`px-2 py-1 text-xs font-medium rounded ${
                                user.clientRole === "owner" ? "bg-purple-100 text-purple-700" :
                                user.clientRole === "admin" ? "bg-red-100 text-red-700" :
                                user.clientRole === "editor" ? "bg-blue-100 text-blue-700" :
                                "bg-gray-100 text-gray-700"
                              }`}>
                                {t(`platformSettings.roles.${user.clientRole}` as any) || user.clientRole}
                              </span>
                              {!user.active && (
                                <span className="px-2 py-1 text-xs font-medium rounded bg-red-100 text-red-700">
                                  {t("platformSettings.sections.userManagement.inactive")}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {canManageUsers && (
                              <>
                                <button
                                  onClick={() => handleEditUser(user)}
                                  className="p-2 text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded"
                                  title={t("platformSettings.sections.userManagement.editUser")}
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => setDeleteUserConfirm({ id: user.id, email: user.email })}
                                  className="p-2 text-gray-600 hover:text-red-600 hover:bg-red-50 rounded"
                                  title={t("platformSettings.sections.userManagement.removeUserTitle")}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {userManagementTab === "invites" && (
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h4 className="text-md font-semibold text-gray-900">{t("platformSettings.sections.userManagement.invites")}</h4>
                  {canManageUsers && (
                    <button
                      onClick={() => setShowInviteForm(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium"
                    >
                      <Mail className="w-4 h-4" />
                      {t("platformSettings.sections.userManagement.sendInvite")}
                    </button>
                  )}
                </div>

                {showInviteForm && canManageUsers && (
                  <div className="p-4 bg-gray-50 rounded-lg border border-gray-200">
                    <h5 className="font-medium text-gray-900 mb-4">{t("platformSettings.sections.userManagement.sendEmailInvite")}</h5>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.email")} *</label>
                        <input
                          type="email"
                          value={inviteForm.email}
                          onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                          placeholder="user@example.com"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{t("platformSettings.sections.userManagement.role")}</label>
                        <select
                          value={inviteForm.role}
                          onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                        >
                          {(["owner", "admin", "editor", "viewer"] as const).map((role) => (
                            <option key={role} value={role}>
                              {t(`platformSettings.roles.${role}`)}
                            </option>
                          ))}
                          {/* Note: super-admin role is not available for client users.
                              Super admins are platform-level users and should be created
                              through a separate platform-level user management interface,
                              not through client user management. */}
                        </select>
                      </div>
                    </div>
                    <div className="flex gap-3 mt-4">
                      <button
                        onClick={() => createInvite.mutate(inviteForm)}
                        disabled={createInvite.isPending || !inviteForm.email}
                        className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm font-medium"
                      >
                        {createInvite.isPending ? t("common.sending") : t("platformSettings.sections.userManagement.sendInvite")}
                      </button>
                      <button
                        onClick={() => {
                          setShowInviteForm(false);
                          setInviteForm({ email: "", role: "viewer" });
                        }}
                        className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 text-sm font-medium"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                )}

                {invitesLoading ? (
                  <p className="text-gray-500 text-center py-8">{t("platformSettings.sections.userManagement.loadingInvites")}</p>
                ) : invites.filter((i: any) => !i.acceptedAt).length === 0 ? (
                  <p className="text-gray-500 text-center py-8">{t("platformSettings.sections.userManagement.noPendingInvites")}</p>
                ) : (
                  <div className="space-y-2">
                    {invites
                      .filter((invite: any) => !invite.acceptedAt)
                      .map((invite: any) => (
                        <div
                          key={invite.id}
                          className="p-4 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
                        >
                          <div className="flex items-center justify-between">
                            <div>
                              <div className="font-medium text-gray-900">{invite.email}</div>
                              <div className="text-sm text-gray-500">
                                {t("platformSettings.sections.userManagement.invited")} {new Date(invite.createdAt).toLocaleDateString()} • {t("platformSettings.sections.userManagement.expires")}{" "}
                                {new Date(invite.expiresAt).toLocaleDateString()}
                              </div>
                              <span className={`inline-block mt-1 px-2 py-1 text-xs font-medium rounded ${
                                invite.role === "owner" ? "bg-purple-100 text-purple-700" :
                                invite.role === "admin" ? "bg-red-100 text-red-700" :
                                invite.role === "editor" ? "bg-blue-100 text-blue-700" :
                                "bg-gray-100 text-gray-700"
                              }`}>
                                {t(`platformSettings.roles.${invite.role}` as any) || invite.role}
                              </span>
                            </div>
                            {canManageUsers && (
                              <button
                                onClick={() => setDeleteInviteConfirm({ id: invite.id, email: invite.email })}
                                className="p-2 text-gray-600 hover:text-red-600 hover:bg-red-50 rounded"
                                title={t("platformSettings.sections.userManagement.cancelInvite")}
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
            )}
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-7xl mx-4 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200 flex-shrink-0">
          <h3 className="text-lg font-semibold text-gray-900">{t("platformSettings.title")}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success Message */}
        {showSuccess && (
          <div className="mx-6 mt-4 flex items-center gap-3 p-4 bg-green-50 border border-green-200 rounded-lg flex-shrink-0">
            <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0" />
            <p className="text-sm font-medium text-green-900">{t("platformSettings.settingsSaved")}</p>
          </div>
        )}

        {/* Main Content with Sidebar */}
        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar */}
          <aside className="w-64 border-r border-gray-200 bg-gray-50 flex-shrink-0 overflow-y-auto">
            <nav className="p-4 space-y-1">
              {/* Only show API Keys, Models, and System Prompts for super admins */}
              {currentUser?.isSuperAdmin && (
                <>
                  <button
                    onClick={() => setActiveSection("api-keys")}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                      activeSection === "api-keys"
                        ? "bg-blue-100 text-blue-700"
                        : "text-gray-700 hover:bg-gray-100"
                    }`}
                  >
                    <Key className="w-4 h-4" />
                    {t("platformSettings.apiKeys")}
                  </button>
                  <button
                    onClick={() => setActiveSection("models")}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                      activeSection === "models"
                        ? "bg-blue-100 text-blue-700"
                        : "text-gray-700 hover:bg-gray-100"
                    }`}
                  >
                    <Settings className="w-4 h-4" />
                    {t("platformSettings.models")}
                  </button>
                </>
              )}
              <button
                onClick={() => setActiveSection("access")}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  activeSection === "access"
                    ? "bg-blue-100 text-blue-700"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <Shield className="w-4 h-4" />
                {t("platformSettings.access")}
              </button>
              {/* Only show Media section for super admins */}
              {currentUser?.isSuperAdmin && (
                <button
                  onClick={() => setActiveSection("media")}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeSection === "media"
                      ? "bg-blue-100 text-blue-700"
                      : "text-gray-700 hover:bg-gray-100"
                  }`}
                >
                  <Video className="w-4 h-4" />
                  {t("platformSettings.media")}
                </button>
              )}
              <button
                onClick={() => setActiveSection("localization")}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  activeSection === "localization"
                    ? "bg-blue-100 text-blue-700"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <Globe className="w-4 h-4" />
                {t("platformSettings.localization")}
              </button>
              {currentUser?.isSuperAdmin && (
                <button
                  onClick={() => setActiveSection("system-prompts")}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeSection === "system-prompts"
                      ? "bg-blue-100 text-blue-700"
                      : "text-gray-700 hover:bg-gray-100"
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  {t("platformSettings.systemPrompts")}
              </button>
              )}
              {/* Only show User Management for admin and owner */}
              {canManageUsers && (
                <button
                  onClick={() => setActiveSection("user-management")}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeSection === "user-management"
                      ? "bg-blue-100 text-blue-700"
                      : "text-gray-700 hover:bg-gray-100"
                  }`}
                >
                  <Users className="w-4 h-4" />
                  {t("platformSettings.userManagement")}
                </button>
              )}
            </nav>
          </aside>

          {/* Content Area */}
          <main className="flex-1 overflow-y-auto p-6">
            {renderSectionContent()}
          </main>
        </div>

        {/* Footer with Save/Cancel buttons */}
        <div className="flex gap-3 justify-end p-6 border-t border-gray-200 flex-shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={handleSave}
            disabled={updateSettings.isPending}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {updateSettings.isPending ? t("common.saving") : t("platformSettings.saveSettings")}
          </button>
        </div>
      </div>

      {/* Delete User Confirmation Modal */}
      {deleteUserConfirm && (
        <ConfirmModal
          isOpen={!!deleteUserConfirm}
          onClose={() => setDeleteUserConfirm(null)}
          onConfirm={() => {
            deleteUser.mutate(deleteUserConfirm.id);
            setDeleteUserConfirm(null);
          }}
          title={t("platformSettings.sections.userManagement.removeUser")}
          message={t("platformSettings.sections.userManagement.removeUserConfirm", { email: deleteUserConfirm.email })}
          confirmText={t("common.remove")}
          confirmVariant="danger"
          isLoading={deleteUser.isPending}
        />
      )}

      {/* Delete Invite Confirmation Modal */}
      {deleteInviteConfirm && (
        <ConfirmModal
          isOpen={!!deleteInviteConfirm}
          onClose={() => setDeleteInviteConfirm(null)}
          onConfirm={() => {
            deleteInvite.mutate(deleteInviteConfirm.id);
            setDeleteInviteConfirm(null);
          }}
          title={t("platformSettings.sections.userManagement.cancelInvite")}
          message={t("platformSettings.sections.userManagement.cancelInviteConfirm", { email: deleteInviteConfirm.email })}
          confirmText={t("platformSettings.sections.userManagement.cancelInvite")}
          confirmVariant="danger"
          isLoading={deleteInvite.isPending}
        />
      )}

      {/* Alert Modal */}
      {userManagementAlert && (
        <AlertModal
          isOpen={!!userManagementAlert}
          onClose={() => setUserManagementAlert(null)}
          message={userManagementAlert.message}
          variant={userManagementAlert.variant || "error"}
        />
      )}
    </div>
  );
}

