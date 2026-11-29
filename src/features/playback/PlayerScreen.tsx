import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { goBack, navigate, paths } from '../../app/router';
import { Button } from '../../components/buttons/Button';
import { ErrorState, Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/overlays/Modal';
import { useBackHandler } from '../../hooks/useNav';
import { useActiveAddons, useMeta } from '../../hooks/useCatalog';
import { languageLabel, useT } from '../../i18n';
import { fetchSubtitles } from '../../integrations/stremio/subtitles/subtitles';
import type { MetaDetail, Subtitle, Video } from '../../integrations/stremio/types';
import { focusManager } from '../../navigation/focusManager';
import { pickAudioTrack, pickSubtitle, preferredAudioLanguage, subtitleMenu, toIso1, wantedSubtitleLanguage } from '../../playback/tracks';
import { useResource } from '../../services/resource';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { libraryActions, libraryStore } from '../../stores/library';
import { getPlayback, playerStore, setNowPlaying } from '../../stores/playback';
import { preferencesStore, setPreference } from '../../stores/preferences';
import { toast } from '../../stores/ui';
import { formatDuration } from '../../utils/format';
import { nextEpisode, resolvePlayTarget } from '../details/playTarget';
import { SourcesList } from './SourcesPanel';

const SEEK_STEP = 10;
const HIDE_AFTER_MS = 5000;
const UP_NEXT_SECONDS = 20;
const bingeGroups = new Map<string, string>();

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

export function PlayerScreen({ type, id, videoId, source }: { type: string; id: string; videoId: string; source?: string }) {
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
  return <Player key={`${id}|${videoId}|${source ?? ''}`} meta={meta.data} requestedVideoId={videoId} forcedSource={source} />;
}

function Player({ meta, requestedVideoId, forcedSource }: { meta: MetaDetail; requestedVideoId: string; forcedSource?: string }) {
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
  const [panel, setPanel] = useState<'none' | 'tracks' | 'sources'>('none');
  const [subtitle, setSubtitle] = useState<Subtitle | null>(null);
  const autoSubDone = useRef(false);
  const autoAudioDone = useRef<string | null>(null);
  const [upNextDismissed, setUpNextDismissed] = useState(false);

  const { video, startAt } = useMemo(() => {
    const lib = libraryStore.getState();
    const isSeries = meta.videos.length > 0 && meta.type !== 'movie';
    if (isSeries && requestedVideoId === meta.id) {
      const target = resolvePlayTarget(meta, lib.continueWatching.find((c) => c.metaId === meta.id), lib.progress, lib.watched);
      return { video: target.video, startAt: target.resumeAt };
    }
    const v: Video | null = isSeries ? meta.videos.find((x) => x.id === requestedVideoId) ?? null : null;
    const p = lib.progress[v?.id ?? meta.id];
    const resume = p && p.position > 30 && p.position / p.duration < 0.92 ? p.position : 0;
    return { video: v, startAt: resume };
  }, [meta, requestedVideoId]);
  const next = useMemo(() => nextEpisode(meta, video), [meta, video]);
  const videoId = video?.id ?? meta.id;

  // Smart Play session lifecycle: start on mount, release everything on unmount.
  useEffect(() => {
    setNowPlaying({ meta, video, nextVideo: next });
    engine.attach(surface.current);
    void orchestrator
      .start({ type: meta.type, metaId: meta.id, videoId, startPosition: startAt, previousBingeGroup: bingeGroups.get(meta.id), forcedCandidateId: forcedSource })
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
  }, [engine, orchestrator, meta, video, next, videoId, startAt, forcedSource]);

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
  const addonSubs = useResource<Subtitle[]>(
    session.phase === 'active' ? `subs:${meta.type}|${videoId}|${addons.map((a) => a.manifest.id).join(',')}` : null,
    (signal) => fetchSubtitles(addons, meta.type, videoId, { videoHash: current?.videoHash, filename: current?.filename }, { signal }),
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
        preferred: wantedSubtitleLanguage(subPrefs.language === 'off' ? 'auto' : subPrefs.language, tr.locale, current?.quality.languages ?? []),
        appLocale: tr.locale,
        embeddedUrls,
        inVideo: t('player.subtitleInVideo'),
        languageName: (code) => languageLabel(code, tr),
      }),
    [subtitles, embeddedUrls, subPrefs.language, tr, t, current],
  );

  // Automatic subtitle choice from the preference — once per session, never silently another language.
  useEffect(() => {
    if (autoSubDone.current || session.phase !== 'active' || addonSubs.isLoading) return;
    autoSubDone.current = true;
    const wanted = wantedSubtitleLanguage(subPrefs.language, tr.locale, current?.quality.languages ?? []);
    const choice = pickSubtitle(subtitles, wanted);
    if (choice.status === 'matched') setSubtitle(choice.subtitle);
    else if (choice.status === 'unavailable') toast(t('player.subtitlesUnavailable', { language: languageLabel(choice.wanted ?? '', tr) }));
  }, [session.phase, addonSubs.isLoading, subtitles, subPrefs.language, tr, t, current]);

  useEffect(() => {
    if (state.simulated) return;
    engine.setSubtitleTrack(subtitle?.url ?? null, subtitle?.lang);
  }, [subtitle, engine, state.simulated]);

  // Audio tracks (native player only): apply the preferred language once per source.
  const tracks = state.audioTracks;
  const canSwitchAudio = tracks.length > 1 && engine.canSwitchAudio();
  useEffect(() => {
    const sourceId = session.current?.candidate.id ?? null;
    if (!canSwitchAudio || !sourceId || autoAudioDone.current === sourceId) return;
    autoAudioDone.current = sourceId;
    const wanted = preferredAudioLanguage(audioPref);
    const choice = pickAudioTrack(tracks, wanted);
    if (choice) engine.setAudioTrack(choice.id);
    else if (wanted && tracks.some((x) => x.language) && !tracks.some((x) => toIso1(x.language) === wanted)) {
      toast(t('player.audioUnavailable', { language: languageLabel(wanted, tr) }));
    }
  }, [canSwitchAudio, tracks, audioPref, engine, session.current, t, tr]);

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
      const k = e.key;
      if (k === ' ' || k === 'MediaPlayPause') {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (k === 'MediaPlay') return void (engine.play(), poke());
      if (k === 'MediaPause') return void (engine.pause(), poke());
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

      {state.simulated && active && subtitle ? (
        <div className={`player__cue player__cue--${subPrefs.size} ${subPrefs.background ? 'has-bg' : ''}`}>{t('player.simulatedCue', { language: languageLabel(subtitle.lang, tr), time: formatDuration(state.position) })}</div>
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
            <Button variant="primary" icon="refresh" autoFocus navId="player:retry" onClick={() => void orchestrator.start({ type: meta.type, metaId: meta.id, videoId, startPosition: startAt }).then((s) => s.phase === 'active' && engine.play())}>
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
              {advanced ? (
                <>
                  <Button iconOnly icon={state.muted || state.volume === 0 ? 'volumeOff' : 'volume'} label={state.muted ? t('player.unmute') : t('player.mute')} navId="player:mute" onClick={() => engine.setMuted(!state.muted)} />
                  <Button icon="sources" navId="player:sources" onClick={() => setPanel('sources')}>
                    {t('sources.button')}
                  </Button>
                </>
              ) : null}
              <Button iconOnly icon="fullscreen" label={t('player.fullscreen')} navId="player:fullscreen" onClick={toggleFullscreen} />
            </div>
          </div>
        </div>
      ) : null}

      {panel === 'tracks' ? (
        <Modal title={t('player.subtitlesAudio')} onClose={() => setPanel('none')}>
          <section className="track-section">
            <h3 className="track-section__title">{t('player.audio')}</h3>
            {canSwitchAudio ? (
              <div className="option-list">
                {tracks.map((a, i) => (
                  <button
                    key={a.id}
                    type="button"
                    className={`option ${a.selected ? 'is-selected' : ''}`}
                    data-nav=""
                    data-nav-id={`audio:${a.id}`}
                    onClick={() => {
                      engine.setAudioTrack(a.id);
                      const iso = toIso1(a.language);
                      if (iso === 'el' || iso === 'en') setPreference('audio', { language: iso });
                      setPanel('none');
                    }}
                  >
                    <span>
                      {a.language ? languageLabel(a.language, tr) : t('player.audioTrackN', { n: i + 1 })}
                      {a.label ? <span className="option__hint"> · {a.label}</span> : null}
                    </span>
                    {a.selected ? <Icon name="check" /> : null}
                  </button>
                ))}
              </div>
            ) : (
              <p className="track-section__note">
                {audioLangs.length ? t('player.audioDeclared', { languages: audioLangs.map((l) => languageLabel(l, tr)).join(', ') }) : t('player.audioUnknown')}
              </p>
            )}
          </section>
          <section className="track-section">
            <h3 className="track-section__title">{t('player.subtitles')}</h3>
            <div className="option-list">
              <button
                type="button"
                className={`option ${!subtitle ? 'is-selected' : ''}`}
                data-nav=""
                data-nav-autofocus={!subtitle ? '' : undefined}
                onClick={() => {
                  setSubtitle(null);
                  setPreference('subtitles', { language: 'off' });
                  setPanel('none');
                }}
              >
                {t('player.subtitlesOff')} {!subtitle ? <Icon name="check" /> : null}
              </button>
              {addonSubs.isLoading ? <Spinner label={t('common.loading')} /> : null}
              {!addonSubs.isLoading && subtitles.length === 0 ? <p className="option-list__empty">{t('player.noSubtitles')}</p> : null}
              {subtitleOptions.map(({ sub: s, label, source }) => (
                <button
                  key={s.id + s.addonId + s.url}
                  type="button"
                  className={`option ${subtitle?.url === s.url ? 'is-selected' : ''}`}
                  data-nav=""
                  data-nav-autofocus={subtitle?.url === s.url ? '' : undefined}
                  onClick={() => {
                    setSubtitle(s);
                    const iso = toIso1(s.lang);
                    if (iso === 'el' || iso === 'en') setPreference('subtitles', { language: iso });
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
          </section>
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
