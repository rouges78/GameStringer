//! Referto di una corsa di String it, salvato su disco.
//!
//! Prima l'esito di una corsa stava solo in `localStorage`: su DELTARUNE
//! (13/12/2026) il conteggio delle stringhe rimaste per causa è sparito
//! prima che qualcuno lo copiasse. Qui il referto finisce in
//! `%LOCALAPPDATA%/GameStringer/runs/<gioco>/<inizio>.json`, fuori dalla
//! cartella del gioco: «Ripristina» (`string_it_restore.rs`) lavora solo
//! dentro il gioco e quindi non lo tocca mai.
//!
//! Il contenuto è quello che manda il frontend (`RunResult` di
//! `lib/string-it/run-log.ts`): Rust lo conserva senza interpretarlo.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

/// Referti tenuti per gioco: i più vecchi si cancellano.
const MAX_RUNS_PER_GAME: usize = 20;

fn runs_root() -> Result<PathBuf, String> {
    dirs::data_local_dir()
        .map(|d| d.join("GameStringer").join("runs"))
        .ok_or_else(|| "Cartella dati dell'app non trovata".to_string())
}

/// Nome di cartella sicuro per la chiave del gioco: niente separatori o `..`.
fn safe_key(game_key: &str) -> Result<String, String> {
    let key: String = game_key
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .take(96)
        .collect();
    if key.trim_matches('_').is_empty() {
        return Err("Chiave del gioco non valida".to_string());
    }
    Ok(key)
}

/// File dei referti di un gioco, dal più vecchio al più recente.
/// Il nome è l'istante di inizio in millisecondi, quindi l'ordine numerico è cronologico.
fn report_files(dir: &Path) -> Vec<(u64, PathBuf)> {
    let mut files: Vec<(u64, PathBuf)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let stem = path.file_stem()?.to_str()?;
            let started: u64 = stem.parse().ok()?;
            (path.extension()? == "json").then_some((started, path))
        })
        .collect();
    files.sort_by_key(|(started, _)| *started);
    files
}

fn save_in(root: &Path, game_key: &str, report: &Value) -> Result<PathBuf, String> {
    let started = report
        .get("startedAt")
        .and_then(Value::as_u64)
        .ok_or_else(|| "Referto senza startedAt".to_string())?;
    let dir = root.join(safe_key(game_key)?);
    fs::create_dir_all(&dir).map_err(|e| format!("Impossibile creare {}: {}", dir.display(), e))?;
    let path = dir.join(format!("{}.json", started));
    let text = serde_json::to_string_pretty(report).map_err(|e| e.to_string())?;
    // Scrittura atomica: un referto a metà non deve sostituire quello buono.
    let tmp = dir.join(format!("{}.json.tmp", started));
    fs::write(&tmp, text).map_err(|e| format!("Scrittura del referto fallita: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Scrittura del referto fallita: {}", e))?;

    let files = report_files(&dir);
    if files.len() > MAX_RUNS_PER_GAME {
        for (_, old) in &files[..files.len() - MAX_RUNS_PER_GAME] {
            let _ = fs::remove_file(old);
        }
    }
    Ok(path)
}

fn load_last_in(root: &Path, game_key: &str) -> Result<Option<Value>, String> {
    let dir = root.join(safe_key(game_key)?);
    for (_, path) in report_files(&dir).into_iter().rev() {
        // Un file rovinato non deve nascondere il referto precedente.
        if let Some(value) = fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()) {
            return Ok(Some(value));
        }
    }
    Ok(None)
}

/// Salva (o riscrive) il referto della corsa iniziata a `report.startedAt`.
#[tauri::command]
pub fn save_run_report(game_key: String, report: Value) -> Result<String, String> {
    save_in(&runs_root()?, &game_key, &report).map(|p| p.display().to_string())
}

/// L'ultimo referto salvato per il gioco, se c'è.
#[tauri::command]
pub fn load_last_run_report(game_key: String) -> Result<Option<Value>, String> {
    load_last_in(&runs_root()?, &game_key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saves_and_loads_the_latest_run() {
        let tmp = tempfile::tempdir().unwrap();
        save_in(tmp.path(), "steam_123", &json!({ "startedAt": 100, "entries": [] })).unwrap();
        save_in(tmp.path(), "steam_123", &json!({ "startedAt": 200, "entries": [{ "message": "b" }] })).unwrap();
        // Stessa corsa salvata di nuovo: riscrive, non aggiunge.
        save_in(tmp.path(), "steam_123", &json!({ "startedAt": 200, "entries": [{ "message": "c" }] })).unwrap();

        let last = load_last_in(tmp.path(), "steam_123").unwrap().unwrap();
        assert_eq!(last["entries"][0]["message"], "c");
        assert_eq!(report_files(&tmp.path().join("steam_123")).len(), 2);
    }

    #[test]
    fn keeps_only_the_newest_runs() {
        let tmp = tempfile::tempdir().unwrap();
        for started in 1..=(MAX_RUNS_PER_GAME as u64 + 5) {
            save_in(tmp.path(), "g", &json!({ "startedAt": started, "entries": [] })).unwrap();
        }
        let files = report_files(&tmp.path().join("g"));
        assert_eq!(files.len(), MAX_RUNS_PER_GAME);
        assert_eq!(files[0].0, 6);
    }

    #[test]
    fn skips_a_broken_file_and_rejects_bad_keys() {
        let tmp = tempfile::tempdir().unwrap();
        save_in(tmp.path(), "g", &json!({ "startedAt": 1, "entries": [] })).unwrap();
        fs::write(tmp.path().join("g").join("2.json"), "{ rotto").unwrap();
        assert_eq!(load_last_in(tmp.path(), "g").unwrap().unwrap()["startedAt"], 1);

        assert!(safe_key("../..").is_err());
        assert_eq!(safe_key("../x").unwrap(), "___x");
        assert!(save_in(tmp.path(), "g", &json!({ "entries": [] })).is_err());
        assert!(load_last_in(tmp.path(), "nessuno").unwrap().is_none());
    }
}
