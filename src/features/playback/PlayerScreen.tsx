import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { goBack, navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { ErrorState, Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/overlays/Modal';
import { useBackHandler } from '../../hooks/useNav';
import { useActiveAddons, useMeta } from '../../hooks/useCatalog';
import { languageLabel, useT } from '../../i18n';
import { fetchSubtitles } from '../../integrations/stremio/subtitles/subtitles';
import { subtitleAddons } from '../../services/subSenseSubtitleService';
import { chooseSubtitleLanguage, preferFirst, subtitleOrder } from '../../playback/subtitles/preferences';
import { expectedContent } from '../../playback/content';
import { shortHash } from '../../utils/hash';
import type { Cue } from '../../playback/subtitles/cues';
import { assessTiming, findFittingSubtitle, loadCues, rankSubtitles, scaleCues } from '../../playback/subtitles/discovery';
import { SubtitleOverlay } from './SubtitleOverlay';
import type { MetaDetail, Subtitle, Video } from '../../integrations/stremio/types';
import type { AudioTrack } from '../../playback/types';
import { focusManager } from '../../navigation/focusManager';
import { remoteKey } from '../../platform/platform';
import { audioCodecName, audioLanguageOrder, audioRoleOf, unplayableMainTrack, chooseAudioTrack, isRegularAudio, playingTrack, pickSubtitle, preferredAudioLanguage, subtitleMenu, toIso1 } from '../../playback/tracks';
import { useResource } from '../../services/resource';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { libraryActions, libraryStore } from '../../stores/library';
import { getPlayback, playerStore, setNowPlaying } from '../../stores/playback';
import { preferencesStore, setPreference, SUBTITLE_BOTTOM, SUBTITLE_TEXT, type SubtitlePosition, type SubtitleSize } from '../../stores/preferences';
import type { AudioPref } from '../../playback/tracks';
import { toast } from '../../stores/ui';
import { formatDuration } from '../../utils/format';
import { nextEpisode, resolvePlayTarget } from '../details/playTarget';
import { SourcesList } from './SourcesPanel';

const SEEK_STEP = 10;
const HIDE_AFTER_MS = 5000;
const UP_NEXT_SECONDS = 20;
const bingeGroups = new Map<string, string>();

/** Rows shown before "Other languages". */
const SHORT_LIST = 4;

/** Greek and English first (the interface language first of the two), then the one in use. */
function languageRank(c: { lang: string; playing: boolean }, locale: string): number {
  const home = locale === 'el' ? ['el', 'en'] : ['en', 'el'];
  const i = home.indexOf(c.lang);
  if (i >= 0) return i;
  return c.playing ? 2 : 3;
}

function useAutoHide(active: boolean) {
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const poke = useCallback(() => {
    setVisible(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setVisible(false), HIDE_AFTER_MS);
  }, []);
  useEffect(() => {
    if (!active) {
      clearTimeout(timer.current);
      setVisible(true);
      return;
    }
    poke();
    return () => clearTimeout(timer.current);
  }, [active, poke]);
  return { visible, poke };
}

function BackToExit() {
  useBackHandler(() => {
    goBack();
    return true;
  });
  return null;
}

export function PlayerScreen({ type, id, videoId, source, fresh, at }: { type: string; id: string; videoId: string; source?: string; fresh?: boolean; at?: number }) {
  const { t } = useT();
  const meta = useMeta(type, id);
  const noSources = useActiveAddons().length === 0;
  if (meta.status === 'error' || noSources) {
    return (
      <div className="player player--message" data-nav-scope="" data-nav-zone="player">
        <ErrorState title={t('player.cannotPlay')} message={t('error.friendly.generic')} onRetry={meta.refetch} />
        <Button autoFocus icon="back" onClick={goBack}>
          {t('common.back')}
        </Button>
        <BackToExit />
      </div>
    );
  }
  if (!meta.data) {
    return (
      <div className="player player--message" data-nav-scope="" data-nav-zone="player">
        <Spinner kind="ring" size="5rem" label={t('player.preparing')} />
        <p className="player__status">{t('player.preparing')}</p>
        <BackToExit />
      </div>
    );
  }
  return <Player key={`${id}|${videoId}|${source ?? ''}|${fresh ? 'fresh' : ''}|${at ?? ''}`} meta={meta.data} requestedVideoId={videoId} forcedSource={fresh ? undefined : source} fresh={fresh} at={at} />;
}

function Player({ meta, requestedVideoId, forcedSource, fresh, at }: { meta: MetaDetail; requestedVideoId: string; forcedSource?: string; fresh?: boolean; at?: number }) {
  const tr = useT();
  const { t } = tr;
  const { engine, orchestrator } = getPlayback();
  const session = playerStore.use((s) => s.session);
  const state = playerStore.use((s) => s.engine);
  const prefs = preferencesStore.use((s) => s.playback);
  const subPrefs = preferencesStore.use((s) => s.subtitles);
  const audioPref = preferencesStore.use((s) => s.audio.language);
  const advanced = experienceStore.use(selectIsAdvanced);
  const addons = useActiveAddons();
  const surface = useRef<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const [panel, setPanel] = useState<'none' | 'tracks' | 'sources' | 'more'>('none');
  const [subtitle, setSubtitle] = useState<Subtitle | null>(null);
  const autoSubDone = useRef(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);

  const { video, startAt } = useMemo(() => {
    const lib = libraryStore.getState();
    if (at !== undefined && !fresh) {
      // Sent from a phone ("Play on TV"): this exact video, from where the phone was.
      const isSeriesAt = meta.videos.length > 0 && meta.type !== 'movie';
      const vAt: Video | null = isSeriesAt ? meta.videos.find((x) => x.id === requestedVideoId) ?? null : null;
      return { video: vAt, startAt: at };
    }
    const isSeries = meta.videos.length > 0 && meta.type !== 'movie';
    if (isSeries && requestedVideoId === meta.id) {
      const target = resolvePlayTarget(meta, lib.continueWatching.find((c) => c.metaId === meta.id), lib.progress, lib.watched);
      if (fresh) {
        bingeGroups.delete(meta.id);
        libraryActions.startFresh(meta.id, target.video?.id ?? meta.id);
        return { video: target.video, startAt: 0 };
      }
      return { video: target.video, startAt: target.resumeAt };
    }
    const v: Video | null = isSeries ? meta.videos.find((x) => x.id === requestedVideoId) ?? null : null;
    if (fresh) {
      // Start from beginning: forget the position, the source kept for this title and the
      // language picked by hand, before anything is chosen.
      bingeGroups.delete(meta.id);
      libraryActions.startFresh(meta.id, v?.id ?? meta.id);
      return { video: v, startAt: 0 };
    }
    const p = lib.progress[v?.id ?? meta.id];
    const resume = p && p.position > 30 && p.position / p.duration < 0.92 ? p.position : 0;
    return { video: v, startAt: resume };
  }, [meta, requestedVideoId, fresh, at]);
  const next = useMemo(() => nextEpisode(meta, video), [meta, video]);
  const expected = useMemo(() => expectedContent(meta, video), [meta, video]);
  const videoId = video?.id ?? meta.id;

  // Smart Play session lifecycle: start on mount, release everything on unmount.
  useEffect(() => {
    setNowPlaying({ meta, video, nextVideo: next });
    engine.attach(surface.current);
    void orchestrator
      .start({ type: meta.type, metaId: meta.id, videoId, expected, startPosition: startAt, previousBingeGroup: bingeGroups.get(meta.id), forcedCandidateId: forcedSource, fresh })
      .then((s) => {
        if (s.phase === 'active') {
          if (s.current?.candidate.bingeGroup) bingeGroups.set(meta.id, s.current.candidate.bingeGroup);
          engine.play();
        }
      });
    return () => {
      const st = engine.getState();
      if (st.duration > 0 && st.position > 0) libraryActions.recordProgress(meta, video, st.position, st.duration, next);
      orchestrator.cancel();
      engine.attach(null);
      setNowPlaying(null);
    };
  }, [engine, orchestrator, meta, video, next, videoId, startAt, forcedSource, fresh, expected]);

  // After an automatic recovery the new source is ready but paused: resume playback.
  const recovering = session.phase === 'recovering';
  const wasRecovering = useRef(false);
  useEffect(() => {
    if (recovering) wasRecovering.current = true;
    else if (wasRecovering.current && session.phase === 'active') {
      wasRecovering.current = false;
      engine.play();
    }
  }, [recovering, session.phase, engine]);

  // Persist progress periodically and at the end.
  const lastSaved = useRef(0);
  useEffect(() => {
    if (state.duration <= 0) return;
    if (state.status === 'ended') {
      libraryActions.recordProgress(meta, video, state.duration, state.duration, next);
      return;
    }
    if (Math.abs(state.position - lastSaved.current) >= 10) {
      lastSaved.current = state.position;
      libraryActions.recordProgress(meta, video, state.position, state.duration, next);
    }
  }, [state.position, state.status, state.duration, meta, video, next]);

  // App sent to the background (Home button on the remote, screen saver, another app):
  // pause and save the exact position, so returning never loses progress.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') return;
      const st = engine.getState();
      if (st.duration > 0 && st.position > 0) {
        lastSaved.current = st.position;
        libraryActions.recordProgress(meta, video, st.position, st.duration, next);
      }
      if (st.status === 'playing' || st.status === 'buffering') engine.pause();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [engine, meta, video, next]);

  // Subtitles: addon subtitles + those embedded in the chosen stream.
  const current = session.current?.candidate;
  const subAddons = useMemo(() => subtitleAddons(addons), [addons]); // SubSense is the only subtitle provider
  const addonSubs = useResource<Subtitle[]>(
    session.phase === 'active' ? `subs:${meta.type}|${videoId}|${current?.id ?? ''}|${subAddons.map((a) => a.manifest.id).join(',')}` : null,
    // Hash, exact size and file name let subtitle addons return lines made for this very release.
    (signal) => fetchSubtitles(subAddons, meta.type, videoId, { videoHash: current?.videoHash, videoSize: current?.videoSize ?? current?.quality.sizeBytes ?? undefined, filename: current?.filename }, { signal }),
  );
  const subtitles = useMemo<Subtitle[]>(() => {
    const embedded = (current?.embeddedSubtitles ?? []).map((s) => ({ ...s, addonId: current!.addonId, addonName: current!.addonName }));
    return [...embedded, ...(addonSubs.data ?? [])];
  }, [current, addonSubs.data]);
  const embeddedUrls = useMemo(() => new Set((current?.embeddedSubtitles ?? []).map((s) => s.url)), [current]);

  // What the "Subtitles & audio" list shows: no duplicate files, the preferred language first,
  // and options of the same language numbered ("Greek 1", "Greek 2") with their source.
  const subtitleOptions = useMemo(
    () =>
      subtitleMenu(subtitles, {
        preferred: chooseSubtitleLanguage(subPrefs.languages, subtitles).wanted ?? subPrefs.languages[0] ?? null,
        appLocale: tr.locale,
        embeddedUrls,
        inVideo: t('player.subtitleInVideo'),
        languageName: (code) => languageLabel(code, tr),
      }),
    [subtitles, embeddedUrls, subPrefs.language, tr, t, current],
  );

  /** One choice per subtitle language: Greek and English first, then the one showing, then A–Z. */
  const subtitleLang = subtitle ? toIso1(subtitle.lang) : null;
  const subtitleChoices = useMemo(() => {
    const langs = [...new Set(subtitles.map((s) => toIso1(s.lang)).filter((l) => /^[a-z]{2,3}$/.test(l)))];
    return langs
      .map((lang) => ({ lang, label: languageLabel(lang, tr), playing: lang === subtitleLang }))
      .sort((a, b) => languageRank(a, tr.locale) - languageRank(b, tr.locale) || a.label.localeCompare(b.label));
  }, [subtitles, subtitleLang, tr]);

  // Automatic subtitle choice from the preference — at start, and again whenever the preference
  // changes (Settings or the player panel), never silently another language. A pick from the
  // list sets the preference too; that pick is kept as it is.
  const subPrefKey = `${subPrefs.language}|${subPrefs.languages.join(',')}`;
  const appliedSubPref = useRef(subPrefKey);
  const subPickedByHand = useRef(false);
  useEffect(() => {
    if (appliedSubPref.current !== subPrefKey) {
      appliedSubPref.current = subPrefKey;
      if (subPickedByHand.current) subPickedByHand.current = false;
      else autoSubDone.current = false;
    }
  }, [subPrefKey]);
  // Smart choice, in the background once the video is playing: rank every subtitle in the wanted
  // language (this stream's own first, then those named like this release), download a few,
  // check their timing against the video and take the first that fits — corrected for the
  // 23.976/25 fps mismatch when that is clear-cut. Nothing here waits for, pauses or reloads the video.
  const durationKnown = state.duration > 0 || state.status === 'playing';
  const triedSubs = useRef(new Set<string>());
  const [subSearching, setSubSearching] = useState(false);
  const discover = useCallback(
    async (wanted: string, mode: 'auto' | 'retry' | 'pick') => {
      const ranked = rankSubtitles(subtitles, wanted, { embeddedUrls, filename: current?.filename });
      if (!ranked.length) {
        toast(t('player.subtitlesUnavailable', { language: languageLabel(wanted, tr) }));
        return;
      }
      setSubSearching(true);
      try {
        // Files the viewer already found out of time for this video and source are skipped.
        const memory = libraryStore.getState().subtitleMemory[videoId];
        const bad = memory && memory.cand === current?.id ? new Set(memory.bad) : null;
        const skip = new Set([...(mode === 'retry' ? triedSubs.current : []), ...(bad ? ranked.filter((s) => bad.has(shortHash(s.url))).map((s) => s.url) : [])]);
        const found = await findFittingSubtitle(ranked, playerStore.getState().engine.duration, { skip, limit: mode === 'retry' ? 6 : 10 });
        if (found) {
          triedSubs.current.add(found.sub.url);
          setSubtitle(found.sub);
          setLoadedCues({ url: found.sub.url, cues: found.cues, corrected: found.timing.reason === 'fps-corrected' });
          if (mode === 'retry') toast(t('player.subtitlesSwitched'));
        } else {
          toast(t(mode === 'retry' ? 'player.subtitlesNoOther' : 'player.subtitlesNoMatch', { language: languageLabel(wanted, tr) }));
        }
      } finally {
        setSubSearching(false);
      }
    },
    [subtitles, embeddedUrls, current, t, tr, videoId],
  );
  /** A subtitle language picked in the panel: the best-fitting file of that language is found for you. */
  const pickSubtitleLanguage = (lang: string) => {
    setPanel('none');
    setSubOffset(0);
    // Remembered: the language picked by hand becomes the first choice for the next videos.
    if (subPrefs.language === 'off' || subPrefs.languages[0] !== toIso1(lang)) {
      const next = preferFirst(subPrefs.languages, lang);
      if (next !== subPrefs.languages || subPrefs.language === 'off') {
        subPickedByHand.current = true;
        setPreference('subtitles', { language: 'auto', languages: next });
      }
    }
    if (state.simulated) {
      setSubtitle(pickSubtitle(subtitles, lang).subtitle);
      return;
    }
    void discover(lang, 'pick');
  };
  useEffect(() => {
    if (autoSubDone.current || session.phase !== 'active' || addonSubs.isLoading) return;
    if (subPrefs.language !== 'off' && !state.simulated && !durationKnown) return;
    autoSubDone.current = true;
    if (subPrefs.language === 'off') {
      setSubtitle(null);
      return;
    }
    // After a change of source, keep the language that was showing. Otherwise the viewer's first
    // language this video really has subtitles in (Greek, else English… in their order).
    const order = subtitleOrder(subPrefs, current?.quality.languages ?? []);
    const choice = chooseSubtitleLanguage(order, subtitles);
    const wanted = keepSubLang.current ?? choice.wanted;
    keepSubLang.current = null;
    if (!wanted && choice.status === 'unavailable') {
      setSubtitle(null);
      toast(t('player.subtitlesUnavailable', { language: languageLabel(order[0], tr) }));
      return;
    }
    if (state.simulated) {
      // Demo: nothing to download; the simulated cue shows which subtitle would be used.
      const choice = pickSubtitle(subtitles, wanted);
      if (choice.status === 'matched') setSubtitle(choice.subtitle);
      else if (choice.status === 'off') setSubtitle(null);
      else if (choice.status === 'unavailable') toast(t('player.subtitlesUnavailable', { language: languageLabel(choice.wanted ?? '', tr) }));
      return;
    }
    if (!wanted) {
      setSubtitle(null);
      return;
    }
    // Resuming (Continue watching) or reopening: the same file, with the same timing correction,
    // that was showing for this video and source last time — not a new search.
    const memory = libraryStore.getState().subtitleMemory[videoId];
    const kept = memory?.good && memory.cand === current?.id ? subtitles.find((s) => shortHash(s.url) === memory.good!.h && toIso1(s.lang) === wanted) : undefined;
    if (kept) {
      setSubtitle(kept);
      setSubOffset(memory!.good!.offset);
      return;
    }
    void discover(wanted, 'auto');
  }, [session.phase, addonSubs.isLoading, subtitles, subPrefs, tr, t, current, state.simulated, durationKnown, discover]);
  // Another source (Smart Play recovery or a lighter version): subtitles are timed per release,
  // so the choice is made again for the new one, in the same language.
  const keepSubLang = useRef<string | null>(null);
  const lastCandidate = useRef<string | undefined>(undefined);
  useEffect(() => {
    triedSubs.current = new Set();
    setSubOffset(0);
    if (lastCandidate.current && current?.id && lastCandidate.current !== current.id && subtitle) {
      keepSubLang.current = toIso1(subtitle.lang);
      autoSubDone.current = false;
    }
    lastCandidate.current = current?.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a change of source
  }, [current?.id]);


  // A subtitle picked by hand (or the one found above): loaded into LUMIO's own renderer. Only if
  // the file can't be read here does the engine's renderer get the address instead.
  const [loadedCues, setLoadedCues] = useState<{ url: string; cues: Cue[]; corrected: boolean } | null>(null);
  const [subOffset, setSubOffset] = useState(0);
  // Whatever is showing (found, picked, corrected) is remembered for this video and source.
  useEffect(() => {
    if (state.simulated || !subtitle || !current?.id) return;
    libraryActions.rememberSubtitle(videoId, current.id, shortHash(subtitle.url), subOffset);
  }, [subtitle, subOffset, current?.id, videoId, state.simulated]);
  const nativeSub = useRef<string | null>(null);
  useEffect(() => {
    if (state.simulated) return;
    const setNative = (url: string | null, lang?: string) => {
      if (nativeSub.current === url) return;
      nativeSub.current = url;
      engine.setSubtitleTrack(url, lang);
    };
    if (!subtitle) {
      setLoadedCues(null);
      setNative(null);
      return;
    }
    if (loadedCues?.url === subtitle.url) {
      setNative(null);
      return;
    }
    let cancelled = false;
    loadCues(subtitle.url, fetch, subtitle.lang)
      .then((cues) => {
        if (cancelled) return;
        const timing = assessTiming(cues, playerStore.getState().engine.duration);
        triedSubs.current.add(subtitle.url);
        setLoadedCues({ url: subtitle.url, cues: timing.ok ? scaleCues(cues, timing.scale) : cues, corrected: timing.reason === 'fps-corrected' });
        setNative(null);
      })
      .catch(() => {
        if (!cancelled) setNative(subtitle.url, subtitle.lang);
      });
    return () => {
      cancelled = true;
    };
  }, [subtitle, engine, state.simulated, loadedCues?.url]);
  const overlayCues = subtitle && loadedCues?.url === subtitle.url ? loadedCues.cues : null;

  // Subtitle size, position and look: applied live through the engine's own renderer.
  const subtitleStyle = useMemo(() => ({ textFraction: SUBTITLE_TEXT[subPrefs.size], bottomFraction: SUBTITLE_BOTTOM[subPrefs.position], background: subPrefs.background }), [subPrefs.size, subPrefs.position, subPrefs.background]);
  const [styleApplied, setStyleApplied] = useState(true);
  useEffect(() => {
    setStyleApplied(engine.setSubtitleStyle?.(subtitleStyle) ?? false);
  }, [engine, subtitleStyle, session.current?.candidate.id]);

  // Audio: the preferred language (English by default) unless the viewer picked one by hand for
  // this title; fallbacks only among tracks the stream really has. Re-evaluated whenever the
  // tracks, the preference or the hand-picked language change — so Settings apply at once.
  const tracks = state.audioTracks;
  const canSwitchAudio = tracks.length > 1 && engine.canSwitchAudio();
  const manualAudio = libraryStore.use((s) => s.audioChoice[meta.id] ?? null);
  const preferredAudio = preferredAudioLanguage(audioPref);
  // The film's original soundtrack comes first when the metadata states its language — unless
  // the viewer chose Greek, which then means a Greek soundtrack where one exists.
  const originalAudio = audioPref === 'el' ? null : expected.originalLanguage ?? null;
  useEffect(() => {
    engine.setAudioPreferences?.(audioLanguageOrder(preferredAudio, tr.locale, manualAudio, originalAudio));
  }, [engine, preferredAudio, manualAudio, tr.locale, originalAudio]);
  // A preference changed while watching is an explicit wish: it replaces this title's hand pick.
  const lastAudioPref = useRef(audioPref);
  useEffect(() => {
    if (lastAudioPref.current === audioPref) return;
    lastAudioPref.current = audioPref;
    if (libraryStore.getState().audioChoice[meta.id]) libraryActions.setAudioChoice(meta.id, null);
  }, [audioPref, meta.id]);
  const wantDescription = preferencesStore.use((s) => s.audio.description);
  const audioDecision = useMemo(
    () => chooseAudioTrack(tracks, { preferred: preferredAudio, manual: manualAudio, appLocale: tr.locale, wantDescription, original: originalAudio }),
    [tracks, preferredAudio, manualAudio, tr.locale, wantDescription, originalAudio],
  );
  const attempted = useRef<string | null>(null);
  const announced = useRef<string | null>(null);
  useEffect(() => {
    const sourceId = session.current?.candidate.id ?? null;
    if (!canSwitchAudio || !sourceId || !audioDecision.track) return;
    if (audioDecision.switchNeeded) {
      const key = `${sourceId}|${audioDecision.track.id}|${audioPref}|${manualAudio ?? ''}`;
      if (attempted.current === key) return; // the engine refused it once; do not loop
      attempted.current = key;
      engine.setAudioTrack(audioDecision.track.id);
    }
    const missing = preferredAudio && audioDecision.reason !== 'preferred' && audioDecision.reason !== 'manual' && audioDecision.reason !== 'original' && tracks.some((x) => x.language) && !tracks.some((x) => toIso1(x.language) === preferredAudio && isRegularAudio(x, wantDescription));
    const noteKey = `${sourceId}|${audioPref}`;
    if (missing && announced.current !== noteKey) {
      announced.current = noteKey;
      const playingLang = audioDecision.track.language;
      toast(playingLang ? t('player.audioFallback', { language: languageLabel(preferredAudio!, tr), playing: languageLabel(playingLang, tr) }) : t('player.audioUnavailable', { language: languageLabel(preferredAudio!, tr) }));
    }
  }, [canSwitchAudio, audioDecision, audioPref, manualAudio, preferredAudio, tracks, engine, session.current, t, tr]);
  // The film's main soundtrack is in this version but the device can't play it (TrueHD/DTS on
  // many boxes): rather than leave the viewer with a commentary or another language, try the
  // other versions from the same moment; if none plays, this one carries on.
  const versionTried = useRef<string | null>(null);
  useEffect(() => {
    const sourceId = session.current?.candidate.id;
    if (session.phase !== 'active' || !sourceId || versionTried.current === sourceId) return;
    const blocked = unplayableMainTrack(tracks, preferredAudio, wantDescription);
    if (!blocked) return;
    versionTried.current = sourceId;
    const format = audioCodecName(blocked.codec);
    const language = blocked.language ? languageLabel(blocked.language, tr) : '';
    if (orchestrator.hasUntriedSource()) {
      toast(t('player.audioUnplayableTrying', { format: format ?? t('player.audioThisFormat'), language }));
      void orchestrator.tryAnotherVersion('unsupported-format').then((s) => s.phase === 'active' && engine.play());
    } else {
      toast(t('player.audioUnplayable', { format: format ?? t('player.audioThisFormat'), language }));
    }
  }, [session.phase, session.current, tracks, preferredAudio, wantDescription, orchestrator, engine, t, tr]);

  // The "Subtitles & audio" panel: languages, not files or tracks.
  const [tracksView, setTracksView] = useState<'main' | 'settings'>('main');
  const [moreAudio, setMoreAudio] = useState(false);
  const [moreSubs, setMoreSubs] = useState(false);
  const [allTracks, setAllTracks] = useState(false);
  const [subFiles, setSubFiles] = useState(false);
  useEffect(() => {
    if (panel !== 'tracks') return;
    setTracksView('main');
    setMoreAudio(false);
    setMoreSubs(false);
    setAllTracks(false);
    setSubFiles(false);
  }, [panel]);

  // What is really playing (the engine's active track when it can tell), never just the label we set.
  const playingAudio = playingTrack(tracks);
  // Standard: only the film's real soundtracks; Advanced also lists commentary / extras, labelled.
  /** One choice per audio language: Greek and English first, then the one playing, then A–Z. */
  const audioChoices = useMemo(() => {
    const groups = new Map<string, AudioTrack[]>();
    tracks.forEach((a, i) => {
      const key = a.language ? toIso1(a.language) : `#${i}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    });
    const choices = [...groups].map(([lang, list]) => {
      const regular = list.filter((x) => isRegularAudio(x, wantDescription));
      const playable = regular.filter((x) => x.supported !== false);
      const best = playable.length ? chooseAudioTrack(playable, { preferred: lang, appLocale: tr.locale, wantDescription }).track! : list[0];
      return {
        lang,
        track: best,
        playing: !!playingAudio && list.includes(playingAudio),
        unplayable: playable.length === 0 && regular.length > 0,
        onlyExtras: regular.length === 0,
        label: lang.startsWith('#') ? t('player.audioTrackN', { n: tracks.indexOf(list[0]) + 1 }) : languageLabel(lang, tr),
      };
    });
    return choices.filter((c) => !c.onlyExtras || c.playing).sort((a, b) => languageRank(a, tr.locale) - languageRank(b, tr.locale) || a.label.localeCompare(b.label));
  }, [tracks, playingAudio, wantDescription, tr, t]);
  const audioOptions = tracks.filter((x) => (x.supported !== false || advanced) && (advanced || isRegularAudio(x, wantDescription) || x === playingAudio));

  const playing = state.status === 'playing' || state.status === 'buffering';
  const active = session.phase === 'active';

  // Native player (Android TV): video is drawn by a SurfaceView *behind* the WebView, so the
  // page must be transparent while a real (non-simulated) source is showing.
  const nativeVideo = active && !state.simulated && engine.capabilitiesFor('http')?.engineId === 'native';
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.nativeVideo = String(nativeVideo);
    return () => {
      html.dataset.nativeVideo = 'false';
    };
  }, [nativeVideo]);
  const { visible, poke } = useAutoHide(active && playing && panel === 'none');

  const togglePlay = useCallback(() => {
    if (playing) engine.pause();
    else engine.play();
    poke();
  }, [playing, engine, poke]);
  const seekBy = useCallback(
    (delta: number) => {
      engine.seek(engine.getState().position + delta);
      poke();
    },
    [engine, poke],
  );
  const playNext = useCallback(() => {
    if (!next) return;
    const st = engine.getState();
    libraryActions.recordProgress(meta, video, st.duration, st.duration || 1, next);
    navigate(paths.player(meta.type, meta.id, next.id), { replace: true });
  }, [next, engine, meta, video]);

  const remaining = state.duration - state.position;
  const showUpNext = !!next && active && !upNextDismissed && state.duration > 0 && remaining <= UP_NEXT_SECONDS;
  useEffect(() => {
    if (state.status === 'ended' && next && prefs.autoplayNextEpisode && !upNextDismissed) playNext();
  }, [state.status, next, prefs.autoplayNextEpisode, upNextDismissed, playNext]);

  // Player keys: take precedence over spatial navigation while controls are hidden.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (panel !== 'none' || !active) return;
      const k = remoteKey(e);
      if (k === ' ' || k === 'MediaPlayPause') {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (k === 'MediaPlay') return void (engine.play(), poke());
      if (k === 'MediaPause') return void (engine.pause(), poke());
      if (k === 'MediaStop') return void (e.preventDefault(), goBack());
      if (k === 'MediaFastForward') return void (e.preventDefault(), seekBy(30));
      if (k === 'MediaRewind') return void (e.preventDefault(), seekBy(-30));
      if (!visible) {
        if (k === 'ArrowLeft' || k === 'ArrowRight') {
          e.preventDefault();
          seekBy(k === 'ArrowLeft' ? -SEEK_STEP : SEEK_STEP);
          return;
        }
        if (k.startsWith('Arrow') || k === 'Enter') {
          e.preventDefault();
          poke();
          requestAnimationFrame(() => focusManager.focusById('player:toggle') || focusManager.ensureFocus());
          return;
        }
      }
      poke();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [panel, active, visible, togglePlay, seekBy, engine, poke]);

  useBackHandler(() => {
    goBack();
    return true;
  });

  useEffect(() => {
    if (active) requestAnimationFrame(() => focusManager.focusById('player:toggle'));
  }, [active]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen?.().catch(() => undefined);
  };

  const failedIds = useMemo(() => new Set(session.attempts.filter((a) => a.outcome === 'failed').map((a) => a.candidateId)), [session.attempts]);
  const failedCount = failedIds.size;
  const ep = video?.season != null && video?.episode != null ? t('episode.short', { season: video.season, episode: video.episode }) : '';
  const fraction = state.duration > 0 ? state.position / state.duration : 0;
  const busy = session.phase === 'resolving' || session.phase === 'attempting' || recovering || (active && state.status === 'loading');
  const audioLangs = (current?.quality.languages ?? []).filter((l) => l !== 'multi');

  // One simple message for everyone; technical detail only in Advanced mode.
  const statusText = recovering ? t('player.reconnecting') : failedCount > 0 ? t('player.stillWorking') : t('player.preparing');

  return (
    <div ref={root} className={`player ${visible || !active ? 'is-chrome' : 'is-hidden'} ${state.simulated ? 'is-simulated' : ''}`} data-nav-scope="" data-nav-zone="player" onMouseMove={poke}>
      <div ref={surface} className="player__surface" />
      {state.simulated || !active ? (
        <div className="player__art" aria-hidden="true">
          {meta.background ? <img src={meta.background} alt="" referrerPolicy="no-referrer" className={playing ? 'is-moving' : ''} /> : null}
        </div>
      ) : null}

      {state.simulated && active ? (
        <div className="player__sim-banner" role="note">
          <Icon name="info" /> {t('player.simulated')}
        </div>
      ) : null}

      {!state.simulated && active && overlayCues ? (
        <SubtitleOverlay
          cues={overlayCues}
          offset={subOffset}
          position={state.position}
          playing={state.status === 'playing'}
          background={subPrefs.background}
          bottomFraction={subtitleStyle.bottomFraction}
          textFraction={subtitleStyle.textFraction}
        />
      ) : null}

      {state.simulated && active && subtitle ? (
        <div
          className={`player__cue ${subPrefs.background ? 'has-bg' : ''}`}
          data-testid="player-cue"
          style={{ ['--cue-bottom' as string]: `${subtitleStyle.bottomFraction * 100}%`, ['--cue-size' as string]: `${subtitleStyle.textFraction * 100}vh` }}
        >{t('player.simulatedCue', { language: languageLabel(subtitle.lang, tr), time: formatDuration(state.position) })}</div>
      ) : null}

      {busy ? (
        <div className="player__center" role="status" aria-live="polite">
          <Spinner kind="ring" size="5rem" label={statusText} />
          <p className="player__status player__status--large">{statusText}</p>
          {advanced && session.current ? (
            <p className="player__status">{t('player.trying', { n: session.attempts.length, source: session.current.candidate.label })}</p>
          ) : null}
          <Button icon="back" navId="player:busy-back" onClick={goBack}>
            {t('common.back')}
          </Button>
        </div>
      ) : null}
      {active && state.status === 'buffering' && !busy ? (
        <div className="player__center player__center--soft">
          <Spinner kind="ring" size="5rem" label={t('player.buffering')} />
        </div>
      ) : null}

      {session.phase === 'failed' ? (
        <div className="player__center player__failure">
          <ErrorState title={t('player.cannotPlay')} message={session.error?.message} />
          {advanced && session.addonErrors.length ? <p className="player__status">{session.addonErrors.map((e) => `${e.addonName}: ${e.message}`).join(' · ')}</p> : null}
          <div className="player__failure-actions" data-nav-row="failure">
            <Button variant="primary" icon="refresh" autoFocus navId="player:retry" onClick={() => void orchestrator.start({ type: meta.type, metaId: meta.id, videoId, expected, startPosition: startAt }).then((s) => s.phase === 'active' && engine.play())}>
              {t('common.tryAgain')}
            </Button>
            {advanced && session.candidates.length ? (
              <Button icon="sources" navId="player:fail-sources" onClick={() => setPanel('sources')}>
                {t('sources.button')}
              </Button>
            ) : null}
            <Button icon="back" navId="player:fail-back" onClick={goBack}>
              {t('common.back')}
            </Button>
          </div>
        </div>
      ) : null}

      {showUpNext && next ? (
        <div className="up-next" role="status">
          <span className="up-next__label">
            {t('player.upNext')} · {next.season != null && next.episode != null ? t('episode.short', { season: next.season, episode: next.episode }) : ''}
          </span>
          <span className="up-next__title">{next.title}</span>
          <div className="up-next__actions" data-nav-row="up-next">
            <Button variant="primary" icon="next" navId="player:upnext-play" onClick={playNext}>
              {prefs.autoplayNextEpisode ? t('player.playNowIn', { seconds: Math.max(0, Math.ceil(remaining)) }) : t('player.playNow')}
            </Button>
            <Button navId="player:upnext-dismiss" onClick={() => setUpNextDismissed(true)}>
              {t('common.dismiss')}
            </Button>
          </div>
        </div>
      ) : null}

      {active ? (
        <div className="player__chrome">
          <div className="player__top" data-nav-row="player-top">
            <Button icon="back" navId="player:back" onClick={goBack}>
              {t('common.back')}
            </Button>
            <div className="player__heading">
              <span className="player__title">{meta.name}</span>
              {video ? (
                <span className="player__subtitle">
                  {ep} · {video.title}
                </span>
              ) : null}
            </div>
            {advanced && current ? (
              <span className="player__source-chip">
                {current.label}
                {state.simulated ? ` · ${t('sources.simulated')}` : ''}
              </span>
            ) : null}
          </div>
          <div className="player__bottom">
            <div className="player__timeline">
              <span className="player__time">{formatDuration(state.position)}</span>
              <button
                type="button"
                className="seekbar"
                role="slider"
                aria-label={t('player.seek')}
                aria-valuemin={0}
                aria-valuemax={Math.round(state.duration)}
                aria-valuenow={Math.round(state.position)}
                aria-valuetext={t('player.seekValue', { position: formatDuration(state.position), duration: formatDuration(state.duration) })}
                data-caption={t('player.seekHint')}
                data-nav=""
                data-nav-id="player:seek"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    seekBy(e.key === 'ArrowLeft' ? -SEEK_STEP : SEEK_STEP);
                  }
                }}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  if (e.clientX > 0) engine.seek(((e.clientX - r.left) / r.width) * state.duration);
                  else togglePlay();
                }}
              >
                <span className="seekbar__buffered" style={{ width: `${state.duration ? (state.buffered / state.duration) * 100 : 0}%` }} />
                <span className="seekbar__fill" style={{ width: `${fraction * 100}%` }} />
                <span className="seekbar__thumb" style={{ left: `${fraction * 100}%` }} />
              </button>
              <span className="player__time">-{formatDuration(Math.max(0, state.duration - state.position))}</span>
            </div>
            <div className="player__controls" data-nav-row="player-controls">
              <Button iconOnly icon="replay10" label={t('player.back10')} navId="player:rew" onClick={() => seekBy(-SEEK_STEP)} />
              <Button iconOnly variant="primary" size="lg" icon={playing ? 'pause' : 'play'} label={playing ? t('player.pause') : t('action.play')} navId="player:toggle" onClick={togglePlay} />
              <Button iconOnly icon="forward10" label={t('player.forward10')} navId="player:fwd" onClick={() => seekBy(SEEK_STEP)} />
              <span className="player__spacer" />
              <Button icon="subtitles" navId="player:tracks" pressed={!!subtitle} onClick={() => setPanel('tracks')}>
                {t('player.subtitlesAudio')}
              </Button>
              {next ? (
                <Button icon="next" navId="player:next" onClick={playNext}>
                  {t('player.nextEpisode')}
                </Button>
              ) : null}
              <Button navId="player:more" onClick={() => setPanel('more')}>
                {t('action.more')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {panel === 'tracks' ? (
        <Modal title={t('player.subtitlesAudio')} wide onClose={() => (tracksView === 'settings' ? setTracksView('main') : setPanel('none'))}>
          {tracksView === 'main' ? (
            <>
              <div className="tracks-panel">
                {/* Audio: one row per language, full names; the right soundtrack of that language is chosen for you. */}
                <section className="track-section tracks-panel__col">
                  <h3 className="track-section__title">{t('player.audio')}</h3>
                  {advanced && canSwitchAudio ? (
                    <p className="track-section__note" data-testid="audio-status">
                      {t('player.audioStatus', {
                        preferred: preferredAudio ? languageLabel(preferredAudio, tr) : t('settings.language.original'),
                        playing: playingAudio?.language ? languageLabel(playingAudio.language, tr) : t('player.audioTrackN', { n: tracks.indexOf(playingAudio!) + 1 }),
                      })}
                      {manualAudio ? ` ${t('player.audioChosenHere')}` : audioDecision.reason === 'original' && playingAudio === audioDecision.track ? ` ${t('player.audioOriginalNote')}` : ''}
                    </p>
                  ) : null}
                  {canSwitchAudio ? (
                    <div className="option-list">
                      {(moreAudio ? audioChoices : audioChoices.slice(0, SHORT_LIST)).map((c) => (
                        <button
                          key={c.lang}
                          type="button"
                          className={`option option--big ${c.playing ? 'is-selected' : ''}`}
                          data-nav=""
                          data-nav-id={`audio-lang:${c.lang}`}
                          data-nav-autofocus={c.playing ? '' : undefined}
                          disabled={c.unplayable}
                          onClick={() => {
                            engine.setAudioTrack(c.track.id);
                            if (!c.lang.startsWith('#')) libraryActions.setAudioChoice(meta.id, c.lang);
                            setPanel('none');
                          }}
                        >
                          <span>
                            {c.label}
                            {c.unplayable ? <span className="option__hint"> · {t('player.audioNotOnDeviceShort')}</span> : null}
                          </span>
                          {c.playing ? <Icon name="check" /> : null}
                        </button>
                      ))}
                      {!moreAudio && audioChoices.length > SHORT_LIST ? (
                        <button type="button" className="option option--more" data-nav="" data-nav-id="audio-lang:more" onClick={() => setMoreAudio(true)}>
                          <span>{t('player.moreLanguages', { count: audioChoices.length - SHORT_LIST })}</span>
                          <Icon name="forward" />
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <p className="track-section__note">
                      {audioLangs.length ? t('player.audioDeclared', { languages: audioLangs.map((l) => languageLabel(l, tr)).join(', ') }) : t('player.audioUnknown')}
                    </p>
                  )}
                  {advanced && canSwitchAudio ? (
                    allTracks ? (
                      <div className="option-list option-list--detail">
                        <span className="track-section__label">{t('player.allAudioTracks')}</span>
                        {audioOptions.map((a) => {
                          const role = audioRoleOf(a);
                          const playingThis = a === playingAudio;
                          return (
                            <button
                              key={a.id}
                              type="button"
                              className={`option ${playingThis ? 'is-selected' : ''}`}
                              data-nav=""
                              data-nav-id={`audio:${a.id}`}
                              disabled={a.supported === false}
                              onClick={() => {
                                engine.setAudioTrack(a.id);
                                const lang = a.language ? toIso1(a.language) : null;
                                libraryActions.setAudioChoice(meta.id, lang && (role === 'commentary' || role === 'description') ? `${lang}:${role}` : lang);
                                setPanel('none');
                              }}
                            >
                              <span>
                                {a.language ? languageLabel(a.language, tr) : t('player.audioTrackN', { n: tracks.indexOf(a) + 1 })}
                                {role === 'commentary' ? <span className="option__hint"> · {t('player.audioCommentary')}</span> : role === 'description' ? <span className="option__hint"> · {t('player.audioDescription')}</span> : null}
                                {a.label && role !== 'commentary' && role !== 'description' ? <span className="option__hint"> · {a.label}</span> : null}
                                {a.supported === false ? <span className="option__hint"> · {t('player.audioNotOnDevice', { format: audioCodecName(a.codec) ?? t('player.audioThisFormat') })}</span> : null}
                              </span>
                              {playingThis ? <Icon name="check" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <button type="button" className="link-button" data-nav="" data-nav-id="audio:all" onClick={() => setAllTracks(true)}>
                        {t('player.allAudioTracks')}
                      </button>
                    )
                  ) : null}
                </section>

                {/* Subtitles: off, or a language — LUMIO finds the file that fits this video. */}
                <section className="track-section tracks-panel__col">
                  <h3 className="track-section__title">{t('player.subtitles')}</h3>
                  <div className="option-list">
                    <button
                      type="button"
                      className={`option option--big ${!subtitle ? 'is-selected' : ''}`}
                      data-nav=""
                      data-nav-id="subs-lang:off"
                      data-nav-autofocus={!canSwitchAudio && !subtitle ? '' : undefined}
                      onClick={() => {
                        setSubtitle(null);
                        if (subPrefs.language !== 'off') subPickedByHand.current = true;
                        setPreference('subtitles', { language: 'off' });
                        setPanel('none');
                      }}
                    >
                      <span>{t('player.subtitlesOff')}</span>
                      {!subtitle ? <Icon name="check" /> : null}
                    </button>
                    {(moreSubs ? subtitleChoices : subtitleChoices.slice(0, SHORT_LIST - 1)).map((c) => (
                      <button
                        key={c.lang}
                        type="button"
                        className={`option option--big ${c.lang === subtitleLang ? 'is-selected' : ''}`}
                        data-nav=""
                        data-nav-id={`subs-lang:${c.lang}`}
                        onClick={() => pickSubtitleLanguage(c.lang)}
                      >
                        <span>{c.label}</span>
                        {c.lang === subtitleLang ? <Icon name="check" /> : null}
                      </button>
                    ))}
                    {!moreSubs && subtitleChoices.length > SHORT_LIST - 1 ? (
                      <button type="button" className="option option--more" data-nav="" data-nav-id="subs-lang:more" onClick={() => setMoreSubs(true)}>
                        <span>{t('player.moreLanguages', { count: subtitleChoices.length - (SHORT_LIST - 1) })}</span>
                        <Icon name="forward" />
                      </button>
                    ) : null}
                    {addonSubs.isLoading ? <Spinner label={t('common.loading')} /> : null}
                    {!addonSubs.isLoading && subtitles.length === 0 ? <p className="option-list__empty">{t('player.noSubtitles')}</p> : null}
                  </div>
                  {subtitle && !state.simulated ? (
                    <div className="track-section__actions">
                      {loadedCues?.corrected && loadedCues.url === subtitle.url ? <p className="track-section__note">{t('player.subtitlesTimingFixed')}</p> : null}
                      <Button
                        icon="refresh"
                        navId="player:subs-other"
                        disabled={subSearching}
                        onClick={() => {
                          triedSubs.current.add(subtitle.url);
                          if (current?.id) libraryActions.rejectSubtitle(videoId, current.id, shortHash(subtitle.url));
                          setSubOffset(0);
                          void discover(toIso1(subtitle.lang), 'retry');
                        }}
                      >
                        {subSearching ? t('player.subtitlesSearching') : t('player.subtitlesTryOther')}
                      </Button>
                      {advanced && overlayCues ? (
                        <div className="track-section__offset" role="group" aria-label={t('player.subtitlesOffset')}>
                          <span className="track-section__label">{t('player.subtitlesOffset')}</span>
                          <Button navId="player:subs-earlier" onClick={() => setSubOffset((o) => Math.round((o - 0.5) * 10) / 10)}>{t('player.subtitlesEarlier')}</Button>
                          <span className="track-section__value">{t('player.subtitlesOffsetValue', { seconds: (subOffset > 0 ? '+' : '') + subOffset.toFixed(1) })}</span>
                          <Button navId="player:subs-later" onClick={() => setSubOffset((o) => Math.round((o + 0.5) * 10) / 10)}>{t('player.subtitlesLater')}</Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {advanced && subtitleOptions.length ? (
                    subFiles ? (
                      <div className="option-list option-list--detail">
                        <span className="track-section__label">{t('player.subtitleFiles')}</span>
                        {subtitleOptions
                          .filter(({ sub }) => !subtitleLang || toIso1(sub.lang) === subtitleLang)
                          .map(({ sub: s, label, source }) => (
                            <button
                              key={s.id + s.addonId + s.url}
                              type="button"
                              className={`option ${subtitle?.url === s.url ? 'is-selected' : ''}`}
                              data-nav=""
                              onClick={() => {
                                setSubtitle(s);
                                setSubOffset(0);
                                setPanel('none');
                              }}
                            >
                              <span>
                                {label}
                                <span className="option__hint"> · {source}</span>
                              </span>
                              {subtitle?.url === s.url ? <Icon name="check" /> : null}
                            </button>
                          ))}
                      </div>
                    ) : (
                      <button type="button" className="link-button" data-nav="" data-nav-id="subs:files" onClick={() => setSubFiles(true)}>
                        {t('player.subtitleFiles')}
                      </button>
                    )
                  ) : null}
                </section>
              </div>
              <div className="tracks-panel__footer">
                <Button icon="settings" navId="player:subs-look" onClick={() => setTracksView('settings')}>
                  {t('player.settingsTitle')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="tracks-panel__back">
                <Button icon="back" navId="player:settings-back" autoFocus onClick={() => setTracksView('main')}>
                  {t('common.back')}
                </Button>
              </div>
              <PlaybackSettings styleApplied={styleApplied || state.simulated} />
            </>
          )}
        </Modal>
      ) : null}

      {panel === 'more' ? (
        <Modal title={t('action.more')} onClose={() => setPanel('none')}>
          <div className="modal__actions" data-nav-row="player-more">
            <Button icon="restart" autoFocus navId="player:start-over" onClick={() => navigate(paths.playerFresh(meta.type, meta.id, videoId), { replace: true })}>
              {t('action.startOver')}
            </Button>
            {advanced ? (
              <>
                <Button
                  icon={state.muted || state.volume === 0 ? 'volumeOff' : 'volume'}
                  navId="player:mute"
                  onClick={() => {
                    engine.setMuted(!state.muted);
                    setPanel('none');
                  }}
                >
                  {state.muted ? t('player.unmute') : t('player.mute')}
                </Button>
                <Button icon="sources" navId="player:sources" onClick={() => setPanel('sources')}>
                  {t('sources.button')}
                </Button>
              </>
            ) : null}
            <Button
              icon="fullscreen"
              navId="player:fullscreen"
              onClick={() => {
                setPanel('none');
                toggleFullscreen();
              }}
            >
              {t('player.fullscreen')}
            </Button>
          </div>
        </Modal>
      ) : null}
      {panel === 'sources' && advanced ? (
        <Modal title={t('sources.title')} wide onClose={() => setPanel('none')}>
          <SourcesList
            ranked={session.candidates}
            results={[]}
            activeId={active ? current?.id : undefined}
            failedIds={failedIds}
            onPick={(cid) => {
              setPanel('none');
              void orchestrator.playCandidate(cid, engine.getState().position).then((s) => s.phase === 'active' && engine.play());
            }}
          />
        </Modal>
      ) : null}
    </div>
  );
}

/**
 * The same preferences as Settings (one store), reachable without leaving the film. Every change
 * is saved and applied to the playing film at once.
 */
function PlaybackSettings({ styleApplied }: { styleApplied: boolean }) {
  const { t } = useT();
  const audio = preferencesStore.use((s) => s.audio.language);
  const subs = preferencesStore.use((s) => s.subtitles);
  const chips = <T extends string>(rowId: string, value: T, options: { value: T; label: string }[], onChange: (v: T) => void) => (
    <div className="chip-row" data-nav-row={rowId}>
      {options.map((o) => (
        <Chip key={o.value} selected={o.value === value} navId={`${rowId}:${o.value}`} onClick={() => onChange(o.value)}>
          {o.label}
        </Chip>
      ))}
    </div>
  );
  return (
    <section className="track-section track-section--settings">
      <h3 className="track-section__title">{t('player.settingsTitle')}</h3>
      <span className="track-section__label">{t('settings.language.audio')}</span>
      {chips<AudioPref>('live-audio', audio, [
        { value: 'en', label: t('lang.english') },
        { value: 'el', label: t('lang.greek') },
        { value: 'auto', label: t('settings.language.original') },
      ], (v) => setPreference('audio', { language: v }))}
      <span className="track-section__label">{t('settings.subtitles.size')}</span>
      {chips<SubtitleSize>('live-subsize', subs.size, [
        { value: 'small', label: t('settings.size.small') },
        { value: 'medium', label: t('settings.size.medium') },
        { value: 'large', label: t('settings.size.large') },
      ], (v) => setPreference('subtitles', { size: v }))}
      <span className="track-section__label">{t('settings.subtitles.position')}</span>
      {chips<SubtitlePosition>('live-subpos', subs.position, [
        { value: 'lower', label: t('settings.subtitles.position.lower') },
        { value: 'standard', label: t('settings.subtitles.position.standard') },
        { value: 'higher', label: t('settings.subtitles.position.higher') },
      ], (v) => setPreference('subtitles', { position: v }))}
      {chips<'on' | 'off'>('live-subbg', subs.background ? 'on' : 'off', [
        { value: 'on', label: t('settings.subtitles.backgroundOn') },
        { value: 'off', label: t('settings.subtitles.backgroundOff') },
      ], (v) => setPreference('subtitles', { background: v === 'on' }))}
      {!styleApplied ? <p className="track-section__note">{t('player.styleNeedsUpdate')}</p> : null}
    </section>
  );
}
