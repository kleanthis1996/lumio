import { useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button } from '../../components/buttons/Button';
import { EmptyState } from '../../components/feedback/Feedback';
import { useT } from '../../i18n';
import { addonStore } from '../../stores/addons';
import { experienceStore, selectIsAdvanced, selectIsExpert } from '../../stores/experience';
import { failureSnapshot, getPlayback, playerStore } from '../../stores/playback';
import { recentLogs } from '../../utils/logger';
import { catalogLimiter, nativeFrameStats, perfStore } from '../../stores/performance';
import { resourceCache } from '../../services/resource';
import { reasonText } from '../playback/SourcesPanel';

/**
 * Advanced: last playback session, buffering statistics, player status, addon health.
 * Expert: candidate score breakdowns, technical stream metadata and redacted logs.
 * Nothing here shows URLs with secrets, tokens or passwords (logger redacts at write time).
 */
export function DiagnosticsScreen() {
  const tr = useT();
  const { t } = tr;
  const advanced = experienceStore.use(selectIsAdvanced);
  const expert = experienceStore.use(selectIsExpert);
  const session = playerStore.use((s) => s.session);
  const engine = playerStore.use((s) => s.engine);
  const addons = addonStore.use((s) => s.installed);
  const [, refresh] = useState(0);
  const perf = perfStore.use((s) => s);

  if (!advanced) {
    return (
      <Screen title={t('settings.diagnostics.title')} back>
        <EmptyState icon="settings" title={t('addons.lockedTitle')} message={t('addons.lockedMessage')} action={<Button variant="primary" autoFocus onClick={() => navigate(paths.settings('experience'))}>{t('settings.experience.title')}</Button>} />
      </Screen>
    );
  }

  const caps = getPlayback().engine.capabilities;
  const history = Object.entries(failureSnapshot());
  const stats = session.stats;
  const rows: [string, string][] = [
    [t('diag.phase'), session.phase],
    [t('diag.engineStatus'), `${engine.status}${engine.simulated ? ` (${t('sources.simulated')})` : ''}`],
    [t('diag.source'), session.current?.candidate.label ?? '—'],
    [t('diag.addon'), session.current?.candidate.addonName ?? '—'],
    [t('diag.startup'), stats.startupMs !== undefined ? `${stats.startupMs} ms` : '—'],
    [t('diag.bufferingEvents'), String(stats.bufferingEvents)],
    [t('diag.bufferingTime'), `${(stats.bufferingMs / 1000).toFixed(1)} s`],
    [t('diag.recoveries'), String(stats.recoveries)],
    [t('diag.error'), session.error ? `${session.error.kind}: ${session.error.message}` : '—'],
    [t('diag.player'), `${caps.displayName} · ${caps.sourceKinds.join(', ')}`],
  ];

  const sig = perf.signals;
  const req = catalogLimiter.stats;
  const nativeFrames = nativeFrameStats();
  const perfRows: [string, string][] = [
    [t('diag.tier'), `${t(`perf.tier.${perf.tier}`)}${perf.tier !== perf.detected.tier ? ` (${t(`perf.tier.${perf.detected.tier}`)} → ${t(`perf.mode.${perf.mode}`)})` : ''}`],
    [t('diag.tierReasons'), `${perf.detected.reasons.join(', ')} · ${sig.source}`],
    [t('diag.memory'), sig.memoryGb !== undefined ? `${sig.memoryGb} GB${sig.memoryClassMb ? ` · app ${sig.memoryClassMb} MB` : ''}${sig.lowRamDevice ? ' · low-RAM' : ''}` : '—'],
    [t('diag.cores'), sig.cores !== undefined ? String(sig.cores) : '—'],
    [t('diag.refresh'), sig.refreshHz ? `${sig.refreshHz} Hz` : '—'],
    [t('diag.firstUsable'), perf.firstUsableMs !== null ? `${perf.firstUsableMs} ms` : '—'],
    [t('diag.longTasks'), String(perf.longTasks)],
    [t('diag.smoothness'), `${perf.jank.janky} / ${perf.jank.bursts}${perf.jank.worstMs ? ` · max ${perf.jank.worstMs} ms` : ''}`],
    [t('diag.memoryEvents'), String(perf.memoryEvents)],
    [t('diag.nativeFrames'), nativeFrames ? `${nativeFrames.janky} / ${nativeFrames.frames}` : '—'],
    [t('diag.requests'), `${req.running} / ${req.queued} / ${req.concurrency}`],
    [t('diag.cache'), String(resourceCache.size)],
  ];

  return (
    <Screen
      title={t('settings.diagnostics.title')}
      back
      actions={
        <Button icon="refresh" navId="diag:refresh" autoFocus onClick={() => refresh((n) => n + 1)}>
          {t('common.refresh')}
        </Button>
      }
    >
      <div className="diag">
        <section className="diag__card">
          <h2 className="diag__title">{t('diag.lastSession')}</h2>
          <dl className="diag__grid">
            {rows.map(([k, v]) => (
              <div key={k} className="diag__row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="diag__card">
          <h2 className="diag__title">{t('diag.performance')}</h2>
          <dl className="diag__grid">
            {perfRows.map(([k, v]) => (
              <div key={k} className="diag__row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="diag__card">
          <h2 className="diag__title">{t('diag.attempts')}</h2>
          {session.attempts.length === 0 ? (
            <p className="setting-static">{t('diag.noAttempts')}</p>
          ) : (
            <ol className="diag__list">
              {session.attempts.map((a, i) => (
                <li key={`${a.candidateId}-${i}`}>
                  <strong>{a.label}</strong> — {t(`diag.outcome.${a.outcome}` as 'diag.outcome.success')}
                  {a.error ? ` (${a.error.kind}${expert ? `: ${a.error.message}` : ''})` : ''}
                  {a.endedAt ? ` · ${a.endedAt - a.startedAt} ms` : ''}
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="diag__card">
          <h2 className="diag__title">{t('diag.addons')}</h2>
          <ul className="diag__list">
            {addons.map((a) => (
              <li key={a.transportUrl}>
                <strong>{a.manifest.name}</strong> — {a.enabled ? t('addons.enabled') : t('addons.disabled')} · {a.status}
                {a.lastError ? ` · ${a.lastError}` : ''}
              </li>
            ))}
          </ul>
          <p className="setting-static">{t('diag.failureHistory', { count: history.length })}</p>
        </section>

        {expert ? (
          <>
            <section className="diag__card diag__card--wide">
              <h2 className="diag__title">{t('diag.candidates')}</h2>
              {session.candidates.length === 0 ? (
                <p className="setting-static">{t('diag.noAttempts')}</p>
              ) : (
                <ol className="diag__list diag__list--mono">
                  {session.candidates.map((r) => (
                    <li key={r.candidate.id}>
                      <strong>{r.candidate.label}</strong> [{r.candidate.source.kind}] score {r.score} ={' '}
                      {Object.entries(r.breakdown)
                        .map(([k, v]) => `${k} ${v}`)
                        .join(', ')}
                      {' · '}
                      {JSON.stringify({ ...r.candidate.quality, notWebReady: r.candidate.notWebReady, bingeGroup: r.candidate.bingeGroup ?? null })}
                      {r.eligibility.reasons.length ? ` · ${r.eligibility.reasons.map((x) => reasonText(x, tr)).join('; ')}` : ''}
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section className="diag__card diag__card--wide">
              <h2 className="diag__title">{t('diag.logs')}</h2>
              <p className="footnote">{t('diag.logsNote')}</p>
              <ol className="diag__list diag__list--mono">
                {[...recentLogs()]
                  .slice(-60)
                  .reverse()
                  .map((l, i) => (
                    <li key={i}>
                      {new Date(l.at).toLocaleTimeString()} [{l.level}] {l.scope}: {l.message} {l.data !== undefined ? JSON.stringify(l.data) : ''}
                    </li>
                  ))}
              </ol>
            </section>
          </>
        ) : null}
      </div>
    </Screen>
  );
}
