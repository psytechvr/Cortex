import { useState } from "react";
import { Plus, Menu, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Block } from "@shared/schema";

interface BuilderSidebarProps {
  onAddBlock: (type: Block["type"]) => void;
}

export default function BuilderSidebar({ onAddBlock }: BuilderSidebarProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);

  const blockTypes: Array<{ type: Block["type"]; label: string; icon: string; description: string }> = [
    { type: "multiple_choice", label: t("assessmentBuilder.blockTypes.multipleChoice"), icon: "○", description: t("assessmentBuilder.blockDescriptions.multipleChoice") },
    { type: "multi_select", label: t("assessmentBuilder.blockTypes.multiSelect"), icon: "☑", description: t("assessmentBuilder.blockDescriptions.multiSelect") },
    { type: "free_text", label: t("assessmentBuilder.blockTypes.freeText"), icon: "📝", description: t("assessmentBuilder.blockDescriptions.freeText") },
    { type: "coding_block", label: t("assessmentBuilder.blockTypes.codingBlock"), icon: "💻", description: t("assessmentBuilder.blockDescriptions.codingBlock") },
    { type: "latex_block", label: t("assessmentBuilder.blockTypes.latexBlock"), icon: "📐", description: t("assessmentBuilder.blockDescriptions.latexBlock") },
    { type: "audio_response", label: t("assessmentBuilder.blockTypes.audioResponse"), icon: "🎤", description: t("assessmentBuilder.blockDescriptions.audioResponse") },
    { type: "video_response", label: t("assessmentBuilder.blockTypes.videoResponse"), icon: "📹", description: t("assessmentBuilder.blockDescriptions.videoResponse") },
    { type: "media_stimulus", label: t("assessmentBuilder.blockTypes.mediaStimulus"), icon: "🖼️", description: t("assessmentBuilder.blockDescriptions.mediaStimulus") },
    { type: "comparison_block", label: t("assessmentBuilder.blockTypes.comparisonBlock"), icon: "⚖️", description: t("assessmentBuilder.blockDescriptions.comparisonBlock") },
  ];

  return (
    <div className="relative flex">
      {/* Collapsed State - Show button to reopen */}
      {collapsed && (
        <button
          onClick={() => setCollapsed(false)}
          className="absolute left-0 top-4 z-20 p-2 bg-white border border-gray-200 rounded-r-lg shadow-md hover:bg-gray-50 transition-all duration-300"
          title="Show Add Block sidebar"
        >
          <Menu className="w-5 h-5 text-gray-600" />
        </button>
      )}

      {/* Sidebar Content */}
      <div className={`${collapsed ? 'w-0' : 'w-64'} bg-white border-r border-gray-200 p-4 overflow-y-auto transition-all duration-300 flex flex-col h-screen relative`}>
        {!collapsed && (
          <>
            <div className="mb-6 flex-shrink-0 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-gray-900 mb-2">{t("assessmentBuilder.addBlock")}</h2>
                <p className="text-sm text-gray-600">{t("assessmentBuilder.addBlockDescription")}</p>
              </div>
              <button
                onClick={() => setCollapsed(true)}
                className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
                title="Hide sidebar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2">
              {blockTypes.map((blockType) => (
                <button
                  key={blockType.type}
                  onClick={() => onAddBlock(blockType.type)}
                  className="w-full text-left p-3 rounded-lg border border-gray-200 hover:border-blue-500 hover:bg-blue-50 transition-colors group"
                >
                  <div className="flex items-start gap-3">
                    <span className="text-2xl">{blockType.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-gray-900 group-hover:text-blue-700">
                        {blockType.label}
                      </div>
                      <div className="text-xs text-gray-500 mt-1">
                        {blockType.description}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-6 pt-6 border-t border-gray-200 flex-shrink-0">
              <div className="text-xs text-gray-500">
                <p className="font-medium mb-2">{t("assessmentBuilder.tips")}</p>
                <ul className="space-y-1 list-disc list-inside">
                  <li>{t("assessmentBuilder.tip1")}</li>
                  <li>{t("assessmentBuilder.tip2")}</li>
                  <li>{t("assessmentBuilder.tip3")}</li>
                  <li>{t("assessmentBuilder.tip4")}</li>
                </ul>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

