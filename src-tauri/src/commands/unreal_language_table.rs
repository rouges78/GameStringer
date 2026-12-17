//! Metodo `unreal-language-table` di String it: giochi Unreal che tengono i
//! testi in un DataTable con un campo FText per lingua, invece che nei
//! `.locres` (DREAD FLATS, 17/12/2026: menu, opzioni e note in `多语言` e
//! `DT_noteDetails`, nessun `.locres` del gioco).
//!
//! Il gioco mostra il campo della lingua scelta; se la nostra lingua non c'è,
//! si scrive la traduzione nel campo inglese e il giocatore tiene l'inglese.
//!
//! Passi:
//! 1. si cercano i DataTable nei contenitori IoStore leggendo solo
//!    l'intestazione di ogni pacchetto (`scan_packages_with`);
//! 2. si tengono quelli in cui ogni riga è fatta solo di FText, in almeno due
//!    scritture diverse, con un campo riconoscibile come inglese;
//! 3. `retoc to-legacy` li converte, qui si riscrive il campo, `retoc to-zen`
//!    li rimette in un contenitore `_P` che sostituisce gli originali.
//!
//! Prima di installare si controlla che `retoc to-zen` riproduca i pacchetti
//! originali byte per byte (su DREAD FLATS lo fa): se no la versione del
//! motore è sbagliata e non si scrive nulla. Il ripristino è quello di tutti
//! i `_P` di GameStringer (`string_it_restore::scan_unreal`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::process_util::no_window_command;

const DATA_TABLE_CLASS: &str = "/Script/Engine.DataTable";
const MAX_ROWS: i32 = 100_000;
const MAX_FSTRING: i32 = 1 << 20;

// ─────────────────────────────────────────────────────────────────────────────
// Lettura del DataTable (proprietà unversioned, righe di sole FText)
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Cell {
    /// Indice del campo nella struttura della riga.
    pub schema: u32,
    /// FText con storia Base (ha un testo sorgente); altrimenti vuota (None).
    pub base: bool,
    pub key: String,
    pub src: String,
    /// Dove sta l'FString del testo sorgente, per sostituirla.
    pub src_at: usize,
    pub src_end: usize,
}

#[derive(Debug, Clone)]
pub(crate) struct Table {
    pub rows: Vec<Vec<Cell>>,
    pub end: usize,
}

fn u16_at(b: &[u8], p: usize) -> Option<u16> {
    b.get(p..p + 2).map(|s| u16::from_le_bytes([s[0], s[1]]))
}
fn u32_at(b: &[u8], p: usize) -> Option<u32> {
    b.get(p..p + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}
fn i32_at(b: &[u8], p: usize) -> Option<i32> {
    u32_at(b, p).map(|v| v as i32)
}
fn i64_at(b: &[u8], p: usize) -> Option<i64> {
    b.get(p..p + 8).map(|s| i64::from_le_bytes(s.try_into().unwrap()))
}

/// FString di Unreal: lunghezza col terminatore; positiva = Latin-1, negativa = UTF-16.
fn read_fstring(b: &[u8], p: usize) -> Option<(String, usize)> {
    let n = i32_at(b, p)?;
    if n == 0 {
        return Some((String::new(), p + 4));
    }
    if n > 0 {
        if n > MAX_FSTRING {
            return None;
        }
        let end = p + 4 + n as usize;
        let s = b.get(p + 4..end)?;
        if *s.last()? != 0 {
            return None;
        }
        return Some((s[..s.len() - 1].iter().map(|&c| c as char).collect(), end));
    }
    let n = n.checked_neg()?;
    if n > MAX_FSTRING {
        return None;
    }
    let end = p + 4 + 2 * n as usize;
    let s = b.get(p + 4..end)?;
    let units: Vec<u16> = s.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    if *units.last()? != 0 {
        return None;
    }
    Some((String::from_utf16(&units[..units.len() - 1]).ok()?, end))
}

/// FString da scrivere: ASCII resta ANSI, il resto va in UTF-16 (gli accenti
/// in ANSI sarebbero Latin-1, non UTF-8).
fn encode_fstring(s: &str) -> Vec<u8> {
    let mut out = Vec::new();
    if s.is_ascii() {
        out.extend_from_slice(&((s.len() + 1) as i32).to_le_bytes());
        out.extend_from_slice(s.as_bytes());
        out.push(0);
    } else {
        let units: Vec<u16> = s.encode_utf16().chain(std::iter::once(0)).collect();
        out.extend_from_slice(&(-(units.len() as i32)).to_le_bytes());
        for u in units {
            out.extend_from_slice(&u.to_le_bytes());
        }
    }
    out
}

fn read_ftext(b: &[u8], p: usize, schema: u32) -> Option<(Cell, usize)> {
    let hist = *b.get(p + 4)? as i8;
    let mut q = p + 5;
    match hist {
        0 => {
            q = read_fstring(b, q)?.1; // namespace
            let (key, e) = read_fstring(b, q)?;
            let (src, end) = read_fstring(b, e)?;
            Some((Cell { schema, base: true, key, src, src_at: e, src_end: end }, end))
        }
        -1 => {
            let has_culture_invariant = u32_at(b, q)?;
            q += 4;
            if has_culture_invariant != 0 {
                q = read_fstring(b, q)?.1;
            }
            Some((Cell { schema, base: false, key: String::new(), src: String::new(), src_at: q, src_end: q }, q))
        }
        _ => None,
    }
}

/// Intestazione delle proprietà unversioned: quali campi seguono e quali
/// sono zero (omessi). La maschera degli zeri copre solo i frammenti che li
/// hanno, come `FUnversionedHeader::Load`.
fn read_header(b: &[u8], mut p: usize) -> Option<(usize, Vec<(u32, bool)>)> {
    let mut frags: Vec<(u32, bool, u32)> = Vec::new();
    loop {
        let v = u16_at(b, p)?;
        p += 2;
        frags.push(((v & 0x7f) as u32, v & 0x80 != 0, (v >> 9) as u32));
        if v & 0x100 != 0 {
            break;
        }
        if frags.len() > 256 {
            return None;
        }
    }
    let masked: usize = frags.iter().filter(|f| f.1).map(|f| f.2 as usize).sum();
    let mut mask = Vec::new();
    if masked > 0 {
        let n = if masked <= 8 { 1 } else if masked <= 16 { 2 } else { 4 * masked.div_ceil(32) };
        let bytes = b.get(p..p + n)?;
        p += n;
        mask = (0..masked).map(|i| (bytes[i / 8] >> (i % 8)) & 1 == 1).collect();
    }
    let (mut fields, mut schema, mut bit) = (Vec::new(), 0u32, 0usize);
    for (skip, zeroes, num) in frags {
        schema += skip;
        for _ in 0..num {
            let zero = if zeroes { let z = mask[bit]; bit += 1; z } else { false };
            fields.push((schema, zero));
            schema += 1;
        }
    }
    Some((p, fields))
}

/// Il DataTable nei dati dell'export (il `.uexp` legacy, o un pacchetto Zen
/// dopo `HeaderSize`). `None` se la forma non è quella attesa: proprietà del
/// DataTable con il solo RowStruct, righe fatte solo di FText.
pub(crate) fn parse_table(b: &[u8]) -> Option<Table> {
    let (mut p, fields) = read_header(b, 0)?;
    if fields.iter().filter(|f| !f.1).count() != 1 {
        return None;
    }
    p += 4; // RowStruct: indice di un oggetto importato
    match u32_at(b, p)? {
        0 => p += 4,
        1 => p += 4 + 16, // GUID dell'oggetto
        _ => return None,
    }
    let num_rows = i32_at(b, p)?;
    if !(0..=MAX_ROWS).contains(&num_rows) {
        return None;
    }
    p += 4;
    let mut rows = Vec::with_capacity(num_rows as usize);
    for _ in 0..num_rows {
        p += 8; // nome della riga (FName)
        let (q, fields) = read_header(b, p)?;
        p = q;
        let mut cells = Vec::new();
        for (schema, zero) in fields {
            if zero {
                continue;
            }
            let (cell, q) = read_ftext(b, p, schema)?;
            p = q;
            cells.push(cell);
        }
        rows.push(cells);
    }
    Some(Table { rows, end: p })
}

/// La tabella di un pacchetto Zen: i dati dell'export partono da `HeaderSize`.
/// Dopo l'export restano al più pochi byte (4 su DREAD FLATS).
pub(crate) fn parse_zen_table(pkg: &[u8]) -> Option<Table> {
    let hs = u32_at(pkg, 4)? as usize;
    let data = pkg.get(hs..)?;
    let t = parse_table(data)?;
    (data.len() - t.end <= 8).then_some(t)
}

// ─────────────────────────────────────────────────────────────────────────────
// Quale campo è l'inglese
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Script {
    Latin,
    Han,
    Kana,
    Hangul,
    Cyrillic,
    Thai,
    Other,
}

fn script_of(text: &str) -> Option<Script> {
    let mut counts: HashMap<Script, usize> = HashMap::new();
    for c in text.chars().filter(|c| c.is_alphabetic()) {
        let s = match c as u32 {
            0x41..=0x24F => Script::Latin,
            0x3040..=0x30FF => Script::Kana,
            0x4E00..=0x9FFF | 0x3400..=0x4DBF => Script::Han,
            0xAC00..=0xD7AF | 0x1100..=0x11FF => Script::Hangul,
            0x400..=0x4FF => Script::Cyrillic,
            0xE00..=0xE7F => Script::Thai,
            _ => Script::Other,
        };
        *counts.entry(s).or_default() += 1;
    }
    // Il giapponese mescola kanji e kana: un po' di kana basta.
    let total: usize = counts.values().sum();
    if counts.get(&Script::Kana).is_some_and(|&k| k * 10 >= total && k > 0) {
        return Some(Script::Kana);
    }
    counts.into_iter().max_by_key(|&(_, n)| n).map(|(s, _)| s)
}

/// Parole che compaiono in testi inglesi, frasi e menu.
const EN_WORDS: &[&str] = &[
    "the", "and", "you", "to", "of", "is", "in", "it", "for", "this", "that", "with", "not", "are", "was", "my",
    "your", "have", "be", "on", "off", "play", "continue", "options", "settings", "exit", "quit", "back", "yes",
    "no", "volume", "quality", "resolution", "language", "start", "new", "game", "load", "save", "display",
    "high", "low", "medium", "sound", "music", "mouse", "sensitivity", "brightness",
];

#[derive(Debug, Clone)]
struct FieldStats {
    schema: u32,
    texts: usize,
    script: Option<Script>,
    ascii_share: f32,
    en_hits: usize,
}

fn field_stats(t: &Table) -> Vec<FieldStats> {
    let mut by: HashMap<u32, Vec<&str>> = HashMap::new();
    for row in &t.rows {
        for c in row.iter().filter(|c| c.base && c.src.chars().any(char::is_alphabetic)) {
            by.entry(c.schema).or_default().push(&c.src);
        }
    }
    let mut out: Vec<FieldStats> = by
        .into_iter()
        .map(|(schema, texts)| {
            let joined = texts.join(" ");
            let ascii = texts.iter().filter(|t| t.is_ascii()).count();
            let en_hits = joined
                .split(|c: char| !c.is_alphabetic())
                .filter(|w| EN_WORDS.contains(&w.to_lowercase().as_str()))
                .count();
            FieldStats { schema, texts: texts.len(), script: script_of(&joined), ascii_share: ascii as f32 / texts.len() as f32, en_hits }
        })
        .collect();
    out.sort_by_key(|f| f.schema);
    out
}

/// Il campo inglese di una tabella multilingue, se si riconosce senza dubbi:
/// almeno due scritture diverse fra i campi, e fra quelli latini uno con più
/// parole inglesi di tutti gli altri e quasi tutto ASCII.
fn english_field(t: &Table) -> Option<u32> {
    if t.rows.len() < 2 {
        return None;
    }
    let half = t.rows.len().div_ceil(2);
    let stats: Vec<FieldStats> = field_stats(t).into_iter().filter(|f| f.texts >= half).collect();
    let scripts: std::collections::HashSet<_> = stats.iter().filter_map(|f| f.script).collect();
    if stats.len() < 2 || scripts.len() < 2 {
        return None;
    }
    let mut latin: Vec<&FieldStats> = stats.iter().filter(|f| f.script == Some(Script::Latin)).collect();
    latin.sort_by(|a, b| b.en_hits.cmp(&a.en_hits).then(b.ascii_share.total_cmp(&a.ascii_share)));
    let best = latin.first()?;
    let clear = latin.get(1).map_or(true, |second| best.en_hits > second.en_hits);
    (clear && best.en_hits > 0 && best.ascii_share >= 0.9).then_some(best.schema)
}

// ─────────────────────────────────────────────────────────────────────────────
// Scrittura nella coppia legacy (.uasset + .uexp)
// ─────────────────────────────────────────────────────────────────────────────

/// SerialSize della sola export (seguito da SerialOffset = dimensione del
/// `.uasset`) e BulkDataStartOffset (= dimensione totale − 4), trovati per
/// valore: esattamente uno ciascuno, o si rifiuta.
fn find_size_fields(uasset: &[u8], uexp_len: usize) -> Result<(usize, usize), String> {
    let total = (uasset.len() + uexp_len) as i64;
    let serial: Vec<usize> = (0..uasset.len().saturating_sub(15))
        .filter(|&i| i64_at(uasset, i) == Some(uexp_len as i64 - 4) && i64_at(uasset, i + 8) == Some(uasset.len() as i64))
        .collect();
    let bulk: Vec<usize> = (0..uasset.len().saturating_sub(7)).filter(|&i| i64_at(uasset, i) == Some(total - 4)).collect();
    if serial.len() != 1 {
        return Err(format!("SerialSize trovato {} volte: serve una sola export", serial.len()));
    }
    if bulk.len() != 1 {
        return Err(format!("BulkDataStartOffset trovato {} volte", bulk.len()));
    }
    Ok((serial[0], bulk[0]))
}

#[derive(Debug)]
pub(crate) struct Written {
    pub uasset: Vec<u8>,
    pub uexp: Vec<u8>,
    pub changed: usize,
}

/// Sostituisce il testo del campo `field` di ogni riga con `map[testo]`.
/// Rilegge il risultato e rifiuta se un altro campo è cambiato.
pub(crate) fn write_field(uasset: &[u8], uexp: &[u8], field: u32, map: &HashMap<String, String>) -> Result<Written, String> {
    let t = parse_table(uexp).ok_or("la tabella legacy non si legge")?;
    if t.end + 4 != uexp.len() {
        return Err(format!("la tabella finisce a {} ma i dati sono {}", t.end, uexp.len() - 4));
    }
    let (serial_at, bulk_at) = find_size_fields(uasset, uexp.len())?;

    let mut out = Vec::with_capacity(uexp.len() + 4096);
    let (mut cursor, mut changed) = (0usize, 0usize);
    for row in &t.rows {
        let Some(c) = row.iter().find(|c| c.schema == field && c.base) else { continue };
        let Some(tr) = map.get(&c.src) else { continue };
        out.extend_from_slice(&uexp[cursor..c.src_at]);
        out.extend_from_slice(&encode_fstring(tr));
        cursor = c.src_end;
        if *tr != c.src {
            changed += 1;
        }
    }
    out.extend_from_slice(&uexp[cursor..]);

    let delta = out.len() as i64 - uexp.len() as i64;
    let mut ua = uasset.to_vec();
    for at in [serial_at, bulk_at] {
        let v = i64_at(uasset, at).unwrap_or(0) + delta;
        ua[at..at + 8].copy_from_slice(&v.to_le_bytes());
    }

    let t2 = parse_table(&out).ok_or("la tabella scritta non si rilegge")?;
    if t2.end + 4 != out.len() || t2.rows.len() != t.rows.len() {
        return Err("la tabella scritta non torna alla sua dimensione".into());
    }
    for (r1, r2) in t.rows.iter().zip(&t2.rows) {
        for c in r1 {
            let want = if c.schema == field && c.base { map.get(&c.src).unwrap_or(&c.src) } else { &c.src };
            let ok = r2.iter().any(|d| d.schema == c.schema && d.key == c.key && d.src == *want);
            if !ok {
                return Err(format!("dopo la scrittura il campo {} di una riga è diverso", c.schema));
            }
        }
    }
    Ok(Written { uasset: ua, uexp: out, changed })
}

// ─────────────────────────────────────────────────────────────────────────────
// Ricerca nel gioco
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct Found {
    /// Percorso nel contenitore, es. `../../../project_A/Content/x/多语言.uasset`.
    path: String,
    package: Vec<u8>,
    table: Table,
    field: u32,
}

fn find_tables(game_dir: &Path) -> (Vec<Found>, super::unreal_iostore::PackageScan) {
    let class = super::unreal_iostore::script_import_index(DATA_TABLE_CLASS);
    let mut found = Vec::new();
    let scan = super::unreal_iostore::scan_packages_with(game_dir, class, |path, package| {
        let Some(table) = parse_zen_table(&package) else { return };
        let Some(field) = english_field(&table) else { return };
        found.push(Found { path: path.to_string(), package, table, field });
    });
    (found, scan)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Entry {
    pub key: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct TableInfo {
    pub path: String,
    pub rows: usize,
    pub languages: usize,
    pub texts: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Probe {
    pub tables: Vec<TableInfo>,
    pub entries: Vec<Entry>,
    pub source_language: String,
    /// La lingua da tenere in gioco per vedere la traduzione.
    pub select_language: String,
    pub packages_scanned: usize,
}

fn entry_key(path: &str, row: usize) -> String {
    format!("{}#{}", path, row)
}

fn probe(game_dir: &Path) -> Result<Probe, String> {
    let (found, scan) = find_tables(game_dir);
    if found.is_empty() {
        return Err(format!(
            "nessuna tabella delle lingue fra i DataTable del gioco ({} pacchetti guardati, {} DataTable letti, {} illeggibili)",
            scan.packages, scan.matched, scan.unreadable
        ));
    }
    let mut tables = Vec::new();
    let mut entries = Vec::new();
    for f in &found {
        let mut texts = 0;
        for (i, row) in f.table.rows.iter().enumerate() {
            if let Some(c) = row.iter().find(|c| c.schema == f.field && c.base && c.src.chars().any(char::is_alphabetic)) {
                entries.push(Entry { key: entry_key(&f.path, i), text: c.src.clone() });
                texts += 1;
            }
        }
        let languages = field_stats(&f.table).len();
        tables.push(TableInfo { path: f.path.clone(), rows: f.table.rows.len(), languages, texts });
    }
    log::info!("🌐 tabelle delle lingue: {} ({} testi) su {} pacchetti", tables.len(), entries.len(), scan.packages);
    Ok(Probe {
        tables,
        entries,
        source_language: "en".into(),
        select_language: "English".into(),
        packages_scanned: scan.packages,
    })
}

// ─────────────────────────────────────────────────────────────────────────────
// Versione del motore, retoc, contenitore _P
// ─────────────────────────────────────────────────────────────────────────────

/// `UE5_3` dall'eseguibile Shipping (`++UE5+Release-5.3` in UTF-16). Senza,
/// `to-zen` scriverebbe un formato che il gioco può rifiutare: si rinuncia.
pub(crate) fn ue_version(game_dir: &Path) -> Option<String> {
    let needle: Vec<u8> = "++UE".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    let exes = walkdir::WalkDir::new(game_dir)
        .max_depth(5)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .filter(|e| {
            let n = e.file_name().to_string_lossy().to_lowercase();
            n.ends_with("-shipping.exe") || n.ends_with("-win64-shipping.exe")
        })
        .map(|e| e.into_path());
    for exe in exes {
        let Ok(bytes) = fs::read(&exe) else { continue };
        let mut from = 0;
        while let Some(i) = bytes[from..].windows(needle.len()).position(|w| w == needle.as_slice()) {
            let at = from + i;
            let units: Vec<u16> = bytes[at..(at + 80).min(bytes.len())].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            let s = String::from_utf16_lossy(&units);
            // "++UE5+Release-5.3-CL-..." → (5, 3)
            if let Some(rel) = s.split("+Release-").nth(1) {
                let mut parts = rel.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty());
                if let (Some(major), Some(minor)) = (parts.next(), parts.next()) {
                    return Some(format!("UE{}_{}", major, minor));
                }
            }
            from = at + needle.len();
        }
    }
    None
}

fn retoc(exe: &Path, args: &[&std::ffi::OsStr]) -> Result<(), String> {
    let out = no_window_command(exe).args(args).output().map_err(|e| format!("retoc: {}", e))?;
    if !out.status.success() {
        return Err(format!("retoc {:?} exit {}: {}", args.first(), out.status.code().unwrap_or(-1), String::from_utf8_lossy(&out.stderr)));
    }
    Ok(())
}

/// `../../../project_A/Content/x/y.uasset` → `project_A/Content/x/y.uasset`
fn rel_path(path: &str) -> &str {
    path.trim_start_matches("../")
}

/// Il nome che `retoc --filter` riconosce: il percorso dopo `Content/`, senza estensione.
fn retoc_filter(path: &str) -> String {
    let rel = rel_path(path);
    let after = rel.split_once("/Content/").map_or(rel, |(_, a)| a);
    after.trim_end_matches(".uasset").to_string()
}

fn copy_pair(from_root: &Path, to_root: &Path, rel: &str) -> Result<(), String> {
    for ext in ["uasset", "uexp"] {
        let rel_file = Path::new(rel).with_extension(ext);
        let to = to_root.join(&rel_file);
        fs::create_dir_all(to.parent().unwrap()).map_err(|e| e.to_string())?;
        fs::copy(from_root.join(&rel_file), &to).map_err(|e| format!("{}: {}", rel_file.display(), e))?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct ApplyReport {
    pub strings_replaced: usize,
    pub tables_changed: usize,
    pub files: Vec<String>,
    pub select_language: String,
    pub ue_version: String,
}

/// Tiene da parte i nostri `_P` già installati mentre retoc legge i
/// contenitori del gioco, e alla fine li rimette, tranne quelli sostituiti
/// dal contenitore nuovo (stesso nome).
struct Aside {
    moved: Vec<(PathBuf, PathBuf)>,
}

impl Aside {
    fn take(paks: &Path, into: &Path) -> Result<Self, String> {
        fs::create_dir_all(into).map_err(|e| e.to_string())?;
        let mut aside = Aside { moved: Vec::new() };
        for e in fs::read_dir(paks).map_err(|e| e.to_string())?.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let ours = name.contains("GameStringer") && (name.ends_with("_P.pak") || name.ends_with("_P.utoc") || name.ends_with("_P.ucas"));
            if ours {
                let to = into.join(&name);
                fs::copy(e.path(), &to).map_err(|err| format!("{}: {}", name, err))?;
                fs::remove_file(e.path()).map_err(|err| format!("{}: {}", name, err))?;
                aside.moved.push((e.path(), to));
            }
        }
        Ok(aside)
    }
}

impl Drop for Aside {
    fn drop(&mut self) {
        for (orig, saved) in &self.moved {
            if !orig.exists() {
                if let Err(e) = fs::copy(saved, orig) {
                    log::error!("non si è potuto rimettere {}: {}", orig.display(), e);
                }
            }
        }
    }
}

fn apply(retoc_exe: &Path, game_dir: &Path, target_lang: &str, translations: &HashMap<String, String>) -> Result<ApplyReport, String> {
    super::path_guard::ensure_write_allowed(game_dir)?;
    let lang: String = target_lang.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    if lang.is_empty() {
        return Err("lingua di destinazione non valida".into());
    }
    let ue = ue_version(game_dir).ok_or("versione di Unreal non trovata nell'eseguibile: non si sa per quale formato scrivere")?;
    let (found, _) = find_tables(game_dir);
    let work: Vec<&Found> = found
        .iter()
        .filter(|f| (0..f.table.rows.len()).any(|i| translations.contains_key(&entry_key(&f.path, i))))
        .collect();
    if work.is_empty() {
        return Err("nessuna traduzione corrisponde alle tabelle del gioco".into());
    }

    let paks = super::unreal_localization::find_paks_dir(game_dir).ok_or("cartella Paks non trovata")?;
    let project = super::unreal_localization::find_project_name(game_dir).unwrap_or_else(|| "Game".into());
    let base = format!("{}_GameStringer_{}_P", project, lang);
    let tmp = std::env::temp_dir().join(format!(
        "gs_langtable_{}",
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis()
    ));
    let result = (|| {
        let _aside = Aside::take(&paks, &tmp.join("aside"))?;
        let (legacy, orig, modded) = (tmp.join("legacy"), tmp.join("orig"), tmp.join("mod"));
        let os = |p: &Path| p.as_os_str().to_owned();

        for f in &work {
            let filter = retoc_filter(&f.path);
            retoc(retoc_exe, &["to-legacy".as_ref(), "--filter".as_ref(), filter.as_ref(), "--no-shaders".as_ref(), &os(&paks), &os(&legacy)])?;
            copy_pair(&legacy, &orig, rel_path(&f.path))?;
        }

        // Controprova: gli originali riconvertiti devono essere identici.
        let check = tmp.join("check").join("check_P.utoc");
        fs::create_dir_all(check.parent().unwrap()).map_err(|e| e.to_string())?;
        retoc(retoc_exe, &["to-zen".as_ref(), "--version".as_ref(), ue.as_ref(), &os(&orig), &os(&check)])?;
        let back: HashMap<String, Vec<u8>> = super::unreal_iostore::read_container_packages(&check)?.into_iter().collect();
        for f in &work {
            if back.get(&f.path) != Some(&f.package) {
                return Err(format!(
                    "retoc ({}) non riproduce {} identico all'originale: il formato non è quello del gioco, non si scrive nulla",
                    ue,
                    retoc_filter(&f.path)
                ));
            }
        }

        let (mut strings, mut files) = (0usize, Vec::new());
        for f in &work {
            let rel = rel_path(&f.path);
            let ua = fs::read(orig.join(Path::new(rel).with_extension("uasset"))).map_err(|e| e.to_string())?;
            let ue_bytes = fs::read(orig.join(Path::new(rel).with_extension("uexp"))).map_err(|e| e.to_string())?;
            let mut map = HashMap::new();
            for (i, row) in f.table.rows.iter().enumerate() {
                if let (Some(c), Some(tr)) = (row.iter().find(|c| c.schema == f.field && c.base), translations.get(&entry_key(&f.path, i))) {
                    map.entry(c.src.clone()).or_insert_with(|| tr.clone());
                }
            }
            let w = write_field(&ua, &ue_bytes, f.field, &map)?;
            for (ext, bytes) in [("uasset", &w.uasset), ("uexp", &w.uexp)] {
                let to = modded.join(Path::new(rel).with_extension(ext));
                fs::create_dir_all(to.parent().unwrap()).map_err(|e| e.to_string())?;
                fs::write(&to, bytes).map_err(|e| e.to_string())?;
            }
            strings += w.changed;
            files.push(retoc_filter(&f.path));
        }

        let out_utoc = tmp.join("out").join(format!("{}.utoc", base));
        fs::create_dir_all(out_utoc.parent().unwrap()).map_err(|e| e.to_string())?;
        retoc(retoc_exe, &["to-zen".as_ref(), "--version".as_ref(), ue.as_ref(), &os(&modded), &os(&out_utoc)])?;
        // Il contenitore nuovo deve avere ogni tabella, e il campo tradotto.
        let written: HashMap<String, Vec<u8>> = super::unreal_iostore::read_container_packages(&out_utoc)?.into_iter().collect();
        for f in &work {
            let t = written.get(&f.path).and_then(|p| parse_zen_table(p)).ok_or_else(|| format!("{} manca nel contenitore scritto", retoc_filter(&f.path)))?;
            if t.rows.len() != f.table.rows.len() {
                return Err(format!("{}: righe diverse nel contenitore scritto", retoc_filter(&f.path)));
            }
        }
        for ext in ["pak", "utoc", "ucas"] {
            let from = out_utoc.with_extension(ext);
            if !from.is_file() {
                return Err(format!("retoc non ha prodotto il .{}", ext));
            }
            fs::copy(&from, paks.join(format!("{}.{}", base, ext))).map_err(|e| format!("installazione .{}: {}", ext, e))?;
        }
        Ok(ApplyReport { strings_replaced: strings, tables_changed: work.len(), files, select_language: "English".into(), ue_version: ue.clone() })
    })();
    let _ = fs::remove_dir_all(&tmp);
    if let Ok(r) = &result {
        log::info!("🌐 tabelle delle lingue scritte: {} testi in {} tabelle ({}), {}", r.strings_replaced, r.tables_changed, r.ue_version, base);
    }
    result
}

/// Il gioco ha tabelle delle lingue? Restituisce i testi inglesi da tradurre,
/// o un errore che dice perché il metodo non si applica.
#[tauri::command(rename_all = "camelCase")]
pub async fn unreal_language_table_probe(game_path: String) -> Result<Probe, String> {
    tauri::async_runtime::spawn_blocking(move || probe(Path::new(&game_path)))
        .await
        .map_err(|e| e.to_string())?
}

/// Scrive le traduzioni (chiave → testo) nel campo inglese delle tabelle e
/// installa il contenitore `_P`.
#[tauri::command(rename_all = "camelCase")]
pub async fn unreal_language_table_apply(game_path: String, target_lang: String, translations: Vec<Entry>) -> Result<ApplyReport, String> {
    let exe = super::retoc_wrapper::ensure_retoc().await?;
    tauri::async_runtime::spawn_blocking(move || {
        let map: HashMap<String, String> = translations.into_iter().map(|e| (e.key, e.text)).collect();
        apply(&exe, Path::new(&game_path), &target_lang, &map)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ftext(key: &str, src: &str) -> Vec<u8> {
        let mut v = vec![0, 0, 0, 0, 0];
        v.extend(encode_fstring(""));
        v.extend(encode_fstring(key));
        v.extend(encode_fstring(src));
        v
    }

    /// DataTable come quello di DREAD FLATS, in piccolo: campo 0 a zero,
    /// poi un campo per lingua.
    fn table(rows: &[&[&str]]) -> (Vec<u8>, Vec<u8>) {
        let n = rows[0].len() as u16 + 1;
        let mut uexp = Vec::new();
        uexp.extend(((1u16 << 9) | 0x100).to_le_bytes()); // proprietà del DataTable: solo RowStruct
        uexp.extend((-5i32).to_le_bytes());
        uexp.extend(0u32.to_le_bytes());
        uexp.extend((rows.len() as i32).to_le_bytes());
        for (i, row) in rows.iter().enumerate() {
            uexp.extend((10 + i as u64).to_le_bytes());
            uexp.extend(((n << 9) | 0x100 | 0x80).to_le_bytes());
            uexp.push(0b1); // campo 0 a zero
            for (j, text) in row.iter().enumerate() {
                uexp.extend(ftext(&format!("K{}_{}", i, j), text));
            }
        }
        uexp.extend([0xc1, 0x83, 0x2a, 0x9e]);
        let mut uasset = vec![0x11u8; 64];
        uasset[10..18].copy_from_slice(&((uexp.len() - 4) as i64).to_le_bytes());
        uasset[18..26].copy_from_slice(&64i64.to_le_bytes());
        uasset[40..48].copy_from_slice(&((64 + uexp.len() - 4) as i64).to_le_bytes());
        (uasset, uexp)
    }

    const ROWS: &[&[&str]] = &[
        &["开始游戏", "Play", "Jouer", "Играть"],
        &["继续", "Continue", "Continuer", "Продолжить"],
        &["设置", "Options", "Options", "Настройки"],
        &["退出", "Exit", "Quitter", "Выход"],
    ];

    #[test]
    fn reads_rows_and_finds_the_english_field() {
        let (_, uexp) = table(ROWS);
        let t = parse_table(&uexp).unwrap();
        assert_eq!(t.end + 4, uexp.len());
        assert_eq!(t.rows.len(), 4);
        assert_eq!(t.rows[0].iter().map(|c| c.schema).collect::<Vec<_>>(), [1, 2, 3, 4]);
        assert_eq!(english_field(&t), Some(2));
    }

    #[test]
    fn writes_the_field_ascii_as_ansi_accents_as_utf16() {
        let (uasset, uexp) = table(ROWS);
        let map: HashMap<String, String> =
            [("Play", "Gioca"), ("Options", "Opzioni"), ("Continue", "Continuità")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let w = write_field(&uasset, &uexp, 2, &map).unwrap();
        assert_eq!(w.changed, 3);
        let t = parse_table(&w.uexp).unwrap();
        let en: Vec<&str> = t.rows.iter().map(|r| r[1].src.as_str()).collect();
        assert_eq!(en, ["Gioca", "Continuità", "Opzioni", "Exit"]);
        // il francese «Options» resta: si scrive solo il campo scelto
        assert_eq!(t.rows[2][2].src, "Options");
        assert!(i32_at(&w.uexp, t.rows[1][1].src_at).unwrap() < 0, "con accenti: UTF-16");
        assert!(i32_at(&w.uexp, t.rows[0][1].src_at).unwrap() > 0, "ASCII: ANSI");
        assert_eq!(i64_at(&w.uasset, 10), Some(w.uexp.len() as i64 - 4));
        assert_eq!(i64_at(&w.uasset, 40), Some(64 + w.uexp.len() as i64 - 4));
    }

    #[test]
    fn a_table_in_one_language_is_not_a_language_table() {
        let (_, uexp) = table(&[&["Play", "Start the game"], &["Exit", "Leave the game"]]);
        assert!(english_field(&parse_table(&uexp).unwrap()).is_none());
    }

    #[test]
    fn rows_with_other_properties_are_refused() {
        let (_, mut uexp) = table(ROWS);
        // storia FText sconosciuta nella prima cella: non è una riga di sole FText
        let at = 2 + 4 + 4 + 4 + 8 + 2 + 1 + 4;
        uexp[at] = 7;
        assert!(parse_table(&uexp).is_none());
    }

    #[test]
    fn refuses_an_uasset_without_a_single_export() {
        let (mut uasset, uexp) = table(ROWS);
        uasset[10..26].fill(0);
        let map = HashMap::from([("Play".to_string(), "Gioca".to_string())]);
        assert!(write_field(&uasset, &uexp, 2, &map).unwrap_err().contains("SerialSize"));
    }

    #[test]
    fn data_table_class_index_matches_dread_flats() {
        // Misurato nelle intestazioni Zen di `多语言` e `DT_noteDetails` (17/12/2026).
        assert_eq!(super::super::unreal_iostore::script_import_index(DATA_TABLE_CLASS), 0x71e2_4a29_987b_d1ed);
    }

    #[test]
    fn retoc_filter_is_the_path_after_content() {
        assert_eq!(retoc_filter("../../../project_A/Content/主文件夹/蓝图/多语言.uasset"), "主文件夹/蓝图/多语言");
        assert_eq!(rel_path("../../../project_A/Content/a.uasset"), "project_A/Content/a.uasset");
    }

    /// Su un gioco vero: `GS_UE_LANGTABLE_GAME="E:\…\DREAD FLATS" cargo test … -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn probe_real_game() {
        let dir = std::env::var("GS_UE_LANGTABLE_GAME").expect("GS_UE_LANGTABLE_GAME");
        let t0 = std::time::Instant::now();
        let p = probe(Path::new(&dir)).unwrap();
        println!("{:?} in {:?}, ue {:?}", p.tables, t0.elapsed(), ue_version(Path::new(&dir)));
        println!("primi testi: {:?}", p.entries.iter().take(5).map(|e| &e.text).collect::<Vec<_>>());
    }

    /// Scrive davvero nel gioco. `GS_UE_LANGTABLE_MAP` = file JSON {inglese: traduzione}
    /// separati da `;`. Sostituisce un `_P` nostro con lo stesso nome: salvarlo prima.
    #[test]
    #[ignore]
    fn apply_real_game() {
        let dir = std::env::var("GS_UE_LANGTABLE_GAME").expect("GS_UE_LANGTABLE_GAME");
        let mut by_src: HashMap<String, String> = HashMap::new();
        for f in std::env::var("GS_UE_LANGTABLE_MAP").expect("GS_UE_LANGTABLE_MAP").split(';') {
            by_src.extend(serde_json::from_str::<HashMap<String, String>>(&fs::read_to_string(f).unwrap()).unwrap());
        }
        let game = Path::new(&dir);
        let p = probe(game).unwrap();
        let map: HashMap<String, String> =
            p.entries.iter().filter_map(|e| by_src.get(&e.text).map(|t| (e.key.clone(), t.clone()))).collect();
        println!("{} testi su {} hanno una traduzione", map.len(), p.entries.len());
        let t0 = std::time::Instant::now();
        let r = apply(&super::super::retoc_wrapper::retoc_exe(), game, "it", &map).unwrap();
        println!("{:?} in {:?}", r, t0.elapsed());
        // Il contenitore installato ha i testi tradotti nel campo inglese.
        let paks = super::super::unreal_localization::find_paks_dir(game).unwrap();
        let installed = super::super::unreal_iostore::read_container_packages(&paks.join("project_A_GameStringer_it_P.utoc")).unwrap();
        let mut tradotti = 0;
        for (path, pkg) in &installed {
            let Some(t) = parse_zen_table(pkg) else { continue };
            let field = p.tables.iter().position(|x| x.path == *path).map(|_| ());
            println!("{} righe {} ({:?})", path, t.rows.len(), field);
            for row in &t.rows {
                tradotti += row.iter().filter(|c| c.base && map.values().any(|v| *v == c.src)).count();
            }
        }
        println!("dopo: {} celle tradotte", tradotti);
        assert!(tradotti >= map.len());
    }
}
