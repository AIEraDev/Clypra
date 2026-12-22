use crate::native_core::NativeSurfaceProbe;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::Window;

/// Owns the native surface for the lifetime of the preview session. The
/// surface must not be created, configured, and immediately dropped: doing so
/// only probes the platform and cannot support presentation or recovery.
pub struct NativeSurfaceRuntime {
    pub(super) surface: Option<wgpu::Surface<'static>>,
    pub(super) surface_window: Option<Window>,
    pub(super) parent_window: Option<Window>,
    pub(super) probe: Option<NativeSurfaceProbe>,
    pub(super) configuration: Option<wgpu::SurfaceConfiguration>,
    pub(super) configured_format: Option<wgpu::TextureFormat>,
    pub(super) output_in_flight: AtomicBool,
    pub(super) last_presentation_sequence: u64,
    pub(super) runtime_epoch: u64,
    pub(super) is_shown: AtomicBool,
    /// Authoritative visibility gate: when false (set by `hide_surface()`),
    /// background render loops cannot pop the native child window over the
    /// WebView canvas until playback or an explicit direct presentation
    /// re-authorizes it via `set_presentation_allowed(true)`.
    pub(super) presentation_allowed: AtomicBool,
    /// Monotonic counter guarding fire-and-forget `run_on_main_thread` show/hide
    /// closures so out-of-order main-thread execution cannot resurrect a hidden
    /// surface or hide a newly shown surface.
    pub(super) visibility_epoch: Arc<AtomicU64>,
    pub(super) consecutive_recovery_failures: u32,
    pub(super) device_lost: bool,
}

/// Snapshot of native surface lifecycle state attached to a failed
/// presentation demand. A probe describes the last configured surface, while
/// these fields explain whether that surface still exists and belongs to the
/// current runtime epoch.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativeSurfaceDiagnosticState {
    pub(crate) runtime_epoch: u64,
    pub(crate) configured: bool,
    pub(crate) has_surface: bool,
    pub(crate) has_surface_window: bool,
    pub(crate) shown: bool,
    pub(crate) format: Option<String>,
    pub(crate) probe_status: Option<String>,
}

impl NativeSurfaceRuntime {
    pub fn new() -> Self {
        Self {
            surface: None,
            surface_window: None,
            parent_window: None,
            probe: None,
            configuration: None,
            configured_format: None,
            output_in_flight: AtomicBool::new(false),
            last_presentation_sequence: 0,
            runtime_epoch: 0,
            is_shown: AtomicBool::new(false),
            presentation_allowed: AtomicBool::new(true),
            visibility_epoch: Arc::new(AtomicU64::new(0)),
            consecutive_recovery_failures: 0,
            device_lost: false,
        }
    }

    pub(crate) fn probe(&self) -> Option<NativeSurfaceProbe> {
        self.probe.clone()
    }

    pub(crate) fn acquire_current_texture(
        &mut self,
        device: &wgpu::Device,
    ) -> Result<wgpu::SurfaceTexture, String> {
        let surface = self
            .surface
            .as_ref()
            .ok_or_else(|| "Native surface has not been configured".to_string())?;

        match surface.get_current_texture() {
            Ok(texture) => {
                self.consecutive_recovery_failures = 0;
                self.device_lost = false;
                self.output_in_flight.store(true, Ordering::Release);
                Ok(texture)
            }
            Err(
                wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated | wgpu::SurfaceError::Other,
            ) => {
                let configuration = self
                    .configuration
                    .as_ref()
                    .ok_or_else(|| "Native surface has no recovery configuration".to_string())?
                    .clone();
                surface.configure(device, &configuration);
                match surface.get_current_texture() {
                    Ok(texture) => {
                        self.consecutive_recovery_failures = 0;
                        self.device_lost = false;
                        self.output_in_flight.store(true, Ordering::Release);
                        Ok(texture)
                    }
                    Err(error) => {
                        self.consecutive_recovery_failures =
                            self.consecutive_recovery_failures.saturating_add(1);
                        if self.consecutive_recovery_failures >= 2 {
                            self.device_lost = true;
                            #[cfg(any(debug_assertions, feature = "devlog"))]
                            crate::diagnostics::dev_log::push_json(
                                crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                                crate::diagnostics::dev_log_categories::DevLogLevel::Warn,
                                "gpu.surface_device_lost",
                                serde_json::json!({
                                    "error": format!("{error}"),
                                    "consecutiveFailures": self.consecutive_recovery_failures,
                                }),
                            );
                            Err(format!(
                                "DEVICE_LOST: Native surface recovery failed repeatedly ({error})"
                            ))
                        } else {
                            Err(format!("Native surface recovery failed: {error}"))
                        }
                    }
                }
            }
            Err(wgpu::SurfaceError::Timeout) => {
                Err("Native surface acquisition timed out".to_string())
            }
            Err(wgpu::SurfaceError::OutOfMemory) => {
                self.device_lost = true;
                #[cfg(any(debug_assertions, feature = "devlog"))]
                crate::diagnostics::dev_log::push_json(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Warn,
                    "gpu.surface_device_lost",
                    serde_json::json!({
                        "error": "OutOfMemory",
                        "consecutiveFailures": self.consecutive_recovery_failures.saturating_add(1),
                    }),
                );
                Err("DEVICE_LOST: Native surface ran out of memory".to_string())
            }
        }
    }

    pub(crate) fn configured_format(&self) -> Option<wgpu::TextureFormat> {
        self.configured_format
    }

    pub(crate) fn output_guard(&self) -> SurfaceOutputGuard<'_> {
        SurfaceOutputGuard {
            output_in_flight: &self.output_in_flight,
        }
    }

    pub(crate) fn accept_presentation(&mut self, sequence: u64) -> bool {
        if sequence < self.last_presentation_sequence {
            return false;
        }
        self.last_presentation_sequence = sequence;
        true
    }

    pub(crate) fn runtime_epoch(&self) -> u64 {
        self.runtime_epoch
    }

    pub(crate) fn diagnostic_state(&self) -> NativeSurfaceDiagnosticState {
        NativeSurfaceDiagnosticState {
            runtime_epoch: self.runtime_epoch,
            configured: self.configuration.is_some() && self.configured_format.is_some(),
            has_surface: self.surface.is_some(),
            has_surface_window: self.surface_window.is_some(),
            shown: self.is_shown.load(Ordering::Acquire),
            format: self
                .probe
                .as_ref()
                .map(|probe| probe.format.clone())
                .or_else(|| self.configured_format.map(|format| format!("{format:?}"))),
            probe_status: self
                .probe
                .as_ref()
                .map(|probe| format!("{:?}", probe.status)),
        }
    }

    #[cfg(test)]
    pub(crate) fn is_shown(&self) -> bool {
        self.is_shown.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub(crate) fn visibility_epoch(&self) -> u64 {
        self.visibility_epoch.load(Ordering::Acquire)
    }

    pub(crate) fn set_presentation_allowed(&self, allowed: bool) {
        self.presentation_allowed.store(allowed, Ordering::Release);
    }

    #[cfg(test)]
    pub(crate) fn is_presentation_allowed(&self) -> bool {
        self.presentation_allowed.load(Ordering::Acquire)
    }

    pub(crate) fn show_surface(&self) -> Result<(), String> {
        if !self.presentation_allowed.load(Ordering::Acquire) {
            #[cfg(any(debug_assertions, feature = "devlog"))]
            crate::diagnostics::dev_log::push_json(
                crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                crate::diagnostics::dev_log_categories::DevLogLevel::Warn,
                "native_surface.show_blocked_by_authority",
                serde_json::json!({
                    "visibilityEpoch": self.visibility_epoch.load(Ordering::Acquire),
                }),
            );
            return Err(
                "Native surface presentation is not authorized while canvas owns preview"
                    .to_string(),
            );
        }
        if self.is_shown.load(Ordering::Acquire) {
            return Ok(());
        }
        let surface_window = self
            .surface_window
            .as_ref()
            .ok_or_else(|| "Native preview surface window is not initialized".to_string())?;

        // ARCHITECTURE INVARIANT 16: All AppKit NSWindow operations and Win32 window
        // operations MUST execute on the main UI thread. This method is called from
        // Tokio render workers (native_preview, native_playback render loops). Dispatch
        // ALL window operations via run_on_main_thread. This is fire-and-forget
        // (non-blocking to the caller). `is_shown` is set optimistically after successful
        // dispatch to prevent duplicate dispatch on the next render frame.
        // If the closure fails (logged as warn), the next frame will not retry show —
        // a failed show indicates a window lifecycle problem that configure_surface should
        // resolve on the next session.
        let sw = surface_window.clone();
        let parent_window = self.parent_window.clone();
        let visibility_epoch = Arc::clone(&self.visibility_epoch);
        let expected_epoch = visibility_epoch.fetch_add(1, Ordering::AcqRel) + 1;

        #[cfg(target_os = "macos")]
        let parent_clone = parent_window.clone();

        surface_window
            .run_on_main_thread(move || {
                // Abort if a newer hide_surface(), show_surface(), or reset
                // superseded this queued main-thread task before it ran.
                if visibility_epoch.load(Ordering::Acquire) != expected_epoch {
                    return;
                }
                let parent_focused_before = parent_window
                    .as_ref()
                    .and_then(|window| window.is_focused().ok());
                #[cfg(any(debug_assertions, feature = "devlog"))]
                {
                    let surface_focused_before = sw.is_focused().ok();
                    crate::diagnostics::dev_log::push_json(
                        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                        "native_surface.show_started",
                        serde_json::json!({
                            "visibilityEpoch": expected_epoch,
                            "parentFocused": parent_focused_before,
                            "surfaceFocused": surface_focused_before,
                            "surfaceVisible": sw.is_visible().ok(),
                        }),
                    );
                }

                let mut show_ok = false;
                // Re-assert child-window stacking on every show to survive macOS
                // Spaces / full-screen transitions that can unparent the child.
                #[cfg(target_os = "macos")]
                unsafe {
                    if let Some(parent) = &parent_clone {
                        if let (Ok(ns_win), Ok(parent_ns_win)) =
                            (sw.ns_window(), parent.ns_window())
                        {
                            let _: () = objc2::msg_send![
                                parent_ns_win as *mut objc2::runtime::AnyObject,
                                addChildWindow: ns_win as *mut objc2::runtime::AnyObject,
                                ordered: 1isize // NSWindowAbove = 1
                            ];
                            let _: () = objc2::msg_send![
                                ns_win as *mut objc2::runtime::AnyObject,
                                setIgnoresMouseEvents: true
                            ];
                        }
                    }
                }

                if let Err(e) = sw.show() {
                    log::warn!("[NativeSurface] show_surface: window.show() failed: {e}");
                } else {
                    show_ok = true;
                    // On Windows, ensure the surface is at the top of its z-order tier
                    // after being revealed, in case DWM has reordered windows.
                    #[cfg(target_os = "windows")]
                    unsafe {
                        if let Ok(hwnd) = sw.hwnd() {
                            const HWND_TOP: *mut std::ffi::c_void =
                                std::ptr::null_mut::<std::ffi::c_void>();
                            const SWP_NOSIZE: u32 = 0x0001;
                            const SWP_NOMOVE: u32 = 0x0002;
                            const SWP_NOACTIVATE: u32 = 0x0010;
                            const SWP_FRAMECHANGED: u32 = 0x0020;
                            extern "system" {
                                fn SetWindowPos(
                                    hwnd: *mut std::ffi::c_void,
                                    hwnd_insert_after: *mut std::ffi::c_void,
                                    x: i32,
                                    y: i32,
                                    cx: i32,
                                    cy: i32,
                                    u_flags: u32,
                                ) -> i32;
                            }
                            SetWindowPos(
                                hwnd.0,
                                HWND_TOP,
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                            );
                        }
                    }
                }

                let surface_focused_after = sw.is_focused().ok();
                let parent_focus_restored = if show_ok
                    && parent_focused_before == Some(true)
                    && surface_focused_after == Some(true)
                {
                    parent_window
                        .as_ref()
                        .map(|parent| parent.set_focus().is_ok())
                } else {
                    None
                };

                #[cfg(any(debug_assertions, feature = "devlog"))]
                crate::diagnostics::dev_log::push_json(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                    "native_surface.show_completed",
                    serde_json::json!({
                        "ok": show_ok,
                        "parentFocusRestored": parent_focus_restored,
                        "parentFocused": parent_window
                            .as_ref()
                            .and_then(|window| window.is_focused().ok()),
                        "surfaceFocused": sw.is_focused().ok(),
                        "surfaceVisible": sw.is_visible().ok(),
                    }),
                );
                #[cfg(not(any(debug_assertions, feature = "devlog")))]
                let _ = parent_focus_restored;
            })
            .map_err(|error| format!("Unable to dispatch show_surface to main thread: {error}"))?;

        // Mark as shown optimistically after successful dispatch. The main-thread
        // closure is queued but not yet executed; the flag prevents duplicate
        // dispatch on the next render frame.
        self.is_shown.store(true, Ordering::Release);
        Ok(())
    }

    pub(crate) fn hide_surface(&self) -> Result<(), String> {
        // Set is_shown to false and advance visibility_epoch immediately (before
        // dispatch) so concurrent render frames see the surface as hidden AND any
        // earlier queued show_surface() closure on the main thread aborts safely.
        // window.hide() is dispatched to the main thread per Invariant 16.
        self.is_shown.store(false, Ordering::Release);
        self.presentation_allowed.store(false, Ordering::Release);
        let expected_epoch = self.visibility_epoch.fetch_add(1, Ordering::AcqRel) + 1;
        if let Some(window) = &self.surface_window {
            let w = window.clone();
            let visibility_epoch = Arc::clone(&self.visibility_epoch);
            #[cfg(target_os = "macos")]
            let parent_clone = self.parent_window.clone();
            // run_on_main_thread failure (e.g. event loop shut down) is non-fatal
            // for hide — the window will be destroyed with the session anyway.
            let _ = window.run_on_main_thread(move || {
                if visibility_epoch.load(Ordering::Acquire) != expected_epoch {
                    return;
                }
                #[cfg(target_os = "macos")]
                unsafe {
                    if let Some(parent) = &parent_clone {
                        if let (Ok(ns_win), Ok(parent_ns_win)) = (w.ns_window(), parent.ns_window())
                        {
                            let _: () = objc2::msg_send![
                                parent_ns_win as *mut objc2::runtime::AnyObject,
                                removeChildWindow: ns_win as *mut objc2::runtime::AnyObject
                            ];
                        }
                    }
                }
                let mut hide_ok = false;
                if let Err(e) = w.hide() {
                    log::warn!("[NativeSurface] hide_surface: window.hide() failed: {e}");
                } else {
                    hide_ok = true;
                }
                #[cfg(any(debug_assertions, feature = "devlog"))]
                crate::diagnostics::dev_log::push_json(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                    "native_surface.hide_completed",
                    serde_json::json!({
                        "ok": hide_ok,
                        "visibilityEpoch": expected_epoch,
                        "surfaceVisible": w.is_visible().ok(),
                    }),
                );
                let _ = hide_ok;
            });
        }
        Ok(())
    }

    pub(crate) fn handle_poison_recovery(&mut self, context: &'static str) {
        log::error!(
            "[NativeSurface] Mutex was poisoned! Recovering state safely in context: {}",
            context
        );
        crate::diagnostics::warning(
            "native_surface",
            "MUTEX_POISON_RECOVERED",
            format!(
                "Recovered from poisoned NativeSurfaceRuntime mutex in {}",
                context
            ),
        );
        // Increment runtime epoch so that any in-flight presentation requests from before the panic
        // are recognized as stale and discarded safely rather than committing half-finished work.
        self.runtime_epoch = self.runtime_epoch.wrapping_add(1);
    }

    #[cfg(test)]
    pub(crate) fn clear_for_test(&mut self) {
        self.output_in_flight.store(false, Ordering::Release);
        self.is_shown.store(false, Ordering::Release);
        self.presentation_allowed.store(true, Ordering::Release);
        self.visibility_epoch.fetch_add(1, Ordering::AcqRel);
        self.surface = None;
        self.surface_window = None;
        self.parent_window = None;
        self.probe = None;
        self.configuration = None;
        self.configured_format = None;
        self.last_presentation_sequence = 0;
        self.runtime_epoch = self.runtime_epoch.wrapping_add(1);
    }

    /// Detach native resources for destruction on the Tauri UI thread.
    pub(crate) fn take_for_ui_reset(&mut self) -> (Option<wgpu::Surface<'static>>, Option<Window>) {
        self.output_in_flight.store(false, Ordering::Release);
        self.is_shown.store(false, Ordering::Release);
        self.presentation_allowed.store(true, Ordering::Release);
        self.visibility_epoch.fetch_add(1, Ordering::AcqRel);
        let surface = self.surface.take();
        let surface_window = self.surface_window.take();
        self.parent_window = None;
        self.probe = None;
        self.configuration = None;
        self.configured_format = None;
        self.last_presentation_sequence = 0;
        self.runtime_epoch = self.runtime_epoch.wrapping_add(1);
        (surface, surface_window)
    }
}

pub(crate) struct SurfaceOutputGuard<'a> {
    output_in_flight: &'a AtomicBool,
}

impl Drop for SurfaceOutputGuard<'_> {
    fn drop(&mut self) {
        self.output_in_flight.store(false, Ordering::Release);
    }
}
