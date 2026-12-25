import { useMemo, useState, type FormEvent } from 'react';
import type { LeaderboardEntry, LeaderboardRepository } from '../../leaderboard';
import { getAnswerPolicyLabel, getTypingLanguageLabel, type UiLocale } from '../../language';
import { useGameStore } from '../../game/store/gameStore';
import { LeaderboardTable } from '../common/LeaderboardTable';
import { signLetteringClass } from '../common/signLettering';
import '../../styles/result.css';

type ResultScreenProps = {
  repository: LeaderboardRepository;
};

function formatDuration(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function formatSeconds(milliseconds: number, locale: UiLocale) {
  const seconds = (Math.max(0, milliseconds) / 1000).toFixed(1);
  return locale === 'ko' ? `${seconds}초` : `${seconds}s`;
}

function resultTitle(correct: number, total: number, locale: UiLocale) {
  if (locale === 'en') {
    if (total > 0 && correct === total) return 'You got every one right';
    return correct === 0 ? 'No correct answers this time' : `You got ${correct} of ${total} right`;
  }
  if (total > 0 && correct === total) return '모두 맞혔습니다';
  return correct === 0 ? '이번에는 맞힌 문제가 없습니다' : `${total}문제 중 ${correct}문제를 맞혔습니다`;
}

const RESULT_COPY = {
  ko: {
    backToMenu: '메뉴로 돌아가기', points: '점', analysis: '플레이 기록', accuracy: '정확도', bestStreak: '최고 연속 정답', hintsUsed: '사용한 힌트', averageResponse: '평균 응답', totalTime: '플레이 시간',
    questionReview: '문제별 복습', answer: '입력할 답', timeLeft: '남은 시간', response: '응답 시간', hintCount: '힌트', correctMark: '정답', missMark: '오답', timeoutMark: '시간 종료', skippedMark: '건너뜀', noQuestions: '기록된 문제가 없습니다.',
    localRanking: '이 기기의 순위', serverRanking: '서버 순위', topTwenty: '상위 20',
    saveName: '기록에 남길 이름', nicknameHint: '1–12자', nicknamePlaceholder: '닉네임', saving: '저장 중…', save: '기록 저장', saveAgain: '다시 저장', saveHelp: '기록은 이 브라우저에만 저장됩니다.', saveHelpRemote: '닉네임과 플레이 기록을 설정된 랭킹 서버로 전송해 저장합니다.', saved: '기록을 저장했습니다.',
    nicknameError: '닉네임은 1자 이상 12자 이하로 입력해 주세요.', saveError: '기록을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    newRoute: '새 문제로 다시 하기', retry: '같은 설정으로 재도전', nextActions: '다음 행동',
  },
  en: {
    backToMenu: 'Back to menu', points: 'pts', analysis: 'This run', accuracy: 'Accuracy', bestStreak: 'Best streak', hintsUsed: 'Hints used', averageResponse: 'Average response', totalTime: 'Play time',
    questionReview: 'Question review', answer: 'Answer', timeLeft: 'Time left', response: 'Response', hintCount: 'Hints', correctMark: 'Correct', missMark: 'Incorrect', timeoutMark: 'Time expired', skippedMark: 'Skipped', noQuestions: 'No questions were recorded.',
    localRanking: 'Ranking on this device', serverRanking: 'Server ranking', topTwenty: 'Top 20',
    saveName: 'Name for this record', nicknameHint: '1–12 chars', nicknamePlaceholder: 'Nickname', saving: 'Saving…', save: 'Save score', saveAgain: 'Try again', saveHelp: 'Your score is stored only in this browser.', saveHelpRemote: 'Your nickname and run details are sent to the configured ranking server and stored there.', saved: 'Score saved.',
    nicknameError: 'Nickname must be 1–12 characters.', saveError: 'Could not save the score. Please try again.',
    newRoute: 'Play new questions', retry: 'Retry same settings', nextActions: 'Next actions',
  },
} satisfies Record<UiLocale, Record<string, string>>;

export function ResultScreen({ repository }: ResultScreenProps) {
  const session = useGameStore((state) => state.activeSession);
  const difficulty = useGameStore((state) => state.difficulty);
  const score = useGameStore((state) => state.score);
  const correctCount = useGameStore((state) => state.correctCount);
  const missCount = useGameStore((state) => state.missCount);
  const totalHints = useGameStore((state) => state.totalHints);
  const maxStreak = useGameStore((state) => state.maxStreak);
  const results = useGameStore((state) => state.questionResults);
  const features = useGameStore((state) => state.features);
  const startedAt = useGameStore((state) => state.startedAt);
  const finishedAt = useGameStore((state) => state.finishedAt);
  const totalPausedMs = useGameStore((state) => state.totalPausedMs);
  const replay = useGameStore((state) => state.replay);
  const retrySameOrder = useGameStore((state) => state.retrySameOrder);
  const backToMenu = useGameStore((state) => state.backToMenu);
  const [nickname, setNickname] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const uiLocale = session?.languageSettings.uiLocale ?? 'ko';
  const copy = RESULT_COPY[uiLocale];
  const remoteRanking = repository.storageLocation === 'server';
  const rankingLabel = remoteRanking ? copy.serverRanking : copy.localRanking;
  const storageHelp = remoteRanking ? copy.saveHelpRemote : copy.saveHelp;
  const total = correctCount + missCount;
  const accuracy = total ? (correctCount / total) * 100 : 0;
  const elapsedMs = Math.max(0, finishedAt - startedAt - totalPausedMs);
  const averageResponseMs = results.length ? results.reduce((sum, result) => sum + result.responseMs, 0) / results.length : 0;
  const headline = resultTitle(correctCount, total, uiLocale);
  const missionTitle = uiLocale === 'ko'
    ? session?.titleKo
    : session?.root.localizedNames.en ?? session?.root.name;
  const query = useMemo(() => session ? ({
    topicId: session.id,
    difficulty,
    dataVersion: session.dataVersion,
    typingLanguage: session.languageSettings.typingLanguage,
    answerPolicy: session.languageSettings.answerPolicy,
    languageDataVersion: session.languageDataVersion,
    ...(session.answerLocale ? { answerLocale: session.answerLocale } : {}),
  }) : null, [difficulty, session]);
  const reviewRows = useMemo(() => results.map((result, index) => {
    const feature = features.find((item) => item.id === result.featureId);
    const answer = session?.resolvedAnswers[result.featureId]?.target ?? feature?.localizedNames.ko ?? feature?.name ?? '—';
    return { result, index, answer, featureName: feature?.localizedNames[uiLocale] ?? feature?.name ?? answer };
  }), [features, results, session, uiLocale]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || savedId) return;
    const trimmed = nickname.trim();
    if (trimmed.length < 1 || trimmed.length > 12) {
      setSaveError(copy.nicknameError);
      return;
    }
    setSaving(true);
    setSaveError(null);
    const id = crypto.randomUUID();
    const entry: LeaderboardEntry = {
      id,
      nickname: trimmed,
      topicId: session.id,
      topicTitle: session.titleKo,
      difficulty,
      dataVersion: session.dataVersion,
      typingLanguage: session.languageSettings.typingLanguage,
      answerPolicy: session.languageSettings.answerPolicy,
      languageDataVersion: session.languageDataVersion,
      ...(session.answerLocale ? { answerLocale: session.answerLocale } : {}),
      score,
      correctCount,
      missCount,
      accuracy,
      totalHints,
      maxStreak,
      elapsedMs: Math.round(elapsedMs),
      createdAt: new Date().toISOString(),
    };
    try {
      await repository.saveEntry(entry);
      setSavedId(id);
      setRefreshToken((value) => value + 1);
    } catch {
      setSaveError(copy.saveError);
    } finally {
      setSaving(false);
    }
  };

  if (!session || !query) return null;

  return (
    <main className="result-screen screen-layer">
      <header className="result-header">
        <div className="game-brand"><span className="brand-mark" aria-hidden="true" /><strong>GeoType</strong></div>
        <button type="button" className="text-button" onClick={backToMenu}>{copy.backToMenu}</button>
      </header>

      <div className="result-scroll">
        <section className="result-hero" aria-labelledby="result-title">
          <h1 id="result-title">{headline}</h1>
          <p>{missionTitle}</p>
          <div className="result-score"><strong>{score.toLocaleString(uiLocale === 'ko' ? 'ko-KR' : 'en-US')}</strong><small>{copy.points}</small></div>
          <div className="result-actions" role="group" aria-label={copy.nextActions}>
            <button type="button" className="button primary" onClick={replay}>{copy.newRoute}</button>
            <button type="button" className="button secondary" onClick={retrySameOrder}>{copy.retry}</button>
          </div>
        </section>

        <section className="question-review hud-panel" aria-labelledby="question-review-title" data-testid="question-review">
          <header className="section-heading"><h2 id="question-review-title">{copy.questionReview}</h2><span>{correctCount}/{total}</span></header>
          {reviewRows.length > 0 ? (
            <ol className="review-list">
              {reviewRows.map(({ result, index, answer, featureName }) => {
                const resultLabel = result.result === 'correct' ? copy.correctMark
                  : result.missReason === 'timeout' ? copy.timeoutMark
                    : result.missReason === 'skipped' ? copy.skippedMark : copy.missMark;
                return (
                  <li key={result.featureId} className={`review-row review-${result.result}${result.missReason === 'skipped' ? ' review-skipped' : ''}`}>
                    <span className="review-index">{index + 1}</span>
                    <div className="review-place">
                      <strong className={signLetteringClass(featureName)}>{featureName}</strong>
                      {answer !== featureName && <span>{copy.answer}: {answer}</span>}
                    </div>
                    <div className="review-metrics">
                      <span className="review-outcome">{resultLabel}</span>
                      <small>{copy.timeLeft} {formatSeconds(result.remainingMs, uiLocale)} · {copy.response} {formatSeconds(result.responseMs, uiLocale)} · {copy.hintCount} {result.hintCount}</small>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="review-empty">{copy.noQuestions}</p>
          )}
        </section>

        <section className="result-content">
          <div className="result-stats hud-panel">
            <header className="section-heading"><h2>{copy.analysis}</h2></header>
            <dl className="stat-grid">
              <div><dt>{copy.accuracy}</dt><dd>{Math.round(accuracy)}%</dd></div>
              <div><dt>{copy.bestStreak}</dt><dd>{maxStreak}</dd></div>
              <div><dt>{copy.averageResponse}</dt><dd>{formatSeconds(averageResponseMs, uiLocale)}</dd></div>
              <div><dt>{copy.totalTime}</dt><dd>{formatDuration(elapsedMs)}</dd></div>
              <div><dt>{copy.hintsUsed}</dt><dd>{totalHints}</dd></div>
            </dl>
          </div>

          <div className="result-ranking hud-panel">
            <header className="section-heading"><h2>{rankingLabel}</h2><span>{copy.topTwenty}</span></header>
            <div className="ranking-language-filter" data-testid="ranking-language-filter">
              <span>{getTypingLanguageLabel(session.languageSettings.typingLanguage, uiLocale)}</span>
              <span>{getAnswerPolicyLabel(session.languageSettings.answerPolicy, uiLocale)}</span>
            </div>

            {!savedId ? (
              <form className="save-score" onSubmit={(event) => void save(event)}>
                <label htmlFor="nickname">{copy.saveName}<small>{copy.nicknameHint}</small></label>
                <div>
                  <input id="nickname" value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={12} autoComplete="nickname" placeholder={copy.nicknamePlaceholder} aria-invalid={saveError ? 'true' : undefined} />
                  <button className="button primary" type="submit" disabled={saving}>{saving ? copy.saving : saveError ? copy.saveAgain : copy.save}</button>
                </div>
                {saveError && <p className="field-error" role="alert">{saveError}</p>}
                <p>{storageHelp}</p>
              </form>
            ) : (
              <p className="saved-banner" role="status">{copy.saved}</p>
            )}

            <LeaderboardTable repository={repository} query={query} highlightId={savedId} refreshToken={refreshToken} uiLocale={uiLocale} />
          </div>
        </section>
      </div>
    </main>
  );
}
