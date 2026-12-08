//! Guardia comune per i comandi che scrivono, cancellano o avviano file su
//! percorsi passati dal frontend.
//!
//! La webview può chiamare qualsiasi comando registrato: senza questi controlli
//! un XSS potrebbe scrivere uno script nella cartella Esecuzione automatica,
//! cancellare una cartella di sistema o avviare un interprete. I giochi stanno
//! ovunque (anche sotto Program Files), quindi non c'è una lista di cartelle
//! permesse: si escludono i percorsi di sistema, quelli che si avviano da soli
//! e i tipi di file che Windows esegue come script.

use std::path::{Component, Path, PathBuf};

/// Estensioni che Windows esegue o interpreta direttamente. Nessun gioco ha
/// bisogno che GameStringer le scriva.
const BLOCKED_WRITE_EXTENSIONS: &[&str] = &[
    "bat", "cmd", "com", "pif", "scr", "ps1", "psm1", "psd1", "vbs", "vbe", "wsf", "wsh", "hta",
    "lnk", "url", "reg", "msi", "msp", "cpl", "inf",
];

fn lower(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").to_lowercase()
}

/// Rifiuta percorsi relativi e con `..`: tutto ciò che arriva dalla UI deve
/// essere un percorso assoluto già risolto.
fn require_absolute_plain(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err(format!("Percorso non assoluto rifiutato: {}", path.display()));
    }
    // `\\?\C:\Windows`, `\\server\c$\Windows` o `//./C:/Windows` sfuggirebbero
    // al confronto con le cartelle protette: si accetta solo il prefisso
    // disco semplice (`C:`), letto dal parser e non dal testo.
    #[cfg(windows)]
    {
        use std::path::Prefix;
        match path.components().next() {
            Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)) => {}
            _ => return Err(format!("Percorso UNC/verbatim rifiutato: {}", path.display())),
        }
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(format!("Percorso con '..' rifiutato: {}", path.display()));
    }
    Ok(())
}

/// Cartelle in cui GameStringer non deve mai scrivere né cancellare.
fn protected_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for var in ["SystemRoot", "windir"] {
        if let Ok(v) = std::env::var(var) {
            roots.push(PathBuf::from(v));
        }
    }
    if let Ok(pd) = std::env::var("ProgramData") {
        roots.push(PathBuf::from(&pd).join("Microsoft"));
    }
    if let Some(home) = dirs::home_dir() {
        roots.push(home.join(".ssh"));
        roots.push(home.join(".gnupg"));
        roots.push(home.join("AppData").join("Roaming").join("Microsoft"));
        roots.push(home.join("AppData").join("Local").join("Microsoft"));
    }
    #[cfg(not(windows))]
    {
        for p in ["/etc", "/bin", "/sbin", "/usr", "/boot", "/System", "/Library"] {
            roots.push(PathBuf::from(p));
        }
    }
    roots
}

fn is_under(path: &Path, root: &Path) -> bool {
    let p = lower(path);
    let r = lower(root);
    let r = r.trim_end_matches('\\');
    p == r || p.starts_with(&format!("{}\\", r))
}

fn check_not_protected(path: &Path) -> Result<(), String> {
    for root in protected_roots() {
        if is_under(path, &root) {
            return Err(format!("Percorso di sistema protetto: {}", path.display()));
        }
    }
    Ok(())
}

/// Per scrivere un file o creare una cartella.
pub fn ensure_write_allowed(path: &Path) -> Result<(), String> {
    require_absolute_plain(path)?;
    check_not_protected(path)?;
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        if BLOCKED_WRITE_EXTENSIONS.contains(&ext.to_lowercase().as_str()) {
            return Err(format!("Tipo di file non consentito (.{}): {}", ext, path.display()));
        }
    }
    Ok(())
}

/// Per cancellare un file: stesse regole della scrittura.
pub fn ensure_delete_allowed(path: &Path) -> Result<(), String> {
    ensure_write_allowed(path)
}

/// Per avviare un eseguibile di gioco.
pub fn ensure_launch_allowed(path: &Path) -> Result<(), String> {
    require_absolute_plain(path)?;
    check_not_protected(path)?;
    #[cfg(windows)]
    {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        if ext != "exe" {
            return Err(format!("Si possono avviare solo file .exe: {}", path.display()));
        }
    }
    Ok(())
}

/// Per aprire un percorso nel file manager: deve essere assoluto, senza `..`
/// ed esistere. Chi chiama non deve mai "aprire" un file (Esplora risorse lo
/// eseguirebbe): un file si mostra selezionato nella sua cartella.
pub fn ensure_open_allowed(path: &Path) -> Result<(), String> {
    require_absolute_plain(path)?;
    if !path.exists() {
        return Err(format!("Percorso inesistente: {}", path.display()));
    }
    Ok(())
}

/// Per aprire alla webview (plugin fs) le sottocartelle di un gioco. Lo scope
/// fs statico copre solo i dati dell'app; le cartelle dei giochi si aggiungono
/// una per una, e solo se sembrano davvero la cartella di un gioco: niente
/// radici di disco, niente cartella utente o sue antenate, niente percorsi di
/// sistema (anche dietro una junction), e almeno un .exe nella cartella o un
/// livello sotto.
pub fn ensure_game_folder(path: &Path) -> Result<(), String> {
    require_absolute_plain(path)?;
    if !path.is_dir() {
        return Err(format!("Non è una cartella: {}", path.display()));
    }
    // Risolve junction e link: il controllo vale anche per dove punta davvero.
    let real = canonical_plain(path)?;
    for p in [path, real.as_path()] {
        check_not_protected(p)?;
        if p.parent().is_none() {
            return Err(format!("Radice di disco rifiutata: {}", path.display()));
        }
        if let Some(home) = dirs::home_dir() {
            if is_under(&home, p) {
                return Err(format!("Cartella utente rifiutata: {}", path.display()));
            }
        }
    }
    if !has_exe_near(path) {
        return Err(format!("Nessun eseguibile: non sembra la cartella di un gioco: {}", path.display()));
    }
    Ok(())
}

/// `canonicalize` su Windows restituisce `\\?\C:\...`: lo riporta a `C:\...`
/// e rifiuta ciò che resta UNC.
fn canonical_plain(path: &Path) -> Result<PathBuf, String> {
    let c = std::fs::canonicalize(path)
        .map_err(|e| format!("Percorso non risolvibile: {}: {}", path.display(), e))?;
    let s = c.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        if rest.len() >= 2 && rest.as_bytes()[1] == b':' {
            return Ok(PathBuf::from(rest));
        }
        return Err(format!("Percorso UNC rifiutato: {}", path.display()));
    }
    if s.starts_with(r"\\") {
        return Err(format!("Percorso UNC rifiutato: {}", path.display()));
    }
    Ok(c)
}

fn is_exe(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map_or(false, |e| e.eq_ignore_ascii_case("exe"))
}

fn has_exe_near(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && is_exe(&p) {
            return true;
        }
        if p.is_dir() {
            subdirs.push(p);
        }
    }
    subdirs.iter().any(|d| {
        std::fs::read_dir(d)
            .map(|es| es.flatten().any(|e| e.path().is_file() && is_exe(&e.path())))
            .unwrap_or(false)
    })
}

/// Apre alla webview solo le sottocartelle di un gioco che il frontend usa:
/// `game` (Ren'Py: elenco degli .rpa, non ricorsivo) e
/// `GameStringer_Translation` (Danganronpa: checkpoint delle traduzioni).
/// Mai la cartella del gioco intera, dove stanno eseguibili e DLL.
#[tauri::command]
pub fn allow_game_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_fs::FsExt;
    let p = Path::new(&path);
    ensure_game_folder(p)?;
    let scope = app.fs_scope();
    scope
        .allow_directory(p.join("game"), false)
        .and_then(|_| scope.allow_directory(p.join("GameStringer_Translation"), true))
        .map_err(|e| format!("Scope fs: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_folder_needs_an_exe_and_rejects_home() {
        let tmp = std::env::temp_dir().join(format!("gs_pg_{}", std::process::id()));
        let game = tmp.join("Game");
        std::fs::create_dir_all(game.join("bin")).unwrap();
        assert!(ensure_game_folder(&game).is_err());
        std::fs::write(game.join("bin").join("Game.exe"), b"").unwrap();
        assert!(ensure_game_folder(&game).is_ok());
        if let Some(home) = dirs::home_dir() {
            assert!(ensure_game_folder(&home).is_err());
        }
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[cfg(windows)]
    #[test]
    fn rejects_unc_and_verbatim_paths() {
        let win = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let verbatim = format!(r"\\?\{}\System32\x.dll", win);
        assert!(ensure_write_allowed(Path::new(&verbatim)).is_err());
        assert!(ensure_launch_allowed(Path::new(r"\\localhost\c$\Windows\System32\cmd.exe")).is_err());
        assert!(ensure_launch_allowed(Path::new("//localhost/c$/Windows/System32/cmd.exe")).is_err());
        assert!(ensure_write_allowed(Path::new("//./C:/Windows/System32/x.dll")).is_err());
        assert!(ensure_write_allowed(Path::new("//?/C:/Windows/System32/x.dll")).is_err());
        assert!(ensure_write_allowed(Path::new("D:/Games/Foo/data.win")).is_ok());
    }

    #[test]
    fn rejects_relative_and_parent_paths() {
        assert!(ensure_write_allowed(Path::new("profiles/x.json")).is_err());
        #[cfg(windows)]
        assert!(ensure_write_allowed(Path::new(r"C:\Games\Foo\..\..\Windows\x.dll")).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_scripts_and_system_dirs() {
        assert!(ensure_write_allowed(Path::new(r"D:\Games\Foo\run.bat")).is_err());
        assert!(ensure_write_allowed(Path::new(r"D:\Games\Foo\evil.PS1")).is_err());
        let win = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        assert!(ensure_write_allowed(&Path::new(&win).join("System32").join("x.dll")).is_err());
        let home = dirs::home_dir().unwrap();
        let startup = home.join(r"AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\a.exe");
        assert!(ensure_write_allowed(&startup).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn allows_game_files() {
        assert!(ensure_write_allowed(Path::new(r"C:\Program Files (x86)\Steam\steamapps\common\Foo\data.win")).is_ok());
        assert!(ensure_write_allowed(Path::new(r"D:\Games\Foo\BepInEx\plugins\XUnity.dll")).is_ok());
        assert!(ensure_write_allowed(Path::new(r"D:\Games\Foo\www\js\plugins.js")).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn launch_only_exe_outside_system() {
        assert!(ensure_launch_allowed(Path::new(r"D:\Games\Foo\Foo.exe")).is_ok());
        assert!(ensure_launch_allowed(Path::new(r"D:\Games\Foo\run.bat")).is_err());
        let win = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        assert!(ensure_launch_allowed(&Path::new(&win).join(r"System32\cmd.exe")).is_err());
    }
}
