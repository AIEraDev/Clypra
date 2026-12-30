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

const FILE_URL_REGEX = /file:\/\/\/[^\s"'(),;:]+/gi;
const QUOTED_PATH_REGEX = /(["'])(?:\/(?:Users|home|root|var|tmp|private|opt|Volumes|Applications|Library)\/[^"'\n]+|[A-Za-z]:[\\/][^"'\n]+)\1/g;
const PATH_REGEX = /((?:\/(?:Users|home|root|var|tmp|private|opt|Volumes|Applications|Library)|~)\/[^\s"'(),;:]*|[A-Za-z]:[\\/][^\s"'(),;:]+)/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IPV4_REGEX = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const TOKEN_REGEX = /((?:bearer\s+)|(?:(?:api[_-]?key|token|secret|password|authorization|x-api-key|sig)["']?\s*[:=]\s*["']?))[A-Za-z0-9._~+/=-]{6,}/gi;

export function scrubDiagnosticsText(raw: string): string {
  return raw
    .replace(FILE_URL_REGEX, "file://<path>")
    .replace(QUOTED_PATH_REGEX, '$1<path>$1')
    .replace(PATH_REGEX, "<path>")
    .replace(EMAIL_REGEX, "<email>")
    .replace(TOKEN_REGEX, "$1<redacted>")
    .replace(IPV4_REGEX, "<ip>");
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
