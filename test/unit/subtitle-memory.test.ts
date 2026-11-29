import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { libraryActions, libraryStore } from '../../src/stores/library';

describe('subtitles are remembered per video and source (resume keeps them in time)', () => {
  it('keeps the file and its timing correction; a rejected file is not kept', () => {
    libraryStore.setState({ subtitleMemory: {} });
    libraryActions.rememberSubtitle('tt1', 'http:a', 'h1', 0);
    libraryActions.rememberSubtitle('tt1', 'http:a', 'h1', -1.5);
    assert.deepEqual(libraryStore.getState().subtitleMemory.tt1.good, { h: 'h1', offset: -1.5 });
    libraryActions.rejectSubtitle('tt1', 'http:a', 'h1');
    const m = libraryStore.getState().subtitleMemory.tt1;
    assert.equal(m.good, undefined);
    assert.deepEqual(m.bad, ['h1']);
    libraryActions.rememberSubtitle('tt1', 'http:a', 'h2', 0);
    assert.deepEqual(libraryStore.getState().subtitleMemory.tt1.bad, ['h1'], 'rejections stay for the same source');
  });

  it('another source starts a new memory (timing belongs to the release)', () => {
    libraryActions.rememberSubtitle('tt1', 'http:b', 'h3', 0.5);
    const m = libraryStore.getState().subtitleMemory.tt1;
    assert.deepEqual([m.cand, m.good, m.bad], ['http:b', { h: 'h3', offset: 0.5 }, []]);
  });
});
