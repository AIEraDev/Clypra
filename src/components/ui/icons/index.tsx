/**
 * Centralized Icon Components
 *
 * All SVG icons organized in one place for easy maintenance and reusability.
 * Each icon accepts standard SVG props (className, width, height, etc.)
 */

import React from "react";

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
}

/**
 * YouTube/Video Play Icon
 */
export const YouTubeIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 16 16"
    className={className}
    {...props}
  >
    <path d="M0 0h16v16H0z" fill="none" />
    <path
      fill="currentColor"
      d="M15.331 2.502C13.087 2.179 10.607 2 8 2s-5.087.179-7.331.502C.239 4.185 0 6.045 0 8s.239 3.815.669 5.498C2.913 13.821 5.393 14 8 14s5.087-.179 7.331-.502C15.761 11.815 16 9.955 16 8s-.239-3.815-.669-5.498M6 11V5l5 3z"
    />
  </svg>
);

/**
 * Play Icon
 */
export const PlayIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="5 3 19 12 5 21 5 3" />
  </svg>
);

/**
 * Pause Icon
 */
export const PauseIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="6" y="4" width="4" height="16" />
    <rect x="14" y="4" width="4" height="16" />
  </svg>
);

/**
 * Stop Icon
 */
export const StopIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="5" y="5" width="14" height="14" rx="2" ry="2" />
  </svg>
);

/**
 * Skip Forward Icon
 */
export const SkipForwardIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="5 4 15 12 5 20 5 4" />
    <line x1="19" y1="5" x2="19" y2="19" />
  </svg>
);

/**
 * Skip Backward Icon
 */
export const SkipBackwardIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="19 20 9 12 19 4 19 20" />
    <line x1="5" y1="19" x2="5" y2="5" />
  </svg>
);

/**
 * Volume Icon
 */
export const VolumeIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
  </svg>
);

/**
 * Volume Mute Icon
 */
export const VolumeMuteIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <line x1="23" y1="9" x2="17" y2="15" />
    <line x1="17" y1="9" x2="23" y2="15" />
  </svg>
);

/**
 * Fullscreen Icon
 */
export const FullscreenIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
  </svg>
);

/**
 * Exit Fullscreen Icon
 */
export const ExitFullscreenIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
  </svg>
);

/**
 * Settings/Gear Icon
 */
export const SettingsIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M19.24 10.46 L20.93 10.90 L20.93 13.10 L19.24 13.54 L18.21 16.03 L19.09 17.54 L17.54 19.09 L16.03 18.21 L13.54 19.24 L13.10 20.93 L10.90 20.93 L10.46 19.24 L7.97 18.21 L6.46 19.09 L4.91 17.54 L5.79 16.03 L4.76 13.54 L3.07 13.10 L3.07 10.90 L4.76 10.46 L5.79 7.97 L4.91 6.46 L6.46 4.91 L7.97 5.79 L10.46 4.76 L10.90 3.07 L13.10 3.07 L13.54 4.76 L16.03 5.79 L17.54 4.91 L19.09 6.46 L18.21 7.97z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

/**
 * Plus/Add Icon
 */
export const PlusIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

/**
 * Trash/Delete Icon
 */
export const TrashIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

/**
 * Edit/Pencil Icon
 */
export const EditIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
  </svg>
);

/**
 * Save/Disk Icon
 */
export const SaveIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
    <polyline points="17 21 17 13 7 13 7 21" />
    <polyline points="7 3 7 8 15 8" />
  </svg>
);

/**
 * Folder Icon
 */
export const FolderIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

/**
 * Image Icon
 */
export const ImageIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <polyline points="21 15 16 10 5 21" />
  </svg>
);

/**
 * Video Icon
 */
export const VideoIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="23 7 16 12 23 17 23 7" />
    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
  </svg>
);

/**
 * Music/Audio Icon
 */
export const MusicIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </svg>
);

/**
 * Text Icon
 */
export const TextIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    className={className}
    {...props}
  >
    <path d="M0 0h24v24H0z" fill="none" />
    <path
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      d="M12 3H8c-1.886 0-2.828 0-3.414.586S4 5.114 4 7v.95M12 3h4c1.886 0 2.828 0 3.414.586S20 5.114 20 7v.95M12 3v5m0 13v-9m-5 9h10"
    />
  </svg>
);

/**
 * Download Icon
 */
export const DownloadIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

/**
 * Upload Icon
 */
export const UploadIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);

/**
 * Close/X Icon
 */
export const CloseIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/**
 * Check/Checkmark Icon
 */
export const CheckIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

/**
 * Search Icon
 */
export const SearchIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <circle cx="10" cy="10" r="7" />
    <path d="M15 15l5 5" />
  </svg>
);

/**
 * Filter Icon
 */
export const FilterIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
  </svg>
);

/**
 * Lock Icon
 */
export const LockIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);

/**
 * Unlock Icon
 */
export const UnlockIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
  </svg>
);

/**
 * Eye/Visible Icon
 */
export const EyeIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

/**
 * Eye Off/Hidden Icon
 */
export const EyeOffIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

/**
 * Scissors/Cut Icon
 */
export const ScissorsIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <circle cx="6" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <line x1="20" y1="4" x2="8.12" y2="15.88" />
    <line x1="14.47" y1="14.48" x2="20" y2="20" />
    <line x1="8.12" y1="8.12" x2="12" y2="12" />
  </svg>
);

/**
 * Copy Icon
 */
export const CopyIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

/**
 * Layers Icon
 */
export const LayersIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <polygon points="12 2 2 7 12 12 22 7 12 2" />
    <polyline points="2 17 12 22 22 17" />
    <polyline points="2 12 12 17 22 12" />
  </svg>
);

/**
 * Zoom In Icon
 */
export const ZoomInIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
    <line x1="11" y1="8" x2="11" y2="14" />
    <line x1="8" y1="11" x2="14" y2="11" />
  </svg>
);

/**
 * Zoom Out Icon
 */
export const ZoomOutIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
    <line x1="8" y1="11" x2="14" y2="11" />
  </svg>
);

// ─── Custom Clypra Toolbar Icons ─────────────────────────────────────────────
// Sourced from public/icons/toolbar/. All icons are 24×24 viewBox.

/**
 * Undo Icon — curved arrow.
 */
export const ToolbarUndoIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* arrowhead */}
    <path d="M8 5 4 9l4 4" stroke="currentColor" />
    <path d="M4 9h9a5 5 0 0 1 0 10H9" stroke="currentColor" />
  </svg>
);

/**
 * Redo Icon — curved arrow.
 */
export const ToolbarRedoIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* arrowhead */}
    <path d="M16 5l4 4-4 4" stroke="currentColor" />
    <path d="M20 9h-9a5 5 0 0 0 0 10h4" stroke="currentColor" />
  </svg>
);

/**
 * Delete Left (trim start to playhead) Icon — X on removed left side, playhead blade, kept clip rect on right.
 */
export const ToolbarDeleteLeftIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* removed side X */}
    <path d="M3 9l5 5M8 9l-5 5" stroke="currentColor" />
    {/* playhead */}
    <path d="M12 3v18" stroke="currentColor" />
    {/* kept clip */}
    <rect x="16" y="8" width="5" height="8" rx="1.5" stroke="currentColor" />
  </svg>
);

/**
 * Delete Right (trim end to playhead) Icon — kept clip rect on left, playhead blade, X on removed right side.
 */
export const ToolbarDeleteRightIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* kept clip */}
    <rect x="3" y="8" width="5" height="8" rx="1.5" stroke="currentColor" />
    {/* playhead */}
    <path d="M12 3v18" stroke="currentColor" />
    {/* removed side X */}
    <path d="M16 9l5 5M21 9l-5 5" stroke="currentColor" />
  </svg>
);

/**
 * Split Icon — clip opened at blade line.
 */
export const ToolbarSplitIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M8 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3" stroke="currentColor" />
    <path d="M16 7h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-3" stroke="currentColor" />
    {/* blade */}
    <path d="M12 3v18" stroke="currentColor" />
  </svg>
);

/**
 * Delete (ripple delete) Icon — trash can lines.
 */
export const ToolbarDeleteIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M4 6h16M9 6V4h6v2" stroke="currentColor" />
    <path
      d="M6 6l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13"
      stroke="currentColor"
    />
    {/* internal lines */}
    <path d="M10 10v6M14 10v6" stroke="currentColor" />
  </svg>
);

/**
 * Duplicate Icon — stacked copy cards rect.
 */
export const ToolbarDuplicateIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* original behind */}
    <path
      d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"
      stroke="currentColor"
    />
    {/* copy */}
    <rect x="8" y="8" width="13" height="13" rx="2" stroke="currentColor" />
  </svg>
);

/**
 * Close Gap Icon — two clip edges with inward-pointing chevrons.
 */
export const ToolbarCloseGapIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* clip edges */}
    <path d="M3 8v8" stroke="currentColor" />
    <path d="M21 8v8" stroke="currentColor" />
    {/* pull together chevrons */}
    <path d="M7 9l3 3-3 3M17 9l-3 3 3 3" stroke="currentColor" />
  </svg>
);

/**
 * Zoom In Icon — magnifier.
 */
export const ToolbarZoomInIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <circle cx="10" cy="10" r="6" stroke="currentColor" />
    <path d="M14.5 14.5L20 20" stroke="currentColor" />
    {/* plus */}
    <path d="M10 7v6M7 10h6" stroke="currentColor" />
  </svg>
);

/**
 * Zoom Out Icon — magnifier.
 */
export const ToolbarZoomOutIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <circle cx="10" cy="10" r="6" stroke="currentColor" />
    <path d="M14.5 14.5L20 20" stroke="currentColor" />
    {/* minus */}
    <path d="M7 10h6" stroke="currentColor" />
  </svg>
);

/**
 * Ripple On Icon — two clips arrow (ripple active).
 */
export const ToolbarRippleOnIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="3" y="3" width="6" height="5" rx="1.5" stroke="currentColor" />
    <rect x="13" y="3" width="8" height="5" rx="1.5" stroke="currentColor" />
    {/* shift arrow */}
    <path d="M3 16h15M14 12l4 4-4 4" stroke="currentColor" />
  </svg>
);

/**
 * Ripple Off Icon — two clips with muted arrow and strikethrough (ripple inactive).
 */
export const ToolbarRippleOffIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="3" y="3" width="6" height="5" rx="1.5" stroke="currentColor" />
    <rect x="13" y="3" width="8" height="5" rx="1.5" stroke="currentColor" />
    <path d="M3 16h15M14 12l4 4-4 4" stroke="currentColor" />
    {/* strikethrough */}
    <path d="M4 20L20 4" stroke="currentColor" />
  </svg>
);

/**
 * Snap On Icon — magnet bands (snap active).
 */
export const ToolbarSnapOnIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path
      d="M3 4h6v7a3 3 0 0 0 6 0V4h6v7a9 9 0 0 1-18 0z"
      stroke="currentColor"
    />
    {/* pole bands */}
    <path d="M3 8h6M15 8h6" stroke="currentColor" />
  </svg>
);

/**
 * Snap Off Icon — magnet strikethrough (snap inactive).
 */
export const ToolbarSnapOffIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path
      d="M3 4h6v7a3 3 0 0 0 6 0V4h6v7a9 9 0 0 1-18 0z"
      stroke="currentColor"
    />
    {/* strikethrough */}
    <path d="M4 4l16 16" stroke="currentColor" />
  </svg>
);

/**
 * Record Voiceover Icon — microphone recording dot.
 */
export const ToolbarRecordVoiceoverIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <rect x="7" y="3" width="6" height="11" rx="3" stroke="currentColor" />
    <path d="M3 11a7 7 0 0 0 14 0" stroke="currentColor" />
    <path d="M10 18v3" stroke="currentColor" />
    {/* recording dot */}
    <circle cx="18" cy="6" r="2" stroke="currentColor" fill="currentColor" />
  </svg>
);

// ─── Custom Clypra Icons ──────────────────────────────────────────────────────
// Sourced from public/icons/. All paths use currentColor — no tinting on tab icons.

/**
 * Assets Tab Icon — dual stacked video frames with an play mark.
 * Replaces the Media/Assets sidebar tab icon.
 */
export const AssetsTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* front frame */}
    <rect x="3" y="7" width="14" height="12" rx="2" stroke="currentColor" />
    {/* rear frame — only the visible top-right edge */}
    <path
      d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2"
      stroke="currentColor"
    />
    {/* play mark */}
    <path
      d="M9 10.5v5l4-2.5z"
      stroke="currentColor"
      fill="currentColor"
      strokeWidth="1.5"
    />
  </svg>
);

/**
 * Audio Tab Icon — five-bar waveform with an center bar.
 * Replaces the Audio sidebar tab icon.
 */
export const AudioTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M4 9v6" stroke="currentColor" />
    <path d="M8 5v14" stroke="currentColor" />
    {/* tallest bar */}
    <path d="M12 4v16" stroke="currentColor" />
    <path d="M16 7v10" stroke="currentColor" />
    <path d="M20 10v4" stroke="currentColor" />
  </svg>
);

/**
 * Text Tab Icon — T letterform with a crossbar, stem, and foot.
 * Replaces the Text sidebar tab icon.
 */
export const TextTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* top crossbar with dropped ends */}
    <path d="M5 7V5h14v2" stroke="currentColor" />
    {/* stem */}
    <path d="M12 5v14" stroke="currentColor" />
    {/* foot */}
    <path d="M9 19h6" stroke="currentColor" />
  </svg>
);

/**
 * Split At Playhead Icon — playhead cap + blade + two clip halves separated at the cut.
 * Replaces the ScissorsLineDashed split-at-playhead toolbar button.
 */
export const SplitAtPlayheadIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {/* left clip */}
    <rect x="2" y="7" width="7" height="10" rx="1.5" />
    {/* right clip */}
    <rect x="15" y="7" width="7" height="10" rx="1.5" />
    {/* playhead blade */}
    <path d="M12 3v18" />
  </svg>
);

/**
 * Clips Tab Icon — video frame with reaction face and mouth (from public/clips.svg).
 */
export const ClipsTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* video frame */}
    <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" />
    {/* eyes */}
    <path d="M9 8h.01M15 8h.01" stroke="currentColor" />
    {/* laughing mouth */}
    <path d="M8.5 12.5h7a3.5 3.5 0 0 1-7 0z" stroke="currentColor" />
  </svg>
);

/**
 * Captions Tab Icon — video frame with subtitle text lines (lines).
 */
export const CaptionsTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* video frame */}
    <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" />
    {/* subtitle lines */}
    <path d="M7 12h10M9 16h6" stroke="currentColor" />
  </svg>
);

/**
 * Transitions Tab Icon — two opposing play triangles (from→to clip).
 */
export const TransitionsTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* from clip */}
    <path d="M3 6l9 6-9 6z" stroke="currentColor" />
    {/* to clip */}
    <path d="M21 6l-9 6 9 6z" stroke="currentColor" />
  </svg>
);

/**
 * Filters Tab Icon — two overlapping colour discs.
 */
export const FiltersTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* two overlapping colour discs */}
    <circle cx="9" cy="12" r="6" stroke="currentColor" />
    <circle cx="15" cy="12" r="6" stroke="currentColor" />
  </svg>
);

/**
 * Effects Tab Icon — sparkle with small side sparkles.
 */
export const EffectsTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* sparkle */}
    <path
      d="M9 6l1.5 4.5L15 12l-4.5 1.5L9 18l-1.5-4.5L3 12l4.5-1.5z"
      stroke="currentColor"
    />
    {/* small sparkles */}
    <path d="M18 3v4M16 5h4M18 15v4M16 17h4" stroke="currentColor" />
  </svg>
);

/**
 * Stickers Tab Icon — sticker sheet with a peeled corner and a smiley face.
 */
export const StickersTabIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* sticker with a peeled corner */}
    <path
      d="M21 12V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7"
      stroke="currentColor"
    />
    {/* peeled flap */}
    <path d="M12 21v-6a3 3 0 0 1 3-3h6z" stroke="currentColor" />
    {/* face */}
    <path d="M7 8h.01M11 8h.01" stroke="currentColor" />
    <path d="M7 12a2.5 2.5 0 0 0 4 0" stroke="currentColor" />
  </svg>
);

/**
 * Select All Icon — selection marquee with two content lines inside.
 * Custom Clypra icon for select all commands.
 */
export const SelectAllIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M3 8V6a2 2 0 0 1 2-2h3M16 4h3a2 2 0 0 1 2 2v2M3 16v2a2 2 0 0 0 2 2h3M21 16v2a2 2 0 0 1-2 2h-3" />
    <path d="M7 10h7M10 14h7" />
  </svg>
);
/**
 * Rename Icon — pencil writing a name with a baseline.
 * Custom Clypra icon for rename actions.
 */
export const RenameIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M5 17v-3L14 5l3 3-9 9zM11 8l3 3" />
    <path d="M4 21h16" />
  </svg>
);
/**
 * Deselect All Icon — selection marquee.
 * Custom Clypra icon for the deselect all command.
 */
export const DeselectAllIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* selection marquee */}
    <path d="M3 8V6a2 2 0 0 1 2-2h3M16 4h3a2 2 0 0 1 2 2v2M3 16v2a2 2 0 0 0 2 2h3M21 16v2a2 2 0 0 1-2 2h-3" />
    {/* X */}
    <path d="M10 10l4 4M14 10l-4 4" />
  </svg>
);

/**
 * Duplicate Icon — stacked copy cards.
 * Custom Clypra icon for the duplicate clip command.
 */
export const DuplicateIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* original, behind */}
    <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
    {/* copy in front */}
    <rect x="8" y="8" width="13" height="13" rx="2" />
    {/* plus */}
    <path d="M14.5 12.5v4M12.5 14.5h4" />
  </svg>
);

/**
 * Cut Icon — scissors with crossing blades and finger loops.
 * Custom Clypra icon for the clipboard cut action and effect detach.
 */
export const CutIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* finger loops */}
    <circle cx="7" cy="18" r="3" />
    <circle cx="17" cy="18" r="3" />
    {/* crossing blades */}
    <path d="M9 15.5L16 4M15 15.5L8 4" />
  </svg>
);

/**
 * Clipboard Paste Icon — clipboard.
 * Custom Clypra icon replacing the Lucide ClipboardPaste in context menus.
 */
export const ClipboardPasteIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    {/* board, open at the top for the clip */}
    <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
    {/* clip */}
    <rect x="9" y="3" width="6" height="4" rx="1.5" />
    {/* drop-in arrow */}
    <path d="M12 11v6M9.5 14.5l2.5 2.5 2.5-2.5" />
  </svg>
);

/**
 * Spinner Icon — radial sun-ray lines that animate with CSS spin.
 * Use with `className="animate-spin"` for a loading state.
 */
export const SpinnerIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M0 0h24v24H0z" fill="none" />
    <path
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      d="M1.78 12h3.96m12.4 0h4.08M12 22.3v-3.81M11.95 5.6V1.75M17 6.95l2.72-2.72M4.2 19.76l2.72-2.73M6.9 6.95L4.2 4.23m15.52 15.53l-2.73-2.73"
    />
  </svg>
);

// ─── Launch Sidebar Icons ────────────────────────────────────────────────────

/**
 * Launch sidebar — New Project (plus cross).
 */
export const LaunchPlusIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/**
 * Launch sidebar — Import Media (tray with down-arrow).
 */
export const LaunchImportMediaIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    <path d="M12 3v11M8.5 10.5L12 14l3.5-3.5" />
  </svg>
);

/**
 * Launch sidebar — Open Project File (document with folded corner and lines).
 */
export const LaunchOpenProjectIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
    <path d="M9 13h5M11 17h4" />
  </svg>
);

/**
 * Launch sidebar — Templates (grid with dividers).
 */
export const LaunchTemplatesIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M12 10v10" />
  </svg>
);

/**
 * Launch sidebar — Record Screen & Camera (monitor with recording dot).
 */
export const LaunchRecordScreenIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="3" width="18" height="13" rx="2" />
    <path d="M12 16v4M8 20h8" />
    <path d="M7 8h.01" />
    <circle cx="15" cy="10" r="2" />
  </svg>
);

/**
 * Launch sidebar — Camera Booth (camera with lens circle).
 */
export const LaunchCameraBoothIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M5 7h3l1.5-3h5L16 7h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z" />
    <circle cx="12" cy="14" r="3" />
  </svg>
);

/**
 * Launch sidebar — Phone Transfer (phone with left-pointing arrow).
 */
export const LaunchPhoneTransferIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="13" y="3" width="8" height="18" rx="2" />
    <path d="M17 17h.01" />
    <path d="M11 12H3M6 9l-3 3 3 3" />
  </svg>
);

/**
 * Launch sidebar — Account toggle (chevrons up-down).
 */
export const LaunchChevronsUpDownIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
  </svg>
);

// ─── General App Icons ───────────────────────────────────────────────────────

/**
 * Help / question mark (circle with question mark).
 */
export const HelpIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 0 1 5 0c0 1.5-2.5 2-2.5 3.5" />
    <path d="M12 17h.01" />
  </svg>
);

/**
 * More / overflow (three horizontal dots).
 */
export const MoreIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0" />
  </svg>
);

/**
 * Recent / clock (circle with clock hands).
 */
export const RecentIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v4l3 2" />
  </svg>
);

/**
 * Reveal in Finder / Explorer (folder with arrow).
 */
export const RevealFolderIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M11 15l3-3M11 12h3v3" />
  </svg>
);

/**
 * Dark theme (crescent moon).
 */
export const ThemeDarkIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M10 4a8 8 0 1 0 10 10 7.5 7.5 0 0 1-10-10z" />
  </svg>
);

/**
 * Light theme (sun with rays).
 */
export const ThemeLightIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="12" cy="12" r="4" />
    <path d="M12 4h.01M12 20h.01M4 12h.01M20 12h.01M6.34 6.34h.01M17.66 6.34h.01M6.34 17.66h.01M17.66 17.66h.01" />
  </svg>
);

/**
 * View grid (four equal squares).
 */
export const ViewGridIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </svg>
);

/**
 * View list (rows with leading dots).
 */
export const ViewListIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M9 6h12M9 12h12M9 18h12" />
    <path d="M4 6h.01M4 12h.01M4 18h.01" />
  </svg>
);

/**
 * Custom size / free-form canvas (rect with corner handles).
 */
export const CustomSizeIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="5" y="6" width="14" height="12" />
    <path d="M3.5 6a1.5 1.5 0 1 0 3.0 0 1.5 1.5 0 1 0-3.0 0M17.5 6a1.5 1.5 0 1 0 3.0 0 1.5 1.5 0 1 0-3.0 0M3.5 18a1.5 1.5 0 1 0 3.0 0 1.5 1.5 0 1 0-3.0 0M17.5 18a1.5 1.5 0 1 0 3.0 0 1.5 1.5 0 1 0-3.0 0" />
  </svg>
);

/**
 * Aspect ratio — square (1:1).
 */
export const RatioSquareIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="5" y="5" width="14" height="14" rx="2" />
  </svg>
);

/**
 * Aspect ratio — widescreen (16:9).
 */
export const RatioWidescreenIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="7" width="18" height="10" rx="2" />
  </svg>
);

/**
 * Aspect ratio — vertical (9:16).
 */
export const RatioVerticalIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="7" y="3" width="10" height="18" rx="2" />
  </svg>
);

/**
 * Aspect ratio — ultrawide (21:9).
 */
export const RatioUltrawideIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="8" width="18" height="8" rx="2" />
  </svg>
);

// ─── Additional App Icons ────────────────────────────────────────────────────

/**
 * Account / user avatar (person silhouette).
 */
export const AccountIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="12" cy="8" r="3" />
    <path d="M4 21a8 6 0 0 1 16 0" />
  </svg>
);

/**
 * Chevron down (single downward chevron).
 */
export const ChevronDownIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/**
 * Chevron up (single upward chevron).
 */
export const ChevronUpIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M18 15l-6-6-6 6" />
  </svg>
);

/**
 * Export (tray with up-arrow).
 */
export const ExportIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    <path d="M12 15V4M8.5 7.5L12 4l3.5 3.5" />
  </svg>
);

/**
 * Home (house outline with door).
 */
export const HomeIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M3 11l9-8 9 8" />
    <path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" />
    <path d="M10 21v-5a2 2 0 0 1 4 0v5" />
  </svg>
);

/**
 * Layouts (panel layout with sub-divisions).
 */
export const LayoutsIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16M9 14h12" />
  </svg>
);

/**
 * Panel left (sidebar panel on the left).
 * Pass `filled` to fill the inner panel rect (collapsed state).
 */
export const PanelLeftIcon: React.FC<IconProps & { filled?: boolean }> = ({
  size = "1em",
  className,
  filled,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
    {filled && (
      <rect
        x="3"
        y="4"
        width="6"
        height="16"
        rx="2"
        fill="currentColor"
        stroke="none"
      />
    )}
  </svg>
);

/**
 * Panel right (sidebar panel on the right).
 * Pass `filled` to fill the inner panel rect (collapsed state).
 */
export const PanelRightIcon: React.FC<IconProps & { filled?: boolean }> = ({
  size = "1em",
  className,
  filled,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M15 4v16" />
    {filled && (
      <rect
        x="15"
        y="4"
        width="6"
        height="16"
        rx="2"
        fill="currentColor"
        stroke="none"
      />
    )}
  </svg>
);

/**
 * Keyboard shortcuts (keyboard with highlight bar).
 */
export const ShortcutsIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M7 10h.01M11 10h.01M15 10h.01" />
    <path d="M8 14h8" />
  </svg>
);

// ─── Track Type Icons ─────────────────────────────────────────────────────────

export const TrackVideoIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="6" width="12" height="12" rx="2" />
    <path d="M15 10.5l6-3v9l-6-3z" />
  </svg>
);

export const TrackAudioIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M6 10v4M18 9v6" />
    <path d="M12 6v12" />
  </svg>
);

export const TrackTextIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M5 7V5h14v2" />
    <path d="M12 5v14" />
  </svg>
);

export const TrackImageIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M16 9h.01" />
    <path d="M7 16l3-3 3 3 2-2 2 2" />
  </svg>
);

export const TrackCaptionIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 10h10M9 14h6" />
  </svg>
);

export const TrackEffectsIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M9 7l1.5 4.5L15 13l-4.5 1.5L9 19l-1.5-4.5L3 13l4.5-1.5z" />
    <path d="M18 3v5M15.5 5.5h5" />
  </svg>
);

export const TrackFiltersIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="9" cy="12" r="6" />
    <circle cx="15" cy="12" r="6" />
  </svg>
);

export const TrackStickerIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M9 10h.01M15 10h.01" />
    <path d="M8.5 14.5a4 4 0 0 0 7 0" />
  </svg>
);

// ─── Keyboard Modifier Key Icons ──────────────────────────────────────────────

export const KeyCmdIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M9 9V6a3 3 0 1 0-3 3h3M15 9V6a3 3 0 1 1 3 3h-3M9 15v3a3 3 0 1 1-3-3h3M15 15v3a3 3 0 1 0 3-3h-3" />
    <path d="M9 9h6v6H9z" />
  </svg>
);

export const KeyCtrlIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M6 15l6-6 6 6" />
  </svg>
);

export const KeyOptionIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M4 6h5l6 12h5" />
    <path d="M14 6h6" />
  </svg>
);

export const KeyShiftIcon: React.FC<IconProps> = ({
  size = "1em",
  className,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <path d="M12 4l8 9h-4.5v6h-7v-6H4z" />
  </svg>
);
