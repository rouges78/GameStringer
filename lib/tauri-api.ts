// Wrapper per l'API Tauri v2, reso più robusto per l'uso in ambienti ibridi (browser/Tauri)
import { clientLogger } from '@/lib/client-logger';

// Controlla una sola volta se l'app è in esecuzione all'interno di Tauri.
const IS_TAURI = typeof window !== 'undefined' && (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ !== undefined;

let tauriInvoke: ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null = null;

/**
 * Invoca un comando del backend Rust in modo sicuro.
 * Se l'app non è in esecuzione in un ambiente Tauri, lancia un errore controllato
 * invece di causare un crash.
 * @param cmd Il comando da invocare.
 * @param args Gli argomenti per il comando.
 * @returns Una Promise che si risolve con il risultato del comando.
 */
export const invoke = async <T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
  if (!IS_TAURI) {
    const errorMsg = `Comando Tauri '${cmd}' bloccato: l'app non è in esecuzione in ambiente Tauri.`;
    clientLogger.warn(errorMsg, args);
    throw new Error(errorMsg);
  }

  // Inizializzazione lazy dell'API di Tauri per evitare import non necessari.
  if (!tauriInvoke) {
    try {
      const { invoke: coreInvoke } = await import('@tauri-apps/api/core');
      tauriInvoke = coreInvoke;
    } catch (e: unknown) {
      clientLogger.error("Impossibile caricare il modulo @tauri-apps/api/core:", e);
      throw new Error("Impossibile caricare il modulo API di Tauri.");
    }
  }

  try {
    // Tauri converte automaticamente camelCase JS → snake_case Rust
    // Non serve normalizzazione manuale
    const safeArgs = args;

    clientLogger.debug(`Invocando comando Tauri: ${cmd}`, safeArgs);
    const result = await tauriInvoke(cmd, safeArgs);
    
    // Maschera password nei log per sicurezza
    const sanitizeForLog = (obj: unknown): unknown => {
      if (!obj || typeof obj !== 'object') return obj;
      const sanitized = { ...obj as Record<string, unknown> };
      const sensitiveKeys = ['password', 'api_key', 'api_key_encrypted', 'secret', 'token'];
      for (const key of Object.keys(sanitized)) {
        if (sensitiveKeys.some(k => key.toLowerCase().includes(k)) && sanitized[key]) {
          sanitized[key] = '***';
        }
      }
      return sanitized;
    };
    // Evita di scaricare in console oggetti enormi (es. 2216 giochi, cache lingue/cover):
    // riassunto compatto per array/oggetti grandi, dettaglio solo per i piccoli.
    const summarizeForLog = (val: unknown): unknown => {
      if (Array.isArray(val)) return `Array(${val.length})`;
      if (val && typeof val === 'object') {
        const keys = Object.keys(val as Record<string, unknown>);
        return keys.length > 12 ? `Object(${keys.length} chiavi)` : sanitizeForLog(val);
      }
      return val;
    };
    clientLogger.debug(`Risultato comando ${cmd}:`, summarizeForLog(result));
    return result as T;
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    
    // Gestisci con messaggi carini gli errori di credenziali mancanti (sono normali)
    if (errorMessage.includes('Nessuna credenziale') || errorMessage.includes('salvata')) {
      clientLogger.info(`💡 ${cmd}: Credenziali non configurate (normale al primo avvio). Vai su Settings per configurarle! 🎮`);
      
      // Crea un errore più carino per l'utente
      const friendlyError = new Error(`💡 Credenziali non configurate. Vai su Settings per configurare Steam! 🎮`);
      friendlyError.name = 'CredentialsNotConfigured';
      throw friendlyError;
    } else if (errorMessage.includes('Command') && errorMessage.includes('not found')) {
      // Gestisci comandi mancanti come warning (es. moduli disabilitati)
      clientLogger.warn(`⚠️ Comando Tauri non disponibile: '${cmd}' (backend feature potrebbe essere disabilitata). Uso fallback locale.`);
    } else if (errorMessage.includes('non trovato') || errorMessage.includes('not found')) {
      // Errori di ricerca "non trovato" sono normali, non loggare
    } else if (cmd === 'check_for_updates' && (errorMessage.includes('timeout') || errorMessage.includes('connection'))) {
      // Errori di rete per check aggiornamenti sono normali, non loggare
    } else if (cmd === 'translate_text_simple' && errorMessage.includes('429')) {
      // Google frena le richieste: il chiamante ripiega, non è un guasto.
      clientLogger.warn(`🔎 ${cmd}: Google Translate chiede di aspettare (429).`);
    } else if (errorMessage.includes('Rate limit')) {
      // Rate limit Steam è normale, non loggare
    } else if (cmd === 'fetch_game_languages' && (errorMessage.includes('403') || errorMessage.includes('429'))) {
      // Errori Steam API per lingue sono normali (rate limiting), non loggare
    } else if (errorMessage.includes('Credenziali corrotte') || errorMessage.includes('Riconnettiti a Steam')) {
      // Credenziali corrotte - messaggio già gestito, non loggare come errore
      clientLogger.info('ℹ️ Credenziali Steam rimosse. Riconnettiti nelle Impostazioni.');
    } else if ((cmd === 'load_renpy_translations' || cmd === 'load_hendrix_translations') && errorMessage.includes('os error 2')) {
      // Nessun checkpoint precedente: è la NORMA alla prima traduzione di un
      // gioco, e il chiamante ha già `catch { /* nessun checkpoint */ }`.
      // In rosso sembrava un guasto proprio nel momento in cui l'utente guarda
      // la barra con più ansia.
      clientLogger.debug(`🔎 ${cmd}: nessun checkpoint precedente (atteso).`);
    } else if (cmd === 'extract_all_renpy_strings' && errorMessage.includes('.rpy')) {
      // Tentativo-1 del flusso Ren'Py: i giochi commerciali tengono i copioni
      // DENTRO game/*.rpa, quindi "Nessun file .rpy trovato" è l'esito ATTESO
      // prima che runRenpyTranslation ripieghi sull'estrazione dagli archivi
      // (il chiamante ha .catch(() => null) proprio per questo). Loggarlo in
      // rosso faceva sembrare guasto un percorso che funziona — e su Scarlet
      // Hollow l'errore compariva a schermo mentre la traduzione partiva.
      // Stessa logica dei probe detect_*: esito atteso con fallback → debug.
      clientLogger.debug(`🔎 ${cmd}: nessun .rpy sciolto (atteso) — provo gli archivi .rpa.`);
    } else if (cmd === 'scan_vis_strings' && errorMessage.includes('Nessun file .vis')) {
      // Cartella senza .vis (gioco disinstallato o spostato): il backfill dei
      // progetti lo prova a ogni apertura di "Progetti" per ogni checkpoint e
      // ripiega sul conteggio del checkpoint. Gli altri chiamanti ricevono
      // comunque l'errore rilanciato qui sotto. Esito atteso → debug.
      clientLogger.debug(`🔎 ${cmd}: nessun file .vis nella cartella (gioco non più installato?).`);
    } else if (cmd === 'extract_iostore_localization' && errorMessage.includes('Nessun file .locres')) {
      // Gioco Unreal senza .locres propri (DREAD FLATS, 10/12/2026): String it
      // lo gestisce col messaggio «nessun .locres» e il ripiego runtime. In
      // rosso faceva comparire l'overlay di Next su un percorso che funziona.
      clientLogger.info(`🔎 ${cmd}: il gioco non ha .locres propri — si passa al metodo successivo.`);
    } else if (cmd.startsWith('detect_') && errorMessage.includes('Non sembra essere')) {
      // Probe di rilevamento engine: "non è questo engine" è un esito ATTESO (il chiamante
      // ha un fallback), non un errore → debug, niente rumore rosso in console.
      clientLogger.debug(`🔎 ${cmd}: engine non corrispondente (atteso).`);
    } else if (cmd === 'notify_background_operation_completed' && errorMessage.includes('non inizializzato')) {
      // Il sottosistema eventi-notifiche non è MAI stato inizializzato in
      // main.rs (event_system/auto_integration/system_event_integration nascono
      // tutti None): questo comando fallisce così dalla nascita, a ogni
      // traduzione completata. La notifica visibile all'utente passa comunque
      // dal tray bridge (bg-translation-event). Esito noto → debug; la
      // decisione vera (inizializzare il sottosistema o amputarlo) è in
      // roadmap [notifications-dead-subsystem].
      clientLogger.debug(`🔎 ${cmd}: sottosistema eventi-notifiche mai inizializzato (noto).`);
    } else if (isLaunchCancelled(error)) {
      // L'utente ha premuto Annulla nella conferma di avvio: è una scelta, non un guasto.
      clientLogger.debug(`🔎 ${cmd}: avvio annullato dall'utente.`);
    } else if (cmd === 'check_for_updates' && errorMessage.includes('Errore connessione GitHub')) {
      // Offline, firewall o GitHub irraggiungibile: il controllo aggiornamenti
      // all'avvio fallisce e useUpdateCheck lo gestisce già (warn, nessun badge).
      // In rosso faceva comparire l'overlay "1 Issue" di Next a ogni avvio offline.
      clientLogger.warn(`🔎 ${cmd}: GitHub non raggiungibile, controllo aggiornamenti saltato.`);
    } else {
      clientLogger.error(`Errore durante l'invocazione del comando Tauri '${cmd}':`, error);
    }
    
    throw error; // Rilancia l'errore originale per essere gestito dal chiamante.
  }
};

/**
 * true se l'errore di un comando di avvio viene dall'utente che ha annullato la
 * conferma nativa (`LAUNCH_CANCELLED` in src-tauri/src/commands/path_guard.rs).
 */
export function isLaunchCancelled(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('LAUNCH_CANCELLED');
}

/**
 * Verifica se l'applicazione è in esecuzione all'interno di un ambiente Tauri.
 * @returns `true` se in ambiente Tauri, altrimenti `false`.
 */
export const isTauri = (): boolean => {
  return IS_TAURI;
};

