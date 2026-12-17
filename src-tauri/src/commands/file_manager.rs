use std::fs;
use std::path::Path;
use chrono::Local;
use tauri::command;

/// Salva un file creando automaticamente un backup dell'originale
#[command]
pub async fn save_file_with_backup(
    file_path: String,
    content: String,
    create_backup: bool,
) -> Result<SaveResult, String> {
    let path = Path::new(&file_path);
    super::path_guard::ensure_write_allowed(path)?;
    super::write_guard::check_not_binary(path)?;
    let mut backup_path: Option<String> = None;
    
    // Se il file esiste e create_backup è true, crea un backup
    if path.exists() && create_backup {
        let timestamp = Local::now().format("%Y%m%d_%H%M%S");
        let file_name = path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file");
        
        let backup_dir = path.parent()
            .map(|p| p.join(".gamestringer_backups"))
            .ok_or("Cannot determine backup directory")?;
        
        // Crea la directory di backup se non esiste
        if !backup_dir.exists() {
            fs::create_dir_all(&backup_dir)
                .map_err(|e| format!("Failed to create backup directory: {}", e))?;
        }
        
        let backup_file = backup_dir.join(format!("{}_{}", timestamp, file_name));
        
        // Copia il file originale nel backup
        fs::copy(path, &backup_file)
            .map_err(|e| format!("Failed to create backup: {}", e))?;
        
        backup_path = Some(backup_file.to_string_lossy().to_string());
        println!("[FILE MANAGER] ✅ Backup creato: {}", backup_file.display());
    }
    
    // Scrivi il nuovo contenuto
    fs::write(path, &content)
        .map_err(|e| format!("Failed to write file: {}", e))?;
    
    println!("[FILE MANAGER] ✅ File salvato: {}", file_path);
    
    Ok(SaveResult {
        success: true,
        file_path,
        backup_path,
        message: "File salvato con successo".to_string(),
    })
}

/// Legge un file
#[command]
pub async fn read_file_content(file_path: String) -> Result<String, String> {
    fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read file: {}", e))
}

/// Lista i backup disponibili per un file
#[command]
pub async fn list_file_backups(file_path: String) -> Result<Vec<BackupInfo>, String> {
    let path = Path::new(&file_path);
    let file_name = path.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    
    let backup_dir = path.parent()
        .map(|p| p.join(".gamestringer_backups"))
        .ok_or("Cannot determine backup directory")?;
    
    if !backup_dir.exists() {
        return Ok(vec![]);
    }
    
    let mut backups = Vec::new();
    
    if let Ok(entries) = fs::read_dir(&backup_dir) {
        for entry in entries.flatten() {
            let entry_name = entry.file_name().to_string_lossy().to_string();
            if entry_name.ends_with(file_name) {
                if let Ok(metadata) = entry.metadata() {
                    backups.push(BackupInfo {
                        path: entry.path().to_string_lossy().to_string(),
                        name: entry_name,
                        size: metadata.len(),
                        created: metadata.modified()
                            .map(|t| t.duration_since(std::time::UNIX_EPOCH)
                                .map(|d| d.as_secs())
                                .unwrap_or(0))
                            .unwrap_or(0),
                    });
                }
            }
        }
    }
    
    // Ordina per data (più recente prima)
    backups.sort_by(|a, b| b.created.cmp(&a.created));
    
    Ok(backups)
}

/// Ripristina un backup
#[command]
pub async fn restore_backup(backup_path: String, target_path: String) -> Result<SaveResult, String> {
    // Prima crea un backup del file attuale
    let result = save_file_with_backup(
        target_path.clone(),
        fs::read_to_string(&target_path).unwrap_or_default(),
        true,
    ).await?;
    
    // Poi ripristina il backup
    let backup_content = fs::read_to_string(&backup_path)
        .map_err(|e| format!("Failed to read backup: {}", e))?;
    
    fs::write(&target_path, &backup_content)
        .map_err(|e| format!("Failed to restore backup: {}", e))?;
    
    println!("[FILE MANAGER] ✅ Backup ripristinato: {} -> {}", backup_path, target_path);
    
    Ok(SaveResult {
        success: true,
        file_path: target_path,
        backup_path: result.backup_path,
        message: "Backup ripristinato con successo".to_string(),
    })
}

/// Ottiene il percorso del Desktop
#[command]
pub async fn get_desktop_path() -> Result<String, String> {
    dirs::desktop_dir()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "Cannot find desktop directory".to_string())
}

/// Salva un file binario da base64
#[command]
pub async fn save_binary_file(file_path: String, base64_content: String) -> Result<SaveResult, String> {
    use base64::{Engine as _, engine::general_purpose};
    super::path_guard::ensure_write_allowed(Path::new(&file_path))?;

    let bytes = general_purpose::STANDARD
        .decode(&base64_content)
        .map_err(|e| format!("Failed to decode base64: {}", e))?;
    
    fs::write(&file_path, &bytes)
        .map_err(|e| format!("Failed to write binary file: {}", e))?;
    
    println!("[FILE MANAGER] ✅ File binario salvato: {} ({} bytes)", file_path, bytes.len());
    
    Ok(SaveResult {
        success: true,
        file_path: file_path.clone(),
        backup_path: None,
        message: format!("File saved successfully ({} bytes)", bytes.len()),
    })
}

/// Crea una directory (e tutte le directory parent necessarie)
#[command]
pub async fn ensure_directory(path: String) -> Result<EnsureDirectoryResult, String> {
    let dir_path = Path::new(&path);
    super::path_guard::ensure_write_allowed(dir_path)?;

    if dir_path.exists() {
        return Ok(EnsureDirectoryResult {
            success: true,
            path: path.clone(),
            created: false,
            message: "Directory already exists".to_string(),
        });
    }
    
    fs::create_dir_all(dir_path)
        .map_err(|e| format!("Failed to create directory: {}", e))?;
    
    println!("[FILE MANAGER] ✅ Directory creata: {}", path);
    
    Ok(EnsureDirectoryResult {
        success: true,
        path,
        created: true,
        message: "Directory created successfully".to_string(),
    })
}

/// Scrive un file di testo creando le directory parent se necessario
#[command]
pub async fn write_text_file(path: String, content: String) -> Result<SaveResult, String> {
    let file_path = Path::new(&path);
    super::path_guard::ensure_write_allowed(file_path)?;
    super::write_guard::check_not_binary(file_path)?;

    // Crea le directory parent se non esistono
    if let Some(parent) = file_path.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent directories: {}", e))?;
        }
    }
    
    fs::write(file_path, &content)
        .map_err(|e| format!("Failed to write file: {}", e))?;
    
    println!("[FILE MANAGER] ✅ File scritto: {}", path);
    
    Ok(SaveResult {
        success: true,
        file_path: path,
        backup_path: None,
        message: "File written successfully".to_string(),
    })
}

#[derive(serde::Serialize)]
pub struct EnsureDirectoryResult {
    pub success: bool,
    pub path: String,
    pub created: bool,
    pub message: String,
}

#[derive(serde::Serialize)]
pub struct SaveResult {
    pub success: bool,
    pub file_path: String,
    pub backup_path: Option<String>,
    pub message: String,
}

#[derive(serde::Serialize)]
pub struct BackupInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub created: u64,
}

#[derive(serde::Serialize)]
pub struct ScannedFile {
    pub path: String,
    pub name: String,
    pub content: String,
}

#[derive(serde::Serialize)]
pub struct ScanDirectoryResult {
    pub files: Vec<ScannedFile>,
    /// File con l'estensione giusta ma NON leggibili come testo (binari,
    /// troppo grandi, encoding rotto). Fino al 15/08/2026 venivano scartati
    /// con `Err(_) => {}`: un .translation binario Godot spariva in silenzio
    /// e a schermo restava «0 file» — il fallimento muto per costruzione.
    /// Chi chiama DEVE mostrarli, non è un campo decorativo.
    pub skipped: Vec<SkippedFile>,
}

#[derive(serde::Serialize)]
pub struct SkippedFile {
    pub path: String,
    pub name: String,
    /// Perché non è leggibile: "binary", "too_large", "read_error".
    pub reason: String,
}

/// Scansiona ricorsivamente una directory e restituisce i file con le estensioni richieste
#[command]
pub async fn scan_directory_files(
    directory: String,
    extensions: Vec<String>,
    recursive: bool,
) -> Result<ScanDirectoryResult, String> {
    let dir_path = Path::new(&directory);
    if !dir_path.exists() {
        return Err(format!("Directory not found: {}", directory));
    }

    let ext_set: Vec<String> = extensions.iter().map(|e| e.to_lowercase()).collect();
    let mut files = Vec::new();

    fn walk_dir(
        dir: &Path,
        ext_set: &[String],
        recursive: bool,
        files: &mut Vec<ScannedFile>,
        skipped: &mut Vec<SkippedFile>,
        max_files: usize,
    ) -> Result<(), String> {
        let entries = fs::read_dir(dir)
            .map_err(|e| format!("Cannot read directory {}: {}", dir.display(), e))?;

        for entry in entries.flatten() {
            if files.len() >= max_files {
                break;
            }
            let path = entry.path();
            if path.is_dir() && recursive {
                // Skip hidden dirs and common non-useful dirs
                let dir_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if dir_name.starts_with('.') || dir_name == "node_modules" || dir_name == "__pycache__" {
                    continue;
                }
                let _ = walk_dir(&path, ext_set, recursive, files, skipped, max_files);
            } else if path.is_file() {
                let ext = path.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_lowercase())
                    .unwrap_or_default();

                if ext_set.contains(&ext) {
                    let name = path.file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("unknown")
                        .to_string();
                    // Read file content (binary/large files → REGISTRATI, non scartati)
                    let metadata = fs::metadata(&path).ok();
                    let size = metadata.map(|m| m.len()).unwrap_or(0);
                    if size > 2 * 1024 * 1024 {
                        skipped.push(SkippedFile {
                            path: path.to_string_lossy().to_string(),
                            name,
                            reason: "too_large".to_string(),
                        });
                        continue;
                    }
                    match fs::read_to_string(&path) {
                        Ok(content) => {
                            files.push(ScannedFile {
                                path: path.to_string_lossy().to_string(),
                                name,
                                content,
                            });
                        }
                        Err(_) => {
                            // Non-UTF8 = quasi sempre binario (es. .translation
                            // RSRC di Godot). Prima: `Err(_) => {}` e il file
                            // SPARIVA — l'utente vedeva «0 file» su un gioco
                            // che i file li aveva. Ora il chiamante lo sa.
                            skipped.push(SkippedFile {
                                path: path.to_string_lossy().to_string(),
                                name,
                                reason: "binary".to_string(),
                            });
                        }
                    }
                }
            }
        }
        Ok(())
    }

    let mut skipped = Vec::new();
    walk_dir(dir_path, &ext_set, recursive, &mut files, &mut skipped, 500)?;

    Ok(ScanDirectoryResult { files, skipped })
}

/// Legge un file dalla directory app data di GameStringer
#[command]
pub async fn read_app_data_file(
    filename: String,
) -> Result<String, String> {
    // `join` con un percorso assoluto o con `..` leggerebbe fuori dalla cartella.
    super::path_guard::ensure_plain_file_name(&filename)?;
    let app_dir = dirs::data_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("GameStringer");
    
    if !app_dir.exists() {
        fs::create_dir_all(&app_dir)
            .map_err(|e| format!("Failed to create app data dir: {}", e))?;
    }

    let file_path = app_dir.join(&filename);
    if !file_path.exists() {
        return Err(format!("File not found: {}", filename));
    }

    fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read {}: {}", filename, e))
}

/// Scrive un file nella directory app data di GameStringer
#[command]
pub async fn write_app_data_file(
    filename: String,
    content: String,
) -> Result<(), String> {
    // `join` con un percorso assoluto o con `..` uscirebbe dalla cartella.
    super::path_guard::ensure_plain_file_name(&filename)?;
    let app_dir = dirs::data_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("GameStringer");

    if !app_dir.exists() {
        fs::create_dir_all(&app_dir)
            .map_err(|e| format!("Failed to create app data dir: {}", e))?;
    }

    let file_path = app_dir.join(&filename);
    super::path_guard::ensure_write_allowed(&file_path)?;
    fs::write(&file_path, &content)
        .map_err(|e| format!("Failed to write {}: {}", filename, e))
}
