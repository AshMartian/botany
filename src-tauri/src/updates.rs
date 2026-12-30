use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use tauri::{AppHandle, State};
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
pub struct InstallState {
  busy: AtomicBool,
  installed: Mutex<Option<String>>,
}

#[derive(serde::Serialize)]
pub struct UpdateInfo {
  version: String,
  installed: bool,
}

#[tauri::command]
pub async fn native_update_check(app: AppHandle, state: State<'_, InstallState>) -> Result<Option<UpdateInfo>, String> {
  if let Some(version) = state.installed.lock().map_err(|_| "Update state unavailable")?.clone() {
    return Ok(Some(UpdateInfo { version, installed: true }));
  }
  let updater = app.updater_builder().timeout(std::time::Duration::from_secs(10)).build().map_err(|e| e.to_string())?;
  let update = updater.check().await.map_err(|e| e.to_string())?;
  Ok(update.map(|update| UpdateInfo { version: update.version, installed: false }))
}

#[tauri::command]
pub async fn native_update_install(app: AppHandle, state: State<'_, InstallState>, version: String) -> Result<(), String> {
  if state.installed.lock().map_err(|_| "Update state unavailable")?.as_deref() == Some(&version) { return Ok(()); }
  if state.busy.swap(true, Ordering::SeqCst) { return Err("An update is already being installed".into()); }
  let result = async {
    let updater = app.updater_builder().timeout(std::time::Duration::from_secs(900)).build().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?.ok_or("Update is no longer available")?;
    if update.version != version { return Err("The available update changed; check again".into()); }
    // The official updater verifies the signature before replacing the AppImage.
    // Restart remains a separate command, after the frontend's durable checkpoint.
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    *state.installed.lock().map_err(|_| "Update state unavailable")? = Some(version);
    Ok(())
  }.await;
  state.busy.store(false, Ordering::SeqCst);
  result
}

#[tauri::command]
pub fn native_update_restart(app: AppHandle, state: State<'_, InstallState>) -> Result<(), String> {
  if state.installed.lock().map_err(|_| "Update state unavailable")?.is_none() {
    return Err("No verified update has been installed".into());
  }
  app.restart();
}
