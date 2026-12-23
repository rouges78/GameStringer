//! Windows sa che una corsa di String it è in corso: niente sospensione e
//! avanzamento sull'icona nella barra. Lo schermo può spegnersi.

use std::sync::mpsc::{channel, Sender};
use std::sync::OnceLock;
use tauri::window::{ProgressBarState, ProgressBarStatus};

/// La richiesta vale per il thread che la fa: serve sempre lo stesso.
#[cfg(windows)]
fn apply(active: bool) -> u32 {
    use winapi::um::winbase::SetThreadExecutionState;
    use winapi::um::winnt::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
    let flags = if active { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS };
    // Ritorna lo stato precedente.
    unsafe { SetThreadExecutionState(flags) }
}

fn keep_awake(active: bool) {
    static THREAD: OnceLock<Sender<bool>> = OnceLock::new();
    let sender = THREAD.get_or_init(|| {
        let (tx, rx) = channel::<bool>();
        std::thread::spawn(move || {
            for active in rx {
                #[cfg(windows)]
                apply(active);
                #[cfg(not(windows))]
                let _ = active;
            }
        });
        tx
    });
    let _ = sender.send(active);
}

#[tauri::command]
pub fn run_presence(window: tauri::Window, active: bool, percent: Option<u64>) -> Result<(), String> {
    keep_awake(active);
    let status = match (active, percent) {
        (false, _) => ProgressBarStatus::None,
        (true, Some(_)) => ProgressBarStatus::Normal,
        (true, None) => ProgressBarStatus::Indeterminate,
    };
    window
        .set_progress_bar(ProgressBarState { status: Some(status), progress: percent.map(|p| p.min(100)) })
        .map_err(|e| e.to_string())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use winapi::um::winnt::ES_SYSTEM_REQUIRED;

    #[test]
    fn la_richiesta_si_prende_e_si_rilascia() {
        apply(true);
        assert_ne!(apply(false) & ES_SYSTEM_REQUIRED, 0, "durante la corsa la richiesta c'è");
        assert_eq!(apply(false) & ES_SYSTEM_REQUIRED, 0, "dopo il rilascio non c'è più");
    }
}
