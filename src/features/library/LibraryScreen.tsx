import { useMemo, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { EmptyState } from '../../components/feedback/Feedback';
import { libraryActions, libraryStore } from '../../stores/library';
import { toast } from '../../stores/ui';
import { ContinueWatchingRow } from '../home/HomeScreen';
import { useT, type MessageKey } from '../../i18n';

type Tab = 'all' | 'movie' | 'series' | 'continue';
const TABS: { key: Tab; label: MessageKey }[] = [
  { key: 'all', label: 'common.all' },
  { key: 'movie', label: 'nav.movies' },
  { key: 'series', label: 'nav.series' },
  { key: 'continue', label: 'home.row.continue' },
];

export function LibraryScreen({ initialTab }: { initialTab?: string }) {
  const { t } = useT();
  const list = libraryStore.use((s) => s.list);
  const cont = libraryStore.use((s) => s.continueWatching);
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.key === initialTab) ? (initialTab as Tab) : 'all');
  const [editing, setEditing] = useState(false);
  const items = useMemo(() => (tab === 'all' || tab === 'continue' ? list : list.filter((i) => i.type === tab)), [list, tab]);

  return (
    <Screen
      title={t('nav.myList')}
      actions={
        (tab === 'continue' ? cont.length : items.length) > 0 ? (
          <Button icon={editing ? 'check' : 'trash'} navId="library:edit" pressed={editing} onClick={() => setEditing((e) => !e)}>
            {editing ? t('common.done') : t('library.edit')}
          </Button>
        ) : null
      }
    >
      <div className="filter-row">
        <div className="filter-row__chips" data-nav-row="library-tabs">
          {TABS.map((tab_) => (
            <Chip key={tab_.key} selected={tab === tab_.key} navId={`library-tab:${tab_.key}`} onClick={() => setTab(tab_.key)}>
              {t(tab_.label)}
              <span className="chip__count">{tab_.key === 'continue' ? cont.length : tab_.key === 'all' ? list.length : list.filter((i) => i.type === tab_.key).length}</span>
            </Chip>
          ))}
        </div>
      </div>
      {editing ? <p className="notice">{t('library.editHint')}</p> : null}

      {tab === 'continue' ? (
        cont.length === 0 ? (
          <EmptyState icon="play" title={t('library.noProgress')} message={t('library.noProgressHint')} />
        ) : (
          <div className="rows">
            <ContinueWatchingRow editable={editing} />
          </div>
        )
      ) : items.length === 0 ? (
        <EmptyState
          icon="library"
          title={list.length === 0 ? t('library.empty') : t('library.emptyCategory')}
          message={t('library.emptyHint')}
          action={
            <Button variant="primary" icon="discover" onClick={() => navigate(paths.discover())}>
              {t('library.discover')}
            </Button>
          }
        />
      ) : (
        <div className="poster-grid">
          {items.map((i) => (
            <PosterCard
              key={i.id}
              meta={i}
              navId={`library:${i.id}`}
              removable={editing}
              onSelect={() => {
                if (editing) {
                  libraryActions.remove(i.id);
                  toast(t('list.removed', { title: i.name }));
                } else navigate(paths.details(i.type, i.id));
              }}
            />
          ))}
        </div>
      )}
      <p className="footnote">{t('library.savedOnDevice')}</p>
    </Screen>
  );
}
