import { useState, KeyboardEvent } from "react";
import { X } from "lucide-react";

interface SkillsTagInputProps {
  skills: string[];
  onChange: (skills: string[]) => void;
  placeholder?: string;
  required?: boolean;
}

export default function SkillsTagInput({ 
  skills, 
  onChange, 
  placeholder = "Type a skill and press Enter or comma...",
  required = false 
}: SkillsTagInputProps) {
  const [inputValue, setInputValue] = useState("");

  const addSkill = (skill: string) => {
    const trimmedSkill = skill.trim();
    if (trimmedSkill && !skills.includes(trimmedSkill)) {
      onChange([...skills, trimmedSkill]);
    }
    setInputValue("");
  };

  const removeSkill = (skillToRemove: string) => {
    onChange(skills.filter(skill => skill !== skillToRemove));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (inputValue.trim()) {
        addSkill(inputValue);
      }
    } else if (e.key === "Backspace" && inputValue === "" && skills.length > 0) {
      // Remove last skill if backspace is pressed on empty input
      removeSkill(skills[skills.length - 1]);
    }
  };

  const handleBlur = () => {
    if (inputValue.trim()) {
      addSkill(inputValue);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2 p-2 border border-gray-300 rounded-lg min-h-[42px] focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500">
        {skills.map((skill) => (
          <span
            key={skill}
            className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 text-blue-800 rounded text-sm"
          >
            {skill}
            <button
              type="button"
              onClick={() => removeSkill(skill)}
              className="hover:bg-blue-200 rounded p-0.5 transition-colors"
              aria-label={`Remove ${skill}`}
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          placeholder={skills.length === 0 ? placeholder : ""}
          className="flex-1 min-w-[120px] outline-none text-sm"
        />
      </div>
      {required && skills.length === 0 && (
        <p className="text-xs text-red-500 mt-1">At least one skill is required</p>
      )}
    </div>
  );
}

