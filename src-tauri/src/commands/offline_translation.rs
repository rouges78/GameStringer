use tauri::command;
use serde::{Deserialize, Serialize};

// L'indirizzo di Ollama NON si scrive qui. Fino all'11/08/2026 questo file aveva
// `const OLLAMA_API: &str = "http://localhost:11434"` cablato in sei punti:
// l'impostazione dell'utente e `OLLAMA_HOST` non arrivavano MAI alla traduzione,
// e per giunta con `localhost`, che su Windows risolve prima su IPv6 (::1) dove
// Ollama non ascolta. Effetto misurato: la sidebar — che l'indirizzo lo risolveva
// davvero — diceva «Online» mentre la traduzione falliva. Una spia verde sopra un
// motore spento è peggio di una spia rossa: manda a cercare il guasto ovunque
// tranne dove sta. Punto unico di verità: `ollama_endpoint.rs`.
use futures::StreamExt;
use super::context_injection::get_language_name;
use super::ollama_endpoint::ollama_base_url;

/// Richieste insieme a Ollama nel per-stringa: pari agli slot con cui l'app lo
/// avvia. Se il server ne ha uno solo le richieste si accodano, senza altra VRAM
/// (gli slot li decide lui al caricamento): il timeout copre la coda.
const LANES: usize = 4;
const LINE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120 * LANES as u64);

/// Esegue i lavori `lanes` alla volta; i risultati tornano nell'ordine di partenza.
async fn in_lanes<F: std::future::Future>(jobs: Vec<F>, lanes: usize) -> Vec<F::Output> {
    futures::stream::iter(jobs).buffered(lanes).collect().await
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OfflineTranslationResult {
    pub original: String,
    pub translated: String,
    pub model: String,
    pub duration_ms: u64,
}

#[derive(Debug, Serialize)]
pub struct OfflineModelInfo {
    pub name: String,
    pub size_gb: f64,
    pub installed: bool,
    pub recommended: bool,
    pub description: String,
}

#[derive(Debug, Serialize)]
pub struct OfflineStatus {
    pub ollama_running: bool,
    pub available_models: Vec<String>,
    pub recommended_model: String,
}

/// Controlla se Ollama è attivo e quali modelli sono disponibili
#[command]
pub async fn offline_translation_status(base_url: Option<String>) -> Result<OfflineStatus, String> {
    let base = ollama_base_url(base_url.as_deref());
    let running = check_ollama_running(&base).await;
    let models = if running {
        get_installed_models(&base).await
    } else {
        vec![]
    };

    // Scegli il modello migliore per traduzione tra quelli installati
    let recommended = pick_best_translation_model(&models);

    Ok(OfflineStatus {
        ollama_running: running,
        available_models: models,
        recommended_model: recommended,
    })
}

/// Ottieni lista modelli consigliati per traduzione con stato installazione
#[command]
pub async fn offline_translation_models(base_url: Option<String>) -> Result<Vec<OfflineModelInfo>, String> {
    let base = ollama_base_url(base_url.as_deref());
    let installed = get_installed_models(&base).await;

    let recommended = vec![
        OfflineModelInfo {
            name: "gemma3:4b".to_string(),
            size_gb: 3.3,
            installed: installed.iter().any(|m| m.starts_with("gemma3:4b") || m == "gemma3"),
            recommended: true,
            description: "Google Gemma 3 4B — Ottimo per traduzioni, veloce e preciso".to_string(),
        },
        OfflineModelInfo {
            name: "qwen3:4b".to_string(),
            size_gb: 2.6,
            installed: installed.iter().any(|m| m.starts_with("qwen3:4b") || m.starts_with("qwen3")),
            recommended: true,
            description: "Alibaba Qwen 3 4B — Eccellente multilingue, leggero".to_string(),
        },
        OfflineModelInfo {
            name: "llama3.2:3b".to_string(),
            size_gb: 2.0,
            installed: installed.iter().any(|m| m.starts_with("llama3.2:3b")),
            recommended: false,
            description: "Meta Llama 3.2 3B — Buono per PC con poca VRAM".to_string(),
        },
        OfflineModelInfo {
            name: "gemma3:12b".to_string(),
            size_gb: 8.1,
            installed: installed.iter().any(|m| m.starts_with("gemma3:12b")),
            recommended: false,
            description: "Google Gemma 3 12B — Qualità superiore, richiede 12GB+ VRAM".to_string(),
        },
        OfflineModelInfo {
            name: "qwen3:8b".to_string(),
            size_gb: 5.2,
            installed: installed.iter().any(|m| m.starts_with("qwen3:8b")),
            recommended: false,
            description: "Alibaba Qwen 3 8B — Qualità alta, richiede 8GB+ VRAM".to_string(),
        },
    ];

    Ok(recommended)
}

/// Traduci un singolo testo offline usando Ollama
#[command]
pub async fn offline_translate_text(
    text: String,
    source_lang: String,
    target_lang: String,
    model: Option<String>,
    base_url: Option<String>,
) -> Result<OfflineTranslationResult, String> {
    let base = ollama_base_url(base_url.as_deref());
    if !check_ollama_running(&base).await {
        return Err("Ollama non è in esecuzione. Avvialo dalla sezione Setup.".to_string());
    }

    let installed = get_installed_models(&base).await;
    let model_name = resolve_model(model, &installed);

    if model_name.is_empty() {
        return Err("Nessun modello installato. Scarica un modello dalla sezione Setup.".to_string());
    }

    let start = std::time::Instant::now();
    let translated = call_ollama_translate(&text, &source_lang, &target_lang, &model_name, &base).await?;
    let duration_ms = start.elapsed().as_millis() as u64;

    log::info!(
        "[OFFLINE] Tradotto '{}' ({} → {}) in {}ms con {} via {}/api/generate",
        &text.chars().take(50).collect::<String>(),
        source_lang,
        target_lang,
        duration_ms,
        model_name,
        base
    );

    Ok(OfflineTranslationResult {
        original: text,
        translated,
        model: model_name,
        duration_ms,
    })
}

/// Traduci un batch di testi offline
#[command]
pub async fn offline_translate_batch(
    texts: Vec<String>,
    source_lang: String,
    target_lang: String,
    model: Option<String>,
    base_url: Option<String>,
) -> Result<Vec<OfflineTranslationResult>, String> {
    let base = ollama_base_url(base_url.as_deref());
    if !check_ollama_running(&base).await {
        return Err("Ollama non è in esecuzione.".to_string());
    }

    let installed = get_installed_models(&base).await;
    // Il modello richiesto dal frontend può NON essere installato: il
    // 03/08/2026 il default 'gemma4:e4b' cablato in 5 call-site TS ha prodotto
    // 25.936 errori 404 su Foolish Mortals — tutti dichiarati "tradotti" dal
    // vecchio contatore. Precisazione dell'08/08/2026: quel modello ESISTE
    // nella libreria Ollama, non era un nome inventato — il 404 diceva «non ce
    // l'hai in locale». Il difetto resta lo stesso (nominare un modello senza
    // sapere se l'utente ce l'ha) e questa guardia copre tutti i chiamanti:
    // modello non installato → selettore automatico, con avviso nel log.
    let model_name = resolve_model(model, &installed);

    if model_name.is_empty() {
        return Err("Nessun modello installato.".to_string());
    }

    // Prima passata: tutto il batch in UNA chiamata (righe numerate).
    // Prima era un round-trip HTTP per stringa: 26k stringhe = 26k chiamate
    // sequenziali, ore di attesa. Le stringhe multilinea (il \n romperebbe la
    // numerazione) e quelle che il modello sbaglia ricadono sul per-stringa.
    let mut prefill: Vec<Option<String>> = vec![None; texts.len()];
    let batchable: Vec<usize> = texts.iter().enumerate()
        .filter(|(_, t)| !t.contains('\n') && !t.trim().is_empty())
        .map(|(i, _)| i).collect();
    if batchable.len() > 1 {
        let numbered = batchable.iter().enumerate()
            .map(|(n, &i)| format!("{}. {}", n + 1, texts[i]))
            .collect::<Vec<_>>().join("\n");
        let prompt = format!(
            "Translate each numbered line from {} to {}. \
             Reply with the same numbering, one translated line per number. \
             Output ONLY the numbered translations, nothing else. \
             Keep any game control codes EXACTLY as they appear, in the same position — \
             do not translate, remove, reorder or alter them \
             (e.g. \\C[n] \\V[n] \\N[n] \\I[n] and other backslash codes, {{...}} tokens, %1..%9).\n\n{}",
            get_language_name(&source_lang), get_language_name(&target_lang), numbered
        );
        if let Ok(text) = call_ollama_raw(&prompt, &model_name, answer_budget(&numbered).min(6144), &base).await {
            let parsed = parse_numbered_lines(&text, batchable.len());
            for (n, &i) in batchable.iter().enumerate() {
                if let Some(t) = parsed.get(n).and_then(|p| p.clone()) {
                    prefill[i] = Some(t);
                }
            }
        }
    }

    let jobs: Vec<_> = texts.into_iter().zip(prefill).map(|(text, ready)| {
        let (source_lang, target_lang, model, base) = (&source_lang, &target_lang, &model_name, &base);
        async move {
            let start = std::time::Instant::now();
            let outcome = match ready {
                Some(t) => Ok(t),
                None => call_ollama_translate(&text, source_lang, target_lang, model, base).await,
            };
            to_result("[OFFLINE]", text, outcome, model, start)
        }
    }).collect();
    let results = in_lanes(jobs, LANES).await;

    // Contatore ONESTO: il vecchio log diceva "N testi tradotti" contando
    // anche i falliti — 40 errori 404 diventavano "40 tradotti".
    let ok_count = results.iter().filter(|r| !r.translated.starts_with("[ERRORE]")).count();
    let err_count = results.len() - ok_count;
    // L'endpoint nel log è la PROVA IN CAMPO di [ollama-detection-030x]: senza,
    // il log dice cosa è stato tradotto ma non DA DOVE — e il difetto storico
    // era proprio la richiesta che partiva verso l'indirizzo sbagliato.
    if err_count == 0 {
        log::info!("[OFFLINE] Batch completato: {} testi tradotti con {} via {}/api/generate", ok_count, model_name, base);
    } else {
        log::warn!("[OFFLINE] Batch: {} tradotti, {} FALLITI su {} (modello {}, endpoint {})", ok_count, err_count, results.len(), model_name, base);
    }
    Ok(results)
}

/// Una riga fallita resta al suo posto, marcata `[ERRORE]`: la riconoscono i chiamanti.
fn to_result(
    tag: &str,
    original: String,
    outcome: Result<String, String>,
    model: &str,
    start: std::time::Instant,
) -> OfflineTranslationResult {
    let translated = outcome.unwrap_or_else(|e| {
        log::warn!("{} Errore '{}': {}", tag, original.chars().take(30).collect::<String>(), e);
        format!("[ERRORE] {}", e)
    });
    OfflineTranslationResult { original, translated, model: model.to_string(), duration_ms: start.elapsed().as_millis() as u64 }
}

/// Modello richiesto se installato, altrimenti il migliore tra gli installati.
/// Accetta sia il nome esatto ("gemma3:4b") sia il prefisso ("gemma3").
fn resolve_model(requested: Option<String>, installed: &[String]) -> String {
    if let Some(m) = requested {
        if installed.iter().any(|i| i == &m) {
            return m;
        }
        // Prefisso senza tag ("gemma3"): ritorna il nome INSTALLATO completo,
        // non il prefisso — Ollama risolverebbe "gemma3" in "gemma3:latest",
        // che può non esserci (il primo giro di questo test l'ha dimostrato).
        if let Some(hit) = installed.iter().find(|i| i.starts_with(&format!("{}:", m))) {
            return hit.clone();
        }
        let fallback = pick_best_translation_model(installed);
        log::warn!("[OFFLINE] Modello richiesto '{}' NON installato: uso '{}'", m, fallback);
        return fallback;
    }
    pick_best_translation_model(installed)
}

/// Estrae le traduzioni da una risposta a righe numerate ("1. ...", "2) ...").
/// Ritorna un vettore lungo `expected`; None dove la riga manca o non si parsa.
fn parse_numbered_lines(text: &str, expected: usize) -> Vec<Option<String>> {
    let mut out: Vec<Option<String>> = vec![None; expected];
    for line in text.lines() {
        let line = line.trim();
        let Some(dot) = line.find(['.', ')']) else { continue };
        let Ok(n) = line[..dot].trim().parse::<usize>() else { continue };
        if n >= 1 && n <= expected {
            let t = line[dot + 1..].trim();
            if !t.is_empty() {
                out[n - 1] = Some(t.to_string());
            }
        }
    }
    out
}

// ═══════════════════════════════════════════════════════════════════
// FUNZIONI INTERNE
// ═══════════════════════════════════════════════════════════════════

async fn check_ollama_running(base: &str) -> bool {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .unwrap_or_default();

    client.get(base).send().await.is_ok()
}

async fn get_installed_models(base: &str) -> Vec<String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .unwrap_or_default();

    let url = format!("{}/api/tags", base);
    match client.get(&url).send().await {
        Ok(resp) => {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(models) = json["models"].as_array() {
                    return models
                        .iter()
                        .filter_map(|m| m["name"].as_str().map(String::from))
                        .collect();
                }
            }
            vec![]
        }
        Err(_) => vec![],
    }
}

pub(crate) fn pick_best_translation_model(installed: &[String]) -> String {
    // Priorità AGGIORNATE 03/08/2026: la lista vecchia (gemma3>qwen3>llama3)
    // non corrispondeva a NESSUNO dei modelli nuovi e ripiegava sul "primo
    // della lista" — su Foolish Mortals ha scelto un 8B generico invece dello
    // specialista di traduzione installato: ETA 13h invece di ~3h.
    // Ordine: specialisti di traduzione prima (TranslateGemma),
    // poi i generici in ordine di generazione. HY-MT non si sceglie mai da soli:
    // la sua licenza esclude l'Unione Europea, testi prodotti compresi (AR-21).
    let installed: Vec<&String> = installed.iter().filter(|m| !m.contains("hy-mt") && !m.contains("hunyuan")).collect();
    let priorities: [(&str, fn(&str) -> bool); 6] = [
        ("translategemma", |m| m.starts_with("translategemma")),
        ("gemma4", |m| m.starts_with("gemma4")),
        ("gemma3", |m| m.starts_with("gemma3")),
        ("qwen3", |m| m.starts_with("qwen3")),
        ("llama3", |m| m.starts_with("llama3")),
        // llava e simili (visione) NON sono da traduzione: mai preferirli.
        ("", |m| !m.starts_with("llava")),
    ];
    for (_, matches) in &priorities {
        if let Some(m) = installed.iter().find(|m| matches(m.as_str())) {
            return m.to_string();
        }
    }
    installed.first().map(|m| m.to_string()).unwrap_or_default()
}

/// Quanti token può costare tradurre `text`, con largo margine. Senza un tetto
/// proporzionato, un modello che si incarta su una riga («Arrrrrh!») scrive fino
/// a 6144 token: su Memoria (23/12/2026) la corsa restava ferma 2-5 minuti.
fn answer_budget(text: &str) -> u32 {
    text.chars().count() as u32 + 128
}

/// La risposta si è fermata sul tetto dei token invece che da sola.
fn hit_token_limit(json: &serde_json::Value) -> bool {
    json["done_reason"].as_str() == Some("length")
}

/// Chiamata Ollama con prompt libero (usata dal batch a righe numerate).
async fn call_ollama_raw(prompt: &str, model: &str, num_predict: u32, base: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Errore client HTTP: {}", e))?;

    let body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "stream": false,
        // Niente ragionamento nascosto: gemma4 «pensa» prima di tradurre e
        // su Scarlet Hollow (16/12/2026) faceva 3 s a riga invece di 0,55.
        // I modelli che non ragionano ignorano l'opzione.
        "think": false,
        "options": { "temperature": 0.3, "top_p": 0.9, "num_predict": num_predict }
    });

    let url = format!("{}/api/generate", base);
    let resp = client.post(&url).json(&body).send().await
        .map_err(|e| format!("Errore connessione Ollama: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama errore {}: {}", status, body_text));
    }

    let json: serde_json::Value = resp.json().await
        .map_err(|e| format!("Errore parsing risposta: {}", e))?;
    let mut response_text = json["response"].as_str().unwrap_or("").trim().to_string();
    // Troncata: l'ultima riga è quella su cui il modello si è incartato. Si butta
    // e la rifà il per-stringa; le precedenti sono buone.
    if hit_token_limit(&json) {
        response_text = response_text.rsplit_once('\n').map(|(ok, _)| ok.to_string()).unwrap_or_default();
    }
    if response_text.is_empty() {
        return Err("Ollama ha restituito una risposta vuota".to_string());
    }
    Ok(response_text)
}

async fn call_ollama_translate(
    text: &str,
    source_lang: &str,
    target_lang: &str,
    model: &str,
    base: &str,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(LINE_TIMEOUT)
        .build()
        .map_err(|e| format!("Errore client HTTP: {}", e))?;

    let prompt = format!(
        "Translate the following text from {} to {}. \
         Output ONLY the translation, nothing else. \
         Do not add explanations, notes, or quotes. \
         Keep any game control codes EXACTLY as they appear, in the same position — \
         do not translate, remove, reorder or alter them \
         (e.g. \\C[n] \\V[n] \\N[n] \\I[n] and other backslash codes, {{...}} tokens, %1..%9).\n\n{}",
        get_language_name(source_lang), get_language_name(target_lang), text
    );

    let body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "stream": false,
        // Niente ragionamento nascosto: gemma4 «pensa» prima di tradurre e
        // su Scarlet Hollow (16/12/2026) faceva 3 s a riga invece di 0,55.
        // I modelli che non ragionano ignorano l'opzione.
        "think": false,
        "options": {
            "temperature": 0.3,
            "top_p": 0.9,
            "num_predict": answer_budget(text),
        }
    });

    let url = format!("{}/api/generate", base);
    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Errore connessione Ollama: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama errore {}: {}", status, body_text));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Errore parsing risposta: {}", e))?;

    if hit_token_limit(&json) {
        return Err("risposta senza fine: il modello si ripete".to_string());
    }
    let response_text = json["response"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_string();

    if response_text.is_empty() {
        return Err("Ollama ha restituito una risposta vuota".to_string());
    }

    Ok(response_text)
}

// ═══════════════════════════════════════════════════════════════════
// TRADUZIONE CON CONTESTO (glossario + voce personaggio)
// ═══════════════════════════════════════════════════════════════════

/// Coppia di glossario passata dal frontend (camelCase: doNotTranslate).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlossaryPair {
    pub source: String,
    #[serde(default)]
    pub target: String,
    #[serde(default)]
    pub do_not_translate: bool,
}

/// Costruisce il prompt per Ollama iniettando glossario e contesto/voce del
/// personaggio. Funzione pura → unit-testabile senza Ollama.
pub fn build_context_prompt(
    text: &str,
    context: Option<&str>,
    glossary: &[GlossaryPair],
    source_lang: &str,
    target_lang: &str,
) -> String {
    let mut p = String::new();
    p.push_str(&format!(
        "You are a professional video game translator. Translate from {} to {}.\n",
        get_language_name(source_lang), get_language_name(target_lang)
    ));

    if !glossary.is_empty() {
        p.push_str("Apply this glossary exactly and consistently:\n");
        for g in glossary {
            if g.do_not_translate {
                p.push_str(&format!("- \"{}\": keep unchanged (do NOT translate)\n", g.source));
            } else if !g.target.is_empty() {
                p.push_str(&format!("- \"{}\" => \"{}\"\n", g.source, g.target));
            }
        }
    }

    if let Some(c) = context {
        let c = c.trim();
        if !c.is_empty() {
            p.push_str(&format!(
                "This line is spoken by character \"{}\"; keep a consistent voice and register for this speaker.\n",
                c
            ));
        }
    }

    p.push_str(
        "Keep any game control codes EXACTLY as they appear, in the same position — do not translate, \
         remove, reorder or alter them (e.g. \\C[n] \\V[n] \\N[n] \\I[n] and other backslash codes, \
         {...} tokens, %1..%9).\n",
    );
    p.push_str("Output ONLY the translation of the text below — no notes, no quotes, no explanations.\n\n");
    p.push_str(text);
    p
}

/// Traduzione batch con contesto per-stringa (voce personaggio) e glossario
/// condiviso. `contexts` è parallelo a `texts` (None = nessun contesto).
#[command]
pub async fn offline_translate_batch_context(
    texts: Vec<String>,
    contexts: Vec<Option<String>>,
    glossary: Vec<GlossaryPair>,
    source_lang: String,
    target_lang: String,
    model: Option<String>,
    base_url: Option<String>,
) -> Result<Vec<OfflineTranslationResult>, String> {
    let base = ollama_base_url(base_url.as_deref());
    // Questo comando gira una volta per blocco di 30 stringhe: un solo ping
    // lento (2 s) o una /api/tags lenta (3 s) su migliaia di blocchi bastava a
    // far cadere l'intera run (BlackRose, 03/12/2026: 4 run perse così). Si
    // ritenta prima di arrendersi; un Ollama davvero spento fallisce lo stesso.
    let mut installed = Vec::new();
    for attempt in 0..3 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
        if check_ollama_running(&base).await {
            installed = get_installed_models(&base).await;
            if !installed.is_empty() {
                break;
            }
        }
    }
    if installed.is_empty() && !check_ollama_running(&base).await {
        return Err("Ollama non è in esecuzione.".to_string());
    }

    let model_name = resolve_model(model, &installed);
    if model_name.is_empty() {
        return Err("Nessun modello installato.".to_string());
    }

    let jobs: Vec<_> = texts.into_iter().enumerate().map(|(i, text)| {
        let ctx = contexts.get(i).and_then(|c| c.as_deref());
        let prompt = build_context_prompt(&text, ctx, &glossary, &source_lang, &target_lang);
        let (model, base) = (&model_name, &base);
        async move {
            let start = std::time::Instant::now();
            let outcome = call_ollama_with_prompt(&prompt, answer_budget(&text), model, base).await;
            to_result("[OFFLINE-CTX]", text, outcome, model, start)
        }
    }).collect();
    let results = in_lanes(jobs, LANES).await;

    log::info!("[OFFLINE-CTX] Batch completato: {} testi", results.len());
    Ok(results)
}

/// Invia un prompt già costruito a Ollama e ritorna la risposta.
async fn call_ollama_with_prompt(prompt: &str, budget: u32, model: &str, base: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(LINE_TIMEOUT)
        .build()
        .map_err(|e| format!("Errore client HTTP: {}", e))?;

    let body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "stream": false,
        // Niente ragionamento nascosto: gemma4 «pensa» prima di tradurre e
        // su Scarlet Hollow (16/12/2026) faceva 3 s a riga invece di 0,55.
        // I modelli che non ragionano ignorano l'opzione.
        "think": false,
        "options": { "temperature": 0.3, "top_p": 0.9, "num_predict": budget }
    });

    let url = format!("{}/api/generate", base);
    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Errore connessione Ollama: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama errore {}: {}", status, body_text));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Errore parsing risposta: {}", e))?;

    if hit_token_limit(&json) {
        return Err("risposta senza fine: il modello si ripete".to_string());
    }
    let response_text = json["response"].as_str().unwrap_or("").trim().to_string();
    if response_text.is_empty() {
        return Err("Ollama ha restituito una risposta vuota".to_string());
    }
    Ok(response_text)
}

#[cfg(test)]
mod batch_tests {
    use super::*;

    #[test]
    fn resolve_model_keeps_installed_exact() {
        let installed = vec!["gemma3:4b".to_string(), "qwen3:4b".to_string()];
        assert_eq!(resolve_model(Some("qwen3:4b".into()), &installed), "qwen3:4b");
    }

    #[test]
    fn resolve_model_accepts_prefix() {
        let installed = vec!["gemma3:4b".to_string()];
        assert_eq!(resolve_model(Some("gemma3".into()), &installed), "gemma3:4b");
    }

    #[test]
    fn resolve_model_falls_back_when_not_installed() {
        // Il caso del 03/08/2026: 'gemma4:e4b' richiesto, non installato su
        // quella macchina (il modello ESISTE nella libreria Ollama — il 404
        // parla del disco locale, non del registry: verificato l'08/08/2026).
        let installed = vec!["gemma3:4b".to_string(), "qwen3:4b".to_string()];
        assert_eq!(resolve_model(Some("gemma4:e4b".into()), &installed), "gemma3:4b");
    }

    #[test]
    fn resolve_model_empty_when_nothing_installed() {
        assert_eq!(resolve_model(Some("gemma4:e4b".into()), &[]), "");
        assert_eq!(resolve_model(None, &[]), "");
    }

    #[test]
    fn pick_best_prefers_translation_specialists() {
        // La libreria REALE di Davide al 03/08/2026: la priorità vecchia
        // (gemma3>qwen3>llama3) non matchava niente e prendeva il primo
        // della lista → ETA 13h. Deve vincere lo specialista, ma non
        // HY-MT: la licenza esclude l'Unione Europea (AR-21).
        let installed = vec![
            "gemma4:e4b".to_string(),
            "translategemma:12b".to_string(),
            "llava:latest".to_string(),
            "huihui_ai/hy-mt1.5-abliterated:7b".to_string(),
        ];
        assert_eq!(pick_best_translation_model(&installed), "translategemma:12b");
        assert_eq!(pick_best_translation_model(&installed[3..]), "");
    }

    #[test]
    fn pick_best_never_prefers_vision_models() {
        // llava è un modello di VISIONE: va scelto solo se non c'è altro.
        let installed = vec!["llava:latest".to_string(), "gemma4:e4b".to_string()];
        assert_eq!(pick_best_translation_model(&installed), "gemma4:e4b");
        let only_llava = vec!["llava:latest".to_string()];
        assert_eq!(pick_best_translation_model(&only_llava), "llava:latest");
    }

    #[test]
    fn parse_numbered_lines_basic() {
        let out = parse_numbered_lines("1. Ciao\n2. Mondo", 2);
        assert_eq!(out[0].as_deref(), Some("Ciao"));
        assert_eq!(out[1].as_deref(), Some("Mondo"));
    }

    #[test]
    fn parse_numbered_lines_paren_and_holes() {
        // Numerazione con ')' e riga 2 mancante: il buco resta None (→ fallback).
        let out = parse_numbered_lines("1) Salve\n3) Tesoro", 3);
        assert_eq!(out[0].as_deref(), Some("Salve"));
        assert!(out[1].is_none());
        assert_eq!(out[2].as_deref(), Some("Tesoro"));
    }

    #[test]
    fn parse_numbered_lines_ignores_junk_and_out_of_range() {
        // Preamboli del modello, numeri fuori range e righe vuote non sfondano.
        let out = parse_numbered_lines("Here are the translations:\n0. no\n99. no\n1. Sì\n2.   ", 2);
        assert_eq!(out[0].as_deref(), Some("Sì"));
        assert!(out[1].is_none());
    }
}

#[cfg(test)]
mod context_tests {
    use super::*;

    #[test]
    fn test_build_context_prompt_glossary_and_speaker() {
        let gloss = vec![
            GlossaryPair { source: "Liyue".to_string(), target: String::new(), do_not_translate: true },
            GlossaryPair { source: "Sword".to_string(), target: "Spada".to_string(), do_not_translate: false },
        ];
        let p = build_context_prompt("Hello", Some("Eileen"), &gloss, "en", "it");
        assert!(p.contains("from English to Italian"));
        assert!(p.contains("\"Liyue\": keep unchanged"));
        assert!(p.contains("\"Sword\" => \"Spada\""));
        assert!(p.contains("character \"Eileen\""));
        assert!(p.trim_end().ends_with("Hello"));
    }

    #[test]
    fn test_build_context_prompt_no_glossary_no_speaker() {
        let p = build_context_prompt("Hi", None, &[], "en", "it");
        assert!(!p.contains("glossary"));
        assert!(!p.contains("spoken by"));
        assert!(p.trim_end().ends_with("Hi"));
    }

    #[test]
    fn test_build_context_prompt_skips_empty_speaker() {
        let p = build_context_prompt("Yo", Some("   "), &[], "en", "it");
        assert!(!p.contains("spoken by"));
    }
}

#[cfg(test)]
mod lane_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn in_lanes_keeps_order_and_limit() {
        let (now, peak) = (AtomicUsize::new(0), AtomicUsize::new(0));
        let jobs: Vec<_> = (0..12u64).map(|i| {
            let (now, peak) = (&now, &peak);
            async move {
                peak.fetch_max(now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                // La prima di ogni gruppo è la più lenta: l'ordine non deve cambiare.
                tokio::time::sleep(std::time::Duration::from_millis(40 - (i % 4) * 10)).await;
                now.fetch_sub(1, Ordering::SeqCst);
                i
            }
        }).collect();
        assert_eq!(in_lanes(jobs, 4).await, (0..12).collect::<Vec<_>>());
        assert_eq!(peak.load(Ordering::SeqCst), 4);
    }

    /// Misura vera: GS_LANES_FILE = file con una riga di testo per riga.
    #[tokio::test]
    #[ignore = "serve Ollama acceso e un file di righe"]
    async fn measure_lanes() {
        let base = ollama_base_url(None);
        let model = resolve_model(None, &get_installed_models(&base).await);
        let file = std::fs::read_to_string(std::env::var("GS_LANES_FILE").unwrap()).unwrap();
        let prompts: Vec<(String, u32)> = file.lines().filter(|l| !l.trim().is_empty())
            .map(|l| (build_context_prompt(l, None, &[], "en", "it"), answer_budget(l))).collect();
        call_ollama_with_prompt(&prompts[0].0, prompts[0].1, &model, &base).await.unwrap();
        for lanes in [1, LANES] {
            let start = std::time::Instant::now();
            let jobs: Vec<_> = prompts.iter().map(|(p, b)| call_ollama_with_prompt(p, *b, &model, &base)).collect();
            let out = in_lanes(jobs, lanes).await;
            let secs = start.elapsed().as_secs_f64();
            println!("{model} corsie={lanes}: {}/{} ok, {secs:.1}s, {:.2} righe/s",
                out.iter().filter(|r| r.is_ok()).count(), out.len(), out.len() as f64 / secs);
        }
    }
}
