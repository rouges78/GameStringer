//! Pianificatore di "String it".
//!
//! Dato un gioco, raccoglie i fatti che contano (motore e da dove lo sappiamo,
//! anti-cheat, variante del motore) e restituisce l'elenco ORDINATO dei metodi
//! di traduzione da provare: prima quello nativo del motore, poi l'aggancio a
//! runtime, per ultimo l'OCR che funziona su tutto. Il frontend li esegue in
//! ordine e passa al successivo quando uno non scrive nulla nel gioco.
//!
//! La regola (`build_plan`) è una funzione pura: non tocca il disco, così i
//! test la coprono senza giochi veri. Il disco lo legge solo `probe`.

use serde::Serialize;
use std::path::Path;

use crate::engine_detector::{detect_engine, GameEngine};

/// Da dove viene il nome del motore. Decide quanto fidarsi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EngineSource {
    /// File marcatori trovati nella cartella del gioco.
    Files,
    /// Suggerito dal chiamante (nome del gioco, PCGamingWiki, cache).
    Hint,
    /// Nessuna informazione.
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MethodKind {
    /// Scrive le traduzioni nei file del gioco.
    Static,
    /// Inietta codice nel processo del gioco.
    Runtime,
    /// Legge lo schermo: non tocca il gioco.
    Ocr,
    /// Strumento dedicato in un'altra pagina, non ancora automatico.
    Page,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlannedMethod {
    /// Identificativo stabile, lo stesso che il frontend usa per eseguire.
    pub id: &'static str,
    pub kind: MethodKind,
    /// true = parte e finisce senza altre scelte dell'utente.
    pub automatic: bool,
    /// Pagina dello strumento, per i metodi `Page`.
    pub route: Option<&'static str>,
    /// Se presente il metodo non va eseguito; dice perché (es. "anti-cheat").
    pub blocked_by: Option<String>,
    /// Se presente la sonda ha visto che il metodo non troverebbe testo del
    /// gioco (es. "no-game-locres"): resta nel piano, in fondo, ma non si prova.
    pub skip_reason: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TranslationPlan {
    /// Nome del motore come lo mostra l'app ("Unity", "Ren'Py", "Unknown").
    pub engine: String,
    pub engine_source: EngineSource,
    /// 0-100. File marcatori = 90, suggerimento = 50, niente = 0.
    pub confidence: u8,
    /// Anti-cheat trovato nella cartella, se c'è.
    pub anti_cheat: Option<String>,
    /// Tabelle di localizzazione trovate nei TextAsset (solo Unity).
    pub unity_loc_tables: usize,
    /// Codici delle lingue che quelle tabelle contengono ("en", "it", …).
    pub unity_loc_languages: Vec<String>,
    /// Metodi nell'ordine in cui provarli.
    pub methods: Vec<PlannedMethod>,
}

/// Variante di RPG Maker: cambia completamente il metodo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RpgMakerFlavor {
    /// MV / MZ: `data/*.json` in chiaro.
    MvMz,
    /// XP / VX / VX Ace: archivi Ruby Marshal.
    Rgss,
    /// 2000 / 2003: nessun estrattore, solo runtime.
    Rm2k,
}

/// Fatti letti dal disco. Tutto quello che `build_plan` può sapere.
#[derive(Debug, Clone, Default)]
pub struct Facts {
    pub anti_cheat: Option<String>,
    pub rpgmaker: Option<RpgMakerFlavor>,
    /// TextAsset Unity riconosciuti come tabelle di localizzazione.
    pub unity_loc_tables: usize,
    /// Le lingue di quelle tabelle, senza doppioni.
    pub unity_loc_languages: Vec<String>,
    /// `.locres` del GIOCO (non di motore o plugin) contati negli indici.
    /// `None` = non si sa (non Unreal, o un contenitore illeggibile).
    pub unreal_game_locres: Option<usize>,
    /// Copioni `.rpy` di Ren'Py, sciolti in `game/` o elencati negli `.rpa`.
    /// `None` = non Ren'Py, o un archivio illeggibile.
    pub renpy_sources: Option<usize>,
    /// GameMaker: c'è un `data.win` (o `game.unx`/`game.ios`) da leggere?
    /// `None` = non GameMaker.
    pub gm_data_file: Option<bool>,
    /// Tyrano/Electron: copioni `.ks` nell'indice di `app.asar` o in `app/`.
    /// `None` = non Tyrano, o un asar illeggibile.
    pub tyrano_scripts: Option<usize>,
    /// Hendrix: c'è `game_messages.csv`? `None` = non Hendrix.
    pub hendrix_csv: Option<bool>,
    /// Visionaire: c'è il `.vis`? `None` = non Visionaire.
    pub visionaire_vis: Option<bool>,
}

/// Il metodo `id` non troverebbe testo: va dopo il runtime, prima dell'OCR, e
/// non si prova. Così il primo metodo eseguito è uno che ha qualcosa da fare.
fn demote(methods: &mut Vec<PlannedMethod>, id: &str, reason: &'static str) {
    if let Some(i) = methods.iter().position(|m| m.id == id) {
        let mut m = methods.remove(i);
        m.skip_reason = Some(reason);
        let before_ocr = methods.len() - 1;
        methods.insert(before_ocr, m);
    }
}

fn method(id: &'static str, kind: MethodKind, automatic: bool) -> PlannedMethod {
    PlannedMethod { id, kind, automatic, route: None, blocked_by: None, skip_reason: None }
}

fn page(id: &'static str, route: &'static str) -> PlannedMethod {
    PlannedMethod { id, kind: MethodKind::Page, automatic: false, route: Some(route), blocked_by: None, skip_reason: None }
}

/// Il metodo nativo del motore, se ne abbiamo uno. Stessi criteri di
/// riconoscimento che usava il dispatch nel frontend, per non cambiare a quali
/// giochi si applica ciascun ramo.
fn native_methods(engine_lower: &str, facts: &Facts) -> Vec<PlannedMethod> {
    let e = engine_lower;
    let has = |needle: &str| e.contains(needle);

    if has("spike") || has("danganronpa") {
        return vec![method("danganronpa-wad", MethodKind::Static, true)];
    }
    if has("hendrix") {
        return vec![method("hendrix-csv", MethodKind::Static, true)];
    }
    if has("ren'py") || has("renpy") {
        return vec![method("renpy-tl", MethodKind::Static, true)];
    }
    if has("visionaire") {
        return vec![method("visionaire-vis", MethodKind::Static, true)];
    }
    if has("tyrano") || has("nw.js") || has("electron") {
        return vec![method("tyrano-asar", MethodKind::Static, true)];
    }
    if has("unity") {
        let mut methods = Vec::new();
        // Se il gioco ha tabelle di localizzazione si prova prima a scrivere
        // nei suoi file (unity_static.rs, provato in gioco su Lost Host Demo
        // l'11/11/2026): non inietta nulla, quindi vale anche con un
        // anti-cheat. Se il gioco non è fatto per quel metodo, il metodo lo
        // dice e si passa a XUnity.
        if facts.unity_loc_tables > 0 {
            methods.push(method("unity-loc-tables", MethodKind::Static, true));
        }
        // XUnity inietta un loader nel gioco: è runtime, non statico.
        methods.push(method("unity-xunity", MethodKind::Runtime, true));
        return methods;
    }
    if has("unreal") {
        return vec![method("unreal-locres", MethodKind::Static, true)];
    }
    if has("rpg maker") || has("rpgmaker") {
        return match facts.rpgmaker {
            Some(RpgMakerFlavor::MvMz) | None => vec![method("rpgmaker-json", MethodKind::Static, true)],
            Some(RpgMakerFlavor::Rgss) => vec![method("generic-workflow", MethodKind::Static, true)],
            // 2000/2003: niente da estrarre, si va diretti al runtime.
            Some(RpgMakerFlavor::Rm2k) => vec![],
        };
    }
    if has("godot") {
        return vec![page("godot-pck", "/godot-translator")];
    }
    // 'wolf' da solo prenderebbe anche Wolfenstein (id Tech).
    if has("wolf") && has("rpg") {
        return vec![page("wolfrpg", "/wolfrpg-patcher")];
    }
    if has("creation engine") || has("bethesda") {
        return vec![page("bethesda", "/bethesda-patcher")];
    }
    if has("criware") || e.split(|c: char| !c.is_alphanumeric()).any(|w| w == "cri") {
        return vec![page("cri", "/cri-patcher")];
    }
    if has("telltale") {
        return vec![page("telltale", "/telltale-patcher")];
    }
    // GameMaker e tutto il resto: scansione generica dei file di testo.
    vec![method("generic-workflow", MethodKind::Static, true)]
}

/// La regola. Pura: stessi ingressi, stesso piano.
pub fn build_plan(engine: &str, source: EngineSource, facts: &Facts) -> TranslationPlan {
    let known = !engine.trim().is_empty() && !engine.eq_ignore_ascii_case("unknown");
    let (engine, source) = if known {
        (engine.to_string(), source)
    } else {
        ("Unknown".to_string(), EngineSource::None)
    };
    let confidence = match source {
        EngineSource::Files => 90,
        EngineSource::Hint => 50,
        EngineSource::None => 0,
    };

    let mut methods = native_methods(&engine.to_lowercase(), facts);
    // Dopo il metodo nativo: aggancio a runtime, poi OCR che va su tutto.
    methods.push(method("runtime-hook", MethodKind::Runtime, true));
    methods.push(method("ocr-overlay", MethodKind::Ocr, false));

    // Le sonde hanno visto che il metodo nativo non troverebbe testo.
    // Unreal: solo `.locres` di motore e plugin (DREAD FLATS, 10/12/2026).
    // Lì i testi possono stare in un DataTable con una colonna per lingua
    // (`unreal_language_table.rs`, DREAD FLATS 17/12/2026): si prova per
    // primo, e se il gioco non ne ha lo dice e si passa al runtime.
    if facts.unreal_game_locres == Some(0) {
        demote(&mut methods, "unreal-locres", "no-game-locres");
        methods.insert(0, method("unreal-language-table", MethodKind::Static, true));
    }
    // Ren'Py: solo `.rpyc` compilati, niente copioni da cui estrarre.
    if facts.renpy_sources == Some(0) {
        demote(&mut methods, "renpy-tl", "no-rpy-sources");
    }
    // GameMaker senza `data.win`: il percorso GameMaker del workflow parte da
    // lì (es. «single runtime executable», con i dati dentro l'exe).
    if facts.gm_data_file == Some(false) {
        demote(&mut methods, "generic-workflow", "no-data-win");
    }
    // Electron/NW.js senza copioni `.ks`: un'app web qualunque, non Tyrano.
    if facts.tyrano_scripts == Some(0) {
        demote(&mut methods, "tyrano-asar", "no-ks-scripts");
    }
    if facts.hendrix_csv == Some(false) {
        demote(&mut methods, "hendrix-csv", "no-messages-csv");
    }
    if facts.visionaire_vis == Some(false) {
        demote(&mut methods, "visionaire-vis", "no-vis-file");
    }

    // Con un anti-cheat non si inietta nulla nel processo: rischio di ban.
    if let Some(name) = &facts.anti_cheat {
        for m in methods.iter_mut().filter(|m| m.kind == MethodKind::Runtime) {
            m.blocked_by = Some(format!("anti-cheat:{name}"));
        }
    }

    TranslationPlan {
        engine,
        engine_source: source,
        confidence,
        anti_cheat: facts.anti_cheat.clone(),
        unity_loc_tables: facts.unity_loc_tables,
        unity_loc_languages: facts.unity_loc_languages.clone(),
        methods,
    }
}

fn rpgmaker_flavor(dir: &Path) -> Option<RpgMakerFlavor> {
    let exists = |rel: &str| dir.join(rel).exists();
    if exists("www/data/System.json") || exists("data/System.json") {
        return Some(RpgMakerFlavor::MvMz);
    }
    if exists("RPG_RT.exe") || exists("RPG_RT.ldb") {
        return Some(RpgMakerFlavor::Rm2k);
    }
    let rgss = ["Game.rgss3a", "Game.rgss2a", "Game.rgssad", "Data/System.rvdata2", "Data/System.rvdata", "Data/System.rxdata"];
    if rgss.iter().any(|f| exists(f)) {
        return Some(RpgMakerFlavor::Rgss);
    }
    None
}

/// Legge dal disco i fatti che servono alla regola. `engine` serve a non
/// cercare tabelle Unity in un gioco che Unity non è.
fn probe(dir: &Path, engine: &str) -> Facts {
    let (anti_cheat, _) = super::unity_patcher::detect_anti_cheat_files(&dir.to_string_lossy());
    let tables = if engine.to_lowercase().contains("unity") {
        super::unity_loc_tables::scan(dir)
    } else {
        Vec::new()
    };
    let mut unity_loc_languages: Vec<String> = tables.iter().flat_map(|t| t.recognized.languages.iter().cloned()).collect();
    unity_loc_languages.sort();
    unity_loc_languages.dedup();
    // Solo gli indici dei contenitori: niente dati, niente decompressione.
    // Un conteggio incompleto vale come «non si sa», salvo che abbia già
    // trovato `.locres` del gioco.
    let unreal_game_locres = if engine.to_lowercase().contains("unreal") {
        let census = super::unreal_iostore::census_locres(dir);
        (census.unreadable == 0 || census.game > 0).then_some(census.game)
    } else {
        None
    };
    let lower = engine.to_lowercase();
    let renpy_sources = (lower.contains("renpy") || lower.contains("ren'py")).then(|| renpy_source_count(dir)).flatten();
    let gm_data_file = (lower.contains("gamemaker") || lower.contains("game maker"))
        .then(|| super::gamemaker_patcher::find_data_win(&dir.to_string_lossy()).is_some());
    let tyrano_scripts = (lower.contains("tyrano") || lower.contains("nw.js") || lower.contains("electron"))
        .then(|| super::tyranoscript_patcher::ks_script_count(dir))
        .flatten();
    let hendrix_csv = lower.contains("hendrix").then(|| super::hendrix_csv_patcher::find_csv(dir).is_some());
    let visionaire_vis = lower.contains("visionaire")
        .then(|| super::visionaire_patcher::find_vis_file(&dir.to_string_lossy()).is_some());
    Facts {
        anti_cheat,
        rpgmaker: rpgmaker_flavor(dir),
        unity_loc_tables: tables.len(),
        unity_loc_languages,
        unreal_game_locres,
        renpy_sources,
        gm_data_file,
        tyrano_scripts,
        hendrix_csv,
        visionaire_vis,
    }
}

/// I copioni `.rpy` che `renpy-tl` può leggere: sciolti sotto `game/` (non le
/// traduzioni in `tl/`, non i nostri `gs_*`) più quelli elencati negli indici
/// di `game/*.rpa`. Senza copioni l'estrazione non ha nulla, anche se i
/// `.rpyc` ci sono. `None` se un archivio non si legge e non s'è trovato nulla.
fn renpy_source_count(dir: &Path) -> Option<usize> {
    let game = dir.join("game");
    let is_rpy = |name: &str| name.to_lowercase().ends_with(".rpy");
    let mut count = walkdir::WalkDir::new(&game)
        .max_depth(12)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter(|e| {
            let name = e.file_name().to_string_lossy();
            is_rpy(&name) && !name.starts_with("gs_")
                && !e.path().strip_prefix(&game).map_or(false, |rel| rel.starts_with("tl"))
        })
        .count();
    let mut unreadable = 0;
    for entry in std::fs::read_dir(&game).into_iter().flatten().flatten() {
        let path = entry.path();
        if !path.extension().map_or(false, |x| x.eq_ignore_ascii_case("rpa")) {
            continue;
        }
        match super::rpa_extractor::rpa_names(&path) {
            Ok(names) => count += names.iter().filter(|n| is_rpy(n)).count(),
            Err(e) => {
                log::warn!("sonda Ren'Py: {} illeggibile: {}", path.display(), e);
                unreadable += 1;
            }
        }
    }
    (unreadable == 0 || count > 0).then_some(count)
}

/// Piano di traduzione per un gioco installato.
///
/// `engine_hint` è il motore che il chiamante conosce già (nome del gioco,
/// PCGamingWiki): si usa solo se i file non bastano a riconoscerlo.
#[tauri::command(rename_all = "camelCase")]
pub async fn plan_translation(game_path: String, engine_hint: Option<String>) -> Result<TranslationPlan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Path::new(&game_path);
        if !dir.is_dir() {
            return Err("Cartella del gioco non trovata".to_string());
        }
        Ok(plan_for(dir, engine_hint))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Il piano per una cartella di gioco: legge il disco, poi applica la regola.
fn plan_for(dir: &Path, engine_hint: Option<String>) -> TranslationPlan {
    let detected = detect_engine(dir);
    let (engine, source) = if detected != GameEngine::Unknown {
        (detected.as_str().to_string(), EngineSource::Files)
    } else {
        (engine_hint.unwrap_or_default(), EngineSource::Hint)
    };
    let facts = probe(dir, &engine);
    build_plan(&engine, source, &facts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(plan: &TranslationPlan) -> Vec<&'static str> {
        plan.methods.iter().map(|m| m.id).collect()
    }

    #[test]
    fn native_method_comes_first_then_runtime_then_ocr() {
        let plan = build_plan("Ren'Py", EngineSource::Files, &Facts::default());
        assert_eq!(ids(&plan), ["renpy-tl", "runtime-hook", "ocr-overlay"]);
        assert_eq!(plan.confidence, 90);
    }

    #[test]
    fn every_plan_ends_with_ocr_so_there_is_always_a_way() {
        for engine in ["Unity", "Unreal Engine", "Godot", "Kirikiri", "Unknown", ""] {
            let plan = build_plan(engine, EngineSource::Hint, &Facts::default());
            assert_eq!(plan.methods.last().map(|m| m.id), Some("ocr-overlay"), "{engine}");
        }
    }

    #[test]
    fn unknown_engine_has_zero_confidence_and_generic_first() {
        for engine in ["Unknown", "unknown", "  ", ""] {
            let plan = build_plan(engine, EngineSource::Files, &Facts::default());
            assert_eq!(plan.engine, "Unknown");
            assert_eq!(plan.engine_source, EngineSource::None);
            assert_eq!(plan.confidence, 0);
            assert_eq!(plan.methods[0].id, "generic-workflow");
        }
    }

    #[test]
    fn hint_is_trusted_less_than_files() {
        let plan = build_plan("Unity", EngineSource::Hint, &Facts::default());
        assert_eq!(plan.confidence, 50);
    }

    #[test]
    fn anti_cheat_blocks_every_injection_but_not_static_or_ocr() {
        let facts = Facts { anti_cheat: Some("EasyAntiCheat".into()), ..Facts::default() };

        let unity = build_plan("Unity", EngineSource::Files, &facts);
        assert_eq!(unity.anti_cheat.as_deref(), Some("EasyAntiCheat"));
        for m in &unity.methods {
            let blocked = m.blocked_by.as_deref() == Some("anti-cheat:EasyAntiCheat");
            assert_eq!(blocked, m.kind == MethodKind::Runtime, "{}", m.id);
        }
        // Unity con anti-cheat: XUnity e hook bloccati, resta l'OCR.
        let runnable: Vec<_> = unity.methods.iter().filter(|m| m.blocked_by.is_none()).map(|m| m.id).collect();
        assert_eq!(runnable, ["ocr-overlay"]);

        let unreal = build_plan("Unreal Engine", EngineSource::Files, &facts);
        assert!(unreal.methods[0].blocked_by.is_none(), "il pak statico non inietta nulla");
    }

    #[test]
    fn unity_loc_tables_come_before_xunity_and_survive_an_anti_cheat() {
        let none = build_plan("Unity", EngineSource::Files, &Facts::default());
        assert_eq!(ids(&none), ["unity-xunity", "runtime-hook", "ocr-overlay"]);

        let facts = Facts { unity_loc_tables: 3, unity_loc_languages: vec!["en".into(), "it".into()], ..Facts::default() };
        let plan = build_plan("Unity", EngineSource::Files, &facts);
        assert_eq!(plan.unity_loc_languages, ["en", "it"]);
        assert_eq!(ids(&plan), ["unity-loc-tables", "unity-xunity", "runtime-hook", "ocr-overlay"]);
        assert_eq!(plan.unity_loc_tables, 3);
        assert!(plan.methods[0].automatic);

        // scrivere nei file non inietta nulla: con un anti-cheat resta l'unico
        // metodo automatico
        let guarded = Facts { unity_loc_tables: 3, anti_cheat: Some("BattlEye".into()), ..Facts::default() };
        let plan = build_plan("Unity", EngineSource::Files, &guarded);
        let runnable: Vec<_> = plan.methods.iter().filter(|m| m.blocked_by.is_none()).map(|m| m.id).collect();
        assert_eq!(runnable, ["unity-loc-tables", "ocr-overlay"]);

        // le tabelle sono un fatto Unity: su altri motori non creano metodi
        let renpy = build_plan("Ren'Py", EngineSource::Files, &facts);
        assert_eq!(ids(&renpy), ["renpy-tl", "runtime-hook", "ocr-overlay"]);
    }

    #[test]
    fn unreal_without_game_locres_goes_after_runtime_and_is_skipped() {
        let none = Facts { unreal_game_locres: Some(0), ..Facts::default() };
        let plan = build_plan("Unreal Engine", EngineSource::Files, &none);
        assert_eq!(ids(&plan), vec!["unreal-language-table", "runtime-hook", "unreal-locres", "ocr-overlay"]);
        assert_eq!(plan.methods[2].skip_reason, Some("no-game-locres"));

        // Con testo del gioco, o se non si sa, l'ordine resta quello di prima.
        for facts in [Facts { unreal_game_locres: Some(4), ..Facts::default() }, Facts::default()] {
            let plan = build_plan("Unreal Engine", EngineSource::Files, &facts);
            assert_eq!(ids(&plan), vec!["unreal-locres", "runtime-hook", "ocr-overlay"]);
            assert!(plan.methods.iter().all(|m| m.skip_reason.is_none()));
            // la tabella delle lingue si cerca solo quando i .locres del gioco mancano
            assert!(!ids(&plan).contains(&"unreal-language-table"));
        }
    }

    #[test]
    fn renpy_without_scripts_and_gamemaker_without_data_win_go_after_runtime() {
        let renpy = Facts { renpy_sources: Some(0), ..Facts::default() };
        let plan = build_plan("Ren'Py", EngineSource::Files, &renpy);
        assert_eq!(ids(&plan), vec!["runtime-hook", "renpy-tl", "ocr-overlay"]);
        assert_eq!(plan.methods[1].skip_reason, Some("no-rpy-sources"));

        let gm = Facts { gm_data_file: Some(false), ..Facts::default() };
        let plan = build_plan("GameMaker", EngineSource::Files, &gm);
        assert_eq!(ids(&plan), vec!["runtime-hook", "generic-workflow", "ocr-overlay"]);
        assert_eq!(plan.methods[1].skip_reason, Some("no-data-win"));

        // Con i copioni o il data.win, nessun cambio.
        let plan = build_plan("Ren'Py", EngineSource::Files, &Facts { renpy_sources: Some(3), ..Facts::default() });
        assert_eq!(ids(&plan)[0], "renpy-tl");
        let plan = build_plan("GameMaker", EngineSource::Files, &Facts { gm_data_file: Some(true), ..Facts::default() });
        assert_eq!(ids(&plan)[0], "generic-workflow");
    }

    #[test]
    fn renpy_source_count_reads_loose_scripts_but_not_translations() {
        let tmp = tempfile::TempDir::new().unwrap();
        let game = tmp.path().join("game");
        std::fs::create_dir_all(game.join("tl/italian")).unwrap();
        std::fs::write(game.join("script.rpyc"), b"x").unwrap();
        std::fs::write(game.join("tl/italian/script.rpy"), b"x").unwrap();
        std::fs::write(game.join("gs_language.rpy"), b"x").unwrap();
        assert_eq!(renpy_source_count(tmp.path()), Some(0), "solo .rpyc, traduzioni e file nostri");
        std::fs::write(game.join("script.rpy"), b"x").unwrap();
        assert_eq!(renpy_source_count(tmp.path()), Some(1));
        std::fs::write(game.join("archive.rpa"), b"non un rpa").unwrap();
        assert_eq!(renpy_source_count(tmp.path()), Some(1), "un archivio rotto non toglie quel che s'è visto");
        std::fs::remove_file(game.join("script.rpy")).unwrap();
        assert_eq!(renpy_source_count(tmp.path()), None, "archivio illeggibile e niente copioni: non si sa");
    }

    #[test]
    fn rpg_maker_flavor_changes_the_method() {
        let plan = |flavor| {
            let facts = Facts { rpgmaker: flavor, ..Facts::default() };
            ids(&build_plan("RPG Maker", EngineSource::Files, &facts))
        };
        assert_eq!(plan(Some(RpgMakerFlavor::MvMz))[0], "rpgmaker-json");
        assert_eq!(plan(Some(RpgMakerFlavor::Rgss))[0], "generic-workflow");
        // 2000/2003: nessun metodo statico, si parte dal runtime.
        assert_eq!(plan(Some(RpgMakerFlavor::Rm2k)), ["runtime-hook", "ocr-overlay"]);
    }

    #[test]
    fn hendrix_wins_over_rpg_maker_and_wolfenstein_is_not_wolf_rpg() {
        let hendrix = build_plan("Hendrix Localization", EngineSource::Files, &Facts::default());
        assert_eq!(hendrix.methods[0].id, "hendrix-csv");

        let wolf = build_plan("Wolf RPG Editor", EngineSource::Files, &Facts::default());
        assert_eq!(wolf.methods[0].route, Some("/wolfrpg-patcher"));

        let wolfenstein = build_plan("id Tech (Wolfenstein)", EngineSource::Hint, &Facts::default());
        assert_eq!(wolfenstein.methods[0].id, "generic-workflow");
    }

    #[test]
    fn cri_matches_as_a_whole_word_only() {
        let cri = build_plan("CRI Middleware", EngineSource::Hint, &Facts::default());
        assert_eq!(cri.methods[0].id, "cri");
        let criware = build_plan("CRIWARE", EngineSource::Hint, &Facts::default());
        assert_eq!(criware.methods[0].id, "cri");
        // "Scripting" contiene «cri» ma non è CRI.
        let other = build_plan("Custom Scripting Engine", EngineSource::Hint, &Facts::default());
        assert_eq!(other.methods[0].id, "generic-workflow");
    }

    #[test]
    fn page_methods_are_not_automatic_and_carry_their_route() {
        let plan = build_plan("Godot", EngineSource::Files, &Facts::default());
        let first = &plan.methods[0];
        assert_eq!(first.kind, MethodKind::Page);
        assert!(!first.automatic);
        assert_eq!(first.route, Some("/godot-translator"));
    }

    #[test]
    fn probe_reads_rpg_maker_flavor_from_disk() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(rpgmaker_flavor(tmp.path()), None);

        std::fs::create_dir_all(tmp.path().join("www/data")).unwrap();
        std::fs::write(tmp.path().join("www/data/System.json"), "{}").unwrap();
        assert_eq!(rpgmaker_flavor(tmp.path()), Some(RpgMakerFlavor::MvMz));

        let old = tempfile::tempdir().unwrap();
        std::fs::write(old.path().join("RPG_RT.exe"), "").unwrap();
        assert_eq!(rpgmaker_flavor(old.path()), Some(RpgMakerFlavor::Rm2k));

        let ace = tempfile::tempdir().unwrap();
        std::fs::write(ace.path().join("Game.rgss3a"), "").unwrap();
        assert_eq!(rpgmaker_flavor(ace.path()), Some(RpgMakerFlavor::Rgss));
    }
    #[test]
    fn tyrano_hendrix_and_visionaire_without_their_files_go_after_runtime() {
        for (engine, facts, id, reason) in [
            ("Electron", Facts { tyrano_scripts: Some(0), ..Facts::default() }, "tyrano-asar", "no-ks-scripts"),
            ("Hendrix Localization", Facts { hendrix_csv: Some(false), ..Facts::default() }, "hendrix-csv", "no-messages-csv"),
            ("Visionaire Studio", Facts { visionaire_vis: Some(false), ..Facts::default() }, "visionaire-vis", "no-vis-file"),
        ] {
            let plan = build_plan(engine, EngineSource::Files, &facts);
            assert_eq!(ids(&plan), vec!["runtime-hook", id, "ocr-overlay"], "{engine}");
            assert_eq!(plan.methods[1].skip_reason, Some(reason));
            // Se il file c'è, o non si sa, il metodo nativo resta primo.
            assert_eq!(ids(&build_plan(engine, EngineSource::Files, &Facts::default()))[0], id);
        }
    }

    #[test]
    fn probe_counts_ks_scripts_and_finds_hendrix_and_vis_files() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("resources/app/data/scenario");
        std::fs::create_dir_all(&app).unwrap();
        assert_eq!(probe(dir.path(), "Electron").tyrano_scripts, Some(0));
        std::fs::write(app.join("first.ks"), "[cm]").unwrap();
        assert_eq!(probe(dir.path(), "TyranoScript").tyrano_scripts, Some(1));
        assert_eq!(probe(dir.path(), "Hendrix").hendrix_csv, Some(false));
        std::fs::write(dir.path().join("game_messages.csv"), "Context,Original\n").unwrap();
        assert_eq!(probe(dir.path(), "Hendrix").hendrix_csv, Some(true));
        assert_eq!(probe(dir.path(), "Visionaire Studio").visionaire_vis, Some(false));
        assert_eq!(probe(dir.path(), "Unity").tyrano_scripts, None);
    }

}

/// Banco di prova su giochi VERI, in sola lettura: per ogni gioco installato,
/// quale motore riconosce il piano e quale metodo proverebbe per primo. Non
/// traduce nulla e non dice se il metodo poi riesce: misura la SCELTA.
///
/// I giochi sono quelli che Steam dà per installati (`appmanifest_*.acf` con
/// `StateFlags` 4): le cartelle in `common` non bastano, molte sono resti di
/// giochi disinstallati (salvataggi, backup, BepInEx) e risultano «Unknown».
///
/// Il confronto è con `bench/string-it-plan.tsv`: un gioco che cambia riga fa
/// fallire il test, uno non più installato si salta, uno nuovo si segnala.
/// `GS_BENCH_WRITE=1` riscrive il file con quello che si vede ora.
///
/// ```bash
/// cd src-tauri && GS_BENCH_LIBRARIES="C:/Program Files (x86)/Steam/steamapps;E:/SteamLibrary/steamapps" ///   cargo test --bin gamestringer -- commands::translation_plan::real_bench::real_games_plan_bench --ignored --nocapture --exact
/// ```
#[cfg(test)]
mod real_bench {
    use super::*;
    use std::collections::BTreeMap;

    const EXPECTED: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/bench/string-it-plan.tsv");
    const HEADER: &str = "gioco\tmotore\tfonte\tprimo metodo\tanti-cheat\ttabelle";

    /// Il primo metodo che String it eseguirebbe da solo: automatico e non
    /// bloccato. `-` se resta solo ciò che richiede l'utente (pagina, OCR).
    fn first_automatic(plan: &TranslationPlan) -> &'static str {
        plan.methods.iter().find(|m| m.automatic && m.blocked_by.is_none()).map(|m| m.id).unwrap_or("-")
    }

    /// Il valore di una chiave in un `.acf`: `"installdir" "Lost Host Demo"`.
    fn acf_value(acf: &str, key: &str) -> Option<String> {
        let line = acf.lines().find(|l| l.trim_start().starts_with(&format!("\"{key}\"")))?;
        line.rsplit('"').nth(1).map(str::to_string)
    }

    /// Cartelle dei giochi installati in una libreria Steam (`…/steamapps`).
    fn installed_games(steamapps: &Path) -> Vec<std::path::PathBuf> {
        let entries = std::fs::read_dir(steamapps).unwrap_or_else(|e| panic!("{}: {e}", steamapps.display()));
        entries
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("appmanifest_"))
            .filter_map(|e| std::fs::read_to_string(e.path()).ok())
            .filter(|acf| acf_value(acf, "StateFlags").as_deref() == Some("4"))
            .filter_map(|acf| acf_value(&acf, "installdir"))
            // strumenti di Steam, non giochi
            .filter(|dir| !["Steamworks Shared", "SteamVR", "Steam Controller Configs"].contains(&dir.as_str()))
            .map(|dir| steamapps.join("common").join(dir))
            .filter(|path| path.is_dir())
            .collect()
    }

    fn row(plan: &TranslationPlan) -> String {
        format!(
            "{}\t{:?}\t{}\t{}\t{}",
            plan.engine,
            plan.engine_source,
            first_automatic(plan),
            plan.anti_cheat.as_deref().unwrap_or("-"),
            plan.unity_loc_tables
        )
    }

    #[test]
    #[ignore]
    fn real_games_plan_bench() {
        let libraries = std::env::var("GS_BENCH_LIBRARIES").expect("GS_BENCH_LIBRARIES non impostata");
        let mut seen: BTreeMap<String, String> = BTreeMap::new();
        for library in libraries.split(';').filter(|l| !l.trim().is_empty()) {
            for game in installed_games(Path::new(library.trim())) {
                let name = game.file_name().unwrap().to_string_lossy().to_string();
                seen.insert(name, row(&plan_for(&game, None)));
            }
        }

        let expected: BTreeMap<String, String> = std::fs::read_to_string(EXPECTED)
            .unwrap_or_default()
            .lines()
            .skip(1)
            .filter_map(|line| line.split_once('\t'))
            .map(|(name, rest)| (name.to_string(), rest.to_string()))
            .collect();

        let mut changed = Vec::new();
        println!("{HEADER}");
        for (name, now) in &seen {
            let mark = match expected.get(name) {
                Some(before) if before == now => "  ",
                Some(before) => {
                    changed.push(format!("{name}: era «{before}», ora «{now}»"));
                    "≠ "
                }
                None => "+ ",
            };
            println!("{mark}{name}\t{now}");
        }
        let unknown = seen.values().filter(|r| r.split('\t').nth(1) != Some("Files")).count();
        println!("giochi={} | motore non riconosciuto dai file={}", seen.len(), unknown);

        if std::env::var("GS_BENCH_WRITE").is_ok() {
            let mut out = format!("{HEADER}\n");
            for (name, now) in &seen {
                out.push_str(&format!("{name}\t{now}\n"));
            }
            std::fs::create_dir_all(Path::new(EXPECTED).parent().unwrap()).unwrap();
            std::fs::write(EXPECTED, out).unwrap();
            println!("scritto {EXPECTED}");
            return;
        }
        assert!(changed.is_empty(), "il piano è cambiato per {} giochi:
{}", changed.len(), changed.join("
"));
    }
}
