import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRows, localRows, type LibraryRow, type ProgressRow } from '../../src/cloud/librarySync';
import { libraryActions, libraryStore } from '../../src/stores/library';
import { cloudStore, selectProfile, syncNow } from '../../src/stores/cloud';
import { preferencesStore, setPreference } from '../../src/stores/preferences';
import { CLOUD_CONFIG } from '../../src/config/cloud';

const P = 'p-1';
const empty = () => ({ list: [], progress: {}, watched: {}, continueWatching: [], listRemoved: {}, continueRemoved: {} });
const meta = (id: string) => ({ id, type: 'movie', name: `Film ${id}`, poster: 'https://img/p.jpg', genres: ['Drama'] }) as never;

describe('library ⇄ cloud rows (pure)', () => {
  it('only changes after the last sync go out; removals go out as removed rows', () => {
    const lib = {
      ...empty(),
      list: [{ id: 'tt1', type: 'movie', name: 'A', genres: [], addedAt: 2000 }, { id: 'tt0', type: 'movie', name: 'Old', genres: [], addedAt: 500 }],
      listRemoved: { tt9: 3000 },
      progress: { tt1: { position: 60, duration: 6000, updatedAt: 2500 } },
      watched: { 'tt5:1:2': 2600 },
    };
    const out = localRows(lib, P, 1000);
    assert.deepEqual(out.library.map((r) => [r.kind, r.meta_id, r.removed]), [['list', 'tt1', false], ['list', 'tt9', true]]);
    assert.deepEqual(out.progress.map((r) => [r.video_id, r.meta_id, r.watched]), [['tt1', 'tt1', false], ['tt5:1:2', 'tt5', true]]);
  });

  it('newer cloud rows win; older ones are ignored; a removal elsewhere removes it here', () => {
    const lib = { ...empty(), list: [{ id: 'tt1', type: 'movie', name: 'A', genres: [], addedAt: 5000 }, { id: 'tt2', type: 'movie', name: 'B', genres: [], addedAt: 1000 }] };
    const rows: LibraryRow[] = [
      { profile_id: P, kind: 'list', meta_id: 'tt1', type: '', name: '', extra: {}, removed: true, updated_at: new Date(4000).toISOString() }, // older: ignored
      { profile_id: P, kind: 'list', meta_id: 'tt2', type: '', name: '', extra: {}, removed: true, updated_at: new Date(2000).toISOString() }, // newer: removed here
      { profile_id: P, kind: 'continue', meta_id: 'tt3', type: 'series', name: 'C', extra: { videoId: 'tt3:1:4', season: 1, episode: 4 }, removed: false, updated_at: new Date(3000).toISOString() },
    ];
    const prog: ProgressRow[] = [{ profile_id: P, video_id: 'tt3:1:4', meta_id: 'tt3', position: 900, duration: 2700, watched: false, updated_at: new Date(3000).toISOString() }];
    const next = applyRows(lib, rows, prog);
    assert.deepEqual(next.list!.map((i) => i.id), ['tt1']);
    assert.equal(next.listRemoved!.tt2, 2000);
    assert.deepEqual(next.continueWatching!.map((c) => [c.metaId, c.videoId, c.episode]), [['tt3', 'tt3:1:4', 4]]);
    assert.equal(next.progress!['tt3:1:4'].position, 900);
  });
});

/* ------------------------------------------------------------------ a fake LUMIO cloud */

function fakeCloud() {
  const tables: { library_items: LibraryRow[]; progress: ProgressRow[]; preferences: { profile_id: string; data: unknown; updated_at: string }[] } = { library_items: [], progress: [], preferences: [] };
  const newest = <T extends { updated_at: string }>(list: T[], row: T, same: (a: T) => boolean) => {
    const i = list.findIndex(same);
    if (i < 0) list.push(row);
    else if (Date.parse(list[i].updated_at) < Date.parse(row.updated_at)) list[i] = row;
  };
  const f = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const body = JSON.parse(String(init.body));
      const fn = u.pathname.split('/').pop();
      if (fn === 'upsert_library') for (const r of body.items) newest(tables.library_items, r, (x) => x.profile_id === r.profile_id && x.kind === r.kind && x.meta_id === r.meta_id);
      if (fn === 'upsert_progress') for (const r of body.items) newest(tables.progress, r, (x) => x.profile_id === r.profile_id && x.video_id === r.video_id);
      if (fn === 'upsert_preferences') newest(tables.preferences, { profile_id: body.p_profile, data: body.p_data, updated_at: body.p_updated_at }, (x) => x.profile_id === body.p_profile);
      return json(1);
    }
    const table = u.pathname.split('/').pop() as keyof typeof tables;
    const pid = u.searchParams.get('profile_id')!.replace('eq.', '');
    const after = u.searchParams.get('updated_at');
    const t = after ? Date.parse(after.replace('gt.', '')) : -Infinity;
    return json((tables[table] as { profile_id: string; updated_at: string }[]).filter((r) => r.profile_id === pid && Date.parse(r.updated_at) > t));
  }) as unknown as typeof fetch;
  return { tables, fetch: f };
}

describe('sync of one profile against the cloud', () => {
  it('sends local changes, receives other devices’ changes, and keeps profiles apart', async () => {
    const cloud = fakeCloud();
    const realFetch = globalThis.fetch;
    globalThis.fetch = cloud.fetch;
    const savedUrl = CLOUD_CONFIG.url;
    try {
      assert.match(savedUrl, /supabase\.co$/, 'the cloud is configured in this build');
      libraryStore.setState({ ...empty(), audioChoice: {} });
      cloudStore.setState({ session: { access_token: 'a', refresh_token: 'r', expires_at: Date.now() / 1000 + 3600, user_id: 'u' }, profile: null, deviceId: 'd', lastSync: {}, prefsAt: 0 });

      // This TV: something in My List and a film half watched, then the viewer picks profile 1.
      libraryActions.add(meta('tt1'));
      libraryActions.recordProgress(meta('tt2'), null, 3000, 6000);
      setPreference('audio', { language: 'el' });
      await selectProfile({ id: 'p-1', name: 'Γιώργος' });
      assert.deepEqual(cloud.tables.library_items.map((r) => [r.kind, r.meta_id]).sort(), [['continue', 'tt2'], ['list', 'tt1']]);
      assert.equal(cloud.tables.progress[0].position, 3000);
      assert.equal((cloud.tables.preferences[0].data as { audio: { language: string } }).audio.language, 'el');

      // The phone (another device) removes tt1 from My List and finishes tt2 later.
      const later = new Date(Date.now() + 1000).toISOString();
      cloud.tables.library_items.push({ profile_id: 'p-1', kind: 'list', meta_id: 'tt1', type: '', name: '', extra: {}, removed: true, updated_at: later });
      cloud.tables.progress.push({ profile_id: 'p-1', video_id: 'tt2', meta_id: 'tt2', position: 0, duration: 6000, watched: true, updated_at: later });
      cloud.tables.library_items = cloud.tables.library_items.filter((r) => !(r.kind === 'list' && r.meta_id === 'tt1' && !r.removed));
      cloudStore.setState((s) => ({ lastSync: { ...s.lastSync, 'p-1': 0 } }));
      await syncNow();
      assert.equal(libraryActions.isSaved('tt1'), false, 'removed on the phone → removed here');
      assert.ok(libraryStore.getState().watched.tt2, 'finished on the phone → watched here');

      // Switching to the Kids profile shows none of profile 1's titles.
      await selectProfile({ id: 'p-kids', name: 'Kids' });
      assert.deepEqual([libraryStore.getState().list.length, libraryStore.getState().continueWatching.length, Object.keys(libraryStore.getState().progress).length], [0, 0, 0]);
      assert.ok(!cloud.tables.progress.some((r) => r.profile_id === 'p-kids'), 'nothing of profile 1 was copied to Kids');
    } finally {
      globalThis.fetch = realFetch;
      cloudStore.setState({ session: null, profile: null, lastSync: {}, prefsAt: 0 });
      preferencesStore.setState({ audio: { ...preferencesStore.getState().audio, language: 'en' } });
    }
  });
});
