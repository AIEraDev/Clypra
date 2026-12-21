/** Browser-safe platform check used to reserve macOS traffic-light space. */
export function isMacOSPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|Macintosh/i.test(
    `${navigator.platform} ${navigator.userAgent}`,
  );
}

/** Browser-safe platform check for Windows WebView2/native-surface routing. */
export function isWindowsPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Win32|Windows/i.test(`${navigator.platform} ${navigator.userAgent}`);
}

/** Browser-safe platform check for Linux WebKitGTK routing. */
export function isLinuxPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Linux|X11/i.test(`${navigator.platform} ${navigator.userAgent}`) && !/Android/i.test(navigator.userAgent);
}
