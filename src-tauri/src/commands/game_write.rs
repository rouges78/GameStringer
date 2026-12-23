//! L'unico modo di scrivere un file del gioco: mai sopra il file vivo.
//!
//! Il 03/08/2026 un arresto a metà scrittura ha troncato un archivio Visionaire.
//! Stesso rischio sul backup: una `fs::copy` interrotta, protetta solo da
//! `if !backup.exists()`, resterebbe per sempre come «originale».
//! Qui si scrive su un temporaneo accanto al file (stesso volume), si forza su
//! disco e solo alla fine si rinomina: o il file vecchio o quello nuovo.

use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

fn tmp_path(file: &Path) -> PathBuf {
    let mut name = file.as_os_str().to_os_string();
    name.push(".gs_tmp");
    PathBuf::from(name)
}

fn digest(file: &Path) -> io::Result<(u64, Vec<u8>)> {
    let mut hasher = Sha256::new();
    let len = io::copy(&mut File::open(file)?, &mut hasher)?;
    Ok((len, hasher.finalize().to_vec()))
}

/// Sostituisce `file` con ciò che `write` produce. Se qualcosa va storto il
/// file resta com'era e il temporaneo sparisce.
pub fn replace_with(file: &Path, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let tmp = tmp_path(file);
    let result = File::create(&tmp)
        .and_then(|mut f| {
            write(&mut f)?;
            f.sync_all()
        })
        .and_then(|()| fs::rename(&tmp, file));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// `replace_with` per un contenuto già in memoria.
pub fn replace(file: &Path, data: impl AsRef<[u8]>) -> io::Result<()> {
    replace_with(file, |f| f.write_all(data.as_ref()))
}

/// `replace` per i file di testo: rifiuta configurazioni, script e binari.
pub fn replace_text(file: &Path, data: impl AsRef<[u8]>) -> io::Result<()> {
    crate::commands::write_guard::check_text_target(file)
        .map_err(|why| io::Error::new(io::ErrorKind::PermissionDenied, why))?;
    replace(file, data)
}

/// Copia `src` sopra `dst` passando dal temporaneo, e rinomina solo se la copia
/// ha la stessa dimensione e lo stesso hash. Serve anche ai ripristini.
pub fn copy_verified(src: &Path, dst: &Path) -> io::Result<()> {
    let tmp = tmp_path(dst);
    let result = (|| {
        fs::copy(src, &tmp)?;
        if digest(src)? != digest(&tmp)? {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "la copia non corrisponde all'originale"));
        }
        File::options().write(true).open(&tmp)?.sync_all()?;
        fs::rename(&tmp, dst)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Il backup si fa una volta sola: ripatchare non deve salvarci sopra una
/// versione già modificata. `true` se è stato creato adesso.
pub fn backup_once(file: &Path, backup: &Path) -> io::Result<bool> {
    if backup.exists() {
        return Ok(false);
    }
    copy_verified(file, backup)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn una_scrittura_interrotta_lascia_originale_e_backup() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("data.win");
        let backup = dir.path().join("data.win.bak");
        fs::write(&file, b"originale").unwrap();
        assert!(backup_once(&file, &backup).unwrap());

        let err = replace_with(&file, |f| {
            f.write_all(b"meta'")?;
            Err(io::Error::new(io::ErrorKind::Other, "arresto"))
        });

        assert!(err.is_err());
        assert_eq!(fs::read(&file).unwrap(), b"originale");
        assert_eq!(fs::read(&backup).unwrap(), b"originale");
        assert!(!tmp_path(&file).exists());
    }

    #[test]
    fn il_backup_non_si_riscrive_e_ignora_un_temporaneo_rimasto() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.json");
        let backup = dir.path().join("a.json.bak");
        fs::write(&file, b"originale").unwrap();
        // Copia interrotta di un giro precedente: non deve valere come backup.
        fs::write(tmp_path(&backup), b"ori").unwrap();

        assert!(backup_once(&file, &backup).unwrap());
        replace_text(&file, "tradotto").unwrap();
        assert!(!backup_once(&file, &backup).unwrap());

        assert_eq!(fs::read(&file).unwrap(), b"tradotto");
        assert_eq!(fs::read(&backup).unwrap(), b"originale");
        copy_verified(&backup, &file).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"originale");
    }

    #[test]
    fn il_testo_non_finisce_in_configurazioni_o_binari() {
        let dir = tempfile::tempdir().unwrap();
        let ini = dir.path().join("game.ini");
        fs::write(&ini, b"mouseDrv=NONE").unwrap();

        assert!(replace_text(&ini, "mouseDrv=NESSUNO").is_err());
        assert_eq!(fs::read(&ini).unwrap(), b"mouseDrv=NONE");
    }
}
