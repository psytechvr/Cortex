import { ChevronUp, ChevronDown } from "lucide-react";

interface BookmarkTabProps {
  label: string;
  isExpanded: boolean;
  onToggle: () => void;
  position?: 'left' | 'center' | 'right' | 'relative';
}

export default function BookmarkTab({ label, isExpanded, onToggle, position = 'left' }: BookmarkTabProps) {
  // If position is 'relative', use relative positioning (for flex container)
  // Otherwise use absolute positioning with the specified position
  const positionClasses = position === 'relative' 
    ? 'relative'
    : {
        left: 'absolute bottom-0 left-0',
        center: 'absolute bottom-0 left-1/2 -translate-x-1/2',
        right: 'absolute bottom-0 right-0'
      }[position] || 'absolute bottom-0 left-0';

  return (
    <button
      onClick={onToggle}
      className={`${positionClasses} bg-white border border-t-0 border-gray-200 rounded-b-lg px-4 py-2 shadow-md hover:bg-gray-50 transition-colors flex items-center gap-2 z-10`}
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

