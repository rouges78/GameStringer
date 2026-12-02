use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use rand::RngExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use once_cell::sync::Lazy;
use super::process_util::no_window_command;

// ============================================================================
// SECURE KEY STORAGE — AES-256-GCM encrypted API key storage
// ============================================================================

/// In-memory cache of decrypted keys (cleared on app exit)
static KEY_CACHE: Lazy<Mutex<HashMap<String, String>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Encrypted key entry stored on disk
#[derive(Serialize, Deserialize)]
struct EncryptedEntry {
    nonce: Vec<u8>,
    ciphertext: Vec<u8>,
    /// true = `ciphertext` is a Windows DPAPI blob (no nonce).
    /// false = legacy AES-256-GCM with the machine-derived key below.
    #[serde(default)]
    dpapi: bool,
}

/// Storage file format
#[derive(Serialize, Deserialize, Default)]
struct SecureKeyStore {
    version: u32,
    keys: HashMap<String, EncryptedEntry>,
}

/// Derive a 256-bit encryption key from machine-specific data.
/// Uses a combination of the app identifier and machine ID for key derivation.
fn derive_encryption_key() -> [u8; 32] {
    let mut hasher = Sha256::new();

    // Use app-specific salt
    hasher.update(b"GameStringer-SecureKeyStore-v1");

    // Add machine-specific entropy
    #[cfg(windows)]
    {
        // Use machine GUID from registry (unique per Windows installation)
        // no_window_command evita il flash della console
        if let Ok(output) = no_window_command("reg")
            .args(["query", r"HKLM\SOFTWARE\Microsoft\Cryptography", "/v", "MachineGuid"])
            .output()
        {
            hasher.update(&output.stdout);
        }
    }

    #[cfg(not(windows))]
    {
        // Use /etc/machine-id on Linux
        if let Ok(id) = fs::read_to_string("/etc/machine-id") {
            hasher.update(id.as_bytes());
        }
    }

    // Add username for per-user isolation
    if let Ok(user) = std::env::var("USERNAME").or_else(|_| std::env::var("USER")) {
        hasher.update(user.as_bytes());
    }

    hasher.finalize().into()
}

/// Get the path to the secure storage file
fn get_storage_path() -> PathBuf {
    #[cfg(windows)]
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".to_string());
    #[cfg(not(windows))]
    let base = std::env::var("XDG_DATA_HOME")
        .or_else(|_| std::env::var("HOME").map(|h| format!("{}/.local/share", h)))
        .unwrap_or_else(|_| ".".to_string());

    PathBuf::from(base)
        .join("GameStringer")
        .join("secure_keys.enc")
}

/// Load the encrypted store from disk
fn load_store() -> SecureKeyStore {
    let path = get_storage_path();
    if let Ok(data) = fs::read(&path) {
        if let Ok(mut store) = serde_json::from_slice::<SecureKeyStore>(&data) {
            migrate_legacy_entries(&mut store);
            return store;
        }
    }
    SecureKeyStore { version: 1, keys: HashMap::new() }
}

/// Windows: re-seal entries written with the old machine-derived key into DPAPI.
/// The old key is SHA256(constant + MachineGuid + USERNAME): any program can
/// rebuild it, so it hid nothing. An entry that does not decrypt is left as it
/// is (it may come from a moment when `reg` failed) and is retried next load.
#[cfg(windows)]
fn migrate_legacy_entries(store: &mut SecureKeyStore) {
    if reseal_legacy_entries(store) > 0 {
        if let Err(e) = save_store(store) {
            log::warn!("[SECURE_STORAGE] DPAPI migration not saved: {}", e);
        }
    }
}

/// In-memory half of the migration; returns how many entries moved to DPAPI.
#[cfg(windows)]
fn reseal_legacy_entries(store: &mut SecureKeyStore) -> usize {
    if store.keys.values().all(|e| e.dpapi) {
        return 0;
    }
    let legacy_key = derive_encryption_key();
    let mut migrated = 0;
    for entry in store.keys.values_mut().filter(|e| !e.dpapi) {
        let Ok(plain) = decrypt_value(&legacy_key, entry) else { continue };
        if let Ok(sealed) = seal_value(&plain) {
            *entry = sealed;
            migrated += 1;
        }
    }
    migrated
}

#[cfg(not(windows))]
fn migrate_legacy_entries(_store: &mut SecureKeyStore) {}

/// Save the encrypted store to disk
fn save_store(store: &SecureKeyStore) -> Result<(), String> {
    let path = get_storage_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create directory: {}", e))?;
    }
    let data = serde_json::to_vec(store).map_err(|e| format!("Serialization error: {}", e))?;
    fs::write(&path, data).map_err(|e| format!("Failed to write secure storage: {}", e))?;
    Ok(())
}

/// Encrypt a value using AES-256-GCM (legacy scheme, still used outside Windows)
#[cfg_attr(windows, allow(dead_code))]
fn encrypt_value(key: &[u8; 32], plaintext: &str) -> Result<EncryptedEntry, String> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| format!("Cipher init error: {}", e))?;

    // Generate random nonce (96 bits)
    let mut nonce_bytes = [0u8; 12];
    rand::rng().fill(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher.encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| format!("Encryption error: {}", e))?;

    Ok(EncryptedEntry {
        nonce: nonce_bytes.to_vec(),
        ciphertext,
        dpapi: false,
    })
}

/// Decrypt a value using AES-256-GCM
fn decrypt_value(key: &[u8; 32], entry: &EncryptedEntry) -> Result<String, String> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| format!("Cipher init error: {}", e))?;

    if entry.nonce.len() != 12 {
        return Err("Invalid nonce length".to_string());
    }
    let nonce = Nonce::from_slice(&entry.nonce);

    let plaintext = cipher.decrypt(nonce, entry.ciphertext.as_ref())
        .map_err(|_| "Decryption failed (wrong key or corrupted data)".to_string())?;

    String::from_utf8(plaintext).map_err(|e| format!("UTF-8 decode error: {}", e))
}

/// Entropy mixed into every DPAPI call, so a blob from this store cannot be
/// opened by a generic DPAPI call that does not know it.
#[cfg(windows)]
const DPAPI_ENTROPY: &[u8] = b"GameStringer-SecureKeyStore-v2";

/// Windows DPAPI (CryptProtectData / CryptUnprotectData), bound to the
/// current Windows user: the blob cannot be opened by another user or
/// on another machine.
#[cfg(windows)]
fn dpapi(data: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use winapi::um::dpapi::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN};
    use winapi::um::winbase::LocalFree;
    use winapi::um::wincrypt::DATA_BLOB;

    let mut input = DATA_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut entropy = DATA_BLOB {
        cbData: DPAPI_ENTROPY.len() as u32,
        pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
    };
    let mut output = DATA_BLOB { cbData: 0, pbData: std::ptr::null_mut() };

    // SAFETY: input and entropy point to live slices for the whole call; DPAPI
    // only reads them. On success it allocates output with LocalAlloc, which we
    // copy and release with LocalFree.
    let ok = unsafe {
        if protect {
            CryptProtectData(
                &mut input, std::ptr::null(), &mut entropy,
                std::ptr::null_mut(), std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut output,
            )
        } else {
            CryptUnprotectData(
                &mut input, std::ptr::null_mut(), &mut entropy,
                std::ptr::null_mut(), std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut output,
            )
        }
    };
    if ok == 0 {
        return Err(format!("DPAPI failed: {}", std::io::Error::last_os_error()));
    }
    let result = unsafe {
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        bytes
    };
    Ok(result)
}

/// Protect bytes for the current OS user. Windows only (DPAPI); elsewhere it
/// fails, so callers never fall back to a key stored next to the data.
pub(crate) fn protect_for_user(data: &[u8]) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        dpapi(data, true)
    }
    #[cfg(not(windows))]
    {
        let _ = data;
        Err("OS-level protection is only available on Windows".to_string())
    }
}

/// Seal a value for the store: DPAPI on Windows, legacy AES elsewhere.
fn seal_value(plaintext: &str) -> Result<EncryptedEntry, String> {
    #[cfg(windows)]
    {
        Ok(EncryptedEntry {
            nonce: Vec::new(),
            ciphertext: dpapi(plaintext.as_bytes(), true)?,
            dpapi: true,
        })
    }
    #[cfg(not(windows))]
    {
        encrypt_value(&derive_encryption_key(), plaintext)
    }
}

/// Open a stored value, whichever scheme wrote it.
fn open_value(entry: &EncryptedEntry) -> Result<String, String> {
    if entry.dpapi {
        #[cfg(windows)]
        {
            let plain = dpapi(&entry.ciphertext, false)?;
            return String::from_utf8(plain).map_err(|e| format!("UTF-8 decode error: {}", e));
        }
        #[cfg(not(windows))]
        {
            return Err("DPAPI entry cannot be opened on this OS".to_string());
        }
    }
    decrypt_value(&derive_encryption_key(), entry)
}

// ── Tauri Commands ─────────────────────────────────────────

/// Store an API key securely (encrypted on disk)
#[tauri::command]
pub fn set_secure_key(name: String, value: String) -> Result<(), String> {
    // Validate key name (only allow known key patterns)
    if name.is_empty() || name.len() > 100 {
        return Err("Invalid key name".to_string());
    }

    let mut store = load_store();

    if value.is_empty() {
        // Remove key
        store.keys.remove(&name);
        KEY_CACHE.lock().unwrap().remove(&name);
    } else {
        // Encrypt and store
        let entry = seal_value(&value)?;
        store.keys.insert(name.clone(), entry);
        KEY_CACHE.lock().unwrap().insert(name, value);
    }

    save_store(&store)?;
    Ok(())
}

/// Retrieve a securely stored API key
#[tauri::command]
pub fn get_secure_key(name: String) -> Result<Option<String>, String> {
    // Check in-memory cache first
    if let Some(cached) = KEY_CACHE.lock().unwrap().get(&name) {
        return Ok(Some(cached.clone()));
    }

    let store = load_store();

    match store.keys.get(&name) {
        Some(entry) => {
            let value = open_value(entry)?;
            // Cache the decrypted value
            KEY_CACHE.lock().unwrap().insert(name, value.clone());
            Ok(Some(value))
        }
        None => Ok(None),
    }
}

/// Check if a secure key exists without decrypting it
#[tauri::command]
pub fn has_secure_key(name: String) -> bool {
    if KEY_CACHE.lock().unwrap().contains_key(&name) {
        return true;
    }
    let store = load_store();
    store.keys.contains_key(&name)
}

/// List all stored key names (not values)
#[tauri::command]
pub fn list_secure_keys() -> Vec<String> {
    let store = load_store();
    store.keys.keys().cloned().collect()
}

/// Remove a secure key
#[tauri::command]
pub fn remove_secure_key(name: String) -> Result<(), String> {
    let mut store = load_store();
    store.keys.remove(&name);
    KEY_CACHE.lock().unwrap().remove(&name);
    save_store(&store)?;
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip() {
        let sealed = seal_value("sk-test-123").unwrap();
        assert!(sealed.dpapi);
        assert!(sealed.nonce.is_empty());
        assert_ne!(sealed.ciphertext, b"sk-test-123".to_vec());
        assert_eq!(open_value(&sealed).unwrap(), "sk-test-123");
    }

    #[test]
    fn legacy_entry_migrates_to_dpapi() {
        let legacy = encrypt_value(&derive_encryption_key(), "old-key").unwrap();
        assert!(!legacy.dpapi);
        let mut store = SecureKeyStore { version: 1, keys: HashMap::new() };
        store.keys.insert("k".into(), legacy);
        // Solo la parte in memoria: il file reale dell'utente non si tocca.
        assert_eq!(reseal_legacy_entries(&mut store), 1);
        assert_eq!(reseal_legacy_entries(&mut store), 0);
        let entry = &store.keys["k"];
        assert!(entry.dpapi);
        assert_eq!(open_value(entry).unwrap(), "old-key");
    }

    #[test]
    fn old_file_without_dpapi_field_still_parses() {
        let json = br#"{"version":1,"keys":{"k":{"nonce":[1,2,3,4,5,6,7,8,9,10,11,12],"ciphertext":[0]}}}"#;
        let store: SecureKeyStore = serde_json::from_slice(json).unwrap();
        assert!(!store.keys["k"].dpapi);
    }
}
