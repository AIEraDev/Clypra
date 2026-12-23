import React, { useState } from "react";
import { ChevronDownIcon } from "@/components/ui/icons";

interface PropertySectionProps {
  title: string;
  icon?: React.ReactNode;
  /** Start collapsed (default: true) */
  defaultCollapsed?: boolean;
  children: React.ReactNode;
  /** Optional action element rendered on the right side of the header */
  action?: React.ReactNode;
}

export const PropertySection: React.FC<PropertySectionProps> = ({
  title,
  icon,
  defaultCollapsed = true,
  children,
  action,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  return (
    <div className="space-y-2">
      {/* Flat collapsible header matching modern inspector sections */}
      <div className="flex items-center justify-between py-1 select-none">
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
        >
          {icon && <span className="text-accent-primary">{icon}</span>}
          <span>{title}</span>
          <ChevronDownIcon
            className={`w-3.5 h-3.5 text-text-muted transition-transform duration-200 ${collapsed ? "-rotate-90" : ""}`}
          />
        </button>
        {action && <div onClick={(e) => e.stopPropagation()}>{action}</div>}
      </div>

      {/* Collapsible Content */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="pb-1 space-y-2.5">{children}</div>
        </div>
      </div>
    </div>
  );
};
