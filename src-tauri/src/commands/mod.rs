// === Store integrations (cross-platform with #[cfg(windows)] for registry) ===
pub mod steam;
pub mod steam_enhanced;
pub mod epic;
pub mod epic_enhanced;
pub mod gog;
pub mod origin;
pub mod ubisoft;
pub mod battlenet;
pub mod itchio;
pub mod rockstar;
pub mod amazon;
pub mod xbox;
pub mod extra_stores;
pub mod translation_lookup;
pub mod library;
pub mod store_detection;
pub mod launcher;
pub mod steam_workshop;

// === Core features (cross-platform) ===
pub mod process_util;
pub mod download_verify;
pub mod extensions;
pub mod mod_profiles;
pub mod load_order;
pub mod game_exe;
pub mod games;
pub mod utilities;
pub mod patches;
pub mod dlc_manager;
pub mod profile_credentials;
#[allow(dead_code)]
pub mod profile_store_integration;
pub mod profiles;
pub mod profile_settings;
pub mod migration;
pub mod validation;
pub mod glossary;
pub mod translation_memory;
pub mod qa_check;
pub mod export_formats;
pub mod smart_glossary;
pub mod context_injection;
pub mod prediction_tool;
pub mod file_manager;
pub mod path_guard;
#[cfg(windows)]
pub mod translation_bridge;
#[cfg(not(windows))]
pub mod translation_bridge { pub use super::platform_stubs::translation_bridge_stubs::*; }
pub mod translation_api;
pub mod activity_history;
pub mod game_dictionaries;
pub mod updates;
pub mod image_cache;
pub mod backup;
pub mod audit_log;
pub mod secure_delete;
pub mod secure_storage;
pub mod store_account;
pub mod two_factor;
pub mod security;
pub mod global_hotkeys;
pub mod batch_processor;
pub mod community_hub;
pub mod project_export;
pub mod translation_diff;
pub mod translation_stats;
pub mod audio_patcher;
// Committato il 27/04/2026 e mai dichiarato qui: per tre mesi il file non è
// nemmeno stato compilato, mentre il frontend ne invocava i comandi.
// Vedi docs/maintenance/2026-07-26-moduli-rust-orfani.md
pub mod lip_sync;
pub mod offline_translation;
pub mod ollama_endpoint;
pub mod ollama_manager;
pub mod xunity_bridge;
pub mod system_monitor;
pub mod gspack;
#[allow(dead_code, unused_imports)]
pub mod notifications;

// === Shared utilities ===
pub mod encoding_utils;
// Elaborazione immagini nativa (crop/resize/JPEG) per il path VLM
pub mod image_process;

// === Game engine patchers (cross-platform, file-based) ===
pub mod unity_patcher;
pub mod font_installer;
pub mod unity_bundle;
pub mod unity_csv;
pub mod unity_asset_injector;
pub mod unity_localization;
pub mod unreal_patcher;
pub mod unreal_localization;
pub mod unreal_iostore;
pub mod danganronpa_patcher;
pub mod rpgmaker_patcher;
pub mod hendrix_csv_patcher;
pub mod renpy_patcher;
pub mod rpa_extractor;
pub mod wolfrpg_patcher;
pub mod tyranoscript_patcher;

// === Windows-only modules (memory injection, WinAPI OCR, screen capture) ===
#[cfg(windows)]
#[cfg(windows)]
pub mod anti_cheat;
#[cfg(windows)]
pub mod unity_injector;
#[cfg(windows)]
pub mod gs_hook_injector;
#[cfg(windows)]
pub mod ue_translator;
#[cfg(windows)]
pub mod screen_capture;
// Lettore dei fotogrammi pubblicati da gs-hook (contratto: gs_frame_share.h)
pub mod game_frame;
// Universal Injector: rilevazione engine + setup traduzione file-based (puro filesystem, cross-platform)
pub mod universal_injector;
// Auto-Hook Scanner (cross-platform, con stubs per non-Windows)
pub mod auto_hook;
// Unity .assets file manager (UABEA integration)
pub mod unity_assets;
// Parser SerializedFile Unity: estrazione strutturata dei TextAsset
pub mod unity_serialized;
// Reader header global-metadata.dat (versione metadata IL2CPP)
pub mod il2cpp_metadata;
// Game update tracker (Steam buildid + patch integrity)
pub mod game_update_tracker;
// GameTranslator.it community integration
pub mod gamestranslator_integration;
// repak wrapper (PAK creation via repak binary)
pub mod repak_wrapper;
// retoc wrapper (coppia .utoc/.ucas per la tripletta IoStore)
pub mod retoc_wrapper;
// RSS proxy (bypass CORS per feed news)
pub mod rss_proxy;
// Pianificatore di String it: ordina i metodi di traduzione per un gioco
pub mod translation_plan;
pub mod string_it_restore;
pub mod run_report;
pub mod write_guard;
// Lettore ad accesso casuale dei bundle UnityFS (data.unity3d)
pub mod unity_fs;
// Stringhe dentro gli oggetti dei file serializzati Unity (scene comprese)
pub mod unity_strings;
// Traduzione statica dei testi incorporati nelle scene Unity (metodo di String it)
pub mod unity_static;
// Tabelle delle lingue (DataTable) dei giochi Unreal senza .locres (metodo di String it)
pub mod unreal_language_table;
// Testi degli script di un gioco Unity, per la pre-traduzione di String it
pub mod unity_texts;
// Riconoscitore delle tabelle di localizzazione nei TextAsset Unity
pub mod unity_loc_tables;
// Rilevamento lingue gioco da file di localizzazione
pub mod game_lang_scan;
// Godot Engine PCK patcher
pub mod godot_patcher;
// GameMaker data.win string extractor & patcher
pub mod gamemaker_patcher;
/// Protezione dei codici di controllo GameMaker (`&`, `^6`, `\M0`, `/%`) durante
/// la traduzione. Il guard TypeScript non raggiunge il fast path, che è Rust.
pub mod gm_placeholder;
// Codec QOI variante GameMaker (chunk TXTR) — base di ADR-005, iniezione glifi
pub mod gm_qoi;
// Contenitore texture GameMaker (2zoq = QOI + BZip2) — secondo strato di ADR-005
pub mod gm_texture;
// Chunk FONT: tabella dei glifi — terzo strato di ADR-005
pub mod gm_font;
// Scelta dei donatori e disegno dei glifi — quarto strato di ADR-005
pub mod gm_glyph_inject;
// Rasterizzazione da TTF a bitmap binaria — quinto strato di ADR-005
pub mod gm_glyph_raster;
// Comando Tauri che mette insieme i cinque strati di ADR-005
pub mod gm_font_patcher;
// Visionaire Studio 5 .vis archive patcher
pub mod vis3;
pub mod visionaire_patcher;
pub mod game_write;
pub mod run_presence;
// CRI Middleware patcher (Persona, Yakuza, Tales of, Dragon Ball, Danganronpa V3)
pub mod cri_patcher;
// Universal PO/POT export/import for all game engines
pub mod po_export;
// Bethesda Engine patcher (BSA/BA2, STRINGS, ESP/ESM)
pub mod bethesda_patcher;
// Video Extractor (VMD, BIK, SMK, USM, ROQ — estrazione e conversione video da giochi)
pub mod video_extractor;

// === Linux stubs for Windows-only modules ===
#[cfg(not(windows))]
#[cfg(not(windows))]
pub mod anti_cheat { pub use super::platform_stubs::*; }
#[cfg(not(windows))]
pub mod unity_injector { pub use super::platform_stubs::*; }
#[cfg(not(windows))]
pub mod gs_hook_injector { pub use super::platform_stubs::*; }
#[cfg(not(windows))]
pub mod ue_translator { pub use super::platform_stubs::*; }
#[cfg(not(windows))]
pub mod screen_capture { pub use super::platform_stubs::*; }

// === Shared stubs for non-Windows platforms ===
#[cfg(not(windows))]
pub mod platform_stubs;
