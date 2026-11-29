import { useEffect, useRef, useState } from 'react';
import { cueAt, type Cue } from '../../playback/subtitles/cues';

/**
 * LUMIO's own subtitle renderer: draws the current line over the video from parsed cues.
 * Changing or correcting subtitles only swaps the cues here, so the player is never reloaded.
 * The engine reports the position a few times a second; between reports the time runs on
 * locally while playing, so lines appear on time.
 */
export function SubtitleOverlay({
  cues,
  offset,
  position,
  playing,
  background,
  bottomFraction,
  textFraction,
}: {
  cues: Cue[];
  offset: number;
  position: number;
  playing: boolean;
  background: boolean;
  bottomFraction: number;
  textFraction: number;
}) {
  const [text, setText] = useState<string | null>(null);
  // The clock restarts only when the engine reports a new position (or play/pause), not on every
  // re-render — otherwise unrelated updates would hold the subtitles back.
  const clock = useRef({ position, at: performance.now(), playing });
  if (clock.current.position !== position || clock.current.playing !== playing) clock.current = { position, at: performance.now(), playing };

  useEffect(() => {
    const tick = () => {
      const c = clock.current;
      const now = c.playing ? c.position + Math.min(2, (performance.now() - c.at) / 1000) : c.position;
      const next = cueAt(cues, now - offset);
      setText((prev) => (prev === next ? prev : next));
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [cues, offset]);

  if (!text) return null;
  return (
    <div
      className={`player__cue player__cue--text ${background ? 'has-bg' : ''}`}
      data-testid="player-subtitle"
      aria-live="off"
      style={{ ['--cue-bottom' as string]: `${bottomFraction * 100}%`, ['--cue-size' as string]: `${textFraction * 100}vh` }}
    >
      {text}
    </div>
  );
}
