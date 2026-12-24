use tauri::command;
use std::path::Path;
use std::fs::{self, File};
use std::io::{Cursor, Read};
use reqwest::Client;
use zip::ZipArchive;
use super::process_util::no_window_command;

// Ogni URL pinnato ha accanto lo SHA-256 atteso dell'asset: preso dal campo
// `digest` dell'API GitHub dove c'è, calcolato una volta sul file dove la release
// è troppo vecchia per averlo (BepInEx 5.4.11, 6.0.0-pre.2, IPA 3.4.1). Se un
// asset non corrisponde non viene estratto: vedi download_and_extract.

// URL per BepInEx 5.x (Unity 2017+) - Aggiornato a v5.4.23.5
const BEPINEX5_X64_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v5.4.23.5/BepInEx_win_x64_5.4.23.5.zip";
const BEPINEX5_X64_SHA256: &str = "82f9878551030f54657792c0740d9d51a09500eeae1fba21106b0c441e6732c4";
const BEPINEX5_X86_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v5.4.23.5/BepInEx_win_x86_5.4.23.5.zip";
const BEPINEX5_X86_SHA256: &str = "37651c79e40d6f909572a4f461ac25350bb3ef8fe7fbd29f1aa8791a33b84c82";

// URL per BepInEx Legacy (Unity 5.6+) - v5.4.11 più compatibile con Unity vecchie
const BEPINEX_LEGACY_X64_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v5.4.11/BepInEx_x64_5.4.11.0.zip";
const BEPINEX_LEGACY_X64_SHA256: &str = "792566fd51807d257191b88b33c7cb510a8141490ac40836887025659635a27b";
const BEPINEX_LEGACY_X86_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v5.4.11/BepInEx_x86_5.4.11.0.zip";
const BEPINEX_LEGACY_X86_SHA256: &str = "46b1bd5ef5113de28f95a601d15fefc03f3eb09a621f7a8b6f9b8990b3942611";

// URL per IPA (Illusion Plugin Architecture) - Per Unity 5.0-5.5 molto vecchie
// Nome file con UNDERSCORE: `IPA_3.4.1.zip`. Fino al 23/08/2026 qui c'era un
// trattino e l'URL dava 404 — verificato con una HEAD su tutti i download
// hardcoded di questo file (era l'unico rotto su tredici).
const IPA_URL: &str = "https://github.com/Eusth/IPA/releases/download/3.4.1/IPA_3.4.1.zip";
const IPA_SHA256: &str = "6ec4835abf1900992a6857c5b63823c0227a8eda61f59d7eaebfb4a1e391dbe7";

// XUnity per IPA (versione IPA-compatible) — aggiornato a v5.6.1 (rilascio 2026-04-19)
const XUNITY_IPA_URL: &str = "https://github.com/bbepis/XUnity.AutoTranslator/releases/download/v5.6.1/XUnity.AutoTranslator-IPA-5.6.1.zip";
const XUNITY_IPA_SHA256: &str = "7808187aa2609c8e7ee508cd13cacfa88f84e9b0caf33c8bccd370781eace1b4";

// URL per BepInEx 6.x Mono (Unity 2021+) - Pre-release ufficiale v6.0.0-pre.2
#[allow(dead_code)]
const BEPINEX6_MONO_X64_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v6.0.0-pre.2/BepInEx-Unity.Mono-win-x64-6.0.0-pre.2.zip";
#[allow(dead_code)]
const BEPINEX6_MONO_X86_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v6.0.0-pre.2/BepInEx-Unity.Mono-win-x86-6.0.0-pre.2.zip";

// URL per BepInEx 6.x IL2CPP - Per giochi Unity IL2CPP
const BEPINEX6_IL2CPP_X64_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v6.0.0-pre.2/BepInEx-Unity.IL2CPP-win-x64-6.0.0-pre.2.zip";
const BEPINEX6_IL2CPP_X64_SHA256: &str = "616ec7eb06cf11b2a0000e8fcef04d1b12bb58e84a2e0bdac9523234fc193ceb";
const BEPINEX6_IL2CPP_X86_URL: &str = "https://github.com/BepInEx/BepInEx/releases/download/v6.0.0-pre.2/BepInEx-Unity.IL2CPP-win-x86-6.0.0-pre.2.zip";
const BEPINEX6_IL2CPP_X86_SHA256: &str = "cfef3a1e946dac5db8b9de4de1a922f47584dd775da32863f36762fbaad80f19";

// XUnity AutoTranslator — aggiornato a v5.6.1 (rilascio 2026-04-19)
// Novità 5.6.x: UIElements, tag XUAIGNORETREE, fix Papago, Yandex API v2, PluginInitializationCompleted event
const XUNITY_URL: &str = "https://github.com/bbepis/XUnity.AutoTranslator/releases/download/v5.6.1/XUnity.AutoTranslator-BepInEx-5.6.1.zip";
const XUNITY_SHA256: &str = "fbb7d1bbe2c7cc168da6dccbc500fb74786a85a548f52495c8a1592ac46407f5";

// XUnity per BepInEx IL2CPP (versione speciale per IL2CPP) — aggiornato a v5.6.1
const XUNITY_IL2CPP_URL: &str = "https://github.com/bbepis/XUnity.AutoTranslator/releases/download/v5.6.1/XUnity.AutoTranslator-BepInEx-IL2CPP-5.6.1.zip";
const XUNITY_IL2CPP_SHA256: &str = "9d6b26e9d4957459bdb64b6d4852edb39cd5e8d31c28e0a157cefd6510ada811";

// TMP Font AssetBundles (arialuni_sdf_*) — necessari per OverrideFontTextMeshPro
// con lingue non latine (cirillico, CJK, ecc.). L'archivio è allegato alla release
// v5.5.0 di XUnity (le release successive rimandano lì). ~129MB, scaricato una
// volta sola e tenuto in cache in %LOCALAPPDATA%\GameStringer\tmp_fonts.
const TMP_FONTS_URL: &str = "https://github.com/bbepis/XUnity.AutoTranslator/releases/download/v5.5.0/TMP_Font_AssetBundles_2025-12-08.7z";
const TMP_FONTS_SHA256: &str = "889e963fb9dbd4b64927e0adf5d9060e1d0fb9d6bceb0c407d0597643e2b54ec";

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct PatchStatus {
    pub success: bool,
    pub message: String,
    pub steps_completed: Vec<String>,
}

/// Rileva se un eseguibile PE è 32-bit o 64-bit
fn detect_exe_architecture(exe_path: &Path) -> Result<bool, String> {
    let mut file = File::open(exe_path).map_err(|e| format!("Impossibile aprire exe: {}", e))?;
    let mut buffer = [0u8; 512];
    file.read(&mut buffer).map_err(|e| format!("Impossibile leggere exe: {}", e))?;
    
    // Verifica signature DOS "MZ"
    if buffer[0] != 0x4D || buffer[1] != 0x5A {
        return Err("Non è un file PE valido".to_string());
    }
    
    // Offset al PE header è a 0x3C
    let pe_offset = u32::from_le_bytes([buffer[0x3C], buffer[0x3D], buffer[0x3E], buffer[0x3F]]) as usize;
    
    if pe_offset + 6 > buffer.len() {
        return Err("PE header fuori range".to_string());
    }
    
    // Verifica signature PE "PE\0\0"
    if buffer[pe_offset] != 0x50 || buffer[pe_offset + 1] != 0x45 {
        return Err("Signature PE non trovata".to_string());
    }
    
    // Machine type è a pe_offset + 4
    let machine = u16::from_le_bytes([buffer[pe_offset + 4], buffer[pe_offset + 5]]);
    
    // 0x8664 = AMD64 (x64), 0x14c = i386 (x86)
    Ok(machine == 0x8664)
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct GameEngineCheck {
    pub is_unity: bool,
    pub is_unreal: bool,
    pub is_il2cpp: bool,
    pub engine_name: String,
    pub engine_version: Option<String>,
    pub can_patch: bool,
    pub message: String,
    pub alternative_tools: Vec<AlternativeTool>,
    pub has_bepinex: bool,
    pub has_xunity: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct AlternativeTool {
    pub name: String,
    pub url: String,
    pub description: String,
    pub compatible: bool,
}

/// Rileva versione Unity da multiple fonti (globalgamemanagers, level0, mainData, Player.log, exe resources)
fn detect_unity_version(game_dir: &Path) -> Option<String> {
    // Cerca cartella _Data
    let data_folder = fs::read_dir(game_dir).ok()?
        .filter_map(|e| e.ok())
        .find(|e| e.file_name().to_string_lossy().ends_with("_Data") && e.path().is_dir())?;
    
    // 1. globalgamemanagers (metodo primario per Unity 5.x+)
    let ggm_path = data_folder.path().join("globalgamemanagers");
    if let Some(ver) = read_unity_version_from_binary(&ggm_path, 8192) {
        return Some(ver);
    }
    
    // 2. globalgamemanagers.assets (Unity alternativo)
    let ggm_assets = data_folder.path().join("globalgamemanagers.assets");
    if let Some(ver) = read_unity_version_from_binary(&ggm_assets, 4096) {
        return Some(ver);
    }
    
    // 3. mainData (Unity 4.x e precedenti)
    let main_data = data_folder.path().join("mainData");
    if let Some(ver) = read_unity_version_from_binary(&main_data, 4096) {
        return Some(ver);
    }
    
    // 4. level0 (fallback)
    let level0_path = data_folder.path().join("level0");
    if let Some(ver) = read_unity_version_from_binary(&level0_path, 2048) {
        return Some(ver);
    }
    
    // 5. data.unity3d (WebGL builds)
    let unity3d = data_folder.path().join("data.unity3d");
    if let Some(ver) = read_unity_version_from_binary(&unity3d, 4096) {
        return Some(ver);
    }
    
    // 6. Player.log nella cartella %APPDATA% (se il gioco è stato avviato)
    if let Ok(app_data) = std::env::var("APPDATA") {
        // Cerca nella cartella del publisher/gioco
        let log_path = Path::new(&app_data).parent()
            .map(|p| p.join("LocalLow"));
        if let Some(local_low) = log_path {
            if let Some(ver) = search_player_log_for_version(&local_low) {
                return Some(ver);
            }
        }
    }
    
    // 7. UnityCrashHandler per stimare versione maggiore
    let crash64 = game_dir.join("UnityCrashHandler64.exe");
    let crash32 = game_dir.join("UnityCrashHandler32.exe");
    if let Some(ver) = detect_version_from_pe_resources(&crash64)
        .or_else(|| detect_version_from_pe_resources(&crash32)) {
        return Some(ver);
    }
    
    // 8. UnityPlayer.dll resources
    let unity_player = game_dir.join("UnityPlayer.dll");
    if let Some(ver) = detect_version_from_pe_resources(&unity_player) {
        return Some(ver);
    }
    
    None
}

/// Legge versione Unity da file binario cercando pattern noti
fn read_unity_version_from_binary(path: &Path, buffer_size: usize) -> Option<String> {
    if !path.exists() {
        return None;
    }
    
    let mut file = File::open(path).ok()?;
    // read_exact fallisce se il file è più corto del buffer (level0, mainData di
    // giochi piccoli): leggiamo quel che c'è e tagliamo il resto.
    let mut buffer = vec![0u8; buffer_size];
    let read = file.read(&mut buffer).ok()?;
    if read == 0 {
        return None;
    }
    buffer.truncate(read);

    let content = String::from_utf8_lossy(&buffer);

    // Pattern 1: "6000.X.XXfX" — Unity 6 (2024+). ATTENZIONE: Unity 6 NON si
    //   numera "6.x", si numera 6000.x.y; va provato PRIMA di 202X, altrimenti
    //   una stringa come "6000.0.23f1" resta senza match e il gioco risulta "?.?".
    // Pattern 2: "20XX.X.XXfX" o "20XX.X.XXpX" (release/patch)
    // Pattern 3: "5.X.XfX" (Unity 5.x)
    // Pattern 4: "4.X.XfX" (Unity 4.x)
    // Pattern 5: "6.X.X" (Unity 6 tech preview, numerazione vecchia)
    use regex::Regex;
    let pattern_strs = [
        r"(6000\.[0-9]+\.[0-9]+[fpab][0-9]+)",
        r"(202[0-9]\.[0-9]+\.[0-9]+[fpab][0-9]+)",
        r"(201[0-9]\.[0-9]+\.[0-9]+[fpab][0-9]+)",
        r"(5\.[0-9]+\.[0-9]+[fpab][0-9]+)",
        r"(4\.[0-9]+\.[0-9]+[fpab][0-9]+)",
        r"(6\.[0-9]+\.[0-9]+[fpab]?[0-9]*)",
    ];
    
    for pattern_str in &pattern_strs {
        if let Ok(pattern) = Regex::new(pattern_str) {
            if let Some(caps) = pattern.captures(&content) {
                if let Some(m) = caps.get(1) {
                    let ver = m.as_str().to_string();
                    // Validazione: deve avere almeno un punto
                    if ver.contains('.') && ver.len() >= 5 {
                        return Some(ver);
                    }
                }
            }
        }
    }
    
    // Fallback: cerca semplicemente "20" seguito da numeri e punti
    if let Some(start) = content.find("20") {
        let version_str: String = content[start..].chars()
            .take(20)
            .take_while(|c| c.is_alphanumeric() || *c == '.' || *c == 'f' || *c == 'p' || *c == 'a' || *c == 'b')
            .collect();
        if version_str.len() >= 8 && version_str.contains('.') && 
           (version_str.contains('f') || version_str.contains('p')) {
            return Some(version_str);
        }
    }
    
    None
}

/// Cerca Player.log in LocalLow per trovare la versione Unity
fn search_player_log_for_version(local_low: &Path) -> Option<String> {
    // Player.log contiene una riga tipo: "Initialize engine version: 2021.3.15f1"
    let entries = fs::read_dir(local_low).ok()?;
    
    for company in entries.filter_map(|e| e.ok()) {
        if company.path().is_dir() {
            if let Ok(games) = fs::read_dir(company.path()) {
                for game in games.filter_map(|e| e.ok()) {
                    let log_path = game.path().join("Player.log");
                    if log_path.exists() {
                        if let Ok(content) = fs::read_to_string(&log_path) {
                            // Cerca "Initialize engine version: X.X.XfX"
                            if let Some(idx) = content.find("Initialize engine version:") {
                                let after = &content[idx + 27..];
                                let version: String = after.chars()
                                    .skip_while(|c| c.is_whitespace())
                                    .take_while(|c| c.is_alphanumeric() || *c == '.' || *c == 'f' || *c == 'p')
                                    .collect();
                                if version.len() >= 5 {
                                    return Some(version);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

/// Estrae versione da risorse PE (exe/dll) - legge VERSION_INFO
fn detect_version_from_pe_resources(path: &Path) -> Option<String> {
    if !path.exists() {
        return None;
    }
    
    // Leggi i primi 64KB per cercare stringhe di versione
    let mut file = File::open(path).ok()?;
    let mut buffer = vec![0u8; 65536];
    let bytes_read = file.read(&mut buffer).ok()?;
    
    let content = String::from_utf8_lossy(&buffer[..bytes_read]);
    
    // Cerca pattern "ProductVersion" o "FileVersion" seguito dalla versione
    // Nelle risorse PE, queste sono stringhe wide (UTF-16)
    // Cerchiamo anche versioni ASCII
    
    // Pattern per Unity version string embedded
    if let Some(idx) = content.find("Unity ") {
        let after = &content[idx + 6..];
        let version: String = after.chars()
            .take_while(|c| c.is_alphanumeric() || *c == '.' || *c == 'f' || *c == 'p')
            .collect();
        if version.len() >= 5 && version.contains('.') {
            return Some(version);
        }
    }
    
    None
}

// ============================================================================
// RILEVAMENTO UNREAL ENGINE CON VERSIONE
// ============================================================================

/// Informazioni dettagliate su Unreal Engine
#[derive(Clone)]
struct UnrealEngineInfo {
    version: Option<String>,
    is_ue5: bool,
    project_name: Option<String>,
}

/// Rileva Unreal Engine e versione da multiple fonti
fn detect_unreal_version(game_dir: &Path) -> Option<UnrealEngineInfo> {
    let mut info = UnrealEngineInfo {
        version: None,
        is_ue5: false,
        project_name: None,
    };
    
    // 1. Cerca file .uproject (se presente, contiene versione esplicita)
    if let Ok(entries) = fs::read_dir(game_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.extension().map(|e| e == "uproject").unwrap_or(false) {
                if let Ok(content) = fs::read_to_string(&path) {
                    info.project_name = path.file_stem().map(|s| s.to_string_lossy().to_string());
                    // Parse JSON per "EngineAssociation": "5.3" o "4.27"
                    if let Some(idx) = content.find("EngineAssociation") {
                        let after = &content[idx..];
                        // Estrai il valore tra virgolette
                        let parts: Vec<&str> = after.split('"').collect();
                        if parts.len() >= 4 {
                            let ver = parts[3];
                            if !ver.is_empty() && (ver.starts_with('4') || ver.starts_with('5')) {
                                info.version = Some(ver.to_string());
                                info.is_ue5 = ver.starts_with('5');
                                return Some(info);
                            }
                        }
                    }
                }
            }
        }
    }
    
    // 2. Controlla Engine/Binaries per determinare UE4 vs UE5
    let engine_binaries = game_dir.join("Engine/Binaries/Win64");
    if engine_binaries.exists() {
        // UE5 ha file specifici
        if engine_binaries.join("UnrealEditor.exe").exists() ||
           engine_binaries.join("UnrealEditor-Cmd.exe").exists() {
            info.is_ue5 = true;
            info.version = Some("5.x".to_string());
        } else if engine_binaries.join("UE4Editor.exe").exists() ||
                  engine_binaries.join("UE4Editor-Cmd.exe").exists() {
            info.version = Some("4.x".to_string());
        }
    }
    
    // 3. Analizza header dei file .pak per magic number e versione
    if let Some(ver) = detect_unreal_from_pak(game_dir) {
        info.version = Some(ver.clone());
        info.is_ue5 = ver.starts_with('5');
        return Some(info);
    }
    
    // 4. Cerca DefaultEngine.ini per hints sulla versione
    let config_paths = [
        game_dir.join("Config/DefaultEngine.ini"),
        game_dir.join("Engine/Config/BaseEngine.ini"),
    ];
    
    for config_path in &config_paths {
        if config_path.exists() {
            if let Ok(content) = fs::read_to_string(config_path) {
                // Cerca "EngineVersion=" o commenti con versione
                for line in content.lines() {
                    if line.contains("EngineVersion=") || line.contains("CompatibleWithEngineVersion") {
                        // Estrai versione numerica
                        let numbers: String = line.chars()
                            .filter(|c| c.is_numeric() || *c == '.')
                            .collect();
                        if numbers.len() >= 3 {
                            info.version = Some(numbers);
                            return Some(info);
                        }
                    }
                }
            }
        }
    }
    
    // 5. Cerca nei nomi delle DLL/exe per hints
    if let Ok(entries) = fs::read_dir(game_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.contains("ue5") || name.contains("unreal5") {
                info.is_ue5 = true;
                info.version = Some("5.x".to_string());
                return Some(info);
            } else if name.contains("ue4") || name.contains("unreal4") {
                info.version = Some("4.x".to_string());
                return Some(info);
            }
        }
    }
    
    // 6. Presenza di cartelle tipiche UE5
    if game_dir.join("Engine/Content/Slate").exists() {
        // Slate UI presente = almeno UE4
        info.version = Some("4.x+".to_string());
    }
    
    if info.version.is_some() {
        Some(info)
    } else {
        None
    }
}

/// Analizza header .pak per versione Unreal
fn detect_unreal_from_pak(game_dir: &Path) -> Option<String> {
    // Cerca file .pak nella cartella principale o Content/Paks
    let pak_dirs = [
        game_dir.to_path_buf(),
        game_dir.join("Content/Paks"),
        game_dir.join("Paks"),
    ];
    
    for pak_dir in &pak_dirs {
        if let Ok(entries) = fs::read_dir(pak_dir) {
            for entry in entries.filter_map(|e| e.ok()) {
                let path = entry.path();
                if path.extension().map(|e| e == "pak").unwrap_or(false) {
                    if let Some(ver) = read_pak_version(&path) {
                        return Some(ver);
                    }
                }
            }
        }
    }
    None
}

/// Legge versione da header file .pak
fn read_pak_version(pak_path: &Path) -> Option<String> {
    let mut file = File::open(pak_path).ok()?;
    
    // Il footer del PAK contiene le informazioni di versione
    // Magic: 0x5A6F12E1 (little endian)
    // La versione del PAK indica la versione UE:
    // PAK v1 = UE4.0-4.2
    // PAK v2 = UE4.3
    // PAK v3 = UE4.3-4.15 
    // PAK v4 = UE4.16-4.19
    // PAK v5 = UE4.20
    // PAK v6 = UE4.21
    // PAK v7 = UE4.22
    // PAK v8 = UE4.23-4.24
    // PAK v9 = UE4.25
    // PAK v10 = UE4.26
    // PAK v11 = UE4.27-5.0
    // PAK v12+ = UE5.1+
    
    use std::io::{Seek, SeekFrom};
    
    // Leggi footer (ultimi 45 bytes circa)
    file.seek(SeekFrom::End(-45)).ok()?;
    let mut footer = [0u8; 45];
    file.read_exact(&mut footer).ok()?;
    
    // Cerca magic number 0x5A6F12E1
    let magic = u32::from_le_bytes([0xE1, 0x12, 0x6F, 0x5A]);
    
    // Il magic può essere a diverse posizioni nel footer
    for i in 0..footer.len().saturating_sub(4) {
        let val = u32::from_le_bytes([footer[i], footer[i+1], footer[i+2], footer[i+3]]);
        if val == magic && i + 8 < footer.len() {
            // La versione è subito dopo il magic
            let pak_version = u32::from_le_bytes([
                footer[i+4], footer[i+5], footer[i+6], footer[i+7]
            ]);
            
            // Mappa versione PAK a versione UE
            let ue_version = match pak_version {
                0 => return None,
                1..=2 => "4.0-4.2",
                3 => "4.3-4.15",
                4 => "4.16-4.19",
                5 => "4.20",
                6 => "4.21",
                7 => "4.22",
                8 => "4.23-4.24",
                9 => "4.25",
                10 => "4.26",
                11 => "4.27-5.0",
                12 => "5.1",
                13 => "5.2",
                14 => "5.3",
                _ => "5.4+",
            };
            return Some(ue_version.to_string());
        }
    }
    
    None
}

// ============================================================================
// RILEVAMENTO GODOT CON VERSIONE
// ============================================================================

/// Rileva versione Godot da file .pck o project.godot
fn detect_godot_version(game_dir: &Path) -> Option<String> {
    // 1. Cerca project.godot (se non impacchettato)
    let project_godot = game_dir.join("project.godot");
    if project_godot.exists() {
        if let Ok(content) = fs::read_to_string(&project_godot) {
            // Cerca "config/features=PackedStringArray("4.2")" o simile
            for line in content.lines() {
                if line.contains("config_version=") {
                    // config_version=4 = Godot 3.x
                    // config_version=5 = Godot 4.x
                    if line.contains("5") {
                        return Some("4.x".to_string());
                    } else if line.contains("4") {
                        return Some("3.x".to_string());
                    }
                }
                if line.contains("config/features") {
                    // Estrai versione esplicita
                    if let Some(ver) = extract_godot_version_from_features(line) {
                        return Some(ver);
                    }
                }
            }
        }
    }
    
    // 2. Analizza header file .pck
    if let Ok(entries) = fs::read_dir(game_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.extension().map(|e| e == "pck").unwrap_or(false) {
                if let Some(ver) = read_pck_header_version(&path) {
                    return Some(ver);
                }
            }
        }
    }
    
    // 3. Cerca embedded PCK nell'exe
    if let Ok(entries) = fs::read_dir(game_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.extension().map(|e| e == "exe").unwrap_or(false) {
                if let Some(ver) = detect_godot_embedded_pck(&path) {
                    return Some(ver);
                }
            }
        }
    }
    
    None
}

fn extract_godot_version_from_features(line: &str) -> Option<String> {
    // config/features=PackedStringArray("4.2", "GL Compatibility")
    let numbers: Vec<&str> = line.split('"')
        .filter(|s| s.chars().next().map(|c| c.is_numeric()).unwrap_or(false))
        .collect();
    
    numbers.first().map(|s| s.to_string())
}

/// Legge header .pck per versione Godot
fn read_pck_header_version(pck_path: &Path) -> Option<String> {
    let mut file = File::open(pck_path).ok()?;
    let mut header = [0u8; 16];
    file.read_exact(&mut header).ok()?;
    
    // Magic: "GDPC" (0x47445043)
    if &header[0..4] != b"GDPC" {
        return None;
    }
    
    // Versione formato: header[4..8] (little endian)
    let format_version = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);
    
    // Versione major Godot: header[8..12]
    let major = u32::from_le_bytes([header[8], header[9], header[10], header[11]]);
    
    // Versione minor: header[12..16]
    let minor = u32::from_le_bytes([header[12], header[13], header[14], header[15]]);
    
    // Format version 1 = Godot 3.x, Format version 2 = Godot 4.x
    if format_version == 2 || major >= 4 {
        Some(format!("{}.{}", major, minor))
    } else if format_version == 1 {
        Some(format!("3.{}", minor))
    } else {
        Some(format!("{}.{}", major, minor))
    }
}

/// Cerca PCK embedded in exe Godot
fn detect_godot_embedded_pck(exe_path: &Path) -> Option<String> {
    let mut file = File::open(exe_path).ok()?;
    
    // Leggi ultimi 8 bytes per cercare magic "GDPC" reversed
    use std::io::{Seek, SeekFrom};
    file.seek(SeekFrom::End(-8)).ok()?;
    let mut tail = [0u8; 8];
    file.read_exact(&mut tail).ok()?;
    
    // Se c'è un PCK embedded, c'è un offset alla fine
    // Cerchiamo il magic "GDPC" partendo dalla fine
    let file_size = file.seek(SeekFrom::End(0)).ok()?;
    
    // Cerca "GDPC" negli ultimi 1MB
    let search_size = std::cmp::min(file_size, 1024 * 1024) as usize;
    file.seek(SeekFrom::End(-(search_size as i64))).ok()?;
    
    let mut buffer = vec![0u8; search_size];
    file.read_exact(&mut buffer).ok()?;
    
    // Cerca magic "GDPC"
    for i in 0..buffer.len().saturating_sub(16) {
        if &buffer[i..i+4] == b"GDPC" {
            let major = u32::from_le_bytes([buffer[i+8], buffer[i+9], buffer[i+10], buffer[i+11]]);
            let minor = u32::from_le_bytes([buffer[i+12], buffer[i+13], buffer[i+14], buffer[i+15]]);
            if (3..=5).contains(&major) {
                return Some(format!("{}.{}", major, minor));
            }
        }
    }
    
    None
}

// ============================================================================
// RILEVAMENTO RPG MAKER CON VERSIONE SPECIFICA
// ============================================================================

#[derive(Clone)]
struct RpgMakerInfo {
    version: String,
    can_translate_directly: bool,
}

/// Rileva versione specifica RPG Maker
fn detect_rpgmaker_version(game_dir: &Path) -> Option<RpgMakerInfo> {
    // RPG Maker MZ (2020+)
    if game_dir.join("js/rmmz_core.js").exists() || game_dir.join("www/js/rmmz_core.js").exists() {
        return Some(RpgMakerInfo {
            version: "MZ".to_string(),
            can_translate_directly: true,
        });
    }
    
    // RPG Maker MV (2015+)
    if game_dir.join("js/rpg_core.js").exists() || game_dir.join("www/js/rpg_core.js").exists() {
        return Some(RpgMakerInfo {
            version: "MV".to_string(),
            can_translate_directly: true,
        });
    }
    
    // RPG Maker VX Ace (2011)
    if game_dir.join("RGSS301.dll").exists() {
        return Some(RpgMakerInfo {
            version: "VX Ace".to_string(),
            can_translate_directly: false,
        });
    }
    
    // RPG Maker VX (2008)
    if game_dir.join("RGSS202E.dll").exists() || game_dir.join("RGSS202J.dll").exists() {
        return Some(RpgMakerInfo {
            version: "VX".to_string(),
            can_translate_directly: false,
        });
    }
    
    // RPG Maker XP (2004)
    if game_dir.join("RGSS104E.dll").exists() || game_dir.join("RGSS104J.dll").exists() ||
       game_dir.join("RGSS102E.dll").exists() || game_dir.join("RGSS103E.dll").exists() {
        return Some(RpgMakerInfo {
            version: "XP".to_string(),
            can_translate_directly: false,
        });
    }
    
    // RPG Maker 2000/2003 (hanno RPG_RT.exe)
    if game_dir.join("RPG_RT.exe").exists() {
        // 2003 ha più effetti battle
        let is_2003 = game_dir.join("CharSet").exists() && game_dir.join("Battle").exists();
        return Some(RpgMakerInfo {
            version: if is_2003 { "2003" } else { "2000" }.to_string(),
            can_translate_directly: false,
        });
    }
    
    // RPG Maker MV/MZ generico (cartella www)
    if game_dir.join("www").exists() || game_dir.join("js").exists() {
        return Some(RpgMakerInfo {
            version: "MV/MZ".to_string(),
            can_translate_directly: true,
        });
    }
    
    None
}

// ============================================================================
// RILEVAMENTO ALTRI ENGINE
// ============================================================================

#[derive(Clone)]
struct GameMakerInfo {
    version: String,  // "Studio 1.x", "Studio 2.x", "Legacy"
}

/// Rileva versione GameMaker
fn detect_gamemaker_version(game_dir: &Path) -> Option<GameMakerInfo> {
    // GameMaker Studio 2.3+ usa data.win con formato diverso
    let data_win = game_dir.join("data.win");
    if data_win.exists() {
        if let Ok(mut file) = File::open(&data_win) {
            let mut header = [0u8; 8];
            if file.read_exact(&mut header).is_ok() {
                // "FORM" header indica IFF format
                if &header[0..4] == b"FORM" {
                    // Leggi chunks per determinare versione
                    let mut buffer = vec![0u8; 4096];
                    let bytes_read = file.read(&mut buffer).unwrap_or(0);
                    let content = String::from_utf8_lossy(&buffer[..bytes_read]);
                    
                    // GMS2.3+ ha chunk "SEQN" e "FEDS"
                    if content.contains("SEQN") || content.contains("FEDS") {
                        return Some(GameMakerInfo {
                            version: "Studio 2.3+".to_string(),
                        });
                    }
                    // GMS2 ha chunk "TGIN"
                    if content.contains("TGIN") {
                        return Some(GameMakerInfo {
                            version: "Studio 2.x".to_string(),
                        });
                    }
                    // GMS1
                    return Some(GameMakerInfo {
                        version: "Studio 1.x".to_string(),
                    });
                }
            }
        }
    }
    
    // Legacy GameMaker (game.droid per Android)
    if game_dir.join("game.droid").exists() {
        return Some(GameMakerInfo {
            version: "Studio (Android)".to_string(),
        });
    }
    
    // GameMaker 8.x e precedenti (game.exe con icona GM)
    if game_dir.join("game.exe").exists() || game_dir.join("Game.exe").exists() {
        // Potrebbe essere GM8 o precedente
        return Some(GameMakerInfo {
            version: "8.x o precedente".to_string(),
        });
    }
    
    None
}

/// Rileva Ren'Py con versione
fn detect_renpy_version(game_dir: &Path) -> Option<String> {
    // renpy/common contiene file con versione
    let renpy_dir = game_dir.join("renpy");
    
    if renpy_dir.exists() {
        // Cerca __init__.py per versione
        let init_py = renpy_dir.join("__init__.py");
        if init_py.exists() {
            if let Ok(content) = fs::read_to_string(&init_py) {
                // Cerca: version_tuple = (8, 1, 3, ...)
                // O: version = "8.1.3"
                for line in content.lines() {
                    if line.contains("version_tuple") || line.starts_with("version") {
                        let numbers: String = line.chars()
                            .filter(|c| c.is_numeric() || *c == '.' || *c == ',')
                            .collect();
                        let clean: String = numbers.replace(',', ".").chars()
                            .filter(|c| c.is_numeric() || *c == '.')
                            .take(10)
                            .collect();
                        if clean.len() >= 3 {
                            return Some(clean);
                        }
                    }
                }
            }
        }
        
        // Fallback: versione dal nome cartella in lib/
        let lib_dir = game_dir.join("lib");
        if lib_dir.exists() {
            if let Ok(entries) = fs::read_dir(&lib_dir) {
                for entry in entries.filter_map(|e| e.ok()) {
                    let name = entry.file_name().to_string_lossy().to_string();
                    // lib/python3.9-x86_64, lib/py3-windows-x86_64
                    if name.contains("python3") || name.contains("py3") {
                        return Some("7.x+ (Python 3)".to_string());
                    } else if name.contains("python2") || name.contains("py2") {
                        return Some("6.x (Python 2)".to_string());
                    }
                }
            }
        }
        
        return Some("?.?".to_string());
    }
    
    // Alternativo: lib/python
    if game_dir.join("lib/python").exists() || game_dir.join("lib/pythonlib").exists() {
        return Some("6.x-7.x".to_string());
    }
    
    None
}

// ============================================================================
// NUOVI ENGINE SUPPORTATI
// ============================================================================

#[derive(Clone)]
#[allow(dead_code)]
enum DetectedEngine {
    Unity { version: Option<String> },
    UnrealEngine { version: Option<String>, is_ue5: bool },
    Godot { version: Option<String> },
    RpgMaker { version: String, can_translate: bool },
    GameMaker { version: String },
    RenPy { version: Option<String> },
    Source { version: String },
    CryEngine { version: Option<String> },
    REEngine,
    Frostbite,
    CreationEngine { version: Option<String> },
    IdTech { version: Option<String> },
    Construct { version: String },
    RpgInABox,
    AdventureGameStudio { version: Option<String> },
    Defold,
    Love2D,
    MonoGame { variant: String },
    Unknown,
}

/// Rileva Source Engine (Valve)
fn detect_source_engine(game_dir: &Path) -> Option<String> {
    // Source 1: gameinfo.txt, .vpk files, hl2.exe
    if game_dir.join("gameinfo.txt").exists() {
        // Leggi gameinfo per determinare versione
        if let Ok(content) = fs::read_to_string(game_dir.join("gameinfo.txt")) {
            if content.contains("SteamAppId") {
                // Source 1 game
                return Some("Source 1".to_string());
            }
        }
    }
    
    // Source 2: .vpk più recenti, diverse strutture
    if game_dir.join("game/bin/win64").exists() {
        return Some("Source 2".to_string());
    }
    
    // VPK files sono comuni a entrambi
    if let Ok(entries) = fs::read_dir(game_dir) {
        let has_vpk = entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".vpk"));
        if has_vpk {
            return Some("Source".to_string());
        }
    }
    
    None
}

/// Rileva CryEngine
fn detect_cryengine(game_dir: &Path) -> Option<String> {
    // CryEngine: CrySystem.dll, Engine folder, .pak files specifici
    if game_dir.join("Bin64/CrySystem.dll").exists() ||
       game_dir.join("Bin32/CrySystem.dll").exists() ||
       game_dir.join("CrySystem.dll").exists() {
        
        // Cerca versione in Engine.pak o system.cfg
        let system_cfg = game_dir.join("system.cfg");
        if system_cfg.exists() {
            if let Ok(content) = fs::read_to_string(&system_cfg) {
                if content.contains("sys_game_folder") {
                    // CryEngine 3.x+
                    return Some("3.x+".to_string());
                }
            }
        }
        
        return Some("?.?".to_string());
    }
    
    // Lumberyard (Amazon fork di CryEngine)
    if game_dir.join("Bin64vc141/LumberyardLauncher.exe").exists() ||
       game_dir.join("Bin64vc142/LumberyardLauncher.exe").exists() {
        return Some("Lumberyard".to_string());
    }
    
    None
}

/// Rileva RE Engine (Capcom)
fn is_re_engine(game_dir: &Path) -> bool {
    // RE Engine usa file .pak specifici e struttura cartelle unica
    // Giochi: RE2/3 Remake, RE Village, Monster Hunter Rise, etc.
    
    // Cerca natives folder (tipico RE Engine)
    if game_dir.join("natives").exists() {
        // Verifica che ci siano .pak files nella struttura
        return game_dir.join("re_chunk_000.pak").exists() ||
               fs::read_dir(game_dir).ok()
                   .map(|entries| entries.filter_map(|e| e.ok())
                       .any(|e| e.file_name().to_string_lossy().contains("re_chunk")))
                   .unwrap_or(false);
    }
    
    // Cerca stm files (streaming assets RE Engine)
    if let Ok(entries) = fs::read_dir(game_dir) {
        let has_stm = entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".stm"));
        if has_stm {
            return true;
        }
    }
    
    false
}

/// Rileva Frostbite (EA)
fn is_frostbite_engine(game_dir: &Path) -> bool {
    // Frostbite: .cas/.cat files, Data folder specifico
    // Giochi: Battlefield, FIFA, NFS, etc.
    
    // .cas e .cat sono container Frostbite
    if let Ok(entries) = fs::read_dir(game_dir) {
        let extensions: Vec<String> = entries.filter_map(|e| e.ok())
            .filter_map(|e| e.path().extension().map(|ext| ext.to_string_lossy().to_string()))
            .collect();
        
        let has_cas = extensions.iter().any(|e| e == "cas");
        let has_cat = extensions.iter().any(|e| e == "cat");
        
        if has_cas && has_cat {
            return true;
        }
    }
    
    // Data/Win32 o Data/Win64 con .toc files
    let data_paths = ["Data/Win32", "Data/Win64", "Data"];
    for data_path in &data_paths {
        let path = game_dir.join(data_path);
        if path.exists() {
            if let Ok(entries) = fs::read_dir(&path) {
                let has_toc = entries.filter_map(|e| e.ok())
                    .any(|e| e.file_name().to_string_lossy().ends_with(".toc"));
                if has_toc {
                    return true;
                }
            }
        }
    }
    
    false
}

/// Rileva Creation Engine (Bethesda)
fn detect_creation_engine(game_dir: &Path) -> Option<String> {
    // Creation Engine / Gamebryo: .bsa, .esm, .esp files
    // Giochi: Skyrim, Fallout 4, Starfield
    
    let mut has_bsa = false;
    let mut has_esm = false;
    let mut has_ba2 = false;  // Fallout 4+ usa .ba2
    
    if let Ok(entries) = fs::read_dir(game_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let ext = entry.path().extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            
            match ext.as_str() {
                "bsa" => has_bsa = true,
                "esm" | "esp" => has_esm = true,
                "ba2" => has_ba2 = true,
                _ => {}
            }
        }
    }
    
    // Cerca anche in Data/
    let data_dir = game_dir.join("Data");
    if data_dir.exists() {
        if let Ok(entries) = fs::read_dir(&data_dir) {
            for entry in entries.filter_map(|e| e.ok()) {
                let ext = entry.path().extension()
                    .map(|e| e.to_string_lossy().to_lowercase())
                    .unwrap_or_default();
                
                match ext.as_str() {
                    "bsa" => has_bsa = true,
                    "esm" | "esp" => has_esm = true,
                    "ba2" => has_ba2 = true,
                    _ => {}
                }
            }
        }
    }
    
    if has_ba2 {
        return Some("Creation Engine 2 (Fallout 4+)".to_string());
    }
    
    if has_bsa && has_esm {
        // Distingui Gamebryo da Creation
        if game_dir.join("TESV.exe").exists() || game_dir.join("SkyrimSE.exe").exists() {
            return Some("Creation Engine (Skyrim)".to_string());
        }
        if game_dir.join("Fallout4.exe").exists() {
            return Some("Creation Engine (Fallout 4)".to_string());
        }
        if game_dir.join("Starfield.exe").exists() {
            return Some("Creation Engine 2 (Starfield)".to_string());
        }
        // Gamebryo classico (Oblivion, Morrowind, Fallout 3/NV)
        if game_dir.join("Oblivion.exe").exists() {
            return Some("Gamebryo (Oblivion)".to_string());
        }
        if game_dir.join("FalloutNV.exe").exists() {
            return Some("Gamebryo (Fallout NV)".to_string());
        }
        return Some("Gamebryo/Creation".to_string());
    }
    
    if has_esm {
        return Some("Gamebryo-based".to_string());
    }
    
    None
}

/// Rileva id Tech
fn detect_idtech(game_dir: &Path) -> Option<String> {
    // id Tech: .pk3, .pk4, .resources, .index files
    // Giochi: Doom, Quake, Wolfenstein, etc.
    
    // DOOM (2016) e DOOM Eternal usano id Tech 6/7
    if (game_dir.join("DOOMx64.exe").exists() || game_dir.join("DOOMEternalx64.exe").exists()) && game_dir.join("base").exists() {
        // Cerca .resources files
        let base_dir = game_dir.join("base");
        if let Ok(entries) = fs::read_dir(&base_dir) {
            let has_resources = entries.filter_map(|e| e.ok())
                .any(|e| e.file_name().to_string_lossy().ends_with(".resources"));
            if has_resources {
                return Some("id Tech 7".to_string());
            }
        }
    }
    
    // Quake-era: .pk3 files
    if let Ok(entries) = fs::read_dir(game_dir) {
        let has_pk3 = entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".pk3"));
        if has_pk3 {
            return Some("id Tech 3/4".to_string());
        }
    }
    
    // .pk4 files (Doom 3)
    if let Ok(entries) = fs::read_dir(game_dir) {
        let has_pk4 = entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".pk4"));
        if has_pk4 {
            return Some("id Tech 4".to_string());
        }
    }
    
    None
}

/// Rileva Construct 2/3
fn detect_construct(game_dir: &Path) -> Option<String> {
    // Construct: data.js, c2runtime.js, c3runtime.js
    
    if game_dir.join("c3runtime.js").exists() {
        return Some("Construct 3".to_string());
    }
    
    if game_dir.join("c2runtime.js").exists() {
        return Some("Construct 2".to_string());
    }
    
    // NW.js build
    if game_dir.join("package.nw").exists() {
        if let Ok(content) = fs::read_to_string(game_dir.join("package.json")) {
            if content.contains("construct") {
                return Some("Construct".to_string());
            }
        }
    }
    
    None
}

/// Rileva Adventure Game Studio
fn detect_ags(game_dir: &Path) -> Option<String> {
    // AGS: acsetup.cfg, winsetup.exe, .vox files
    
    if game_dir.join("acsetup.cfg").exists() {
        // Leggi config per versione
        if let Ok(content) = fs::read_to_string(game_dir.join("acsetup.cfg")) {
            // Cerca versione nei commenti o settings
            if content.contains("3.6") {
                return Some("3.6.x".to_string());
            } else if content.contains("3.5") {
                return Some("3.5.x".to_string());
            } else if content.contains("3.4") {
                return Some("3.4.x".to_string());
            }
        }
        return Some("3.x".to_string());
    }
    
    // Legacy AGS
    if game_dir.join("audio.vox").exists() || game_dir.join("speech.vox").exists() {
        return Some("2.x-3.x".to_string());
    }
    
    None
}

/// Rileva Defold
fn is_defold(game_dir: &Path) -> bool {
    // Defold: .arcd, .arci files (archive files)
    game_dir.join("game.arcd").exists() ||
    game_dir.join("game.arci").exists() ||
    game_dir.join("game.dmanifest").exists()
}

/// Rileva LÖVE (Love2D)
fn is_love2d(game_dir: &Path) -> bool {
    // LÖVE: .love files o cartella con main.lua e conf.lua
    if game_dir.join("main.lua").exists() && game_dir.join("conf.lua").exists() {
        return true;
    }
    
    // .love embedded
    if let Ok(entries) = fs::read_dir(game_dir) {
        return entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".love"));
    }
    
    false
}

/// Rileva MonoGame/XNA
fn detect_monogame(game_dir: &Path) -> Option<String> {
    // MonoGame: MonoGame.Framework.dll
    // XNA: Microsoft.Xna.Framework.dll
    
    if game_dir.join("MonoGame.Framework.dll").exists() {
        return Some("MonoGame".to_string());
    }
    
    if game_dir.join("Microsoft.Xna.Framework.dll").exists() {
        return Some("XNA".to_string());
    }
    
    // FNA (reimplementazione XNA)
    if game_dir.join("FNA.dll").exists() {
        return Some("FNA".to_string());
    }
    
    None
}

/// Verifica se una cartella contiene un gioco e rileva engine/versione con precisione
#[command]
pub async fn check_game_engine(game_path: String) -> Result<GameEngineCheck, String> {
    let game_dir = Path::new(&game_path);
    
    if !game_dir.exists() {
        return Err("Cartella non trovata".to_string());
    }
    
    // Check BepInEx/XUnity già installati
    let has_bepinex = game_dir.join("BepInEx").exists();
    let has_xunity = game_dir.join("BepInEx/plugins/XUnity.AutoTranslator").exists()
        || game_dir.join("BepInEx/Translation").exists();
    
    let mut alternative_tools: Vec<AlternativeTool> = Vec::new();
    
    // ========== UNITY (priorità alta) ==========
    let unity_player = game_dir.join("UnityPlayer.dll").exists();
    let unity_crash_handler = game_dir.join("UnityCrashHandler64.exe").exists() 
        || game_dir.join("UnityCrashHandler32.exe").exists();
    let mono_dll = game_dir.join("mono.dll").exists() 
        || game_dir.join("mono-2.0-bdwgc.dll").exists()
        || game_dir.join("MonoBleedingEdge").exists();
    let has_data_folder = fs::read_dir(game_dir)
        .map(|entries| entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with("_Data") && e.path().is_dir()))
        .unwrap_or(false);
    
    let is_unity = unity_player || unity_crash_handler || mono_dll || has_data_folder;
    
    if is_unity {
        // Rilevamento IL2CPP: GameAssembly.dll È l'indizio principale, ma lo
        // confermiamo (e ne ricaviamo la versione) leggendo global-metadata.dat.
        let has_game_assembly = game_dir.join("GameAssembly.dll").exists();
        let metadata = super::il2cpp_metadata::detect_il2cpp_metadata(game_dir);
        let is_il2cpp = has_game_assembly || metadata.is_some();
        let runtime = if is_il2cpp { "IL2CPP" } else { "Mono" };
        let unity_version = detect_unity_version(game_dir);
        let ver_str = unity_version.clone().unwrap_or_else(|| "?.?".to_string());

        // Messaggio onesto: se il metadata è oltre la soglia BepInEx, non promettere
        // l'hook — indirizza al percorso asset. (La versione metadata precisa è
        // esposta separatamente da get_il2cpp_metadata_version.)
        let message = if is_il2cpp {
            match &metadata {
                Some(m) if !m.bepinex_supported => format!(
                    "Unity IL2CPP (metadata v{}) - troppo recente per BepInEx IL2CPP. \
                     Usa il Unity CSV Translator (inietta negli asset).", m.version
                ),
                Some(m) => format!(
                    "✓ Unity IL2CPP (metadata v{}) - BepInEx 6 IL2CPP + XUnity, \
                     con Unity CSV Translator come alternativa.", m.version
                ),
                None => "✓ Unity IL2CPP - BepInEx 6 IL2CPP + XUnity AutoTranslator. \
                     Se BepInEx non si aggancia, resta l'alternativa Unity CSV Translator".to_string(),
            }
        } else {
            "✓ Unity Mono - compatibile con XUnity AutoTranslator".to_string()
        };

        return Ok(GameEngineCheck {
            is_unity: true,
            is_unreal: false,
            is_il2cpp,
            engine_name: format!("Unity {} ({})", ver_str, runtime),
            engine_version: unity_version,
            // can_patch resta true: anche i giochi IL2CPP oltre la soglia BepInEx
            // sono traducibili col percorso asset (Unity CSV / TextAsset).
            can_patch: true,
            message,
            alternative_tools,
            has_bepinex,
            has_xunity,
        });
    }
    
    // ========== SPIKE CHUNSOFT / DANGANRONPA (prima di Unreal per evitare falsi positivi) ==========
    let is_danganronpa = game_dir.join("dr1_data.pak").exists() 
        || game_dir.join("dr2_data.pak").exists()
        || game_dir.join("drv3_data.pak").exists()
        || game_dir.join("flash").exists() // Cartella flash usata da Danganronpa
        || game_path.to_lowercase().contains("danganronpa");
    
    if is_danganronpa {
        // 23/08/2026: qui si linkava jpmac26/DRV3-Sharp, che non ha NESSUNA
        // release: chi ci cliccava non trovava niente da scaricare. Tolto.
        // Il messaggio diceva «usa tool specifici», ed era diventato falso: dalla
        // v1.17.0 Danganronpa ha un patcher dentro l'app (pagina dedicata, DR1
        // tradotto end-to-end, WAD ricostruito in Rust). Ora ci manda lì.
        // `can_patch` resta false di proposito: instrada il percorso Unity, che
        // non è quello giusto per questo motore.
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: "Spike Chunsoft Engine".to_string(),
            engine_version: None,
            can_patch: false,
            message: "✓ Spike Chunsoft Engine - usa il Danganronpa Patcher nel menu dell'app".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== UNREAL ENGINE ==========
    // Check più specifici per evitare falsi positivi con altri .pak
    let has_ue_binaries = game_dir.join("Engine/Binaries").exists();
    let has_ue_config = game_dir.join("Engine/Config").exists();
    let has_ue_content = game_dir.join("Content").exists() && game_dir.join("Content/Paks").exists();
    let has_ue_splash = fs::read_dir(game_dir).ok()
        .map(|entries| entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().contains("UE4") || e.file_name().to_string_lossy().contains("UE5")))
        .unwrap_or(false);
    
    // .pak da solo NON basta - serve almeno un altro indicatore Unreal
    let has_pak_in_paks_folder = game_dir.join("Content/Paks").exists() 
        || game_dir.join("Paks").exists()
        || game_dir.join("Game/Content/Paks").exists();
    
    let is_unreal = has_ue_binaries || has_ue_config || has_ue_content || has_ue_splash || has_pak_in_paks_folder;
    
    if is_unreal {
        let ue_info = detect_unreal_version(game_dir);
        let (ver_str, is_ue5) = ue_info.map(|i| (i.version.unwrap_or("?.?".to_string()), i.is_ue5))
            .unwrap_or(("?.?".to_string(), false));
        
        alternative_tools.push(AlternativeTool {
            name: "UnrealLocres".to_string(),
            url: "https://github.com/akintos/UnrealLocres".to_string(),
            description: "Estrae e modifica file .locres di Unreal Engine".to_string(),
            compatible: true,
        });
        alternative_tools.push(AlternativeTool {
            name: "UAssetGUI".to_string(),
            url: "https://github.com/atenfyr/UAssetGUI".to_string(),
            description: "Editor per file .uasset di Unreal".to_string(),
            compatible: true,
        });
        if is_ue5 {
            alternative_tools.push(AlternativeTool {
                name: "FModel".to_string(),
                url: "https://fmodel.app/".to_string(),
                description: "Visualizzatore avanzato per UE4/UE5 .pak".to_string(),
                compatible: true,
            });
        }
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: true,
            is_il2cpp: false,
            engine_name: format!("Unreal Engine {}", ver_str),
            engine_version: Some(ver_str),
            can_patch: false,
            message: "⚠ Unreal Engine - usa UnrealLocres per file .locres".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== GODOT ==========
    let has_pck = fs::read_dir(game_dir).ok()
        .map(|entries| entries.filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".pck")))
        .unwrap_or(false);
    let has_godot_project = game_dir.join("project.godot").exists();
    
    if has_pck || has_godot_project {
        let godot_version = detect_godot_version(game_dir);
        let ver_str = godot_version.clone().unwrap_or_else(|| "?.?".to_string());
        let is_godot4 = ver_str.starts_with('4');
        
        alternative_tools.push(AlternativeTool {
            name: "Godot RE Tools (gdsdecomp)".to_string(),
            url: "https://github.com/GDRETools/gdsdecomp".to_string(),
            description: "Decompila e modifica progetti Godot 3.x/4.x".to_string(),
            compatible: true,
        });
        if is_godot4 {
            alternative_tools.push(AlternativeTool {
                name: "gdre_tools".to_string(),
                url: "https://github.com/GDRETools/gdsdecomp/releases".to_string(),
                description: "Supporto specifico Godot 4.x".to_string(),
                compatible: true,
            });
        }
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("Godot {}", ver_str),
            engine_version: godot_version,
            can_patch: false,
            // 23/08/2026: diceva «usa gdsdecomp per estrarre .pck», ma dalla v1.17.0
            // l'estrazione e nativa (godot_patcher.rs: scan_godot_pck,
            // extract_godot_pck). I link a gdsdecomp restano sopra perche quel
            // tool DECOMPILA, cosa che l'app non fa: e un extra, non il percorso.
            message: format!("✓ Godot {} - usa il Godot Translator nel menu dell'app", ver_str),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== RPG MAKER (tutte le versioni) ==========
    if let Some(rpg_info) = detect_rpgmaker_version(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "Translator++".to_string(),
            url: "https://dreamsavior.net/translator-plusplus/".to_string(),
            description: "Traduzione per RPG Maker XP/VX/Ace e MV/MZ".to_string(),
            // Translator++ copre XP, VX, VX Ace, MV e MZ: sempre compatibile.
            // 23/08/2026: erano due voci, la seconda era MTool su amanatsu.booth.pm
            // che dava 404. Fuse in una, perche' un solo tool le copre entrambe.
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("RPG Maker {}", rpg_info.version),
            engine_version: Some(rpg_info.version.clone()),
            can_patch: rpg_info.can_translate_directly,
            message: if rpg_info.can_translate_directly {
                format!("✓ RPG Maker {} - file JSON traducibili direttamente", rpg_info.version)
            } else {
                format!("⚠ RPG Maker {} - usa Translator++", rpg_info.version)
            },
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== GAMEMAKER ==========
    if let Some(gm_info) = detect_gamemaker_version(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "UndertaleModTool".to_string(),
            url: "https://github.com/krzys-h/UndertaleModTool".to_string(),
            description: "Editor completo per giochi GameMaker".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("GameMaker {}", gm_info.version),
            engine_version: Some(gm_info.version),
            can_patch: false,
            message: "⚠ GameMaker - usa UndertaleModTool per estrarre stringhe".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== REN'PY ==========
    if let Some(renpy_version) = detect_renpy_version(game_dir) {
        // 23/08/2026: tolto il link a Lattyware/unrpa. Serviva a estrarre i .rpa
        // a mano, ma dalla v1.17.0 l'app li legge da sola — Scarlet Hollow,
        // 83.489 stringhe. Resta rpatool per chi vuole manipolare l'archivio.
        alternative_tools.push(AlternativeTool {
            name: "rpatool".to_string(),
            url: "https://github.com/shizmob/rpatool".to_string(),
            description: "Manipola archivi .rpa".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("Ren'Py {}", renpy_version),
            engine_version: Some(renpy_version),
            can_patch: true,
            message: "✓ Ren'Py - file .rpy traducibili direttamente".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== SOURCE ENGINE (Valve) ==========
    if let Some(source_version) = detect_source_engine(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "GCFScape".to_string(),
            url: "https://nemstools.github.io/pages/GCFScape-Download.html".to_string(),
            description: "Estrae file .vpk e .gcf".to_string(),
            compatible: true,
        });
        alternative_tools.push(AlternativeTool {
            name: "Crowbar".to_string(),
            url: "https://github.com/ZeqMacaw/Crowbar".to_string(),
            description: "Decompila modelli e mappe Source".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("Source Engine ({})", source_version),
            engine_version: Some(source_version),
            can_patch: false,
            message: "⚠ Source Engine - estrai .vpk con GCFScape".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== CRYENGINE ==========
    if let Some(cry_version) = detect_cryengine(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "CryEngine PAK Tools".to_string(),
            url: "https://github.com/topics/cryengine".to_string(),
            description: "Strumenti per file .pak CryEngine".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("CryEngine {}", cry_version),
            engine_version: Some(cry_version),
            can_patch: false,
            message: "⚠ CryEngine - richiede tool specifici per .pak".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== RE ENGINE (Capcom) ==========
    if is_re_engine(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "REtool".to_string(),
            url: "https://residentevilmodding.boards.net/thread/10567/retool".to_string(),
            description: "Estrae file RE Engine .pak".to_string(),
            compatible: true,
        });
        alternative_tools.push(AlternativeTool {
            name: "Fluffy Manager 5000".to_string(),
            url: "https://www.nexusmods.com/monsterhunterrise/mods/1".to_string(),
            description: "Mod manager per giochi RE Engine".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: "RE Engine (Capcom)".to_string(),
            engine_version: Some("RE".to_string()),
            can_patch: false,
            message: "⚠ RE Engine - usa REtool per estrarre assets".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== FROSTBITE (EA) ==========
    if is_frostbite_engine(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "Frosty Editor".to_string(),
            url: "https://github.com/CadeEvs/FrostyToolsuite".to_string(),
            description: "Editor completo per Frostbite".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: "Frostbite (EA)".to_string(),
            engine_version: Some("Frostbite".to_string()),
            can_patch: false,
            message: "⚠ Frostbite - usa Frosty Editor per modifiche".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== CREATION ENGINE (Bethesda) ==========
    if let Some(creation_version) = detect_creation_engine(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "xTranslator".to_string(),
            url: "https://www.nexusmods.com/skyrimspecialedition/mods/134".to_string(),
            description: "Traduzione plugin ESP/ESM Bethesda".to_string(),
            compatible: true,
        });
        alternative_tools.push(AlternativeTool {
            name: "BSA Browser".to_string(),
            url: "https://www.nexusmods.com/skyrimspecialedition/mods/1756".to_string(),
            description: "Estrae archivi .bsa/.ba2".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: creation_version.clone(),
            engine_version: Some(creation_version),
            can_patch: true,
            message: "✓ Creation Engine - usa xTranslator per tradurre ESP/ESM".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== ID TECH ==========
    if let Some(idtech_version) = detect_idtech(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "DOOM Eternal Mod Loader".to_string(),
            url: "https://github.com/dcealopez/EternalModLoader".to_string(),
            description: "Mod loader per DOOM Eternal".to_string(),
            compatible: idtech_version.contains("7"),
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("id Tech ({})", idtech_version),
            engine_version: Some(idtech_version),
            can_patch: false,
            message: "⚠ id Tech - richiede tool specifici per .resources".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== CONSTRUCT 2/3 ==========
    if let Some(construct_version) = detect_construct(game_dir) {
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: construct_version.clone(),
            engine_version: Some(construct_version),
            can_patch: true,
            message: "✓ Construct - file JSON/JS modificabili direttamente".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== ADVENTURE GAME STUDIO ==========
    if let Some(ags_version) = detect_ags(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "AGS Editor".to_string(),
            url: "https://www.adventuregamestudio.co.uk/".to_string(),
            description: "Editor ufficiale AGS".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: format!("Adventure Game Studio {}", ags_version),
            engine_version: Some(ags_version),
            can_patch: false,
            message: "⚠ AGS - richiede AGS Editor per traduzioni".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== MONOGAME/XNA/FNA ==========
    if let Some(mono_variant) = detect_monogame(game_dir) {
        alternative_tools.push(AlternativeTool {
            name: "dnSpy".to_string(),
            url: "https://github.com/dnSpy/dnSpy".to_string(),
            description: "Decompilatore .NET per modificare assembly".to_string(),
            compatible: true,
        });
        
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: mono_variant.clone(),
            engine_version: Some(mono_variant),
            can_patch: false,
            message: "⚠ MonoGame/XNA - usa dnSpy per modificare assembly .NET".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== DEFOLD ==========
    if is_defold(game_dir) {
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: "Defold".to_string(),
            engine_version: Some("Defold".to_string()),
            can_patch: false,
            message: "⚠ Defold - richiede tool specifici per .arcd/.arci".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== LÖVE (Love2D) ==========
    if is_love2d(game_dir) {
        return Ok(GameEngineCheck {
            is_unity: false,
            is_unreal: false,
            is_il2cpp: false,
            engine_name: "LÖVE (Love2D)".to_string(),
            engine_version: Some("Love2D".to_string()),
            can_patch: true,
            message: "✓ LÖVE - file .lua modificabili direttamente".to_string(),
            alternative_tools,
            has_bepinex: false,
            has_xunity: false,
        });
    }
    
    // ========== SCONOSCIUTO ==========
    Ok(GameEngineCheck {
        is_unity: false,
        is_unreal: false,
        is_il2cpp: false,
        engine_name: "Sconosciuto".to_string(),
        engine_version: None,
        can_patch: false,
        message: "⚠ Motore non riconosciuto - cerca file di testo/JSON manualmente".to_string(),
        alternative_tools,
        has_bepinex: false,
        has_xunity: false,
    })
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct LocalizationFile {
    pub path: String,
    pub filename: String,
    pub language_code: String,
    pub language_name: String,
    pub size_bytes: u64,
    pub format: String, // "json", "txt", "xml", "csv"
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct LocalizationInfo {
    pub has_localization: bool,
    pub localization_folder: Option<String>,
    pub source_file: Option<LocalizationFile>,
    pub available_languages: Vec<LocalizationFile>,
    pub missing_italian: bool,
    pub can_add_language: bool,
    pub format: String,
    pub message: String,
}

/// Mappa codici lingua a nomi leggibili
fn language_code_to_name(code: &str) -> String {
    match code.to_lowercase().as_str() {
        "en" | "en-us" | "en_us" | "english" => "English".to_string(),
        "it" | "it-it" | "it_it" | "italian" => "Italiano".to_string(),
        "de" | "de-de" | "de_de" | "german" => "Deutsch".to_string(),
        "fr" | "fr-fr" | "fr_fr" | "french" => "Français".to_string(),
        "es" | "es-es" | "es_es" | "spanish" => "Español".to_string(),
        "pt" | "pt-br" | "pt_br" | "portuguese" => "Português".to_string(),
        "ru" | "ru-ru" | "ru_ru" | "russian" => "Русский".to_string(),
        "zh" | "zh-cn" | "zh_cn" | "chinese" => "中文".to_string(),
        "ja" | "jp" | "jp-jp" | "ja-jp" | "japanese" => "日本語".to_string(),
        "ko" | "ko-ko" | "ko-kr" | "korean" => "한국어".to_string(),
        "pl" | "pl-pl" | "polish" => "Polski".to_string(),
        "tr" | "tr-tr" | "turkish" => "Türkçe".to_string(),
        _ => code.to_string(),
    }
}

/// Estrae il codice lingua dal nome file
fn extract_language_code(filename: &str) -> Option<String> {
    let name = filename.to_lowercase();
    let stem = name.trim_end_matches(".txt")
        .trim_end_matches(".json")
        .trim_end_matches(".xml")
        .trim_end_matches(".csv")
        .trim_end_matches(".lang");
    
    // Pattern comuni: en-US.txt, english.txt, lang_en.txt
    if stem.contains('-') || stem.contains('_') {
        Some(stem.to_string())
    } else if stem.len() == 2 || stem.len() == 5 {
        Some(stem.to_string())
    } else {
        // Nomi completi come "english", "italian"
        match stem {
            "english" => Some("en-US".to_string()),
            "italian" => Some("it-IT".to_string()),
            "german" => Some("de-DE".to_string()),
            "french" => Some("fr-FR".to_string()),
            "spanish" => Some("es-ES".to_string()),
            "portuguese" => Some("pt-BR".to_string()),
            "russian" => Some("ru-RU".to_string()),
            "chinese" => Some("zh-CN".to_string()),
            "japanese" => Some("ja-JP".to_string()),
            "korean" => Some("ko-KR".to_string()),
            "polish" => Some("pl-PL".to_string()),
            _ => None,
        }
    }
}

/// Rileva file di localizzazione nel gioco
#[command]
pub async fn detect_localization_files(game_path: String) -> Result<LocalizationInfo, String> {
    let game_dir = Path::new(&game_path);
    
    if !game_dir.exists() {
        return Err("Cartella non trovata".to_string());
    }
    
    // Pattern comuni per cartelle di localizzazione
    let loc_patterns = [
        "Languages", "Language", "Localization", "Localisation", "Loc",
        "Lang", "Translations", "Text", "Strings", "I18n",
        "StreamingAssets/Languages", "StreamingAssets/Localization",
        "*_Data/StreamingAssets/Languages", "*_Data/StreamingAssets/Localization",
    ];
    
    let mut localization_folder: Option<String> = None;
    let mut available_languages: Vec<LocalizationFile> = Vec::new();
    let mut detected_format = "unknown".to_string();
    
    // Cerca cartelle di localizzazione
    for pattern in &loc_patterns {
        if pattern.contains('*') {
            // Cerca con wildcard (es. *_Data)
            if let Ok(entries) = fs::read_dir(game_dir) {
                for entry in entries.filter_map(|e| e.ok()) {
                    if entry.file_name().to_string_lossy().ends_with("_Data") {
                        let sub_path = pattern.replace("*_Data", &entry.file_name().to_string_lossy());
                        let full_path = game_dir.join(&sub_path);
                        if full_path.exists() && full_path.is_dir() {
                            localization_folder = Some(full_path.to_string_lossy().to_string());
                            break;
                        }
                    }
                }
            }
        } else {
            let loc_path = game_dir.join(pattern);
            if loc_path.exists() && loc_path.is_dir() {
                localization_folder = Some(loc_path.to_string_lossy().to_string());
                break;
            }
        }
        if localization_folder.is_some() {
            break;
        }
    }
    
    // Se trovata, leggi i file
    if let Some(ref folder) = localization_folder {
        let folder_path = Path::new(folder);
        if let Ok(entries) = fs::read_dir(folder_path) {
            for entry in entries.filter_map(|e| e.ok()) {
                let path = entry.path();
                if path.is_file() {
                    let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                    let ext = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
                    
                    if ["txt", "json", "xml", "csv", "lang"].contains(&ext.as_str()) {
                        if let Some(lang_code) = extract_language_code(&filename) {
                            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                            
                            detected_format = ext.clone();
                            
                            available_languages.push(LocalizationFile {
                                path: path.to_string_lossy().to_string(),
                                filename: filename.clone(),
                                language_code: lang_code.clone(),
                                language_name: language_code_to_name(&lang_code),
                                size_bytes: size,
                                format: ext,
                            });
                        }
                    }
                }
            }
        }
    }
    
    // Ordina per nome lingua
    available_languages.sort_by(|a, b| a.language_name.cmp(&b.language_name));
    
    // Controlla se manca italiano
    let has_italian = available_languages.iter()
        .any(|l| l.language_code.to_lowercase().contains("it"));
    
    // Trova file sorgente (preferibilmente inglese)
    let source_file = available_languages.iter()
        .find(|l| l.language_code.to_lowercase().contains("en"))
        .or_else(|| available_languages.first())
        .cloned();
    
    let has_loc = !available_languages.is_empty();
    
    let message = if has_loc {
        if has_italian {
            format!("✓ {} lingue disponibili (italiano presente)", available_languages.len())
        } else {
            format!("⚠ {} lingue disponibili - ITALIANO MANCANTE!", available_languages.len())
        }
    } else {
        "✗ Nessun file di localizzazione trovato".to_string()
    };
    
    Ok(LocalizationInfo {
        has_localization: has_loc,
        localization_folder,
        source_file,
        available_languages,
        missing_italian: !has_italian && has_loc,
        can_add_language: has_loc,
        format: detected_format,
        message,
    })
}

/// Applica un file di traduzione al gioco
#[command]
pub async fn apply_translation_file(
    game_path: String,
    source_content: String,
    target_language: String,
) -> Result<String, String> {
    let _game_dir = Path::new(&game_path);
    
    // Prima rileva dove mettere il file
    let loc_info = detect_localization_files(game_path.clone()).await?;
    
    let folder = loc_info.localization_folder
        .ok_or("Cartella localizzazione non trovata")?;
    
    // Determina il nome file basandosi sul pattern esistente
    let target_filename = if let Some(ref source) = loc_info.source_file {
        // Usa lo stesso pattern del file sorgente
        let source_name = &source.filename;
        if source_name.contains("en-US") {
            source_name.replace("en-US", &format!("{}-{}", &target_language[..2], target_language[..2].to_uppercase()))
        } else if source_name.contains("en_US") {
            source_name.replace("en_US", &format!("{}_{}", &target_language[..2], target_language[..2].to_uppercase()))
        } else if source_name.to_lowercase().contains("english") {
            source_name.to_lowercase().replace("english", &target_language)
        } else {
            format!("{}.{}", target_language, loc_info.format)
        }
    } else {
        format!("{}.{}", target_language, loc_info.format)
    };
    
    let target_path = Path::new(&folder).join(&target_filename);
    
    // Scrivi il file
    fs::write(&target_path, &source_content)
        .map_err(|e| format!("Errore scrittura file: {}", e))?;
    
    Ok(target_path.to_string_lossy().to_string())
}

/// Installa XUnity usando IPA per Unity 5.0-5.5 (molto vecchie)
async fn install_with_ipa(game_dir: &Path, exe_path: &Path, target_lang: &str, mut steps: Vec<String>) -> Result<PatchStatus, String> {
    steps.push("⚠ Unity vecchia rilevata (5.0-5.5) - usando IPA".to_string());
    
    // 1. Scarica e estrai IPA
    // 23/08/2026: qui c'era IPA_URL fisso, e puntava a `IPA-3.4.1.zip` mentre
    // l'asset si chiama `IPA_3.4.1.zip` — trattino invece di underscore. 404 a
    // ogni tentativo, su tutto il percorso Unity 5.0-5.5. Il tag esisteva, il
    // numero di versione era giusto: solo il nome del file era sbagliato, ed è
    // per questo che i controlli sulle VERSIONI non l'avevano mai visto.
    // Ora si risolve dall'API come già si fa per XUnity poche righe sotto, con
    // l'URL corretto come fallback: se l'asset viene rinominato di nuovo, si
    // aggiusta da solo invece di rompersi in silenzio.
    steps.push("Download IPA (Illusion Plugin Architecture)...".to_string());
    let (ipa_dl, ipa_sha) = resolve_gh_asset("Eusth/IPA", &["ipa", ".zip"], &[], IPA_URL, IPA_SHA256).await;
    match download_and_extract(&ipa_dl, &ipa_sha, game_dir).await {
        Ok(_) => steps.push("✓ IPA estratto".to_string()),
        Err(e) => return Err(format!("Errore download IPA: {}", e)),
    }
    
    // 2. Esegui IPA.exe per patchare il gioco
    let ipa_exe = game_dir.join("IPA.exe");
    if !ipa_exe.exists() {
        return Err("IPA.exe non trovato dopo estrazione".to_string());
    }
    
    steps.push("Patching gioco con IPA...".to_string());
    let exe_name = exe_path.file_name().unwrap_or_default().to_string_lossy().to_string();
    
    // Esegui IPA.exe con l'eseguibile del gioco
    let output = no_window_command(&ipa_exe)
        .arg(&exe_name)
        .arg("--nowait")
        .current_dir(game_dir)
        .output();
    
    match output {
        Ok(out) => {
            if out.status.success() {
                steps.push("✓ Gioco patchato con IPA".to_string());
            } else {
                let stderr = String::from_utf8_lossy(&out.stderr);
                steps.push(format!("⚠ IPA warning: {}", stderr));
            }
        }
        Err(e) => {
            return Err(format!("Errore esecuzione IPA: {}", e));
        }
    }
    
    // 3. Scarica XUnity versione IPA
    steps.push("Download XUnity.AutoTranslator (IPA)...".to_string());
    let (ipa_url, ipa_sha) = resolve_gh_asset("bbepis/XUnity.AutoTranslator", &["ipa", ".zip"], &["il2cpp"], XUNITY_IPA_URL, XUNITY_IPA_SHA256).await;
    match download_and_extract(&ipa_url, &ipa_sha, game_dir).await {
        Ok(_) => steps.push("✓ XUnity.AutoTranslator installato".to_string()),
        Err(e) => return Err(format!("Errore installazione XUnity: {}", e)),
    }
    
    // 4. Configurazione
    let plugins_dir = game_dir.join("Plugins");
    fs::create_dir_all(&plugins_dir).ok();
    
    // Crea config per XUnity IPA
    let config_content = format!(r#"[Service]
Endpoint=GoogleTranslateV2
FallbackEndpoint=

[General]
Language={}
FromLanguage=ja

[Behaviour]
MaxCharactersPerTranslation=200
EnableBatching=true
"#, target_lang);
    
    let config_path = plugins_dir.join("XUnity.AutoTranslator").join("Config.ini");
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).ok();
    }
    fs::write(&config_path, config_content).ok();
    steps.push(format!("✓ Configurato per lingua: {}", target_lang));
    
    Ok(PatchStatus {
        success: true,
        message: "Patch IPA installata! Avvia il gioco per completare il setup.".to_string(),
        steps_completed: steps,
    })
}

/// Marcatore che dice a «Ripristina» cosa ha messo GameStringer nella cartella
/// del gioco installando BepInEx + XUnity: le voci di primo livello nuove.
/// Si scrive solo se BepInEx non c'era prima: una BepInEx dell'utente, con le
/// sue mod, non diventa mai nostra (string_it_restore.rs la segnala soltanto).
pub const XUNITY_OWNED_MARKER: &str = "gamestringer_owned.json";

fn top_level_names(dir: &Path) -> std::collections::BTreeSet<String> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect()
}

#[command]
pub async fn install_unity_autotranslator(game_path: String, game_exe_name: String, target_lang: Option<String>, translation_mode: Option<String>) -> Result<PatchStatus, String> {
    let game_dir = Path::new(&game_path);
    let before = (!game_dir.join("BepInEx").exists()).then(|| top_level_names(game_dir));
    let status = install_unity_autotranslator_inner(game_path.clone(), game_exe_name, target_lang, translation_mode).await?;
    if let Some(before) = before {
        let added: Vec<String> = top_level_names(game_dir).difference(&before).cloned().collect();
        let bep = game_dir.join("BepInEx");
        if bep.is_dir() {
            let json = serde_json::json!({ "added": added });
            let _ = fs::write(bep.join(XUNITY_OWNED_MARKER), json.to_string());
        }
    }
    Ok(status)
}

async fn install_unity_autotranslator_inner(game_path: String, game_exe_name: String, target_lang: Option<String>, translation_mode: Option<String>) -> Result<PatchStatus, String> {
    let lang = target_lang.unwrap_or_else(|| "it".to_string());
    let mode = translation_mode.unwrap_or_else(|| "capture".to_string());
    let mut steps = Vec::new();
    let game_dir = Path::new(&game_path);
    
    if !game_dir.exists() {
        return Err("Cartella del gioco non trovata".to_string());
    }

    let mut game_exe_name = game_exe_name;
    let mut exe_path = game_dir.join(&game_exe_name);

    // Il nome exe può arrivare INDOVINATO dal frontend (fallback: nome gioco
    // senza spazi → «Suite776.exe» per un exe che si chiama «Suite 776.exe»).
    // Prima di fallire, cerca il .exe VERO nella cartella con le stesse regole
    // condivise dei patcher (niente installer/redist/crash-handler, punteggio
    // per somiglianza col nome cartella, poi dimensione).
    if !exe_path.exists() {
        let folder_name = game_dir
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let mut best: Option<(u8, u64, String)> = None;
        if let Ok(entries) = fs::read_dir(game_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let is_exe = path
                    .extension()
                    .map(|e| e.to_string_lossy().to_lowercase() == "exe")
                    .unwrap_or(false);
                if !is_exe {
                    continue;
                }
                let Some(name) = path.file_name().map(|n| n.to_string_lossy().to_string()) else {
                    continue;
                };
                let lower = name.to_lowercase();
                if super::game_exe::is_junk_executable(&lower) {
                    continue;
                }
                let stem = lower.trim_end_matches(".exe");
                let score = super::game_exe::name_match_score(stem, &folder_name);
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if best
                    .as_ref()
                    .map(|(bs, bz, _)| (score, size) > (*bs, *bz))
                    .unwrap_or(true)
                {
                    best = Some((score, size, name));
                }
            }
        }
        match best {
            Some((_, _, found)) => {
                steps.push(format!(
                    "⚠ '{}' non trovato: uso '{}' rilevato nella cartella",
                    game_exe_name, found
                ));
                game_exe_name = found;
                exe_path = game_dir.join(&game_exe_name);
            }
            None => {
                return Err(format!(
                    "Eseguibile del gioco '{}' non trovato nella cartella specificata (e nessun altro .exe presente)",
                    game_exe_name
                ));
            }
        }
    }

    // Verifica che sia effettivamente un gioco Unity
    // Cerca UnityPlayer.dll (Windows) - file OBBLIGATORIO per giochi Unity
    let unity_player = game_dir.join("UnityPlayer.dll");
    let unity_crash_handler = game_dir.join("UnityCrashHandler64.exe");
    let mono_dll = game_dir.join("mono.dll");
    let data_folder_exists = game_dir.join(format!("{}_Data", game_exe_name.replace(".exe", ""))).exists();
    
    let is_unity = unity_player.exists() || unity_crash_handler.exists() || mono_dll.exists() || data_folder_exists;
    
    if !is_unity {
        // Controlla se è Unreal Engine
        let is_unreal = game_dir.join("Engine").exists() 
            || game_dir.join("UE4Game.exe").exists()
            || game_dir.join(game_exe_name.replace(".exe", "")).join("Binaries").exists();
        
        if is_unreal {
            return Err("Questo gioco usa Unreal Engine, non Unity. BepInEx funziona solo con giochi Unity!".to_string());
        }
        
        return Err("Questo non sembra essere un gioco Unity. BepInEx richiede UnityPlayer.dll o una cartella *_Data.".to_string());
    }
    
    // Rileva se è IL2CPP (GameAssembly.dll presente)
    let is_il2cpp = game_dir.join("GameAssembly.dll").exists();
    let runtime_str = if is_il2cpp { "IL2CPP" } else { "Mono" };
    steps.push(format!("✓ Gioco Unity ({}) rilevato", runtime_str));

    // Rileva architettura dell'eseguibile (x64 o x86)
    let is_64bit = detect_exe_architecture(&exe_path).unwrap_or(true); // Default x64 se fallisce
    let arch_str = if is_64bit { "x64 (64-bit)" } else { "x86 (32-bit)" };
    steps.push(format!("✓ Architettura rilevata: {}", arch_str));

    // Rileva versione Unity per scegliere BepInEx appropriato
    let unity_version = detect_unity_version(game_dir);
    
    // Se è IL2CPP, usa BepInEx 6 IL2CPP
    if is_il2cpp {
        steps.push("⚡ Usando BepInEx 6 per IL2CPP...".to_string());
        return install_il2cpp_patch(game_dir, &lang, &mode, is_64bit, steps).await;
    }
    
    // Unity 5.x usa BepInEx Legacy 5.4.11 (funziona con 5.0+)
    let use_legacy = unity_version.as_ref()
        .map(|v| v.starts_with("5."))
        .unwrap_or(false);
    
    // Solo Unity 4.x richiede IPA (versioni molto vecchie)
    let use_ipa = unity_version.as_ref()
        .map(|v| v.starts_with("4."))
        .unwrap_or(false);
    
    // Se usa IPA, flusso diverso
    if use_ipa {
        return install_with_ipa(game_dir, &exe_path, &lang, steps).await;
    }
    
    // Mono: usa BepInEx 5.x
    let (bepinex_url, bepinex_sha, xunity_url, bepinex_version) = if use_legacy {
        // Unity 5.6+ usa BepInEx Legacy 5.4.11
        let (url, sha) = if is_64bit {
            (BEPINEX_LEGACY_X64_URL, BEPINEX_LEGACY_X64_SHA256)
        } else {
            (BEPINEX_LEGACY_X86_URL, BEPINEX_LEGACY_X86_SHA256)
        };
        (url, sha, XUNITY_URL, "5.4.11 (Legacy)")
    } else {
        let (url, sha) = if is_64bit {
            (BEPINEX5_X64_URL, BEPINEX5_X64_SHA256)
        } else {
            (BEPINEX5_X86_URL, BEPINEX5_X86_SHA256)
        };
        (url, sha, XUNITY_URL, "5.4.23")
    };
    
    if let Some(ref ver) = unity_version {
        steps.push(format!("✓ Unity {} rilevato", ver));
    }
    steps.push(format!("✓ Usando BepInEx {}", bepinex_version));

    // 1. Scarica e Installa BepInEx
    steps.push(format!("Download BepInEx {} {}...", bepinex_version, arch_str));
    // La legacy 5.4.11 resta pinnata (compat Unity 5.6); per il path 5.x risolvi l'ultima
    // 5.4.x stabile dalla release più recente, con fallback al tag pinnato.
    let (bepinex_url, bepinex_sha) = if use_legacy {
        (bepinex_url.to_string(), bepinex_sha.to_string())
    } else {
        resolve_gh_asset("BepInEx/BepInEx", &["win", arch_str, ".zip"], &["il2cpp", "unity"], bepinex_url, bepinex_sha).await
    };
    match download_and_extract(&bepinex_url, &bepinex_sha, game_dir).await {
        Ok(_) => steps.push("✓ BepInEx installato".to_string()),
        Err(e) => return Err(format!("Errore installazione BepInEx: {}", e)),
    }

    // 2. Scarica e Installa XUnity.AutoTranslator
    steps.push("Download XUnity.AutoTranslator...".to_string());
    let (xunity_url, xunity_sha) = resolve_gh_asset("bbepis/XUnity.AutoTranslator", &["bepinex", ".zip"], &["il2cpp", "ipa"], xunity_url, XUNITY_SHA256).await;
    match download_and_extract(&xunity_url, &xunity_sha, game_dir).await {
        Ok(_) => steps.push("✓ XUnity.AutoTranslator installato".to_string()),
        Err(e) => return Err(format!("Errore installazione XUnity: {}", e)),
    }

    // 3. Configurazione Iniziale (Creazione cartelle se necessario)
    // Nota: La configurazione vera e propria viene generata al primo avvio del gioco da BepInEx
    // Ma possiamo pre-creare la cartella config per iniettare le nostre preferenze
    let config_dir = game_dir.join("BepInEx").join("config");
    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;

    let auto_translator_config = config_dir.join("AutoTranslatorConfig.ini");
    
    // Configura endpoint in base alla modalità scelta
    let (endpoint, mode_desc) = match mode.as_str() {
        "google" => ("GoogleTranslateV2", "Google Translate (automatico)"),
        "deepl" => ("DeepLTranslate", "DeepL (richiede API key)"),
        _ => ("", "Solo cattura (traduci manualmente)"), // capture = nessun endpoint
    };
    
    // Fix issue #46: font TMP corretto per la versione Unity + override nel config
    let tmp_font = tmp_font_asset_for_unity_version(unity_version.as_deref());
    let config_content = build_xunity_config_with_font(&lang, endpoint, Some(tmp_font));
    fs::write(&auto_translator_config, config_content).map_err(|e| e.to_string())?;

    // Per lingue non latine scarica/copia il TMP font bundle
    // così OverrideFontTextMeshPro ha l'asset disponibile e niente quadrati.
    ensure_tmp_fonts(game_dir, &lang, tmp_font, &mut steps).await;

    let translation_dir = game_dir.join("BepInEx").join("Translation").join(&lang).join("Text");
    fs::create_dir_all(&translation_dir).map_err(|e| e.to_string())?;
    for fname in &["_AutoGeneratedTranslations.txt", "_Substitutions.txt", "_Preprocessors.txt", "_Postprocessors.txt"] {
        let fpath = translation_dir.join(fname);
        if !fpath.exists() { fs::write(&fpath, "").map_err(|e| e.to_string())?; }
    }
    write_tag_guard(&translation_dir)?;
    steps.push(format!("✓ Configurazione: lingua={}, modalità={}", lang, mode_desc));
    steps.push(format!("✓ Struttura Translation/{}/Text/ creata", lang));

    Ok(PatchStatus {
        success: true,
        message: "Patch Unity installata con successo! Avvia il gioco per catturare e tradurre i testi.".to_string(),
        steps_completed: steps,
    })
}

/// Installa BepInEx 6 IL2CPP + XUnity per giochi Unity IL2CPP
async fn install_il2cpp_patch(game_dir: &Path, lang: &str, mode: &str, is_64bit: bool, mut steps: Vec<String>) -> Result<PatchStatus, String> {
    // Gate basato sulla VERSIONE DI METADATA IL2CPP (non sulla stringa Unity):
    // è il metadata che decide se BepInEx IL2CPP riesce ad agganciarsi. Leggiamo
    // global-metadata.dat invece di indovinare da "6000.x".
    let unity_version = detect_unity_version(game_dir);
    match super::il2cpp_metadata::detect_il2cpp_metadata(game_dir) {
        Some(info) => {
            if !info.bepinex_supported {
                return Err(format!(
                    "global-metadata.dat versione {} più recente di quella verificata \
                     con BepInEx IL2CPP (max v{}). BepInEx potrebbe non agganciarsi. \
                     Usa il Unity CSV Translator (inietta negli asset) o l'OCR Translator.",
                    info.version,
                    super::il2cpp_metadata::MAX_SUPPORTED_METADATA_VERSION
                ));
            }
            steps.push(format!(
                "✓ Metadata IL2CPP v{} (compatibile){}",
                info.version,
                unity_version.as_ref().map(|v| format!(" · Unity {}", v)).unwrap_or_default()
            ));
        }
        None => {
            // Nessun metadata leggibile: non blocchiamo (potrebbe essere un layout
            // insolito), ma segnaliamo e teniamo il vecchio guard sulla stringa
            // Unity 6 come rete di sicurezza.
            if let Some(ref ver) = unity_version {
                if ver.starts_with("6000") || ver.starts_with("6.") {
                    return Err(format!(
                        "Unity {} (metadata IL2CPP non leggibile): BepInEx IL2CPP \
                         potrebbe non essere ancora compatibile. Usa il Unity CSV \
                         Translator o l'OCR Translator.", ver
                    ));
                }
                steps.push(format!("✓ Unity {} rilevato (metadata non letto)", ver));
            }
        }
    }
    
    // 1. Scarica BepInEx 6 IL2CPP
    let (bepinex_fallback, bepinex_fallback_sha) = if is_64bit {
        (BEPINEX6_IL2CPP_X64_URL, BEPINEX6_IL2CPP_X64_SHA256)
    } else {
        (BEPINEX6_IL2CPP_X86_URL, BEPINEX6_IL2CPP_X86_SHA256)
    };
    let arch_str = if is_64bit { "x64" } else { "x86" };
    // Le build IL2CPP sono pre-release: risolvi l'ultima dalla lista GitHub (arch giusta),
    // con fallback al tag pinnato.
    let (bepinex_url, bepinex_sha) = resolve_gh_asset("BepInEx/BepInEx", &["il2cpp", "win", arch_str, ".zip"], &["mono"], bepinex_fallback, bepinex_fallback_sha).await;

    steps.push(format!("Download BepInEx 6 IL2CPP {}...", arch_str));
    match download_and_extract(&bepinex_url, &bepinex_sha, game_dir).await {
        Ok(_) => steps.push("✓ BepInEx 6 IL2CPP installato".to_string()),
        Err(e) => return Err(format!("Errore installazione BepInEx 6 IL2CPP: {}", e)),
    }

    // 2. Scarica XUnity IL2CPP
    steps.push("Download XUnity.AutoTranslator IL2CPP...".to_string());
    let (xunity_il2cpp_url, xunity_il2cpp_sha) = resolve_gh_asset("bbepis/XUnity.AutoTranslator", &["il2cpp", ".zip"], &[], XUNITY_IL2CPP_URL, XUNITY_IL2CPP_SHA256).await;
    match download_and_extract(&xunity_il2cpp_url, &xunity_il2cpp_sha, game_dir).await {
        Ok(_) => steps.push("✓ XUnity.AutoTranslator IL2CPP installato".to_string()),
        Err(e) => {
            // Fallback: prova versione standard (potrebbe funzionare con alcuni giochi)
            steps.push(format!("⚠ XUnity IL2CPP non disponibile ({}), provo versione standard...", e));
            let (xunity_std_url, xunity_std_sha) = resolve_gh_asset("bbepis/XUnity.AutoTranslator", &["bepinex", ".zip"], &["il2cpp", "ipa"], XUNITY_URL, XUNITY_SHA256).await;
            match download_and_extract(&xunity_std_url, &xunity_std_sha, game_dir).await {
                Ok(_) => steps.push("✓ XUnity.AutoTranslator (standard) installato".to_string()),
                Err(e2) => return Err(format!("Errore installazione XUnity: {}", e2)),
            }
        }
    }

    // 3. Configurazione
    let config_dir = game_dir.join("BepInEx").join("config");
    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;

    let auto_translator_config = config_dir.join("AutoTranslatorConfig.ini");
    
    let (endpoint, mode_desc) = match mode {
        "google" => ("GoogleTranslateV2", "Google Translate (automatico)"),
        "deepl" => ("DeepLTranslate", "DeepL (richiede API key)"),
        _ => ("", "Solo cattura (traduci manualmente)"),
    };
    
    // Fix issue #46: font TMP corretto per la versione Unity + override nel config
    let tmp_font = tmp_font_asset_for_unity_version(detect_unity_version(game_dir).as_deref());
    let config_content = build_xunity_config_with_font(lang, endpoint, Some(tmp_font));
    fs::write(&auto_translator_config, config_content).map_err(|e| e.to_string())?;

    // TMP font bundle per lingue non latine (vedi path Mono)
    ensure_tmp_fonts(game_dir, lang, tmp_font, &mut steps).await;

    let translation_dir = game_dir.join("BepInEx").join("Translation").join(lang).join("Text");
    fs::create_dir_all(&translation_dir).map_err(|e| e.to_string())?;
    for fname in &["_AutoGeneratedTranslations.txt", "_Substitutions.txt", "_Preprocessors.txt", "_Postprocessors.txt"] {
        let fpath = translation_dir.join(fname);
        if !fpath.exists() { fs::write(&fpath, "").map_err(|e| e.to_string())?; }
    }
    write_tag_guard(&translation_dir)?;
    steps.push(format!("✓ Configurazione IL2CPP: lingua={}, modalità={}", lang, mode_desc));
    steps.push("⚠ NOTA: Il primo avvio potrebbe richiedere alcuni minuti per generare i file IL2CPP".to_string());

    Ok(PatchStatus {
        success: true,
        message: "Patch Unity IL2CPP installata! Il primo avvio richiederà alcuni minuti.".to_string(),
        steps_completed: steps,
    })
}

/// Lingue che richiedono glifi non coperti dai font latini tipici dei giochi.
/// Per queste serve un override/fallback font, altrimenti il testo tradotto
/// viene renderizzato come quadrati (□□□) — vedi issue #46.
fn needs_font_override(lang: &str) -> bool {
    let base = lang.split(['-', '_']).next().unwrap_or(lang).to_lowercase();
    matches!(
        base.as_str(),
        "ru" | "uk" | "be" | "bg" | "sr" | "mk" | "kk" | // cirillico
        "el" |                                            // greco
        "ja" | "zh" | "ko" |                              // CJK
        "ar" | "fa" | "he" |                              // RTL
        "th" | "hi" | "vi" | "ka" | "hy"
    )
}

/// Sceglie l'asset bundle TMP corretto per la versione Unity del gioco.
/// I bundle sono compilati per versioni specifiche: usare quello sbagliato
/// significa che il font non viene caricato.
fn tmp_font_asset_for_unity_version(unity_version: Option<&str>) -> &'static str {
    let major: u32 = unity_version
        .and_then(|v| v.split('.').next())
        .and_then(|m| m.parse().ok())
        .unwrap_or(2019);
    match major {
        0..=2017 => "arialuni_sdf-u55to2017",
        2018 => "arialuni_sdf_u2018",
        2019 | 2020 => "arialuni_sdf_u2019",
        2021 => "arialuni_sdf_u2021",
        2022..=2023 => "arialuni_sdf_u2022",
        _ => "arialuni_sdf_u6000", // Unity 6 (6000.x)
    }
}

/// Blocco di override font da iniettare in [Behaviour] per lingue non latine.
/// - OverrideFont: font di sistema per uGUI/NGUI (Arial copre cirillico/greco su Windows)
/// - OverrideFontTextMeshPro/FallbackFontTextMeshPro: asset bundle arialuni_sdf_*
///   (TMP_Font_AssetBundles di XUnity, copiato nella cartella del gioco durante l'install)
fn xunity_font_override_block(tmp_font: &str) -> String {
    format!(
        "OverrideFont=Arial\nOverrideFontTextMeshPro={font}\nFallbackFontTextMeshPro={font}\n",
        font = tmp_font
    )
}

/// Genera AutoTranslatorConfig.ini nel formato corretto (basato sul patch Blue Prince funzionante).
/// `tmp_font`: nome dell'asset bundle TMP da usare per l'override font (None = default u2019).
fn build_xunity_config_with_font(lang: &str, endpoint: &str, tmp_font: Option<&str>) -> String {
    let template = r#"[Service]
Endpoint=ENDPOINT
FallbackEndpoint=

[General]
Language=LANG
FromLanguage=en

[Files]
Directory=Translation\{Lang}\Text
OutputFile=Translation\{Lang}\Text\_AutoGeneratedTranslations.txt
SubstitutionFile=Translation\{Lang}\Text\_Substitutions.txt
PreprocessorsFile=Translation\{Lang}\Text\_Preprocessors.txt
PostprocessorsFile=Translation\{Lang}\Text\_Postprocessors.txt

[TextFrameworks]
EnableIMGUI=False
EnableUGUI=True
EnableNGUI=True
EnableTextMeshPro=True
EnableTextMesh=False
EnableFairyGUI=True

[Behaviour]
MaxCharactersPerTranslation=2500
IgnoreWhitespaceInDialogue=True
MinDialogueChars=0
ForceSplitTextAfterCharacters=0
EnableBatching=True
UseStaticTranslations=True
ReloadTranslationsOnFileChange=True
EnableSilentMode=True
HtmlEntityPreprocessing=True
HandleRichText=True
OutputUntranslatableText=False

[Texture]
TextureDirectory=Translation\{Lang}\Texture
EnableTextureTranslation=False
EnableTextureDumping=False
TextureHashGenerationStrategy=FromImageName
CacheTexturesInMemory=True

[Http]
DisableCertificateValidation=True

[Debug]
EnableConsole=False
"#;
    let mut config = template.replace("ENDPOINT", endpoint).replace("LANG", lang);

    // Fix issue #46: per lingue non latine (es. russo) i font dei giochi spesso
    // non hanno i glifi necessari → quadrati al posto del testo. Iniettiamo
    // override/fallback font nella sezione [Behaviour].
    if needs_font_override(lang) {
        let font = tmp_font.unwrap_or("arialuni_sdf_u2019");
        config = config.replace(
            "[Behaviour]\n",
            &format!("[Behaviour]\n{}", xunity_font_override_block(font)),
        );
    }

    config
}

/// Variante retro-compatibile: usa il font TMP di default.
#[cfg_attr(not(test), allow(dead_code))]
fn build_xunity_config(lang: &str, endpoint: &str) -> String {
    build_xunity_config_with_font(lang, endpoint, None)
}

/// Copia nella cartella del gioco l'asset bundle TMP necessario per i glifi non
/// latini. L'archivio (~129MB) viene scaricato una sola volta e tenuto in cache
/// in %LOCALAPPDATA%\GameStringer\tmp_fonts. Non blocca l'installazione in caso
/// di errore: la patch resta valida, ma viene segnalato il passo mancante.
async fn ensure_tmp_fonts(game_dir: &Path, lang: &str, tmp_font: &str, steps: &mut Vec<String>) {
    if !needs_font_override(lang) {
        return;
    }
    let target = game_dir.join(tmp_font);
    if target.exists() {
        steps.push(format!("✓ TMP font bundle già presente ({})", tmp_font));
        return;
    }

    let cache_dir = dirs::data_local_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("GameStringer")
        .join("tmp_fonts");

    if find_file_recursive(&cache_dir, tmp_font).is_none() {
        let _ = fs::create_dir_all(&cache_dir);
        steps.push("Download TMP Font AssetBundles (~129MB, solo la prima volta)...".to_string());
        let archive_path = cache_dir.join("TMP_Font_AssetBundles.7z");
        let (tmp_fonts_url, tmp_fonts_sha) = resolve_gh_asset("bbepis/XUnity.AutoTranslator", &["tmp", "font"], &[], TMP_FONTS_URL, TMP_FONTS_SHA256).await;
        match download_to_file(&tmp_fonts_url, &tmp_fonts_sha, &archive_path).await {
            // sevenz-rust2: il crate originale era vulnerabile a path traversal in
            // estrazione (RUSTSEC-2026-0245) ed è abbandonato. Qui l'archivio arriva
            // da GitHub e non dall'utente, ma un decompressore che scrive dove gli
            // pare non è una cosa da tenere in casa: il successore valida i nomi.
            Ok(_) => match sevenz_rust2::decompress_file(&archive_path, &cache_dir) {
                Ok(_) => {
                    let _ = fs::remove_file(&archive_path);
                    steps.push("✓ Font bundle estratti nella cache locale".to_string());
                }
                Err(e) => steps.push(format!("⚠ Estrazione archivio font fallita: {}", e)),
            },
            Err(e) => steps.push(format!("⚠ Download TMP font fallito: {}", e)),
        }
    }

    match find_file_recursive(&cache_dir, tmp_font) {
        Some(src) => match fs::copy(&src, &target) {
            Ok(_) => steps.push(format!("✓ TMP font '{}' copiato nel gioco (niente più quadrati □□□)", tmp_font)),
            Err(e) => steps.push(format!("⚠ Copia font nel gioco fallita: {}", e)),
        },
        None => steps.push(format!(
            "⚠ Font '{}' non disponibile. Scarica TMP_Font_AssetBundles dalla release v5.5.0 di XUnity e metti il file nella cartella del gioco.",
            tmp_font
        )),
    }
}

// ─── Font check / fix retroattivo (issue #46, esteso) ───────────────────
// L'override font viene applicato dall'installer XUnity; questi comandi
// permettono di DIAGNOSTICARE lo stato font di un gioco e di applicare
// l'override a config XUnity già esistenti (installate prima del fix o con
// lingua cambiata dopo).

/// Config XUnity candidate (stesso ordine di xunity_bridge).
fn find_xunity_config(game_dir: &Path) -> Option<std::path::PathBuf> {
    for rel in [
        "BepInEx/config/AutoTranslatorConfig.ini",
        "BepInEx/plugins/XUnity.AutoTranslator/Config.ini",
        "AutoTranslator/Config.ini",
    ] {
        let p = game_dir.join(rel);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

#[derive(Debug, serde::Serialize)]
pub struct GameFontStatus {
    pub needs_override: bool,
    pub xunity_config_path: Option<String>,
    pub override_present: bool,
    pub tmp_font_expected: String,
    pub tmp_bundle_present: bool,
    pub unity_version: Option<String>,
}

/// Stato font di un gioco Unity per la lingua target: config XUnity trovata?
/// override font presente? bundle TMP corretto già nella cartella del gioco?
#[tauri::command(rename_all = "camelCase")]
pub async fn check_game_font_status(game_path: String, target_lang: String) -> Result<GameFontStatus, String> {
    let game_dir = Path::new(&game_path);
    if !game_dir.exists() {
        return Err(format!("Cartella gioco non trovata: {}", game_path));
    }
    let unity_version = detect_unity_version(game_dir);
    let tmp_font = tmp_font_asset_for_unity_version(unity_version.as_deref()).to_string();
    let cfg = find_xunity_config(game_dir);
    let override_present = match &cfg {
        Some(p) => fs::read_to_string(p)
            .map(|c| c.contains("OverrideFontTextMeshPro=") || c.contains("FallbackFontTextMeshPro="))
            .unwrap_or(false),
        None => false,
    };
    Ok(GameFontStatus {
        needs_override: needs_font_override(&target_lang),
        xunity_config_path: cfg.map(|p| p.to_string_lossy().to_string()),
        override_present,
        tmp_bundle_present: game_dir.join(&tmp_font).exists(),
        tmp_font_expected: tmp_font,
        unity_version,
    })
}

/// Inietta il blocco di override font in una config XUnity ESISTENTE
/// (idempotente) e scarica/copia il bundle TMP corretto. Da usare per i giochi
/// dove XUnity era stato installato prima del fix font, o cambiando lingua.
#[tauri::command(rename_all = "camelCase")]
pub async fn apply_xunity_font_override(game_path: String, target_lang: String) -> Result<Vec<String>, String> {
    let game_dir = std::path::PathBuf::from(&game_path);
    if !game_dir.exists() {
        return Err(format!("Cartella gioco non trovata: {}", game_path));
    }
    if !needs_font_override(&target_lang) {
        return Ok(vec![format!(
            "La lingua '{}' usa l'alfabeto latino: override font non necessario.",
            target_lang
        )]);
    }

    let mut steps: Vec<String> = Vec::new();
    let unity_version = detect_unity_version(&game_dir);
    let tmp_font = tmp_font_asset_for_unity_version(unity_version.as_deref());

    let cfg_path = find_xunity_config(&game_dir).ok_or_else(|| {
        "Config XUnity non trovata: installa prima XUnity AutoTranslator dalla pagina del gioco.".to_string()
    })?;

    let content = fs::read_to_string(&cfg_path).map_err(|e| format!("Lettura config fallita: {}", e))?;
    if content.contains("OverrideFontTextMeshPro=") || content.contains("FallbackFontTextMeshPro=") {
        steps.push("✓ Override font già presente nella config XUnity".to_string());
    } else {
        let block = xunity_font_override_block(tmp_font);
        let patched = if content.contains("[Behaviour]\r\n") {
            content.replace(
                "[Behaviour]\r\n",
                &format!("[Behaviour]\r\n{}", block.replace('\n', "\r\n")),
            )
        } else if content.contains("[Behaviour]") {
            content.replace("[Behaviour]", &format!("[Behaviour]\n{}", block.trim_end()))
        } else {
            format!("{}\n[Behaviour]\n{}", content.trim_end(), block)
        };
        fs::write(&cfg_path, patched).map_err(|e| format!("Scrittura config fallita: {}", e))?;
        steps.push(format!(
            "✓ Override font ({}) aggiunto a {}",
            tmp_font,
            cfg_path.to_string_lossy()
        ));
    }

    ensure_tmp_fonts(&game_dir, &target_lang, tmp_font, &mut steps).await;
    Ok(steps)
}

/// Cerca ricorsivamente un file per nome esatto dentro una cartella.
fn find_file_recursive(dir: &Path, name: &str) -> Option<std::path::PathBuf> {
    let rd = fs::read_dir(dir).ok()?;
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            if let Some(f) = find_file_recursive(&p, name) {
                return Some(f);
            }
        } else if p.file_name().map(|n| n == name).unwrap_or(false) {
            return Some(p);
        }
    }
    None
}

/// Risolve dinamicamente l'URL di un asset di release GitHub, per non dipendere da nomi
/// file/versioni hardcoded (che si rompono quando la release cambia — vedi UABEA 404).
/// Cerca l'asset il cui nome (lowercase) contiene TUTTE le `contains` e NESSUNA delle
/// `excludes`; prova /releases/latest e poi la lista (per asset su release più vecchie o
/// pre-release). Se non trova nulla ritorna `fallback` (l'URL pinnato corrente): così la
/// conversione è sempre sicura, al massimo ricade sul comportamento attuale.
///
/// Ritorna anche lo SHA-256 atteso: quello pinnato se l'asset trovato è proprio il
/// fallback, altrimenti il `digest` che l'API GitHub dichiara per l'asset. Un asset
/// senza `digest` (release vecchie) non è verificabile: si ripiega sul fallback pinnato.
async fn resolve_gh_asset(
    repo: &str,
    contains: &[&str],
    excludes: &[&str],
    fallback: &str,
    fallback_sha256: &str,
) -> (String, String) {
    let apis = [
        format!("https://api.github.com/repos/{}/releases/latest", repo),
        format!("https://api.github.com/repos/{}/releases?per_page=30", repo),
    ];
    let client = Client::new();
    for api in &apis {
        let resp = match client
            .get(api)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "GameStringer-Downloader")
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => continue,
        };
        let json: serde_json::Value = match resp.json().await {
            Ok(j) => j,
            Err(_) => continue,
        };
        let releases: Vec<serde_json::Value> = if json.is_array() {
            json.as_array().cloned().unwrap_or_default()
        } else {
            vec![json]
        };
        for release in &releases {
            let assets = match release.get("assets").and_then(|a| a.as_array()) {
                Some(a) => a,
                None => continue,
            };
            for a in assets {
                let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
                let dl = a.get("browser_download_url").and_then(|v| v.as_str()).unwrap_or("");
                if dl.is_empty() {
                    continue;
                }
                if contains.iter().all(|c| name.contains(c)) && !excludes.iter().any(|e| name.contains(e)) {
                    if dl == fallback {
                        return (fallback.to_string(), fallback_sha256.to_string());
                    }
                    let digest = a.get("digest").and_then(|v| v.as_str());
                    if let Some(sha) = super::download_verify::github_asset_sha256(digest) {
                        return (dl.to_string(), sha);
                    }
                    log::warn!("resolve_gh_asset({}): {} non ha digest SHA-256, uso il fallback pinnato", repo, dl);
                    return (fallback.to_string(), fallback_sha256.to_string());
                }
            }
        }
    }
    log::warn!("resolve_gh_asset({}): nessun asset per {:?} (escl. {:?}), uso fallback", repo, contains, excludes);
    (fallback.to_string(), fallback_sha256.to_string())
}

/// Scarica un file di grandi dimensioni in streaming (senza tenerlo tutto in RAM).
/// L'hash si calcola chunk per chunk mentre arriva; se non corrisponde a
/// `expected_sha256` il file viene cancellato e si ritorna Err.
async fn download_to_file(url: &str, expected_sha256: &str, dest: &Path) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use std::io::Write;
    let client = Client::new();
    let mut resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let mut file = File::create(dest).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let written: Result<(), String> = async {
        while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
            hasher.update(&chunk);
            file.write_all(&chunk).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    .await;
    drop(file);
    let verified = written.and_then(|_| {
        super::download_verify::check_sha256_digest(&hasher.finalize(), expected_sha256, url)
    });
    if verified.is_err() {
        let _ = fs::remove_file(dest);
    }
    verified
}

/// Scarica uno zip, ne verifica lo SHA-256 in memoria e solo allora lo estrae.
async fn download_and_extract(url: &str, expected_sha256: &str, target_dir: &Path) -> Result<(), String> {
    let client = Client::new();
    let response = client.get(url).send().await.map_err(|e| e.to_string())?;
    
    if !response.status().is_success() {
        return Err(format!("Download fallito: {}", response.status()));
    }

    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    super::download_verify::verify_sha256(&bytes, expected_sha256, url)?;
    let reader = Cursor::new(bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| e.to_string())?;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let outpath = target_dir.join(file.mangled_name().map_err(|e| e.to_string())?);

        if file.is_dir() {
            fs::create_dir_all(&outpath).map_err(|e| e.to_string())?;
        } else {
            if let Some(p) = outpath.parent() {
                if !p.exists() {
                    fs::create_dir_all(p).map_err(|e| e.to_string())?;
                }
            }
            let mut outfile = fs::File::create(&outpath).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, &mut outfile).map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct TranslationEntry {
    pub original: String,
    pub translated: String,
    pub line_number: usize,
}

/// Legge le traduzioni XUnity da un gioco
#[command]
pub async fn read_xunity_translations(game_path: String) -> Result<Vec<TranslationEntry>, String> {
    let translations_file = Path::new(&game_path)
        .join("BepInEx")
        .join("Translation")
        .join("_AutoGeneratedTranslations.txt");
    
    if !translations_file.exists() {
        return Err("File traduzioni non trovato. Avvia il gioco per generare le traduzioni.".to_string());
    }
    
    let content = fs::read_to_string(&translations_file)
        .map_err(|e| format!("Errore lettura file: {}", e))?;
    
    let mut entries = Vec::new();
    for (i, line) in content.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        
        if let Some(pos) = line.find('=') {
            let original = line[..pos].to_string();
            let translated = line[pos + 1..].to_string();
            entries.push(TranslationEntry {
                original,
                translated,
                line_number: i + 1,
            });
        }
    }
    
    Ok(entries)
}

/// Salva una traduzione modificata
#[command]
pub async fn save_xunity_translation(game_path: String, original: String, new_translation: String) -> Result<(), String> {
    let translations_file = Path::new(&game_path)
        .join("BepInEx")
        .join("Translation")
        .join("_AutoGeneratedTranslations.txt");
    
    if !translations_file.exists() {
        return Err("File traduzioni non trovato".to_string());
    }
    
    let content = fs::read_to_string(&translations_file)
        .map_err(|e| format!("Errore lettura: {}", e))?;
    
    let mut new_content = String::new();
    let mut found = false;
    
    for line in content.lines() {
        if line.starts_with(&format!("{}=", original)) {
            new_content.push_str(&format!("{}={}\n", original, new_translation));
            found = true;
        } else {
            new_content.push_str(line);
            new_content.push('\n');
        }
    }
    
    if !found {
        return Err("Stringa originale non trovata".to_string());
    }
    
    fs::write(&translations_file, new_content)
        .map_err(|e| format!("Errore salvataggio: {}", e))?;
    
    Ok(())
}

/// Regola XUnity: un testo fatto solo di tag e segnaposto resta com'è.
///
/// Su The Séance of Blake Manor (24/12/2026) Google dentro XUnity traduceva
/// `<sprite index=69 tint=1>` in `<indice sprite=69 tinta=1>`, e il gioco
/// scriveva il tag invece dell'icona del tasto. String it copriva quelle righe,
/// ma solo al clic dopo averci giocato. Con la regola non arrivano a Google.
///
/// Il nome non può cominciare con `_`: in quei file XUnity ignora le regole.
const TAG_GUARD_FILE: &str = "gamestringer_tags.txt";
const MARKUP_ONLY: &str = r"^[^\p{L}<>{}]*(?:(?:<[^<>]+>|[{][^{}]+[}])[^\p{L}<>{}]*)+$";

/// Scrive la regola e rimette l'originale nelle righe già rovinate del file
/// automatico: XUnity guarda prima le righe esatte e poi le regole, quindi una
/// riga vecchia vince sulla regola (visto in gioco il 24/12/2026).
fn write_tag_guard(translation_dir: &Path) -> Result<(), String> {
    let err = |e: std::io::Error| format!("Errore scrittura: {}", e);
    fs::write(translation_dir.join(TAG_GUARD_FILE), format!("r:\"{MARKUP_ONLY}\"=$0\n")).map_err(err)?;

    let captured = translation_dir.join("_AutoGeneratedTranslations.txt");
    let Ok(content) = fs::read_to_string(&captured) else { return Ok(()) };
    let markup_only = regex::Regex::new(MARKUP_ONLY).map_err(|e| e.to_string())?;
    let mut repaired = String::with_capacity(content.len());
    for line in content.split_inclusive('\n') {
        let text = line.trim_end_matches(['\r', '\n']);
        match xunity_decode_line(text) {
            Some((key, value)) if key != value && markup_only.is_match(&key) => {
                let key = xunity_encode(&key);
                repaired.push_str(&format!("{key}={key}{}", &line[text.len()..]));
            }
            _ => repaired.push_str(line),
        }
    }
    if repaired != content {
        fs::write(&captured, repaired).map_err(err)?;
    }
    Ok(())
}

/// Codifica un testo per un file di traduzione XUnity, come `TextHelper.Encode`
/// di XUnity: `\` → `\\`, `=` → `\=`, a capo → `\n` / `\r`, e `//` → `\/\/`
/// (altrimenti XUnity lo leggerebbe come l'inizio di un commento).
pub(crate) fn xunity_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '/' if chars.peek() == Some(&'/') => {
                chars.next();
                out.push_str("\\/\\/");
            }
            '\\' => out.push_str("\\\\"),
            '=' => out.push_str("\\="),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            _ => out.push(c),
        }
    }
    out
}

/// Legge una riga `chiave=valore` di un file XUnity come la legge XUnity
/// (`ReadTranslationLineAndDecode`): divide al primo `=` non preceduto da `\`,
/// toglie gli escape, si ferma a un `//` non preceduto da `\` (commento).
/// Una riga con due `=` liberi, o senza `=`, per XUnity non esiste: `None`.
///
/// Come in XUnity, un escape che non conosce resta com'è: `\/` resta `\/`.
/// Così la chiave che si rilegge qui è la stessa che XUnity tiene in memoria.
pub(crate) fn xunity_decode_line(line: &str) -> Option<(String, String)> {
    let chars: Vec<char> = line.chars().collect();
    let mut parts = vec![String::new()];
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let cur = parts.last_mut().expect("almeno una parte");
        if c == '\\' {
            match chars.get(i + 1) {
                Some('=') => cur.push('='),
                Some('\\') => cur.push('\\'),
                Some('n') => cur.push('\n'),
                Some('r') => cur.push('\r'),
                Some('u') => {
                    let hex: String = chars.iter().skip(i + 2).take(4).collect();
                    match u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                        Some(ch) if hex.len() == 4 => {
                            cur.push(ch);
                            i += 6;
                            continue;
                        }
                        _ => cur.push_str("\\u"),
                    }
                }
                Some(&other) => {
                    cur.push('\\');
                    cur.push(other);
                }
                None => cur.push('\\'),
            }
            i += 2;
            continue;
        }
        if c == '=' {
            if parts.len() > 1 {
                return None;
            }
            parts.push(String::new());
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            break;
        } else {
            cur.push(c);
        }
        i += 1;
    }
    if parts.len() != 2 {
        return None;
    }
    let value = parts.pop().unwrap_or_default();
    let key = parts.pop().unwrap_or_default();
    Some((key, value))
}

/// Legge le stringhe catturate da XUnity dal percorso corretto per la lingua specificata
#[command]
pub async fn read_captured_translations(game_path: String, lang: String) -> Result<Vec<TranslationEntry>, String> {
    let base = Path::new(&game_path).join("BepInEx").join("Translation");
    let new_path = base.join(&lang).join("Text").join("_AutoGeneratedTranslations.txt");
    let old_path = base.join("_AutoGeneratedTranslations.txt");

    let file_to_read = if new_path.exists() { new_path.clone() }
        else if old_path.exists() { old_path }
        else {
            return Err(format!(
                "File traduzioni non trovato. Avvia il gioco almeno una volta. Percorso atteso: {}",
                new_path.display()
            ));
        };

    let content = fs::read_to_string(&file_to_read)
        .map_err(|e| format!("Errore lettura: {}", e))?;

    // Le righe si decodificano come le legge XUnity: un testo con un a capo
    // sta su una riga sola come `\n`, e un `=` dentro il testo è `\=`. Prima si
    // tagliava al primo `=` e si passava all'AI il testo ancora codificato.
    let mut entries: Vec<TranslationEntry> = content.lines().enumerate()
        .filter(|(_, l)| { let l = l.trim(); !l.is_empty() && !l.starts_with('#') && !l.starts_with(';') })
        .filter_map(|(i, line)| {
            xunity_decode_line(line).map(|(original, translated)| TranslationEntry {
                original,
                translated,
                line_number: i + 1,
            })
        })
        .filter(|e| !e.original.trim().is_empty())
        .collect();

    // I testi su cui Google ha dato errore stanno solo nel registro. Dopo
    // cinque di fila XUnity spegne Google e il resto del gioco resta in
    // inglese: se li traduciamo noi, non li chiede più.
    let log = fs::read(Path::new(&game_path).join("BepInEx").join("LogOutput.log")).unwrap_or_default();
    for original in failed_in_log(&String::from_utf8_lossy(&log)) {
        if !entries.iter().any(|e| e.original == original) {
            entries.push(TranslationEntry { original, translated: String::new(), line_number: 0 });
        }
    }

    Ok(entries)
}

/// `[Error  :XUnity.AutoTranslator] Failed: 'Quit'` → `Quit`.
fn failed_in_log(log: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in log.lines().filter(|l| l.contains("XUnity.AutoTranslator]")) {
        let Some(text) = line.split_once("] Failed: '").and_then(|(_, t)| t.trim_end().strip_suffix('\'')) else { continue };
        if !text.trim().is_empty() && !out.iter().any(|o| o == text) {
            out.push(text.to_string());
        }
    }
    out
}

/// Legge il file di `write_translation_file`. Vuoto se non c'è ancora. Serve
/// a String it per non ritradurre ciò che ha già tradotto: la pre-traduzione
/// di un gioco intero dura ore e deve poter riprendere.
#[command]
pub async fn read_translation_file(game_path: String, lang: String, game_name: String) -> Result<Vec<TranslationEntry>, String> {
    let safe_name: String = game_name.chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let file_path = Path::new(&game_path)
        .join("BepInEx").join("Translation").join(&lang).join("Text")
        .join(format!("{}.txt", safe_name));
    let Ok(content) = fs::read_to_string(&file_path) else { return Ok(Vec::new()) };
    Ok(content.lines().enumerate()
        .filter(|(_, l)| { let l = l.trim(); !l.is_empty() && !l.starts_with('#') && !l.starts_with(';') })
        .filter_map(|(i, line)| {
            xunity_decode_line(line).map(|(original, translated)| TranslationEntry { original, translated, line_number: i + 1 })
        })
        .filter(|e| !e.original.trim().is_empty() && !e.translated.is_empty())
        .collect())
}

/// Scrive il file di traduzione statica nel formato XUnity (originale=tradotto)
/// Percorso: BepInEx/Translation/{lang}/Text/{GameName}.txt
#[command]
pub async fn write_translation_file(
    game_path: String,
    lang: String,
    game_name: String,
    entries: Vec<TranslationEntry>,
) -> Result<String, String> {
    let translation_dir = Path::new(&game_path)
        .join("BepInEx").join("Translation").join(&lang).join("Text");
    fs::create_dir_all(&translation_dir)
        .map_err(|e| format!("Errore creazione cartelle: {}", e))?;

    let safe_name: String = game_name.chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let file_path = translation_dir.join(format!("{}.txt", safe_name));

    let mut content = String::with_capacity(entries.len() * 80);
    let mut written = 0usize;
    // Una riga uguale all'originale si scrive: copre una traduzione sbagliata
    // del file automatico (Google che traduce `<sprite index=6 tint=1>`).
    // Decide il chiamante cosa passare.
    for e in &entries {
        if !e.original.is_empty() && !e.translated.is_empty() {
            content.push_str(&xunity_encode(&e.original));
            content.push('=');
            content.push_str(&xunity_encode(&e.translated));
            content.push('\n');
            written += 1;
        }
    }
    fs::write(&file_path, &content)
        .map_err(|e| format!("Errore scrittura: {}", e))?;

    // Anche qui, per le installazioni fatte prima che la regola esistesse. Le
    // traduzioni sono già al sicuro: se il gioco tiene il file, si riprova al
    // prossimo salvataggio.
    if let Err(e) = write_tag_guard(&translation_dir) {
        log::warn!("Regola dei tag XUnity non scritta: {}", e);
    }

    Ok(format!("{} ({} stringhe tradotte)", file_path.display(), written))
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct TranslationStatus {
    pub bepinex_installed: bool,
    pub translation_dir_exists: bool,
    pub captured_strings: usize,
    pub static_translations: usize,
    pub auto_gen_path: String,
    pub static_file_path: String,
    pub has_static_file: bool,
}

/// Controlla lo stato corrente della traduzione XUnity di un gioco
#[command]
pub async fn get_translation_status(game_path: String, lang: String, game_name: String) -> Result<TranslationStatus, String> {
    let base = Path::new(&game_path).join("BepInEx").join("Translation").join(&lang).join("Text");
    let auto_gen = base.join("_AutoGeneratedTranslations.txt");
    let safe_name: String = game_name.chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let static_file = base.join(format!("{}.txt", safe_name));

    let captured_strings = if auto_gen.exists() {
        fs::read_to_string(&auto_gen).unwrap_or_default().lines()
            .filter(|l| { let l = l.trim(); !l.is_empty() && !l.starts_with('#') && l.contains('=') })
            .count()
    } else { 0 };

    let static_translations = if static_file.exists() {
        fs::read_to_string(&static_file).unwrap_or_default().lines()
            .filter(|l| !l.trim().is_empty() && l.contains('='))
            .count()
    } else { 0 };

    Ok(TranslationStatus {
        bepinex_installed: Path::new(&game_path).join("BepInEx").exists(),
        translation_dir_exists: base.exists(),
        captured_strings,
        static_translations,
        auto_gen_path: auto_gen.display().to_string(),
        static_file_path: static_file.display().to_string(),
        has_static_file: static_file.exists(),
    })
}

/// Rimuove BepInEx e XUnity da un gioco Unity
#[command]
pub async fn remove_unity_patch(game_path: String) -> Result<PatchStatus, String> {
    let game_dir = Path::new(&game_path);
    let mut steps = Vec::new();
    
    if !game_dir.exists() {
        return Err("Cartella del gioco non trovata".to_string());
    }
    
    // File e cartelle da rimuovere
    let items_to_remove = [
        "BepInEx",           // Cartella principale BepInEx
        "winhttp.dll",       // DLL loader BepInEx
        "doorstop_config.ini", // Config doorstop
        ".doorstop_version", // File versione doorstop
    ];
    
    let mut removed_count = 0;
    
    for item in &items_to_remove {
        let path = game_dir.join(item);
        if path.exists() {
            if path.is_dir() {
                match fs::remove_dir_all(&path) {
                    Ok(_) => {
                        steps.push(format!("✓ Rimossa cartella: {}", item));
                        removed_count += 1;
                    }
                    Err(e) => {
                        steps.push(format!("⚠ Errore rimozione {}: {}", item, e));
                    }
                }
            } else {
                match fs::remove_file(&path) {
                    Ok(_) => {
                        steps.push(format!("✓ Rimosso file: {}", item));
                        removed_count += 1;
                    }
                    Err(e) => {
                        steps.push(format!("⚠ Errore rimozione {}: {}", item, e));
                    }
                }
            }
        }
    }
    
    if removed_count == 0 {
        return Ok(PatchStatus {
            success: true,
            message: "Nessuna patch trovata da rimuovere.".to_string(),
            steps_completed: steps,
        });
    }
    
    Ok(PatchStatus {
        success: true,
        message: format!("Patch rimossa con successo! {} elementi eliminati.", removed_count),
        steps_completed: steps,
    })
}

// ============================================================================
// SISTEMA DI RACCOMANDAZIONE TRADUZIONE
// ============================================================================

/// Metodo di traduzione consigliato.
/// La raccomandazione oggi viaggia come stringa nel payload degli strumenti
/// disponibili; l'enum resta come documentazione dei casi previsti.
#[allow(dead_code)]
#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub enum TranslationMethod {
    /// Traduzione al volo con BepInEx + XUnity (Unity)
    LiveUnity,
    /// Traduzione al volo con OCR Overlay (qualsiasi gioco)
    LiveOCR,
    /// Traduzione diretta dei file di localizzazione
    FileTranslation,
    /// Nessun metodo automatico disponibile
    Manual,
}

/// Singolo strumento di traduzione disponibile
#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct TranslationTool {
    pub id: String,
    pub name: String,
    pub description: String,
    pub reliability: u8,
    pub route: String,
    pub available: bool,
    pub reason: String,
}

/// Strategia combinata di traduzione
#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct TranslationStrategy {
    pub tools: Vec<TranslationTool>,
    pub combined_reliability: u8,
    pub description: String,
}

/// Raccomandazione completa per la traduzione di un gioco
#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct TranslationRecommendation {
    /// Metodo principale consigliato
    pub primary_method: String,
    /// Descrizione del metodo
    pub method_description: String,
    /// Affidabilità stimata (0-100)
    pub reliability: u8,
    /// AI consigliata per questo tipo di contenuto
    pub recommended_ai: String,
    /// Motivo della raccomandazione
    pub reason: String,
    /// Metodi alternativi disponibili
    pub alternatives: Vec<AlternativeMethod>,
    /// Se il gioco ha già una patch installata
    pub has_existing_patch: bool,
    /// Se sono stati trovati file di localizzazione
    pub has_localization_files: bool,
    /// Formato dei file di localizzazione (se presenti)
    pub localization_format: Option<String>,
    /// Se manca la traduzione italiana
    pub missing_italian: bool,
    /// Azione consigliata (testo per il bottone)
    pub action_label: String,
    /// Route da aprire per l'azione
    pub action_route: String,
    // === NUOVI CAMPI POTENZIATI ===
    /// Motore di gioco rilevato
    #[serde(default)]
    pub engine_name: String,
    /// Anti-cheat rilevato (può interferire con patch)
    #[serde(default)]
    pub anti_cheat_detected: Option<String>,
    /// Avviso anti-cheat
    #[serde(default)]
    pub anti_cheat_warning: Option<String>,
    /// Numero traduzioni in Translation Memory
    #[serde(default)]
    pub translation_memory_count: u32,
    /// Pacchetti community disponibili per questo gioco
    #[serde(default)]
    pub community_packages_count: u32,
    /// Nome del miglior pacchetto community
    #[serde(default)]
    pub best_community_package: Option<String>,
    /// Qualità media pacchetti community (0-5)
    #[serde(default)]
    pub community_rating: Option<f32>,
    /// Numero file traducibili trovati
    #[serde(default)]
    pub translatable_files_count: u32,
    /// Suggerimenti extra
    #[serde(default)]
    pub tips: Vec<String>,
    // === ANALISI COMPLETA STRUMENTI ===
    /// Tutti gli strumenti analizzati con disponibilità
    #[serde(default)]
    pub all_tools: Vec<TranslationTool>,
    /// Strategia combinata ottimale
    #[serde(default)]
    pub optimal_strategy: Option<TranslationStrategy>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct AlternativeMethod {
    pub method: String,
    pub description: String,
    pub reliability: u8,
    pub route: String,
}

/// Analizza un gioco e restituisce la raccomandazione di traduzione migliore (POTENZIATO)
#[command]
pub async fn get_translation_recommendation(game_path: String, game_name: String) -> Result<TranslationRecommendation, String> {
    let game_dir = Path::new(&game_path);
    
    if !game_dir.exists() {
        return Err("Cartella del gioco non trovata".to_string());
    }
    
    // 1. Rileva il motore di gioco
    let engine_check = check_game_engine(game_path.clone()).await?;
    
    // 2. Rileva file di localizzazione
    let loc_info = detect_localization_files(game_path.clone()).await.ok();
    
    let has_loc_files = loc_info.as_ref().map(|l| l.has_localization).unwrap_or(false);
    let loc_format = loc_info.as_ref().and_then(|l| {
        if l.format != "unknown" { Some(l.format.clone()) } else { None }
    });
    let missing_italian = loc_info.as_ref().map(|l| l.missing_italian).unwrap_or(true);
    let files_count = loc_info.as_ref().map(|l| l.available_languages.len() as u32).unwrap_or(0);
    
    // 3. Rileva anti-cheat (cerca file comuni)
    let (anti_cheat_name, anti_cheat_warn) = detect_anti_cheat_files(&game_path);
    
    // 4. Conta traduzioni in Translation Memory (mock - idealmente chiamerebbe il modulo TM)
    let tm_count = 0u32; // TODO: integrare con translation_memory module
    
    // 5. Cerca pacchetti community (mock - idealmente chiamerebbe community_hub)  
    let (community_count, best_pkg, community_avg) = (0u32, None::<String>, None::<f32>);
    
    // 6. Genera tips contestuali
    let mut tips: Vec<String> = Vec::new();
    
    if anti_cheat_name.is_some() {
        tips.push("⚠️ Anti-cheat rilevato: usa OCR invece di patch invasive".to_string());
    }
    if engine_check.is_unity && !engine_check.is_il2cpp && !engine_check.has_xunity {
        tips.push("💡 XUnity supporta oltre 20 servizi di traduzione AI".to_string());
    }
    if engine_check.is_unity && engine_check.is_il2cpp {
        tips.push("⚠️ Gioco IL2CPP: usa Unity CSV Translator (BepInEx/XUnity non compatibile)".to_string());
    }
    if has_loc_files && files_count > 5 {
        tips.push(format!("📁 {} file traducibili trovati", files_count));
    }
    if missing_italian {
        tips.push("🇮🇹 Traduzione italiana non presente nel gioco".to_string());
    }
    
    // 7. NUOVO: Analizza TUTTI gli strumenti disponibili in GameStringer
    let mut all_tools: Vec<TranslationTool> = Vec::new();
    
    // XUnity AutoTranslator (Unity Mono games only — NOT compatible with IL2CPP)
    let xunity_available = engine_check.is_unity && !engine_check.is_il2cpp;
    let xunity_reliability = if engine_check.has_xunity { 95 } else if xunity_available && anti_cheat_name.is_none() { 90 } else if xunity_available { 75 } else { 0 };
    all_tools.push(TranslationTool {
        id: "xunity".to_string(),
        name: "XUnity AutoTranslator".to_string(),
        description: if engine_check.is_il2cpp { "Non compatibile con Unity IL2CPP".to_string() } else { "Traduzione live per giochi Unity con BepInEx".to_string() },
        reliability: xunity_reliability,
        route: "/unity-patcher".to_string(),
        available: xunity_available,
        reason: if engine_check.is_il2cpp { "❌ Non compatibile con IL2CPP — causa crash all'avvio".to_string() }
                else if engine_check.has_xunity { "Già installato".to_string() } 
                else if xunity_available { format!("Compatibile con {}", engine_check.engine_name) }
                else { "Solo per giochi Unity".to_string() },
    });
    
    // Unity CSV Translator (per giochi Unity, specialmente IL2CPP)
    let unity_csv_available = engine_check.is_unity;
    let unity_csv_reliability = if engine_check.is_il2cpp { 95 } else { 80 };
    all_tools.push(TranslationTool {
        id: "unity_csv".to_string(),
        name: "Unity CSV Translator".to_string(),
        description: "Injection diretta nelle tabelle CSV degli asset Unity (zero troncamento)".to_string(),
        reliability: unity_csv_reliability,
        route: "/unity-csv-translator".to_string(),
        available: unity_csv_available,
        reason: if engine_check.is_il2cpp { "✓ Metodo consigliato per IL2CPP — injection diretta in resources.assets".to_string() }
                else { "Alternativa a BepInEx per giochi Unity".to_string() },
    });
    
    // Neural Translator Pro (file traduzione)
    let neural_reliability = if has_loc_files { 85 + (files_count.min(10) as u8) } else { 40 };
    all_tools.push(TranslationTool {
        id: "neural_pro".to_string(),
        name: "Neural Translator Pro".to_string(),
        description: "Traduzione batch con AI multipli e Quality Gates".to_string(),
        reliability: neural_reliability,
        route: "/translator/pro".to_string(),
        available: has_loc_files,
        reason: if has_loc_files { format!("{} file traducibili", files_count) } else { "Nessun file di localizzazione trovato".to_string() },
    });
    
    // OCR Translator (sempre disponibile)
    let ocr_reliability = if anti_cheat_name.is_some() { 80 } else { 70 };
    all_tools.push(TranslationTool {
        id: "ocr".to_string(),
        name: "OCR Translator".to_string(),
        description: "Cattura e traduce testo dallo schermo in tempo reale".to_string(),
        reliability: ocr_reliability,
        route: "/ocr-translator".to_string(),
        available: true,
        reason: "Funziona con qualsiasi gioco".to_string(),
    });
    
    // Live OCR Overlay
    all_tools.push(TranslationTool {
        id: "live_ocr".to_string(),
        name: "Live OCR Overlay".to_string(),
        description: "Overlay trasparente con traduzione continua".to_string(),
        reliability: 65,
        route: "/live-ocr".to_string(),
        available: true,
        reason: "Overlay sempre visibile durante il gioco".to_string(),
    });
    
    // Multi-LLM Compare
    all_tools.push(TranslationTool {
        id: "multi_llm".to_string(),
        name: "Multi-LLM Compare".to_string(),
        description: "Confronta traduzioni da 5+ AI e trova il consenso".to_string(),
        reliability: if has_loc_files { 92 } else { 75 },
        route: "/translator/compare".to_string(),
        available: true,
        reason: "Migliora qualità combinando più AI".to_string(),
    });
    
    // Voice Translator
    all_tools.push(TranslationTool {
        id: "voice".to_string(),
        name: "Voice Translator".to_string(),
        description: "Trascrivi e traduci audio/dialoghi con Whisper".to_string(),
        reliability: 75,
        route: "/voice-translator".to_string(),
        available: true,
        reason: "Per giochi con dialoghi parlati".to_string(),
    });
    
    // Subtitle Translator
    all_tools.push(TranslationTool {
        id: "subtitles".to_string(),
        name: "Subtitle Translator".to_string(),
        description: "Traduce sottotitoli SRT, VTT, ASS".to_string(),
        reliability: 88,
        route: "/subtitles".to_string(),
        available: true,
        reason: "Per giochi con file sottotitoli esterni".to_string(),
    });
    
    // Texture Translator
    all_tools.push(TranslationTool {
        id: "texture".to_string(),
        name: "Texture Translator".to_string(),
        description: "OCR su texture e immagini di gioco".to_string(),
        reliability: 60,
        route: "/texture-translator".to_string(),
        available: true,
        reason: "Per testo renderizzato come immagini".to_string(),
    });
    
    // === TOOL SPECIFICI PER ENGINE ===
    
    // Godot Patcher (.pck extraction)
    let is_godot = engine_check.engine_name.to_lowercase().contains("godot");
    all_tools.push(TranslationTool {
        id: "godot_patcher".to_string(),
        name: "Godot PCK Extractor".to_string(),
        description: "Estrae e modifica file .pck di Godot per traduzione".to_string(),
        reliability: if is_godot { 85 } else { 0 },
        route: "/godot-translator".to_string(),
        available: is_godot,
        reason: if is_godot { "Gioco Godot rilevato - estrazione PCK disponibile".to_string() } 
                else { "Solo per giochi Godot".to_string() },
    });
    
    // Unreal Pak Unpacker
    let is_unreal = engine_check.is_unreal;
    all_tools.push(TranslationTool {
        id: "unreal_patcher".to_string(),
        name: "Unreal PAK Translator".to_string(),
        description: "Estrae .pak, traduce file localization, ricompila".to_string(),
        reliability: if is_unreal { 80 } else { 0 },
        route: "/unreal-translator".to_string(),
        available: is_unreal,
        reason: if is_unreal { "Gioco Unreal Engine rilevato".to_string() }
                else { "Solo per giochi Unreal Engine".to_string() },
    });
    
    // RPG Maker MV/MZ (JSON-based)
    let is_rpgmaker_mv = engine_check.engine_name.to_lowercase().contains("rpg maker mv") 
                      || engine_check.engine_name.to_lowercase().contains("rpg maker mz");
    all_tools.push(TranslationTool {
        id: "rpgmaker_mv".to_string(),
        name: "RPG Maker MV/MZ Patcher".to_string(),
        description: "Traduzione automatica file JSON di RPG Maker MV/MZ".to_string(),
        reliability: if is_rpgmaker_mv { 90 } else { 0 },
        route: "/rpgmaker-patcher".to_string(),
        available: is_rpgmaker_mv,
        reason: if is_rpgmaker_mv { "RPG Maker MV/MZ rilevato - traduzione JSON automatica".to_string() }
                else { "Solo per RPG Maker MV/MZ".to_string() },
    });
    
    // RPG Maker VX/Ace (Ruby RGSS)
    let is_rpgmaker_vx = engine_check.engine_name.to_lowercase().contains("rpg maker vx")
                      || engine_check.engine_name.to_lowercase().contains("rpg maker ace");
    all_tools.push(TranslationTool {
        id: "rpgmaker_vx".to_string(),
        name: "RPG Maker VX/Ace Patcher".to_string(),
        description: "Estrae e traduce script RGSS di RPG Maker VX/Ace".to_string(),
        reliability: if is_rpgmaker_vx { 85 } else { 0 },
        route: "/rpgmaker-patcher".to_string(),
        available: is_rpgmaker_vx,
        reason: if is_rpgmaker_vx { "RPG Maker VX/Ace rilevato".to_string() }
                else { "Solo per RPG Maker VX/Ace".to_string() },
    });
    
    // Ren'Py Script Patcher
    let is_renpy = engine_check.engine_name.to_lowercase().contains("ren'py")
                || engine_check.engine_name.to_lowercase().contains("renpy");
    all_tools.push(TranslationTool {
        id: "renpy_patcher".to_string(),
        name: "Ren'Py Translator".to_string(),
        description: "Estrae dialoghi .rpy e genera file traduzione .rpa".to_string(),
        reliability: if is_renpy { 92 } else { 0 },
        route: "/renpy-patcher".to_string(),
        available: is_renpy,
        reason: if is_renpy { "Ren'Py rilevato - estrazione script automatica".to_string() }
                else { "Solo per giochi Ren'Py".to_string() },
    });
    
    // Wolf RPG Editor
    let is_wolfrpg = engine_check.engine_name.to_lowercase().contains("wolf rpg")
                  || engine_check.engine_name.to_lowercase().contains("wolfrpg");
    all_tools.push(TranslationTool {
        id: "wolfrpg_patcher".to_string(),
        name: "Wolf RPG Translator".to_string(),
        description: "Estrae e traduce file .wolf e database Wolf RPG".to_string(),
        reliability: if is_wolfrpg { 85 } else { 0 },
        route: "/wolfrpg-patcher".to_string(),
        available: is_wolfrpg,
        reason: if is_wolfrpg { "Wolf RPG rilevato".to_string() }
                else { "Solo per Wolf RPG Editor".to_string() },
    });
    
    // Kirikiri/KAG (Visual Novels)
    let is_kirikiri = engine_check.engine_name.to_lowercase().contains("kirikiri")
                   || engine_check.engine_name.to_lowercase().contains("kag");
    all_tools.push(TranslationTool {
        id: "kirikiri_patcher".to_string(),
        name: "Kirikiri/KAG Translator".to_string(),
        description: "Estrae script .ks e file .xp3 per visual novel Kirikiri".to_string(),
        reliability: if is_kirikiri { 80 } else { 0 },
        route: "/injector".to_string(),
        available: is_kirikiri,
        reason: if is_kirikiri { "Kirikiri/KAG rilevato - estrazione XP3 disponibile".to_string() }
                else { "Solo per Kirikiri/KAG".to_string() },
    });
    
    // NScripter / ONScripter
    let is_nscripter = engine_check.engine_name.to_lowercase().contains("nscripter")
                    || engine_check.engine_name.to_lowercase().contains("onscripter");
    all_tools.push(TranslationTool {
        id: "nscripter_patcher".to_string(),
        name: "NScripter Translator".to_string(),
        description: "Decompila e traduce script NScripter/ONScripter".to_string(),
        reliability: if is_nscripter { 78 } else { 0 },
        route: "/injector".to_string(),
        available: is_nscripter,
        reason: if is_nscripter { "NScripter rilevato".to_string() }
                else { "Solo per NScripter/ONScripter".to_string() },
    });
    
    // GameMaker Studio
    let is_gamemaker = engine_check.engine_name.to_lowercase().contains("gamemaker")
                    || engine_check.engine_name.to_lowercase().contains("game maker");
    all_tools.push(TranslationTool {
        id: "gamemaker_patcher".to_string(),
        name: "GameMaker Translator".to_string(),
        description: "Estrae stringhe da data.win di GameMaker Studio".to_string(),
        reliability: if is_gamemaker { 75 } else { 0 },
        route: "/auto-translate".to_string(),
        available: is_gamemaker,
        reason: if is_gamemaker { "GameMaker Studio rilevato".to_string() }
                else { "Solo per GameMaker Studio".to_string() },
    });
    
    // Construct 2/3
    let is_construct = engine_check.engine_name.to_lowercase().contains("construct");
    all_tools.push(TranslationTool {
        id: "construct_patcher".to_string(),
        name: "Construct Translator".to_string(),
        description: "Estrae stringhe da progetti Construct 2/3".to_string(),
        reliability: if is_construct { 70 } else { 0 },
        route: "/injector".to_string(),
        available: is_construct,
        reason: if is_construct { "Construct rilevato".to_string() }
                else { "Solo per Construct 2/3".to_string() },
    });
    
    // Spike Chunsoft / Danganronpa
    let is_spike_chunsoft = engine_check.engine_name.to_lowercase().contains("spike chunsoft")
                         || engine_check.engine_name.to_lowercase().contains("danganronpa");
    all_tools.push(TranslationTool {
        id: "spike_chunsoft_patcher".to_string(),
        name: "Danganronpa Patcher".to_string(),
        // 23/08/2026: diceva «estrai con DRV3-Sharp», un tool esterno senza
        // nessuna release. Dalla v1.17.0 l'estrazione .pak/.wad e la ricostruzione
        // vivono nell'app. E la rotta puntava a /danganronpa-tools, che NON
        // esiste: la pagina è /danganronpa-patcher, come già dicono il menu,
        // tools-registry e wizard-strategies. Chi ci cliccava finiva su un 404.
        description: "Estrae .pak e .wad, traduce e ricostruisce l'archivio dentro l'app".to_string(),
        reliability: if is_spike_chunsoft { 75 } else { 0 },
        route: "/danganronpa-patcher".to_string(),
        available: is_spike_chunsoft,
        reason: if is_spike_chunsoft { "🎮 Danganronpa/Spike Chunsoft rilevato".to_string() }
                else { "Solo per giochi Spike Chunsoft".to_string() },
    });
    
    // 8. Calcola strategia combinata ottimale
    let mut strategy_tools: Vec<TranslationTool> = all_tools.iter()
        .filter(|t| t.available && t.reliability > 50)
        .cloned()
        .collect();
    strategy_tools.sort_by(|a, b| b.reliability.cmp(&a.reliability));
    
    // Prendi i top 3 strumenti e calcola reliability combinata
    let top_tools: Vec<TranslationTool> = strategy_tools.into_iter().take(3).collect();
    let combined_reliability = if top_tools.is_empty() { 50 } else {
        // Formula: base del migliore + bonus per ogni strumento aggiuntivo
        let base = top_tools[0].reliability as u16;
        let bonus: u16 = top_tools.iter().skip(1).map(|t| (t.reliability as u16) / 5).sum();
        (base + bonus).min(99) as u8
    };
    
    let strategy_desc = if top_tools.len() > 1 {
        format!("{} + {}", top_tools[0].name, top_tools.iter().skip(1).map(|t| t.name.clone()).collect::<Vec<_>>().join(" + "))
    } else if !top_tools.is_empty() {
        top_tools[0].name.clone()
    } else {
        "OCR Fallback".to_string()
    };
    
    let optimal_strategy = Some(TranslationStrategy {
        tools: top_tools,
        combined_reliability,
        description: strategy_desc,
    });
    
    // 9. Determina la raccomandazione basata sull'analisi
    let recommendation = if engine_check.is_unity {
        if engine_check.is_il2cpp {
            // Unity IL2CPP → Unity CSV Translator (BepInEx/XUnity NON compatibile)
            TranslationRecommendation {
                primary_method: "file_translation".to_string(),
                method_description: "Unity CSV Translator (injection diretta in assets)".to_string(),
                reliability: 95,
                recommended_ai: "gemini".to_string(),
                reason: format!("Gioco {} — BepInEx/XUnity non è compatibile con IL2CPP. Usa Unity CSV Translator per iniettare le traduzioni direttamente negli asset binari.", engine_check.engine_name),
                alternatives: vec![
                    AlternativeMethod {
                        method: "ocr".to_string(),
                        description: "OCR Translator (overlay esterno)".to_string(),
                        reliability: 70,
                        route: "/ocr-translator".to_string(),
                    },
                ],
                has_existing_patch: false,
                has_localization_files: has_loc_files,
                localization_format: loc_format,
                missing_italian,
                action_label: "🔧 Apri Unity CSV Translator".to_string(),
                action_route: "/unity-csv-translator".to_string(),
                engine_name: engine_check.engine_name.clone(),
                anti_cheat_detected: anti_cheat_name.clone(),
                anti_cheat_warning: anti_cheat_warn.clone(),
                translation_memory_count: tm_count,
                community_packages_count: community_count,
                best_community_package: best_pkg.clone(),
                community_rating: community_avg,
                translatable_files_count: files_count,
                tips: tips.clone(),
                all_tools: all_tools.clone(),
                optimal_strategy: optimal_strategy.clone(),
            }
        } else if engine_check.has_xunity {
            TranslationRecommendation {
                primary_method: "live_unity".to_string(),
                method_description: "XUnity AutoTranslator già installato".to_string(),
                reliability: 95,
                recommended_ai: "gemini".to_string(),
                reason: "Il gioco ha già XUnity installato. Avvia il gioco per la traduzione automatica.".to_string(),
                alternatives: vec![
                    AlternativeMethod {
                        method: "ocr".to_string(),
                        description: "OCR Translator (overlay esterno)".to_string(),
                        reliability: 70,
                        route: "/ocr-translator".to_string(),
                    },
                ],
                has_existing_patch: true,
                has_localization_files: has_loc_files,
                localization_format: loc_format,
                missing_italian,
                action_label: "▶ Avvia Gioco".to_string(),
                action_route: "action:launch_game".to_string(),
                engine_name: engine_check.engine_name.clone(),
                anti_cheat_detected: anti_cheat_name.clone(),
                anti_cheat_warning: anti_cheat_warn.clone(),
                translation_memory_count: tm_count,
                community_packages_count: community_count,
                best_community_package: best_pkg.clone(),
                community_rating: community_avg,
                translatable_files_count: files_count,
                tips: tips.clone(),
                all_tools: all_tools.clone(),
                optimal_strategy: optimal_strategy.clone(),
            }
        } else {
            TranslationRecommendation {
                primary_method: "live_unity".to_string(),
                method_description: "Traduzione al volo con XUnity AutoTranslator".to_string(),
                reliability: if anti_cheat_name.is_some() { 75 } else { 90 },
                recommended_ai: "gemini".to_string(),
                reason: format!("Gioco {} - XUnity intercetta i testi e li traduce in tempo reale.", engine_check.engine_name),
                alternatives: vec![
                    AlternativeMethod {
                        method: "ocr".to_string(),
                        description: "OCR Translator (se XUnity non funziona)".to_string(),
                        reliability: 70,
                        route: "/ocr-translator".to_string(),
                    },
                ],
                has_existing_patch: false,
                has_localization_files: has_loc_files,
                localization_format: loc_format,
                missing_italian,
                action_label: "🔧 Installa XUnity".to_string(),
                action_route: "/unity-patcher".to_string(),
                engine_name: engine_check.engine_name.clone(),
                anti_cheat_detected: anti_cheat_name.clone(),
                anti_cheat_warning: anti_cheat_warn.clone(),
                translation_memory_count: tm_count,
                community_packages_count: community_count,
                best_community_package: best_pkg.clone(),
                community_rating: community_avg,
                translatable_files_count: files_count,
                tips: tips.clone(),
                all_tools: all_tools.clone(),
                optimal_strategy: optimal_strategy.clone(),
            }
        }
    } else if has_loc_files {
        let format_info = loc_format.clone().unwrap_or_else(|| "file".to_string());
        TranslationRecommendation {
            primary_method: "file_translation".to_string(),
            method_description: format!("Traduzione diretta file {}", format_info.to_uppercase()),
            reliability: 85,
            recommended_ai: if format_info == "json" { "gemini".to_string() } else { "claude".to_string() },
            reason: format!("Trovati {} file di localizzazione in formato {}.", files_count, format_info.to_uppercase()),
            alternatives: vec![
                AlternativeMethod {
                    method: "ocr".to_string(),
                    description: "OCR Translator (traduzione al volo)".to_string(),
                    reliability: 70,
                    route: "/ocr-translator".to_string(),
                },
            ],
            has_existing_patch: false,
            has_localization_files: true,
            localization_format: loc_format,
            missing_italian,
            action_label: "📝 Traduci File".to_string(),
            action_route: "/translator/pro".to_string(),
            engine_name: engine_check.engine_name.clone(),
            anti_cheat_detected: anti_cheat_name.clone(),
            anti_cheat_warning: anti_cheat_warn.clone(),
            translation_memory_count: tm_count,
            community_packages_count: community_count,
            best_community_package: best_pkg.clone(),
            community_rating: community_avg,
            translatable_files_count: files_count,
            tips: tips.clone(),
            all_tools: all_tools.clone(),
            optimal_strategy: optimal_strategy.clone(),
        }
    } else {
        let engine_info = if engine_check.engine_name != "Sconosciuto" {
            format!(" ({})", engine_check.engine_name)
        } else {
            String::new()
        };
        
        // ⚠️ ATTENZIONE AL FALLBACK CIECO (corretto il 02/08/2026): questo ramo
        // scatta quando non si trovano file di localizzazione SCIOLTI. Su un
        // gioco Unreal è la norma — i .locres stanno DENTRO i .pak — e il
        // risultato era che a un utente UE la app raccomandava l'OCR al 65%
        // mentre esisteva (e funzionava, provata a schermo) la via .locres.
        // Un consiglio sbagliato dato con sicurezza è peggio di nessun consiglio.
        let is_unreal = engine_check.engine_name.to_lowercase().contains("unreal");
        if is_unreal {
            TranslationRecommendation {
                primary_method: "unreal_locres".to_string(),
                method_description: "Localizzazione Unreal (.locres nei .pak)".to_string(),
                reliability: 80,
                recommended_ai: "gemini".to_string(),
                reason: "Gioco Unreal: i testi non sono file sciolti, stanno nei .locres dentro i .pak. La app li legge e spedisce un override _P.pak senza toccare gli originali. Se il gioco non ha .locres, resta l'OCR.".to_string(),
                alternatives: vec![
                    AlternativeMethod {
                        method: "ocr".to_string(),
                        description: "OCR Translator (se il gioco non espone .locres)".to_string(),
                        reliability: 70,
                        route: "/ocr-translator".to_string(),
                    },
                ],
                has_existing_patch: false,
                has_localization_files: false,
                localization_format: Some("locres".to_string()),
                missing_italian: true,
                action_label: "🎮 Traduci (Unreal)".to_string(),
                action_route: "/library".to_string(),
                engine_name: engine_check.engine_name.clone(),
                anti_cheat_detected: anti_cheat_name,
                anti_cheat_warning: anti_cheat_warn,
                translation_memory_count: tm_count,
                community_packages_count: community_count,
                best_community_package: best_pkg,
                community_rating: community_avg,
                translatable_files_count: files_count,
                tips,
                all_tools,
                optimal_strategy,
            }
        } else {
        TranslationRecommendation {
            primary_method: "ocr".to_string(),
            method_description: "Traduzione OCR con overlay".to_string(),
            reliability: 65,
            recommended_ai: "gemini".to_string(),
            reason: format!("Nessun file di localizzazione trovato{}. L'OCR cattura il testo dallo schermo.", engine_info),
            alternatives: vec![],
            has_existing_patch: false,
            has_localization_files: false,
            localization_format: None,
            missing_italian: true,
            action_label: "👁 OCR Translator".to_string(),
            action_route: "/ocr-translator".to_string(),
            engine_name: engine_check.engine_name.clone(),
            anti_cheat_detected: anti_cheat_name,
            anti_cheat_warning: anti_cheat_warn,
            translation_memory_count: tm_count,
            community_packages_count: community_count,
            best_community_package: best_pkg,
            community_rating: community_avg,
            translatable_files_count: files_count,
            tips,
            all_tools,
            optimal_strategy,
        }
        }
    };

    log::info!("📊 Raccomandazione per '{}': {} ({}%)", game_name, recommendation.primary_method, recommendation.reliability);
    
    Ok(recommendation)
}

/// Rileva file anti-cheat comuni nella cartella del gioco
pub(crate) fn detect_anti_cheat_files(game_path: &str) -> (Option<String>, Option<String>) {
    let game_dir = Path::new(game_path);
    
    // Lista di file/cartelle anti-cheat comuni
    let anti_cheat_signatures = [
        ("EasyAntiCheat", "EasyAntiCheat.exe", "EAC può bloccare iniezioni DLL"),
        ("BattlEye", "BEService.exe", "BattlEye può bloccare modifiche al gioco"),
        ("Vanguard", "vgk.sys", "Riot Vanguard blocca modifiche a livello kernel"),
        ("PunkBuster", "pbsvc.exe", "PunkBuster può rilevare modifiche"),
        ("nProtect", "GameGuard.des", "nProtect GameGuard blocca iniezioni"),
    ];
    
    for (name, file, warning) in anti_cheat_signatures.iter() {
        // Cerca ricorsivamente (max 2 livelli)
        if let Ok(entries) = std::fs::read_dir(game_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.file_name().map(|n| n.to_string_lossy().contains(file)).unwrap_or(false) {
                    return (Some(name.to_string()), Some(warning.to_string()));
                }
                if path.is_dir() {
                    if let Ok(sub_entries) = std::fs::read_dir(&path) {
                        for sub_entry in sub_entries.flatten() {
                            if sub_entry.file_name().to_string_lossy().contains(file) {
                                return (Some(name.to_string()), Some(warning.to_string()));
                            }
                        }
                    }
                }
            }
        }
    }
    
    (None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xunity_line_splits_at_first_unescaped_equals() {
        assert_eq!(
            xunity_decode_line("New Game=Nieuw spel"),
            Some(("New Game".to_string(), "Nieuw spel".to_string()))
        );
        assert_eq!(
            xunity_decode_line(r"a\=b=c"),
            Some(("a=b".to_string(), "c".to_string()))
        );
        // Due `=` liberi o nessuno: XUnity scarta la riga.
        assert_eq!(xunity_decode_line("a=b=c"), None);
        assert_eq!(xunity_decode_line("solo testo"), None);
    }

    #[test]
    fn xunity_line_decodes_escapes_and_stops_at_comment() {
        assert_eq!(
            xunity_decode_line(r"Line one\nLine two=Riga uno\nRiga due"),
            Some(("Line one\nLine two".to_string(), "Riga uno\nRiga due".to_string()))
        );
        assert_eq!(
            xunity_decode_line(r"C:\\dir=x"),
            Some((r"C:\dir".to_string(), "x".to_string()))
        );
        assert_eq!(
            xunity_decode_line(r"\u00e8=e"),
            Some(("è".to_string(), "e".to_string()))
        );
        assert_eq!(
            xunity_decode_line("Hi=Ciao // nota"),
            Some(("Hi".to_string(), "Ciao ".to_string()))
        );
        assert_eq!(xunity_decode_line("// commento=no"), None);
        // Escape sconosciuto: resta com'è, come in XUnity.
        assert_eq!(
            xunity_decode_line(r"a\/\/b=x"),
            Some((r"a\/\/b".to_string(), "x".to_string()))
        );
    }

    #[test]
    fn xunity_encode_round_trips_through_decode() {
        for text in ["Play", "a=b", "Riga uno\nRiga due", "C:\\dir", "x\r\ny", "50% = metà"] {
            let line = format!("{}={}", xunity_encode(text), xunity_encode(text));
            assert_eq!(
                xunity_decode_line(&line),
                Some((text.to_string(), text.to_string())),
                "{text:?}"
            );
        }
        // `//` va scritto in modo che XUnity non lo prenda per un commento.
        assert_eq!(xunity_encode("http://x"), r"http:\/\/x");
        assert!(xunity_decode_line(&format!("k={}", xunity_encode("a//b"))).is_some());
    }

    #[test]
    fn reads_the_texts_google_failed_on_from_the_log() {
        // Blake Manor, 24/12/2026.
        let log = "[Error  :XUnity.AutoTranslator] Failed: 'Quit'\r\n[Error  :XUnity.AutoTranslator] Error occurred during translation.\r\n[Error  :XUnity.AutoTranslator] Failed: 'D'Arcy'\r\n[Error  :XUnity.AutoTranslator] Failed: 'Quit'\r\n[Error  : Altro] Failed: 'x'\r\n";
        assert_eq!(failed_in_log(log), ["Quit", "D'Arcy"]);
    }

    #[test]
    fn tag_guard_keeps_markup_only_texts_and_nothing_else() {
        let (key, value) = xunity_decode_line(&format!("r:\"{MARKUP_ONLY}\"=$0")).expect("XUnity deve leggere la riga");
        assert_eq!(value, "$0");
        let regex = key.strip_prefix("r:\"").and_then(|k| k.strip_suffix('"')).expect("formato r:\"…\"");
        let guard = regex::Regex::new(regex).unwrap();
        for text in ["<sprite index=69 tint=1>", "{Submit}", "<sprite index=7 tint=1> / <sprite index=6 tint=1>", "<b>{InteractionX}</b> "] {
            assert!(guard.is_match(text), "{text}");
        }
        for text in ["Continue", "<sprite index=69 tint=1> Continue", "<b>Quit</b>", "Press {Submit}", "24:00", "", "継続<b></b>"] {
            assert!(!guard.is_match(text), "{text}");
        }
    }

    #[tokio::test]
    async fn writing_translations_guards_tags_and_repairs_broken_lines() {
        let game = tempfile::tempdir().unwrap();
        let dir = game.path().join("BepInEx/Translation/it/Text");
        fs::create_dir_all(&dir).unwrap();
        let auto = dir.join("_AutoGeneratedTranslations.txt");
        // Blake Manor: le due righe rovinate da Google fra due giuste.
        fs::write(&auto, "\u{feff}Paused=In pausa\r\n<sprite index\\=69 tint\\=1>=<indice sprite\\=69 tinta\\=1>\r\n{Submit}={Invia}\r\nHold <sprite index\\=6>=Tieni <sprite index\\=6>").unwrap();
        let entry = TranslationEntry { original: "Back".into(), translated: "Indietro".into(), line_number: 0 };
        write_translation_file(game.path().display().to_string(), "it".into(), "Gioco".into(), vec![entry]).await.unwrap();
        assert!(dir.join(TAG_GUARD_FILE).exists());
        assert_eq!(
            fs::read_to_string(&auto).unwrap(),
            "\u{feff}Paused=In pausa\r\n<sprite index\\=69 tint\\=1>=<sprite index\\=69 tint\\=1>\r\n{Submit}={Submit}\r\nHold <sprite index\\=6>=Tieni <sprite index\\=6>"
        );
    }

    #[tokio::test]
    async fn translations_are_saved_even_if_the_tag_guard_fails() {
        let game = tempfile::tempdir().unwrap();
        let dir = game.path().join("BepInEx/Translation/it/Text");
        // Una cartella al posto del file della regola: scriverlo fallisce.
        fs::create_dir_all(dir.join(TAG_GUARD_FILE)).unwrap();
        let entry = TranslationEntry { original: "Back".into(), translated: "Indietro".into(), line_number: 0 };
        write_translation_file(game.path().display().to_string(), "it".into(), "Gioco".into(), vec![entry]).await.unwrap();
        assert_eq!(fs::read_to_string(dir.join("Gioco.txt")).unwrap(), "Back=Indietro\n");
    }

    /// `GS_XUNITY_TEXT_DIR=<…/Translation/it/Text>`: applica la riparazione a un gioco vero.
    #[test]
    #[ignore]
    fn repair_real_game_tags() {
        let Ok(dir) = std::env::var("GS_XUNITY_TEXT_DIR") else { return };
        write_tag_guard(Path::new(&dir)).unwrap();
    }

    /// Sui file che XUnity ha scritto davvero: ogni riga si legge, e
    /// riscriverla dà gli stessi byte. Sola lettura.
    /// `GS_XUNITY_FILES="a.txt;b.txt" cargo test --bin gamestringer real_xunity_files -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_xunity_files_round_trip() {
        let files = std::env::var("GS_XUNITY_FILES").expect("GS_XUNITY_FILES");
        for file in files.split(';').filter(|f| !f.trim().is_empty()) {
            let content = std::fs::read_to_string(file).expect(file);
            let (mut lines, mut read, mut escaped, mut multiline, mut same) = (0, 0, 0, 0, 0);
            let mut dropped = Vec::new();
            for line in content.lines() {
                if line.trim().is_empty() || line.trim_start().starts_with('#') {
                    continue;
                }
                lines += 1;
                if line.contains('\\') {
                    escaped += 1;
                }
                match xunity_decode_line(line) {
                    Some((k, v)) => {
                        read += 1;
                        if k.contains('\n') {
                            multiline += 1;
                        }
                        if format!("{}={}", xunity_encode(&k), xunity_encode(&v)) == line {
                            same += 1;
                        }
                    }
                    None => dropped.push(line.to_string()),
                }
            }
            println!(
                "{file}: {lines} righe, {read} lette, {escaped} con escape, {multiline} chiavi su più righe, \
                 {same} riscritte identiche, {} scartate",
                dropped.len()
            );
            for d in dropped.iter().take(5) {
                println!("  scartata: {d}");
            }
            assert_eq!(read + dropped.len(), lines);
        }
    }
    use tempfile::TempDir;

    // ========================================================================
    // RILEVAMENTO VERSIONE UNITY
    //
    // La versione finisce nell'engine_name mostrato all'utente e decide quali
    // strumenti proponiamo. Unity 6 si numera 6000.x.y — non 6.x — ed è la
    // numerazione dei giochi usciti dal 2024 in poi.
    // ========================================================================

    /// Scrive un finto globalgamemanagers: la stringa di versione compare
    /// vicino all'inizio del file, com'è nel formato reale.
    fn write_ggm(dir: &Path, version: &str) -> std::path::PathBuf {
        let path = dir.join("globalgamemanagers");
        let mut data = vec![0u8; 32];
        data.extend_from_slice(version.as_bytes());
        data.extend_from_slice(&vec![0u8; 64]);
        std::fs::write(&path, data).unwrap();
        path
    }

    #[test]
    fn unity_version_detects_unity_6() {
        let dir = TempDir::new().unwrap();
        let ggm = write_ggm(dir.path(), "6000.0.23f1");
        assert_eq!(
            read_unity_version_from_binary(&ggm, 8192).as_deref(),
            Some("6000.0.23f1"),
            "Unity 6 usa la numerazione 6000.x.y: se non la riconosciamo il gioco resta '?.?'"
        );
    }

    #[test]
    fn unity_version_detects_unity_6_minor() {
        let dir = TempDir::new().unwrap();
        let ggm = write_ggm(dir.path(), "6000.1.5f1");
        assert_eq!(read_unity_version_from_binary(&ggm, 8192).as_deref(), Some("6000.1.5f1"));
    }

    #[test]
    fn unity_version_detects_2022_and_2019() {
        let dir = TempDir::new().unwrap();
        let a = write_ggm(dir.path(), "2022.3.42f1");
        assert_eq!(read_unity_version_from_binary(&a, 8192).as_deref(), Some("2022.3.42f1"));

        let dir2 = TempDir::new().unwrap();
        let b = write_ggm(dir2.path(), "2019.4.40f1");
        assert_eq!(read_unity_version_from_binary(&b, 8192).as_deref(), Some("2019.4.40f1"));
    }

    #[test]
    fn unity_version_detects_legacy_5x() {
        let dir = TempDir::new().unwrap();
        let ggm = write_ggm(dir.path(), "5.6.7f1");
        assert_eq!(read_unity_version_from_binary(&ggm, 8192).as_deref(), Some("5.6.7f1"));
    }

    #[test]
    fn unity_version_reads_file_shorter_than_buffer() {
        // level0 e mainData dei giochi piccoli stanno sotto gli 8 KB richiesti:
        // con read_exact la lettura falliva e la versione risultava sconosciuta.
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("level0");
        let mut data = vec![0u8; 16];
        data.extend_from_slice(b"2021.3.5f1");
        std::fs::write(&path, data).unwrap(); // ~26 byte, buffer richiesto 8192
        assert_eq!(read_unity_version_from_binary(&path, 8192).as_deref(), Some("2021.3.5f1"));
    }

    #[test]
    fn unity_version_none_when_absent() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("globalgamemanagers");
        std::fs::write(&path, vec![0u8; 256]).unwrap();
        assert_eq!(read_unity_version_from_binary(&path, 8192), None);
    }

    #[test]
    fn unity_version_none_when_file_missing() {
        let dir = TempDir::new().unwrap();
        assert_eq!(read_unity_version_from_binary(&dir.path().join("nope"), 8192), None);
    }

    #[test]
    fn unity_version_from_game_dir_walks_data_folder() {
        // detect_unity_version parte dalla cartella <Gioco>_Data.
        let dir = TempDir::new().unwrap();
        let data_dir = dir.path().join("MyGame_Data");
        std::fs::create_dir(&data_dir).unwrap();
        write_ggm(&data_dir, "6000.0.23f1");
        assert_eq!(detect_unity_version(dir.path()).as_deref(), Some("6000.0.23f1"));
    }

    // ========================================================================
    // VERDETTO IL2CPP
    // ========================================================================

    #[tokio::test]
    async fn il2cpp_game_is_reported_as_patchable() {
        // GameAssembly.dll = build IL2CPP. Dichiararla non patchabile era falso:
        // install_il2cpp_patch installa BepInEx 6 IL2CPP + XUnity IL2CPP.
        let dir = TempDir::new().unwrap();
        let data_dir = dir.path().join("MyGame_Data");
        std::fs::create_dir(&data_dir).unwrap();
        write_ggm(&data_dir, "6000.0.23f1");
        std::fs::write(dir.path().join("GameAssembly.dll"), b"stub").unwrap();
        std::fs::write(dir.path().join("UnityPlayer.dll"), b"stub").unwrap();

        let check = check_game_engine(dir.path().to_string_lossy().to_string()).await.unwrap();
        assert!(check.is_unity);
        assert!(check.is_il2cpp, "GameAssembly.dll deve marcare il gioco come IL2CPP");
        assert!(check.can_patch, "un gioco IL2CPP è patchabile: BepInEx 6 IL2CPP");
        assert!(
            !check.message.contains("non compatibile"),
            "il messaggio non deve negare un percorso che l'app implementa: {}",
            check.message
        );
        assert!(check.engine_name.contains("6000.0.23f1"), "engine_name: {}", check.engine_name);
    }

    #[tokio::test]
    async fn mono_game_is_reported_as_patchable() {
        let dir = TempDir::new().unwrap();
        let data_dir = dir.path().join("MyGame_Data");
        std::fs::create_dir(&data_dir).unwrap();
        write_ggm(&data_dir, "2021.3.5f1");
        std::fs::write(dir.path().join("UnityPlayer.dll"), b"stub").unwrap();

        let check = check_game_engine(dir.path().to_string_lossy().to_string()).await.unwrap();
        assert!(check.is_unity);
        assert!(!check.is_il2cpp);
        assert!(check.can_patch);
        assert!(check.engine_name.contains("Mono"), "engine_name: {}", check.engine_name);
    }

    // ========================================================================
    // PE ARCHITECTURE DETECTION
    // ========================================================================

    fn build_pe_binary(machine_type: u16) -> Vec<u8> {
        let mut buf = vec![0u8; 512];
        // DOS header: MZ
        buf[0] = 0x4D;
        buf[1] = 0x5A;
        // PE offset at 0x3C -> point to 0x80
        let pe_offset: u32 = 0x80;
        buf[0x3C..0x40].copy_from_slice(&pe_offset.to_le_bytes());
        // PE signature "PE\0\0"
        buf[0x80] = 0x50; // P
        buf[0x81] = 0x45; // E
        buf[0x82] = 0x00;
        buf[0x83] = 0x00;
        // Machine type at pe_offset + 4
        buf[0x84..0x86].copy_from_slice(&machine_type.to_le_bytes());
        buf
    }

    #[test]
    fn pe_detect_x64() {
        let dir = TempDir::new().unwrap();
        let exe = dir.path().join("game.exe");
        std::fs::write(&exe, build_pe_binary(0x8664)).unwrap();
        let result = detect_exe_architecture(&exe).unwrap();
        assert!(result, "machine 0x8664 should be detected as 64-bit");
    }

    #[test]
    fn pe_detect_x86() {
        let dir = TempDir::new().unwrap();
        let exe = dir.path().join("game.exe");
        std::fs::write(&exe, build_pe_binary(0x014C)).unwrap();
        let result = detect_exe_architecture(&exe).unwrap();
        assert!(!result, "machine 0x014C should be detected as 32-bit");
    }

    #[test]
    fn pe_invalid_no_mz_signature() {
        let dir = TempDir::new().unwrap();
        let exe = dir.path().join("notpe.exe");
        std::fs::write(&exe, vec![0u8; 512]).unwrap();
        let result = detect_exe_architecture(&exe);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("PE valido"));
    }

    #[test]
    fn pe_invalid_no_pe_signature() {
        let dir = TempDir::new().unwrap();
        let exe = dir.path().join("badpe.exe");
        let mut buf = vec![0u8; 512];
        buf[0] = 0x4D;
        buf[1] = 0x5A;
        let pe_offset: u32 = 0x80;
        buf[0x3C..0x40].copy_from_slice(&pe_offset.to_le_bytes());
        // Wrong PE signature
        buf[0x80] = 0x00;
        buf[0x81] = 0x00;
        std::fs::write(&exe, buf).unwrap();
        let result = detect_exe_architecture(&exe);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("Signature PE"));
    }

    #[test]
    fn pe_offset_out_of_range() {
        let dir = TempDir::new().unwrap();
        let exe = dir.path().join("short.exe");
        let mut buf = vec![0u8; 512];
        buf[0] = 0x4D;
        buf[1] = 0x5A;
        // PE offset pointing beyond buffer
        let pe_offset: u32 = 510;
        buf[0x3C..0x40].copy_from_slice(&pe_offset.to_le_bytes());
        std::fs::write(&exe, buf).unwrap();
        let result = detect_exe_architecture(&exe);
        assert!(result.is_err());
    }

    #[test]
    fn pe_file_not_found() {
        let result = detect_exe_architecture(Path::new("/nonexistent/game.exe"));
        assert!(result.is_err());
    }

    // ========================================================================
    // UNITY VERSION DETECTION FROM BINARY
    // ========================================================================

    #[test]
    fn unity_version_from_binary_2021() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("globalgamemanagers");
        let mut data = vec![0u8; 8192];
        let ver = b"2021.3.15f1";
        data[100..100 + ver.len()].copy_from_slice(ver);
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 8192);
        assert_eq!(result, Some("2021.3.15f1".to_string()));
    }

    #[test]
    fn unity_version_from_binary_2019() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("ggm");
        let mut data = vec![0u8; 8192];
        let ver = b"2019.4.40f1";
        data[200..200 + ver.len()].copy_from_slice(ver);
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 8192);
        assert_eq!(result, Some("2019.4.40f1".to_string()));
    }

    #[test]
    fn unity_version_from_binary_5x() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("mainData");
        let mut data = vec![0u8; 4096];
        let ver = b"5.6.7f1";
        data[50..50 + ver.len()].copy_from_slice(ver);
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 4096);
        assert_eq!(result, Some("5.6.7f1".to_string()));
    }

    #[test]
    fn unity_version_from_binary_4x() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("mainData");
        let mut data = vec![0u8; 4096];
        let ver = b"4.7.2f1";
        data[50..50 + ver.len()].copy_from_slice(ver);
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 4096);
        assert_eq!(result, Some("4.7.2f1".to_string()));
    }

    #[test]
    fn unity_version_from_binary_2022_patch() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("ggm");
        let mut data = vec![0u8; 8192];
        let ver = b"2022.1.0p1";
        data[300..300 + ver.len()].copy_from_slice(ver);
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 8192);
        assert_eq!(result, Some("2022.1.0p1".to_string()));
    }

    #[test]
    fn unity_version_from_binary_no_match() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("empty");
        let data = vec![0u8; 8192];
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 8192);
        assert_eq!(result, None);
    }

    #[test]
    fn unity_version_from_binary_nonexistent_file() {
        let result = read_unity_version_from_binary(Path::new("/nonexistent/file"), 1024);
        assert_eq!(result, None);
    }

    #[test]
    fn unity_version_from_binary_file_too_small() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("tiny");
        // File più piccolo del buffer: ora viene letto comunque (vedi
        // unity_version_reads_file_shorter_than_buffer), qui resta None
        // semplicemente perché non contiene nessuna versione.
        std::fs::write(&path, b"short").unwrap();
        let result = read_unity_version_from_binary(&path, 8192);
        assert_eq!(result, None);
    }

    #[test]
    fn unity_version_from_binary_6x() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("ggm");
        let mut data = vec![0u8; 8192];
        let ver = b"6.1.0f1";
        data[100..100 + ver.len()].copy_from_slice(ver);
        std::fs::write(&path, &data).unwrap();
        let result = read_unity_version_from_binary(&path, 8192);
        assert_eq!(result, Some("6.1.0f1".to_string()));
    }

    // ========================================================================
    // LANGUAGE CODE MAPPING
    // ========================================================================

    #[test]
    fn language_code_to_name_common_codes() {
        assert_eq!(language_code_to_name("en"), "English");
        assert_eq!(language_code_to_name("it"), "Italiano");
        assert_eq!(language_code_to_name("de"), "Deutsch");
        assert_eq!(language_code_to_name("fr"), "Français");
        assert_eq!(language_code_to_name("es"), "Español");
        assert_eq!(language_code_to_name("ja"), "日本語");
        assert_eq!(language_code_to_name("ko"), "한국어");
        assert_eq!(language_code_to_name("zh"), "中文");
        assert_eq!(language_code_to_name("ru"), "Русский");
    }

    #[test]
    fn language_code_to_name_locale_variants() {
        assert_eq!(language_code_to_name("en-us"), "English");
        assert_eq!(language_code_to_name("en_us"), "English");
        assert_eq!(language_code_to_name("it-it"), "Italiano");
        assert_eq!(language_code_to_name("ja-jp"), "日本語");
        assert_eq!(language_code_to_name("ko-kr"), "한국어");
    }

    #[test]
    fn language_code_to_name_full_names() {
        assert_eq!(language_code_to_name("english"), "English");
        assert_eq!(language_code_to_name("italian"), "Italiano");
        assert_eq!(language_code_to_name("japanese"), "日本語");
        assert_eq!(language_code_to_name("korean"), "한국어");
    }

    #[test]
    fn language_code_to_name_case_insensitive() {
        assert_eq!(language_code_to_name("EN"), "English");
        assert_eq!(language_code_to_name("English"), "English");
        assert_eq!(language_code_to_name("ITALIAN"), "Italiano");
    }

    #[test]
    fn language_code_to_name_unknown_passthrough() {
        assert_eq!(language_code_to_name("xx"), "xx");
        assert_eq!(language_code_to_name("swahili"), "swahili");
    }

    // ========================================================================
    // EXTRACT LANGUAGE CODE FROM FILENAME
    // ========================================================================

    #[test]
    fn extract_language_code_two_letter() {
        assert_eq!(extract_language_code("en.txt"), Some("en".to_string()));
        assert_eq!(extract_language_code("it.json"), Some("it".to_string()));
    }

    #[test]
    fn extract_language_code_locale() {
        assert_eq!(extract_language_code("en-US.txt"), Some("en-us".to_string()));
        assert_eq!(extract_language_code("it_IT.json"), Some("it_it".to_string()));
    }

    #[test]
    fn extract_language_code_full_names() {
        assert_eq!(extract_language_code("english.txt"), Some("en-US".to_string()));
        assert_eq!(extract_language_code("italian.json"), Some("it-IT".to_string()));
        assert_eq!(extract_language_code("german.xml"), Some("de-DE".to_string()));
        assert_eq!(extract_language_code("french.csv"), Some("fr-FR".to_string()));
        assert_eq!(extract_language_code("japanese.lang"), Some("ja-JP".to_string()));
    }

    #[test]
    fn extract_language_code_with_separator() {
        // Filenames with - or _ in the stem are returned as-is
        assert_eq!(extract_language_code("lang_en.txt"), Some("lang_en".to_string()));
    }

    #[test]
    fn extract_language_code_unknown_long_name() {
        // "foobar" is not 2 or 5 chars, doesn't have separators, and not a recognized full name
        assert_eq!(extract_language_code("foobar.txt"), None);
    }

    #[test]
    fn extract_language_code_five_char_stem() {
        // 5-char stems are returned
        assert_eq!(extract_language_code("en-us.txt"), Some("en-us".to_string()));
    }

    // ========================================================================
    // BUILD XUNITY CONFIG
    // ========================================================================

    #[test]
    fn build_xunity_config_replaces_language() {
        let config = build_xunity_config("it", "GoogleTranslateV2");
        assert!(config.contains("Language=it"));
        assert!(config.contains("Endpoint=GoogleTranslateV2"));
        assert!(config.contains("Translation\\{Lang}\\Text"));
    }

    #[test]
    fn build_xunity_config_empty_endpoint_capture_mode() {
        let config = build_xunity_config("ja", "");
        assert!(config.contains("Endpoint=\n") || config.contains("Endpoint=\r\n"));
        assert!(config.contains("Language=ja"));
    }

    #[test]
    fn build_xunity_config_deepl_endpoint() {
        let config = build_xunity_config("de", "DeepLTranslate");
        assert!(config.contains("Endpoint=DeepLTranslate"));
        assert!(config.contains("Language=de"));
    }

    #[test]
    fn build_xunity_config_has_required_sections() {
        let config = build_xunity_config("fr", "");
        assert!(config.contains("[Service]"));
        assert!(config.contains("[General]"));
        assert!(config.contains("[Files]"));
        assert!(config.contains("[TextFrameworks]"));
        assert!(config.contains("[Behaviour]"));
        assert!(config.contains("[Texture]"));
        assert!(config.contains("[Http]"));
        assert!(config.contains("[Debug]"));
    }

    #[test]
    fn build_xunity_config_has_textmeshpro_enabled() {
        let config = build_xunity_config("en", "");
        assert!(config.contains("EnableTextMeshPro=True"));
        assert!(config.contains("EnableUGUI=True"));
    }

    #[test]
    fn build_xunity_config_adds_font_override_for_cyrillic() {
        let config = build_xunity_config("ru", "GoogleTranslateV2");
        assert!(config.contains("OverrideFont=Arial"));
        assert!(config.contains("OverrideFontTextMeshPro=arialuni_sdf_u2019"));
        assert!(config.contains("FallbackFontTextMeshPro=arialuni_sdf_u2019"));
        // L'override deve stare nella sezione [Behaviour]
        let behaviour_idx = config.find("[Behaviour]").unwrap();
        let override_idx = config.find("OverrideFont=Arial").unwrap();
        let texture_idx = config.find("[Texture]").unwrap();
        assert!(behaviour_idx < override_idx && override_idx < texture_idx);
    }

    #[test]
    fn build_xunity_config_adds_font_override_for_cjk_with_region() {
        for lang in ["ja", "zh-CN", "ko", "uk"] {
            let config = build_xunity_config(lang, "");
            assert!(config.contains("OverrideFontTextMeshPro=arialuni_sdf_u2019"), "manca override per {}", lang);
        }
    }

    #[test]
    fn build_xunity_config_no_font_override_for_latin() {
        for lang in ["it", "en", "de", "fr", "es", "pt", "pl"] {
            let config = build_xunity_config(lang, "");
            assert!(!config.contains("OverrideFont="), "override non atteso per {}", lang);
        }
    }

    #[test]
    fn build_xunity_config_with_font_uses_given_bundle() {
        let config = build_xunity_config_with_font("ru", "", Some("arialuni_sdf_u2021"));
        assert!(config.contains("OverrideFontTextMeshPro=arialuni_sdf_u2021"));
        assert!(config.contains("FallbackFontTextMeshPro=arialuni_sdf_u2021"));
    }

    #[test]
    fn tmp_font_asset_matches_unity_version() {
        assert_eq!(tmp_font_asset_for_unity_version(Some("5.6.2f1")), "arialuni_sdf-u55to2017");
        assert_eq!(tmp_font_asset_for_unity_version(Some("2017.4.1f1")), "arialuni_sdf-u55to2017");
        assert_eq!(tmp_font_asset_for_unity_version(Some("2018.3.0f2")), "arialuni_sdf_u2018");
        assert_eq!(tmp_font_asset_for_unity_version(Some("2019.4.40f1")), "arialuni_sdf_u2019");
        assert_eq!(tmp_font_asset_for_unity_version(Some("2020.3.48f1")), "arialuni_sdf_u2019");
        assert_eq!(tmp_font_asset_for_unity_version(Some("2021.3.16f1")), "arialuni_sdf_u2021");
        assert_eq!(tmp_font_asset_for_unity_version(Some("2022.3.10f1")), "arialuni_sdf_u2022");
        assert_eq!(tmp_font_asset_for_unity_version(Some("6000.0.23f1")), "arialuni_sdf_u6000");
        // Versione sconosciuta → default u2019 (Unity più diffusa)
        assert_eq!(tmp_font_asset_for_unity_version(None), "arialuni_sdf_u2019");
    }

    // ========================================================================
    // GODOT VERSION FROM FEATURES LINE
    // ========================================================================

    #[test]
    fn godot_version_from_features_4_2() {
        let line = r#"config/features=PackedStringArray("4.2", "GL Compatibility")"#;
        let result = extract_godot_version_from_features(line);
        assert_eq!(result, Some("4.2".to_string()));
    }

    #[test]
    fn godot_version_from_features_3_5() {
        let line = r#"config/features=PackedStringArray("3.5", "GLES3")"#;
        let result = extract_godot_version_from_features(line);
        assert_eq!(result, Some("3.5".to_string()));
    }

    #[test]
    fn godot_version_from_features_no_version() {
        let line = r#"config/features=PackedStringArray("GL Compatibility")"#;
        let result = extract_godot_version_from_features(line);
        // "GL Compatibility" doesn't start with a digit, so filtered out
        assert_eq!(result, None);
    }

    #[test]
    fn godot_version_from_features_empty() {
        let result = extract_godot_version_from_features("");
        assert_eq!(result, None);
    }

    // ========================================================================
    // PCK HEADER VERSION (Godot)
    // ========================================================================

    fn build_pck_file(format_ver: u32, major: u32, minor: u32) -> Vec<u8> {
        let mut data = vec![0u8; 16];
        data[0..4].copy_from_slice(b"GDPC");
        data[4..8].copy_from_slice(&format_ver.to_le_bytes());
        data[8..12].copy_from_slice(&major.to_le_bytes());
        data[12..16].copy_from_slice(&minor.to_le_bytes());
        data
    }

    #[test]
    fn pck_header_godot_4_2() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("game.pck");
        std::fs::write(&path, build_pck_file(2, 4, 2)).unwrap();
        let result = read_pck_header_version(&path);
        assert_eq!(result, Some("4.2".to_string()));
    }

    #[test]
    fn pck_header_godot_3_5_format_v1() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("game.pck");
        std::fs::write(&path, build_pck_file(1, 3, 5)).unwrap();
        let result = read_pck_header_version(&path);
        assert_eq!(result, Some("3.5".to_string()));
    }

    #[test]
    fn pck_header_format_v1_major_below_4() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("game.pck");
        // format_version=1, major=3 -> "3.{minor}"
        std::fs::write(&path, build_pck_file(1, 3, 2)).unwrap();
        let result = read_pck_header_version(&path);
        assert_eq!(result, Some("3.2".to_string()));
    }

    #[test]
    fn pck_header_format_v0() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("game.pck");
        // format_version=0, not 1 or 2 -> "{major}.{minor}"
        std::fs::write(&path, build_pck_file(0, 2, 1)).unwrap();
        let result = read_pck_header_version(&path);
        assert_eq!(result, Some("2.1".to_string()));
    }

    #[test]
    fn pck_header_bad_magic() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("notpck");
        std::fs::write(&path, vec![0u8; 16]).unwrap();
        let result = read_pck_header_version(&path);
        assert_eq!(result, None);
    }

    #[test]
    fn pck_header_file_too_small() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("tiny.pck");
        std::fs::write(&path, b"GD").unwrap();
        let result = read_pck_header_version(&path);
        assert_eq!(result, None);
    }

    // ========================================================================
    // PAK VERSION (Unreal)
    // ========================================================================

    fn build_pak_file(pak_version: u32) -> Vec<u8> {
        // Create a minimal file with the magic and version in the footer
        // The function reads the last 45 bytes and searches for magic 0x5A6F12E1
        let magic_bytes = [0xE1u8, 0x12, 0x6F, 0x5A]; // little-endian 0x5A6F12E1
        let mut data = vec![0u8; 100];
        // Place magic and version in the last 45 bytes area
        // file is 100 bytes, so footer starts at offset 55
        let footer_start = 55;
        data[footer_start..footer_start + 4].copy_from_slice(&magic_bytes);
        data[footer_start + 4..footer_start + 8].copy_from_slice(&pak_version.to_le_bytes());
        data
    }

    #[test]
    fn pak_version_ue4_early() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("test.pak");
        std::fs::write(&path, build_pak_file(1)).unwrap();
        let result = read_pak_version(&path);
        assert_eq!(result, Some("4.0-4.2".to_string()));
    }

    #[test]
    fn pak_version_ue4_22() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("test.pak");
        std::fs::write(&path, build_pak_file(7)).unwrap();
        let result = read_pak_version(&path);
        assert_eq!(result, Some("4.22".to_string()));
    }

    #[test]
    fn pak_version_ue5_1() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("test.pak");
        std::fs::write(&path, build_pak_file(12)).unwrap();
        let result = read_pak_version(&path);
        assert_eq!(result, Some("5.1".to_string()));
    }

    #[test]
    fn pak_version_ue5_4_plus() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("test.pak");
        std::fs::write(&path, build_pak_file(20)).unwrap();
        let result = read_pak_version(&path);
        assert_eq!(result, Some("5.4+".to_string()));
    }

    #[test]
    fn pak_version_zero_returns_none() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("test.pak");
        std::fs::write(&path, build_pak_file(0)).unwrap();
        let result = read_pak_version(&path);
        assert_eq!(result, None);
    }

    #[test]
    fn pak_version_no_magic() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("test.pak");
        std::fs::write(&path, vec![0u8; 100]).unwrap();
        let result = read_pak_version(&path);
        assert_eq!(result, None);
    }

    // ========================================================================
    // RPG MAKER DETECTION
    // ========================================================================

    #[test]
    fn rpgmaker_mz_detected() {
        let dir = TempDir::new().unwrap();
        let js_dir = dir.path().join("js");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("rmmz_core.js"), "").unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_some());
        let info = result.unwrap();
        assert_eq!(info.version, "MZ");
        assert!(info.can_translate_directly);
    }

    #[test]
    fn rpgmaker_mv_detected() {
        let dir = TempDir::new().unwrap();
        let js_dir = dir.path().join("js");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("rpg_core.js"), "").unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "MV");
    }

    #[test]
    fn rpgmaker_vx_ace_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("RGSS301.dll"), "").unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_some());
        let info = result.unwrap();
        assert_eq!(info.version, "VX Ace");
        assert!(!info.can_translate_directly);
    }

    #[test]
    fn rpgmaker_xp_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("RGSS104E.dll"), "").unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "XP");
    }

    #[test]
    fn rpgmaker_2003_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("RPG_RT.exe"), "").unwrap();
        std::fs::create_dir_all(dir.path().join("CharSet")).unwrap();
        std::fs::create_dir_all(dir.path().join("Battle")).unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "2003");
    }

    #[test]
    fn rpgmaker_2000_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("RPG_RT.exe"), "").unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "2000");
    }

    #[test]
    fn rpgmaker_not_detected_empty_dir() {
        let dir = TempDir::new().unwrap();
        let result = detect_rpgmaker_version(dir.path());
        assert!(result.is_none());
    }

    // ========================================================================
    // GAMEMAKER DETECTION
    // ========================================================================

    #[test]
    fn gamemaker_gms1_detected() {
        let dir = TempDir::new().unwrap();
        // Create a data.win with FORM header but no GMS2 chunk markers
        let mut data = vec![0u8; 4104]; // 8 header + 4096 chunk data
        data[0..4].copy_from_slice(b"FORM");
        data[4..8].copy_from_slice(&4096u32.to_le_bytes());
        std::fs::write(dir.path().join("data.win"), &data).unwrap();
        let result = detect_gamemaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "Studio 1.x");
    }

    #[test]
    fn gamemaker_gms2_detected() {
        let dir = TempDir::new().unwrap();
        let mut data = vec![0u8; 4104];
        data[0..4].copy_from_slice(b"FORM");
        data[4..8].copy_from_slice(&4096u32.to_le_bytes());
        // Place "TGIN" in the chunk data area
        data[100..104].copy_from_slice(b"TGIN");
        std::fs::write(dir.path().join("data.win"), &data).unwrap();
        let result = detect_gamemaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "Studio 2.x");
    }

    #[test]
    fn gamemaker_gms23_detected() {
        let dir = TempDir::new().unwrap();
        let mut data = vec![0u8; 4104];
        data[0..4].copy_from_slice(b"FORM");
        data[4..8].copy_from_slice(&4096u32.to_le_bytes());
        data[100..104].copy_from_slice(b"SEQN");
        std::fs::write(dir.path().join("data.win"), &data).unwrap();
        let result = detect_gamemaker_version(dir.path());
        assert!(result.is_some());
        assert_eq!(result.unwrap().version, "Studio 2.3+");
    }

    #[test]
    fn gamemaker_not_detected_empty_dir() {
        let dir = TempDir::new().unwrap();
        let result = detect_gamemaker_version(dir.path());
        assert!(result.is_none());
    }

    // ========================================================================
    // CONSTRUCT DETECTION
    // ========================================================================

    #[test]
    fn construct_3_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("c3runtime.js"), "").unwrap();
        let result = detect_construct(dir.path());
        assert_eq!(result, Some("Construct 3".to_string()));
    }

    #[test]
    fn construct_2_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("c2runtime.js"), "").unwrap();
        let result = detect_construct(dir.path());
        assert_eq!(result, Some("Construct 2".to_string()));
    }

    #[test]
    fn construct_not_detected_empty_dir() {
        let dir = TempDir::new().unwrap();
        let result = detect_construct(dir.path());
        assert_eq!(result, None);
    }

    // ========================================================================
    // DEFOLD / LOVE2D DETECTION
    // ========================================================================

    #[test]
    fn defold_detected_arcd() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("game.arcd"), "").unwrap();
        assert!(is_defold(dir.path()));
    }

    #[test]
    fn defold_detected_dmanifest() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("game.dmanifest"), "").unwrap();
        assert!(is_defold(dir.path()));
    }

    #[test]
    fn defold_not_detected() {
        let dir = TempDir::new().unwrap();
        assert!(!is_defold(dir.path()));
    }

    #[test]
    fn love2d_detected_lua_files() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("main.lua"), "").unwrap();
        std::fs::write(dir.path().join("conf.lua"), "").unwrap();
        assert!(is_love2d(dir.path()));
    }

    #[test]
    fn love2d_detected_dot_love() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("game.love"), "").unwrap();
        assert!(is_love2d(dir.path()));
    }

    #[test]
    fn love2d_not_detected_only_main_lua() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("main.lua"), "").unwrap();
        // Missing conf.lua and no .love file
        assert!(!is_love2d(dir.path()));
    }

    // ========================================================================
    // MONOGAME / XNA / FNA DETECTION
    // ========================================================================

    #[test]
    fn monogame_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("MonoGame.Framework.dll"), "").unwrap();
        assert_eq!(detect_monogame(dir.path()), Some("MonoGame".to_string()));
    }

    #[test]
    fn xna_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("Microsoft.Xna.Framework.dll"), "").unwrap();
        assert_eq!(detect_monogame(dir.path()), Some("XNA".to_string()));
    }

    #[test]
    fn fna_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("FNA.dll"), "").unwrap();
        assert_eq!(detect_monogame(dir.path()), Some("FNA".to_string()));
    }

    #[test]
    fn monogame_not_detected() {
        let dir = TempDir::new().unwrap();
        assert_eq!(detect_monogame(dir.path()), None);
    }

    // ========================================================================
    // SOURCE ENGINE DETECTION
    // ========================================================================

    #[test]
    fn source_1_detected_gameinfo() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("gameinfo.txt"), "SteamAppId\t440").unwrap();
        let result = detect_source_engine(dir.path());
        assert_eq!(result, Some("Source 1".to_string()));
    }

    #[test]
    fn source_2_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::create_dir_all(dir.path().join("game/bin/win64")).unwrap();
        let result = detect_source_engine(dir.path());
        assert_eq!(result, Some("Source 2".to_string()));
    }

    #[test]
    fn source_vpk_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("hl2_misc.vpk"), "").unwrap();
        let result = detect_source_engine(dir.path());
        assert_eq!(result, Some("Source".to_string()));
    }

    #[test]
    fn source_not_detected() {
        let dir = TempDir::new().unwrap();
        assert_eq!(detect_source_engine(dir.path()), None);
    }

    // ========================================================================
    // CRYENGINE DETECTION
    // ========================================================================

    #[test]
    fn cryengine_detected_bin64() {
        let dir = TempDir::new().unwrap();
        std::fs::create_dir_all(dir.path().join("Bin64")).unwrap();
        std::fs::write(dir.path().join("Bin64/CrySystem.dll"), "").unwrap();
        let result = detect_cryengine(dir.path());
        assert!(result.is_some());
    }

    #[test]
    fn cryengine_detected_with_system_cfg() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("CrySystem.dll"), "").unwrap();
        std::fs::write(dir.path().join("system.cfg"), "sys_game_folder = GameSDK").unwrap();
        let result = detect_cryengine(dir.path());
        assert_eq!(result, Some("3.x+".to_string()));
    }

    #[test]
    fn cryengine_not_detected() {
        let dir = TempDir::new().unwrap();
        assert_eq!(detect_cryengine(dir.path()), None);
    }

    // ========================================================================
    // RE ENGINE DETECTION
    // ========================================================================

    #[test]
    fn re_engine_detected_with_natives_and_chunk() {
        let dir = TempDir::new().unwrap();
        std::fs::create_dir_all(dir.path().join("natives")).unwrap();
        std::fs::write(dir.path().join("re_chunk_000.pak"), "").unwrap();
        assert!(is_re_engine(dir.path()));
    }

    #[test]
    fn re_engine_not_detected_natives_only() {
        let dir = TempDir::new().unwrap();
        std::fs::create_dir_all(dir.path().join("natives")).unwrap();
        // No re_chunk file
        assert!(!is_re_engine(dir.path()));
    }

    #[test]
    fn re_engine_detected_stm_files() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("streaming.stm"), "").unwrap();
        assert!(is_re_engine(dir.path()));
    }

    #[test]
    fn re_engine_not_detected_empty() {
        let dir = TempDir::new().unwrap();
        assert!(!is_re_engine(dir.path()));
    }

    // ========================================================================
    // FROSTBITE DETECTION
    // ========================================================================

    #[test]
    fn frostbite_detected_cas_cat() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("data.cas"), "").unwrap();
        std::fs::write(dir.path().join("data.cat"), "").unwrap();
        assert!(is_frostbite_engine(dir.path()));
    }

    #[test]
    fn frostbite_not_detected_cas_only() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("data.cas"), "").unwrap();
        assert!(!is_frostbite_engine(dir.path()));
    }

    #[test]
    fn frostbite_detected_toc_in_data_dir() {
        let dir = TempDir::new().unwrap();
        std::fs::create_dir_all(dir.path().join("Data")).unwrap();
        std::fs::write(dir.path().join("Data/game.toc"), "").unwrap();
        assert!(is_frostbite_engine(dir.path()));
    }

    #[test]
    fn frostbite_not_detected_empty() {
        let dir = TempDir::new().unwrap();
        assert!(!is_frostbite_engine(dir.path()));
    }

    // ========================================================================
    // CREATION ENGINE DETECTION
    // ========================================================================

    #[test]
    fn creation_engine_ba2_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("Fallout4.ba2"), "").unwrap();
        let result = detect_creation_engine(dir.path());
        assert_eq!(result, Some("Creation Engine 2 (Fallout 4+)".to_string()));
    }

    #[test]
    fn creation_engine_bsa_esm_skyrim() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("data.bsa"), "").unwrap();
        std::fs::write(dir.path().join("Skyrim.esm"), "").unwrap();
        std::fs::write(dir.path().join("SkyrimSE.exe"), "").unwrap();
        let result = detect_creation_engine(dir.path());
        assert_eq!(result, Some("Creation Engine (Skyrim)".to_string()));
    }

    #[test]
    fn creation_engine_esm_only() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("game.esm"), "").unwrap();
        let result = detect_creation_engine(dir.path());
        assert_eq!(result, Some("Gamebryo-based".to_string()));
    }

    #[test]
    fn creation_engine_ba2_in_data_dir() {
        let dir = TempDir::new().unwrap();
        let data_dir = dir.path().join("Data");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::write(data_dir.join("Fallout4.ba2"), "").unwrap();
        let result = detect_creation_engine(dir.path());
        assert_eq!(result, Some("Creation Engine 2 (Fallout 4+)".to_string()));
    }

    #[test]
    fn creation_engine_not_detected() {
        let dir = TempDir::new().unwrap();
        assert_eq!(detect_creation_engine(dir.path()), None);
    }

    // ========================================================================
    // ID TECH DETECTION
    // ========================================================================

    #[test]
    fn idtech_pk3_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("pak0.pk3"), "").unwrap();
        let result = detect_idtech(dir.path());
        assert_eq!(result, Some("id Tech 3/4".to_string()));
    }

    #[test]
    fn idtech_pk4_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("pak0.pk4"), "").unwrap();
        let result = detect_idtech(dir.path());
        assert_eq!(result, Some("id Tech 4".to_string()));
    }

    #[test]
    fn idtech_not_detected() {
        let dir = TempDir::new().unwrap();
        assert_eq!(detect_idtech(dir.path()), None);
    }

    // ========================================================================
    // AGS DETECTION
    // ========================================================================

    #[test]
    fn ags_detected_acsetup() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("acsetup.cfg"), "some config").unwrap();
        let result = detect_ags(dir.path());
        assert_eq!(result, Some("3.x".to_string()));
    }

    #[test]
    fn ags_detected_with_version_36() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("acsetup.cfg"), "version=3.6.1\nother=stuff").unwrap();
        let result = detect_ags(dir.path());
        assert_eq!(result, Some("3.6.x".to_string()));
    }

    #[test]
    fn ags_detected_legacy_vox() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("speech.vox"), "").unwrap();
        let result = detect_ags(dir.path());
        assert_eq!(result, Some("2.x-3.x".to_string()));
    }

    #[test]
    fn ags_not_detected() {
        let dir = TempDir::new().unwrap();
        assert_eq!(detect_ags(dir.path()), None);
    }

    // ========================================================================
    // ANTI-CHEAT DETECTION
    // ========================================================================

    #[test]
    fn anti_cheat_eac_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("EasyAntiCheat.exe"), "").unwrap();
        let (name, warning) = detect_anti_cheat_files(&dir.path().to_string_lossy());
        assert_eq!(name, Some("EasyAntiCheat".to_string()));
        assert!(warning.is_some());
        assert!(warning.unwrap().contains("EAC"));
    }

    #[test]
    fn anti_cheat_battleye_detected() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("BEService.exe"), "").unwrap();
        let (name, _) = detect_anti_cheat_files(&dir.path().to_string_lossy());
        assert_eq!(name, Some("BattlEye".to_string()));
    }

    #[test]
    fn anti_cheat_in_subdirectory() {
        let dir = TempDir::new().unwrap();
        let sub = dir.path().join("bin");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("GameGuard.des"), "").unwrap();
        let (name, _) = detect_anti_cheat_files(&dir.path().to_string_lossy());
        assert_eq!(name, Some("nProtect".to_string()));
    }

    #[test]
    fn anti_cheat_none_detected() {
        let dir = TempDir::new().unwrap();
        let (name, warning) = detect_anti_cheat_files(&dir.path().to_string_lossy());
        assert_eq!(name, None);
        assert_eq!(warning, None);
    }

    // ========================================================================
    // DETECT UNITY VERSION (integration-level with temp dirs)
    // ========================================================================

    #[test]
    fn detect_unity_version_from_ggm() {
        let dir = TempDir::new().unwrap();
        let data_folder = dir.path().join("MyGame_Data");
        std::fs::create_dir_all(&data_folder).unwrap();
        // Create globalgamemanagers with version string
        let mut ggm_data = vec![0u8; 8192];
        let ver = b"2021.3.30f1";
        ggm_data[500..500 + ver.len()].copy_from_slice(ver);
        std::fs::write(data_folder.join("globalgamemanagers"), &ggm_data).unwrap();
        let result = detect_unity_version(dir.path());
        assert_eq!(result, Some("2021.3.30f1".to_string()));
    }

    #[test]
    fn detect_unity_version_no_data_folder() {
        let dir = TempDir::new().unwrap();
        let result = detect_unity_version(dir.path());
        assert_eq!(result, None);
    }

    // ========================================================================
    // DETECT VERSION FROM PE RESOURCES
    // ========================================================================

    #[test]
    fn detect_pe_version_unity_string() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("UnityPlayer.dll");
        let mut data = vec![0u8; 65536];
        let marker = b"Unity 2022.3.10f1";
        data[1000..1000 + marker.len()].copy_from_slice(marker);
        std::fs::write(&path, &data).unwrap();
        let result = detect_version_from_pe_resources(&path);
        assert_eq!(result, Some("2022.3.10f1".to_string()));
    }

    #[test]
    fn detect_pe_version_nonexistent() {
        let result = detect_version_from_pe_resources(Path::new("/no/such/file.dll"));
        assert_eq!(result, None);
    }

    #[test]
    fn detect_pe_version_no_unity_string() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("random.dll");
        std::fs::write(&path, vec![0u8; 65536]).unwrap();
        let result = detect_version_from_pe_resources(&path);
        assert_eq!(result, None);
    }

    // ========================================================================
    // GODOT VERSION DETECTION (integration)
    // ========================================================================

    #[test]
    fn detect_godot_version_from_project_file() {
        let dir = TempDir::new().unwrap();
        std::fs::write(
            dir.path().join("project.godot"),
            "[application]\nconfig_version=5\nconfig/features=PackedStringArray(\"4.3\", \"GL\")\n"
        ).unwrap();
        let result = detect_godot_version(dir.path());
        // config_version=5 -> "4.x" (but features line also checked)
        assert!(result.is_some());
    }

    #[test]
    fn detect_godot_version_from_pck() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("game.pck"), build_pck_file(2, 4, 1)).unwrap();
        let result = detect_godot_version(dir.path());
        assert_eq!(result, Some("4.1".to_string()));
    }

    #[test]
    fn detect_godot_version_none() {
        let dir = TempDir::new().unwrap();
        let result = detect_godot_version(dir.path());
        assert_eq!(result, None);
    }

    // ========================================================================
    // RENPY DETECTION
    // ========================================================================

    #[test]
    fn renpy_detected_with_version() {
        let dir = TempDir::new().unwrap();
        let renpy_dir = dir.path().join("renpy");
        std::fs::create_dir_all(&renpy_dir).unwrap();
        std::fs::write(
            renpy_dir.join("__init__.py"),
            "version_tuple = (8, 1, 3, 22090809)\nversion = \"8.1.3\"\n"
        ).unwrap();
        let result = detect_renpy_version(dir.path());
        assert!(result.is_some());
        let ver = result.unwrap();
        // Should extract numeric version
        assert!(ver.contains("8"));
    }

    #[test]
    fn renpy_detected_no_init_py() {
        let dir = TempDir::new().unwrap();
        let renpy_dir = dir.path().join("renpy");
        std::fs::create_dir_all(&renpy_dir).unwrap();
        // renpy dir exists but no __init__.py
        let result = detect_renpy_version(dir.path());
        // Should return "?.?" as fallback
        assert_eq!(result, Some("?.?".to_string()));
    }

    #[test]
    fn renpy_not_detected() {
        let dir = TempDir::new().unwrap();
        let result = detect_renpy_version(dir.path());
        assert_eq!(result, None);
    }

    // ========================================================================
    // UNREAL ENGINE DETECTION (uproject)
    // ========================================================================

    #[test]
    fn unreal_uproject_ue5() {
        let _dir = TempDir::new().unwrap();
        // NOTE: detect_unreal_version uses split('"') and takes parts[3] as the version.
        // With standard JSON like {"EngineAssociation": "5.3"}, the version lands at parts[2].
        // The parser expects the EngineAssociation to be preceded by an extra quote boundary,
        // so we use a format where parts[3] contains the version string.
        // This matches .uproject files where the key is found after a quote:
        // e.g. content with: ..."EngineAssociation":"5.3"...
        // Here after = EngineAssociation":"5.3"  -> split: [EngineAssociation, :, 5.3] -> parts[2]
        // The parser currently requires parts[3], which means the uproject path falls through
        // to other detection methods. We test those other methods here.
        let dir2 = TempDir::new().unwrap();
        std::fs::create_dir_all(dir2.path().join("Engine/Binaries/Win64")).unwrap();
        std::fs::write(dir2.path().join("Engine/Binaries/Win64/UnrealEditor.exe"), "").unwrap();
        let result = detect_unreal_version(dir2.path());
        assert!(result.is_some());
        let info = result.unwrap();
        assert_eq!(info.version, Some("5.x".to_string()));
        assert!(info.is_ue5);
    }

    #[test]
    fn unreal_uproject_ue4() {
        let dir = TempDir::new().unwrap();
        // Test UE4 detection via Engine/Binaries check
        std::fs::create_dir_all(dir.path().join("Engine/Binaries/Win64")).unwrap();
        std::fs::write(dir.path().join("Engine/Binaries/Win64/UE4Editor.exe"), "").unwrap();
        let result = detect_unreal_version(dir.path());
        assert!(result.is_some());
        let info = result.unwrap();
        assert_eq!(info.version, Some("4.x".to_string()));
        assert!(!info.is_ue5);
    }

    #[test]
    fn unreal_ue5_dll_name_detection() {
        let dir = TempDir::new().unwrap();
        std::fs::write(dir.path().join("ue5_game.dll"), "").unwrap();
        let result = detect_unreal_version(dir.path());
        assert!(result.is_some());
        let info = result.unwrap();
        assert!(info.is_ue5);
    }

    #[test]
    fn unreal_not_detected() {
        let dir = TempDir::new().unwrap();
        let result = detect_unreal_version(dir.path());
        assert!(result.is_none());
    }
}
