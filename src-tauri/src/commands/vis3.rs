// ═══════════════════════════════════════════════════════════════════════════════
// Visionaire Studio 3 (archivio "VIS3") — lettura e scrittura dei testi
// ═══════════════════════════════════════════════════════════════════════════════
//
// Misurato su The Dark Eye: Memoria (Daedalic, 2013) il 21/12/2026:
//   - Header: "VIS3" + numero di file (BE u32).
//   - Directory: 6 + 16·n byte cifrati con XOR, chiave = 16 caratteri esadecimali
//     usati come testo (la chiave cambia da gioco a gioco). In chiaro: "HDR",
//     n voci da 16 byte (BE: offset relativo ai dati, dimensione compressa,
//     dimensione, flag), "END".
//   - Dati: subito dopo la directory, uno dietro l'altro.
//   - Il file con i testi ha flag 0x12 (0x10 = a blocchi zlib, 0x2 = cifrato):
//     blocchi [BE dimensione in chiaro][BE dimensione compressa][zlib XOR chiave],
//     chiusi da [FF EE FF EE][0].
//     Dentro c'è XML: <T255 … T256="testo" …><T258 … T13="id lingua"/></T255>,
//     con le lingue in <T261 T12="EN|EN" T13="1">.
//
// La chiave non è nota in anticipo: si ricava dalla struttura (la prima voce ha
// offset 0, la seconda comincia dove finisce la prima, i file non compressi hanno
// le due dimensioni uguali) e si controlla che tutte le voci siano contigue e
// che la directory finisca con "END". Riferimento del formato: GUS UnpackShell
// VISUnpacker.cs (che però conosce solo chiavi fisse).

use std::collections::HashMap;
use std::io::{Read, Write};

use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use regex::bytes::Regex;

pub const VIS3_MAGIC: &[u8; 4] = b"VIS3";
const FLAG_ENCRYPTED: u32 = 0x2;
const FLAG_CHUNKED: u32 = 0x10;
const CHUNK: usize = 0x20_0000;
/// Dopo l'ultimo blocco: [FF EE FF EE][0] (misurato su Memoria).
const CHUNK_END: u32 = 0xFFEE_FFEE;

#[derive(Debug, Clone, Copy, PartialEq)]
struct Entry {
    offset: u32,
    compressed: u32,
    size: u32,
    flags: u32,
}

#[derive(Debug)]
struct Archive {
    key: [u8; 16],
    entries: Vec<Entry>,
    /// Inizio dei dati: 8 di header + directory.
    data_start: usize,
}

fn be(b: &[u8], p: usize) -> u32 {
    u32::from_be_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]])
}

fn xor(data: &[u8], key: &[u8; 16]) -> Vec<u8> {
    data.iter().enumerate().map(|(i, b)| b ^ key[i % 16]).collect()
}

fn decode_entries(dir: &[u8], key: &[u8; 16], count: usize) -> Vec<Entry> {
    let plain = xor(dir, key);
    (0..count)
        .map(|n| {
            let b = 3 + 16 * n;
            Entry { offset: be(&plain, b), compressed: be(&plain, b + 4), size: be(&plain, b + 8), flags: be(&plain, b + 12) }
        })
        .collect()
}

/// Ricava la chiave dalla directory cifrata e la verifica.
fn derive_key(dir: &[u8], count: usize) -> Result<[u8; 16], String> {
    if count < 2 || dir.len() < 6 + 16 * count {
        return Err("Archivio VIS3 troppo piccolo".into());
    }
    let mut key = [0u8; 16];
    // "HDR" e la prima voce con offset 0: colonne 0..=6.
    let known = b"HDR\0\0\0\0";
    for (i, p) in known.iter().enumerate() {
        key[i] = dir[i] ^ p;
    }
    // Flag della prima voce: il byte alto è 0 (colonna 15).
    key[15] = dir[15];
    // La seconda voce comincia dove finisce la prima: dimensione compressa
    // della prima = offset della seconda (colonne 7..=10).
    let off1 = u32::from_be_bytes([dir[19] ^ key[3], dir[20] ^ key[4], dir[21] ^ key[5], dir[22] ^ key[6]]);
    let cs0 = off1.to_be_bytes();
    for j in 0..4 {
        key[7 + j] = dir[7 + j] ^ cs0[j];
    }
    // Dimensione (colonne 11..=14): nei file non compressi è uguale alla
    // compressa, che ora si legge. Vince il valore più frequente.
    for col in 0..4 {
        let mut votes: HashMap<u8, usize> = HashMap::new();
        for n in 0..count {
            let b = 3 + 16 * n;
            let cs = [dir[b + 4] ^ key[7], dir[b + 5] ^ key[8], dir[b + 6] ^ key[9], dir[b + 7] ^ key[10]];
            *votes.entry(dir[b + 8 + col] ^ cs[col]).or_default() += 1;
        }
        key[11 + col] = votes.into_iter().max_by_key(|(_, v)| *v).map(|(k, _)| k).unwrap_or(0);
    }
    // Verifica: voci contigue e "END" in fondo.
    let entries = decode_entries(dir, &key, count);
    let mut pos = 0u64;
    for e in &entries {
        if e.offset as u64 != pos {
            return Err("Chiave VIS3 non trovata: le voci dell'archivio non tornano".into());
        }
        pos += e.compressed as u64;
    }
    let plain = xor(&dir[..6 + 16 * count], &key);
    if &plain[3 + 16 * count..6 + 16 * count] != b"END" {
        return Err("Chiave VIS3 non trovata: manca END".into());
    }
    Ok(key)
}

fn read_archive(data: &[u8]) -> Result<Archive, String> {
    if data.len() < 8 || &data[..4] != VIS3_MAGIC {
        return Err("Non è un archivio VIS3".into());
    }
    let count = be(data, 4) as usize;
    let dir_len = 6 + 16 * count;
    if count == 0 || count > 1 << 24 || data.len() < 8 + dir_len {
        return Err("Directory VIS3 non valida".into());
    }
    let dir = &data[8..8 + dir_len];
    let key = derive_key(dir, count)?;
    let entries = decode_entries(dir, &key, count);
    let data_start = 8 + dir_len;
    if let Some(last) = entries.last() {
        if data_start as u64 + last.offset as u64 + last.compressed as u64 > data.len() as u64 {
            return Err("Archivio VIS3 troncato".into());
        }
    }
    Ok(Archive { key, entries, data_start })
}

/// Indice della voce con i testi del gioco (a blocchi e cifrata).
fn text_entry(a: &Archive) -> Result<usize, String> {
    a.entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.flags & FLAG_CHUNKED != 0 && e.flags & FLAG_ENCRYPTED != 0)
        .max_by_key(|(_, e)| e.size)
        .map(|(i, _)| i)
        .ok_or_else(|| "Nessun file di testi nell'archivio VIS3".to_string())
}

fn decode_chunks(raw: &[u8], key: &[u8; 16], expected: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(expected);
    let mut p = 0usize;
    while p + 8 <= raw.len() {
        let c = be(raw, p + 4) as usize;
        p += 8;
        if c == 0 && be(raw, p - 8) == CHUNK_END {
            break;
        }
        if p + c > raw.len() {
            return Err("Blocco VIS3 oltre la fine del file".into());
        }
        let dec = xor(&raw[p..p + c], key);
        ZlibDecoder::new(&dec[..])
            .read_to_end(&mut out)
            .map_err(|e| format!("Decompressione VIS3 fallita: {}", e))?;
        p += c;
    }
    if out.len() != expected {
        return Err(format!("Testi VIS3: {} byte invece di {}", out.len(), expected));
    }
    Ok(out)
}

fn encode_chunks(plain: &[u8], key: &[u8; 16]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(plain.len() / 10);
    for chunk in plain.chunks(CHUNK) {
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(chunk).map_err(|e| e.to_string())?;
        let z = enc.finish().map_err(|e| e.to_string())?;
        out.extend_from_slice(&(chunk.len() as u32).to_be_bytes());
        out.extend_from_slice(&(z.len() as u32).to_be_bytes());
        out.extend_from_slice(&xor(&z, key));
    }
    out.extend_from_slice(&CHUNK_END.to_be_bytes());
    out.extend_from_slice(&0u32.to_be_bytes());
    Ok(out)
}

fn text_xml(data: &[u8], a: &Archive) -> Result<(usize, Vec<u8>), String> {
    let i = text_entry(a)?;
    let e = a.entries[i];
    let start = a.data_start + e.offset as usize;
    let xml = decode_chunks(&data[start..start + e.compressed as usize], &a.key, e.size as usize)?;
    Ok((i, xml))
}

fn unescape(v: &[u8]) -> String {
    String::from_utf8_lossy(v)
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn escape(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// Id della lingua inglese nella tabella delle lingue (`<T261 T12="EN|EN" T13="1">`).
fn english_id(xml: &[u8]) -> Option<Vec<u8>> {
    let re = Regex::new(r#"<T261 T12="([^"]*)" T13="(\d+)""#).unwrap();
    let id = re
        .captures_iter(xml)
        .find(|c| c[1].to_ascii_uppercase().starts_with(b"EN|"))
        .map(|c| c[2].to_vec());
    id
}

/// Le posizioni (inizio, fine) dei valori T256 non vuoti in inglese, in ordine.
fn english_spans(xml: &[u8]) -> Result<Vec<(usize, usize)>, String> {
    let lang = english_id(xml).ok_or_else(|| "Lingua inglese non trovata nei testi VIS3".to_string())?;
    let re = Regex::new(r#"<T255 [^>]*?T256="([^"]*)"[^>]*>\s*<T258 [^>]*?T13="(\d+)""#).unwrap();
    Ok(re
        .captures_iter(xml)
        .filter(|c| !c[1].is_empty() && c[2] == lang[..])
        .map(|c| {
            let m = c.get(1).unwrap();
            (m.start(), m.end())
        })
        .collect())
}

/// Le battute inglesi del gioco, nell'ordine dell'archivio.
pub fn read_strings(data: &[u8]) -> Result<Vec<(usize, String)>, String> {
    let a = read_archive(data)?;
    let (_, xml) = text_xml(data, &a)?;
    Ok(english_spans(&xml)?
        .into_iter()
        .enumerate()
        .map(|(i, (s, e))| (i, unescape(&xml[s..e])))
        .collect())
}

/// Scrive le traduzioni (indice → testo) sopra l'inglese e restituisce
/// l'archivio nuovo e quante ne sono entrate. Parte sempre dall'archivio
/// originale: chi chiama passa il backup, se c'è.
pub fn patch(original: &[u8], translations: &HashMap<usize, String>) -> Result<(Vec<u8>, usize), String> {
    let a = read_archive(original)?;
    let (ti, xml) = text_xml(original, &a)?;
    let spans = english_spans(&xml)?;
    let mut new_xml = Vec::with_capacity(xml.len() + xml.len() / 10);
    let mut last = 0usize;
    let mut applied = 0usize;
    for (i, (s, e)) in spans.iter().enumerate() {
        if let Some(t) = translations.get(&i).filter(|t| !t.trim().is_empty()) {
            new_xml.extend_from_slice(&xml[last..*s]);
            new_xml.extend_from_slice(escape(t).as_bytes());
            last = *e;
            applied += 1;
        }
    }
    new_xml.extend_from_slice(&xml[last..]);

    let body = encode_chunks(&new_xml, &a.key)?;
    let old = a.entries[ti];
    let delta = body.len() as i64 - old.compressed as i64;

    // Directory con la voce dei testi aggiornata e le successive spostate.
    let count = a.entries.len();
    let mut dir_plain = xor(&original[8..8 + 6 + 16 * count], &a.key);
    for (n, e) in a.entries.iter().enumerate() {
        let b = 3 + 16 * n;
        let mut e = *e;
        if n == ti {
            e.compressed = body.len() as u32;
            e.size = new_xml.len() as u32;
        } else if n > ti {
            e.offset = (e.offset as i64 + delta) as u32;
        }
        dir_plain[b..b + 4].copy_from_slice(&e.offset.to_be_bytes());
        dir_plain[b + 4..b + 8].copy_from_slice(&e.compressed.to_be_bytes());
        dir_plain[b + 8..b + 12].copy_from_slice(&e.size.to_be_bytes());
    }

    let old_start = a.data_start + old.offset as usize;
    let old_end = old_start + old.compressed as usize;
    let mut out = Vec::with_capacity((original.len() as i64 + delta).max(0) as usize);
    out.extend_from_slice(&original[..8]);
    out.extend_from_slice(&xor(&dir_plain, &a.key));
    out.extend_from_slice(&original[a.data_start..old_start]);
    out.extend_from_slice(&body);
    out.extend_from_slice(&original[old_end..]);
    Ok((out, applied))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Archivio VIS3 finto con la stessa struttura di Memoria: un PNG, un OGG
    /// e il file dei testi a blocchi cifrato.
    fn fake_archive(xml: &str) -> Vec<u8> {
        let key: [u8; 16] = *b"a986265a4cba51d3";
        let png = b"\x89PNGfakeimage".to_vec();
        let ogg = b"OggSfakesound!!".to_vec();
        let text = encode_chunks(xml.as_bytes(), &key).unwrap();
        let files: Vec<(Vec<u8>, u32, u32)> = vec![
            (png.clone(), png.len() as u32, 8),
            (ogg.clone(), ogg.len() as u32, 0),
            (text.clone(), xml.len() as u32, 0x12),
        ];
        let mut dir = b"HDR".to_vec();
        let mut off = 0u32;
        for (d, size, fl) in &files {
            dir.extend_from_slice(&off.to_be_bytes());
            dir.extend_from_slice(&(d.len() as u32).to_be_bytes());
            dir.extend_from_slice(&size.to_be_bytes());
            dir.extend_from_slice(&fl.to_be_bytes());
            off += d.len() as u32;
        }
        dir.extend_from_slice(b"END");
        let mut out = b"VIS3".to_vec();
        out.extend_from_slice(&(files.len() as u32).to_be_bytes());
        out.extend_from_slice(&xor(&dir, &key));
        for (d, _, _) in &files {
            out.extend_from_slice(d);
        }
        out
    }

    const XML: &str = r#"<?xml version="1.0"?><T100><T260><T261 T12="DE|DE" T13="0"></T261><T261 T12="EN|EN" T13="1"></T261></T260>
<T255 T12="a" T256="Hallo &quot;Welt&quot;" T257="">
<T258 T21="F" T13="0" T19="18" T36="F"/></T255>
<T255 T12="b" T256="Hello &quot;world&quot;" T257="">
<T258 T21="F" T13="1" T19="18" T36="F"/></T255>
<T255 T12="c" T256="" T257="">
<T258 T21="F" T13="1" T19="18" T36="F"/></T255>
<T255 T12="d" T256="Goodbye" T257="">
<T258 T21="F" T13="1" T19="18" T36="F"/></T255></T100>"#;

    #[test]
    fn reads_only_english_lines_in_order() {
        let arc = fake_archive(XML);
        let s = read_strings(&arc).unwrap();
        assert_eq!(s, vec![(0, "Hello \"world\"".to_string()), (1, "Goodbye".to_string())]);
    }

    #[test]
    fn patch_writes_over_english_and_keeps_the_rest() {
        let arc = fake_archive(XML);
        let mut t = HashMap::new();
        t.insert(0usize, "Ciao \"mondo\" & più".to_string());
        let (out, applied) = patch(&arc, &t).unwrap();
        assert_eq!(applied, 1);
        let s = read_strings(&out).unwrap();
        assert_eq!(s[0].1, "Ciao \"mondo\" & più");
        assert_eq!(s[1].1, "Goodbye");
        let a = read_archive(&out).unwrap();
        let (_, xml) = text_xml(&out, &a).unwrap();
        assert!(String::from_utf8_lossy(&xml).contains("Hallo &quot;Welt&quot;"));
        // Gli altri file restano identici.
        assert_eq!(&out[a.data_start..a.data_start + 13], b"\x89PNGfakeimage");
    }

    #[test]
    fn patching_twice_from_the_original_gives_the_same_archive() {
        let arc = fake_archive(XML);
        let mut t = HashMap::new();
        t.insert(1usize, "Arrivederci".to_string());
        let (a1, _) = patch(&arc, &t).unwrap();
        let (a2, _) = patch(&arc, &t).unwrap();
        assert_eq!(a1, a2);
    }

    #[test]
    fn rejects_a_non_vis3_file() {
        assert!(read_strings(b"VIS5\0\0\0\x01garbage").is_err());
    }

}
