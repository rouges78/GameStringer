//! Cosa un patcher di testo non deve mai scrivere nella cartella del gioco.
//!
//! Su Gabriel Knight 2 (13/12/2026) il percorso generico ha tradotto
//! `RESOURCE.CFG` e `SierraLauncher.ini`: `mouseDrv = NESSUNO`, e nel comando
//! di avvio `-c exit` è diventato `-c uscita`. Il gioco non sarebbe partito.
//! La prima correzione (b6714ebb) toglieva `.ini`/`.cfg` solo dalla scansione
//! per i motori sconosciuti; qui la regola vale per la scrittura, qualunque
//! sia il motore e qualunque file sia arrivato fin lì.

use std::path::Path;

/// Estensioni di configurazione, script di avvio e binari: mai testo da tradurre.
const DENIED_EXTENSIONS: &[&str] = &[
    "ini", "cfg", "conf", "config", "inf", "reg", "bat", "cmd", "ps1", "sh", "vbs",
    "exe", "dll", "so", "dylib", "sys",
];

/// File con nomi noti che le piattaforme leggono all'avvio.
const DENIED_NAMES: &[&str] = &["steam_appid.txt", "steam_api.ini", "dosbox.conf", "boot.config"];

/// `Err(motivo)` se il file non va scritto da un patcher di testo.
pub fn check_text_target(path: &Path) -> Result<(), &'static str> {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_lowercase();
    if DENIED_NAMES.contains(&name.as_str()) {
        return Err("file letto dalla piattaforma all'avvio");
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if DENIED_EXTENSIONS.contains(&ext.as_str()) {
        return Err("configurazione, script o binario");
    }
    Ok(())
}

/// Binari: scriverci dentro del testo li distrugge, chiunque lo chieda.
const BINARY_EXTENSIONS: &[&str] = &["exe", "dll", "so", "dylib", "sys"];

/// `Err(motivo)` se un comando che scrive testo (es. `write_text_file`) punta a
/// un eseguibile o a una libreria. Più largo di `check_text_target`: `.ini` e
/// `.cfg` qui passano, perché le pagine manuali possono volerli tradurre.
pub fn check_not_binary(path: &Path) -> Result<(), String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if BINARY_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Scrittura di testo in un binario rifiutata: {}", path.display()));
    }
    Ok(())
}

/// Un pezzo di nome di file che arriva dalla UI (codice lingua, cultura):
/// solo lettere, cifre, `-` e `_`. Niente separatori né `..`, così non può
/// spostare la scrittura fuori dalla cartella prevista.
pub fn check_name_part(s: &str) -> Result<(), String> {
    if s.is_empty() || s.len() > 32 || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("Nome non valido per un file: {s:?}"));
    }
    Ok(())
}

/// `true` se la stringa sorgente ha l'aria di una chiave, un comando o un
/// percorso: sostituirla romperebbe il file invece di tradurre un testo.
pub fn looks_like_code(source: &str) -> bool {
    let s = source.trim();
    if s.is_empty() {
        return true;
    }
    let is_ident = |k: &str| !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || "_.-[]".contains(c));
    // `chiave = valore` con chiave da identificatore.
    if let Some((key, _)) = s.split_once('=') {
        if is_ident(key.trim()) {
            return true;
        }
    }
    // `chiave:valore` attaccato (`Score: 10` invece è testo).
    if let Some((key, value)) = s.split_once(':') {
        if is_ident(key) && !value.is_empty() && !value.starts_with(' ') {
            return true;
        }
    }
    // Opzioni da riga di comando: `-c exit`, `--fullscreen`, `/NOSOUND`.
    if s.split_whitespace().any(|w| {
        (w.starts_with('-') && w.trim_start_matches('-').chars().next().is_some_and(|c| c.is_ascii_alphabetic()))
            || (w.starts_with('/') && w.len() > 1 && w[1..].chars().all(|c| c.is_ascii_uppercase()))
    }) {
        return true;
    }
    // Percorsi e nomi di file: `data\\gk2.exe`, `fonts/main.ttf`.
    if s.contains('\\') || (s.contains('/') && !s.contains(' ')) {
        return true;
    }
    let last = s.rsplit('.').next().unwrap_or("");
    if s.contains('.') && !s.contains(' ') && (2..=4).contains(&last.len()) && last.chars().all(|c| c.is_ascii_alphanumeric()) {
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn name_parts_stay_inside_the_folder() {
        for ok in ["it", "pt-BR", "zh-Hans", "italian", "es_419"] {
            assert!(check_name_part(ok).is_ok(), "{ok}");
        }
        for bad in ["", "../it", "it/x", "it\\x", "C:", "it.pak", "a b"] {
            assert!(check_name_part(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn text_writers_never_hit_binaries() {
        for p in ["C:/G/game.exe", "C:/G/UnityPlayer.DLL", "C:/G/lib.so", "C:/G/x.dylib", "C:/G/drv.sys"] {
            assert!(check_not_binary(&PathBuf::from(p)).is_err(), "{p}");
        }
        for p in ["C:/G/lang/it.json", "C:/G/settings.ini", "C:/G/RESOURCE.CFG", "C:/G/game_messages.csv"] {
            assert!(check_not_binary(&PathBuf::from(p)).is_ok(), "{p}");
        }
    }

    #[test]
    fn refuses_config_scripts_and_binaries() {
        for p in ["GK2/RESOURCE.CFG", "SierraLauncher.ini", "dosbox-0.74.conf", "run.bat", "game.exe", "x/steam_appid.txt"] {
            assert!(check_text_target(&PathBuf::from(p)).is_err(), "{p}");
        }
        for p in ["lang/lang_en.json", "text/dialogue.csv", "INSTALL.TXT", "story.rpy"] {
            assert!(check_text_target(&PathBuf::from(p)).is_ok(), "{p}");
        }
    }

    #[test]
    fn spots_the_gabriel_knight_2_strings() {
        for s in ["mouseDrv = NONE", "minMemory=4096", "-c exit", "--fullscreen", "/NOSOUND", "data\\gk2.exe", "fonts/main.ttf", "RESOURCE.MAP", "audio:off"] {
            assert!(looks_like_code(s), "{s}");
        }
    }

    #[test]
    fn lets_real_text_through() {
        for s in ["Go to the dinner", "Press any key to continue.", "Load game", "Score: 10", "It's 3:00 a.m. - wake up!", "Kris, if you do not wake up, we will be late for school!"] {
            assert!(!looks_like_code(s), "{s}");
        }
    }
}
