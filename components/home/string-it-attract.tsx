'use client';

import { useEffect, useState, type ReactNode } from 'react';

import { useTranslation } from '@/lib/i18n';

/**
 * "Attract mode" for the home while no installed game is listed yet: game
 * menu strings decode from English into another language, the way String it
 * works on a real game. Purely decorative (aria-hidden); the status line and
 * the call to action passed as children carry the meaning.
 */

const TARGETS = ['it', 'de', 'es', 'fr', 'ja', 'ko', 'pl', 'pt', 'ru', 'zh', 'el'] as const;
type Target = (typeof TARGETS)[number];

interface DemoString {
  key: string;
  source: string;
  t: Record<Target, string>;
}

// Demo data, not UI copy: the same game menu string in every UI language.
const DEMO: DemoString[] = [
  { key: 'menu.new_game', source: 'New Game', t: { it: 'Nuova partita', de: 'Neues Spiel', es: 'Nueva partida', fr: 'Nouvelle partie', ja: 'ニューゲーム', ko: '새 게임', pl: 'Nowa gra', pt: 'Novo jogo', ru: 'Новая игра', zh: '新游戏', el: 'Νέο παιχνίδι' } },
  { key: 'menu.continue', source: 'Continue', t: { it: 'Continua', de: 'Fortsetzen', es: 'Continuar', fr: 'Continuer', ja: 'つづける', ko: '이어하기', pl: 'Kontynuuj', pt: 'Continuar', ru: 'Продолжить', zh: '继续', el: 'Συνέχεια' } },
  { key: 'ui.press_start', source: 'Press Start', t: { it: 'Premi Start', de: 'Drücke Start', es: 'Pulsa Start', fr: 'Appuyez sur Start', ja: 'スタートボタンを押してください', ko: '시작 버튼을 누르세요', pl: 'Naciśnij Start', pt: 'Pressione Start', ru: 'Нажмите «Старт»', zh: '按开始键', el: 'Πάτα Start' } },
  { key: 'dlg.save_prompt', source: 'Save your progress?', t: { it: 'Salvare i progressi?', de: 'Fortschritt speichern?', es: '¿Guardar tu progreso?', fr: 'Sauvegarder votre progression ?', ja: 'セーブしますか？', ko: '진행 상황을 저장할까요?', pl: 'Zapisać postęp?', pt: 'Salvar seu progresso?', ru: 'Сохранить прогресс?', zh: '保存进度？', el: 'Αποθήκευση προόδου;' } },
  { key: 'hud.quest_updated', source: 'Quest updated', t: { it: 'Missione aggiornata', de: 'Quest aktualisiert', es: 'Misión actualizada', fr: 'Quête mise à jour', ja: 'クエスト更新', ko: '퀘스트 갱신', pl: 'Zadanie zaktualizowane', pt: 'Missão atualizada', ru: 'Задание обновлено', zh: '任务已更新', el: 'Η αποστολή ενημερώθηκε' } },
  { key: 'menu.options', source: 'Options', t: { it: 'Opzioni', de: 'Optionen', es: 'Opciones', fr: 'Options', ja: 'オプション', ko: '옵션', pl: 'Opcje', pt: 'Opções', ru: 'Параметры', zh: '选项', el: 'Επιλογές' } },
  { key: 'menu.load_game', source: 'Load Game', t: { it: 'Carica partita', de: 'Spiel laden', es: 'Cargar partida', fr: 'Charger une partie', ja: 'ロード', ko: '불러오기', pl: 'Wczytaj grę', pt: 'Carregar jogo', ru: 'Загрузить игру', zh: '读取游戏', el: 'Φόρτωση παιχνιδιού' } },
  { key: 'item.potion', source: 'Health Potion', t: { it: 'Pozione di cura', de: 'Heiltrank', es: 'Poción de salud', fr: 'Potion de soin', ja: '回復薬', ko: '체력 물약', pl: 'Mikstura zdrowia', pt: 'Poção de vida', ru: 'Зелье здоровья', zh: '生命药水', el: 'Φίλτρο ζωής' } },
  { key: 'menu.quit', source: 'Quit to Desktop', t: { it: 'Esci al desktop', de: 'Zum Desktop beenden', es: 'Salir al escritorio', fr: 'Quitter vers le bureau', ja: 'デスクトップに戻る', ko: '바탕 화면으로 나가기', pl: 'Wyjdź do pulpitu', pt: 'Sair para a área de trabalho', ru: 'Выйти на рабочий стол', zh: '退出到桌面', el: 'Έξοδος στην επιφάνεια εργασίας' } },
  { key: 'menu.settings', source: 'Settings', t: { it: 'Impostazioni', de: 'Einstellungen', es: 'Ajustes', fr: 'Paramètres', ja: '設定', ko: '설정', pl: 'Ustawienia', pt: 'Configurações', ru: 'Настройки', zh: '设置', el: 'Ρυθμίσεις' } },
  { key: 'ui.game_over', source: 'Game Over', t: { it: 'Partita terminata', de: 'Spiel vorbei', es: 'Fin del juego', fr: 'Partie terminée', ja: 'ゲームオーバー', ko: '게임 오버', pl: 'Koniec gry', pt: 'Fim de jogo', ru: 'Игра окончена', zh: '游戏结束', el: 'Τέλος παιχνιδιού' } },
];

/**
 * Even steps go to the user's UI language, odd steps tour the others; an
 * English UI has nothing to translate into, so it tours them all.
 */
function targetFor(step: number, uiLang: string): Target {
  const own = TARGETS.find((l) => l === uiLang);
  if (!own) return TARGETS[step % TARGETS.length];
  if (step % 2 === 0) return own;
  const others = TARGETS.filter((l) => l !== own);
  return others[Math.floor(step / 2) % others.length];
}

const GLYPHS = Array.from('アカサタナハマヤラワжлфщюяβδλξψω가나다라마#%&@$¿ßØÆ');
const SLOTS = 24; // enough to fill a wide panel; the rest is clipped

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;
const randomGlyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)];

/** Frames of a left-to-right decode from `from` to `to`, unresolved cells scrambled. */
function scrambleFrame(from: string[], to: string[], p: number): string {
  const len = Math.round(from.length + (to.length - from.length) * p);
  const resolved = Math.floor(to.length * p);
  let out = '';
  for (let i = 0; i < len; i++) {
    if (i < resolved) out += to[i];
    else if (to[i] === ' ' || (from[i] === ' ' && p < 0.2)) out += ' ';
    else out += randomGlyph();
  }
  return out;
}

function useDecodeLoop(uiLang: string) {
  const [step, setStep] = useState(0);
  const [text, setText] = useState(DEMO[0].source);
  const [translated, setTranslated] = useState(false);
  const to = targetFor(step, uiLang);
  const current = { key: DEMO[step].key, source: DEMO[step].source, target: DEMO[step].t[to], to: to.toUpperCase() };

  useEffect(() => {
    const s = { source: DEMO[step].source, target: DEMO[step].t[targetFor(step, uiLang)] };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let interval: ReturnType<typeof setInterval> | undefined;
    const next = () => setStep((n) => (n + 1) % DEMO.length);

    setTranslated(false);
    if (reduced) {
      setText(s.source);
      timers.push(setTimeout(() => { setText(s.target); setTranslated(true); }, 1800));
      timers.push(setTimeout(next, 4500));
    } else {
      const decode = (from: string, to: string, ms: number, done: () => void) => {
        const a = Array.from(from);
        const b = Array.from(to);
        const start = performance.now();
        clearInterval(interval);
        interval = setInterval(() => {
          const p = Math.min(1, (performance.now() - start) / ms);
          setText(p >= 1 ? to : scrambleFrame(a, b, p));
          if (p >= 1) { clearInterval(interval); done(); }
        }, 45);
      };
      decode('', s.source, 450, () => {
        timers.push(setTimeout(() => {
          setTranslated(true);
          decode(s.source, s.target, 900, () => timers.push(setTimeout(next, 1900)));
        }, 1100));
      });
    }
    return () => { timers.forEach(clearTimeout); clearInterval(interval); };
  }, [step, uiLang]);

  return { step, text, translated, current };
}

export function StringItAttract({ caption, children }: { caption: string; children: ReactNode }) {
  const { language } = useTranslation();
  const { step, text, translated, current } = useDecodeLoop(language);

  return (
    <div className="relative min-h-full flex flex-col items-center justify-center gap-5 py-6">
      {/* Empty save slots, waiting for games: a slow wave across the grid */}
      <ul
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] content-start gap-3 overflow-hidden"
        style={{ maskImage: 'radial-gradient(ellipse at center, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.55) 70%)', WebkitMaskImage: 'radial-gradient(ellipse at center, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.55) 70%)' }}
      >
        {Array.from({ length: SLOTS }, (_, i) => (
          <li
            key={i}
            className="animate-pulse rounded-md border border-dashed border-noir-700"
            style={{ animationDelay: `${(i % 8) * 180}ms`, animationDuration: '2.6s' }}
          >
            <div className="aspect-[16/9] p-2 font-mono text-micro text-noir-600">{String(i + 1).padStart(2, '0')}</div>
            <div className="m-2 h-2 w-2/3 rounded-sm bg-noir-800" />
          </li>
        ))}
      </ul>

      {/* The dialog box */}
      <div aria-hidden="true" className="relative w-full max-w-2xl rounded-lg border border-noir-700 bg-noir-950/95 shadow-[0_8px_32px_rgba(0,0,0,0.5)]">
        <div className="flex items-center justify-between gap-3 border-b border-noir-800 px-5 py-2.5 font-mono text-2xs">
          <span className="truncate text-noir-500">{current.key}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="rounded border border-noir-700 px-1.5 py-0.5 text-noir-400">EN</span>
            <span className={translated ? 'text-rouge-400' : 'text-noir-600'}>→</span>
            <span className={`rounded border px-1.5 py-0.5 transition-colors ${translated ? 'border-rouge-500/50 text-rouge-300' : 'border-noir-700 text-noir-500'}`}>{current.to}</span>
          </span>
        </div>

        <div className="flex min-h-[8rem] items-center px-6 py-6">
          <span className="text-rouge-400 mr-4 text-lg">▶</span>
          <p className={`text-4xl font-semibold tracking-tight leading-tight transition-colors ${translated ? 'text-white' : 'text-noir-300'}`}>
            {text}
            <span className="ml-1 inline-block h-9 w-1 translate-y-1.5 animate-pulse bg-rouge-400" />
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-noir-800 px-5 py-2.5">
          <div className="flex gap-1">
            {DEMO.map((d, i) => (
              <span key={d.key} className={`h-2 w-4 rounded-sm transition-colors ${i < step || (i === step && translated) ? 'bg-rouge-500/80' : i === step ? 'bg-noir-500' : 'bg-noir-800'}`} />
            ))}
          </div>
          <span className="font-mono text-2xs text-noir-500">
            {`${utf8Bytes(current.source)} B → ${translated ? utf8Bytes(current.target) : '··'} B`}
          </span>
        </div>
      </div>

      <p className="relative font-mono text-micro uppercase tracking-wider text-noir-500">{caption}</p>

      <div className="relative flex max-w-md flex-col items-center gap-3 text-center text-xs text-noir-400">
        {children}
      </div>
    </div>
  );
}
