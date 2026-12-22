use super::config::configure_surface;
use super::runtime::NativeSurfaceRuntime;
use crate::diagnostics;
use crate::native_core::{NativeGpuRuntimeStatus, NativeSurfaceGeometry, NativeSurfaceProbe};
use crate::wgpu_compositor::GpuContext;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, Window};

/// Returns the last-known native GPU runtime status.
#[tauri::command]
pub fn get_native_gpu_status(app: AppHandle) -> Result<NativeGpuRuntimeStatus, String> {
    let status = app
        .try_state::<Arc<Mutex<NativeGpuRuntimeStatus>>>()
        .ok_or_else(|| "Native GPU runtime status is not initialized".to_string())?;

    status
        .lock()
        .map(|status| status.clone())
        .map_err(|_| "Native GPU runtime status lock is poisoned".to_string())
}

/// Phase 0.5 surface setup: create/configure and retain the real native
/// surface on the UI main thread, but do not present into the editor window.
/// This validates handles, adapter compatibility, physical sizing, and
/// swapchain policy before the native surface owns the preview.
#[tauri::command]
pub async fn probe_native_surface(
    app: tauri::AppHandle,
    window: Window,
    geometry: NativeSurfaceGeometry,
) -> Result<NativeSurfaceProbe, String> {
    geometry.validate()?;
    let gpu = app
        .try_state::<Arc<GpuContext>>()
        .ok_or_else(|| "Native GPU context is not initialized".to_string())?
        .inner()
        .clone();
    let runtime = app
        .try_state::<Arc<Mutex<NativeSurfaceRuntime>>>()
        .ok_or_else(|| "Native surface runtime is not initialized".to_string())?
        .inner()
        .clone();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let surface_window = window.clone();
    let surface_app = app.clone();
    window
        .run_on_main_thread(move || {
            let result = configure_surface(surface_app, surface_window, gpu, geometry, runtime);
            let _ = sender.send(result);
        })
        .map_err(|error| format!("Unable to schedule native surface probe: {error}"))?;

    let result = receiver
        .await
        .map_err(|_| "Native surface probe was cancelled".to_string())?;
    if result.is_ok() {
        if let Some(lifecycle) =
            app.try_state::<Arc<crate::commands::native_preview::NativePreviewLifecycle>>()
        {
            lifecycle.rearm();
        }
    }
    if let Err(error) = &result {
        diagnostics::error("native-surface", "probe-failed", error.clone());
    }
    result
}

/// Reconfigure the retained native surface after a DPI or viewport resize.
/// The operation is serialized onto Tauri's UI thread because native window
/// handles and swapchain configuration are platform-owned resources.
#[tauri::command]
pub async fn resize_native_surface(
    app: tauri::AppHandle,
    window: Window,
    geometry: NativeSurfaceGeometry,
) -> Result<NativeSurfaceProbe, String> {
    geometry.validate()?;
    let gpu = app
        .try_state::<Arc<GpuContext>>()
        .ok_or_else(|| "Native GPU context is not initialized".to_string())?
        .inner()
        .clone();
    let runtime = app
        .try_state::<Arc<Mutex<NativeSurfaceRuntime>>>()
        .ok_or_else(|| "Native surface runtime is not initialized".to_string())?
        .inner()
        .clone();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let surface_window = window.clone();
    let surface_app = app.clone();
    window
        .run_on_main_thread(move || {
            let result = configure_surface(surface_app, surface_window, gpu, geometry, runtime);
            let _ = sender.send(result);
        })
        .map_err(|error| format!("Unable to schedule native surface resize: {error}"))?;

    let result = receiver
        .await
        .map_err(|_| "Native surface resize was cancelled".to_string())?;
    if let Err(error) = &result {
        diagnostics::error("native-surface", "resize-failed", error.clone());
    }
    result
}

/// Reset the retained preview surface without dropping wgpu resources from a
/// Tokio worker. Resources are detached under the runtime mutex, then both the
/// Surface and its native window are destroyed on the Tauri UI thread.
pub(crate) async fn reset_native_surface_on_ui_thread(app: tauri::AppHandle) -> Result<(), String> {
    let runtime = app
        .try_state::<Arc<Mutex<NativeSurfaceRuntime>>>()
        .ok_or_else(|| "Native surface runtime is not initialized".to_string())?
        .inner()
        .clone();
    let (surface, surface_window) = runtime
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take_for_ui_reset();
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window is not initialized".to_string())?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            drop(surface);
            if let Some(surface_window) = surface_window {
                let _ = surface_window.hide();
                let _ = surface_window.close();
            }
            let _ = sender.send(());
        })
        .map_err(|error| format!("Unable to schedule native surface reset: {error}"))?;
    receiver
        .await
        .map_err(|_| "Native surface reset was cancelled".to_string())
}

/// Hide the child surface while the native compositor owns the preview.
/// This is a state transition, not destruction: the configured surface and
/// swapchain remain available for the next native playback frame.
#[tauri::command]
pub fn hide_native_surface(app: AppHandle) -> Result<(), String> {
    let runtime = app
        .try_state::<Arc<Mutex<NativeSurfaceRuntime>>>()
        .ok_or_else(|| "Native surface runtime is not initialized".to_string())?;
    let result = runtime
        .lock()
        .unwrap_or_else(|poisoned| {
            let mut state = poisoned.into_inner();
            state.handle_poison_recovery("hide_native_surface");
            state
        })
        .hide_surface();
    result
}

/// Return the last successfully configured native surface. Keeping this
/// separate from the GPU status lets callers distinguish device availability
/// from window-surface readiness.
#[tauri::command]
pub fn get_native_surface_status(app: AppHandle) -> Result<Option<NativeSurfaceProbe>, String> {
    let runtime = app
        .try_state::<Arc<Mutex<NativeSurfaceRuntime>>>()
        .ok_or_else(|| "Native surface runtime is not initialized".to_string())?;
    let probe = runtime
        .lock()
        .unwrap_or_else(|poisoned| {
            let mut state = poisoned.into_inner();
            state.handle_poison_recovery("get_native_surface_status");
            state
        })
        .probe();
    Ok(probe)
}
