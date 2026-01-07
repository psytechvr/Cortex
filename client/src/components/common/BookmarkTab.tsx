import { ChevronUp, ChevronDown } from "lucide-react";

interface BookmarkTabProps {
  label: string;
  isExpanded: boolean;
  onToggle: () => void;
  position?: 'left' | 'center' | 'right';
}

export default function BookmarkTab({ label, isExpanded, onToggle, position = 'left' }: BookmarkTabProps) {
  const positionClasses = {
    left: 'left-0',
    center: 'left-1/2 -translate-x-1/2',
    right: 'right-0'
  };

  return (
    <button
      onClick={onToggle}
      className={`absolute bottom-0 ${positionClasses[position]} transform translate-y-full bg-white border border-t-0 border-gray-200 rounded-b-lg px-4 py-2 shadow-md hover:bg-gray-50 transition-colors flex items-center gap-2 z-10`}
      title={isExpanded ? `Collapse ${label}` : `Expand ${label}`}
    >
      <span className="text-sm font-medium text-gray-700">{label}</span>
      {isExpanded ? (
        <ChevronDown className="w-4 h-4 text-gray-500" />
      ) : (
        <ChevronUp className="w-4 h-4 text-gray-500" />
      )}
    </button>
  );
}

