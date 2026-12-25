import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { GameAudio } from '../../audio/gameAudio';
import { DIFFICULTIES } from '../../game/config/difficulties';
import {
  getCorrectPrefixRevealableCount,
  getNextHintRevealCount,
  getRevealableGraphemeCount,
  isAutoRevealedGrapheme,
  segmentGraphemes,
} from '../../game/engine/hints';
import { createTypingInputState, reduceTypingInput, type InputJudgment, type TypingInputEvent } from '../../game/engine/imeInput';
import { selectCurrentFeature, useGameStore } from '../../game/store/gameStore';
import type { TypingLanguage, UiLocale } from '../../language';
import { getFeatureTypeLabel } from '../../selection';
import { Modal } from '../common/Modal';
import { signLetteringClass } from '../common/signLettering';
import '../../styles/game.css';

type GameScreenProps = {
  audio: GameAudio;
};

const MAX_INPUT_FOCUS_ATTEMPTS = 6;

function formatTimer(milliseconds: number) {
  return (Math.max(0, milliseconds) / 1000).toFixed(1);
}

function typingLanguageHudLabel(language: TypingLanguage, locale: UiLocale) {
  const labels: Record<UiLocale, Record<TypingLanguage, string>> = {
    ko: {
      ko: '한국어 입력',
      en: 'English 입력',
      native: '현지어 입력',
      romanized: '로마자 입력',
      'ja-kanji': '日本語・漢字',
      'ja-reading': '日本語・読み',
    },
    en: {
      ko: 'Korean input',
      en: 'English input',
      native: 'Native language',
      romanized: 'Romanized input',
      'ja-kanji': 'Japanese · Kanji',
      'ja-reading': 'Japanese · Reading',
    },
  };
  return labels[locale][language];
}

const GAME_COPY = {
  ko: {
    progress: '진행 상황', score: '점수', streak: '연속 정답', pause: '일시 정지', paused: '일시 정지',
    hintAction: '힌트 한 글자', hintCost: '−150점', skip: '정답 보고 넘기기', actions: '문제 도움말',
    moving: '위치 이동 중', ready: '입력 준비', typing: '입력 중', correct: '정답', timeout: '시간 종료', wrong: '오답', skipped: '건너뜀',
    hints: '힌트', blank: '빈칸', targetInput: '목표 지명 입력',
    movingPlaceholder: '목표 위치로 이동 중…', readyPlaceholder: '입력 준비 중…', typingPlaceholder: '지명을 입력하세요', enter: 'Enter 제출',
    instruction: '정답은 자동으로 판정됩니다. Enter를 누르면 지금 입력한 답을 제출합니다.',
    correctVerdict: '정답입니다', timeoutVerdict: '시간이 끝났습니다', wrongVerdict: '오답입니다', skippedVerdict: '정답을 확인하세요', answerIs: '정답은',
    next: '다음 문제', showResult: '결과 보기',
    paste: '붙여넣기는 사용할 수 없습니다. 직접 입력해 주세요.',
    pauseTitle: '일시 정지', pausedVisibility: '다른 화면을 보는 동안 타이머를 멈췄습니다.', pausedManual: '타이머와 지도 이동을 멈췄습니다.',
    continue: '계속하기', abandon: '그만하고 메뉴로',
    missingTitle: '이 지명의 언어 데이터를 확인할 수 없습니다.', missingMessage: '지원되는 타이핑 언어를 다시 선택해 주세요.', backToMenu: '메뉴로 돌아가기',
  },
  en: {
    progress: 'Progress', score: 'Score', streak: 'Streak', pause: 'Pause', paused: 'Paused',
    hintAction: 'Reveal one letter', hintCost: '−150 pts', skip: 'Show answer and continue', actions: 'Question actions',
    moving: 'Moving to location', ready: 'Ready to type', typing: 'Typing', correct: 'Correct', timeout: 'Time expired', wrong: 'Incorrect', skipped: 'Skipped',
    hints: 'Hints', blank: 'blank', targetInput: 'Target place input',
    movingPlaceholder: 'Moving to the target…', readyPlaceholder: 'Preparing input…', typingPlaceholder: 'Type the place name', enter: 'Enter to submit',
    instruction: 'Correct answers are scored automatically. Press Enter to submit what you have typed.',
    correctVerdict: 'Correct answer', timeoutVerdict: 'Time expired', wrongVerdict: 'Incorrect answer', skippedVerdict: 'Here is the answer', answerIs: 'The answer is',
    next: 'Next question', showResult: 'See results',
    paste: 'Pasting is disabled. Please type the answer.',
    pauseTitle: 'Paused', pausedVisibility: 'The timer was paused while you were away.', pausedManual: 'The timer and map movement are paused.',
    continue: 'Continue', abandon: 'Quit to menu',
    missingTitle: 'Language data is unavailable for this place.', missingMessage: 'Choose another typing language to continue.', backToMenu: 'Back to menu',
  },
} satisfies Record<UiLocale, Record<string, string>>;

/** How long the answer stays up. A missed name needs time to be read. */
const CORRECT_REVEAL_MS = 1_100;
const MISS_REVEAL_MS = 3_000;
/** Ignore the tail of the key press that ended the question. */
const REVEAL_SKIP_GUARD_MS = 350;

export function GameScreen({ audio }: GameScreenProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const typingStateRef = useRef(createTypingInputState());
  const resolutionKeyRef = useRef('');
  const revealedAtRef = useRef(0);
  const [input, setInput] = useState('');
  const [revealedCount, setRevealedCount] = useState(0);
  const [activityTick, setActivityTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const phase = useGameStore((state) => state.phase);
  const activeSession = useGameStore((state) => state.activeSession);
  const currentIndex = useGameStore((state) => state.currentIndex);
  const total = useGameStore((state) => state.features.length);
  const current = useGameStore(selectCurrentFeature);
  const difficultyId = useGameStore((state) => state.difficulty);
  const remainingMs = useGameStore((state) => state.remainingMs);
  const score = useGameStore((state) => state.score);
  const streak = useGameStore((state) => state.streak);
  const currentHints = useGameStore((state) => state.currentHints);
  const muted = useGameStore((state) => state.muted);
  const timeScale = useGameStore((state) => state.timeScale);
  const resumeNotice = useGameStore((state) => state.resumeNotice);
  const lastMissReason = useGameStore((state) => state.lastMissReason);
  const startQuestion = useGameStore((state) => state.startQuestion);
  const tick = useGameStore((state) => state.tick);
  const registerHint = useGameStore((state) => state.useHint);
  const resolveQuestion = useGameStore((state) => state.resolveQuestion);
  const advanceQuestion = useGameStore((state) => state.advanceQuestion);
  const pause = useGameStore((state) => state.pause);
  const resume = useGameStore((state) => state.resume);
  const backToMenu = useGameStore((state) => state.backToMenu);

  const difficulty = DIFFICULTIES[difficultyId];
  const uiLocale = activeSession?.languageSettings.uiLocale ?? 'ko';
  const copy = GAME_COPY[uiLocale];
  const missionTitle = activeSession
    ? uiLocale === 'ko'
      ? activeSession.titleKo
      : activeSession.root.localizedNames.en ?? activeSession.root.name
    : '';
  const resolvedAnswer = current ? activeSession?.resolvedAnswers[current.id] ?? null : null;
  const answerName = resolvedAnswer?.target ?? '';
  const isResolving = phase === 'resolving-correct' || phase === 'resolving-miss';
  const timerRatio = Math.min(1, remainingMs / Math.max(1, difficulty.timeLimitMs * timeScale));
  const answerLength = getRevealableGraphemeCount(answerName);
  const mask = useMemo(() => {
    if (!current) return [];
    const visibleCount = Math.max(revealedCount, getCorrectPrefixRevealableCount(answerName, input));
    let revealableIndex = 0;
    return segmentGraphemes(answerName).map((segment) => {
      if (isAutoRevealedGrapheme(segment)) return { segment, visible: true, fixed: true };
      const visible = revealableIndex < visibleCount;
      revealableIndex += 1;
      return { segment, visible, fixed: false };
    });
  }, [answerName, current, input, revealedCount]);

  const recordActivity = useCallback(() => setActivityTick((value) => value + 1), []);

  const applyTypingEvent = useCallback((event: TypingInputEvent) => {
    if (!resolvedAnswer) return null;
    const reduction = reduceTypingInput(typingStateRef.current, event, resolvedAnswer);
    typingStateRef.current = reduction.state;
    setInput(reduction.state.value);
    return reduction.judgment;
  }, [resolvedAnswer]);

  const applyJudgment = useCallback((judgment: InputJudgment | null) => {
    if (!judgment || phase !== 'playing') return false;
    return resolveQuestion(judgment.outcome);
  }, [phase, resolveQuestion]);

  const revealManualHint = useCallback(() => {
    if (!answerName || useGameStore.getState().phase !== 'playing') return;
    const next = getNextHintRevealCount(answerName, input, revealedCount);
    if (next <= revealedCount) return;
    setRevealedCount(next);
    registerHint();
    recordActivity();
  }, [answerName, input, recordActivity, registerHint, revealedCount]);

  const skipQuestion = useCallback(() => {
    if (useGameStore.getState().phase !== 'playing') return;
    resolveQuestion('skipped');
  }, [resolveQuestion]);

  const startIfInputFocused = useCallback(() => {
    if (useGameStore.getState().phase !== 'ready') return false;
    if (!inputRef.current || document.activeElement !== inputRef.current) return false;
    startQuestion();
    return true;
  }, [startQuestion]);

  useEffect(() => {
    setInput('');
    setRevealedCount(0);
    setActivityTick((value) => value + 1);
    typingStateRef.current = createTypingInputState();
  }, [current?.id]);

  useEffect(() => {
    if (phase !== 'ready') return;
    let frame: number | null = null;
    let attempts = 0;
    let cancelled = false;

    const focusAndStart = () => {
      frame = null;
      if (cancelled || useGameStore.getState().phase !== 'ready') return;

      const input = inputRef.current;
      if (input && !input.disabled) {
        try {
          input.focus({ preventScroll: true });
        } catch {
          // Some embedded browsers can reject programmatic focus; retry on a later frame.
        }
        if (useGameStore.getState().phase !== 'ready' || startIfInputFocused()) return;
      }

      attempts += 1;
      if (attempts < MAX_INPUT_FOCUS_ATTEMPTS) {
        frame = window.requestAnimationFrame(focusAndStart);
      }
    };

    frame = window.requestAnimationFrame(focusAndStart);
    return () => {
      cancelled = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [phase, startIfInputFocused]);

  useEffect(() => {
    if (phase !== 'playing' || !resolvedAnswer || !typingStateRef.current.value) return;
    const reduction = reduceTypingInput(
      typingStateRef.current,
      { type: 'input', value: typingStateRef.current.value },
      resolvedAnswer,
    );
    typingStateRef.current = reduction.state;
    if (reduction.judgment?.outcome === 'correct') resolveQuestion('correct');
  }, [phase, resolveQuestion, resolvedAnswer]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let frame = 0;
    const update = (now: number) => {
      const next = tick(now);
      if (next <= 0) {
        resolveQuestion('timeout', now);
        return;
      }
      frame = window.requestAnimationFrame(update);
    };
    frame = window.requestAnimationFrame(update);
    return () => window.cancelAnimationFrame(frame);
  }, [phase, resolveQuestion, tick]);

  useEffect(() => {
    if (phase !== 'playing' || !current || difficulty.firstHintMs === null || difficulty.hintIntervalMs === null) return;
    if (revealedCount >= answerLength) return;
    const baseDelay = currentHints === 0 ? difficulty.firstHintMs : difficulty.hintIntervalMs;
    const delay = Math.max(120, baseDelay * timeScale);
    const timeout = window.setTimeout(() => {
      const next = getNextHintRevealCount(answerName, input, revealedCount);
      if (next > revealedCount) {
        setRevealedCount(next);
        registerHint();
      }
    }, delay);
    return () => window.clearTimeout(timeout);
  }, [activityTick, answerLength, answerName, current, currentHints, difficulty.firstHintMs, difficulty.hintIntervalMs, input, phase, registerHint, revealedCount, timeScale]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateViewport = () => {
      document.documentElement.style.setProperty('--visual-viewport-height', `${viewport.height}px`);
    };
    updateViewport();
    viewport.addEventListener('resize', updateViewport);
    viewport.addEventListener('scroll', updateViewport);
    return () => {
      viewport.removeEventListener('resize', updateViewport);
      viewport.removeEventListener('scroll', updateViewport);
      document.documentElement.style.removeProperty('--visual-viewport-height');
    };
  }, []);

  useEffect(() => {
    audio.setMuted(muted);
  }, [audio, muted]);

  useEffect(() => {
    if (!isResolving || !current) return;
    const key = `${current.id}:${phase}`;
    if (resolutionKeyRef.current !== key) {
      resolutionKeyRef.current = key;
      revealedAtRef.current = performance.now();
      if (phase === 'resolving-correct') audio.playCorrect();
      else audio.playMiss();
    }
    const timeout = window.setTimeout(() => advanceQuestion(), phase === 'resolving-correct' ? CORRECT_REVEAL_MS : MISS_REVEAL_MS);
    return () => window.clearTimeout(timeout);
  }, [advanceQuestion, audio, current, isResolving, phase]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) pause(true);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Enter') {
        if (event.repeat || event.isComposing || event.target instanceof HTMLButtonElement) return;
        if (useGameStore.getState().phase !== 'resolving-miss') return;
        if (performance.now() - revealedAtRef.current < REVEAL_SKIP_GUARD_MS) return;
        event.preventDefault();
        advanceQuestion();
        return;
      }
      if (event.key !== 'Escape') return;
      if (useGameStore.getState().phase === 'paused') resume();
      else pause(false);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('keydown', handleKey);
    };
  }, [advanceQuestion, pause, resume]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 1800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const onInput = (event: FormEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    recordActivity();
    applyJudgment(applyTypingEvent({ type: 'input', value }));
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    const native = event.nativeEvent;
    if (typingStateRef.current.isComposing || native.isComposing || native.keyCode === 229) return;
    event.preventDefault();
    applyJudgment(applyTypingEvent({ type: 'submit' }));
  };

  if (!current || !activeSession) return null;
  const skipped = phase === 'resolving-miss' && lastMissReason === 'skipped';
  const missLabel = lastMissReason === 'timeout' ? copy.timeout : skipped ? copy.skipped : copy.wrong;
  const missVerdict = lastMissReason === 'timeout' ? copy.timeoutVerdict : skipped ? copy.skippedVerdict : copy.wrongVerdict;
  const phaseLabel = phase === 'flying' ? copy.moving
    : phase === 'ready' ? copy.ready
      : phase === 'playing' ? copy.typing
        : phase === 'resolving-correct' ? copy.correct
          : phase === 'paused' ? copy.paused : missLabel;
  const typingLanguageLabel = typingLanguageHudLabel(activeSession.languageSettings.typingLanguage, uiLocale);
  if (!resolvedAnswer) {
    return (
      <main className="game-screen screen-layer language-answer-error" role="alert">
        <section className="hud-panel">
          <h1>{copy.missingTitle}</h1>
          <p>{copy.missingMessage}</p>
          <button type="button" className="button primary" onClick={backToMenu}>{copy.backToMenu}</button>
        </section>
      </main>
    );
  }

  return (
    <main className={`game-screen screen-layer phase-${phase}${skipped ? ' is-skipped' : ''}`}>
      <header className="game-topbar">
        <div className="game-brand"><span className="brand-mark" aria-hidden="true" /><strong>GeoType</strong></div>
        <div className="mission-readout">
          <strong>{missionTitle}</strong>
          <span className="typing-language-chip" data-testid="typing-language-hud">{typingLanguageLabel}</span>
        </div>
        <section className="game-progress" aria-label={copy.progress}>
          <b>{String(currentIndex + 1).padStart(2, '0')} <small>/ {String(total).padStart(2, '0')}</small></b>
          <div className="progress-track"><i style={{ width: `${((currentIndex + (isResolving ? 1 : 0)) / total) * 100}%` }} /></div>
          <span className="mobile-typing-language-chip" data-testid="typing-language-hud-mobile">{typingLanguageLabel}</span>
        </section>
        <div className="game-stats">
          <span>{copy.score}<strong>{score.toLocaleString(uiLocale === 'ko' ? 'ko-KR' : 'en-US')}</strong></span>
          {streak >= 2 && <span className="streak">{copy.streak}<strong>{streak}</strong></span>}
        </div>
        <button className="icon-button" type="button" onClick={() => pause(false)} aria-label={copy.pause}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><rect x="2" y="1" width="3.5" height="12" rx="1" /><rect x="8.5" y="1" width="3.5" height="12" rx="1" /></svg>
        </button>
      </header>

      <section className="typing-console hud-panel" aria-labelledby="typing-title">
        <div className="timer-row">
          <div className={`timer-dial ${timerRatio < .28 ? 'is-critical' : ''}`} style={{ '--timer-progress': `${timerRatio * 360}deg` } as React.CSSProperties}>
            <strong>{formatTimer(remainingMs)}</strong>
          </div>
          <div className="hint-block">
            <span className="hint-label" id="typing-title">{getFeatureTypeLabel(current.featureType, current.countryCode)}{currentHints > 0 && ` (${copy.hints} ${currentHints})`}</span>
            <div className={`hint-mask ${signLetteringClass(answerName) ?? ''}`} data-testid="hint-mask" aria-label={`${copy.hints} ${mask.map((item) => item.visible ? item.segment : copy.blank).join(' ')}`}>
              {mask.map((item, index) => (
                <span key={`${item.segment}-${index}`} className={item.fixed ? 'is-fixed' : item.visible ? 'is-visible' : ''}>{item.visible ? item.segment : '_'}</span>
              ))}
            </div>
          </div>
          <span className={`phase-chip ${phase}`}>{phaseLabel}</span>
        </div>

        <label className="answer-field">
          <span className="sr-only">{copy.targetInput}</span>
          <input
            ref={inputRef}
            className={signLetteringClass(input)}
            value={input}
            disabled={phase !== 'ready' && phase !== 'playing'}
            onInput={onInput}
            onFocus={() => { startIfInputFocused(); }}
            onKeyDown={onKeyDown}
            onCompositionStart={() => { applyTypingEvent({ type: 'composition-start' }); recordActivity(); }}
            onCompositionUpdate={(event) => { applyTypingEvent({ type: 'composition-update', value: event.currentTarget.value }); recordActivity(); }}
            onCompositionEnd={(event) => {
              recordActivity();
              const value = event.currentTarget.value;
              const judgment = applyTypingEvent({ type: 'composition-end', value });
              window.queueMicrotask(() => applyJudgment(judgment));
            }}
            onPaste={(event) => { event.preventDefault(); setToast(copy.paste); }}
            placeholder={phase === 'flying' ? copy.movingPlaceholder : phase === 'ready' ? copy.readyPlaceholder : copy.typingPlaceholder}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            lang={resolvedAnswer.locale}
            enterKeyHint="done"
            aria-describedby="input-instruction"
          />
          <span className="input-enter" aria-hidden="true">{copy.enter}</span>
        </label>
        <p id="input-instruction" className="sr-only">{copy.instruction}</p>
        <div className="typing-actions" role="group" aria-label={copy.actions}>
          <button
            type="button"
            className="typing-action"
            onClick={revealManualHint}
            disabled={phase !== 'playing' || revealedCount >= answerLength}
            aria-label={`${copy.hintAction} · ${copy.hintCost}`}
            data-testid="manual-hint"
          >
            {copy.hintAction}<small>{copy.hintCost}</small>
          </button>
          <button
            type="button"
            className="typing-action"
            onClick={skipQuestion}
            disabled={phase !== 'playing'}
            data-testid="skip-question"
          >
            {copy.skip}
          </button>
        </div>

        {isResolving && (
          <div className={`verdict verdict-${phase === 'resolving-correct' ? 'correct' : 'miss'}`}>
            <div role="status"><small>{phase === 'resolving-correct' ? copy.correctVerdict : missVerdict}</small><strong className={`${answerLength > 9 ? 'is-long ' : ''}${signLetteringClass(answerName) ?? ''}`}>{answerName}</strong></div>
            {phase === 'resolving-miss' && (
              <button type="button" className="text-button verdict-continue" onClick={() => advanceQuestion()}>
                {currentIndex >= total - 1 ? copy.showResult : copy.next} ↵
              </button>
            )}
          </div>
        )}
      </section>

      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {phase === 'resolving-correct' ? `${copy.correctVerdict}. ${answerName}` : phase === 'resolving-miss' ? `${missVerdict}. ${copy.answerIs} ${answerName}.` : ''}
      </div>

      {toast && <div className="toast" role="status">{toast}</div>}

      {phase === 'paused' && (
        <Modal
          title={copy.pauseTitle}
          onClose={() => resume()}
          footer={<>
            <button className="button primary wide" type="button" onClick={() => resume()}>{copy.continue}</button>
            <button type="button" className="text-button" onClick={backToMenu}>{copy.abandon}</button>
          </>}
        >
          <p>{resumeNotice ? copy.pausedVisibility : copy.pausedManual}</p>
        </Modal>
      )}
    </main>
  );
}
