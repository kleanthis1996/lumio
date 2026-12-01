import { useEffect, useState, type RefObject } from 'react';
import { LumioLogo } from '../../brand/LumioLogo';
import { Spinner } from '../../components/feedback/Feedback';
import { useT } from '../../i18n';

/**
 * Home is shown only once what's on screen is really there: the featured picture, the first rows
 * and their pictures. Until then a LUMIO loader covers it, so nothing appears half-drawn.
 * Shown when LUMIO opens and after "Who's watching?"; later visits to Home are instant.
 */
let pending = true;
/** After "Who's watching?" the loader looks exactly like that screen's own, so nothing changes. */
let look: 'plain' | 'profiles' = 'plain';

/** Call before going to Home after choosing a profile. */
export function showHomeLoaderNext() {
  pending = true;
  look = 'profiles';
}

const CHECK_MS = 150;
/** Never keep the viewer waiting longer than this, whatever the network does. */
const MAX_WAIT_MS = 12_000;
/** The loader stays at least this long, so it never just flickers. */
const MIN_SHOW_MS = 500;

function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

/** Everything visible inside `root` is loaded: no placeholders, every picture decoded (or failed). */
export function homeLooksReady(root: HTMLElement): boolean {
  const hero = root.querySelector('.hero');
  if (!hero || hero.classList.contains('hero--loading')) return false;
  if ([...root.querySelectorAll('.skeleton, [aria-busy="true"]')].some(onScreen)) return false;
  return [...root.querySelectorAll('img')].filter(onScreen).every((img) => img.complete);
}

export function HomeLoader({ scope }: { scope: RefObject<HTMLElement | null> }) {
  const { t } = useT();
  const [phase, setPhase] = useState<'waiting' | 'leaving' | 'done'>(pending ? 'waiting' : 'done');
  const [style] = useState(look);

  useEffect(() => {
    if (phase !== 'waiting') return;
    const started = Date.now();
    let steady = 0;
    const tick = setInterval(() => {
      const root = scope.current;
      const ready = !!root && homeLooksReady(root);
      steady = ready ? steady + 1 : 0;
      const waited = Date.now() - started;
      if ((steady >= 2 && waited >= MIN_SHOW_MS) || waited >= MAX_WAIT_MS) {
        clearInterval(tick);
        pending = false;
        look = 'plain';
        setPhase('leaving');
      }
    }, CHECK_MS);
    // The remote does nothing until Home is ready (focus already waits on Play underneath).
    const block = (e: KeyboardEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('keydown', block, true);
    return () => {
      clearInterval(tick);
      window.removeEventListener('keydown', block, true);
    };
  }, [phase, scope]);

  useEffect(() => {
    if (phase !== 'leaving') return;
    const t = setTimeout(() => setPhase('done'), 250);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === 'done') return null;
  if (style === 'profiles') {
    return (
      <div className={`home-loader home-loader--profiles ${phase === 'leaving' ? 'is-leaving' : ''}`} aria-busy={phase === 'waiting'} data-testid="home-loader">
        <div className="profiles">
          <div className="profiles__planet" aria-hidden="true" />
          <div className="profiles__logo">
            <LumioLogo size="3rem" />
          </div>
          <Spinner kind="ring" size="5rem" label={t('common.loading')} />
        </div>
      </div>
    );
  }
  return (
    <div className={`home-loader ${phase === 'leaving' ? 'is-leaving' : ''}`} aria-busy={phase === 'waiting'} data-testid="home-loader">
      <Spinner label={t('common.loading')} size="5rem" />
    </div>
  );
}
