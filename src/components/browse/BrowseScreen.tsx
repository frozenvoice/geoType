import { useEffect, useMemo, useRef, useState } from 'react';
import type { GeoCatalog, GeoFeature, GeoFeatureType } from '../../geodata';
import { getBreadcrumb, getDescendants, WORLD_SCOPE_FEATURE_ID } from '../../geodata';
import {
  DIFFICULTIES,
  getDifficultyMenuLabel,
  type DifficultyId,
} from '../../game/config/difficulties';
import {
  buildGameScope,
  filterFeaturesForScope,
  seededShuffle,
} from '../../game/scope';
import { createGameSession, type GameSession } from '../../game/session';
import { useGameStore } from '../../game/store/gameStore';
import {
  getAnswerPolicyLabel,
  getTypingLanguageAvailability,
  getTypingLanguageLabel,
  LANGUAGE_DATA_VERSION,
  loadBrowserLanguageSettings,
  resolveEligibleFeatures,
  saveBrowserLanguageSettings,
  type AnswerPolicy,
  type LanguageScopeKind,
  type LanguageSettings,
  type TypingLanguage,
  type TypingLanguageAvailability,
  type UiLocale,
} from '../../language';
import {
  getFeatureDisplayName,
  getFeatureTypeLabel,
  useSelectionStore,
} from '../../selection';
import { signLetteringClass } from '../common/signLettering';
import './browse.css';
import {
  deriveDefaultIncludedTypes,
  findScopeRoot,
  getAvailableTypesSignature,
  getBrowseCatalogSummary,
  hasCapitalMetadata,
  reconcileIncludedTypes,
  type IncludedTypesContext,
} from './browseModel';

type BrowseScreenProps = {
  catalog: GeoCatalog;
  debug?: boolean;
  providerId?: string;
  visualQualityEligible?: boolean;
  onStart: (session: GameSession, features: GeoFeature[]) => void;
};

type SearchableCountry = GeoFeature & {
  isoAlpha2?: string | null;
  isoAlpha3?: string | null;
};

type BrowsePreset = 'world-10' | 'cities' | 'capitals' | null;

function sortFeatures(features: readonly GeoFeature[], locale: UiLocale = 'ko') {
  return [...features].sort((left, right) =>
    getFeatureDisplayName(left, locale).localeCompare(getFeatureDisplayName(right, locale), locale),
  );
}

function normalizeSearch(value: string) {
  return value.normalize('NFC').trim().toLocaleLowerCase('ko-KR').replace(/\s+/g, ' ');
}

function countryMatchesSearch(feature: SearchableCountry, query: string): boolean {
  const normalizedQuery = normalizeSearch(query);
  if (!normalizedQuery) return true;
  const candidates = [
    feature.name,
    feature.nameLocal,
    feature.localizedNames.ko,
    feature.localizedNames.en,
    ...(feature.names ?? []).map((name) => name.value),
    ...Object.values(feature.localizedNames),
    ...feature.aliases,
    feature.countryCode,
    feature.countryCodeAlpha3,
    feature.isoAlpha2,
    feature.isoAlpha3,
    ...(feature.adminCodes ?? []),
  ];
  return candidates.some((candidate) =>
    typeof candidate === 'string' && normalizeSearch(candidate).includes(normalizedQuery),
  );
}

function scopeKindFor(feature: GeoFeature): LanguageScopeKind {
  if (feature.id === WORLD_SCOPE_FEATURE_ID) return 'world';
  if (feature.featureType === 'continent') return 'continent';
  if (feature.featureType === 'country') return 'country';
  return 'subnational';
}

function visibleLanguageOptions(
  scopeKind: LanguageScopeKind,
  countryCode: string | undefined,
  availability: TypingLanguageAvailability[],
) {
  const allowed = scopeKind === 'world' || scopeKind === 'continent'
    ? new Set<TypingLanguage>(['ko', 'en', 'native', 'romanized'])
    : countryCode === 'JP'
      ? new Set<TypingLanguage>(['ko', 'en', 'ja-kanji', 'ja-reading', 'romanized'])
      : new Set<TypingLanguage>(['ko', 'en', 'native', 'romanized']);
  return availability.filter((option) => allowed.has(option.typingLanguage));
}

function answerPolicyDescription(policy: AnswerPolicy) {
  return policy === 'strict'
    ? '표시한 언어의 대표 지명만 정답으로 인정합니다.'
    : '등록된 다른 표기와 별칭까지 인정합니다. 캐주얼 기록으로 저장됩니다.';
}

function formatCount(count: number) {
  return new Intl.NumberFormat('ko-KR').format(count);
}

function createSessionSeed() {
  const isE2e = new URLSearchParams(window.location.search).get('e2e') === '1';
  if (isE2e) return 'geotype-session';
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export function BrowseScreen({
  catalog,
  debug = false,
  providerId = '',
  visualQualityEligible = true,
  onStart,
}: BrowseScreenProps) {
  const selected = useSelectionStore((state) => state.selectedFeature);
  const navigationPath = useSelectionStore((state) => state.navigationPath);
  const breadcrumbs = useSelectionStore((state) => state.breadcrumbs);
  const replaceNavigationPath = useSelectionStore((state) => state.replaceNavigationPath);
  const navigateToBreadcrumb = useSelectionStore((state) => state.navigateToBreadcrumb);
  const goBack = useSelectionStore((state) => state.goBack);
  const resetSelection = useSelectionStore((state) => state.resetSelection);
  const setHoveredFeature = useSelectionStore((state) => state.setHoveredFeature);
  const difficulty = useGameStore((state) => state.difficulty);
  const setDifficulty = useGameStore((state) => state.setDifficulty);
  const reducedMotion = useGameStore((state) => state.reducedMotion);
  const toggleReducedMotion = useGameStore((state) => state.toggleReducedMotion);

  const [searchQuery, setSearchQuery] = useState('');
  const [includedTypes, setIncludedTypes] = useState<GeoFeatureType[]>([]);
  const [questionCount, setQuestionCount] = useState<number | 'all'>(10);
  const [preset, setPreset] = useState<BrowsePreset>(null);
  const [sessionSeed] = useState(createSessionSeed);
  const includedTypesContextRef = useRef<IncludedTypesContext | null>(null);
  const [languageSettings, setLanguageSettings] = useState<LanguageSettings>(
    loadBrowserLanguageSettings,
  );

  const worldFeature = useMemo(
    () => catalog.hierarchy.featuresById.get(WORLD_SCOPE_FEATURE_ID) ?? null,
    [catalog.hierarchy.featuresById],
  );
  const continents = useMemo(
    () => sortFeatures(
      catalog.features.filter(
        (feature) => feature.featureType === 'continent' && feature.id !== WORLD_SCOPE_FEATURE_ID,
      ),
      languageSettings.uiLocale,
    ),
    [catalog.features, languageSettings.uiLocale],
  );
  const countries = useMemo(
    () => sortFeatures(
      catalog.features.filter((feature) => feature.featureType === 'country'),
      languageSettings.uiLocale,
    ),
    [catalog.features, languageSettings.uiLocale],
  );
  const catalogSummary = useMemo(
    () => getBrowseCatalogSummary(catalog.features),
    [catalog.features],
  );
  const recommendedCountries = useMemo(() => {
    const withCityCount = countries.map((country) => ({
      country,
      cityCount: getDescendants(catalog.hierarchy, country.id).filter((feature) =>
        feature.featureType === 'city' || feature.featureType === 'town' || feature.featureType === 'village').length,
    }));
    return withCityCount
      .sort((left, right) => right.cityCount - left.cityCount
        || (right.country.population ?? 0) - (left.country.population ?? 0))
      .slice(0, 6)
      .map(({ country }) => country);
  }, [catalog.hierarchy, countries]);
  const capitalFeatures = useMemo(
    () => catalog.features.filter((feature) => hasCapitalMetadata(feature)),
    [catalog.features],
  );
  const capitalFeatureTypes = useMemo(
    () => [...new Set(capitalFeatures.map((feature) => feature.featureType))],
    [capitalFeatures],
  );
  const selectedPlace = selected && selected.featureType !== 'country' && selected.featureType !== 'continent'
    ? selected
    : null;
  // A map click can land on a real city, river, station, or other catalog
  // feature. Keep its canonical country/continent as the playable scope so a
  // selection never looks like it vanished from the route planner.
  const selectedRoot = findScopeRoot(selected, navigationPath);
  const selectedCountry = selectedRoot?.featureType === 'country' ? selectedRoot : null;
  const hasSelectedCountry = selectedCountry !== null;
  const scopeKind = selectedRoot ? scopeKindFor(selectedRoot) : 'world';
  const activeContinent = useMemo(() => {
    if (selectedRoot?.featureType === 'continent' && selectedRoot.id !== WORLD_SCOPE_FEATURE_ID) {
      return selectedRoot;
    }
    if (!selectedCountry) return null;
    const ancestorIds = new Set(selectedCountry.parentIds);
    return continents.find((continent) => ancestorIds.has(continent.id)) ?? null;
  }, [continents, selectedCountry, selectedRoot]);
  const descendants = useMemo(
    () => selectedRoot
      ? getDescendants(catalog.hierarchy, selectedRoot.id, { includeSelf: true })
      : [],
    [catalog.hierarchy, selectedRoot],
  );
  const availableTypes = useMemo(() => {
    const values: GeoFeatureType[] = [...new Set(
      descendants.map((feature) => feature.featureType),
    )];
    return values
      .filter((type) => type !== 'continent')
      .sort((left, right) =>
        getFeatureTypeLabel(left, selectedCountry?.countryCode).localeCompare(
          getFeatureTypeLabel(right, selectedCountry?.countryCode),
          'ko',
        ),
      );
  }, [descendants, selectedCountry?.countryCode]);
  const visibleCountries = useMemo(() => {
    if (searchQuery.trim()) {
      return countries.filter((feature) => countryMatchesSearch(feature, searchQuery));
    }
    if (!activeContinent) return [];
    return countries.filter((country) => country.parentIds.includes(activeContinent.id));
  }, [activeContinent, countries, searchQuery]);

  const selectedRootId = selectedRoot?.id ?? null;
  const selectedRootType = selectedRoot?.featureType ?? null;
  const availableTypesSignature = useMemo(
    () => getAvailableTypesSignature(availableTypes),
    [availableTypes],
  );

  useEffect(() => {
    const nextContext: IncludedTypesContext = {
      rootId: selectedRootId,
      availableTypesSignature,
    };
    const reconciliation = reconcileIncludedTypes(
      includedTypes,
      availableTypes,
      includedTypesContextRef.current,
      nextContext,
    );

    // Record the context even on the initial empty render. This gives the
    // next real selection a stable previous root to compare against.
    if (reconciliation.kind === 'skip') {
      if (!includedTypesContextRef.current) includedTypesContextRef.current = nextContext;
      return;
    }

    if (!selectedRootId || !selectedRootType) {
      if (includedTypes.length > 0) setIncludedTypes([]);
      if (preset !== null) setPreset(null);
      includedTypesContextRef.current = nextContext;
      return;
    }

    if (reconciliation.kind === 'preserve') {
      if (reconciliation.types.length !== includedTypes.length
        || reconciliation.types.some((type, index) => type !== includedTypes[index])) {
        setIncludedTypes(reconciliation.types);
      }
      includedTypesContextRef.current = nextContext;
      return;
    }

    setIncludedTypes(deriveDefaultIncludedTypes({
      preset: preset === 'cities' || preset === 'capitals' ? preset : null,
      scopeKind,
      selectedCountry: hasSelectedCountry,
      selectedRootType,
      availableTypes,
      capitalFeatureTypes,
    }));
    includedTypesContextRef.current = nextContext;
  }, [
    availableTypes,
    availableTypesSignature,
    capitalFeatureTypes,
    includedTypes,
    preset,
    scopeKind,
    hasSelectedCountry,
    selectedRootId,
    selectedRootType,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      goBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goBack]);

  const languageAvailability = useMemo(
    () => getTypingLanguageAvailability(
      scopeKind,
      selectedCountry?.countryCode,
      languageSettings.uiLocale,
    ),
    [languageSettings.uiLocale, scopeKind, selectedCountry?.countryCode],
  );
  const languageOptions = useMemo(
    () => visibleLanguageOptions(scopeKind, selectedCountry?.countryCode, languageAvailability),
    [languageAvailability, scopeKind, selectedCountry?.countryCode],
  );

  useEffect(() => {
    const current = languageOptions.find(
      (option) => option.typingLanguage === languageSettings.typingLanguage,
    );
    if (current?.enabled) return;
    const next = { ...languageSettings, typingLanguage: 'ko' as const };
    setLanguageSettings(next);
    saveBrowserLanguageSettings(next);
  }, [languageOptions, languageSettings]);

  const scope = useMemo(() => {
    if (!selectedRoot || includedTypes.length === 0) return null;
    return buildGameScope({
      rootFeatureId: selectedRoot.id,
      includedFeatureTypes: includedTypes,
      includeDescendants: true,
      questionCount,
      seed: sessionSeed,
      includeLandmarks: true,
      includeNaturalFeatures: true,
    });
  }, [includedTypes, questionCount, selectedRoot, sessionSeed]);
  const scopeFeatures = useMemo(() => {
    if (!scope) return [];
    const scoped = filterFeaturesForScope(catalog.features, { ...scope, questionCount: 'all' });
    if (preset === 'capitals' && capitalFeatures.length > 0) {
      const capitalIds = new Set(capitalFeatures.map((feature) => feature.id));
      return scoped.filter((feature) => capitalIds.has(feature.id));
    }
    return scoped;
  }, [capitalFeatures, catalog.features, preset, scope]);
  const languageEligibility = useMemo(
    () => resolveEligibleFeatures(scopeFeatures, languageSettings),
    [languageSettings, scopeFeatures],
  );
  const selectedPairs = useMemo(() => {
    const sorted = [...languageEligibility.eligible].sort((left, right) =>
      left.feature.id.localeCompare(right.feature.id),
    );
    const ordered = scope?.seed ? seededShuffle(sorted, scope.seed) : sorted;
    return scope?.questionCount === 'all'
      ? ordered
      : ordered.slice(0, scope?.questionCount ?? 0);
  }, [languageEligibility.eligible, scope?.questionCount, scope?.seed]);
  const candidates = useMemo(
    () => selectedPairs.map((pair) => pair.feature),
    [selectedPairs],
  );
  const resolvedAnswers = useMemo(
    () => Object.fromEntries(selectedPairs.map((pair) => [pair.feature.id, pair.answer])),
    [selectedPairs],
  );

  const updateLanguageSettings = (patch: Partial<LanguageSettings>) => {
    const next = { ...languageSettings, ...patch };
    setLanguageSettings(next);
    saveBrowserLanguageSettings(next);
  };
  const chooseFeature = (feature: GeoFeature) => {
    replaceNavigationPath(getBreadcrumb(catalog.hierarchy, feature.id));
  };
  const chooseCountry = (country: GeoFeature) => {
    chooseFeature(country);
    setSearchQuery('');
    setPreset(null);
  };
  const choosePreset = (nextPreset: Exclude<BrowsePreset, null>) => {
    if (nextPreset === 'world-10' && worldFeature) {
      setPreset(nextPreset);
      setQuestionCount(10);
      setIncludedTypes(['country']);
      chooseFeature(worldFeature);
      return;
    }
    if (nextPreset === 'cities' && selectedCountry) {
      setPreset(nextPreset);
      setQuestionCount(10);
      const cityTypes = availableTypes.filter((type) =>
        type === 'city' || type === 'town' || type === 'village',
      );
      setIncludedTypes(cityTypes.length > 0 ? cityTypes : ['country']);
      return;
    }
    if (nextPreset === 'capitals' && worldFeature && capitalFeatures.length > 0) {
      setPreset(nextPreset);
      setQuestionCount(10);
      const availableCapitalTypes = capitalFeatureTypes.filter((type) => type !== 'continent');
      setIncludedTypes(availableCapitalTypes.length > 0 ? availableCapitalTypes : ['country']);
      chooseFeature(worldFeature);
    }
  };
  const toggleType = (featureType: GeoFeatureType) => {
    setPreset(null);
    setIncludedTypes((current) => current.includes(featureType)
      ? current.filter((type) => type !== featureType)
      : [...current, featureType]);
  };
  const start = () => {
    if (!selectedRoot || !scope || candidates.length === 0) return;
    const answerLocales = new Set(selectedPairs.map((pair) => pair.answer.locale));
    const answerLocale = answerLocales.size === 1 ? [...answerLocales][0] : undefined;
    const session = createGameSession(selectedRoot, scope, catalog.manifest.catalogVersion, {
      languageSettings: { ...languageSettings },
      resolvedAnswers,
      languageDataVersion: LANGUAGE_DATA_VERSION,
      ...(answerLocale ? { answerLocale } : {}),
    });
    if (preset === 'capitals') {
      // Capital runs share the same geographic root as city runs. Keep their
      // leaderboard partition and result title explicit.
      session.id = `${session.id}:capitals`;
      session.titleKo = `세계 수도 · ${formatCount(candidates.length)}문제`;
    }
    onStart(session, candidates);
  };

  const selectedName = selectedPlace
    ? getFeatureDisplayName(selectedPlace, languageSettings.uiLocale)
    : selectedRoot
      ? getFeatureDisplayName(selectedRoot, languageSettings.uiLocale)
    : languageSettings.uiLocale === 'ko' ? '출발 지역을 선택하세요' : 'Choose a starting region';
  const selectedSubtitle = selectedRoot
    ? selectedPlace
      ? `${getFeatureDisplayName(selectedRoot, languageSettings.uiLocale)} · ${getFeatureTypeLabel(selectedPlace.featureType, selectedCountry?.countryCode)}`
      : selectedCountry
        ? activeContinent ? getFeatureDisplayName(activeContinent, languageSettings.uiLocale) : ''
        : '이 지역의 국가를 맞힙니다'
    : '지도에서 나라를 누르거나 아래에서 고르세요';
  const cityCountForSelection = selectedCountry
    ? descendants.filter((feature) =>
      feature.featureType === 'city' || feature.featureType === 'town' || feature.featureType === 'village').length
    : catalogSummary.cityCount;

  return (
    <main className="browse-screen screen-layer geo-browse">
      <header className="geo-browse-header">
        <div className="game-brand"><span className="brand-mark" aria-hidden="true" /><strong>GeoType</strong></div>
        <div className="geo-browse-header-status">
          {debug && (
            <span className="map-runtime-status" data-testid="map-debug-status">
              <span className={visualQualityEligible ? 'is-live' : 'is-test'}>{providerId}</span>
              <strong>{catalog.features.length} / {catalog.manifest.totals.featureCount} features</strong>
              <small>{catalog.manifest.catalogVersion}</small>
            </span>
          )}
        </div>
      </header>

      <nav className="geo-browse-breadcrumb" aria-label="현재 지리 계층">
        <button type="button" onClick={() => resetSelection()}>세계</button>
        {breadcrumbs.filter((item) => item.id !== WORLD_SCOPE_FEATURE_ID).map((item) => (
          <span key={item.id}>
            <i aria-hidden="true">›</i>
            <button type="button" onClick={() => navigateToBreadcrumb(item.id)}>{item.label}</button>
          </span>
        ))}
      </nav>

      <aside className="hud-panel geo-browse-panel" aria-label="게임 설정">
        <header className="geo-browse-panel-head">
          <h1 className={signLetteringClass(selectedName)} data-testid="selected-country-name">{selectedName}</h1>
          {selectedSubtitle && <p className="selected-continent-name">{selectedSubtitle}</p>}
        </header>

        <div className="geo-browse-body">
          <section aria-labelledby="quick-start-title">
            <h2 id="quick-start-title">빠른 선택</h2>
            <div className="geo-preset-grid">
              <button
                type="button"
                className={`geo-preset${preset === 'world-10' ? ' is-selected' : ''}`}
                aria-pressed={preset === 'world-10'}
                onClick={() => choosePreset('world-10')}
                disabled={!worldFeature || countries.length === 0}
                data-testid="quick-start-world"
              >
                <strong>세계 10개국</strong><small>{formatCount(catalogSummary.countryCount)}곳 중 10문제</small>
              </button>
              {capitalFeatures.length > 0 && (
                <button
                  type="button"
                  className={`geo-preset${preset === 'capitals' ? ' is-selected' : ''}`}
                  aria-pressed={preset === 'capitals'}
                  onClick={() => choosePreset('capitals')}
                  disabled={!worldFeature}
                  data-testid="quick-start-capitals"
                >
                  <strong>세계 수도</strong><small>{formatCount(capitalFeatures.length)}곳 중 10문제</small>
                </button>
              )}
              <button
                type="button"
                className={`geo-preset${preset === 'cities' ? ' is-selected' : ''}`}
                aria-pressed={preset === 'cities'}
                onClick={() => choosePreset('cities')}
                disabled={!selectedCountry || cityCountForSelection === 0}
                data-testid="quick-start-cities"
              >
                <strong>도시 탐험</strong><small>{!selectedCountry ? '나라를 먼저 선택' : cityCountForSelection === 0 ? '도시 정보 없음' : `${formatCount(cityCountForSelection)}곳 중 ${Math.min(10, cityCountForSelection)}문제`}</small>
              </button>
            </div>
          </section>

          <details className="geo-settings">
            <summary className="start-settings-summary">
              <b>게임 설정</b>
              <span className="geo-settings-line">
                <span>언어 <strong>{getTypingLanguageLabel(languageSettings.typingLanguage, languageSettings.uiLocale)}</strong></span>
                <span>판정 <strong>{getAnswerPolicyLabel(languageSettings.answerPolicy, languageSettings.uiLocale)}</strong></span>
                <span>난이도 <strong>{getDifficultyMenuLabel(difficulty)}</strong></span>
              </span>
            </summary>
            <div className="geo-settings-section">
              <div className="geo-scope-row">
                <label>문제 수
                  <select value={questionCount} onChange={(event) => setQuestionCount(event.target.value === 'all' ? 'all' : Number(event.target.value))}>
                    <option value="3">3</option>
                    <option value="5">5</option>
                    <option value="10">10</option>
                    <option value="all">전체</option>
                  </select>
                </label>
                <label>난이도
                  <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as DifficultyId)} data-testid="difficulty-select">
                    {Object.keys(DIFFICULTIES).map((id) => (
                      <option key={id} value={id}>{getDifficultyMenuLabel(id as DifficultyId)}</option>
                    ))}
                  </select>
                </label>
              </div>

              {availableTypes.length > 1 && (
                <fieldset className="geo-type-fieldset">
                  <legend>출제할 지명 종류</legend>
                  <div className="type-chip-grid">
                    {availableTypes.map((type) => (
                      <label key={type}>
                        <input type="checkbox" checked={includedTypes.includes(type)} onChange={() => toggleType(type)} />
                        <span>{getFeatureTypeLabel(type, selectedCountry?.countryCode)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <fieldset>
                <legend>타이핑 언어</legend>
                <div className="geo-language-grid" role="radiogroup" aria-label="타이핑 언어">
                  {languageOptions.map((option) => (
                    <label key={option.typingLanguage} className={!option.enabled ? 'is-disabled' : ''}>
                      <input
                        type="radio"
                        name="typing-language"
                        value={option.typingLanguage}
                        checked={languageSettings.typingLanguage === option.typingLanguage}
                        disabled={!option.enabled}
                        onChange={() => updateLanguageSettings({ typingLanguage: option.typingLanguage })}
                      />
                      <span>{getTypingLanguageLabel(option.typingLanguage, languageSettings.uiLocale)}</span>
                      {!option.enabled && option.reason && <small>{option.reason}</small>}
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="answer-policy-fieldset">
                <legend>정답 판정</legend>
                {(['strict', 'casual'] as const).map((policy) => (
                  <label key={policy}>
                    <input
                      type="radio"
                      name="answer-policy"
                      value={policy}
                      checked={languageSettings.answerPolicy === policy}
                      onChange={() => updateLanguageSettings({ answerPolicy: policy })}
                    />
                    <span>
                      <strong>{getAnswerPolicyLabel(policy, languageSettings.uiLocale)}</strong>
                      <small>{answerPolicyDescription(policy)}</small>
                    </span>
                  </label>
                ))}
              </fieldset>

              <div className="geo-scope-row">
                <label>화면 언어
                  <select
                    value={languageSettings.uiLocale}
                    onChange={(event) => updateLanguageSettings({ uiLocale: event.target.value as UiLocale })}
                    aria-label="UI 언어"
                  >
                    <option value="ko">한국어</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>
              <label className="geo-motion-toggle">
                <input type="checkbox" checked={reducedMotion} onChange={toggleReducedMotion} />
                <span>화면 움직임 줄이기</span>
              </label>
            </div>
          </details>

          {selectedRoot && includedTypes.length > 0 && languageEligibility.totalEligible === 0 && (
            <div className="geo-eligibility" role="status">
              <p>이 지역에는 {getTypingLanguageLabel(languageSettings.typingLanguage, languageSettings.uiLocale)}로 확인된 지명이 없습니다.</p>
              {languageSettings.typingLanguage !== 'ko' && (
                <button type="button" className="button secondary" onClick={() => updateLanguageSettings({ typingLanguage: 'ko' })}>한국어로 변경</button>
              )}
            </div>
          )}

          <section aria-labelledby="region-title">
            <h2 id="region-title">지역 선택</h2>
            <label className="geo-country-search">
              <span className="sr-only">국가 검색</span>
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="나라 이름 검색"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {!searchQuery.trim() && (
              <div className="geo-chips geo-continent-grid" role="group" aria-label="대륙">
                {worldFeature && (
                  <button
                    type="button"
                    className={selectedRoot?.id === WORLD_SCOPE_FEATURE_ID ? 'is-selected' : ''}
                    aria-pressed={selectedRoot?.id === WORLD_SCOPE_FEATURE_ID}
                    onClick={() => { setPreset(null); chooseFeature(worldFeature); }}
                    data-scope-kind="world"
                  >세계</button>
                )}
                {continents.map((continent) => (
                  <button
                    type="button"
                    key={continent.id}
                    className={continent.id === activeContinent?.id ? 'is-selected' : ''}
                    aria-pressed={continent.id === activeContinent?.id}
                    onClick={() => { setPreset(null); chooseFeature(continent); }}
                    data-continent-id={continent.id}
                  >{getFeatureDisplayName(continent, languageSettings.uiLocale)}</button>
                ))}
              </div>
            )}

            {!selectedRoot && !searchQuery.trim() && (
              <div className="geo-popular-countries">
                <h3>추천 나라</h3>
                <div className="geo-chips">
                  {recommendedCountries.map((country) => (
                    <button
                      key={country.id}
                      type="button"
                      onClick={() => chooseCountry(country)}
                      onPointerEnter={() => setHoveredFeature(country)}
                      onPointerLeave={() => setHoveredFeature(null)}
                      data-country-id={country.id}
                    >{getFeatureDisplayName(country, languageSettings.uiLocale)}</button>
                  ))}
                </div>
              </div>
            )}

            {(activeContinent || searchQuery.trim()) && (
              <div className="geo-country-results">
                <h3>{searchQuery.trim() ? '검색 결과' : `${getFeatureDisplayName(activeContinent!, languageSettings.uiLocale)} 국가`} {visibleCountries.length}</h3>
                <div className="geo-country-list" data-testid="country-list">
                  {visibleCountries.length === 0 && <p className="geo-empty-message">검색 결과가 없습니다.</p>}
                  {visibleCountries.map((country) => (
                    <button
                      type="button"
                      key={country.id}
                      className={country.id === selectedCountry?.id ? 'is-selected' : ''}
                      onClick={() => chooseCountry(country)}
                      onPointerEnter={() => setHoveredFeature(country)}
                      onPointerLeave={() => setHoveredFeature(null)}
                      data-country-id={country.id}
                    >{getFeatureDisplayName(country, languageSettings.uiLocale)}</button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        <footer className="geo-scope-actions">
          {selectedRoot && <button type="button" className="button ghost" onClick={() => resetSelection()}>선택 취소</button>}
          <button type="button" className="button primary geo-start-button" disabled={!selectedRoot || candidates.length === 0} onClick={start} data-testid="start-game">
            {!selectedRoot ? '지역을 선택하세요' : candidates.length === 0 ? '출제할 지명이 없습니다' : `${formatCount(candidates.length)}문제 시작`}
          </button>
        </footer>

        {debug && !visualQualityEligible && (
          <div className="test-provider-warning" role="status">
            <strong>개발용 테스트 지도</strong>
            <span>기능 검사용 지도입니다. 실제 지도 품질 검수에는 사용할 수 없습니다.</span>
          </div>
        )}
      </aside>

      <div className="geo-map-help" aria-label="지도 조작 안내">
        <span><b>드래그</b> 회전</span>
        <span><b>휠/핀치</b> 확대</span>
        <span><b>클릭</b> 지역 선택</span>
        <span><b>ESC</b> 뒤로</span>
      </div>
    </main>
  );
}
