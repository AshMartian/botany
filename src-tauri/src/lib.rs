#[cfg(all(desktop, feature = "direct-updater"))]
mod updates;

#[tauri::command]
fn native_update_channel() -> bool {
  cfg!(all(desktop, feature = "direct-updater"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let context = tauri::generate_context!();
  if std::env::args().any(|arg| arg == "--version") {
    println!("Terraform Together {}", context.package_info().version);
    return;
  }
  let builder = tauri::Builder::default();
  #[cfg(all(desktop, feature = "direct-updater"))]
  let builder = builder
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(updates::InstallState::default())
    .invoke_handler(tauri::generate_handler![native_update_channel, updates::native_update_check, updates::native_update_install, updates::native_update_restart]);
  #[cfg(not(all(desktop, feature = "direct-updater")))]
  let builder = builder.invoke_handler(tauri::generate_handler![native_update_channel]);
  builder.run(context)
    .expect("error while building tauri application");
}
