//! Account "collegato" per gli store senza un login vero: GOG, EA/Origin,
//! Rockstar, Ubisoft e Battle.net.
//!
//! Per questi store il login era simulato (bastava una `@` nell'email e sei
//! caratteri di password) e la libreria si legge comunque dal disco. La
//! password quindi non serviva a niente, ma veniva salvata con una chiave
//! ricostruibile da chiunque. Ora su disco restano solo email e nome utente,
//! che servono a mostrare l'account come collegato.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

/// Quello che resta salvato di un account collegato.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct StoreAccount {
    pub email: Option<String>,
    pub username: Option<String>,
    pub saved_at: String,
}

/// Formato scritto dalle versioni precedenti, con la password cifrata.
#[derive(Deserialize)]
struct LegacyCredentials {
    email_encrypted: String,
    password_encrypted: String,
    username: Option<String>,
    saved_at: String,
    nonce: String,
}

/// Decifratura del formato vecchio: (email, password) da (email, password, nonce).
pub type LegacyDecrypt = fn(&str, &str, &str) -> Result<(String, String), String>;

pub fn save(path: &Path, account: &StoreAccount) -> Result<(), String> {
    let json = serde_json::to_string_pretty(account)
        .map_err(|e| format!("Errore serializzazione: {}", e))?;
    fs::write(path, json).map_err(|e| format!("Errore scrittura file: {}", e))
}

/// Legge l'account salvato. Un file nel formato vecchio viene riscritto senza
/// password: se l'email non si decifra più, resta solo il nome utente.
pub fn load(path: &Path, legacy_decrypt: LegacyDecrypt) -> Result<Option<StoreAccount>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let data = fs::read_to_string(path).map_err(|e| format!("Errore lettura file: {}", e))?;

    if let Ok(legacy) = serde_json::from_str::<LegacyCredentials>(&data) {
        let email = legacy_decrypt(&legacy.email_encrypted, &legacy.password_encrypted, &legacy.nonce)
            .ok()
            .map(|(email, _password)| email);
        let account = StoreAccount { email, username: legacy.username, saved_at: legacy.saved_at };
        save(path, &account)?;
        return Ok(Some(account));
    }

    serde_json::from_str::<StoreAccount>(&data)
        .map(Some)
        .map_err(|e| format!("Errore parsing JSON: {}", e))
}

/// Risposta per il frontend: mai una password.
pub fn to_json(account: &StoreAccount) -> serde_json::Value {
    serde_json::json!({
        "email": account.email,
        "username": account.username,
        "saved_at": account.saved_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_decrypt(email: &str, _password: &str, nonce: &str) -> Result<(String, String), String> {
        if nonce == "ok" {
            Ok((format!("dec-{}", email), "secret".to_string()))
        } else {
            Err("decryption failed".to_string())
        }
    }

    fn temp_file(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("gs-store-account-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    #[test]
    fn legacy_file_is_rewritten_without_password() {
        let path = temp_file("legacy.json");
        fs::write(&path, r#"{"email_encrypted":"e","password_encrypted":"p","username":"bob","saved_at":"t","nonce":"ok"}"#).unwrap();

        let account = load(&path, fake_decrypt).unwrap().unwrap();
        assert_eq!(account.email.as_deref(), Some("dec-e"));
        assert_eq!(account.username.as_deref(), Some("bob"));

        let on_disk = fs::read_to_string(&path).unwrap();
        assert!(!on_disk.contains("password"), "password left on disk: {}", on_disk);
        // Seconda lettura: formato nuovo, stesso risultato.
        assert_eq!(load(&path, fake_decrypt).unwrap().unwrap(), account);
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn undecryptable_legacy_file_keeps_username_only() {
        let path = temp_file("broken.json");
        fs::write(&path, r#"{"email_encrypted":"e","password_encrypted":"p","username":"bob","saved_at":"t","nonce":"bad"}"#).unwrap();

        let account = load(&path, fake_decrypt).unwrap().unwrap();
        assert_eq!(account.email, None);
        assert_eq!(account.username.as_deref(), Some("bob"));
        assert!(!fs::read_to_string(&path).unwrap().contains("password"));
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn missing_file_is_none_and_json_has_no_password() {
        assert_eq!(load(&temp_file("missing.json"), fake_decrypt).unwrap(), None);
        let json = to_json(&StoreAccount { email: Some("a@b.c".into()), username: None, saved_at: "t".into() });
        assert!(json.get("password").is_none());
    }
}
