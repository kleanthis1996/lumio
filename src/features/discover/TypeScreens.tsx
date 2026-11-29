import { navigate, paths } from '../../app/router';
import { LandscapeCard } from '../../components/cards/Cards';
import { Row } from '../../components/carousels/Row';
import { libraryStore, progressFraction } from '../../stores/library';
import { DiscoverScreen } from './DiscoverScreen';
import { useT } from '../../i18n';

export function MoviesScreen() {
  const { t } = useT();
  return <DiscoverScreen fixedType="movie" title={t('nav.movies')} />;
}

function SeriesInProgress() {
  const { t } = useT();
  const entries = libraryStore.use((s) => s.continueWatching);
  const progress = libraryStore.use((s) => s.progress);
  const series = entries.filter((e) => e.type === 'series');
  if (series.length === 0) return null;
  return (
    <div className="rows rows--inline">
      <Row rowId="series-continue" title={t('home.row.continue')} shape="landscape" status="success">
        {series.map((c) => (
          <LandscapeCard
            key={c.metaId}
            navId={`series-continue:${c.metaId}`}
            title={c.name}
            subtitle={c.episodeTitle}
            season={c.season}
            episode={c.episode}
            image={c.thumbnail ?? c.background}
            progress={progressFraction(progress[c.videoId])}
            onSelect={() => navigate(paths.player(c.type, c.metaId, c.videoId))}
          />
        ))}
      </Row>
    </div>
  );
}

export function SeriesScreen() {
  const { t } = useT();
  return <DiscoverScreen fixedType="series" title={t('nav.series')} header={<SeriesInProgress />} />;
}
