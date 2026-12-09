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

/// Inizio dell'errore quando l'utente annulla la conferma di avvio: il
/// frontend lo riconosce (`isLaunchCancelled` in lib/tauri-api.ts) e non
/// mostra un errore per una scelta dell'utente.
pub const LAUNCH_CANCELLED: &str = "LAUNCH_CANCELLED";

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
        // `payload.ps1::$DATA` è lo stesso file di `payload.ps1` ma ha
        // un'"estensione" diversa: niente stream alternativi NTFS.
        if path.components().any(|c| matches!(c, Component::Normal(n) if n.to_string_lossy().contains(':'))) {
            return Err(format!("Percorso con ':' rifiutato: {}", path.display()));
        }
        // Windows toglie punti e spazi finali (`payload.ps1.` diventa
        // `payload.ps1`), Rust no: l'estensione vista qui sarebbe un'altra.
        if path.components().any(|c| {
            matches!(c, Component::Normal(n) if n.to_string_lossy().ends_with(['.', ' ']))
        }) {
            return Err(format!("Percorso con punto o spazio finale rifiutato: {}", path.display()));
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
    // Su Windows i nomi non distinguono maiuscole e `/` vale `\`; altrove
    // `/tmp/Game` e `/tmp/game` sono cartelle diverse: confronto per componenti.
    if cfg!(not(windows)) {
        return path.starts_with(root);
    }
    let p = lower(path);
    let r = lower(root);
    let r = r.trim_end_matches('\\');
    p == r || p.starts_with(&format!("{}\\", r))
}

/// Per un nome di file scelto dalla UI dentro una cartella fissa dell'app:
/// solo nomi semplici, niente percorsi assoluti, `..` o sottocartelle.
pub fn ensure_plain_file_name(name: &str) -> Result<(), String> {
    let mut parts = Path::new(name).components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(n)), None) if !n.to_string_lossy().contains(':') => Ok(()),
        _ => Err(format!("Nome di file non valido: {}", name)),
    }
}

fn check_not_protected(path: &Path) -> Result<(), String> {
    // Il confronto è sul testo: va fatto anche sul percorso reale, altrimenti
    // un nome corto 8.3 (`C:\ProgramData\MICROS~1`) o una junction
    // (`C:\ProgramData\Menu Avvio` -> Start Menu) lo aggirano.
    // Se il percorso non si risolve, si rifiuta: niente controllo saltato.
    let resolved = resolve_existing_prefix(path)?;
    for root in protected_roots() {
        if is_under(path, &root) || is_under(&resolved, &root) {
            return Err(format!("Percorso di sistema protetto: {}", path.display()));
        }
    }
    Ok(())
}

/// Risolve (nomi lunghi, junction, link) il primo antenato esistente di
/// `path` e ci riattacca il resto, che ancora non esiste. Un link che punta
/// nel vuoto conta come esistente e, non risolvendosi, fa fallire tutto.
fn resolve_existing_prefix(path: &Path) -> Result<PathBuf, String> {
    let unresolvable = || format!("Percorso non risolvibile: {}", path.display());
    let mut existing = path;
    let mut rest = Vec::new();
    while existing.symlink_metadata().is_err() {
        rest.push(existing.file_name().ok_or_else(unresolvable)?);
        existing = existing.parent().ok_or_else(unresolvable)?;
    }
    let mut real = canonical_plain(existing)?;
    for part in rest.iter().rev() {
        real.push(part);
    }
    Ok(real)
}

fn blocked_extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_lowercase();
    BLOCKED_WRITE_EXTENSIONS.contains(&ext.as_str()).then_some(ext)
}

/// Per scrivere un file o creare una cartella.
pub fn ensure_write_allowed(path: &Path) -> Result<(), String> {
    require_absolute_plain(path)?;
    check_not_protected(path)?;
    // Anche sul percorso reale: un link `note.txt` può puntare a `run.ps1`.
    let real = resolve_existing_prefix(path)?;
    if let Some(ext) = blocked_extension(path).or_else(|| blocked_extension(&real)) {
        return Err(format!("Tipo di file non consentito (.{}): {}", ext, path.display()));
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
        // Sul nome dato e su quello reale: un link `Game.exe` può puntare a
        // uno script.
        let real = resolve_existing_prefix(path)?;
        for p in [path, real.as_path()] {
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            if ext != "exe" {
                return Err(format!("Si possono avviare solo file .exe: {}", path.display()));
            }
        }
    }
    Ok(())
}

/// Chiede all'utente, con una finestra nativa che la webview non può
/// cliccare, se avviare davvero `path`. Serve perché GameStringer scrive
/// nelle cartelle dei giochi (patch, DLL): senza questa domanda una pagina
/// compromessa potrebbe salvare un .exe lì e poi avviarlo.
///
/// Mostra il percorso reale e gli argomenti, e dopo il clic ricontrolla che il
/// file sia lo stesso (percorso reale, dimensione, data): se nel frattempo è
/// stato sostituito si rifiuta. Restituisce il percorso reale da avviare.
/// `language` è il codice lingua dell'app (vedi `launch_prompt`).
pub async fn confirm_launch(
    app: &tauri::AppHandle,
    path: &Path,
    args: &[String],
    language: Option<&str>,
) -> Result<PathBuf, String> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    let fingerprint = |p: &Path| -> Result<(PathBuf, u64, Option<std::time::SystemTime>), String> {
        let real = canonical_plain(p)?;
        let meta = std::fs::metadata(&real).map_err(|e| format!("{}: {}", p.display(), e))?;
        Ok((real, meta.len(), meta.modified().ok()))
    };
    let before = fingerprint(path)?;
    let (question, args_label) = launch_prompt(language);
    let mut message = format!("{}\n\n{}", question, before.0.display());
    if !args.is_empty() {
        message.push_str(&format!("\n\n{}:\n{}", args_label, args.join(" ")));
    }
    let dialog = app
        .dialog()
        .message(message)
        .title("GameStringer")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel);
    let confirmed = tokio::task::spawn_blocking(move || dialog.blocking_show())
        .await
        .map_err(|e| format!("Conferma di avvio non riuscita: {}", e))?;
    if !confirmed {
        return Err(format!("{}: avvio annullato dall'utente: {}", LAUNCH_CANCELLED, path.display()));
    }
    let after = fingerprint(path)?;
    if after != before {
        return Err(format!("Il file è cambiato dopo la conferma, avvio rifiutato: {}", path.display()));
    }
    // Il percorso reale va ricontrollato: è quello che verrà avviato.
    ensure_launch_allowed(&after.0)?;
    Ok(after.0)
}

/// Domanda ed etichetta degli argomenti della conferma di avvio, nella lingua
/// dell'app. Dal frontend arriva solo il codice lingua, mai il testo: la
/// conferma protegge proprio da una webview compromessa, che non deve poter
/// scrivere cosa chiede la finestra. Lingua sconosciuta o assente: inglese.
fn launch_prompt(language: Option<&str>) -> (&'static str, &'static str) {
    match language.unwrap_or("en") {
        "it" => ("Avviare questo programma?", "Argomenti"),
        "de" => ("Dieses Programm starten?", "Argumente"),
        "es" => ("¿Iniciar este programa?", "Argumentos"),
        "fr" => ("Lancer ce programme ?", "Arguments"),
        "pt" => ("Iniciar este programa?", "Argumentos"),
        "pl" => ("Uruchomić ten program?", "Argumenty"),
        "ru" => ("Запустить эту программу?", "Аргументы"),
        "el" => ("Εκκίνηση αυτού του προγράμματος;", "Ορίσματα"),
        "ja" => ("このプログラムを起動しますか？", "引数"),
        "ko" => ("이 프로그램을 실행할까요?", "인수"),
        "zh" => ("启动此程序？", "参数"),
        _ => ("Launch this program?", "Arguments"),
    }
}

/// Per aprire un percorso nel file manager: deve essere assoluto, senza `..`
/// ed esistere. Chi chiama non deve mai "aprire" un file (Esplora risorse lo
/// eseguirebbe): un file si mostra selezionato nella sua cartella.
pub fn ensure_open_allowed(path: &Path) -> Result<(), String> {
    require_absolute_plain(path)?;
    if !path.is_file() && !path.is_dir() {
        return Err(format!("Percorso inesistente o non leggibile: {}", path.display()));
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
    if !has_game_file_near(path) {
        return Err(format!("Nessun .exe o .wad: non sembra la cartella di un gioco: {}", path.display()));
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
        if let Some(p) = mapped_drive_path(path, &s) {
            return Ok(p);
        }
        return Err(format!("Percorso UNC rifiutato: {}", path.display()));
    }
    if s.starts_with(r"\\") {
        return Err(format!("Percorso UNC rifiutato: {}", path.display()));
    }
    Ok(c)
}

/// Su un'unità di rete mappata (`Z:` -> NAS) `canonicalize` restituisce
/// `\\?\UNC\nas\giochi\...` anche per percorsi normali: senza questo, i giochi
/// su un NAS non si avviavano né si patchavano. Si accetta solo se il percorso
/// reale resta nella condivisione su cui è mappata la stessa lettera, e lo si
/// riscrive con la lettera.
fn mapped_drive_path(path: &Path, canonical: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use std::path::Prefix;
        let letter = match path.components().next() {
            Some(Component::Prefix(p)) => match p.kind() {
                Prefix::Disk(l) => l as char,
                _ => return None,
            },
            _ => return None,
        };
        let share = std::fs::canonicalize(format!(r"{}:\", letter)).ok()?;
        remap_to_drive(letter, &share.to_string_lossy(), canonical)
    }
    #[cfg(not(windows))]
    {
        let _ = (path, canonical);
        None
    }
}

/// `share` è la condivisione su cui è mappata `letter` (`\\?\UNC\nas\giochi`),
/// `canonical` il percorso risolto. Restituisce `Z:\resto` oppure `None`.
fn remap_to_drive(letter: char, share: &str, canonical: &str) -> Option<PathBuf> {
    let share = share.strip_prefix(r"\\?\UNC\")?.trim_end_matches('\\');
    let mut parts = share.split('\\');
    let server = parts.next()?.to_lowercase();
    let share_name = parts.next()?;
    // Una lettera mappata sulla macchina stessa (`\\localhost\c$`) porterebbe
    // `Z:\Windows` dentro C:\Windows senza che il confronto lo veda. Il nome
    // dell'host non basta (IP di rete, FQDN, alias): le condivisioni
    // amministrative `c$`/`admin$`, che sono la via verso il disco di sistema,
    // si rifiutano qualunque sia l'host.
    let computer = std::env::var("COMPUTERNAME").unwrap_or_default().to_lowercase();
    if share_name.ends_with('$')
        || server.is_empty()
        || server == "localhost"
        || server == "."
        || server.starts_with("127.")
        || server.ends_with(".ipv6-literal.net")
        || server == computer
    {
        return None;
    }
    let tail = canonical.strip_prefix(r"\\?\UNC\")?;
    if !tail.get(..share.len())?.eq_ignore_ascii_case(share) {
        return None;
    }
    let rest = &tail[share.len()..];
    if !rest.is_empty() && !rest.starts_with('\\') {
        return None;
    }
    Some(PathBuf::from(format!(r"{}:\{}", letter, rest.trim_start_matches('\\'))))
}

fn is_game_file(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map_or(false, |e| e.eq_ignore_ascii_case("exe") || e.eq_ignore_ascii_case("wad"))
}

fn has_game_file_near(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && is_game_file(&p) {
            return true;
        }
        if p.is_dir() {
            subdirs.push(p);
        }
    }
    subdirs.iter().any(|d| {
        std::fs::read_dir(d)
            .map(|es| es.flatten().any(|e| e.path().is_file() && is_game_file(&e.path())))
            .unwrap_or(false)
    })
}

/// Il checkpoint delle traduzioni Danganronpa dentro la cartella del gioco:
/// `<gioco>/GameStringer_Translation/translations.json`. Se la cartella o il
/// file esistono già, devono restare davvero dentro il gioco (niente junction
/// verso Documenti o altrove).
pub fn game_translation_paths(game: &Path) -> Result<(PathBuf, PathBuf), String> {
    ensure_game_folder(game)?;
    let root = canonical_plain(game)?;
    let dir = game.join("GameStringer_Translation");
    let file = dir.join("translations.json");
    for p in [&dir, &file] {
        if p.exists() && !is_under(&canonical_plain(p)?, &root) {
            return Err(format!("Esce dalla cartella del gioco: {}", p.display()));
        }
    }
    Ok((dir, file))
}

/// Apre alla webview solo il checkpoint Danganronpa di un gioco: la cartella
/// `GameStringer_Translation` (per crearla) e il suo `translations.json`.
/// Mai la cartella del gioco, dove stanno eseguibili e DLL, né altri file.
#[tauri::command]
pub fn allow_game_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_fs::FsExt;
    let (dir, file) = game_translation_paths(Path::new(&path))?;
    let scope = app.fs_scope();
    scope
        .allow_file(&dir)
        .and_then(|_| scope.allow_file(&file))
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
        assert!(ensure_write_allowed(Path::new("C:/Games/Foo/data.win")).is_ok());
        assert!(ensure_write_allowed(Path::new(r"D:\Games\Foo\payload.ps1::$DATA")).is_err());
        assert!(ensure_write_allowed(Path::new(r"D:\Games\Foo\notes.txt:hidden.ps1")).is_err());
        let dot = format!(r"{}\.\System32\cmd.exe", std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into()));
        assert!(ensure_launch_allowed(Path::new(&dot)).is_err());
        assert!(ensure_write_allowed(Path::new(r"C:\Games\Foo\payload.ps1.")).is_err());
        assert!(ensure_write_allowed(Path::new(r"C:\Games\Foo\payload.ps1 ")).is_err());
        assert!(ensure_write_allowed(Path::new(r"C:\Games\Foo. \data.win")).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_short_names_and_junctions_into_protected_dirs() {
        let tmp = std::env::temp_dir().join(format!("gs_pg_j_{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let link = tmp.join("innocent");
        let win = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&link)
            .arg(&win)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if made {
            assert!(ensure_write_allowed(&link.join("System32").join("x.dll")).is_err());
            assert!(ensure_write_allowed(&link.join("new_dir").join("x.dll")).is_err());
            let _ = std::fs::remove_dir(&link);
        }

        // Una junction che punta nel vuoto non si risolve: si rifiuta, non si
        // salta il controllo.
        let dangling = tmp.join("dangling");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&dangling)
            .arg(tmp.join("does_not_exist"))
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if made {
            assert!(ensure_write_allowed(&dangling.join("x.dll")).is_err());
            let _ = std::fs::remove_dir(&dangling);
        }

        // Il checkpoint Danganronpa non deve uscire dal gioco via junction.
        let game = tmp.join("Game");
        let elsewhere = tmp.join("Elsewhere");
        std::fs::create_dir_all(&game).unwrap();
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::write(game.join("Game.exe"), b"").unwrap();
        assert!(game_translation_paths(&game).is_ok());
        let tr = game.join("GameStringer_Translation");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&tr)
            .arg(&elsewhere)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if made {
            assert!(game_translation_paths(&game).is_err());
            let _ = std::fs::remove_dir(&tr);
        }
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn mapped_drive_remaps_only_inside_its_share() {
        let nas = r"\\?\UNC\nas\giochi\";
        assert_eq!(
            remap_to_drive('Z', nas, r"\\?\UNC\nas\giochi\Foo\Foo.exe"),
            Some(PathBuf::from(r"Z:\Foo\Foo.exe"))
        );
        assert_eq!(remap_to_drive('Z', nas, r"\\?\UNC\NAS\Giochi"), Some(PathBuf::from(r"Z:\")));
        // Fuori dalla condivisione (link verso un'altra) o nome che la prolunga.
        assert_eq!(remap_to_drive('Z', nas, r"\\?\UNC\nas\altro\x.exe"), None);
        assert_eq!(remap_to_drive('Z', nas, r"\\?\UNC\nas\giochi2\x.exe"), None);
        // La macchina stessa: Z:\Windows sarebbe C:\Windows.
        assert_eq!(remap_to_drive('Z', r"\\?\UNC\localhost\c$", r"\\?\UNC\localhost\c$\Windows"), None);
        assert_eq!(remap_to_drive('Z', r"\\?\UNC\127.0.0.1\c$", r"\\?\UNC\127.0.0.1\c$\Windows"), None);
        // Condivisione amministrativa con un nome di host che non si riconosce.
        assert_eq!(remap_to_drive('Z', r"\\?\UNC\192.168.1.5\c$", r"\\?\UNC\192.168.1.5\c$\Windows"), None);
        assert_eq!(remap_to_drive('Z', r"\\?\UNC\pc.lan\ADMIN$", r"\\?\UNC\pc.lan\ADMIN$\System32"), None);
        // Una lettera che non è una condivisione di rete (volume montato).
        assert_eq!(remap_to_drive('Z', r"\\?\Volume{0000}\", r"\\?\Volume{0000}\x.exe"), None);
    }

    #[test]
    fn plain_file_names_only() {
        assert!(ensure_plain_file_name("blog.json").is_ok());
        assert!(ensure_plain_file_name("../x.json").is_err());
        assert!(ensure_plain_file_name("sub/x.json").is_err());
        assert!(ensure_plain_file_name("").is_err());
        #[cfg(windows)]
        {
            assert!(ensure_plain_file_name(r"C:\Users\x\.ssh\id_rsa").is_err());
            assert!(ensure_plain_file_name(r"..\x.json").is_err());
            assert!(ensure_plain_file_name("x.json:ads").is_err());
        }
        #[cfg(not(windows))]
        assert!(ensure_plain_file_name("/etc/passwd").is_err());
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
        assert!(ensure_write_allowed(Path::new(r"C:\Games\Foo\BepInEx\plugins\XUnity.dll")).is_ok());
        assert!(ensure_write_allowed(Path::new(r"C:\Games\Foo\www\js\plugins.js")).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn launch_only_exe_outside_system() {
        assert!(ensure_launch_allowed(Path::new(r"C:\Games\Foo\Foo.exe")).is_ok());
        assert!(ensure_launch_allowed(Path::new(r"D:\Games\Foo\run.bat")).is_err());
        let win = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        assert!(ensure_launch_allowed(&Path::new(&win).join(r"System32\cmd.exe")).is_err());
    }

    #[test]
    fn launch_prompt_covers_every_app_language() {
        // Una lingua aggiunta all'app senza la sua riga qui cadrebbe
        // sull'inglese senza che nessuno se ne accorga.
        let locales = Path::new(env!("CARGO_MANIFEST_DIR")).join("../lib/i18n/locales");
        let english = launch_prompt(None);
        let mut seen = 0;
        for entry in std::fs::read_dir(&locales).expect("lib/i18n/locales") {
            let name = entry.unwrap().file_name().to_string_lossy().to_string();
            let Some(code) = name.strip_suffix(".json") else { continue };
            seen += 1;
            if code != "en" {
                assert_ne!(launch_prompt(Some(code)), english, "manca la conferma di avvio per {}", code);
            }
        }
        assert!(seen >= 12, "trovate solo {} lingue in {}", seen, locales.display());
        assert_eq!(launch_prompt(Some("xx")), english);
    }
}
