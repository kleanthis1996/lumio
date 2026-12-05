import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runSetup, setupStore, SETUP_VERSION, type SetupDeps, type SetupStep } from '../../src/services/setupRunner';

const deps = (provided: string[], sync: SetupDeps['sync'] = async () => ({})): SetupDeps => ({ sync, provided: () => new Set(provided), timeoutMs: 200 });
const states = (steps: SetupStep[]) => Object.fromEntries(steps.map((s) => [s.id, s.state]));

describe('"Preparing your LUMIO": real steps only', () => {
  it('everything available → every step done, setup version recorded', async () => {
    setupStore.setState({ completedVersion: 0, completedAt: 0 });
    const seen: SetupStep[][] = [];
    const r = await runSetup({ cloudSignedIn: true, subtitlesSaved: true }, (s) => seen.push(s), deps(['catalog', 'meta', 'stream', 'subtitles']));
    assert.equal(r.ok, true);
    assert.deepEqual(states(r.steps), { account: 'done', connect: 'done', catalog: 'done', streams: 'done', subtitles: 'done', finish: 'done' });
    assert.equal(setupStore.getState().completedVersion, SETUP_VERSION);
    assert.ok(seen.some((s) => s.find((x) => x.id === 'catalog')?.state === 'running'), 'the catalog step is shown running while it runs');
    assert.ok(seen.every((s) => s.find((x) => x.id === 'finish')!.state !== 'done' || s.find((x) => x.id === 'catalog')!.state === 'done'), 'never done before the essential step really succeeded');
  });

  it('no stream or subtitle service, no cloud → honest warnings, setup still completes', async () => {
    const r = await runSetup({ cloudSignedIn: undefined, subtitlesSaved: true }, undefined, deps(['catalog', 'meta']));
    assert.equal(r.ok, true);
    assert.deepEqual(states(r.steps), { account: 'done', connect: 'skipped', catalog: 'done', streams: 'warning', subtitles: 'warning', finish: 'done' });
    assert.equal(r.steps.find((s) => s.id === 'streams')!.detail, 'setup.detail.noStreams');
  });

  it('cloud sign-in failed → a warning, not a failure', async () => {
    const r = await runSetup({ cloudSignedIn: false, subtitlesSaved: true }, undefined, deps(['catalog', 'meta']));
    assert.equal(r.steps.find((s) => s.id === 'connect')!.state, 'warning');
    assert.equal(r.ok, true);
  });

  it('essential step fails (nothing to browse) → not ok, with a reason; a retry that works succeeds', async () => {
    let r = await runSetup({ cloudSignedIn: true, subtitlesSaved: true }, undefined, deps([], async () => Promise.reject(new Error('down'))));
    assert.equal(r.ok, false);
    assert.equal(r.steps.find((s) => s.id === 'catalog')!.state, 'failed');
    assert.equal(r.steps.find((s) => s.id === 'finish')!.state, 'failed');
    r = await runSetup({ cloudSignedIn: true, subtitlesSaved: true }, undefined, deps(['catalog', 'meta']));
    assert.equal(r.ok, true);
  });

  it('a service that never answers cannot trap the user: the step times out', async () => {
    const started = Date.now();
    const r = await runSetup({ cloudSignedIn: true, subtitlesSaved: true }, undefined, deps([], () => new Promise(() => undefined)));
    assert.ok(Date.now() - started < 2000);
    assert.equal(r.ok, false);
    assert.equal(r.steps.find((s) => s.id === 'catalog')!.detail, 'setup.detail.slow');
  });
});
