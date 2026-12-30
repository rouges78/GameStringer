#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod models;
mod commands;

#[cfg(windows)]
#[cfg(windows)]
#[cfg(windows)]
mod anti_cheat;
mod engine_detector;
mod translation_bridge;
mod activity_history;
#[cfg(windows)]
mod ue_translator;
mod ocr_translator;
mod overlay_ipc;
mod translator_pipe;

pub mod profiles;
pub mod notifications;

use profiles::storage::ProfileStorage;
use profiles::manager::ProfileManager;
use profiles::settings_manager::ProfileSettingsManager;
use commands::profiles::ProfileManagerState;
use commands::profile_settings::ProfileSettingsManagerState;
use commands::notifications::NotificationManagerState;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, Emitter,
};

#[cfg(windows)]
mod process_utils;

#[tauri::command]
fn close_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// Chiude la splash screen e mostra la finestra principale
/// Chiamato dal frontend quando è pronto
#[tauri::command]
fn close_splash(app: tauri::AppHandle) {
    // Mostra la finestra principale
    if let Some(main_window) = app.get_webview_window("main") {
        let _ = main_window.show();
        let _ = main_window.set_focus();
        
        // Massimizza con ritardo per assicurare render completo
        let main_window_clone = main_window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(100));
            let _ = main_window_clone.maximize();
            // Secondo tentativo dopo ulteriore ritardo
            std::thread::sleep(std::time::Duration::from_millis(200));
            let _ = main_window_clone.maximize();
        });
    }
    
    // Chiudi la splash
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
    
    println!("[SPLASH] ✅ Frontend pronto, splash chiusa");
}

/// Aggiorna il tooltip del tray icon con conteggio notifiche
#[tauri::command]
fn update_tray_tooltip(app: tauri::AppHandle, tooltip: String) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(&tooltip));
    }
}

/// Invia una notifica nativa del sistema operativo
#[tauri::command]
async fn send_native_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
    _icon: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    
    // Build and show notification (icon not supported in current tauri-plugin-notification API)
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| format!("Errore notifica: {}", e))
}

/// Logger minimale sul terminale, senza dipendenze nuove.
///
/// ⚠️ SCOPERTO IL 02/08/2026: il crate `log` era in Cargo.toml ma NESSUN
/// logger è mai stato installato — il facade `log` senza backend SCARTA ogni
/// messaggio in silenzio. Ogni log::info!/warn!/error! del backend Rust,
/// comprese le diagnosi dei fallimenti scritte apposta per essere lette
/// («repak non disponibile», «locmeta non trovato», «pak non montabile»),
/// è sempre finito nel vuoto. In terminale arrivavano solo i println!.
/// Il sintomo che l'ha tradito: un apply completo senza UNA riga di log.
struct TerminalLogger;

impl log::Log for TerminalLogger {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        // I crate esterni (reqwest, hyper, …) parlano tanto a livello Info:
        // per loro solo Warn+, per il NOSTRO codice il livello configurato.
        let nostro = metadata.target().starts_with("gamestringer");
        if nostro {
            metadata.level() <= log::max_level()
        } else {
            metadata.level() <= log::Level::Warn
        }
    }
    fn log(&self, record: &log::Record) {
        if self.enabled(record.metadata()) {
            let line = format!("[{}] [{}] {}", record.level(), record.target(), record.args());
            println!("{}", line);
            // In release l'app non ha console (windows_subsystem = "windows"):
            // senza il file, ogni log finiva nel vuoto.
            if !cfg!(debug_assertions) {
                if let Some(file) = log_file() {
                    if let Ok(mut f) = file.lock() {
                        use std::io::Write;
                        let _ = writeln!(f, "{} {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), line);
                    }
                }
            }
        }
    }
    fn flush(&self) {}
}

/// %LOCALAPPDATA%\GameStringer\logs\gamestringer.log, ruotato a 5 MB all'avvio
/// (il precedente diventa gamestringer.old.log).
fn log_file() -> Option<&'static std::sync::Mutex<std::fs::File>> {
    static FILE: std::sync::OnceLock<Option<std::sync::Mutex<std::fs::File>>> = std::sync::OnceLock::new();
    FILE.get_or_init(|| {
        let dir = dirs::data_local_dir()?.join("GameStringer").join("logs");
        std::fs::create_dir_all(&dir).ok()?;
        let path = dir.join("gamestringer.log");
        if std::fs::metadata(&path).map(|m| m.len() > 5 * 1024 * 1024).unwrap_or(false) {
            let _ = std::fs::rename(&path, dir.join("gamestringer.old.log"));
        }
        std::fs::OpenOptions::new().create(true).append(true).open(&path).ok().map(std::sync::Mutex::new)
    })
    .as_ref()
}

static TERMINAL_LOGGER: TerminalLogger = TerminalLogger;

fn main() {
    // Installa il logger PRIMA di qualunque altra cosa: un log emesso prima
    // di set_logger è perso. RUST_LOG=debug alza il livello, default Info.
    if log::set_logger(&TERMINAL_LOGGER).is_ok() {
        let level = match std::env::var("RUST_LOG").as_deref() {
            Ok("debug") | Ok("DEBUG") => log::LevelFilter::Debug,
            Ok("trace") | Ok("TRACE") => log::LevelFilter::Trace,
            _ => log::LevelFilter::Info,
        };
        log::set_max_level(level);
        log::info!("logger attivo (livello {}) — prima di oggi questi messaggi finivano nel vuoto", level);
    }

    // Usa la directory dei dati dell'app per evitare che Tauri riavvii quando i file cambiano
    let app_data_dir = if cfg!(debug_assertions) {
        // In dev, usa una directory temporanea fuori da src-tauri
        std::path::PathBuf::from("../gamestringer_data")
    } else {
        // In produzione: percorso assoluto in %LOCALAPPDATA%\GameStringer\profiles,
        // dove l'installer per-utente mette già l'app e dove finivano i profili
        // quando la cartella corrente era quella di installazione. Prima era
        // "profiles" relativo alla cartella corrente: avviando l'app da un'altra
        // cartella i profili "sparivano" o l'avvio andava in panic.
        let legacy = std::path::PathBuf::from("profiles");
        match dirs::data_local_dir() {
            Some(base) => {
                let fixed = base.join("GameStringer").join("profiles");
                // Profili creati altrove con il vecchio percorso relativo: usali finché
                // il percorso fisso non esiste, così nessuno perde i propri dati.
                if !fixed.exists() && legacy.join("profiles").join("profiles.index").exists() {
                    std::fs::canonicalize(&legacy).unwrap_or(legacy)
                } else {
                    fixed
                }
            }
            None => legacy,
        }
    };
    
    // Inizializza ProfileManager
    let profile_storage = ProfileStorage::new(app_data_dir.clone()).expect("Failed to initialize profile storage");
    let profile_manager = ProfileManager::new(profile_storage);
    let profile_state = ProfileManagerState {
        manager: std::sync::Arc::new(tokio::sync::Mutex::new(profile_manager)),
    };

    // Inizializza ProfileSettingsManager
    let settings_manager = ProfileSettingsManager::new(app_data_dir).expect("Failed to initialize settings manager");
    let settings_state = ProfileSettingsManagerState {
        manager: std::sync::Arc::new(tokio::sync::Mutex::new(settings_manager)),
    };

    // Inizializza NotificationManager
    let notif_db_path = if cfg!(debug_assertions) {
        std::path::PathBuf::from("../gamestringer_data/notifications.db")
    } else {
        #[cfg(windows)]
        let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".to_string());
        #[cfg(not(windows))]
        let base = std::env::var("XDG_DATA_HOME")
            .or_else(|_| std::env::var("HOME").map(|h| format!("{}/.local/share", h)))
            .unwrap_or_else(|_| ".".to_string());
        std::path::PathBuf::from(base).join("GameStringer").join("notifications.db")
    };
    // Crea directory parent se non esiste
    if let Some(parent) = notif_db_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let notif_storage = notifications::NotificationStorage::new(notif_db_path);
    let notif_manager = std::sync::Arc::new(tokio::sync::Mutex::new(
        notifications::NotificationManager::new(notif_storage)
    ));
    let notif_integration = std::sync::Arc::new(tokio::sync::Mutex::new(
        notifications::ProfileNotificationIntegration::new(notif_manager.clone())
    ));
    // Sottosistema eventi-notifiche. Fino al 13/08/2026 questi tre campi nascevano
    // `None`, quindi i 43 comandi che ne dipendono rispondevano tutti "non
    // inizializzato" — incluso `notify_background_operation_completed`, che il
    // frontend chiama a OGNI traduzione completata (auto-translate/page.tsx) e che
    // quindi falliva dalla nascita dell'app.
    let notif_event_system = std::sync::Arc::new(
        notifications::NotificationEventSystem::new(notif_manager.clone(), notif_integration.clone())
    );
    let notif_auto_integration = std::sync::Arc::new(
        notifications::AutoEventIntegration::new(notif_event_system.clone())
    );
    let notif_system_event_handler = std::sync::Arc::new(
        notifications::SystemEventHandler::new(notif_manager.clone())
    );
    let notif_system_integration = std::sync::Arc::new(
        notifications::SystemEventIntegration::new(notif_system_event_handler)
    );

    let notification_state = NotificationManagerState {
        manager: notif_manager,
        profile_integration: notif_integration,
        event_system: Some(notif_event_system),
        auto_integration: Some(notif_auto_integration),
        system_event_integration: Some(notif_system_integration),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .manage({
            #[cfg(windows)]
            { commands::anti_cheat::AntiCheatState::default() }
            #[cfg(not(windows))]
            { commands::anti_cheat::AntiCheatState }
        })

        .manage(profile_state)
        .manage(settings_state)
        .manage({
            #[cfg(windows)]
            { commands::translation_bridge::TranslationBridgeState::new() }
            #[cfg(not(windows))]
            { commands::translation_bridge::TranslationBridgeState::new() }
        })
        .manage(commands::activity_history::ActivityHistoryState::default())
        .manage(notification_state)
        .invoke_handler(tauri::generate_handler![
            close_app,
            close_splash,
            update_tray_tooltip,
            send_native_notification,
            commands::steam::auto_detect_steam_config,
            commands::steam::test_steam_connection,
            commands::steam::disconnect_steam,
            commands::steam::get_steam_games,
            commands::steam::fix_steam_id,
            commands::steam::get_game_details,
            commands::steam::get_steam_cover,
            commands::steam::get_steam_covers_batch,
            commands::steam::get_appid_from_install_path,
            commands::steam::save_steam_credentials,
            commands::steam::load_steam_credentials,
            commands::steam::clear_steam_credentials,
            commands::steam::save_steam_connection_status,
            commands::steam::load_steam_connection_status,
            commands::steam::remove_steam_credentials,
            commands::steam::auto_connect_steam,
            commands::steam::force_refresh_steam_games,
            commands::steam::debug_steam_api_raw,
            commands::steam::debug_steam_api,
            commands::steam::debug_steam_api_extended,
            commands::steam::debug_steam_profile,
            commands::steam::add_game_to_library,
            commands::steam::get_steam_games_fast,
            commands::steam::get_all_local_steam_games,
            commands::steam::debug_steam_paths,
            commands::steam::test_single_acf,
            commands::steam::parse_shared_config_vdf,
            commands::steam::get_family_sharing_games,
            commands::steam::get_steam_games_with_family_sharing,
            // Steam Enhanced (steamlocate-rs integration)
            commands::steam_enhanced::scan_steam_with_steamlocate,
            commands::steam_enhanced::find_steam_game_by_id,
            commands::steam_enhanced::get_enhanced_steam_info,
            commands::steam_enhanced::test_steamlocate_integration,
            commands::steam_enhanced::scan_all_steam_games_fast,
            commands::steam_enhanced::load_steam_games_cache,
            commands::steam_enhanced::update_remote_game_database,
            commands::steam_enhanced::load_family_sharing_games,
            commands::steam_enhanced::save_family_sharing_ids,
            commands::steam_enhanced::load_family_sharing_ids,
            commands::steam_enhanced::get_steam_game_name,
            commands::steam_enhanced::fetch_steamgriddb_image,
            commands::steam_enhanced::fetch_steamgriddb_covers,
            commands::steam_enhanced::fetch_igdb_covers,
            commands::steam_enhanced::save_cover_cache,
            commands::steam_enhanced::save_batch_cover_cache,
            commands::steam_enhanced::get_cover_cache,
            commands::steam_enhanced::get_all_cover_cache,
            commands::steam_enhanced::save_game_added_date,
            commands::steam_enhanced::get_all_added_dates,
            commands::steam_enhanced::save_batch_added_dates,
            commands::steam_enhanced::get_languages_cache,
            commands::steam_enhanced::save_languages_cache,
            commands::steam_enhanced::fetch_game_languages,
            commands::steam_enhanced::steam_openid_get_auth_url,
            commands::steam_enhanced::steam_openid_start_server,
            commands::steam_enhanced::steam_openid_wait_callback,
            commands::steam_enhanced::steam_openid_verify,
            commands::steam_enhanced::steam_get_user_profile,
            commands::steam_enhanced::steam_save_auth,
            commands::steam_enhanced::steam_load_auth,
            commands::steam_enhanced::steam_get_wishlist,
            commands::steam_enhanced::steam_logout,
            commands::steam_enhanced::fetch_steam_game_details,
            commands::steam_enhanced::fetch_steam_store_image,
            commands::steam_enhanced::get_steam_install_path,
            commands::steam_enhanced::find_game_install_path,
            commands::steam_enhanced::find_game_path_by_appid,
            // DLC Management (cross-store)
            commands::dlc_manager::scan_all_dlc,
            commands::dlc_manager::get_game_dlc,
            commands::dlc_manager::get_dlc_statistics,
            // Epic Games Enhanced (repository-based detection)
            commands::epic_enhanced::scan_epic_games_enhanced,
            commands::epic_enhanced::get_epic_game_enhanced,
            commands::epic_enhanced::get_epic_statistics_enhanced,
            // HowLongToBeat (game completion times) - Rimosso per eliminare dipendenza xml5ever
            // commands::hltb_manager::search_game_hltb,
            // commands::hltb_manager::get_hltb_statistics,
            // commands::hltb_manager::cleanup_hltb_cache,
            // commands::hltb_manager::search_games_batch_hltb,
            commands::epic::get_epic_game_details,
            commands::epic::get_epic_game_cover,
            commands::epic::get_epic_covers_batch,
            commands::epic::test_epic_connection,
            commands::epic::start_epic_oauth_flow,
            commands::epic::disconnect_epic,
            commands::epic::clear_epic_cache,
            commands::epic::get_epic_games_web,
            commands::epic::get_epic_games_by_account_id,
            commands::epic::get_epic_games_complete,
            commands::epic::check_legendary_status,
            commands::epic::install_legendary,
            commands::epic::authenticate_legendary,
            commands::epic::load_epic_credentials,
            commands::epic::clear_epic_credentials,
            commands::gog::get_gog_game_details,
            commands::gog::search_gog_game,
            commands::gog::get_gog_game_cover,
            commands::gog::get_gog_covers_batch,
            commands::gog::test_gog_connection,
            commands::gog::connect_gog,
            commands::gog::save_gog_credentials,
            commands::gog::load_gog_credentials,
            commands::gog::clear_gog_credentials,
            commands::gog::disconnect_gog,
            commands::origin::test_origin_connection,
            commands::origin::connect_origin,
            commands::origin::save_origin_credentials,
            commands::origin::load_origin_credentials,
            commands::origin::clear_origin_credentials,
            commands::origin::get_origin_game_info,
            commands::origin::get_origin_covers_batch,
            commands::ubisoft::test_ubisoft_connection,
            commands::ubisoft::connect_ubisoft,
            commands::ubisoft::save_ubisoft_credentials,
            commands::ubisoft::load_ubisoft_credentials,
            commands::ubisoft::clear_ubisoft_credentials,
            commands::ubisoft::get_ubisoft_game_info,
            commands::ubisoft::get_ubisoft_covers_batch,
            commands::battlenet::test_battlenet_connection,
            commands::battlenet::connect_battlenet,
            commands::battlenet::save_battlenet_credentials,
            commands::battlenet::load_battlenet_credentials,
            commands::battlenet::clear_battlenet_credentials,
            commands::battlenet::disconnect_battlenet,
            commands::battlenet::get_battlenet_game_info,
            commands::battlenet::get_battlenet_covers_batch,
            commands::itchio::test_itchio_connection,
            commands::itchio::connect_itchio,
            commands::itchio::save_itchio_credentials,
            commands::itchio::load_itchio_credentials,
            commands::itchio::clear_itchio_credentials,
            commands::itchio::get_itchio_game_info,
            commands::itchio::get_itchio_covers_batch,
            commands::rockstar::test_rockstar_connection,
            commands::rockstar::connect_rockstar,
            commands::rockstar::save_rockstar_credentials,
            commands::rockstar::load_rockstar_credentials,
            commands::rockstar::clear_rockstar_credentials,
            commands::rockstar::get_rockstar_game_info,
            commands::rockstar::get_rockstar_covers_batch,
            // Generic store credentials (works for any store)
            commands::profile_store_integration::save_store_credentials,
            commands::profile_store_integration::load_store_credentials,
            // Game Launcher System
            commands::launcher::launch_steam_game,
            commands::launcher::launch_epic_game,
            commands::launcher::launch_gog_game,
            commands::launcher::launch_game_direct,
            commands::launcher::launch_game_universal,
            commands::launcher::get_installed_launchers,
            commands::launcher::test_launcher_functionality,
            commands::launcher::open_path,
            commands::path_guard::allow_game_folder,
            // Game Installation System
            commands::launcher::install_steam_game,
            commands::launcher::install_epic_game,
            commands::launcher::install_gog_game,
            commands::launcher::install_game_universal,
            commands::library::get_library_games,
            commands::library::get_game_path,
            commands::library::read_game_file,
            commands::library::scan_game_files,
            commands::library::list_directory_files,
            commands::library::scan_localization_files,
            commands::library::read_text_file,
            commands::library::read_binary_file_base64,
            commands::games::get_games,
            commands::games::get_games_fast,
            commands::games::force_refresh_all_games,
            commands::games::detect_engine_for_game,
            commands::games::translate_text_simple,
            commands::games::find_executables_in_folder,
            commands::games::launch_executable,
            commands::games::get_game_by_id,
            commands::games::scan_games,
            commands::utilities::get_howlongtobeat_info,
            commands::utilities::get_steamgriddb_artwork,
            commands::utilities::get_steam_achievements,
            commands::utilities::get_steam_playtime,
            commands::utilities::get_preferences,
            commands::utilities::update_preferences,
            commands::utilities::save_app_settings,
            commands::utilities::load_app_settings,
            commands::utilities::clear_cache,
            commands::utilities::get_cache_stats,
            commands::utilities::check_path_exists,
            commands::utilities::log_frontend_warning,
            commands::utilities::find_files_by_extension,
            commands::utilities::create_directory_backup,
            commands::utilities::restore_directory_backup,
            commands::utilities::scan_translatable_files,
            commands::utilities::apply_translation_patch,
            commands::patches::get_patches,
            commands::patches::create_patch,
            commands::patches::update_patch,
            commands::patches::export_patch,
            commands::patches::get_translation_suggestions,
            commands::patches::export_translations,
            commands::patches::import_translations,
            // Multi-Process Injection
            // Anti-Cheat System
            commands::anti_cheat::check_injection_gate,
            commands::anti_cheat::detect_anti_cheat_systems,
            commands::anti_cheat::get_anti_cheat_cache_stats,
            commands::anti_cheat::clear_anti_cheat_cache,
            commands::anti_cheat::test_anti_cheat_detection,

            // Unreal Localization Pipeline
            commands::unreal_localization::extract_unreal_localization,
            commands::unreal_localization::apply_unreal_translation,
            commands::unreal_localization::remove_unreal_translation,
            commands::unreal_localization::parse_locres_file,
            commands::unreal_localization::create_translation_pak,
            commands::unreal_iostore::extract_iostore_localization,
            commands::unreal_iostore::apply_datatable_translation,
            commands::unreal_iostore::set_pak_aes_key,
            commands::unreal_iostore::clear_pak_aes_key,
            // Ollama Manager
            commands::ollama_manager::check_ollama_status,
            commands::ollama_manager::download_ollama,
            commands::ollama_manager::start_ollama,
            commands::ollama_manager::stop_ollama,
            commands::ollama_manager::pull_ollama_model,
            commands::ollama_manager::get_recommended_ollama_models,
            commands::ollama_manager::ollama_http,
            commands::xunity_bridge::start_xunity_bridge,
            commands::xunity_bridge::set_xunity_custom_endpoint,
            // System Monitor
            commands::system_monitor::get_system_stats,
            // GsPack Export/Import
            commands::gspack::save_gspack,
            commands::gspack::load_gspack,
            commands::gspack::list_gspacks,
            commands::gspack::delete_gspack,
            // Auto-Hook Scanner
            commands::auto_hook::scan_for_text_hooks,

            // Profile Management System
            commands::profiles::list_profiles,
            commands::profiles::create_profile,
            commands::profiles::authenticate_profile,
            commands::profiles::switch_profile,
            commands::profiles::get_current_profile,
            commands::profiles::logout,
            commands::profiles::update_settings,
            commands::profiles::delete_profile,
            commands::profiles::export_profile,
            commands::profiles::import_profile,
            commands::profiles::validate_export_file,
            commands::profiles::create_profile_backup,
            commands::profiles::get_auth_stats,
            commands::profiles::get_profile_avatar,
            commands::profiles::get_profile_info,
            commands::profiles::update_profile_avatar,
            commands::profiles::is_session_expired,
            commands::profiles::renew_session,
            commands::profiles::get_session_time_remaining,
            commands::profiles::can_authenticate,
            commands::profiles::unlock_profile,
            commands::profiles::get_failed_attempts,
            commands::profiles::change_profile_password,

            // Profile Settings Management System
            commands::profile_settings::load_profile_settings,
            commands::profile_settings::save_profile_settings,
            commands::profile_settings::delete_profile_settings,
            commands::profile_settings::load_global_settings,
            commands::profile_settings::save_global_settings,
            commands::profile_settings::migrate_legacy_settings,
            commands::profile_settings::profile_settings_to_legacy,
            commands::profile_settings::list_profiles_with_settings,
            commands::profile_settings::get_current_profile_settings,
            commands::profile_settings::save_current_profile_settings,
            commands::profile_settings::initialize_settings_system,

            // Migration System
            commands::migration::check_legacy_credentials,
            commands::migration::get_legacy_credentials_info,
            commands::migration::migrate_legacy_credentials_wizard,
            commands::migration::backup_legacy_credentials,
            commands::migration::restore_legacy_credentials,
            commands::migration::cleanup_legacy_credentials,
            commands::migration::check_legacy_settings,
            commands::migration::get_legacy_settings_info,
            commands::migration::migrate_legacy_settings_to_profile,
            commands::migration::backup_legacy_settings,
            commands::migration::cleanup_legacy_settings,
            commands::migration::migration_wizard,

            // Validation System
            commands::validation::validate_profile_name,
            commands::validation::validate_password,
            commands::validation::validate_unique_profile_name,
            commands::validation::sanitize_input,
            commands::validation::get_validation_config,
            commands::validation::update_validation_config,
            commands::validation::validate_profile_creation,
            commands::validation::generate_password_suggestions,
            commands::validation::check_password_strength_realtime,

            // Glossary System
            commands::glossary::create_glossary,
            commands::glossary::get_glossary,
            commands::glossary::list_glossaries,
            commands::glossary::add_glossary_entry,
            commands::glossary::update_glossary_entry,
            commands::glossary::delete_glossary_entry,
            commands::glossary::update_glossary_metadata,
            commands::glossary::export_glossary,
            commands::glossary::import_glossary,
            commands::glossary::search_glossary,
            commands::glossary::save_auto_glossary,
            commands::glossary::load_auto_glossary,
            commands::glossary::delete_auto_glossary,
            commands::glossary::load_all_auto_glossaries,
            commands::glossary::save_auto_glossary_config,
            commands::glossary::load_auto_glossary_config,

            // Translation Memory System
            commands::translation_memory::load_translation_memory,
            commands::translation_memory::save_translation_memory,
            commands::translation_memory::list_translation_memories,
            commands::translation_memory::delete_translation_memory,
            commands::translation_memory::export_translation_memory_tmx,
            commands::translation_memory::import_translation_memory_tmx,
            commands::translation_memory::search_translation_memory,
            commands::translation_memory::add_translation_to_memory,
            commands::translation_memory::add_translations_batch,

            // File Manager
            commands::file_manager::save_file_with_backup,
            commands::file_manager::read_file_content,
            commands::file_manager::list_file_backups,
            commands::file_manager::restore_backup,
            commands::file_manager::get_desktop_path,
            commands::file_manager::save_binary_file,
            commands::file_manager::ensure_directory,
            commands::file_manager::write_text_file,
            commands::file_manager::scan_directory_files,
            commands::file_manager::read_app_data_file,
            commands::file_manager::write_app_data_file,

            // Unity Patcher
            commands::unity_patcher::check_game_engine,
            commands::unity_patcher::install_unity_autotranslator,
            commands::unity_patcher::check_game_font_status,
            commands::unity_patcher::apply_xunity_font_override,
            commands::font_installer::install_game_font,
            commands::font_installer::remove_game_font,
            commands::font_installer::gm_prepare_glyph_font,
            commands::unity_patcher::remove_unity_patch,
            commands::unity_patcher::detect_localization_files,
            commands::unity_patcher::apply_translation_file,
            commands::unity_patcher::get_translation_recommendation,
            commands::unity_patcher::read_xunity_translations,
            commands::unity_patcher::save_xunity_translation,
            commands::unity_patcher::read_captured_translations,
            commands::unity_patcher::write_translation_file,
            commands::unity_patcher::read_translation_file,
            commands::unity_patcher::get_translation_status,

            // Unity .assets file manager (UABEA integration)
            commands::unity_assets::find_unity_assets_files,
            commands::unity_assets::check_uabea_installed,
            commands::unity_assets::download_uabea,
            commands::unity_assets::open_assets_with_uabea,
            commands::unity_assets::scan_assets_for_text,
            commands::unity_assets::prepare_assets_for_translation,

            // Unity SerializedFile: estrazione/riscrittura TextAsset (no Python)
            commands::unity_serialized::extract_unity_text_assets,
            commands::unity_serialized::rewrite_unity_text_assets,
            commands::il2cpp_metadata::get_il2cpp_metadata_version,
            commands::il2cpp_metadata::get_il2cpp_string_literals,

            // RSS proxy (bypass CORS)
            commands::rss_proxy::fetch_rss_feed,
            commands::rss_proxy::fetch_url_content,
            commands::rss_proxy::supabase_proxy_fetch,
            commands::rss_proxy::http_post_json,
            commands::game_lang_scan::detect_languages_from_files,
            commands::translation_plan::plan_translation,
            commands::unity_loc_tables::scan_unity_loc_tables,
            commands::unity_static::unity_static_probe,
            commands::unity_static::unity_static_apply,
            commands::unity_static::unity_static_restore,
            commands::unreal_language_table::unreal_language_table_probe,
            commands::unreal_language_table::unreal_language_table_apply,
            commands::unity_texts::unity_script_texts,
            commands::string_it_restore::string_it_restore,
            commands::string_it_restore::string_it_restore_probe,
            commands::string_it_restore::find_parked_checkpoint,
            commands::string_it_restore::reuse_parked_checkpoint,
            commands::string_it_restore::string_it_steam_state,
            commands::string_it_restore::string_it_steam_validation,
            commands::run_presence::run_presence,
            commands::run_report::save_run_report,
            commands::run_report::save_run_rejects,
            commands::run_report::load_run_rejects,
            commands::run_report::snapshot_game_folder,
            commands::run_report::compare_game_folder,
            commands::run_report::load_last_run_report,
            commands::run_report::save_trace_verdicts,
            commands::run_report::load_trace_verdicts,

            // Godot Engine PCK patcher
            commands::godot_patcher::detect_godot_engine,
            commands::godot_patcher::scan_godot_pck,
            commands::godot_patcher::extract_godot_file,
            commands::godot_patcher::extract_godot_pck,
            commands::godot_patcher::create_godot_translation_pck,
            commands::godot_patcher::remove_godot_translation,
            commands::godot_patcher::extract_godot_translation_strings,
            commands::godot_patcher::apply_godot_translation,
            commands::godot_patcher::restore_godot_pck,

            // GameMaker data.win patcher
            commands::gamemaker_patcher::gm_scan_data_win,
            commands::gamemaker_patcher::gm_extract_strings,
            commands::gamemaker_patcher::gm_patch_strings,
            commands::gamemaker_patcher::gm_restore_backup,
            commands::gamemaker_patcher::gm_search_strings,
            commands::gm_font_patcher::gm_inject_glyphs,

            // Visionaire Studio 5 patcher
            commands::visionaire_patcher::detect_visionaire,
            commands::visionaire_patcher::scan_vis_strings,
            commands::visionaire_patcher::extract_vis_strings,
            commands::visionaire_patcher::patch_vis_strings,
            commands::visionaire_patcher::restore_vis_backup,

            // Universal PO export/import
            commands::po_export::generate_po_file,
            commands::po_export::parse_po_file,
            commands::po_export::generate_pot_file,
            commands::po_export::merge_po_translations,

            // Bethesda Engine Patcher (BSA/BA2, STRINGS, ESP/ESM)
            commands::bethesda_patcher::detect_bethesda_game,
            commands::bethesda_patcher::list_bsa_contents,
            commands::bethesda_patcher::extract_strings_file,
            commands::bethesda_patcher::extract_plugin_strings,
            commands::bethesda_patcher::build_patched_strings,
            commands::bethesda_patcher::extract_file_from_bsa,

            // repak wrapper
            commands::repak_wrapper::download_repak_tool,
            commands::repak_wrapper::check_repak_installed,

            // GameTranslator.it community integration
            commands::gamestranslator_integration::search_gamestranslator,
            commands::gamestranslator_integration::get_gamestranslator_file,
            commands::gamestranslator_integration::install_translation_from_zip,
            commands::gamestranslator_integration::open_gamestranslator_page,

            // Game Update Tracker (Steam buildid + patch integrity)
            commands::game_update_tracker::check_game_update,
            commands::game_update_tracker::acknowledge_game_update,
            commands::game_update_tracker::verify_patch_integrity,
            commands::game_update_tracker::get_all_tracked_games,
            commands::game_update_tracker::remove_tracked_game,

            // Unreal Engine Localization Pipeline (.locres + .pak)
            commands::unreal_localization::extract_unreal_localization,
            commands::unreal_localization::apply_unreal_translation,
            commands::unreal_localization::auto_translate_unreal,
            commands::unreal_localization::get_unreal_localization_status,
            commands::unreal_localization::remove_unreal_translation,
            commands::unreal_localization::parse_locres_file,
            commands::unreal_localization::create_translation_pak,
            commands::unreal_patcher::detect_unreal_game,
            commands::unreal_patcher::install_unreal_patch,
            commands::unreal_patcher::uninstall_unreal_patch,
            commands::unreal_patcher::get_unreal_patch_status,

            // Unity Asset Injection (resize-based, no BepInEx needed)
            commands::unity_asset_injector::inject_unity_assets,
            commands::unity_asset_injector::restore_unity_assets,
            commands::unity_asset_injector::scan_unity_ink_strings,

            // Unity Localization Package (StringTable + Addressables + Smart Strings)
            commands::unity_localization::parse_addressables_catalog,
            commands::unity_localization::detect_string_tables_in_folder,
            commands::unity_localization::extract_string_table,
            commands::unity_localization::parse_smart_string,
            commands::unity_localization::validate_smart_string_translation,
            commands::unity_localization::build_patched_bundle,

            // Unity Direct Injection (bypassa BepInEx)
            commands::unity_injector::inject_unity_translator,
            commands::unity_injector::start_unity_translation_server,
            commands::unity_injector::stop_unity_translation_server,

            // gs-hook Direct Injection (dual-arch: GDI/Unity/Unreal universale)
            commands::gs_hook_injector::inject_gs_hook,
            commands::gs_hook_injector::gs_hook_status,

            // Universal Injector (auto-detect engine + setup traduzione file-based)
            commands::universal_injector::detect_game_engine,
            commands::universal_injector::inject_translation_hook,
            commands::universal_injector::list_translatable_files,

            // OCR Translator (Universal - funziona su qualsiasi gioco)
            ocr_translator::start_ocr_translator,
            ocr_translator::stop_ocr_translator,
            ocr_translator::get_detected_texts,
            ocr_translator::is_ocr_running,
            ocr_translator::list_capture_windows,
            ocr_translator::is_game_running,
            ocr_translator::read_window_text,
            ocr_translator::toggle_ocr_overlay,
            ocr_translator::position_overlay_on_window,
            ocr_translator::capture_screen_region,
            ocr_translator::ocr_recognize_png,
            ocr_translator::ocr_recognize,
            ocr_translator::open_ocr_overlay,
            ocr_translator::select_screen_region,
            ocr_translator::confirm_region_selection,
            ocr_translator::cancel_region_selection,
            ocr_translator::save_ocr_translations,
            ocr_translator::load_ocr_translations,
            ocr_translator::get_ocr_translations,
            ocr_translator::add_ocr_translation,
            ocr_translator::delete_ocr_translation,
            ocr_translator::export_ocr_translations,
            ocr_translator::import_ocr_translations,
            ocr_translator::is_tesseract_available,
            ocr_translator::get_tesseract_languages,
            ocr_translator::tesseract_recognize,
            ocr_translator::get_tesseract_info,
            overlay_ipc::open_gs_overlay,
            overlay_ipc::close_gs_overlay,

            // Unreal Engine Patcher
            commands::unreal_patcher::detect_unreal_game,
            commands::unreal_patcher::install_unreal_patch,
            commands::unreal_patcher::uninstall_unreal_patch,
            commands::unreal_patcher::get_unreal_patch_status,
            commands::unreal_patcher::launch_with_translator,

            // UE AutoTranslator (Runtime Translation for Unreal Engine)
            commands::ue_translator::start_ue_translator,
            commands::ue_translator::is_ue_game_running,
            commands::ue_translator::stop_ue_translator,
            commands::ue_translator::get_ue_translator_state,
            commands::ue_translator::toggle_ue_translation,
            commands::ue_translator::get_ue_cache_stats,
            commands::ue_translator::clear_ue_cache,
            commands::ue_translator::check_ue_translator_compatibility,

            // Translation Bridge (In-Game Translation System)
            commands::translation_bridge::translation_bridge_start,
            commands::translation_bridge::translation_bridge_stop,
            commands::translation_bridge::translation_bridge_status,
            commands::translation_bridge::translation_bridge_stats,
            commands::translation_bridge::translation_bridge_dictionary_stats,
            commands::translation_bridge::translation_bridge_load_translations,
            commands::translation_bridge::translation_bridge_load_json,
            commands::translation_bridge::translation_bridge_set_languages,
            commands::translation_bridge::translation_bridge_add_translation,
            commands::translation_bridge::translation_bridge_get_translation,
            commands::translation_bridge::translation_bridge_export_json,
            commands::translation_bridge::translation_bridge_clear,
            commands::translation_bridge::translation_bridge_drain_misses,
            commands::translation_bridge::translation_bridge_save_dir,
            commands::translation_bridge::translation_bridge_load_dir,

            // Translation API (DeepL, Google, LibreTranslate)
            commands::translation_api::translate_deepl,
            commands::translation_api::translate_deepl_batch,
            commands::translation_api::translate_google,
            commands::translation_api::translate_google_batch,
            commands::translation_api::translate_libre,
            commands::translation_api::translate_text_unified,
            commands::translation_api::translate_batch_unified,
            commands::translation_api::get_supported_languages,

            // Activity History System
            commands::activity_history::activity_add,
            commands::activity_history::activity_get,
            commands::activity_history::activity_get_recent,
            commands::activity_history::activity_count_by_type,
            commands::activity_history::activity_delete,
            commands::activity_history::activity_clear,

            // Game Dictionaries System
            commands::game_dictionaries::list_installed_dictionaries,
            commands::game_dictionaries::load_dictionary,
            commands::game_dictionaries::save_dictionary,
            commands::game_dictionaries::import_dictionary_from_file,
            commands::game_dictionaries::import_dictionary_auto,
            commands::game_dictionaries::export_dictionary_simple,
            commands::game_dictionaries::delete_dictionary,
            commands::game_dictionaries::get_dictionary_status,
            commands::game_dictionaries::search_in_dictionary,
            commands::game_dictionaries::add_translation_to_dictionary,
            commands::game_dictionaries::merge_dictionaries,
            commands::game_dictionaries::apply_dictionary_to_xunity,
            commands::game_dictionaries::extract_xunity_translations,
            commands::game_dictionaries::import_from_xunity,
            commands::game_dictionaries::get_dictionaries_stats,

            // Notification System
            commands::notifications::create_notification,
            commands::notifications::get_notifications,
            commands::notifications::get_notifications_sorted,
            commands::notifications::mark_notification_as_read,
            commands::notifications::mark_multiple_notifications_as_read,
            commands::notifications::mark_all_notifications_as_read,
            commands::notifications::delete_notification,
            commands::notifications::get_unread_notifications_count,
            commands::notifications::get_notification_counts,
            commands::notifications::clear_all_notifications,
            commands::notifications::get_notification_preferences,
            commands::notifications::update_notification_preferences,
            commands::notifications::update_partial_notification_preferences,
            commands::notifications::auto_save_notification_preferences,
            commands::notifications::sync_notification_preferences_on_profile_switch,
            commands::notifications::toggle_notification_type,
            commands::notifications::reset_notification_preferences_to_default,
            commands::notifications::handle_profile_event,
            commands::notifications::handle_profile_switch,
            commands::notifications::cleanup_profile_notifications,
            commands::notifications::generate_notification_security_report,
            commands::notifications::verify_profile_notifications_integrity,
            commands::notifications::get_high_priority_unread_notifications,
            commands::notifications::cleanup_expired_notifications,
            commands::notifications::create_authentication_error_notification,
            commands::notifications::create_profile_locked_notification,
            commands::notifications::create_credential_operation_notification,
            commands::notifications::create_settings_update_notification,
            commands::notifications::create_backup_notification,
            // System Notification Commands
            commands::notifications::create_system_broadcast_notification,
            commands::notifications::create_urgent_system_notification,
            commands::notifications::create_maintenance_notification,
            commands::notifications::create_update_available_notification,
            commands::notifications::get_active_system_notifications,
            commands::notifications::get_system_notification_stats,
            commands::notifications::delete_system_notification_from_all_profiles,
            commands::notifications::update_system_notification_expiry,
            commands::notifications::update_system_notification_priority,
            commands::notifications::get_system_notification_read_status,
            commands::notifications::expire_old_system_notifications,
            commands::notifications::get_profiles_for_notification_admin,
            commands::notifications::notify_background_operation_completed,

            // Sottosistema eventi-notifiche. Questi comandi erano DEFINITI ma mai
            // registrati qui: 43 su 85, quindi irraggiungibili dal frontend anche
            // quando lo stato fosse stato inizializzato. Registrarli è la seconda
            // metà del cablaggio — senza, i tre campi accesi in cima non servono.
            commands::notifications::start_notification_event_system,
            commands::notifications::stop_notification_event_system,
            commands::notifications::is_notification_event_system_active,
            commands::notifications::get_notification_event_system_stats,
            commands::notifications::emit_profile_event_manual,
            commands::notifications::start_auto_event_integration,
            commands::notifications::stop_auto_event_integration,
            commands::notifications::get_auto_integration_stats,
            commands::notifications::check_auto_integration_health,
            commands::notifications::start_system_event_integration,
            commands::notifications::stop_system_event_integration,
            commands::notifications::is_system_event_integration_active,
            commands::notifications::get_system_event_integration_stats,
            // Registro dei profili a cui recapitare le notifiche di sistema:
            // senza questi la lista resta vuota e il broadcast non ha destinatari.
            commands::notifications::update_system_active_profiles,
            commands::notifications::add_system_active_profile,
            commands::notifications::remove_system_active_profile,
            // Eventi di sistema (tutti e 14 i tipi, come deciso il 13/08)
            commands::notifications::notify_update_available,
            commands::notifications::notify_update_installed,
            commands::notifications::notify_update_error,
            commands::notifications::notify_maintenance_scheduled,
            commands::notifications::notify_maintenance_started,
            commands::notifications::notify_maintenance_completed,
            commands::notifications::notify_system_error,
            commands::notifications::notify_security_alert,
            commands::notifications::notify_background_operation_failed,
            commands::notifications::notify_system_status_changed,
            commands::notifications::notify_resource_warning,
            commands::notifications::notify_database_issue,
            commands::notifications::notify_network_status_changed,
            commands::notifications::notify_disk_space_warning,
            commands::notifications::notify_memory_warning,
            commands::notifications::notify_application_started,
            commands::notifications::notify_application_stopped,
            commands::notifications::notify_backup_completed,
            commands::notifications::notify_sync_completed,
            // Trigger eventi profilo
            commands::notifications::trigger_profile_created_event,
            commands::notifications::trigger_profile_authenticated_event,
            commands::notifications::trigger_profile_switched_event,
            commands::notifications::trigger_profile_deleted_event,
            commands::notifications::trigger_profile_logged_out_event,
            commands::notifications::trigger_authentication_failed_event,
            commands::notifications::trigger_credential_operation_event,
            commands::notifications::trigger_settings_updated_event,

            // Project Export/Import
            commands::project_export::export_translation_project,
            commands::project_export::import_translation_project,
            commands::project_export::preview_translation_project,
            commands::project_export::list_exportable_projects,
            commands::project_export::save_translation_strings,
            commands::project_export::load_translation_strings,

            // Translation Dashboard Stats
            commands::translation_stats::get_translation_dashboard_stats,
            commands::translation_stats::get_game_translation_stats,

            // Translation Diff Viewer
            commands::translation_diff::save_translation_snapshot,
            commands::translation_diff::list_translation_snapshots,
            commands::translation_diff::delete_translation_snapshot,
            commands::translation_diff::diff_translation_snapshots,
            commands::translation_diff::diff_current_vs_snapshot,
            commands::translation_diff::diff_translation_files,

            // Steam Workshop API
            commands::steam_workshop::search_steam_workshop,
            commands::steam_workshop::get_workshop_item_details,
            // Update System
            commands::updates::check_for_updates,
            commands::updates::get_app_version,
            // Image Cache System
            commands::image_cache::cache_image,
            commands::image_cache::is_image_cached,
            commands::image_cache::get_image_cache_stats,
            commands::image_cache::cleanup_image_cache,
            commands::image_cache::clear_image_cache,
            // Backup System
            commands::backup::export_profile_settings,
            commands::backup::import_profile_settings,
            commands::backup::backup_translation_memory,
            commands::backup::get_backup_stats,
            commands::backup::list_backups,
            // Auto-Backup System
            commands::backup::load_autobackup_config,
            commands::backup::save_autobackup_config,
            commands::backup::run_auto_backup,
            commands::backup::should_run_auto_backup,
            commands::backup::restore_from_auto_backup,
            commands::backup::list_auto_backups,
            // Encrypted Backup System
            commands::backup::export_encrypted_backup,
            commands::backup::import_encrypted_backup,
            commands::backup::verify_encrypted_backup,
            commands::backup::list_encrypted_backups,
            // Audit Log System
            commands::audit_log::log_audit_event,
            commands::audit_log::get_audit_events,
            commands::audit_log::get_audit_stats,
            commands::audit_log::cleanup_audit_logs,
            commands::audit_log::export_audit_log,
            // Secure Delete System
            commands::secure_delete::secure_delete_file,
            // secure_delete_directory non è esposto: cancellava qualsiasi cartella
            // e la UI non lo usa (resta interno a secure_delete_profile_data).
            commands::secure_delete::secure_delete_profile_data,
            commands::secure_delete::secure_delete_api_keys,
            commands::secure_delete::secure_cleanup_temp_data,
            // Two-Factor Authentication
            commands::two_factor::setup_two_factor,
            commands::two_factor::confirm_two_factor,
            commands::two_factor::verify_two_factor,
            commands::two_factor::is_two_factor_enabled,
            commands::two_factor::disable_two_factor,
            commands::two_factor::regenerate_backup_codes,
            // Security System
            commands::security::check_login_rate_limit,
            commands::security::record_login_attempt,
            commands::security::generate_session_token,
            commands::security::verify_session_token,
            commands::security::invalidate_session,
            commands::security::invalidate_all_sessions,
            commands::security::get_suspicious_activity,
            commands::security::clear_sensitive_memory,
            commands::security::sanitize_logs,
            commands::security::sanitize_prompt,
            commands::security::is_prompt_safe,
            commands::security::get_blocked_patterns,
            commands::security::add_custom_injection_pattern,
            // QA Check System
            commands::qa_check::qa_check_translation,
            commands::qa_check::qa_check_batch,
            commands::qa_check::qa_auto_fix,
            // Export Multi-Format System
            commands::export_formats::export_to_csv,
            commands::export_formats::export_to_xliff,
            commands::export_formats::export_to_po,
            commands::export_formats::export_to_json,
            commands::export_formats::import_from_csv,
            commands::export_formats::import_from_po,
            commands::export_formats::get_supported_formats,
            // Smart Glossary 3-Tier System
            commands::smart_glossary::load_smart_glossary,
            commands::smart_glossary::save_smart_glossary,
            commands::smart_glossary::add_glossary_term,
            commands::smart_glossary::update_glossary_term,
            commands::smart_glossary::delete_glossary_term,
            commands::smart_glossary::search_glossary_terms,
            commands::smart_glossary::apply_glossary_to_text,
            commands::smart_glossary::check_glossary_consistency,
            commands::smart_glossary::import_glossary_csv,
            commands::smart_glossary::get_glossary_categories,
            commands::smart_glossary::get_glossary_stats,
            // Context Injection AI System
            commands::context_injection::generate_translation_context,
            commands::context_injection::extract_context_from_text,
            commands::context_injection::detect_text_tone,
            commands::context_injection::get_cultural_hints,
            commands::context_injection::get_language_variants,
            // P.T. — Prediction Tool
            commands::prediction_tool::analyze_game_translation,
            commands::prediction_tool::analyze_all_installed_games,
            commands::prediction_tool::export_prediction_report,
            commands::prediction_tool::execute_complete_workflow,
            commands::prediction_tool::cancel_complete_workflow,
            commands::prediction_tool::dry_run_scan_all_games,
            // Global Hotkeys System
            commands::global_hotkeys::init_global_hotkeys,
            commands::global_hotkeys::register_global_hotkey,
            commands::global_hotkeys::unregister_global_hotkey,
            commands::global_hotkeys::list_global_hotkeys,
            commands::global_hotkeys::clear_global_hotkeys,
            // Store Detection
            commands::store_detection::get_installed_stores,
            commands::store_detection::save_stores_config,
            commands::store_detection::load_stores_config,
            commands::store_detection::add_custom_game_folder,
            commands::store_detection::remove_custom_game_folder,
            
            // Amazon Games Store
            commands::amazon::get_amazon_installed_games,
            commands::amazon::is_amazon_games_installed,
            commands::amazon::test_amazon_connection,
            
            // Xbox Game Pass / Microsoft Store
            commands::xbox::get_xbox_installed_games,
            commands::xbox::is_xbox_installed,
            commands::xbox::test_xbox_connection,

            // Extra stores (Humble App, Game Jolt, Big Fish) — rilevamento locale
            commands::extra_stores::is_humble_installed,
            commands::extra_stores::get_humble_installed_games,
            commands::extra_stores::test_humble_connection,
            commands::extra_stores::is_gamejolt_installed,
            commands::extra_stores::get_gamejolt_installed_games,
            commands::extra_stores::test_gamejolt_connection,
            commands::extra_stores::is_bigfish_installed,
            commands::extra_stores::get_bigfish_installed_games,
            commands::extra_stores::test_bigfish_connection,

            // Translation lookup (PCGamingWiki + ricerca patch ITA)
            commands::translation_lookup::pcgw_check_language,
            commands::translation_lookup::test_pcgw_connection,
            commands::translation_lookup::get_ita_patch_search_links,
            commands::translation_lookup::test_ita_patch_search,

            // Extension System (Vortex-inspired)
            commands::extensions::init_extension_system,
            commands::extensions::get_installed_extensions,
            commands::extensions::toggle_extension,
            commands::extensions::install_extension,
            commands::extensions::uninstall_extension,
            commands::extensions::create_extension_template,
            // Plugin System (engine + translation providers)
            commands::extensions::load_engine_plugins,
            commands::extensions::save_engine_plugin,
            commands::extensions::load_translation_provider_plugins,
            commands::extensions::save_translation_provider_plugin,
            commands::extensions::translate_with_plugin_provider,
            
            // Mod Profiles System (Vortex-inspired)
            commands::mod_profiles::init_mod_profiles,
            commands::mod_profiles::get_mod_profiles,
            commands::mod_profiles::create_mod_profile,
            commands::mod_profiles::activate_mod_profile,
            commands::mod_profiles::delete_mod_profile,
            commands::mod_profiles::clone_mod_profile,
            commands::mod_profiles::get_installed_mods,
            commands::mod_profiles::toggle_mod_in_profile,
            
            // Load Order Management (Vortex/LOOT-inspired)
            commands::load_order::init_load_order,
            commands::load_order::get_load_order,
            commands::load_order::move_mod_in_order,
            commands::load_order::auto_sort_load_order,
            commands::load_order::detect_mod_conflicts,
            commands::load_order::resolve_mod_conflict,
            commands::load_order::add_load_order_rule,
            commands::load_order::remove_load_order_rule,
            
            // Unity Asset Bundle (Localization extraction)
            commands::unity_bundle::analyze_localization_bundles,
            commands::unity_bundle::detect_localization_folder,
            // Unity Bundle - Estrazione automatica
            commands::unity_bundle::extract_strings_auto,
            commands::unity_bundle::read_extracted_strings,
            commands::unity_bundle::save_translated_strings,
            commands::unity_bundle::create_translated_bundle,
            commands::unity_bundle::save_uabea_dump,
            commands::unity_bundle::open_uabea,
            
            // Unity CSV SimpleLocalization
            commands::unity_csv::scan_unity_csv_tables,
            
            // Screen Capture System
            commands::screen_capture::check_screen_capture_available,
            commands::screen_capture::get_monitors,
            commands::screen_capture::capture_screen,
            commands::screen_capture::get_windows,
            commands::screen_capture::capture_window,
            commands::game_frame::read_game_frame,
            commands::game_frame::list_publishing_games,
            commands::image_process::downscale_capture,
            // Batch Processor System
            commands::batch_processor::scan_folder_for_translation,
            commands::batch_processor::read_file_for_translation,
            commands::batch_processor::write_translated_file,
            commands::batch_processor::create_output_structure,
            // Community Hub
            commands::community_hub::community_get_packages,
            commands::community_hub::community_get_package,
            commands::community_hub::community_download_entries,
            commands::community_hub::community_upload_package,
            commands::community_hub::community_rate_package,
            commands::community_hub::community_get_stats,
            commands::community_hub::community_delete_package,
            
            // Danganronpa Patcher (PAK/PO support)
            commands::danganronpa_patcher::detect_danganronpa_game,
            commands::danganronpa_patcher::read_pak_archive,
            commands::danganronpa_patcher::extract_pak_file,
            commands::danganronpa_patcher::extract_all_pak,
            commands::danganronpa_patcher::read_po_file,
            commands::danganronpa_patcher::write_po_file,
            commands::danganronpa_patcher::translate_po_entries,
            commands::danganronpa_patcher::get_po_stats,
            commands::danganronpa_patcher::is_drat_available,
            commands::danganronpa_patcher::get_drat_info,
            commands::danganronpa_patcher::find_danganronpa_steam,
            commands::danganronpa_patcher::apply_danganronpa_patch,
            commands::danganronpa_patcher::restore_danganronpa_backup,
            commands::danganronpa_patcher::list_danganronpa_backups,
            commands::danganronpa_patcher::get_allice_patch_info,
            commands::danganronpa_patcher::extract_lin_file,
            commands::danganronpa_patcher::extract_lin_dialogues,
            commands::danganronpa_patcher::save_lin_dialogues,
            commands::danganronpa_patcher::load_lin_dialogues,
            commands::danganronpa_patcher::get_lin_dialogue_stats,
            commands::danganronpa_patcher::import_drat_translations,
            commands::danganronpa_patcher::export_for_drat,
            commands::danganronpa_patcher::export_danganronpa_patch,
            commands::danganronpa_patcher::rebuild_danganronpa_wad,
            commands::danganronpa_patcher::extract_danganronpa_wad_text,
            commands::danganronpa_patcher::extract_danganronpa_dialogues,
            commands::danganronpa_patcher::auto_translate_danganronpa,

            // CRI Middleware Patcher
            commands::cri_patcher::detect_cri_game,
            commands::cri_patcher::list_cpk_contents,
            commands::cri_patcher::extract_text_files_from_cpk,
            commands::cri_patcher::parse_cri_text_file,
            commands::cri_patcher::build_patched_cpk,

            // RPG Maker Patcher
            commands::rpgmaker_patcher::detect_rpgmaker_game,
            commands::rpgmaker_patcher::extract_rpgmaker_strings,
            commands::rpgmaker_patcher::extract_all_rpgmaker_strings,
            commands::rpgmaker_patcher::save_rpgmaker_translations,
            commands::rpgmaker_patcher::load_rpgmaker_translations,
            commands::rpgmaker_patcher::apply_rpgmaker_translations,
            commands::rpgmaker_patcher::get_rpgmaker_translation_stats,
            commands::rpgmaker_patcher::is_translator_plus_available,
            commands::rpgmaker_patcher::get_translator_plus_info,

            // Hendrix_Localization (RPG Maker MV/MZ con game_messages.csv)
            commands::hendrix_csv_patcher::detect_hendrix_game,
            commands::hendrix_csv_patcher::extract_hendrix_strings,
            commands::hendrix_csv_patcher::apply_hendrix_translations,
            commands::hendrix_csv_patcher::save_hendrix_translations,
            commands::hendrix_csv_patcher::load_hendrix_translations,
            commands::hendrix_csv_patcher::enable_hendrix_localization,

            // Ren'Py Patcher
            commands::renpy_patcher::detect_renpy_game,
            commands::renpy_patcher::extract_renpy_strings,
            commands::renpy_patcher::extract_all_renpy_strings,
            commands::renpy_patcher::generate_renpy_translation,
            commands::renpy_patcher::save_renpy_translations,
            commands::renpy_patcher::load_renpy_translations,
            commands::renpy_patcher::get_renpy_translation_stats,
            commands::rpa_extractor::extract_renpy_rpa,

            // Wolf RPG Patcher
            commands::wolfrpg_patcher::detect_wolfrpg_game,
            commands::wolfrpg_patcher::extract_wolfrpg_strings_basic,
            commands::wolfrpg_patcher::save_wolfrpg_translations,
            commands::wolfrpg_patcher::load_wolfrpg_translations,
            commands::wolfrpg_patcher::get_wolfrpg_translation_stats,
            commands::wolfrpg_patcher::get_wolftrans_info,
            commands::wolfrpg_patcher::export_for_translator_plus,
            commands::wolfrpg_patcher::import_from_translator_plus,

            // TyranoScript Patcher (Electron/NW.js + .asar + .ks)
            commands::tyranoscript_patcher::detect_tyrano_game,
            commands::tyranoscript_patcher::extract_tyrano_strings,
            commands::tyranoscript_patcher::apply_tyrano_patch,
            commands::tyranoscript_patcher::restore_tyrano_backup,
            commands::tyranoscript_patcher::get_tyrano_stats,

            // Audio Patcher (In-Game Voice Replacement)
            commands::audio_patcher::scan_game_audio_files,
            commands::audio_patcher::replace_audio_file,
            commands::audio_patcher::restore_audio_file,

            // Lip Sync (Rhubarb CLI — visemi per il doppiaggio)
            commands::lip_sync::check_rhubarb_available,
            commands::lip_sync::generate_lip_sync,
            commands::lip_sync::export_lip_sync_file,

            // Video Extractor (VMD, BIK, SMK, USM, ROQ — game video extraction & conversion)
            commands::video_extractor::scan_game_video_files,
            commands::video_extractor::analyze_video_header,
            commands::video_extractor::check_ffmpeg_available,
            commands::video_extractor::convert_video_file,
            commands::video_extractor::convert_video_batch,
            commands::video_extractor::extract_video_thumbnail,
            commands::video_extractor::extract_video_thumbnail_base64,
            commands::video_extractor::get_conversion_presets,
            commands::video_extractor::check_realesrgan_available,
            commands::video_extractor::upscale_video_realesrgan,

            // Offline Translation (Ollama-based local LLM)
            commands::offline_translation::offline_translation_status,
            commands::offline_translation::offline_translation_models,
            commands::offline_translation::offline_translate_text,
            commands::offline_translation::offline_translate_batch,
            commands::offline_translation::offline_translate_batch_context,

            // Secure Key Storage (AES-256-GCM encrypted)
            commands::secure_storage::set_secure_key,
            commands::secure_storage::get_secure_key,
            commands::secure_storage::has_secure_key,
            commands::secure_storage::list_secure_keys,
            commands::secure_storage::remove_secure_key,
        ])
        .setup(|app| {
            // Server IPC overlay (modalità "in tempo reale"): riceve dalla DLL
            // gs-hook le righe estratte e le inoltra al frontend via evento.
            overlay_ipc::start(app.handle().clone());
            ocr_translator::start_panic_hotkey(app.handle().clone());

            // Server IPC translator (pipe GameStringerTranslator): risponde
            // alle richieste di traduzione delle DLL dal dizionario del
            // Translation Bridge; i miss vanno nella coda dell'AI fallback.
            #[cfg(windows)]
            {
                use tauri::Manager;
                let bridge_state =
                    app.state::<commands::translation_bridge::TranslationBridgeState>();
                translator_pipe::start(
                    std::sync::Arc::clone(&bridge_state.dictionary),
                    bridge_state.miss_sender.clone(),
                );
            }

            // ═══════════════════════════════════════════════════
            // SYSTEM TRAY — Pacchetto Completo
            // ═══════════════════════════════════════════════════

            // ── Finestra ─────────────────────────────────────
            let show_item = MenuItem::with_id(app, "show", "🎮 Apri GameStringer", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "⬇ Minimizza in Tray", true, None::<&str>)?;

            let sep1 = PredefinedMenuItem::separator(app)?;

            // ── Azioni Rapide ────────────────────────────────
            let quick_translate = MenuItem::with_id(app, "quick_translate", "⚡ Traduzione Rapida", true, Some("CmdOrCtrl+Shift+T"))?;
            let screen_capture = MenuItem::with_id(app, "screen_capture", "📷 Cattura Schermo OCR", true, None::<&str>)?;
            let open_library = MenuItem::with_id(app, "open_library", "📚 Libreria Giochi", true, None::<&str>)?;
            let open_community = MenuItem::with_id(app, "open_community", "💬 Community Hub", true, None::<&str>)?;

            let sep2 = PredefinedMenuItem::separator(app)?;

            // ── Navigazione Rapida (Submenu) ─────────────────
            let nav_translator = MenuItem::with_id(app, "nav_translator", "🤖 AI Translator", true, None::<&str>)?;
            let nav_batch = MenuItem::with_id(app, "nav_batch", "📁 Batch Translator", true, None::<&str>)?;
            let nav_patcher = MenuItem::with_id(app, "nav_patcher", "🔧 Patcher Engine", true, None::<&str>)?;
            let nav_settings = MenuItem::with_id(app, "nav_settings", "⚙️ Impostazioni", true, None::<&str>)?;
            let tools_submenu = Submenu::with_items(
                app,
                "🛠️ Strumenti",
                true,
                &[&nav_translator, &nav_batch, &nav_patcher, &nav_settings],
            )?;

            let sep3 = PredefinedMenuItem::separator(app)?;

            // ── Stato Sistema ────────────────────────────────
            let ollama_status = MenuItem::with_id(app, "ollama_status", "🟢 Ollama: Verifica...", false, None::<&str>)?;
            // Versione letta da tauri.conf.json: prima era scritta a mano e diceva 1.9.1 su 1.17.
            let app_version = app.package_info().version.to_string();
            let version_info = MenuItem::with_id(app, "version_info", format!("v{}", app_version), false, None::<&str>)?;

            let sep4 = PredefinedMenuItem::separator(app)?;

            // ── Link Esterni ─────────────────────────────────
            let github_link = MenuItem::with_id(app, "github", "🌐 GitHub Repository", true, None::<&str>)?;
            let report_bug = MenuItem::with_id(app, "report_bug", "🐛 Segnala Bug", true, None::<&str>)?;

            let sep5 = PredefinedMenuItem::separator(app)?;

            // ── Esci ─────────────────────────────────────────
            let quit_item = MenuItem::with_id(app, "quit", "✕ Esci da GameStringer", true, None::<&str>)?;

            let menu = Menu::with_items(app, &[
                &show_item,
                &hide_item,
                &sep1,
                &quick_translate,
                &screen_capture,
                &open_library,
                &open_community,
                &sep2,
                &tools_submenu,
                &sep3,
                &ollama_status,
                &version_info,
                &sep4,
                &github_link,
                &report_bug,
                &sep5,
                &quit_item,
            ])?;

            // ── Verifica stato Ollama in background ──────────
            // ⚠️ L'indirizzo si RIRISOLVE a ogni giro, non una volta sola: se
            // l'utente cambia l'impostazione mentre l'app è aperta, il ciclo
            // successivo la vede. Fino al 12/08/2026 qui c'era
            // `http://localhost:11434` cablato, quindi questa spia diceva
            // «Offline» a chiunque avesse Ollama su un'altra porta, in WSL o in
            // Docker — mentre i pannelli in-app, che passano dall'endpoint
            // risolto, dicevano «Attivo». Due parti della stessa app che
            // guardavano due posti diversi.
            let ollama_status_clone = ollama_status.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let base = commands::ollama_endpoint::ollama_base_url_remembered();
                    let is_online = reqwest::Client::new()
                        .get(format!("{}/api/tags", base))
                        .timeout(std::time::Duration::from_secs(3))
                        .send()
                        .await
                        .is_ok();

                    let label = if is_online {
                        "🟢 Ollama: Online"
                    } else {
                        "🔴 Ollama: Offline"
                    };

                    let _ = ollama_status_clone.set_text(label);

                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                }
            });

            TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().cloned().unwrap())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip(format!("GameStringer v{}", app_version))
                .on_menu_event(|app, event| {
                    match event.id.as_ref() {
                        // ── Finestra ──
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "hide" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.hide();
                            }
                        }

                        // ── Azioni Rapide — navigano a pagine specifiche ──
                        "quick_translate" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/ai-translator");
                            }
                        }
                        "screen_capture" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/ocr-translator");
                            }
                        }
                        "open_library" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/library");
                            }
                        }
                        "open_community" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/community-hub");
                            }
                        }
                        // ── Submenu Strumenti ──
                        "nav_translator" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/ai-translator");
                            }
                        }
                        "nav_batch" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/batch");
                            }
                        }
                        "nav_patcher" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/unity-patcher");
                            }
                        }
                        "nav_settings" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = app.emit("navigate", "/settings");
                            }
                        }

                        // ── Link Esterni ──
                        "github" => {
                            let _ = open::that("https://github.com/rouges78/GameStringer");
                        }
                        "report_bug" => {
                            let _ = open::that("https://github.com/rouges78/GameStringer/issues/new");
                        }

                        // ── Esci ──
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;

            // Intercetta la chiusura della finestra main → minimizza in tray
            if let Some(window) = app.get_webview_window("main") {
                let window_clone = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = window_clone.hide();
                    }
                });
            }
            
            println!("[TRAY] ✅ System Tray attivo — 12 voci menu + Ollama monitor");

            // ═══════════════════════════════════════════════════
            // SPLASH SCREEN — Usa splash.html da public/
            // ═══════════════════════════════════════════════════
            use tauri::WebviewUrl;
            let splash_window = tauri::WebviewWindowBuilder::new(
                app,
                "splash",
                WebviewUrl::App("/splash.html".into())
            )
            .title("GameStringer")
            .inner_size(420.0, 320.0)
            .resizable(false)
            .decorations(false)
            .center()
            .always_on_top(true)
            .skip_taskbar(true)
            .build();

            if let Ok(_splash) = splash_window {
                println!("[SPLASH] ✅ Splash creata, attendo segnale frontend...");
                
                // FALLBACK: chiudi splash automaticamente dopo 5 secondi
                let app_handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    println!("[SPLASH] ⏱️ Timeout 5s raggiunto, chiusura forzata splash...");
                    
                    // Mostra finestra principale
                    if let Some(main_window) = app_handle.get_webview_window("main") {
                        let _ = main_window.show();
                        let _ = main_window.set_focus();
                    }
                    
                    // Chiudi splash
                    if let Some(splash) = app_handle.get_webview_window("splash") {
                        let _ = splash.close();
                    }
                    
                    println!("[SPLASH] ✅ Splash chiusa via timeout fallback");
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
