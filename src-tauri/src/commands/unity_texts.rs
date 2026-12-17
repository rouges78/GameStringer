//! I testi di un gioco Unity letti dai suoi file, per tradurli prima di giocare.
//!
//! XUnity traduce solo quello che vede a schermo: i testi arrivano all'AI di
//! String it solo dopo che qualcuno ha giocato fin lì. Molti giochi però
//! tengono dialoghi e descrizioni dentro gli script delle scene e dei pacchetti
//! (su The Séance of Blake Manor: `resources.assets` e i bundle Addressables in
//! `StreamingAssets/aa`). Qui si raccolgono quelle stringhe; String it le
//! traduce e le scrive nel file che XUnity legge per primo, così ogni testo
//! compare già tradotto la prima volta che si vede.
//!
//! Sola lettura. Trovare le stringhe è un'euristica (vedi `unity_strings`), ma
//! un falso positivo costa solo una traduzione in più: XUnity usa una voce solo
//! se a schermo compare esattamente quel testo.

use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use super::unity_fs::{is_unity_fs, Bundle, ReadAt};
use super::unity_loc_tables::data_dir;
use super::unity_serialized::{is_serialized_file, list_objects};
use super::unity_strings::find_strings;

/// MonoBehaviour: gli script del gioco, dove stanno i testi incorporati.
const CLASS_ID_MONO_BEHAVIOUR: i32 = 114;

/// Le stringhe degli script di un SerializedFile, in ordine.
fn serialized_strings(data: &[u8], out: &mut Vec<String>) {
    let Ok(objects) = list_objects(data) else { return };
    for obj in objects.iter().filter(|o| o.class_id == CLASS_ID_MONO_BEHAVIOUR) {
        out.extend(find_strings(&data[obj.start..obj.start + obj.size]).into_iter().map(|s| s.text));
    }
}

fn bundle_strings(path: &Path, out: &mut Vec<String>) {
    let Ok(mut bundle) = Bundle::open(path) else { return };
    for index in 0..bundle.nodes.len() {
        let node = &bundle.nodes[index];
        // .resS / .resource sono dati grezzi (texture, audio, video)
        if node.path.ends_with(".resS") || node.path.ends_with(".resource") || node.path.starts_with("GI/") {
            continue;
        }
        let size = node.size as usize;
        if let Ok(data) = bundle.node(index).read_at(0, size) {
            serialized_strings(&data, out);
        }
    }
}

fn head(path: &Path, n: usize) -> Vec<u8> {
    use std::io::Read;
    let mut buf = vec![0; n];
    let Ok(mut f) = std::fs::File::open(path) else { return Vec::new() };
    let read = f.read(&mut buf).unwrap_or(0);
    buf.truncate(read);
    buf
}

/// I file di un gioco da leggere: prima quelli sciolti in `*_Data` (scene,
/// `.assets`), poi i pacchetti UnityFS (`data.unity3d`, `StreamingAssets`).
fn game_files(data: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let mut loose = Vec::new();
    let mut bundles = Vec::new();
    let mut stack = vec![data.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();
        for path in paths {
            if path.is_dir() {
                // il codice e le librerie non hanno testi del gioco
                let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                if !matches!(name.as_str(), "Managed" | "Plugins" | "MonoBleedingEdge" | "il2cpp_data") {
                    stack.push(path);
                }
                continue;
            }
            let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if matches!(ext.as_str(), "ress" | "resource" | "dll" | "json" | "bank" | "png" | "txt" | "xml" | "hash" | "bin") {
                continue;
            }
            let bytes = head(&path, 64);
            if is_unity_fs(&bytes) {
                bundles.push(path);
            } else if is_serialized_file(&bytes) {
                loose.push(path);
            }
        }
    }
    (loose, bundles)
}

/// Tutte le stringhe degli script di un gioco Unity, senza doppioni, nell'ordine
/// in cui stanno nei file (che per i dialoghi è l'ordine delle battute).
pub fn script_strings(game_dir: &Path) -> Vec<String> {
    let Some(data) = data_dir(game_dir) else { return Vec::new() };
    let (loose, bundles) = game_files(&data);
    let mut all = Vec::new();
    for path in &loose {
        if let Ok(bytes) = std::fs::read(path) {
            serialized_strings(&bytes, &mut all);
        }
    }
    for path in &bundles {
        bundle_strings(path, &mut all);
    }
    let mut seen = HashSet::new();
    all.retain(|s| seen.insert(s.clone()));
    all
}

static MARKUP: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^<>]+>|\{[^{}]+\}").unwrap());
static WORD: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\p{L}]{2,}").unwrap());
/// Lua del Dialogue System e confronti: `Variable["x"] == false`.
static CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(Variable|Actor|Item|Quest|Dialog|Location)\[|==|~=|\w\(\)|;\s*$"#).unwrap());
/// Percorsi di asset e di conversazione: `Cast/Ivy Darroch/Opinion on…`.
static PATH: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[^\n]*\S/\S[^\n]*/[^\n]*$").unwrap());
static FILE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(mat|prefab|asset|png|fbx|anim|controller|wav|ogg|unity|cs|shader)\b").unwrap());
/// Titoli che l'editor dei dialoghi genera dalla battuta, troncati:
/// `Ward: "It's firmly locked."`, `The Stag (carmella): "They are not…"`.
static TITLE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?s)^[^:"\n]{1,40}: ".*"$"#).unwrap());
static CAMEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b[a-z]+[A-Z]\w*\b").unwrap());
static SENTENCE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[.!?,]").unwrap());

/// Una stringa degli script che un giocatore potrebbe leggere: almeno due
/// parole, e non codice, percorso, nome di file o titolo interno. Misurato su
/// Blake Manor (11/2026): delle 121.629 stringhe ne restano ~21.600, quasi
/// tutte battute e descrizioni. Le parole singole («Records», «Quit») restano
/// fuori: sono per lo più identificatori, e le etichette vere XUnity le cattura
/// dai menu.
pub fn looks_like_text(text: &str) -> bool {
    let visible = MARKUP.replace_all(text, "");
    let v = visible.trim();
    if WORD.find_iter(v).count() < 2 || !v.contains(char::is_whitespace) {
        return false;
    }
    !(CODE.is_match(v)
        || PATH.is_match(v)
        || FILE.is_match(v)
        || TITLE.is_match(v)
        || v.contains('|')
        || (CAMEL.is_match(v) && !SENTENCE.is_match(v))
        || (v.contains('_') && !SENTENCE.is_match(v)))
}

/// I testi da tradurre prima di giocare. Comando di String it.
#[tauri::command]
pub async fn unity_script_texts(game_path: String) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        script_strings(Path::new(&game_path)).into_iter().filter(|s| looks_like_text(s)).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_lines_and_descriptions_drops_internal_strings() {
        // tutte da Blake Manor
        for text in [
            "<color=#CFCFCF>The <color=#D3991E>Records</color> contains a catalogue of all the evidence.</color>",
            "And your task?",
            "Investigate Missus Zhao's Bedroom",
            "Windburnt Skin",
            "Your goal is to [v] your [r] with [r] by [v] her so you can [v] [r]!",
            "<i>Signor </i>Ward, I have a favour I must ask of you.",
        ] {
            assert!(looks_like_text(text), "{text}");
        }
        for text in [
            "Records",
            "InteractionA",
            "DoyleActor_m",
            "Variable[\"threeChapter3.sawBootprints\"] == false",
            "Cast/Ivy Darroch/Character Presents - Ivy/Opinion on Corentine - Ivy",
            "Assets/Eldritch House/Art/3D Assets/Materials/Kitchen_Knives_Morning_1.mat",
            "Ward: \"I notice Mister Skerritt's cane is...\"",
            "The Stag (carmella): \"They are not. Words are a tool for...\"",
            "Jónas Antonsson|Body",
            "IntroVideo_VOICE track",
            "<sprite index=69 tint=1>",
        ] {
            assert!(!looks_like_text(text), "{text}");
        }
    }

    /// Misura su un gioco vero: `GS_UNITY_TEXTS_GAME=<cartella del gioco>`,
    /// facoltativo `GS_UNITY_TEXTS_DUMP=<file>` per tutte le stringhe.
    #[test]
    #[ignore]
    fn real_game_script_strings() {
        let Ok(game) = std::env::var("GS_UNITY_TEXTS_GAME") else { return };
        let started = std::time::Instant::now();
        let all = script_strings(Path::new(&game));
        let kept: Vec<&String> = all.iter().filter(|s| looks_like_text(s)).collect();
        println!("{} stringhe, {} testi, in {:?}", all.len(), kept.len(), started.elapsed());
        let all = kept;
        if let Ok(dump) = std::env::var("GS_UNITY_TEXTS_DUMP") {
            let text: String = all.iter().map(|s| format!("{}\n\u{1e}\n", s)).collect();
            std::fs::write(dump, text).unwrap();
        }
    }
}
