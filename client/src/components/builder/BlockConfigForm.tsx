import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Block, PlatformSettings } from "@shared/schema";
import CodingBlock from "./CodingBlock";
import LaTeXBlock from "./LaTeXBlock";

interface BlockConfigFormProps {
  block: Block;
  allBlocks: Block[];
  onChange: (block: Block) => void;
}

export default function BlockConfigForm({ block, allBlocks, onChange }: BlockConfigFormProps) {
  const { t } = useTranslation();
  const [codingSuggestedTab, setCodingSuggestedTab] = useState<"code" | "text">("code");
  const [latexSuggestedTab, setLatexSuggestedTab] = useState<"latex" | "text">("latex");

  // Fetch platform settings to get available AI providers
  const { data: platformSettings } = useQuery<PlatformSettings>({
    queryKey: ["platform-settings"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/platform-settings", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch platform settings");
      return res.json();
    },
  });

  // Fetch available LLM models
  const { data: llmModels } = useQuery<{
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
      if (!res.ok) throw new Error("Failed to fetch LLM models");
      return res.json();
    },
    enabled: !!platformSettings, // Only fetch when platform settings are loaded
  });

  // Get available AI providers (only those with enabled=true - API keys are encrypted so we check enabled flag)
  const availableProviders: { value: string; label: string; models: { id: string; name: string; provider: string; }[] | { id: string; name: string; provider: string; }[] | { id: string; name: string; provider: string; }[]; }[] = [];
  if (platformSettings?.llmConfig?.openai?.enabled) {
    availableProviders.push({ 
      value: "openai", 
      label: "OpenAI",
      models: llmModels?.openai || []
    });
  }
  if (platformSettings?.llmConfig?.googleGemini?.enabled) {
    availableProviders.push({ 
      value: "googleGemini", 
      label: "Google Gemini",
      models: llmModels?.googleGemini || []
    });
  }
  if (platformSettings?.llmConfig?.openRouter?.enabled) {
    availableProviders.push({ 
      value: "openRouter", 
      label: "OpenRouter",
      models: llmModels?.openRouter || []
    });
  }

  // Helper function to render AI Review section
  const renderAIReviewSectionForComparisonQuestion = (itemIndex: number, questionIndex: number) => {
    const item = block.config?.comparisonItems?.[itemIndex];
    const question = item?.questions?.[questionIndex];
    
    if (!item || !question || question.type !== "free_text") {
      return null;
    }
    
    return (
      <div className="mt-3 pt-3 border-t border-gray-200">
        <label className="block text-xs font-medium text-gray-600 mb-1">
          AI Review Configuration
        </label>
        <p className="text-xs text-gray-500 mb-2">
          Configure AI to automatically review this free text response.
        </p>
        
        {availableProviders.length === 0 ? (
          <div className="p-2 bg-yellow-50 border border-yellow-200 rounded text-xs text-yellow-800">
            No AI providers available. Please configure API keys in Platform Settings.
          </div>
        ) : (
          <div className="space-y-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                AI Provider
              </label>
              <select
                value={question.aiReviewProvider || ""}
                onChange={(e) => {
                  const provider = e.target.value as "openai" | "googleGemini" | "openRouter" | "";
                  const updatedItems = [...(block.config?.comparisonItems || [])];
                  updatedItems[itemIndex] = {
                    ...item,
                    questions: item.questions.map((q, idx) => 
                      idx === questionIndex ? { ...q, aiReviewProvider: provider || undefined, aiReviewModel: undefined } : q
                    )
                  };
                  updateConfig({ comparisonItems: updatedItems });
                }}
                className="w-full px-2 py-1 border border-gray-300 rounded text-xs bg-white"
              >
                <option value="">None (Manual Review Only)</option>
                {availableProviders.map(provider => (
                  <option key={provider.value} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </select>
            </div>
            
            {question.aiReviewProvider && (() => {
              const selectedProvider = availableProviders.find(p => p.value === question.aiReviewProvider);
              const availableModels = selectedProvider?.models || [];
              
              return (
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    AI Model
                  </label>
                  {availableModels.length > 0 ? (
                    <select
                      value={question.aiReviewModel || ""}
                      onChange={(e) => {
                        const updatedItems = [...(block.config?.comparisonItems || [])];
                        updatedItems[itemIndex] = {
                          ...item,
                          questions: item.questions.map((q, idx) => 
                            idx === questionIndex ? { ...q, aiReviewModel: e.target.value || undefined } : q
                          )
                        };
                        updateConfig({ comparisonItems: updatedItems });
                      }}
                      className="w-full px-2 py-1 border border-gray-300 rounded text-xs bg-white"
                    >
                      <option value="">Select a model...</option>
                      {availableModels.map(model => (
                        <option key={model.id} value={model.id}>
                          {model.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={question.aiReviewModel || ""}
                      onChange={(e) => {
                        const updatedItems = [...(block.config?.comparisonItems || [])];
                        updatedItems[itemIndex] = {
                          ...item,
                          questions: item.questions.map((q, idx) => 
                            idx === questionIndex ? { ...q, aiReviewModel: e.target.value || undefined } : q
                          )
                        };
                        updateConfig({ comparisonItems: updatedItems });
                      }}
                      placeholder="Enter model name"
                      className="w-full px-2 py-1 border border-gray-300 rounded text-xs bg-white"
                    />
                  )}
                </div>
              );
            })()}
            
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Custom Review Instructions (Optional)
              </label>
              <textarea
                value={question.aiReviewPrompt || ""}
                placeholder="Default: Avoid sycophantic language. Your role is to assess candidates critically, fairly, and factually. Do not default to agreement or praise. Focus on accuracy, clarity, and objective performance. Identify weaknesses and areas for improvement. Provide fair but honest feedback."
                onChange={(e) => {
                  const updatedItems = [...(block.config?.comparisonItems || [])];
                  updatedItems[itemIndex] = {
                    ...item,
                    questions: item.questions.map((q, idx) => 
                      idx === questionIndex ? { ...q, aiReviewPrompt: e.target.value || undefined } : q
                    )
                  };
                  updateConfig({ comparisonItems: updatedItems });
                }}
                rows={3}
                className="w-full px-2 py-1 border border-gray-300 rounded text-xs bg-white resize-y"
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderAIReviewSection = () => {
    // Check if this block type supports custom prompts
    const supportsCustomPrompt = block.type === "free_text" || block.type === "audio_response" || block.type === "video_response";
    
    return (
      <div className="mt-6 pt-6 border-t border-gray-200">
        <label className="block text-sm font-medium text-gray-700 mb-2">
          AI Review Configuration
        </label>
        <p className="text-xs text-gray-500 mb-3">
          Configure AI to automatically review responses. Requires valid API keys in Platform Settings.
        </p>
        
        {availableProviders.length === 0 ? (
          <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
            <p className="text-xs text-yellow-800">
              No AI providers available. Please configure API keys in Platform Settings.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                AI Provider
              </label>
              <select
                value={block.config?.aiReviewProvider || ""}
                onChange={(e) => {
                  const provider = e.target.value as "openai" | "googleGemini" | "openRouter" | "";
                  const selectedProvider = availableProviders.find(p => p.value === provider);
                  // Clear model when provider changes, user will select from dropdown
                  updateConfig({ 
                    aiReviewProvider: provider || undefined,
                    aiReviewModel: undefined
                  });
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">None (Manual Review Only)</option>
                {availableProviders.map(provider => (
                  <option key={provider.value} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </select>
            </div>
            
            {block.config?.aiReviewProvider && (() => {
              const selectedProvider = availableProviders.find(p => p.value === block.config?.aiReviewProvider);
              const availableModels = selectedProvider?.models || [];
              
              return (
                <>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      AI Model
                    </label>
                    {availableModels.length > 0 ? (
                      <select
                        value={block.config?.aiReviewModel || ""}
                        onChange={(e) => updateConfig({ aiReviewModel: e.target.value || undefined })}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                      >
                        <option value="">Select a model...</option>
                        {availableModels.map(model => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={block.config?.aiReviewModel || ""}
                        onChange={(e) => updateConfig({ aiReviewModel: e.target.value || undefined })}
                        placeholder="Enter model name (e.g., gpt-4, gemini-pro)"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                      />
                    )}
                    {availableModels.length === 0 && (
                      <p className="text-xs text-gray-500 mt-1">
                        Enter the model ID manually (e.g., gpt-4, gemini-pro)
                      </p>
                    )}
                  </div>
                  
                  {supportsCustomPrompt && (
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">
                        Custom Review Instructions (Optional)
                      </label>
                      <textarea
                        value={block.config?.aiReviewPrompt || ""}
                        onChange={(e) => updateConfig({ aiReviewPrompt: e.target.value || undefined })}
                        placeholder="Default: Avoid sycophantic language. Your role is to assess candidates critically, fairly, and factually. Do not default to agreement or praise. Focus on accuracy, clarity, and objective performance. Identify weaknesses and areas for improvement. Provide fair but honest feedback."
                        rows={4}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 resize-y"
                      />
                      <p className="text-xs text-gray-500 mt-1">
                        Provide specific grading criteria or instructions for this block. Default behavior: critical, fair, and factual assessment without sycophantic language. These will be combined with the general review prompt.
                      </p>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </div>
    );
  };

  const updateBlock = (updates: Partial<Block>) => {
    onChange({ ...block, ...updates });
  };

  const updateConfig = (configUpdates: Partial<Block["config"]>) => {
    onChange({
      ...block,
      config: { ...block.config, ...configUpdates },
    });
  };

  // Get available blocks for grouping (exclude current block)
  const availableBlocksForGrouping = allBlocks.filter(b => b.id !== block.id);
  
  // Find blocks in the same group
  const groupedBlocks = block.groupId 
    ? allBlocks.filter(b => b.groupId === block.groupId && b.id !== block.id)
    : [];

  return (
    <div className="space-y-6">
      {/* Block Grouping */}
      <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
        <label className="block text-sm font-medium text-blue-900 mb-2">
          Group with Other Blocks
        </label>
        <p className="text-xs text-blue-700 mb-3">
          Grouped blocks will appear side-by-side in the preview. Select another block to group with this one.
        </p>
        <select
          value={block.groupId || ""}
          onChange={(e) => {
            const targetBlockId = e.target.value;
            if (targetBlockId) {
              // Find the target block and use its groupId, or create a new groupId
              const targetBlock = allBlocks.find(b => b.id === targetBlockId);
              const groupId = targetBlock?.groupId || targetBlockId; // Use existing group or create new
              updateBlock({ groupId });
            } else {
              updateBlock({ groupId: undefined });
            }
          }}
          className="w-full px-3 py-2 border border-blue-300 rounded-lg bg-white text-sm"
        >
          <option value="">No grouping (show separately)</option>
          {availableBlocksForGrouping.map(b => (
            <option key={b.id} value={b.id}>
              {b.title || `Block ${b.order + 1} (${b.type.replace('_', ' ')})`}
            </option>
          ))}
        </select>
        {groupedBlocks.length > 0 && (
          <div className="mt-3 p-2 bg-white rounded border border-blue-200">
            <p className="text-xs font-medium text-blue-800 mb-1">Grouped with:</p>
            <ul className="text-xs text-blue-700 space-y-1">
              {groupedBlocks.map(b => (
                <li key={b.id}>• {b.title || `Block ${b.order + 1} (${b.type.replace('_', ' ')})`}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Basic Settings */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          {t("assessmentBuilder.blockTitle")}
        </label>
        <input
          type="text"
          value={block.title || ""}
          onChange={(e) => updateBlock({ title: e.target.value })}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          placeholder={t("assessmentBuilder.blockTitlePlaceholder")}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          {t("assessmentBuilder.instructions")}
        </label>
        <textarea
          value={block.instructions || ""}
          onChange={(e) => updateBlock({ instructions: e.target.value })}
          rows={3}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          placeholder={t("assessmentBuilder.instructionsPlaceholder")}
        />
      </div>

      {/* Required Toggle */}
      <div className="flex items-center gap-3">
        <input
          type="checkbox"
          id="required"
          checked={block.required}
          onChange={(e) => updateBlock({ required: e.target.checked })}
          className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
        />
        <label htmlFor="required" className="text-sm font-medium text-gray-700">
          Required - User must complete this block
        </label>
      </div>

      {/* Prevent Copy/Paste Toggle - Only for text-based blocks */}
      {(block.type === "free_text" || block.type === "multiple_choice" || block.type === "multi_select" || block.type === "coding_block" || block.type === "latex_block") && (
        <div className="flex items-center gap-3">
          <input
            type="checkbox"
            id="preventCopyPaste"
            checked={block.config?.preventCopyPaste || false}
            onChange={(e) => updateConfig({ preventCopyPaste: e.target.checked })}
            className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
          />
          <label htmlFor="preventCopyPaste" className="text-sm font-medium text-gray-700">
            Prevent Copy/Paste - Block copying from and pasting into this block
          </label>
        </div>
      )}

      {/* Time Limit */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          Time Limit (seconds) - Optional
        </label>
        <input
          type="number"
          value={block.timeLimitSeconds || ""}
          onChange={(e) =>
            updateBlock({
              timeLimitSeconds: e.target.value ? parseInt(e.target.value) : undefined,
            })
          }
          min={1}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          placeholder="No time limit"
        />
        <p className="mt-1 text-xs text-gray-500">
          Set a time limit for users to complete this block
        </p>
      </div>

      {/* Block Type Specific Configuration */}
      {(block.type === "multiple_choice" || block.type === "multi_select") && (
        <div className="space-y-4">
          <div>
            <label className="flex items-center gap-2 mb-4">
              <input
                type="checkbox"
                checked={block.config?.randomizeOptions !== false} // Default to true
                onChange={(e) => updateConfig({ randomizeOptions: e.target.checked })}
                className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
              />
              <span className="text-sm font-medium text-gray-700">
                Randomize option order
              </span>
            </label>
            <p className="text-xs text-gray-500 ml-6 mb-2">
              When enabled, options will be displayed in random order to test takers (default: enabled)
            </p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Options {block.type === "multiple_choice" && "(select one correct)"} {block.type === "multi_select" && "(select one or more correct)"}
            </label>
            <div className="space-y-2">
            {(block.config?.options || []).map((option, index) => (
              <div key={index} className="flex gap-2 items-center">
                <input
                  type="checkbox"
                  checked={option.correct || false}
                  onChange={(e) => {
                    const options = [...(block.config?.options || [])];
                    if (block.type === "multiple_choice") {
                      // For multiple choice, only one can be correct
                      options.forEach((opt, i) => {
                        opt.correct = i === index ? e.target.checked : false;
                      });
                    } else {
                      // For multi-select, multiple can be correct
                      options[index] = { ...option, correct: e.target.checked };
                    }
                    updateConfig({ options });
                  }}
                  className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                  title={block.type === "multiple_choice" ? "Mark as correct answer" : "Mark as correct"}
                />
                <input
                  type="text"
                  value={option.label}
                  onChange={(e) => {
                    const options = [...(block.config?.options || [])];
                    options[index] = { ...option, label: e.target.value, value: e.target.value.toLowerCase().replace(/\s+/g, '_') };
                    updateConfig({ options });
                  }}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-lg"
                  placeholder="Option label"
                />
                <button
                  onClick={() => {
                    const options = block.config?.options?.filter((_, i) => i !== index) || [];
                    updateConfig({ options });
                  }}
                  className="px-3 py-2 text-red-600 hover:bg-red-50 rounded-lg"
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              onClick={() => {
                const options = [...(block.config?.options || []), { 
                  id: Date.now().toString(), 
                  label: "", 
                  value: "",
                  correct: false
                }];
                updateConfig({ options });
              }}
              className="w-full px-4 py-2 text-sm text-blue-600 border border-blue-300 rounded-lg hover:bg-blue-50"
            >
              + Add Option
            </button>
          </div>
          </div>
        </div>
      )}

      {/* Free Text Configuration */}
      {block.type === "free_text" && (
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Suggested Response
            </label>
            <p className="text-xs text-gray-500 mb-2">
              Enter a correct or example response. This will be used for LLM-based review and grading.
            </p>
            <textarea
              value={block.config?.placeholder || ""}
              onChange={(e) => updateConfig({ placeholder: e.target.value })}
              rows={4}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              placeholder="Enter suggested response text..."
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Minimum Length (characters)
              </label>
              <input
                type="number"
                value={block.config?.minLength || ""}
                onChange={(e) => updateConfig({ minLength: e.target.value ? parseInt(e.target.value) : undefined })}
                min={0}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                placeholder="No minimum"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Maximum Length (characters)
              </label>
              <input
                type="number"
                value={block.config?.maxLength || ""}
                onChange={(e) => updateConfig({ maxLength: e.target.value ? parseInt(e.target.value) : undefined })}
                min={1}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                placeholder="No maximum"
              />
            </div>
          </div>

          {renderAIReviewSection()}
        </div>
      )}

      {/* Audio Response Configuration */}
      {block.type === "audio_response" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Minimum Duration (seconds)
              </label>
              <input
                type="number"
                value={block.config?.minDurationSeconds || ""}
                onChange={(e) => updateConfig({ minDurationSeconds: e.target.value ? parseInt(e.target.value) : undefined })}
                min={1}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                placeholder="No minimum"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Maximum Duration (seconds)
              </label>
              <input
                type="number"
                value={block.config?.maxDurationSeconds || ""}
                onChange={(e) => updateConfig({ maxDurationSeconds: e.target.value ? parseInt(e.target.value) : undefined })}
                min={1}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                placeholder="No maximum"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              PDF Script (Optional)
            </label>
            <div className="flex gap-2">
              <input
                type="file"
                accept=".pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    // TODO: Upload PDF and get URL/S3 key
                    console.log("PDF file selected:", file.name);
                  }
                }}
                className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Upload a PDF script for users to read while recording
            </p>
          </div>
          <div className="p-4 bg-gray-50 rounded-lg border border-gray-200">
            <p className="text-sm font-medium text-gray-700 mb-2">Test Recording</p>
            <p className="text-xs text-gray-600 mb-3">
              Test the audio recording functionality (this is for testing only)
            </p>
            {/* Audio recorder will be integrated in the actual assessment view */}
            <p className="text-xs text-gray-500 italic">
              Recording functionality will be available in the assessment preview and delivery view
            </p>
          </div>
          
          {renderAIReviewSection()}
        </div>
      )}

      {/* Video Response Configuration */}
      {block.type === "video_response" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Minimum Duration (seconds)
              </label>
              <input
                type="number"
                value={block.config?.minDurationSeconds || ""}
                onChange={(e) => updateConfig({ minDurationSeconds: e.target.value ? parseInt(e.target.value) : undefined })}
                min={1}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                placeholder="No minimum"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Maximum Duration (seconds)
              </label>
              <input
                type="number"
                value={block.config?.maxDurationSeconds || ""}
                onChange={(e) => updateConfig({ maxDurationSeconds: e.target.value ? parseInt(e.target.value) : undefined })}
                min={1}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                placeholder="No maximum"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Video Resolution (Override Global Setting)
            </label>
            <select
              value={block.config?.videoResolution || ""}
              onChange={(e) => {
                // Ensure only valid values get set
                const value = e.target.value as "480p" | "720p" | "1080p" | "";
                updateConfig({
                  videoResolution: value === "" ? undefined : value
                });
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            >
              <option value="">Use Global Default</option>
              <option value="480p">480p (SD - Lower file size)</option>
              <option value="720p">720p (HD - Balanced)</option>
              <option value="1080p">1080p (Full HD - Higher quality)</option>
            </select>
            <p className="text-xs text-gray-500 mt-1">
              Override the global video recording resolution for this block. Leave as "Use Global Default" to use the platform setting.
            </p>
          </div>
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <p className="text-sm text-blue-800 font-medium">
              📹 Video Recording Settings
            </p>
            <ul className="mt-2 text-xs text-blue-700 space-y-1">
              <li>• Resolution: {block.config?.videoResolution ? `${block.config.videoResolution} (override)` : "Global default"}</li>
              <li>• Format: WebM (VP8 + Opus)</li>
              <li>• Bitrate: Varies by resolution</li>
              {block.config?.videoResolution === "720p" && (
                <li className="text-amber-700 font-medium">⚠️ Additional cost: +1 credit per submission</li>
              )}
              {block.config?.videoResolution === "1080p" && (
                <li className="text-amber-700 font-medium">⚠️ Additional cost: +2 credits per submission</li>
              )}
            </ul>
          </div>
          <div className="p-4 bg-gray-50 rounded-lg border border-gray-200">
            <p className="text-sm font-medium text-gray-700 mb-2">Test Recording</p>
            <p className="text-xs text-gray-600 mb-3">
              Test the video recording functionality (this is for testing only)
            </p>
            {/* Video recorder will be integrated in the actual assessment view */}
            <p className="text-xs text-gray-500 italic">
              Recording functionality will be available in the assessment preview and delivery view
            </p>
          </div>
          
          {renderAIReviewSection()}
          
          {/* Video Analysis Checkbox - Only show for Gemini or OpenAI */}
          {block.config?.aiReviewProvider && (block.config.aiReviewProvider === "googleGemini" || block.config.aiReviewProvider === "openai") && (
            <div className="mt-4 pt-4 border-t border-gray-200">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="useVideoAnalysis"
                  checked={block.config?.useVideoAnalysis || false}
                  onChange={(e) => {
                    const useVideoAnalysis = e.target.checked;
                    const updates: Partial<Block["config"]> = { useVideoAnalysis };
                    
                    // Auto-select Gemini 2.5 Pro if enabled and no model selected
                    if (useVideoAnalysis && !block.config?.aiReviewModel) {
                      const selectedProvider = availableProviders.find(p => p.value === block.config?.aiReviewProvider);
                      const geminiModels = selectedProvider?.models || [];
                      const gemini25Pro = geminiModels.find(m => 
                        m.id.includes("gemini-2.5-pro") || 
                        m.id.includes("gemini-2.0-pro") ||
                        m.id.includes("gemini-1.5-pro")
                      );
                      if (gemini25Pro) {
                        updates.aiReviewModel = gemini25Pro.id;
                      }
                    }
                    
                    updateConfig(updates);
                  }}
                  className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="useVideoAnalysis" className="text-sm font-medium text-gray-700 cursor-pointer">
                  Use Video Analysis instead of Audio Analysis
                </label>
              </div>
              <p className="text-xs text-gray-500 mt-1 ml-6">
                When enabled, the AI model will analyze the full video including scene content and audio, providing richer signals than audio transcription alone. Audio transcription will still be performed and included.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Media Block Configuration */}
      {block.type === "media_stimulus" && (
        <div className="space-y-4">
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <p className="text-sm text-blue-800 font-medium mb-1">💡 Multiple Media Items</p>
            <p className="text-xs text-blue-700">
              Add up to 4 media items (images, videos, or audio) that will be displayed side-by-side in the preview.
            </p>
          </div>

          {/* Media Items List */}
          <div className="space-y-3">
            {(block.config?.mediaItems || []).map((item, index) => (
              <div key={item.id} className="p-4 border border-gray-300 rounded-lg bg-gray-50">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-medium text-gray-700">Media Item {index + 1}</span>
                  <button
                    onClick={() => {
                      const updatedItems = (block.config?.mediaItems || []).filter(i => i.id !== item.id);
                      updateConfig({ mediaItems: updatedItems });
                      // Clean up blob URL if exists
                      if (item.mediaUrl?.startsWith('blob:')) {
                        URL.revokeObjectURL(item.mediaUrl);
                      }
                    }}
                    className="text-sm text-red-600 hover:text-red-700"
                  >
                    Remove
                  </button>
                </div>
                
                <div className="space-y-2">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Title (Optional)
                    </label>
                    <input
                      type="text"
                      value={item.title || ""}
                      onChange={(e) => {
                        const updatedItems = [...(block.config?.mediaItems || [])];
                        updatedItems[index] = {
                          ...item,
                          title: e.target.value || undefined
                        };
                        updateConfig({ mediaItems: updatedItems });
                      }}
                      placeholder="Enter title for this media item..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                    />
                  </div>
                  <select
                    value={item.mediaType}
                    onChange={(e) => {
                      const updatedItems = [...(block.config?.mediaItems || [])];
                      updatedItems[index] = {
                        ...item,
                        mediaType: e.target.value as "video" | "image" | "audio",
                        mediaUrl: undefined, // Clear URL when type changes
                        mediaS3Key: undefined
                      };
                      updateConfig({ mediaItems: updatedItems });
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                  >
                    <option value="image">Image</option>
                    <option value="video">Video</option>
                    <option value="audio">Audio</option>
                  </select>
                  
                  <input
                    type="file"
                    accept={
                      item.mediaType === "image" ? "image/*" :
                      item.mediaType === "video" ? "video/*" :
                      "audio/*"
                    }
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const previewUrl = URL.createObjectURL(file);
                        const updatedItems = [...(block.config?.mediaItems || [])];
                        updatedItems[index] = {
                          ...item,
                          mediaUrl: previewUrl,
                          // TODO: Upload to S3 and get key
                        };
                        updateConfig({ mediaItems: updatedItems });
                      }
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                  
                  {item.mediaUrl && (
                    <div className="mt-2">
                      {item.mediaType === "image" && (
                        <img 
                          src={item.mediaUrl} 
                          alt={`Stimulus ${index + 1}`} 
                          className="max-w-full h-auto max-h-48 rounded border border-gray-300" 
                        />
                      )}
                      {item.mediaType === "video" && (
                        <video 
                          src={item.mediaUrl} 
                          controls 
                          className="max-w-full max-h-48 rounded border border-gray-300" 
                        />
                      )}
                      {item.mediaType === "audio" && (
                        <audio 
                          src={item.mediaUrl} 
                          controls 
                          className="w-full" 
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Add Media Button */}
          {(block.config?.mediaItems?.length || 0) < 4 && (
            <button
              onClick={() => {
                const newItem = {
                  id: `media-${Date.now()}-${Math.random()}`,
                  title: undefined,
                  mediaType: "image" as const,
                  mediaUrl: undefined,
                  mediaS3Key: undefined
                };
                const currentItems = block.config?.mediaItems || [];
                updateConfig({ mediaItems: [...currentItems, newItem] });
              }}
              className="w-full px-4 py-2 border-2 border-dashed border-gray-300 rounded-lg text-gray-600 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
            >
              + Add Media Item ({(block.config?.mediaItems?.length || 0)}/4)
            </button>
          )}

          {(block.config?.mediaItems?.length || 0) >= 4 && (
            <p className="text-xs text-gray-500 text-center">
              Maximum of 4 media items reached
            </p>
          )}
        </div>
      )}

      {/* Comparison Block Configuration */}
      {block.type === "comparison_block" && (
        <div className="space-y-4">
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <p className="text-sm text-blue-800 font-medium mb-1">⚖️ Comparison Block</p>
            <p className="text-xs text-blue-700">
              Add up to 4 media items (images, videos, or audio) side-by-side, each with questions below.
            </p>
          </div>

          {/* Comparison Items List */}
          <div className="space-y-4">
            {(block.config?.comparisonItems || []).map((item, itemIndex) => (
              <div key={item.id} className="p-4 border-2 border-gray-300 rounded-lg bg-gray-50">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-medium text-gray-700">Comparison Item {itemIndex + 1}</span>
                  <button
                    onClick={() => {
                      const updatedItems = (block.config?.comparisonItems || []).filter(i => i.id !== item.id);
                      updateConfig({ comparisonItems: updatedItems });
                      // Clean up blob URL if exists
                      if (item.mediaUrl?.startsWith('blob:')) {
                        URL.revokeObjectURL(item.mediaUrl);
                      }
                    }}
                    className="text-sm text-red-600 hover:text-red-700"
                  >
                    Remove
                  </button>
                </div>
                
                {/* Media Configuration */}
                <div className="space-y-3 mb-4 pb-4 border-b border-gray-300">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Title (Optional)
                    </label>
                    <input
                      type="text"
                      value={item.title || ""}
                      onChange={(e) => {
                        const updatedItems = [...(block.config?.comparisonItems || [])];
                        updatedItems[itemIndex] = {
                          ...item,
                          title: e.target.value || undefined
                        };
                        updateConfig({ comparisonItems: updatedItems });
                      }}
                      placeholder="Enter title for this media item..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                    />
                  </div>
                  <select
                    value={item.mediaType}
                    onChange={(e) => {
                      const updatedItems = [...(block.config?.comparisonItems || [])];
                      updatedItems[itemIndex] = {
                        ...item,
                        mediaType: e.target.value as "video" | "image" | "audio",
                        mediaUrl: undefined,
                        mediaS3Key: undefined
                      };
                      updateConfig({ comparisonItems: updatedItems });
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                  >
                    <option value="image">Image</option>
                    <option value="video">Video</option>
                    <option value="audio">Audio</option>
                  </select>
                  
                  <input
                    type="file"
                    accept={
                      item.mediaType === "image" ? "image/*" :
                      item.mediaType === "video" ? "video/*" :
                      "audio/*"
                    }
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const previewUrl = URL.createObjectURL(file);
                        const updatedItems = [...(block.config?.comparisonItems || [])];
                        updatedItems[itemIndex] = {
                          ...item,
                          mediaUrl: previewUrl,
                        };
                        updateConfig({ comparisonItems: updatedItems });
                      }
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                  
                  {item.mediaUrl && (
                    <div className="mt-2">
                      {item.mediaType === "image" && (
                        <img src={item.mediaUrl} alt={item.title || "Preview"} className="max-w-full h-auto rounded-lg border border-gray-300" />
                      )}
                      {item.mediaType === "video" && (
                        <video src={item.mediaUrl} controls className="max-w-full h-auto rounded-lg border border-gray-300" />
                      )}
                      {item.mediaType === "audio" && (
                        <audio src={item.mediaUrl} controls className="w-full" />
                      )}
                    </div>
                  )}
                </div>

                {/* Questions for this media item */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-gray-700">Questions</label>
                  </div>
                  
                  {item.questions.map((question, qIndex) => (
                    <div key={question.id} className="p-3 border border-gray-200 rounded-lg bg-white">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-medium text-gray-600">Question {qIndex + 1}</span>
                        <button
                          onClick={() => {
                            const updatedItems = [...(block.config?.comparisonItems || [])];
                            updatedItems[itemIndex] = {
                              ...item,
                              questions: item.questions.filter(q => q.id !== question.id)
                            };
                            updateConfig({ comparisonItems: updatedItems });
                          }}
                          className="text-xs text-red-600 hover:text-red-700"
                        >
                          Remove
                        </button>
                      </div>
                      
                      <div className="space-y-2">
                        <select
                          value={question.type}
                          onChange={(e) => {
                            const updatedItems = [...(block.config?.comparisonItems || [])];
                            const updatedQuestion = {
                              ...question,
                              type: e.target.value as "multiple_choice" | "multi_select" | "free_text",
                              options: e.target.value === "free_text" ? undefined : question.options || [],
                            };
                            updatedItems[itemIndex] = {
                              ...item,
                              questions: item.questions.map((q, idx) => idx === qIndex ? updatedQuestion : q)
                            };
                            updateConfig({ comparisonItems: updatedItems });
                          }}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                        >
                          <option value="multiple_choice">Multiple Choice</option>
                          <option value="multi_select">Multi-Select</option>
                          <option value="free_text">Free Text</option>
                        </select>
                        
                        <input
                          type="text"
                          value={question.question || ""}
                          onChange={(e) => {
                            const updatedItems = [...(block.config?.comparisonItems || [])];
                            updatedItems[itemIndex] = {
                              ...item,
                              questions: item.questions.map((q, idx) => 
                                idx === qIndex ? { ...q, question: e.target.value } : q
                              )
                            };
                            updateConfig({ comparisonItems: updatedItems });
                          }}
                          placeholder="Enter question text..."
                          className="w-full px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                        />
                        
                        <input
                          type="number"
                          value={question.points || ""}
                          onChange={(e) => {
                            const updatedItems = [...(block.config?.comparisonItems || [])];
                            updatedItems[itemIndex] = {
                              ...item,
                              questions: item.questions.map((q, idx) => 
                                idx === qIndex ? { ...q, points: e.target.value ? parseInt(e.target.value) : undefined } : q
                              )
                            };
                            updateConfig({ comparisonItems: updatedItems });
                          }}
                          placeholder="Points (optional)"
                          min="0"
                          className="w-full px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                        />
                        
                        {/* Question type specific configuration */}
                        {(question.type === "multiple_choice" || question.type === "multi_select") && (
                          <div className="space-y-2 mt-2">
                            <label className="text-xs font-medium text-gray-600">Options</label>
                            {(question.options || []).map((option, optIndex) => (
                              <div key={option.id} className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={option.label}
                                  onChange={(e) => {
                                    const updatedItems = [...(block.config?.comparisonItems || [])];
                                    const updatedOptions = [...(question.options || [])];
                                    updatedOptions[optIndex] = { ...option, label: e.target.value };
                                    updatedItems[itemIndex] = {
                                      ...item,
                                      questions: item.questions.map((q, idx) => 
                                        idx === qIndex ? { ...q, options: updatedOptions } : q
                                      )
                                    };
                                    updateConfig({ comparisonItems: updatedItems });
                                  }}
                                  placeholder="Option text"
                                  className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                                />
                                <input
                                  type="checkbox"
                                  checked={option.correct || false}
                                  onChange={(e) => {
                                    const updatedItems = [...(block.config?.comparisonItems || [])];
                                    const updatedOptions = [...(question.options || [])];
                                    updatedOptions[optIndex] = { ...option, correct: e.target.checked };
                                    updatedItems[itemIndex] = {
                                      ...item,
                                      questions: item.questions.map((q, idx) => 
                                        idx === qIndex ? { ...q, options: updatedOptions } : q
                                      )
                                    };
                                    updateConfig({ comparisonItems: updatedItems });
                                  }}
                                  className="w-4 h-4"
                                />
                                <span className="text-xs text-gray-500">Correct</span>
                                <button
                                  onClick={() => {
                                    const updatedItems = [...(block.config?.comparisonItems || [])];
                                    const updatedOptions = (question.options || []).filter((_, idx) => idx !== optIndex);
                                    updatedItems[itemIndex] = {
                                      ...item,
                                      questions: item.questions.map((q, idx) => 
                                        idx === qIndex ? { ...q, options: updatedOptions } : q
                                      )
                                    };
                                    updateConfig({ comparisonItems: updatedItems });
                                  }}
                                  className="text-xs text-red-600 hover:text-red-700"
                                >
                                  Remove
                                </button>
                              </div>
                            ))}
                            <button
                              onClick={() => {
                                const updatedItems = [...(block.config?.comparisonItems || [])];
                                const newOption = {
                                  id: `opt-${Date.now()}-${Math.random()}`,
                                  label: "",
                                  value: `opt-${Date.now()}-${Math.random()}`,
                                  correct: false
                                };
                                updatedItems[itemIndex] = {
                                  ...item,
                                  questions: item.questions.map((q, idx) => 
                                    idx === qIndex ? { ...q, options: [...(q.options || []), newOption] } : q
                                  )
                                };
                                updateConfig({ comparisonItems: updatedItems });
                              }}
                              className="text-xs text-blue-600 hover:text-blue-700"
                            >
                              + Add Option
                            </button>
                          </div>
                        )}
                        
                        {question.type === "free_text" && (
                          <div className="space-y-2 mt-2">
                            <input
                              type="text"
                              value={question.placeholder || ""}
                              onChange={(e) => {
                                const updatedItems = [...(block.config?.comparisonItems || [])];
                                updatedItems[itemIndex] = {
                                  ...item,
                                  questions: item.questions.map((q, idx) => 
                                    idx === qIndex ? { ...q, placeholder: e.target.value || undefined } : q
                                  )
                                };
                                updateConfig({ comparisonItems: updatedItems });
                              }}
                              placeholder="Placeholder text (optional)"
                              className="w-full px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                            />
                            <div className="flex gap-2">
                              <input
                                type="number"
                                value={question.minLength || ""}
                                onChange={(e) => {
                                  const updatedItems = [...(block.config?.comparisonItems || [])];
                                  updatedItems[itemIndex] = {
                                    ...item,
                                    questions: item.questions.map((q, idx) => 
                                      idx === qIndex ? { ...q, minLength: e.target.value ? parseInt(e.target.value) : undefined } : q
                                    )
                                  };
                                  updateConfig({ comparisonItems: updatedItems });
                                }}
                                placeholder="Min length"
                                min="0"
                                className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                              />
                              <input
                                type="number"
                                value={question.maxLength || ""}
                                onChange={(e) => {
                                  const updatedItems = [...(block.config?.comparisonItems || [])];
                                  updatedItems[itemIndex] = {
                                    ...item,
                                    questions: item.questions.map((q, idx) => 
                                      idx === qIndex ? { ...q, maxLength: e.target.value ? parseInt(e.target.value) : undefined } : q
                                    )
                                  };
                                  updateConfig({ comparisonItems: updatedItems });
                                }}
                                placeholder="Max length"
                                min="0"
                                className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                              />
                            </div>
                            <input
                              type="text"
                              value={question.suggestedResponseText || ""}
                              onChange={(e) => {
                                const updatedItems = [...(block.config?.comparisonItems || [])];
                                updatedItems[itemIndex] = {
                                  ...item,
                                  questions: item.questions.map((q, idx) => 
                                    idx === qIndex ? { ...q, suggestedResponseText: e.target.value || undefined } : q
                                  )
                                };
                                updateConfig({ comparisonItems: updatedItems });
                              }}
                              placeholder="Suggested response (for AI grading)"
                              className="w-full px-2 py-1 border border-gray-300 rounded text-sm bg-white"
                            />
                            {/* AI Review Configuration for free text */}
                            {renderAIReviewSectionForComparisonQuestion(itemIndex, qIndex)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  
                  <button
                    onClick={() => {
                      const updatedItems = [...(block.config?.comparisonItems || [])];
                      const newQuestion = {
                        id: `q-${Date.now()}-${Math.random()}`,
                        type: "multiple_choice" as const,
                        question: "",
                        options: [],
                        points: undefined
                      };
                      updatedItems[itemIndex] = {
                        ...item,
                        questions: [...item.questions, newQuestion]
                      };
                      updateConfig({ comparisonItems: updatedItems });
                    }}
                    className="w-full px-3 py-2 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-600 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                  >
                    + Add Question
                  </button>
                </div>
              </div>
            ))}
            
            {(block.config?.comparisonItems?.length || 0) < 4 && (
              <button
                onClick={() => {
                  const newItem = {
                    id: `comparison-${Date.now()}-${Math.random()}`,
                    title: undefined,
                    mediaType: "image" as const,
                    mediaUrl: undefined,
                    mediaS3Key: undefined,
                    questions: []
                  };
                  const currentItems = block.config?.comparisonItems || [];
                  updateConfig({ comparisonItems: [...currentItems, newItem] });
                }}
                className="w-full px-4 py-2 border-2 border-dashed border-gray-300 rounded-lg text-gray-600 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
              >
                + Add Comparison Item ({(block.config?.comparisonItems?.length || 0)}/4)
              </button>
            )}

            {(block.config?.comparisonItems?.length || 0) >= 4 && (
              <p className="text-xs text-gray-500 text-center">
                Maximum of 4 comparison items reached
              </p>
            )}
          </div>
        </div>
      )}

      {/* Coding Block Configuration */}
      {block.type === "coding_block" && (
        <div className="space-y-4">
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <p className="text-sm text-blue-800 font-medium mb-1">💻 Code Editor Settings</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Programming Language
            </label>
            <select
              value={block.config?.language || "javascript"}
              onChange={(e) => updateConfig({ language: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              <option value="javascript">JavaScript</option>
              <option value="python">Python</option>
              <option value="java">Java</option>
              <option value="c_cpp">C/C++</option>
              <option value="typescript">TypeScript</option>
              <option value="html">HTML</option>
              <option value="css">CSS</option>
              <option value="json">JSON</option>
              <option value="sql">SQL</option>
              <option value="ruby">Ruby</option>
              <option value="php">PHP</option>
              <option value="golang">Go</option>
              <option value="rust">Rust</option>
              <option value="cobol">COBOL</option>
              <option value="fortran">Fortran</option>
              <option value="kotlin">Kotlin</option>
              <option value="sh">Bash</option>
              <option value="lua">Lua</option>
              <option value="r">R</option>
              <option value="matlab">MATLAB</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Editor Theme
            </label>
            <select
              value={block.config?.theme || "monokai"}
              onChange={(e) => updateConfig({ theme: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              <option value="monokai">Monokai</option>
              <option value="twilight">Twilight</option>
              <option value="github">GitHub</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Example Code (Optional)
            </label>
            <p className="text-xs text-gray-500 mb-2">
              Provide example code that test takers can see as a reference.
            </p>
            <textarea
              value={block.config?.example || ""}
              onChange={(e) => updateConfig({ example: e.target.value })}
              rows={6}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-sm"
              placeholder="function example() {&#10;  return 'Hello, World!';&#10;}"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Font Size
              </label>
              <input
                type="number"
                value={block.config?.fontSize || 14}
                onChange={(e) => updateConfig({ fontSize: e.target.value ? parseInt(e.target.value) : 14 })}
                min={10}
                max={24}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg"
              />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={block.config?.showLineNumbers !== false}
                  onChange={(e) => updateConfig({ showLineNumbers: e.target.checked })}
                  className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <span className="text-sm text-gray-700">Show Line Numbers</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={block.config?.wrap || false}
                onChange={(e) => updateConfig({ wrap: e.target.checked })}
                className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
              />
              <span className="text-sm text-gray-700">Enable Word Wrap</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={block.config?.readOnly || false}
                onChange={(e) => updateConfig({ readOnly: e.target.checked })}
                className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
              />
              <span className="text-sm text-gray-700">Read Only</span>
            </div>
          </div>

          {/* Suggested Response */}
          <div className="mt-6 pt-6 border-t border-gray-200">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Suggested Response
            </label>
            <p className="text-xs text-gray-500 mb-3">
              Enter a correct or example response. This will be used for LLM-based review and grading. If both tabs are completed, both will be stored.
            </p>
            
            {/* Tabs */}
            <div className="border-b border-gray-200 mb-4">
              <nav className="-mb-px flex space-x-4">
                <button
                  type="button"
                  onClick={() => setCodingSuggestedTab("code")}
                  className={`border-b-2 py-2 px-1 text-sm font-medium ${
                    codingSuggestedTab === "code"
                      ? "border-blue-500 text-blue-600"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Code
                </button>
                <button
                  type="button"
                  onClick={() => setCodingSuggestedTab("text")}
                  className={`border-b-2 py-2 px-1 text-sm font-medium ${
                    codingSuggestedTab === "text"
                      ? "border-blue-500 text-blue-600"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Plain Text
                </button>
              </nav>
            </div>

            {/* Code Tab Content */}
            {codingSuggestedTab === "code" && (
              <div className="mb-4">
                <div style={{ height: '300px', border: '1px solid #d1d5db', borderRadius: '0.5rem', overflow: 'hidden' }}>
                  <CodingBlock
                    value={block.config?.suggestedResponseCode || ""}
                    onChange={(value) => updateConfig({ suggestedResponseCode: value })}
                    language={block.config?.language || "javascript"}
                    theme={block.config?.theme || "monokai"}
                    fontSize={block.config?.fontSize || 14}
                    showLineNumbers={block.config?.showLineNumbers !== false}
                    height="300px"
                  />
                </div>
              </div>
            )}

            {/* Plain Text Tab Content */}
            {codingSuggestedTab === "text" && (
              <div>
                <textarea
                  value={block.config?.suggestedResponseText || ""}
                  onChange={(e) => updateConfig({ suggestedResponseText: e.target.value })}
                  rows={6}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Enter suggested response in plain text..."
                />
              </div>
            )}
          </div>
          
          {renderAIReviewSection()}
        </div>
      )}

      {/* LaTeX Block Configuration */}
      {block.type === "latex_block" && (
        <div className="space-y-4">
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <p className="text-sm text-blue-800 font-medium mb-1">📐 LaTeX Editor Settings</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Example LaTeX (Optional)
            </label>
            <p className="text-xs text-gray-500 mb-2">
              Provide example LaTeX code that test takers can see as a reference.
            </p>
            <textarea
              value={block.config?.latexExample || ""}
              onChange={(e) => updateConfig({ latexExample: e.target.value })}
              rows={4}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-sm"
              placeholder="E = mc^2 or \\frac{a}{b}"
            />
          </div>

          {/* Suggested Response */}
          <div className="mt-6 pt-6 border-t border-gray-200">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Suggested Response
            </label>
            <p className="text-xs text-gray-500 mb-3">
              Enter a correct or example response. This will be used for LLM-based review and grading. If both tabs are completed, both will be stored.
            </p>
            
            {/* Tabs */}
            <div className="border-b border-gray-200 mb-4">
              <nav className="-mb-px flex space-x-4">
                <button
                  type="button"
                  onClick={() => setLatexSuggestedTab("latex")}
                  className={`border-b-2 py-2 px-1 text-sm font-medium ${
                    latexSuggestedTab === "latex"
                      ? "border-blue-500 text-blue-600"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  LaTeX
                </button>
                <button
                  type="button"
                  onClick={() => setLatexSuggestedTab("text")}
                  className={`border-b-2 py-2 px-1 text-sm font-medium ${
                    latexSuggestedTab === "text"
                      ? "border-blue-500 text-blue-600"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Plain Text
                </button>
              </nav>
            </div>

            {/* LaTeX Tab Content */}
            {latexSuggestedTab === "latex" && (
              <div className="mb-4">
                <div style={{ height: '300px', border: '1px solid #d1d5db', borderRadius: '0.5rem', overflow: 'hidden' }}>
                  <LaTeXBlock
                    value={block.config?.suggestedResponseLatex || ""}
                    onChange={(value) => updateConfig({ suggestedResponseLatex: value })}
                    displayMode={block.config?.displayMode || false}
                    height="300px"
                  />
                </div>
              </div>
            )}

            {/* Plain Text Tab Content */}
            {latexSuggestedTab === "text" && (
              <div>
                <textarea
                  value={block.config?.suggestedResponseText || ""}
                  onChange={(e) => updateConfig({ suggestedResponseText: e.target.value })}
                  rows={6}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Enter suggested response in plain text..."
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={block.config?.displayMode || false}
              onChange={(e) => updateConfig({ displayMode: e.target.checked })}
              className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
            />
            <label className="text-sm text-gray-700">
              Display Mode - Render LaTeX in centered, larger format (for equations)
            </label>
          </div>
          
          {renderAIReviewSection()}
        </div>
      )}

      {/* Scoring */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          Points
        </label>
        <input
          type="number"
          value={block.config?.points || ""}
          onChange={(e) =>
            updateConfig({
              points: e.target.value ? parseInt(e.target.value) : undefined,
            })
          }
          min={0}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          placeholder="0"
        />
        <p className="mt-1 text-xs text-gray-500">
          Points awarded for this block (if scoring is enabled)
        </p>
      </div>
    </div>
  );
}

