//! The app was "SoT Launcher" (identifier gg.sotlauncher) until 0.1.27 and
//! is "SoT Companion" (sk.sot.companion) since. The identifier names the
//! settings folder and the keychain entry, so the first start under the new
//! name brings the old ones over - nobody has to set the game folder or
//! sign in again. The old copies stay where they were (nothing is deleted).
//! The addon state file in Interface/AddOns is renamed by sync.rs, the old
//! sot-launcher:// link is still accepted (lib.rs), and the site still
//! answers the old app at /api/launcher.

use std::fs;
use std::path::Path;
use tauri::{AppHandle, Manager};

/// The identifier before the rename: the old settings folder's name and
/// keychain service.
pub const OLD_IDENTIFIER: &str = "gg.sotlauncher";

/// Copies the old settings folder (settings.json, upload queues, logs) into
/// the new one, once: only while the new one has no settings.json yet.
pub fn copy_old_settings(app: &AppHandle) {
    let Ok(new_dir) = app.path().app_config_dir() else { return };
    if new_dir.join("settings.json").exists() {
        return;
    }
    let Some(old_dir) = new_dir.parent().map(|parent| parent.join(OLD_IDENTIFIER)) else { return };
    if !old_dir.join("settings.json").exists() {
        return;
    }

    match copy_dir(&old_dir, &new_dir) {
        Ok(()) => crate::debug_log::info(app, "old_name", &format!("settings copied from {}", old_dir.display())),
        Err(e) => crate::debug_log::error(app, "old_name", &format!("could not copy settings from {}: {e}", old_dir.display())),
    }
}

/// Every file and folder under `from` into `to`, without replacing what's
/// already there.
fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if !target.exists() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
