mod commands;
mod config;
mod runtime;

#[cfg(test)]
mod tests;

pub use commands::{
    get_native_gpu_status, get_native_surface_status, hide_native_surface, probe_native_surface,
    resize_native_surface,
};
pub(crate) use commands::reset_native_surface_on_ui_thread;
pub(crate) use runtime::NativeSurfaceDiagnosticState;
pub use runtime::NativeSurfaceRuntime;
