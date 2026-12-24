//! RSS Proxy — fetch feed RSS dal backend Rust per evitare CORS nel browser.
//!
//! Il frontend non può fare fetch cross-origin su siti che non mandano
//! Access-Control-Allow-Origin. Questo modulo fa da proxy: il frontend
//! chiama `fetch_rss_feed(url)` e il backend fa la richiesta HTTP senza
//! restrizioni CORS.

use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;

/// Scarica il contenuto di un URL RSS/Atom e lo restituisce come stringa XML.
#[tauri::command]
pub async fn fetch_rss_feed(url: String) -> Result<String, String> {
    if url.is_empty() {
        return Err("URL vuoto".into());
    }

    // UA browser-like: Cloudflare (itch.io, romhackplaza, …) blocca gli UA
    // non-browser tipo "GameStringer/1.5 RSS Reader" con 403/challenge.
    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Client HTTP: {}", e))?;

    let resp = client
        .get(&url)
        .header("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, */*")
        .header("Accept-Language", "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7")
        .send()
        .await
        .map_err(|e| format!("Fetch {}: {}", url, e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {} per {}", resp.status().as_u16(), url));
    }

    let text = resp
        .text()
        .await
        .map_err(|e| format!("Lettura body: {}", e))?;

    Ok(text)
}

/// Scarica il contenuto HTML di una pagina web (per estrarre og:image, twitter:image, ecc.)
#[tauri::command]
pub async fn fetch_url_content(url: String) -> Result<String, String> {
    if url.is_empty() {
        return Err("URL vuoto".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Client HTTP: {}", e))?;

    let resp = client
        .get(&url)
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9,it;q=0.8")
        .send()
        .await
        .map_err(|e| format!("Fetch {}: {}", url, e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {} per {}", resp.status().as_u16(), url));
    }

    // Limita a primi 50KB per evitare di scaricare pagine enormi
    let bytes = resp.bytes().await.map_err(|e| format!("Lettura body: {}", e))?;
    let limited = &bytes[..bytes.len().min(50_000)];

    Ok(String::from_utf8_lossy(limited).to_string())
}

// ─── Supabase proxy (bypass CORS dal webview Tauri) ──────────────────────────
//
// Il webview (WebView2/WKWebView) blocca con errore CORS le fetch verso Supabase
// (`auth/v1/token`, REST `rest/v1/...`): la risposta arriva senza header
// `Access-Control-Allow-Origin` e il browser la scarta. Eseguendo la richiesta
// HTTP da Rust non c'è alcun vincolo CORS. Il frontend sostituisce `global.fetch`
// del client supabase-js con una funzione che chiama questo comando.
//
// JSON (auth + REST) viaggia come testo; i file di Storage in base64 (`body_base64`),
// nei due versi: come testo un binario si rovinerebbe e l'impronta non tornerebbe.

#[derive(Deserialize)]
pub struct SupabaseProxyRequest {
    pub url: String,
    pub method: String,
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
    #[serde(default)]
    pub body_base64: Option<String>,
}

#[derive(Serialize)]
pub struct SupabaseProxyResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
    pub body: String,
    /// Presente solo quando i byte non sopravvivrebbero al passaggio come testo.
    pub body_base64: Option<String>,
}

/// Testo se i byte tornano identici dal lato JS, altrimenti base64. Il BOM iniziale
/// conta come non-testo: verrebbe perso, e con lui l'impronta del file.
fn proxy_body(bytes: Vec<u8>) -> (String, Option<String>) {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return (String::new(), Some(STANDARD.encode(bytes)));
    }
    match String::from_utf8(bytes) {
        Ok(text) => (text, None),
        Err(e) => (String::new(), Some(STANDARD.encode(e.into_bytes()))),
    }
}

#[tauri::command]
pub async fn supabase_proxy_fetch(
    req: SupabaseProxyRequest,
) -> Result<SupabaseProxyResponse, String> {
    if req.url.is_empty() {
        return Err("URL vuoto".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Client HTTP: {}", e))?;

    let method = reqwest::Method::from_bytes(req.method.to_uppercase().as_bytes())
        .map_err(|e| format!("Metodo HTTP non valido '{}': {}", req.method, e))?;

    let mut rb = client.request(method, &req.url);
    for (k, v) in &req.headers {
        rb = rb.header(k.as_str(), v.as_str());
    }
    if let Some(b) = req.body_base64 {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        rb = rb.body(STANDARD.decode(b).map_err(|e| format!("Body base64: {}", e))?);
    } else if let Some(b) = req.body {
        rb = rb.body(b);
    }

    let resp = rb
        .send()
        .await
        .map_err(|e| format!("Proxy fetch {}: {}", req.url, e))?;

    let status = resp.status();
    let status_text = status.canonical_reason().unwrap_or("").to_string();

    // Inoltra gli header di risposta, saltando quelli legati alla codifica/lunghezza
    // del transfer: il body qui è già decodificato in testo, quindi tenerli darebbe
    // un Response incoerente lato JS.
    let mut headers = HashMap::new();
    for (k, v) in resp.headers().iter() {
        let name = k.as_str().to_ascii_lowercase();
        if name == "content-encoding" || name == "content-length" || name == "transfer-encoding" {
            continue;
        }
        if let Ok(val) = v.to_str() {
            headers.insert(k.as_str().to_string(), val.to_string());
        }
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lettura body proxy: {}", e))?;
    let (body, body_base64) = proxy_body(bytes.to_vec());

    Ok(SupabaseProxyResponse {
        status: status.as_u16(),
        status_text,
        headers,
        body,
        body_base64,
    })
}

// ─── POST JSON generico (provider LLM cloud) ─────────────────────────────────
//
// I provider LLM (OpenAI, DeepSeek, Groq…) di norma NON mandano header CORS, quindi
// una fetch diretta dal webview fallisce. Instradando la POST da Rust il vincolo CORS
// non esiste. Il frontend passa url + header (incluso Authorization) + body JSON.

#[derive(Serialize)]
pub struct HttpJsonResponse {
    pub status: u16,
    pub ok: bool,
    pub body: String,
}

#[tauri::command]
pub async fn http_post_json(
    url: String,
    headers: Option<HashMap<String, String>>,
    body: String,
    timeout_ms: Option<u64>,
) -> Result<HttpJsonResponse, String> {
    if url.is_empty() {
        return Err("URL vuoto".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_millis(timeout_ms.unwrap_or(120_000)))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| format!("Client HTTP: {}", e))?;

    let mut rb = client.post(&url);
    let mut has_content_type = false;
    if let Some(h) = headers {
        for (k, v) in &h {
            if k.eq_ignore_ascii_case("content-type") {
                has_content_type = true;
            }
            rb = rb.header(k.as_str(), v.as_str());
        }
    }
    if !has_content_type {
        rb = rb.header("Content-Type", "application/json");
    }

    let resp = rb
        .body(body)
        .send()
        .await
        .map_err(|e| format!("POST {}: {}", url, e))?;

    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Lettura body: {}", e))?;

    Ok(HttpJsonResponse {
        status: status.as_u16(),
        ok: status.is_success(),
        body: text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    #[test]
    fn json_stays_text() {
        assert_eq!(proxy_body("{\"è\":1}".into()), ("{\"è\":1}".to_string(), None));
    }

    #[test]
    fn binary_and_bom_keep_every_byte() {
        for bytes in [vec![0x50, 0x4B, 0x00, 0xFF, 0xFE], vec![0xEF, 0xBB, 0xBF, b'a']] {
            let (text, b64) = proxy_body(bytes.clone());
            assert!(text.is_empty());
            assert_eq!(STANDARD.decode(b64.unwrap()).unwrap(), bytes);
        }
    }
}
