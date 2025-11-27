import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X, CheckCircle, Eye, EyeOff, Key, Shield, Plus, Trash2, Video } from "lucide-react";
import type { PlatformSettings } from "@shared/schema";

interface PlatformSettingsModalProps {
  onClose: () => void;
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

export default function PlatformSettingsModal({ onClose }: PlatformSettingsModalProps) {
  const [llmConfig, setLlmConfig] = useState<LLMConfig>({
    openai: { apiKey: "", enabled: false },
    googleGemini: { apiKey: "", enabled: false },
    openRouter: { apiKey: "", enabled: false },
    visionModel: "",
    aiBuilderModel: "",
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
  });

  // Fetch available vision models
  const { data: visionModels } = useQuery({
    queryKey: ["vision-models"],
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
      if (data.googleGemini) {
        visionModels.push(...data.googleGemini.map((m: any) => ({ ...m, provider: "googleGemini" })));
      }
      return visionModels;
    },
  });

  // Fetch available LLM models for AI Builder
  const { data: allLLMModels } = useQuery<{
    openai: Array<{ id: string; name: string; provider: string }>;
    googleGemini: Array<{ id: string; name: string; provider: string }>;
    openRouter: Array<{ id: string; name: string; provider: string }>;
  }>({
    queryKey: ["llm-models"],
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
  });

  // Update settings when loaded
  useEffect(() => {
    if (settings?.llmConfig) {
      setLlmConfig({
        openai: {
          apiKey: "", // Don't show existing keys for security
          enabled: settings.llmConfig.openai?.enabled || false,
        },
        googleGemini: {
          apiKey: "",
          enabled: settings.llmConfig.googleGemini?.enabled || false,
        },
        openRouter: {
          apiKey: "",
          enabled: settings.llmConfig.openRouter?.enabled || false,
        },
        visionModel: settings.llmConfig.visionModel || "",
        aiBuilderModel: settings.llmConfig.aiBuilderModel || "",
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
      setAvailableAIBuilderModels(allLLMModels.openai);
    } else if (aiBuilderProvider === "googleGemini") {
      setAvailableAIBuilderModels(allLLMModels.googleGemini);
    } else if (aiBuilderProvider === "openRouter") {
      setAvailableAIBuilderModels(allLLMModels.openRouter);
    } else {
      setAvailableAIBuilderModels([]);
    }
  }, [aiBuilderProvider, allLLMModels]);

  const updateSettings = useMutation({
    mutationFn: async (data: { llmConfig: LLMConfig; domainWhitelist: { enabled: boolean; domains: string[] }; videoRecordingResolution: "480p" | "720p" | "1080p" }) => {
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-settings"] });
      setShowSuccess(true);
      setTimeout(() => {
        setShowSuccess(false);
        onClose();
      }, 1500);
    },
    onError: (error) => {
      console.error("Error updating settings:", error);
      alert(`Failed to save settings: ${error instanceof Error ? error.message : "Unknown error"}`);
    },
  });

  const handleSave = () => {
    // Only send API keys if they were changed (not empty)
    const configToSave: LLMConfig = {
      openai: {
        ...llmConfig.openai,
        apiKey: llmConfig.openai.apiKey || undefined,
      },
      googleGemini: {
        ...llmConfig.googleGemini,
        apiKey: llmConfig.googleGemini.apiKey || undefined,
      },
      openRouter: {
        ...llmConfig.openRouter,
        apiKey: llmConfig.openRouter.apiKey || undefined,
      },
      visionModel: llmConfig.visionModel || undefined,
      aiBuilderModel: llmConfig.aiBuilderModel || undefined,
    };
    updateSettings.mutate({
      llmConfig: configToSave,
      domainWhitelist: domainWhitelist,
      videoRecordingResolution: videoRecordingResolution,
    });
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
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg shadow-xl p-6">
          <p>Loading settings...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl p-6 max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Platform Settings</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {showSuccess ? (
          <div className="flex items-center gap-3 p-4 bg-green-50 border border-green-200 rounded-lg">
            <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0" />
            <p className="text-sm font-medium text-green-900">Settings saved successfully!</p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* LLM API Keys Section */}
            <div>
              <div className="flex items-center gap-2 mb-4">
                <Key className="w-5 h-5 text-gray-600" />
                <h4 className="text-md font-semibold text-gray-900">LLM API Keys</h4>
              </div>
              <p className="text-sm text-gray-600 mb-4">
                Configure API keys for AI features. Keys are encrypted and stored securely. 
                Leave API key field empty to keep the existing key unchanged.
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
                  <span className="font-medium text-gray-900">OpenAI</span>
                </label>
                {llmConfig.openai.enabled && (
                  <div className="space-y-3 mt-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        API Key
                      </label>
                      <div className="relative">
                        <input
                          type={showKeys.openai ? "text" : "password"}
                          value={llmConfig.openai.apiKey}
                          onChange={(e) =>
                            setLlmConfig({
                              ...llmConfig,
                              openai: { ...llmConfig.openai, apiKey: e.target.value },
                            })
                          }
                          placeholder="sk-..."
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
                        Leave empty to keep existing key. Enter new key to update.
                      </p>
                    </div>
                  </div>
                )}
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
                  <span className="font-medium text-gray-900">Google Gemini</span>
                </label>
                {llmConfig.googleGemini.enabled && (
                  <div className="space-y-3 mt-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        API Key
                      </label>
                      <div className="relative">
                        <input
                          type={showKeys.googleGemini ? "text" : "password"}
                          value={llmConfig.googleGemini.apiKey}
                          onChange={(e) =>
                            setLlmConfig({
                              ...llmConfig,
                              googleGemini: { ...llmConfig.googleGemini, apiKey: e.target.value },
                            })
                          }
                          placeholder="AIza..."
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
                        Leave empty to keep existing key. Enter new key to update.
                      </p>
                    </div>
                  </div>
                )}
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
                  <span className="font-medium text-gray-900">OpenRouter</span>
                </label>
                {llmConfig.openRouter.enabled && (
                  <div className="space-y-3 mt-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        API Key
                      </label>
                      <div className="relative">
                        <input
                          type={showKeys.openRouter ? "text" : "password"}
                          value={llmConfig.openRouter.apiKey}
                          onChange={(e) =>
                            setLlmConfig({
                              ...llmConfig,
                              openRouter: { ...llmConfig.openRouter, apiKey: e.target.value },
                            })
                          }
                          placeholder="sk-or-..."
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
                        Leave empty to keep existing key. Enter new key to update.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Vision Model for Identity Verification */}
        <div className="border-t border-gray-200 pt-6 mt-6">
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
                disabled={availableVisionModels.length === 0}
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
                {availableVisionModels.length === 0 && (
                  <span className="text-yellow-600"> Configure Google Gemini API key above to see available vision models.</span>
                )}
              </p>
            </div>
          </div>
        </div>

        {/* AI Model for Assessment Builder */}
        <div className="border-t border-gray-200 pt-6 mt-6">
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

        {/* Video Recording Resolution Section */}
        <div className="border-t border-gray-200 pt-6 mt-6">
          <div className="flex items-center gap-2 mb-4">
            <Video className="w-5 h-5 text-gray-600" />
            <h3 className="text-lg font-semibold text-gray-900">Video Recording Resolution</h3>
          </div>
          <p className="text-sm text-gray-600 mb-4">
            Set the default video recording resolution for all video response blocks. Individual blocks can override this setting.
          </p>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Default Resolution
            </label>
            <select
              value={videoRecordingResolution}
              onChange={(e) => setVideoRecordingResolution(e.target.value as "480p" | "720p" | "1080p")}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            >
              <option value="480p">480p (SD - Lower file size)</option>
              <option value="720p">720p (HD - Balanced)</option>
              <option value="1080p">1080p (Full HD - Higher quality)</option>
            </select>
            <p className="text-xs text-gray-500 mt-1">
              This setting applies to all video response blocks by default. You can override it in individual block settings.
            </p>
          </div>
        </div>

        {/* Domain Whitelisting Section */}
        <div className="border-t border-gray-200 pt-6 mt-6">
          <div className="flex items-center gap-2 mb-4">
            <Shield className="w-5 h-5 text-gray-600" />
            <h3 className="text-lg font-semibold text-gray-900">Domain Whitelisting</h3>
          </div>
          <p className="text-sm text-gray-600 mb-4">
            Restrict login to only email addresses from authorized domains. When enabled, only users with email addresses from the whitelisted domains will be able to log in via Google OAuth.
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
              <span className="font-medium text-gray-900">Enable Domain Whitelisting</span>
            </label>

            {domainWhitelist.enabled && (
              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Allowed Domains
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
                      placeholder="example.com"
                      className="flex-1 px-3 py-2 border border-gray-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={addDomain}
                      className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
                    >
                      <Plus className="w-4 h-4" />
                      Add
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

        <div className="flex gap-3 justify-end mt-6">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={updateSettings.isPending}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {updateSettings.isPending ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </div>
    </div>
  );
}

