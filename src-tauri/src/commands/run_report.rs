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

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Value};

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

/// Scarti di una corsa (FN-09): una riga JSON ciascuno, in
/// `<inizio>.rejects.jsonl`. Restano quelli delle ultime 3 corse.
fn save_rejects_in(root: &Path, game_key: &str, started_at: u64, lines: &[Value]) -> Result<PathBuf, String> {
    let dir = root.join(safe_key(game_key)?);
    fs::create_dir_all(&dir).map_err(|e| format!("Impossibile creare {}: {}", dir.display(), e))?;
    let path = dir.join(format!("{}.rejects.jsonl", started_at));
    let text: String = lines.iter().map(|l| format!("{}\n", l)).collect();
    fs::write(&path, text).map_err(|e| format!("Scrittura degli scarti fallita: {}", e))?;

    let mut old: Vec<(u64, PathBuf)> = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let started = p.file_name()?.to_str()?.strip_suffix(".rejects.jsonl")?.parse().ok()?;
            Some((started, p))
        })
        .collect();
    old.sort_by_key(|(started, _)| std::cmp::Reverse(*started));
    for (_, p) in old.into_iter().skip(3) {
        let _ = fs::remove_file(p);
    }
    Ok(path)
}

#[tauri::command]
pub fn save_run_rejects(game_key: String, started_at: u64, lines: Vec<Value>) -> Result<String, String> {
    save_rejects_in(&runs_root()?, &game_key, started_at, &lines).map(|p| p.display().to_string())
}

/// Gli scarti di quella corsa; vuoto se non ne ha salvati.
#[tauri::command]
pub fn load_run_rejects(game_key: String, started_at: u64) -> Result<Vec<Value>, String> {
    let path = runs_root()?.join(safe_key(&game_key)?).join(format!("{}.rejects.jsonl", started_at));
    let text = fs::read_to_string(path).unwrap_or_default();
    Ok(text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect())
}

/// Esito del Tracciante (SG-01) per gioco: `localStorage` da solo si perde se
/// l'app viene chiusa subito. Il nome non è numerico, quindi non è un referto.
const TRACE: &str = "trace.json";

fn save_trace_in(root: &Path, game_key: &str, verdicts: &Value) -> Result<(), String> {
    let dir = root.join(safe_key(game_key)?);
    fs::create_dir_all(&dir).map_err(|e| format!("Impossibile creare {}: {}", dir.display(), e))?;
    let tmp = dir.join(format!("{}.tmp", TRACE));
    fs::write(&tmp, verdicts.to_string()).map_err(|e| format!("Scrittura dell'esito fallita: {}", e))?;
    fs::rename(&tmp, dir.join(TRACE)).map_err(|e| format!("Scrittura dell'esito fallita: {}", e))
}

fn load_trace_in(root: &Path, game_key: &str) -> Result<Option<Value>, String> {
    let path = root.join(safe_key(game_key)?).join(TRACE);
    Ok(fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()))
}

#[tauri::command(rename_all = "camelCase")]
pub fn save_trace_verdicts(game_key: String, verdicts: Value) -> Result<(), String> {
    save_trace_in(&runs_root()?, &game_key, &verdicts)
}

#[tauri::command(rename_all = "camelCase")]
pub fn load_trace_verdicts(game_key: String) -> Result<Option<Value>, String> {
    load_trace_in(&runs_root()?, &game_key)
}

/// L'ultimo referto salvato per il gioco, se c'è.
#[tauri::command]
pub fn load_last_run_report(game_key: String) -> Result<Option<Value>, String> {
    load_last_in(&runs_root()?, &game_key)
}

// ── Foto della cartella del gioco (AR-04) ────────────────────────────────────
// Prima di String it si elencano i file del gioco con percorso e dimensione;
// dopo «Ripristina» si confronta. Niente hash: su un gioco da molti GB
// costerebbe minuti a ogni corsa (scelta di Davide, 19/12/2026). Una modifica
// che lascia uguale la dimensione non si vede: per quella resta
// `scripts/bench-snapshot.js --hash`.
//
// La foto si scatta solo a gioco pulito (niente da ripristinare): una seconda
// corsa su un gioco già tradotto fotograferebbe i file nostri, e il ripristino
// sembrerebbe sbagliato. Resta `runs/<gioco>/baseline.json`.

const BASELINE: &str = "baseline.json";
/// Oltre questo numero di file la foto non si fa: la corsa non deve aspettare.
const MAX_FILES: usize = 500_000;
/// Percorsi di esempio riportati nel confronto.
const MAX_EXAMPLES: usize = 12;

fn list_files(root: &Path) -> Result<BTreeMap<String, u64>, String> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if dir == root => return Err(format!("Cartella del gioco illeggibile: {}", e)),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                stack.push(path);
            } else if kind.is_file() {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                out.insert(rel, size);
                if out.len() > MAX_FILES {
                    return Err(format!("Più di {} file: foto saltata", MAX_FILES));
                }
            }
        }
    }
    Ok(out)
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderSnapshot {
    pub files: usize,
    pub bytes: u64,
    pub taken_at: u64,
    /// `false`: il gioco aveva già file nostri, vale la foto della corsa pulita di prima.
    pub fresh: bool,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderDiff {
    pub taken_at: u64,
    pub files: usize,
    pub added: usize,
    pub removed: usize,
    pub changed: usize,
    /// `+ percorso` aggiunto, `- percorso` sparito, `~ percorso` dimensione diversa.
    pub examples: Vec<String>,
}

fn read_baseline(path: &Path) -> Option<(u64, BTreeMap<String, u64>)> {
    let v: Value = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    let taken_at = v.get("takenAt")?.as_u64()?;
    let files = serde_json::from_value(v.get("files")?.clone()).ok()?;
    Some((taken_at, files))
}

fn summary(taken_at: u64, files: &BTreeMap<String, u64>, fresh: bool) -> FolderSnapshot {
    FolderSnapshot { files: files.len(), bytes: files.values().sum(), taken_at, fresh }
}

/// `None` se il gioco ha già file nostri e non c'è una foto pulita di prima.
fn snapshot_in(root: &Path, game_key: &str, game_dir: &Path, clean: bool, now: u64) -> Result<Option<FolderSnapshot>, String> {
    let dir = root.join(safe_key(game_key)?);
    let path = dir.join(BASELINE);
    if !clean {
        return Ok(read_baseline(&path).map(|(taken_at, files)| summary(taken_at, &files, false)));
    }
    let files = list_files(game_dir)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Impossibile creare {}: {}", dir.display(), e))?;
    let text = serde_json::to_string(&json!({ "takenAt": now, "files": files })).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{}.tmp", BASELINE));
    fs::write(&tmp, text).map_err(|e| format!("Scrittura della foto fallita: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Scrittura della foto fallita: {}", e))?;
    Ok(Some(summary(now, &files, true)))
}

/// `None` se per il gioco non c'è una foto.
fn compare_in(root: &Path, game_key: &str, game_dir: &Path) -> Result<Option<FolderDiff>, String> {
    let Some((taken_at, before)) = read_baseline(&root.join(safe_key(game_key)?).join(BASELINE)) else {
        return Ok(None);
    };
    let now = list_files(game_dir)?;
    let (mut added, mut removed, mut changed) = (0, 0, 0);
    let mut examples = Vec::new();
    let mut note = |sign: char, rel: &str| {
        if examples.len() < MAX_EXAMPLES {
            examples.push(format!("{} {}", sign, rel));
        }
    };
    for (rel, size) in &now {
        match before.get(rel) {
            None => { added += 1; note('+', rel); }
            Some(old) if old != size => { changed += 1; note('~', rel); }
            _ => {}
        }
    }
    for rel in before.keys().filter(|r| !now.contains_key(*r)) {
        removed += 1;
        note('-', rel);
    }
    Ok(Some(FolderDiff { taken_at, files: before.len(), added, removed, changed, examples }))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Fotografa la cartella del gioco prima di una corsa, se il gioco è pulito.
#[tauri::command(rename_all = "camelCase")]
pub async fn snapshot_game_folder(game_key: String, game_path: String) -> Result<Option<FolderSnapshot>, String> {
    use super::string_it_restore::{game_dir_checked, gs_data_root, probe};
    let dir = game_dir_checked(&game_path)?;
    let root = runs_root()?;
    tauri::async_runtime::spawn_blocking(move || {
        let clean = probe(&dir, gs_data_root().as_deref()).restorable.is_empty();
        snapshot_in(&root, &game_key, &dir, clean, now_ms())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Confronta la cartella del gioco con la foto pulita, dopo «Ripristina».
#[tauri::command(rename_all = "camelCase")]
pub async fn compare_game_folder(game_key: String, game_path: String) -> Result<Option<FolderDiff>, String> {
    let dir = super::string_it_restore::game_dir_checked(&game_path)?;
    let root = runs_root()?;
    tauri::async_runtime::spawn_blocking(move || compare_in(&root, &game_key, &dir))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn gli_scarti_restano_per_le_ultime_tre_corse() {
        let root = tempfile::tempdir().unwrap();
        for started in 1..=4u64 {
            let line = serde_json::json!({ "key": "1", "raw": "x" });
            super::save_rejects_in(root.path(), "steam_1", started, &[line]).unwrap();
        }
        let dir = root.path().join("steam_1");
        assert!(!dir.join("1.rejects.jsonl").exists());
        assert_eq!(std::fs::read_to_string(dir.join("4.rejects.jsonl")).unwrap().lines().count(), 1);
    }

    use super::*;
    use serde_json::json;

    #[test]
    fn lesito_del_tracciante_torna_e_non_passa_per_un_referto() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(load_trace_in(tmp.path(), "g").unwrap().is_none());
        save_trace_in(tmp.path(), "g", &json!({ "unreal-locres": "seen" })).unwrap();
        assert_eq!(load_trace_in(tmp.path(), "g").unwrap().unwrap()["unreal-locres"], "seen");
        assert!(load_last_in(tmp.path(), "g").unwrap().is_none());
    }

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

    #[test]
    fn photographs_a_clean_game_and_compares_after_restore() {
        let runs = tempfile::tempdir().unwrap();
        let game = tempfile::tempdir().unwrap();
        fs::create_dir_all(game.path().join("Content/Paks")).unwrap();
        fs::write(game.path().join("Content/Paks/a.pak"), "1234").unwrap();
        fs::write(game.path().join("game.exe"), "x").unwrap();

        let snap = snapshot_in(runs.path(), "g", game.path(), true, 10).unwrap().unwrap();
        assert_eq!(snap, FolderSnapshot { files: 2, bytes: 5, taken_at: 10, fresh: true });

        // Una corsa su un gioco già toccato non riscrive la foto pulita.
        fs::write(game.path().join("Content/Paks/a_P.pak"), "zz").unwrap();
        let again = snapshot_in(runs.path(), "g", game.path(), false, 20).unwrap().unwrap();
        assert_eq!((again.taken_at, again.fresh, again.files), (10, false, 2));

        fs::write(game.path().join("Content/Paks/a.pak"), "12345").unwrap();
        fs::remove_file(game.path().join("game.exe")).unwrap();
        let diff = compare_in(runs.path(), "g", game.path()).unwrap().unwrap();
        assert_eq!((diff.added, diff.removed, diff.changed, diff.files), (1, 1, 1, 2));
        assert!(diff.examples.contains(&"+ Content/Paks/a_P.pak".to_string()));
        assert!(diff.examples.contains(&"~ Content/Paks/a.pak".to_string()));
        assert!(diff.examples.contains(&"- game.exe".to_string()));
    }

    #[test]
    fn no_photo_without_a_clean_game() {
        let runs = tempfile::tempdir().unwrap();
        let game = tempfile::tempdir().unwrap();
        assert!(snapshot_in(runs.path(), "g", game.path(), false, 1).unwrap().is_none());
        assert!(compare_in(runs.path(), "g", game.path()).unwrap().is_none());
        // La foto non passa per un referto.
        snapshot_in(runs.path(), "g", game.path(), true, 1).unwrap();
        assert!(load_last_in(runs.path(), "g").unwrap().is_none());
    }
}
