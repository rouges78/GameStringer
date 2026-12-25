//! Annulla String it: rimette un gioco com'era prima che GameStringer lo
//! traducesse, metodo per metodo, e dice cosa ha fatto.
//!
//! Regola unica: si ripristina da un backup che GameStringer ha fatto, oppure
//! si cancella un file che porta la firma di GameStringer. Ciò che non si può
//! provare nostro non si tocca: finisce fra gli interventi manuali, col motivo.
//!
//! Dove ogni metodo scrive (e quindi cosa si annulla) è descritto accanto a
//! ogni `scan_*`, con il file del codice che applica la patch.

use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const M_UNREAL: &str = "unreal-locres";
const M_UNITY_STATIC: &str = "unity-loc-tables";
const M_XUNITY: &str = "unity-xunity";
const M_RENPY: &str = "renpy";
const M_RPGMAKER: &str = "rpgmaker";
const M_VISIONAIRE: &str = "visionaire";
const M_TYRANO: &str = "tyrano";
const M_DANGANRONPA: &str = "danganronpa";
const M_HENDRIX: &str = "hendrix";
const M_GAMEMAKER: &str = "gamemaker";
const M_WORKFLOW: &str = "generic-workflow";
const M_GODOT_PCK: &str = "godot-pck";

/// Cartella dei backup di `file_manager::save_file_with_backup`.
const FILE_MANAGER_BACKUPS: &str = ".gamestringer_backups";
/// Firme scritte da `renpy_patcher::generate_renpy_translation`.
const RENPY_FILTER_FILE: &str = "gamestringer_say_filter.rpy";
const RENPY_FILTER_SIGNATURE: &str = "# GameStringer — filtro traduzione dialoghi runtime";
const RENPY_ACTIVATOR_SIGNATURE: &str = "# GameStringer — attivazione della lingua";
const RENPY_UI_SIGNATURE: &str = "# Translation file for ";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MethodDetail {
    pub method: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MethodReason {
    pub method: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MethodError {
    pub method: String,
    pub error: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    pub restored: Vec<MethodDetail>,
    pub skipped: Vec<MethodReason>,
    pub errors: Vec<MethodError>,
}

/// Cosa si può annullare, senza toccare nulla. `restorable` vuoto = niente
/// pulsante; `manual` sono cose trovate che non annulliamo da soli.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreProbe {
    pub restorable: Vec<MethodDetail>,
    pub manual: Vec<MethodReason>,
}

enum Op {
    /// Il backup più vecchio torna al posto del file (rename, stesso volume);
    /// gli altri backup GameStringer dello stesso file vengono eliminati.
    Swap { target: PathBuf, oldest: PathBuf, others: Vec<PathBuf> },
    /// Copia indietro senza consumare il backup (snapshot del workflow in AppData).
    CopyBack { target: PathBuf, backup: PathBuf },
    /// File con la firma GameStringer da cancellare, poi le cartelle rimaste vuote.
    Delete { files: Vec<PathBuf>, prune: Vec<PathBuf> },
    /// Copia i file di `backup_dir` in `target_dir`, poi elimina `backup_dir`.
    DirBack { backup_dir: PathBuf, target_dir: PathBuf },
    UnityStatic,
    UnrealPaks,
    /// godot_patcher.rs: traduzione aggiunta in coda al .pck; si rimette il vecchio
    /// dir_offset e si tronca (nessun backup da 1,8 GB: ne basta il `.gsbak.json`).
    GodotPck { pck: PathBuf },
    Visionaire { backup: PathBuf },
    Tyrano { backup: PathBuf },
    /// Sposta un nostro file di lavoro FUORI dal gioco (in AppData), senza
    /// perderlo; poi toglie la cartella `GameStringer/` se è rimasta vuota.
    MoveOut { from: PathBuf, to: PathBuf },
    /// Voci di primo livello che l'installatore di BepInEx + XUnity ha aggiunto
    /// (cartelle intere comprese), dal marcatore `BepInEx/gamestringer_owned.json`.
    RemoveOwned { paths: Vec<PathBuf> },
    /// Una nostra cartella di lavoro rigenerabile, intera; poi il genitore
    /// `GameStringer/` se è rimasto vuoto.
    RemoveWorkDir { dir: PathBuf },
}

struct Item {
    method: &'static str,
    label: String,
    op: Op,
}

#[derive(Default)]
struct Scan {
    items: Vec<Item>,
    manual: Vec<MethodReason>,
}

fn manual(method: &str, reason: String) -> MethodReason {
    MethodReason { method: method.to_string(), reason }
}

/// Percorso relativo al gioco, con `/`, per i messaggi.
fn rel_label(game_dir: &Path, path: &Path) -> String {
    path.strip_prefix(game_dir)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn modified(path: &Path) -> SystemTime {
    fs::metadata(path).and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH)
}

/// Primi `n` byte di un file come testo (le firme stanno in testa).
fn head(path: &Path, n: usize) -> String {
    match fs::read(path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes[..bytes.len().min(n)]).into_owned(),
        Err(_) => String::new(),
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// `YYYYmmdd_HHMMSS_<nome>` → `<nome>` (formato di `save_file_with_backup`).
fn strip_backup_timestamp(name: &str) -> Option<&str> {
    let b = name.as_bytes();
    if b.len() <= 16 || b[8] != b'_' || b[15] != b'_' {
        return None;
    }
    if !b[..8].iter().chain(&b[9..15]).all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(&name[16..])
}

// ─────────────────────────────────────────────────────────────────────────────
// Scansione della cartella del gioco
// ─────────────────────────────────────────────────────────────────────────────

/// Backup sparsi nell'albero del gioco, raccolti in una sola passata.
#[derive(Default)]
struct TreeBackups {
    /// rpgmaker: file → suoi backup (`.gamestringer_backups/` e `<file>.gs_bak`).
    rpg: BTreeMap<PathBuf, Vec<PathBuf>>,
    /// visionaire: (`<x>.vis`, `<x>.vis.gs_bak`).
    vis: Vec<(PathBuf, PathBuf)>,
    /// hendrix: (`<file>`, `<file>.gsbak`).
    hendrix: Vec<(PathBuf, PathBuf)>,
}

fn walk_tree(game_dir: &Path) -> TreeBackups {
    let mut out = TreeBackups::default();
    let mut it = walkdir::WalkDir::new(game_dir).max_depth(6).into_iter();
    while let Some(entry) = it.next() {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type().is_dir() {
            if name == FILE_MANAGER_BACKUPS {
                // file_manager.rs:24-38 — `<dir>/.gamestringer_backups/<ts>_<nome>`
                let parent = path.parent().unwrap_or(game_dir);
                for b in fs::read_dir(path).into_iter().flatten().flatten() {
                    let bp = b.path();
                    let bname = file_name(&bp);
                    if !bp.is_file() {
                        continue;
                    }
                    if let Some(orig) = strip_backup_timestamp(&bname) {
                        let target = parent.join(orig);
                        if target.is_file() {
                            out.rpg.entry(target).or_default().push(bp);
                        }
                    }
                }
                it.skip_current_dir();
            }
            continue;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        if let Some(orig) = name.strip_suffix(".gs_bak") {
            // visionaire_patcher.rs:769 (`<vis>.gs_bak`) e prediction_tool.rs:7353
            // (RPG Maker via workflow: `<data file>.gs_bak`).
            let target = path.with_file_name(orig);
            if !target.is_file() {
                continue;
            }
            let is_vis = target.extension().is_some_and(|e| e.eq_ignore_ascii_case("vis"));
            if is_vis {
                out.vis.push((target, path.to_path_buf()));
            } else {
                out.rpg.entry(target).or_default().push(path.to_path_buf());
            }
        } else if let Some(orig) = name.strip_suffix(".gsbak") {
            // hendrix_csv_patcher.rs:416, 559, 581
            let target = path.with_file_name(orig);
            if target.is_file() {
                out.hendrix.push((target, path.to_path_buf()));
            }
        }
    }
    out
}

/// Il backup più vecchio è l'originale: le copie conservano l'ordine in cui
/// sono state fatte (mtime), a parità vince il nome (timestamp nel nome).
fn swap_oldest(target: PathBuf, mut backups: Vec<PathBuf>) -> Op {
    backups.sort_by(|a, b| modified(a).cmp(&modified(b)).then_with(|| file_name(a).cmp(&file_name(b))));
    let oldest = backups.remove(0);
    Op::Swap { target, oldest, others: backups }
}

/// Stessa scelta di `visionaire_patcher::find_vis_file` (privata): il .vis
/// che `restore_vis_backup` ripristina.
fn main_vis_file(game_dir: &Path) -> Option<PathBuf> {
    if let Ok(content) = fs::read_to_string(game_dir.join("config.ini")) {
        for line in content.lines() {
            let t = line.trim();
            if t.to_uppercase().starts_with("FILE") && t.contains('=') {
                let val = t.split('=').nth(1).unwrap_or("").trim();
                if !val.is_empty() && game_dir.join(val).exists() {
                    return Some(game_dir.join(val));
                }
            }
        }
    }
    fs::read_dir(game_dir).ok()?.flatten().map(|e| e.path()).find(|p| {
        p.extension().is_some_and(|e| e.eq_ignore_ascii_case("vis"))
    })
}

fn scan_tree(game_dir: &Path, scan: &mut Scan) {
    let tree = walk_tree(game_dir);

    for (target, backups) in tree.rpg {
        let label = rel_label(game_dir, &target);
        scan.items.push(Item { method: M_RPGMAKER, label, op: swap_oldest(target, backups) });
    }

    let main_vis = main_vis_file(game_dir);
    for (target, backup) in tree.vis {
        let label = rel_label(game_dir, &target);
        let op = if main_vis.as_deref() == Some(target.as_path()) {
            Op::Visionaire { backup }
        } else {
            Op::Swap { target, oldest: backup, others: Vec::new() }
        };
        scan.items.push(Item { method: M_VISIONAIRE, label, op });
    }

    for (target, backup) in tree.hendrix {
        let label = rel_label(game_dir, &target);
        scan.items.push(Item { method: M_HENDRIX, label, op: Op::Swap { target, oldest: backup, others: Vec::new() } });
    }
}

/// danganronpa_patcher.rs:5444 — `<wad>.wad.gsbackup` accanto al WAD, fatto
/// una volta sola prima del rebuild; `.wad.gsnew` è il suo file temporaneo.
/// godot_patcher.rs: `<gioco>.pck` + `<gioco>.pck.gsbak.json`.
fn scan_godot_pck(game_dir: &Path, scan: &mut Scan) {
    for e in fs::read_dir(game_dir).into_iter().flatten().flatten() {
        let p = e.path();
        let name = file_name(&p);
        if !name.to_ascii_lowercase().ends_with(".pck") || !p.is_file() {
            continue;
        }
        if game_dir.join(format!("{}.gsbak.json", name)).is_file() {
            scan.items.push(Item { method: M_GODOT_PCK, label: name, op: Op::GodotPck { pck: p } });
        }
    }
}

fn scan_danganronpa(game_dir: &Path, scan: &mut Scan) {
    for e in fs::read_dir(game_dir).into_iter().flatten().flatten() {
        let p = e.path();
        let name = file_name(&p);
        let Some(wad) = name.strip_suffix(".gsbackup") else { continue };
        if !wad.to_ascii_lowercase().ends_with(".wad") || !p.is_file() {
            continue;
        }
        let target = game_dir.join(wad);
        if !target.is_file() {
            continue;
        }
        let tmp = game_dir.join(format!("{}.gsnew", wad));
        let others = if tmp.is_file() { vec![tmp] } else { Vec::new() };
        scan.items.push(Item { method: M_DANGANRONPA, label: wad.to_string(), op: Op::Swap { target, oldest: p, others } });
    }
}

/// gamemaker_patcher.rs: `data.win.bak` (1281, anche gm_font_patcher.rs:1137),
/// `lang/lang_*.json.bak` (679; `lang_en*` dal 16/12/2026, prima `lang_ja*`), `language/engLanguage.bak/` (1074),
/// `<exe>.exe.bak` per YYC (1186). Stessi file di `gm_restore_backup` (1467),
/// che però non consuma i backup e ripristina qualsiasi `.exe.bak`.
fn scan_gamemaker(game_dir: &Path, scan: &mut Scan) {
    // find_data_win (489): data.win, poi game.unx, poi game.ios; with_extension("win.bak")
    let data_targets = [
        ("data.win.bak", vec!["data.win"]),
        ("game.win.bak", vec!["game.unx", "game.ios"]),
    ];
    for (bak, targets) in data_targets {
        let backup = game_dir.join(bak);
        if !backup.is_file() {
            continue;
        }
        if let Some(target) = targets.iter().map(|t| game_dir.join(t)).find(|t| t.is_file()) {
            let label = file_name(&target);
            scan.items.push(Item { method: M_GAMEMAKER, label, op: Op::Swap { target, oldest: backup, others: Vec::new() } });
        }
    }

    let lang = game_dir.join("lang");
    let mut lang_baks: Vec<PathBuf> = fs::read_dir(&lang)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let n = file_name(p);
            n.starts_with("lang_") && n.ends_with(".json.bak") && p.is_file()
        })
        .collect();
    lang_baks.sort();
    for backup in lang_baks {
        let target = backup.with_extension(""); // toglie `.bak`
        if target.is_file() {
            let label = rel_label(game_dir, &target);
            scan.items.push(Item { method: M_GAMEMAKER, label, op: Op::Swap { target, oldest: backup, others: Vec::new() } });
        }
    }

    let eng_bak = game_dir.join("language").join("engLanguage.bak");
    let eng = game_dir.join("language").join("engLanguage");
    if eng_bak.is_dir() && eng.is_dir() {
        scan.items.push(Item {
            method: M_GAMEMAKER,
            label: "language/engLanguage".to_string(),
            op: Op::DirBack { backup_dir: eng_bak, target_dir: eng },
        });
    }

    for e in fs::read_dir(game_dir).into_iter().flatten().flatten() {
        let p = e.path();
        let name = file_name(&p);
        let Some(exe) = name.strip_suffix(".bak") else { continue };
        if exe.to_ascii_lowercase().ends_with(".exe") && p.is_file() && game_dir.join(exe).is_file() {
            scan.manual.push(manual(
                M_GAMEMAKER,
                format!(
                    "{name}: potrebbe essere il backup della patch GameMaker YYC, ma anche di un altro \
                     strumento (Steamless usa lo stesso nome). Non si può provare che sia di GameStringer: \
                     se è il tuo caso, rinominalo a mano in {exe}."
                ),
            ));
        }
    }
}

/// renpy_patcher.rs:620-813 — `game/tl/<lang>/<file>_<lang>.rpy` (intestazione
/// `# Translation file for`), `game/tl/<lang>/gamestringer_say_filter.rpy` e
/// `game/gs_language.rpy` (firma in prima riga). Più i `.rpyc` che Ren'Py
/// compila da quei file. Nient'altro in `tl/` viene toccato.
/// Cartelle di lavoro rigenerabili dentro `GameStringer/`: vanno via intere.
/// `rpa_src`: renpy-translate.ts (script estratti dagli .rpa a ogni corsa);
/// `godot_pck`: app/godot-translator (estrazione completa del .pck).
const WORK_DIRS: &[(&str, &str)] = &[("rpa_src", M_RENPY), ("godot_pck", M_GODOT_PCK)];

/// Checkpoint di traduzione nella radice del gioco: escono nei dati dell'app,
/// non si buttano (rifarli costa ore di modello).
/// `gs_renpy_progress_<lang>.json`: renpy-translate.ts;
/// `gamestringer_godot_<lang>.json`: godot-translate.ts;
/// `gamestringer_ckpt_<lang>.json`: visionaire-translate.ts.
/// Più `GameStringer_Translation/translations.json` (danganronpa-translate.ts),
/// che è anche la fonte del rebuild del WAD: la cartella va via se resta vuota.
fn checkpoint_method(name: &str) -> Option<&'static str> {
    if !name.ends_with(".json") {
        return None;
    }
    if name.starts_with("gs_renpy_progress_") {
        Some(M_RENPY)
    } else if name.starts_with("gamestringer_godot_") {
        Some(M_GODOT_PCK)
    } else if name.starts_with("gamestringer_ckpt_") {
        Some(M_VISIONAIRE)
    } else {
        None
    }
}

fn scan_work_files(game_dir: &Path, data_root: Option<&Path>, stamp: u64, scan: &mut Scan) {
    for (dir, method) in WORK_DIRS {
        let path = game_dir.join("GameStringer").join(dir);
        if path.is_dir() {
            scan.items.push(Item {
                method,
                label: format!("GameStringer/{}", dir),
                op: Op::RemoveWorkDir { dir: path },
            });
        }
    }
    let mut checkpoints: Vec<(PathBuf, &'static str)> = fs::read_dir(game_dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file())
        .filter_map(|p| checkpoint_method(&file_name(&p)).map(|m| (p, m)))
        .collect();
    checkpoints.sort();
    let dr = game_dir.join("GameStringer_Translation").join("translations.json");
    if dr.is_file() {
        checkpoints.push((dr, M_DANGANRONPA));
    }
    let gname = game_dir.file_name().and_then(|n| n.to_str()).unwrap_or("game");
    for (from, method) in checkpoints {
        let name = file_name(&from);
        let Some(root) = data_root else {
            scan.manual.push(manual(method, format!("{} resta nel gioco: cartella dati dell'app non trovata.", name)));
            continue;
        };
        let to = root.join("checkpoints").join(gname).join(format!("{}-{}", stamp, name));
        scan.items.push(Item {
            method,
            label: format!("{} (spostato nei dati dell'app)", name),
            op: Op::MoveOut { from, to },
        });
    }
}

fn scan_renpy(game_dir: &Path, scan: &mut Scan) {
    let game = game_dir.join("game");
    let activator = game.join("gs_language.rpy");
    if activator.is_file() && head(&activator, 256).starts_with(RENPY_ACTIVATOR_SIGNATURE) {
        let mut files = vec![activator];
        let rpyc = game.join("gs_language.rpyc");
        if rpyc.is_file() {
            files.push(rpyc);
        }
        scan.items.push(Item {
            method: M_RENPY,
            label: "game/gs_language.rpy".to_string(),
            op: Op::Delete { files, prune: Vec::new() },
        });
    }

    let tl = game.join("tl");
    let mut langs: Vec<PathBuf> = fs::read_dir(&tl).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    langs.sort();
    for lang_dir in langs {
        let lang = file_name(&lang_dir);
        let ui_header = format!("translate {} strings:", lang);
        let mut files: Vec<PathBuf> = Vec::new();
        for e in walkdir::WalkDir::new(&lang_dir).into_iter().flatten() {
            let p = e.path();
            if !e.file_type().is_file() || !p.extension().is_some_and(|x| x == "rpy") {
                continue;
            }
            let text = head(p, 512);
            let ours = if file_name(p) == RENPY_FILTER_FILE {
                text.starts_with(RENPY_FILTER_SIGNATURE)
            } else {
                let mut lines = text.lines();
                lines.next().is_some_and(|l| l.starts_with(RENPY_UI_SIGNATURE))
                    && lines.next().is_some_and(|l| l.trim().is_empty())
                    && lines.next().is_some_and(|l| l.trim_end() == ui_header)
            };
            if ours {
                files.push(p.to_path_buf());
                let rpyc = p.with_extension("rpyc");
                if rpyc.is_file() {
                    files.push(rpyc);
                }
            }
        }
        if files.is_empty() {
            continue;
        }
        // Solo le cartelle che contenevano un nostro file, dalla più profonda.
        let mut prune: Vec<PathBuf> = Vec::new();
        for f in &files {
            let mut d = f.parent();
            while let Some(dir) = d {
                if !dir.starts_with(&lang_dir) {
                    break;
                }
                if !prune.iter().any(|p| p == dir) {
                    prune.push(dir.to_path_buf());
                }
                d = dir.parent();
            }
        }
        prune.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
        let rpy_count = files.iter().filter(|f| f.extension().is_some_and(|x| x == "rpy")).count();
        scan.items.push(Item {
            method: M_RENPY,
            label: format!("game/tl/{} ({} file)", lang, rpy_count),
            op: Op::Delete { files, prune },
        });
    }
}

/// unity_static.rs:290-344 + unity_fs.rs:497/585 — `<X>_Data/data.unity3d.gs_backup`;
/// `unity_static::restore` lo rimette al suo posto (rename, consuma il backup).
fn scan_unity_static(game_dir: &Path, scan: &mut Scan) {
    let Some(data) = super::unity_loc_tables::data_dir(game_dir) else { return };
    if super::unity_fs::backup_path(&data.join("data.unity3d")).is_file() {
        scan.items.push(Item {
            method: M_UNITY_STATIC,
            label: rel_label(game_dir, &data.join("data.unity3d")),
            op: Op::UnityStatic,
        });
    }
}

/// unity_patcher.rs:2087-2406 installa BepInEx + XUnity senza alcun marcatore:
/// `remove_unity_patch` (3121) cancella l'intera cartella BepInEx, mod
/// dell'utente comprese. Quindi qui si segnala soltanto.
fn scan_xunity(game_dir: &Path, scan: &mut Scan) {
    let bep = game_dir.join("BepInEx");
    if !bep.is_dir() {
        return;
    }
    if let Some(paths) = xunity_owned(game_dir) {
        scan.items.push(Item {
            method: M_XUNITY,
            label: "BepInEx + XUnity.AutoTranslator (installati da GameStringer)".to_string(),
            op: Op::RemoveOwned { paths },
        });
        return;
    }
    let has_xunity = bep.join("config").join("AutoTranslatorConfig.ini").is_file()
        || fs::read_dir(bep.join("plugins"))
            .into_iter()
            .flatten()
            .flatten()
            .any(|e| file_name(&e.path()).contains("XUnity"));
    if has_xunity {
        scan.manual.push(manual(
            M_XUNITY,
            "BepInEx + XUnity.AutoTranslator sono installati, ma nessun marcatore prova che li abbia \
             installati GameStringer: rimuoverli cancellerebbe l'intera cartella BepInEx, con eventuali \
             mod tue. Se li ha messi GameStringer usa «Rimuovi patch» nel pannello Unity, altrimenti \
             togli a mano BepInEx/Translation e BepInEx/plugins/XUnity.AutoTranslator."
                .to_string(),
        ));
    }
}

/// Le voci del marcatore, solo nomi semplici di primo livello che esistono:
/// niente percorsi, `..` o nomi vuoti, e la lista deve comprendere BepInEx.
fn xunity_owned(game_dir: &Path) -> Option<Vec<PathBuf>> {
    let text = fs::read_to_string(game_dir.join("BepInEx").join(super::unity_patcher::XUNITY_OWNED_MARKER)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let names: Vec<String> = v.get("added")?.as_array()?.iter().filter_map(|x| x.as_str().map(String::from)).collect();
    if !names.iter().any(|n| n == "BepInEx") {
        return None;
    }
    let paths = names
        .iter()
        .filter(|n| !n.is_empty() && *n != "." && *n != ".." && !n.contains(['/', '\\', ':']))
        .map(|n| game_dir.join(n))
        .filter(|p| p.exists())
        .collect();
    Some(paths)
}

/// unreal_localization.rs:1396 / unreal_iostore.rs:2519 — `*_GameStringer_*_P.pak|utoc|ucas`
/// e `GameStringer_LEGGIMI.txt` nelle cartelle Paks; li toglie
/// `remove_unreal_translation` con lo stesso elenco.
fn scan_unreal(game_dir: &Path, scan: &mut Scan) {
    let mut names: Vec<String> = super::unreal_localization::installed_patch_files(game_dir)
        .iter()
        .map(|p| file_name(p))
        .collect();
    if names.is_empty() {
        return;
    }
    names.sort();
    scan.items.push(Item { method: M_UNREAL, label: names.join(", "), op: Op::UnrealPaks });
}

/// tyranoscript_patcher.rs:477-503 — `%LOCALAPPDATA%/GameStringer/tyrano_work/<cartella>_backup/app.asar.bak`,
/// rimesso su `resources/app.asar` da `restore_tyrano_backup` (578).
fn scan_tyrano(game_dir: &Path, data_root: Option<&Path>, scan: &mut Scan) {
    let Some(root) = data_root else { return };
    let gname = game_dir.file_name().and_then(|n| n.to_str()).unwrap_or("game");
    let backup = root.join("tyrano_work").join(format!("{}_backup", gname)).join("app.asar.bak");
    if backup.is_file() && game_dir.join("resources").join("app.asar").is_file() {
        scan.items.push(Item { method: M_TYRANO, label: "resources/app.asar".to_string(), op: Op::Tyrano { backup } });
    }
}

/// `exec_<secondi>` → secondi, per ordinare le esecuzioni.
fn exec_number(name: &str) -> Option<u64> {
    name.strip_prefix("exec_")?.parse().ok()
}

/// `source` sta dentro `game_dir`? Restituisce il percorso relativo.
/// Confronto senza maiuscole e con entrambi i separatori: il percorso arriva
/// come l'ha scritto il workflow, che può differire da quello della UI.
fn relative_under(source: &str, game_dir: &Path) -> Option<PathBuf> {
    let s = source.replace('/', "\\");
    let g = game_dir.to_string_lossy().replace('/', "\\");
    let g = g.trim_end_matches('\\');
    if s.len() <= g.len() + 1 || !s.is_char_boundary(g.len()) || !s[..g.len()].eq_ignore_ascii_case(g) || !s[g.len()..].starts_with('\\') {
        return None;
    }
    Some(s[g.len() + 1..].split('\\').filter(|c| !c.is_empty()).collect())
}

/// prediction_tool.rs:6447-6505 (snapshot dei file in `backups/<exec>/<relativo>`)
/// e 8199-8329 (iniezione testuale guidata da `translations/<exec>/<relativo>.gs_translations.json`,
/// che registra `source_file`). Si ripristina un file solo se c'è la prova
/// dell'iniezione: è diverso dallo snapshot e contiene una traduzione che lo
/// snapshot non ha (altrimenti potrebbe essere un aggiornamento del gioco).
fn scan_workflow(game_dir: &Path, data_root: Option<&Path>, scan: &mut Scan) {
    let Some(root) = data_root else { return };
    let mut execs: Vec<(u64, String)> = fs::read_dir(root.join("translations"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let n = file_name(&e.path());
            exec_number(&n).map(|k| (k, n))
        })
        .collect();
    execs.sort();

    // relativo → (esecuzioni in ordine, traduzioni viste)
    let mut by_file: BTreeMap<PathBuf, (Vec<String>, Vec<String>)> = BTreeMap::new();
    for (_, exec) in &execs {
        for e in walkdir::WalkDir::new(root.join("translations").join(exec)).into_iter().flatten() {
            if !e.file_type().is_file() || !file_name(e.path()).ends_with(".gs_translations.json") {
                continue;
            }
            let Ok(raw) = fs::read_to_string(e.path()) else { continue };
            let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else { continue };
            let Some(rel) = json.get("source_file").and_then(|s| s.as_str()).and_then(|s| relative_under(s, game_dir)) else { continue };
            let entry = by_file.entry(rel).or_default();
            entry.0.push(exec.clone());
            for t in json.get("translations").and_then(|t| t.as_array()).into_iter().flatten() {
                let orig = t.get("original").and_then(|v| v.as_str()).unwrap_or("");
                let tr = t.get("translated").and_then(|v| v.as_str()).unwrap_or("");
                if !tr.is_empty() && tr != orig {
                    entry.1.push(tr.to_string());
                }
            }
        }
    }

    for (rel, (execs, translated)) in by_file {
        let target = game_dir.join(&rel);
        let Some(backup) = execs.iter().map(|x| root.join("backups").join(x).join(&rel)).find(|b| b.is_file()) else { continue };
        let (Ok(now), Ok(orig)) = (fs::read(&target), fs::read(&backup)) else { continue };
        if now == orig {
            continue;
        }
        let now = String::from_utf8_lossy(&now);
        let orig = String::from_utf8_lossy(&orig);
        if translated.iter().any(|t| now.contains(t.as_str()) && !orig.contains(t.as_str())) {
            scan.items.push(Item { method: M_WORKFLOW, label: rel_label(game_dir, &target), op: Op::CopyBack { target, backup } });
        }
    }
}

/// `GameStringer/translation_session.json`, scritta dal flusso Unreal
/// (`game-detail-client.tsx`, `upgradeUEWithAI`) con tutte le traduzioni.
/// Non si cancella: è un'ora di AI. Si sposta in
/// `%LOCALAPPDATA%/GameStringer/sessions/<cartella del gioco>/`, così il
/// gioco torna identico (misurato su DREAD FLATS il 10/12/2026: era l'unico
/// file rimasto dopo «Ripristina»). Il recupero dei progetti
/// (`backfill-session-projects.ts`) ha già salvato le stringhe in AppData.
fn scan_session(game_dir: &Path, data_root: Option<&Path>, stamp: u64, scan: &mut Scan) {
    let from = game_dir.join("GameStringer").join("translation_session.json");
    if !from.is_file() {
        return;
    }
    let Some(root) = data_root else {
        scan.manual.push(manual(
            M_UNREAL,
            "GameStringer/translation_session.json resta nel gioco: cartella dati dell'app non trovata.".to_string(),
        ));
        return;
    };
    let gname = game_dir.file_name().and_then(|n| n.to_str()).unwrap_or("game");
    let to = root.join("sessions").join(gname).join(format!("translation_session-{}.json", stamp));
    scan.items.push(Item {
        method: M_UNREAL,
        label: "GameStringer/translation_session.json (spostata nei dati dell'app)".to_string(),
        op: Op::MoveOut { from, to },
    });
}

fn scan(game_dir: &Path, data_root: Option<&Path>) -> Scan {
    let mut s = Scan::default();
    scan_unreal(game_dir, &mut s);
    let stamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    scan_session(game_dir, data_root, stamp, &mut s);
    scan_unity_static(game_dir, &mut s);
    scan_xunity(game_dir, &mut s);
    scan_renpy(game_dir, &mut s);
    scan_work_files(game_dir, data_root, stamp, &mut s);
    scan_tree(game_dir, &mut s); // rpgmaker, visionaire, hendrix
    scan_tyrano(game_dir, data_root, &mut s);
    scan_danganronpa(game_dir, &mut s);
    scan_godot_pck(game_dir, &mut s);
    scan_gamemaker(game_dir, &mut s);
    scan_workflow(game_dir, data_root, &mut s);
    s
}

// ─────────────────────────────────────────────────────────────────────────────
// Esecuzione
// ─────────────────────────────────────────────────────────────────────────────

fn remove_files(files: &[PathBuf]) -> Result<(), String> {
    for f in files {
        if f.exists() {
            fs::remove_file(f).map_err(|e| format!("rimozione di {}: {}", f.display(), e))?;
        }
    }
    Ok(())
}

fn execute(game_dir: &Path, op: &Op) -> Result<(), String> {
    let game_path = game_dir.to_string_lossy().to_string();
    match op {
        Op::Swap { target, oldest, others } => {
            fs::rename(oldest, target).map_err(|e| format!("ripristino di {}: {}", target.display(), e))?;
            remove_files(others)?;
            // Cartella di backup rimasta vuota: era nostra, va via (se non è vuota resta).
            for b in std::iter::once(oldest).chain(others) {
                if let Some(dir) = b.parent().filter(|d| file_name(d) == FILE_MANAGER_BACKUPS) {
                    let _ = fs::remove_dir(dir);
                }
            }
            Ok(())
        }
        Op::CopyBack { target, backup } => crate::commands::game_write::copy_verified(backup, target)
            .map_err(|e| format!("ripristino di {}: {}", target.display(), e)),
        Op::Delete { files, prune } => {
            remove_files(files)?;
            for d in prune {
                let _ = fs::remove_dir(d); // solo se vuota
            }
            Ok(())
        }
        Op::DirBack { backup_dir, target_dir } => {
            for e in fs::read_dir(backup_dir).map_err(|e| e.to_string())?.flatten() {
                if e.path().is_file() {
                    crate::commands::game_write::copy_verified(&e.path(), &target_dir.join(e.file_name()))
                        .map_err(|err| format!("ripristino di {}: {}", e.path().display(), err))?;
                }
            }
            fs::remove_dir_all(backup_dir).map_err(|e| format!("rimozione di {}: {}", backup_dir.display(), e))
        }
        Op::MoveOut { from, to } => {
            if let Some(dir) = to.parent() {
                fs::create_dir_all(dir).map_err(|e| format!("cartella {}: {}", dir.display(), e))?;
            }
            // Copia + cancella, non rename: il gioco sta spesso su un altro disco.
            crate::commands::game_write::copy_verified(from, to).map_err(|e| format!("copia in {}: {}", to.display(), e))?;
            fs::remove_file(from).map_err(|e| format!("rimozione di {}: {}", from.display(), e))?;
            if let Some(dir) = from.parent() {
                let _ = fs::remove_dir(dir); // solo se vuota
            }
            Ok(())
        }
        Op::RemoveWorkDir { dir } => {
            fs::remove_dir_all(dir).map_err(|e| format!("rimozione di {}: {}", dir.display(), e))?;
            if let Some(parent) = dir.parent().filter(|d| file_name(d).eq_ignore_ascii_case("GameStringer")) {
                let _ = fs::remove_dir(parent); // solo se vuota
            }
            Ok(())
        }
        Op::GodotPck { pck } => super::godot_patcher::restore_pck_tail(pck).map(|_| ()),
        Op::UnityStatic => super::unity_static::restore(game_dir).map(|_| ()),
        Op::RemoveOwned { paths } => {
            for p in paths {
                let r = if p.is_dir() { fs::remove_dir_all(p) } else { fs::remove_file(p) };
                r.map_err(|e| format!("{}: {}", p.display(), e))?;
            }
            Ok(())
        }
        Op::UnrealPaks => {
            tauri::async_runtime::block_on(super::unreal_localization::remove_unreal_translation(game_path)).map(|_| ())
        }
        Op::Visionaire { backup } => {
            tauri::async_runtime::block_on(super::visionaire_patcher::restore_vis_backup(game_path))?;
            remove_files(std::slice::from_ref(backup))
        }
        Op::Tyrano { backup } => {
            super::tyranoscript_patcher::restore_tyrano_backup(game_path)?;
            remove_files(std::slice::from_ref(backup))?;
            if let Some(dir) = backup.parent() {
                let _ = fs::remove_dir(dir);
            }
            Ok(())
        }
    }
}

/// Elenco breve per i messaggi: i primi nomi e quanti altri.
fn summarize(labels: &[String]) -> String {
    if labels.len() <= 4 {
        labels.join(", ")
    } else {
        format!("{} e altri {}", labels[..3].join(", "), labels.len() - 3)
    }
}

/// Raggruppa per metodo, nell'ordine in cui i metodi compaiono.
fn group<T>(items: impl IntoIterator<Item = (&'static str, T)>) -> Vec<(&'static str, Vec<T>)> {
    let mut out: Vec<(&'static str, Vec<T>)> = Vec::new();
    for (m, v) in items {
        match out.iter_mut().find(|(k, _)| *k == m) {
            Some((_, list)) => list.push(v),
            None => out.push((m, vec![v])),
        }
    }
    out
}

pub(crate) fn probe(game_dir: &Path, data_root: Option<&Path>) -> RestoreProbe {
    let s = scan(game_dir, data_root);
    RestoreProbe {
        restorable: group(s.items.into_iter().map(|i| (i.method, i.label)))
            .into_iter()
            .map(|(m, labels)| MethodDetail { method: m.to_string(), detail: summarize(&labels) })
            .collect(),
        manual: s.manual,
    }
}

fn restore_all(game_dir: &Path, data_root: Option<&Path>) -> RestoreReport {
    let s = scan(game_dir, data_root);
    let mut report = RestoreReport { skipped: s.manual, ..Default::default() };
    let mut done: Vec<(&'static str, String)> = Vec::new();
    for item in &s.items {
        match execute(game_dir, &item.op) {
            Ok(()) => done.push((item.method, item.label.clone())),
            Err(e) => report.errors.push(MethodError { method: item.method.to_string(), error: format!("{}: {}", item.label, e) }),
        }
    }
    report.restored = group(done)
        .into_iter()
        .map(|(m, labels)| MethodDetail { method: m.to_string(), detail: format!("ripristinato: {}", summarize(&labels)) })
        .collect();
    if report.restored.iter().any(|r| r.method == M_RENPY) {
        report.skipped.push(manual(
            M_RENPY,
            "Ren'Py può aver memorizzato la lingua scelta nei dati persistenti: senza i file tl/ \
             il gioco mostra comunque il testo originale."
                .to_string(),
        ));
    }
    log::info!(
        "↩️ String it restore {}: {} metodi ripristinati, {} saltati, {} errori",
        game_dir.display(),
        report.restored.len(),
        report.skipped.len(),
        report.errors.len()
    );
    report
}

pub(crate) fn gs_data_root() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("GameStringer"))
}

pub(crate) fn game_dir_checked(game_path: &str) -> Result<PathBuf, String> {
    let dir = PathBuf::from(game_path);
    if !dir.is_dir() {
        return Err(format!("Cartella del gioco non trovata: {}", game_path));
    }
    Ok(dir)
}

// ── Checkpoint messi da parte dal ripristino (AR-13) ────────────────────────

/// Traduzioni di una corsa precedente che si possono riusare.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParkedCheckpoint {
    pub rows: usize,
    /// Secondi dall'epoca del ripristino più recente.
    pub saved_at: u64,
}

/// Per ogni checkpoint di questa lingua che nel gioco non c'è più, la copia più
/// recente in `checkpoints/<gioco>/`: (copia, destinazione, marca, righe).
/// Danganronpa resta fuori: il suo `translations.json` non dice la lingua.
fn parked_files(game_dir: &Path, data_root: &Path, lang: &str) -> Vec<(PathBuf, PathBuf, u64, usize)> {
    if lang.is_empty() || !lang.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Vec::new();
    }
    let gname = game_dir.file_name().and_then(|n| n.to_str()).unwrap_or("game");
    let parked: Vec<PathBuf> = fs::read_dir(data_root.join("checkpoints").join(gname))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .collect();
    ["gs_renpy_progress_", "gamestringer_godot_", "gamestringer_ckpt_"]
        .iter()
        .filter_map(|prefix| {
            let name = format!("{}{}.json", prefix, lang);
            let target = game_dir.join(&name);
            if target.exists() {
                return None;
            }
            let (stamp, from) = parked
                .iter()
                .filter_map(|p| {
                    let (stamp, rest) = file_name(p).split_once('-').map(|(s, r)| (s.parse::<u64>().ok(), r.to_string()))?;
                    (rest == name).then_some((stamp?, p.clone()))
                })
                .max_by_key(|(stamp, _)| *stamp)?;
            let rows = serde_json::from_slice::<Vec<serde_json::Value>>(&fs::read(&from).ok()?)
                .ok()?
                .iter()
                .filter(|r| r["translated"].as_str().is_some_and(|t| !t.is_empty()))
                .count();
            (rows > 0).then_some((from, target, stamp, rows))
        })
        .collect()
}

fn find_parked(game_dir: &Path, data_root: &Path, lang: &str) -> Option<ParkedCheckpoint> {
    let files = parked_files(game_dir, data_root, lang);
    Some(ParkedCheckpoint {
        rows: files.iter().map(|f| f.3).sum(),
        saved_at: files.iter().map(|f| f.2).max()?,
    })
}

/// Rimette i checkpoint nel gioco, dove gli esecutori li leggono. La copia nei
/// dati dell'app resta.
fn reuse_parked(game_dir: &Path, data_root: &Path, lang: &str) -> Result<(), String> {
    for (from, to, _, _) in parked_files(game_dir, data_root, lang) {
        crate::commands::game_write::copy_verified(&from, &to)
            .map_err(|e| format!("copia in {}: {}", to.display(), e))?;
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn find_parked_checkpoint(game_path: String, lang: String) -> Result<Option<ParkedCheckpoint>, String> {
    let dir = game_dir_checked(&game_path)?;
    tauri::async_runtime::spawn_blocking(move || gs_data_root().and_then(|root| find_parked(&dir, &root, &lang)))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn reuse_parked_checkpoint(game_path: String, lang: String) -> Result<(), String> {
    let dir = game_dir_checked(&game_path)?;
    tauri::async_runtime::spawn_blocking(move || match gs_data_root() {
        Some(root) => reuse_parked(&dir, &root, &lang),
        None => Err("Cartella dati dell'app non trovata".to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Cosa si può annullare in questo gioco, senza modificare nulla.
#[tauri::command(rename_all = "camelCase")]
pub async fn string_it_restore_probe(game_path: String) -> Result<RestoreProbe, String> {
    let dir = game_dir_checked(&game_path)?;
    tauri::async_runtime::spawn_blocking(move || probe(&dir, gs_data_root().as_deref()))
        .await
        .map_err(|e| e.to_string())
}

/// Annulla tutto ciò che String it ha applicato a questo gioco, metodo per metodo.
#[tauri::command(rename_all = "camelCase")]
pub async fn string_it_restore(game_path: String) -> Result<RestoreReport, String> {
    let dir = game_dir_checked(&game_path)?;
    super::path_guard::ensure_write_allowed(&dir)?;
    tauri::async_runtime::spawn_blocking(move || restore_all(&dir, gs_data_root().as_deref()))
        .await
        .map_err(|e| e.to_string())
}

// ── Steam come testimone (IN-03) ─────────────────────────────────────────────
// Dopo il ripristino, «Verifica con Steam» apre steam://validate/<appid>.
// Lo StateFlags del manifest resta 4 per tutta la verifica (misurato su Look
// Outside, 16/12/2026): la fine si legge in logs/content_log.txt.

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SteamAppState {
    pub app_id: String,
    pub build_id: Option<String>,
    pub fully_installed: bool,
    /// Lingua con cui Steam avvia il gioco (UserConfig.language).
    pub language: Option<String>,
    /// Lunghezza di content_log.txt adesso: la verifica si legge da qui in poi.
    pub log_offset: u64,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SteamValidation {
    pub started: bool,
    pub finished: bool,
    /// Testo di Steam, per esempio «No Error».
    pub result: Option<String>,
    /// Righe «Validation: …»: i file che Steam ha corretto.
    pub fixes: Vec<String>,
}

/// Valori di un manifest VDF di Steam: chiave in cima o dentro un blocco
/// (`UserConfig.language`). Basta per appmanifest_*.acf, non è un parser VDF.
fn acf_values(text: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut stack: Vec<String> = Vec::new();
    let mut pending: Option<String> = None;
    for line in text.lines() {
        let t = line.trim();
        if t == "{" {
            if let Some(k) = pending.take() { stack.push(k); }
            continue;
        }
        if t == "}" { stack.pop(); continue; }
        let parts: Vec<&str> = t.split('"').collect();
        // "key"  "value" -> ["", key, ws, value, ""]
        match parts.len() {
            5 => {
                let mut path = stack.iter().skip(1).cloned().collect::<Vec<_>>();
                path.push(parts[1].to_string());
                out.entry(path.join(".")).or_insert_with(|| parts[3].to_string());
            }
            3 => pending = Some(parts[1].to_string()),
            _ => {}
        }
    }
    out
}

/// Il manifest Steam del gioco: `<lib>/steamapps/common/<dir>` ->
/// `<lib>/steamapps/appmanifest_*.acf` con quell'installdir.
fn steam_manifest(game_dir: &Path) -> Option<BTreeMap<String, String>> {
    let common = game_dir.parent()?;
    if !common.file_name()?.to_str()?.eq_ignore_ascii_case("common") { return None; }
    let dir_name = game_dir.file_name()?.to_str()?;
    for entry in fs::read_dir(common.parent()?).ok()?.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with("appmanifest_") && name.ends_with(".acf")) { continue; }
        let Ok(text) = fs::read_to_string(entry.path()) else { continue };
        let v = acf_values(&text);
        if v.get("installdir").is_some_and(|d| d.eq_ignore_ascii_case(dir_name)) { return Some(v); }
    }
    None
}

fn content_log(manifest: &BTreeMap<String, String>) -> Option<PathBuf> {
    let raw = manifest.get("LauncherPath")?.replace("\\\\", "\\");
    // Il manifest è un file del gioco: niente percorsi di rete o di dispositivo,
    // e dev'essere uno steam.exe che esiste su questo disco.
    let launcher = PathBuf::from(raw);
    // Solo «C:\…»: niente UNC, \\?\ o \\.\, comunque siano scritti i separatori.
    let on_disk = matches!(
        launcher.components().next(),
        Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_))
    );
    if !on_disk { return None; }
    let is_steam = launcher.file_name()?.to_str()?.eq_ignore_ascii_case("steam.exe");
    if !is_steam || !launcher.is_absolute() || !launcher.is_file() { return None; }
    Some(launcher.parent()?.join("logs").join("content_log.txt"))
}

fn steam_state(game_dir: &Path) -> Option<SteamAppState> {
    let m = steam_manifest(game_dir)?;
    let log_offset = content_log(&m).and_then(|p| fs::metadata(p).ok()).map_or(0, |md| md.len());
    Some(SteamAppState {
        app_id: m.get("appid")?.clone(),
        build_id: m.get("buildid").cloned(),
        fully_installed: m.get("StateFlags").and_then(|f| f.parse::<u32>().ok()) == Some(4),
        language: m.get("UserConfig.language").cloned(),
        log_offset,
    })
}

/// Legge la verifica di `app_id` nel content_log, dalle righe scritte dopo `from`.
fn parse_validation(log: &str, app_id: &str) -> SteamValidation {
    let mut v = SteamValidation::default();
    let start = format!("Start validating appID {} ", app_id);
    let finish = format!("AppID {} scheduler finished", app_id);
    for line in log.lines() {
        if line.contains(&start) { v = SteamValidation { started: true, ..Default::default() }; continue; }
        if !v.started || v.finished { continue; }
        if let Some(i) = line.find("Validation: ") {
            v.fixes.push(line[i + "Validation: ".len()..].trim().to_string());
        } else if line.contains(&finish) {
            v.finished = true;
            v.result = line.split("(result ").nth(1)
                .and_then(|r| r.split(',').next())
                .map(|r| r.trim_end_matches(')').trim().to_string());
        }
    }
    v
}

fn steam_validation(game_dir: &Path, from: u64) -> Option<SteamValidation> {
    use std::io::{Read, Seek, SeekFrom};
    let m = steam_manifest(game_dir)?;
    let mut f = fs::File::open(content_log(&m)?).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(from.min(len))).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    Some(parse_validation(&String::from_utf8_lossy(&buf), m.get("appid")?))
}

/// Il gioco è di Steam? Con quale appid, build e lingua. `None` se non lo è.
#[tauri::command(rename_all = "camelCase")]
pub async fn string_it_steam_state(game_path: String) -> Result<Option<SteamAppState>, String> {
    let dir = game_dir_checked(&game_path)?;
    tauri::async_runtime::spawn_blocking(move || steam_state(&dir)).await.map_err(|e| e.to_string())
}

/// Com'è andata la verifica di Steam iniziata dopo `log_offset`.
#[tauri::command(rename_all = "camelCase")]
pub async fn string_it_steam_validation(game_path: String, log_offset: u64) -> Result<Option<SteamValidation>, String> {
    let dir = game_dir_checked(&game_path)?;
    tauri::async_runtime::spawn_blocking(move || steam_validation(&dir, log_offset)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn write(p: &Path, content: &[u8]) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    }

    fn set_age(p: &Path, secs_after_epoch: u64) {
        let f = fs::File::options().write(true).open(p).unwrap();
        f.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + secs_after_epoch)).unwrap();
    }

    #[test]
    fn parked_checkpoint_comes_back_after_restore() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("ScarletHollow");
        let data = tmp.path().join("appdata");
        let rows = br#"[{"original":"a","translated":"b"},{"original":"c","translated":""}]"#;
        write(&root.join("gs_renpy_progress_it.json"), rows);
        // Senza altri file il ripristino toglierebbe la cartella rimasta vuota.
        write(&root.join("game/script.rpa"), b"x");
        assert_eq!(find_parked(&root, &data, "it"), None, "il checkpoint è ancora nel gioco");

        assert!(restore_all(&root, Some(&data)).errors.is_empty());
        assert_eq!(find_parked(&root, &data, "it").map(|p| p.rows), Some(1));
        assert_eq!(find_parked(&root, &data, "fr"), None);
        assert_eq!(find_parked(&root, &data, "../it"), None);

        reuse_parked(&root, &data, "it").unwrap();
        assert_eq!(fs::read(root.join("gs_renpy_progress_it.json")).unwrap(), rows);
        assert_eq!(find_parked(&root, &data, "it"), None);
    }

    fn methods(p: &RestoreProbe) -> Vec<String> {
        p.restorable.iter().map(|r| r.method.clone()).collect()
    }

    /// Heritage (25/12/2026): una patch finita sotto `Engine` va vista e tolta.
    #[test]
    fn string_it_restore_finds_unreal_patches_in_the_crash_reporter() {
        let tmp = tempfile::tempdir().unwrap();
        let game = tmp.path().join("Heritage");
        let data = tmp.path().join("appdata");
        let wrong = game.join("Engine/Programs/CrashReportClient/Content/Paks");
        write(&wrong.join("CrashReportClient.pak"), b"orig");
        write(&wrong.join("HorrorGame_GameStringer_it_P.pak"), b"patch");
        write(&game.join("HorrorGame/Content/Paks/HorrorGame-Windows.pak"), b"orig");

        assert_eq!(methods(&probe(&game, Some(&data))), vec![M_UNREAL.to_string()]);
        let report = restore_all(&game, Some(&data));
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert!(!wrong.join("HorrorGame_GameStringer_it_P.pak").exists());
        assert!(wrong.join("CrashReportClient.pak").exists());
        assert!(methods(&probe(&game, Some(&data))).is_empty());
    }

    #[test]
    fn string_it_restore_moves_session_out_of_the_game() {
        let tmp = tempfile::tempdir().unwrap();
        let game = tmp.path().join("DREAD FLATS");
        let data = tmp.path().join("appdata");
        write(&game.join("GameStringer/translation_session.json"), b"{\"entries\":[]}");
        write(&game.join("game.exe"), b"exe");

        assert_eq!(methods(&probe(&game, Some(&data))), vec![M_UNREAL.to_string()]);
        let report = restore_all(&game, Some(&data));
        assert!(report.errors.is_empty(), "{:?}", report.errors);

        // Il gioco torna com'era: niente cartella GameStringer, l'exe resta.
        assert!(!game.join("GameStringer").exists());
        assert!(game.join("game.exe").exists());
        // La sessione non è persa.
        let moved: Vec<_> = fs::read_dir(data.join("sessions/DREAD FLATS")).unwrap().flatten().collect();
        assert_eq!(moved.len(), 1);
        assert_eq!(fs::read(moved[0].path()).unwrap(), b"{\"entries\":[]}");
        assert!(probe(&game, Some(&data)).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_rpgmaker_takes_oldest_backup_and_probe_is_empty_after() {
        let g = tempfile::tempdir().unwrap();
        let map = g.path().join("www/data/Map001.json");
        write(&map, b"tradotto due volte");
        let baks = g.path().join("www/data/.gamestringer_backups");
        let first = baks.join("20260101_100000_Map001.json");
        let second = baks.join("20260102_100000_Map001.json");
        write(&first, b"originale");
        write(&second, b"tradotto una volta");
        set_age(&first, 10);
        set_age(&second, 20);
        // workflow generico: <file>.gs_bak, qui fatto dopo il primo backup
        let sys = g.path().join("www/data/System.json");
        write(&sys, b"sistema tradotto");
        write(&g.path().join("www/data/System.json.gs_bak"), b"sistema originale");

        let p = probe(g.path(), None);
        assert_eq!(methods(&p), vec![M_RPGMAKER]);

        let r = restore_all(g.path(), None);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(r.restored.len(), 1);
        assert_eq!(fs::read(&map).unwrap(), b"originale");
        assert_eq!(fs::read(&sys).unwrap(), b"sistema originale");
        assert!(!baks.exists(), "la cartella dei backup vuota va via");
        assert!(!g.path().join("www/data/System.json.gs_bak").exists());
        assert!(probe(g.path(), None).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_renpy_deletes_only_signed_files() {
        let g = tempfile::tempdir().unwrap();
        let game = g.path().join("game");
        write(&game.join("script.rpy"), b"label start:\n");
        write(&game.join("gs_language.rpy"), "# GameStringer — attivazione della lingua \"it\".\ninit 999 python:\n".as_bytes());
        write(&game.join("gs_language.rpyc"), b"compiled");
        let it = game.join("tl/it");
        write(&it.join("screens_it.rpy"), b"# Translation file for screens.rpy\n\ntranslate it strings:\n\n    old \"a\"\n    new \"b\"\n");
        write(&it.join("screens_it.rpyc"), b"compiled");
        write(&it.join(RENPY_FILTER_FILE), "# GameStringer — filtro traduzione dialoghi runtime per 'it'.\n".as_bytes());
        // file dell'utente nella stessa cartella e lingua del gioco: restano
        write(&it.join("mio.rpy"), b"translate it strings:\n");
        write(&game.join("tl/fr/common.rpy"), b"# TODO: Translation updated\n");

        assert_eq!(methods(&probe(g.path(), None)), vec![M_RENPY]);
        let r = restore_all(g.path(), None);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert!(!game.join("gs_language.rpy").exists());
        assert!(!game.join("gs_language.rpyc").exists());
        assert!(!it.join("screens_it.rpy").exists());
        assert!(!it.join("screens_it.rpyc").exists());
        assert!(!it.join(RENPY_FILTER_FILE).exists());
        assert!(it.join("mio.rpy").exists(), "file non nostro cancellato");
        assert!(game.join("tl/fr/common.rpy").exists());
        assert!(game.join("script.rpy").exists());
        assert!(probe(g.path(), None).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_renpy_clears_work_files_and_keeps_checkpoint() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("ScarletHollow");
        let data = tmp.path().join("appdata");
        write(&root.join("game/script.rpa"), b"archive");
        write(&root.join("GameStringer/rpa_src/game/script.rpy"), b"label start:\n");
        write(&root.join("gs_renpy_progress_it.json"), b"{\"done\":1}");

        assert_eq!(methods(&probe(&root, Some(&data))), vec![M_RENPY.to_string()]);
        let r = restore_all(&root, Some(&data));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert!(!root.join("GameStringer").exists(), "cartella di lavoro rimasta");
        assert!(!root.join("gs_renpy_progress_it.json").exists());
        assert!(root.join("game/script.rpa").exists());
        let kept: Vec<_> = fs::read_dir(data.join("checkpoints/ScarletHollow")).unwrap().flatten().collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(fs::read(kept[0].path()).unwrap(), b"{\"done\":1}");
        assert!(probe(&root, Some(&data)).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_renpy_work_dir_keeps_other_gamestringer_content() {
        let g = tempfile::tempdir().unwrap();
        write(&g.path().join("GameStringer/rpa_src/game/a.rpy"), b"x");
        write(&g.path().join("GameStringer/altro.txt"), b"utente");
        restore_all(g.path(), None);
        assert!(!g.path().join("GameStringer/rpa_src").exists());
        assert!(g.path().join("GameStringer/altro.txt").exists());
    }

    #[test]
    fn string_it_restore_godot_clears_work_dir_and_keeps_checkpoint() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Galley");
        let data = tmp.path().join("appdata");
        write(&root.join("galleyhouse.pck"), b"pck");
        write(&root.join("GameStringer/godot_pck/.godot/a.res"), b"x");
        write(&root.join("gamestringer_godot_it.json"), b"[]");
        write(&root.join("settings.json"), b"del gioco");

        assert_eq!(methods(&probe(&root, Some(&data))), vec![M_GODOT_PCK.to_string()]);
        let r = restore_all(&root, Some(&data));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert!(!root.join("GameStringer").exists());
        assert!(!root.join("gamestringer_godot_it.json").exists());
        assert!(root.join("settings.json").exists() && root.join("galleyhouse.pck").exists());
        assert_eq!(fs::read_dir(data.join("checkpoints/Galley")).unwrap().count(), 1);
    }

    #[test]
    fn string_it_restore_danganronpa_moves_checkpoint_out() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("DR1");
        let data = tmp.path().join("appdata");
        write(&root.join("dr1_data_us.wad"), b"patched");
        write(&root.join("dr1_data_us.wad.gsbackup"), b"original");
        write(&root.join("GameStringer_Translation/translations.json"), b"[]");

        assert_eq!(methods(&probe(&root, Some(&data))), vec![M_DANGANRONPA.to_string()]);
        let r = restore_all(&root, Some(&data));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(fs::read(root.join("dr1_data_us.wad")).unwrap(), b"original");
        assert!(!root.join("GameStringer_Translation").exists(), "cartella rimasta");
        let kept: Vec<_> = fs::read_dir(data.join("checkpoints/DR1")).unwrap().flatten().collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(fs::read(kept[0].path()).unwrap(), b"[]");
        assert!(probe(&root, Some(&data)).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_visionaire_moves_checkpoint_out() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("FM");
        let data = tmp.path().join("appdata");
        write(&root.join("data.vis"), b"vis");
        write(&root.join("gamestringer_ckpt_it.json"), b"{}");

        assert_eq!(methods(&probe(&root, Some(&data))), vec![M_VISIONAIRE.to_string()]);
        let r = restore_all(&root, Some(&data));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert!(!root.join("gamestringer_ckpt_it.json").exists());
        assert!(root.join("data.vis").exists());
        assert_eq!(fs::read_dir(data.join("checkpoints/FM")).unwrap().count(), 1);
    }

    #[test]
    fn string_it_restore_danganronpa_keeps_other_files_in_its_folder() {
        let g = tempfile::tempdir().unwrap();
        write(&g.path().join("GameStringer_Translation/translations.json"), b"[]");
        write(&g.path().join("GameStringer_Translation/note.txt"), b"utente");
        restore_all(g.path(), None);
        assert!(g.path().join("GameStringer_Translation/note.txt").exists());
    }

    #[test]
    fn string_it_restore_renpy_removes_tl_folder_it_created() {
        let g = tempfile::tempdir().unwrap();
        let it = g.path().join("game/tl/it");
        write(&it.join(RENPY_FILTER_FILE), "# GameStringer — filtro traduzione dialoghi runtime per 'it'.\n".as_bytes());
        restore_all(g.path(), None);
        assert!(!it.exists());
        assert!(g.path().join("game/tl").exists(), "si pota solo fin dove c'erano file nostri");
    }

    #[test]
    fn string_it_restore_gamemaker_restores_backups_and_leaves_exe_bak_manual() {
        let g = tempfile::tempdir().unwrap();
        let root = g.path();
        write(&root.join("data.win"), b"patched");
        write(&root.join("data.win.bak"), b"original");
        // Dal 16/12/2026 (FN-02) si scrive nel file inglese; i giri vecchi nel giapponese.
        write(&root.join("lang/lang_en.json"), b"{\"a\":\"italiano\"}");
        write(&root.join("lang/lang_en.json.bak"), b"{\"a\":\"english\"}");
        write(&root.join("lang/lang_ja.json"), b"{\"a\":\"tradotto\"}");
        write(&root.join("lang/lang_ja.json.bak"), b"{\"a\":\"jp\"}");
        write(&root.join("language/engLanguage/a.jn"), b"tradotto");
        write(&root.join("language/engLanguage.bak/a.jn"), b"english");
        write(&root.join("Game.exe"), b"exe");
        write(&root.join("Game.exe.bak"), b"exe steamless");

        let p = probe(root, None);
        assert_eq!(methods(&p), vec![M_GAMEMAKER]);
        assert_eq!(p.manual.len(), 1);

        let r = restore_all(root, None);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(fs::read(root.join("data.win")).unwrap(), b"original");
        assert_eq!(fs::read(root.join("lang/lang_ja.json")).unwrap(), b"{\"a\":\"jp\"}");
        assert_eq!(fs::read(root.join("lang/lang_en.json")).unwrap(), b"{\"a\":\"english\"}");
        assert_eq!(fs::read(root.join("language/engLanguage/a.jn")).unwrap(), b"english");
        assert!(!root.join("data.win.bak").exists());
        assert!(!root.join("language/engLanguage.bak").exists());
        // l'EXE non si tocca: non è provato nostro
        assert_eq!(fs::read(root.join("Game.exe")).unwrap(), b"exe");
        assert!(root.join("Game.exe.bak").exists());
        assert_eq!(r.skipped.len(), 1);

        let after = probe(root, None);
        assert!(after.restorable.is_empty());
    }

    #[test]
    fn string_it_restore_visionaire_restores_and_consumes_backup() {
        let g = tempfile::tempdir().unwrap();
        let vis = g.path().join("game.vis");
        write(&vis, b"patched");
        write(&g.path().join("game.vis.gs_bak"), b"original");
        assert_eq!(methods(&probe(g.path(), None)), vec![M_VISIONAIRE]);
        let r = restore_all(g.path(), None);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(fs::read(&vis).unwrap(), b"original");
        assert!(probe(g.path(), None).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_godot_pck_truncates_back_to_the_original() {
        let g = tempfile::tempdir().unwrap();
        let root = g.path();
        let original = super::super::godot_patcher::test_pck_bytes();
        let pck = root.join("game.pck");
        write(&pck, &original);
        assert!(probe(root, None).restorable.is_empty());
        super::super::godot_patcher::test_patch_pck(&pck);
        assert_ne!(fs::read(&pck).unwrap(), original);
        assert_eq!(methods(&probe(root, None)), vec![M_GODOT_PCK]);
        let r = restore_all(root, None);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(fs::read(&pck).unwrap(), original);
        assert!(probe(root, None).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_hendrix_and_danganronpa() {
        let g = tempfile::tempdir().unwrap();
        let root = g.path();
        write(&root.join("www/data/game_messages.csv"), b"Original,it\nHi,Ciao\n");
        write(&root.join("www/data/game_messages.csv.gsbak"), b"Original\nHi\n");
        write(&root.join("www/js/plugins.js"), b"var $plugins = [{\"status\":true}];");
        write(&root.join("www/js/plugins.js.gsbak"), b"var $plugins = [{\"status\":false}];");
        write(&root.join("dr1_data_us.wad"), b"tradotto");
        write(&root.join("dr1_data_us.wad.gsbackup"), b"originale");
        write(&root.join("dr1_data_us.wad.gsnew"), b"mezzo");

        assert_eq!(methods(&probe(root, None)), vec![M_HENDRIX, M_DANGANRONPA]);
        let r = restore_all(root, None);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(fs::read(root.join("www/data/game_messages.csv")).unwrap(), b"Original\nHi\n");
        assert_eq!(fs::read(root.join("www/js/plugins.js")).unwrap(), b"var $plugins = [{\"status\":false}];");
        assert_eq!(fs::read(root.join("dr1_data_us.wad")).unwrap(), b"originale");
        assert!(!root.join("dr1_data_us.wad.gsnew").exists());
        assert!(probe(root, None).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_workflow_needs_proof_of_injection() {
        let g = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let root = g.path();
        write(&root.join("text/ui.txt"), b"Start = Inizia");
        write(&root.join("text/updated.txt"), b"new game version");
        let exec = "exec_1700000000";
        write(&data.path().join("backups").join(exec).join("text/ui.txt"), b"Start = Start");
        write(&data.path().join("backups").join(exec).join("text/updated.txt"), b"old game version");
        for (file, tr) in [("ui", "Inizia"), ("updated", "Tradotto")] {
            let json = serde_json::json!({
                "source_file": root.join(format!("text/{file}.txt")).to_string_lossy(),
                "translations": [{"original": "x", "translated": tr}],
            });
            write(
                &data.path().join("translations").join(exec).join(format!("text/{file}.gs_translations.json")),
                json.to_string().as_bytes(),
            );
        }

        let p = probe(root, Some(data.path()));
        assert_eq!(p.restorable, vec![MethodDetail { method: M_WORKFLOW.into(), detail: "text/ui.txt".into() }]);
        let r = restore_all(root, Some(data.path()));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert_eq!(fs::read(root.join("text/ui.txt")).unwrap(), b"Start = Start");
        // nessuna traduzione dentro: è un aggiornamento del gioco, non si tocca
        assert_eq!(fs::read(root.join("text/updated.txt")).unwrap(), b"new game version");
        assert!(probe(root, Some(data.path())).restorable.is_empty());
    }

    #[test]
    fn string_it_restore_xunity_is_manual_and_untouched() {
        let g = tempfile::tempdir().unwrap();
        let cfg = g.path().join("BepInEx/config/AutoTranslatorConfig.ini");
        write(&cfg, b"[General]");
        write(&g.path().join("BepInEx/plugins/MyMod.dll"), b"mod");
        let p = probe(g.path(), None);
        assert!(p.restorable.is_empty());
        assert_eq!(p.manual[0].method, M_XUNITY);
        let r = restore_all(g.path(), None);
        assert!(r.restored.is_empty());
        assert!(cfg.exists() && g.path().join("BepInEx/plugins/MyMod.dll").exists());
    }

    #[test]
    fn string_it_restore_xunity_with_marker_removes_only_what_we_added() {
        let g = tempfile::tempdir().unwrap();
        write(&g.path().join("BepInEx/plugins/XUnity.AutoTranslator/x.dll"), b"x");
        write(&g.path().join("winhttp.dll"), b"x");
        write(&g.path().join("doorstop_config.ini"), b"x");
        write(&g.path().join("Game.exe"), b"game");
        write(
            &g.path().join("BepInEx/gamestringer_owned.json"),
            br#"{"added":["BepInEx","winhttp.dll","doorstop_config.ini","..","Game_Data/x","missing.txt"]}"#,
        );
        let p = probe(g.path(), None);
        assert!(p.manual.is_empty());
        assert_eq!(p.restorable.len(), 1);
        let r = restore_all(g.path(), None);
        assert_eq!(r.restored.len(), 1);
        assert!(!g.path().join("BepInEx").exists());
        assert!(!g.path().join("winhttp.dll").exists() && !g.path().join("doorstop_config.ini").exists());
        assert_eq!(fs::read(g.path().join("Game.exe")).unwrap(), b"game");
    }

    #[test]
    fn string_it_restore_xunity_marker_without_bepinex_stays_manual() {
        let g = tempfile::tempdir().unwrap();
        write(&g.path().join("BepInEx/config/AutoTranslatorConfig.ini"), b"[General]");
        write(&g.path().join("BepInEx/gamestringer_owned.json"), br#"{"added":["winhttp.dll"]}"#);
        let p = probe(g.path(), None);
        assert!(p.restorable.is_empty());
        assert_eq!(p.manual[0].method, M_XUNITY);
    }

    #[test]
    fn string_it_restore_untouched_game_has_nothing() {
        let g = tempfile::tempdir().unwrap();
        write(&g.path().join("data.win"), b"x");
        write(&g.path().join("www/data/.gamestringer_backups/notes.txt"), b"x");
        let p = probe(g.path(), None);
        assert!(p.restorable.is_empty() && p.manual.is_empty());
    }

    #[test]
    fn string_it_restore_relative_under_ignores_case_and_separators() {
        let game = Path::new("C:\\Games\\My Game");
        assert_eq!(relative_under("c:/games/my game/a/b.txt", game), Some(PathBuf::from("a").join("b.txt")));
        assert_eq!(relative_under("C:\\Games\\My Game2\\a.txt", game), None);
        assert_eq!(strip_backup_timestamp("20260101_100000_Map001.json"), Some("Map001.json"));
        assert_eq!(strip_backup_timestamp("notes.txt"), None);
    }

    #[test]
    fn steam_manifest_gives_appid_language_and_install_state() {
        let tmp = tempfile::tempdir().unwrap();
        let apps = tmp.path().join("steamapps");
        let game = apps.join("common").join("Look Outside");
        fs::create_dir_all(&game).unwrap();
        write(&apps.join("appmanifest_1.acf"), b"\"AppState\"\n{\n\t\"appid\"\t\t\"1\"\n\t\"installdir\"\t\t\"Other\"\n}\n");
        write(&apps.join("appmanifest_3373660.acf"), b"\"AppState\"\n{\n\t\"appid\"\t\t\"3373660\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"Look Outside\"\n\t\"buildid\"\t\t\"22797627\"\n\t\"InstalledDepots\"\n\t{\n\t\t\"3373661\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"9\"\n\t\t}\n\t}\n\t\"UserConfig\"\n\t{\n\t\t\"language\"\t\t\"english\"\n\t}\n}\n");
        let s = steam_state(&game).unwrap();
        assert_eq!(s.app_id, "3373660");
        assert_eq!(s.build_id.as_deref(), Some("22797627"));
        assert_eq!(s.language.as_deref(), Some("english"));
        assert!(s.fully_installed);
        assert!(steam_state(&tmp.path().join("NotSteam")).is_none());
        let unc = BTreeMap::from([("LauncherPath".to_string(), "\\\\\\\\host\\\\share\\\\steam.exe".to_string())]);
        assert!(content_log(&unc).is_none());
        for bad in ["\\\\/host/share/steam.exe", "/\\host\\share\\steam.exe", "\\\\?\\UNC\\host\\s\\steam.exe"] {
            let m = BTreeMap::from([("LauncherPath".to_string(), bad.to_string())]);
            assert!(content_log(&m).is_none(), "{bad}");
        }
        let other = BTreeMap::from([("LauncherPath".to_string(), tmp.path().join("evil.exe").display().to_string())]);
        assert!(content_log(&other).is_none());
    }

    #[test]
    fn validation_is_read_from_the_content_log() {
        // Righe vere di content_log.txt (Look Outside, 16/12/2026), più un altro gioco.
        let log = "[x] Start validating appID 9 on BuildID 1\n\
[x] AppID 9 scheduler finished : removed from schedule (result No Error, state 0xc)\n\
[2026-12-16 12:48:56] Start validating appID 3373660 on BuildID 22797627\n\
[2026-12-16 12:48:57] Validation: truncated unwanted 5548 bytes from file \"debug.log\"  \n\
[2026-12-16 12:48:59] AppID 3373660 scheduler finished : removed from schedule (result No Error, state 0xc) \n";
        let v = parse_validation(log, "3373660");
        assert!(v.started && v.finished);
        assert_eq!(v.result.as_deref(), Some("No Error"));
        assert_eq!(v.fixes, vec!["truncated unwanted 5548 bytes from file \"debug.log\"".to_string()]);
        let running = parse_validation("[x] Start validating appID 3373660 on BuildID 1\n", "3373660");
        assert!(running.started && !running.finished);
        assert_eq!(parse_validation("", "3373660"), SteamValidation::default());
    }
}
