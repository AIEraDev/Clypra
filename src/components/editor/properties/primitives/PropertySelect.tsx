import React from "react";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";

interface PropertySelectProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  /** Optional icon element to render before the label */
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Group options by category */
  groups?: { label: string; options: { value: string; label: string }[] }[];
  className?: string;
}

export const PropertySelect: React.FC<PropertySelectProps> = ({
  label,
  value,
  options,
  onChange,
  icon,
  disabled = false,
  groups,
  className = "",
}) => {
  return (
    <div
      className={`space-y-1.5 ${className} ${disabled ? "opacity-40 pointer-events-none" : ""}`}
    >
      <div className="flex items-center gap-1.5">
        {icon && <span className="text-text-muted">{icon}</span>}
        <span className="text-[12px] font-medium text-text-primary select-none">
          {label}
        </span>
      </div>

      <CustomSelect
        value={value}
        onChange={onChange}
        options={options}
        groups={groups}
        disabled={disabled}
        aria-label={label}
      />
    </div>
  );
};
