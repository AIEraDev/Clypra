/**
 * Local-only, privacy-scrubbed diagnostics snapshot builder for Clypra Desktop.
 * Zero network calls, zero automatic telemetry — users explicitly copy/save when reporting bugs.
 */

export interface DesktopDiagnosticsInput {
  appVersion: string;
  osLabel: string;
  presenterMode: string;
  projectCount: number;
  recentLogs?: string[];
  extraNotes?: string;
}

const PATH_REGEX = /(\/(?:Users|home|var|tmp|private|opt|Volumes)[^\s"'(),;:]*|[A-Za-z]:\\[^\s"'(),;:]+)/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const TOKEN_REGEX = /(bearer\s+|token["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{12,}/gi;

export function scrubDiagnosticsText(raw: string): string {
  return raw
    .replace(PATH_REGEX, "<path>")
    .replace(EMAIL_REGEX, "<email>")
    .replace(TOKEN_REGEX, "$1<redacted>");
}

export function buildDesktopDiagnosticsBundle(input: DesktopDiagnosticsInput): string {
  const lines = [
    "Clypra Desktop Diagnostics (local, redacted)",
    `Version: ${input.appVersion}`,
    `OS: ${scrubDiagnosticsText(input.osLabel)}`,
    `Presenter: ${scrubDiagnosticsText(input.presenterMode)}`,
    `Projects: ${input.projectCount}`,
  ];

  if (input.extraNotes?.trim()) {
    lines.push(`Notes: ${scrubDiagnosticsText(input.extraNotes.trim())}`);
  }

  const tailLogs = (input.recentLogs ?? []).slice(-200);
  if (tailLogs.length > 0) {
    lines.push("--- Recent Logs (redacted) ---");
    for (const line of tailLogs) {
      lines.push(scrubDiagnosticsText(line));
    }
  }

  return lines.join("\n");
}
