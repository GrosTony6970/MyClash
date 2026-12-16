'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { DEFAULT_FORMAT, FORMAT_CARDS, withCard } from '@myclash/types/tournament-format';
import { FormatDiagram } from '@/components/format-diagram/FormatDiagram';
import { FORMAT_CARD_WORDS } from '@/lib/format-card-words';
import { Section } from './parts';

/** The six format cards' drawings (S3): the diagram rule of DESIGN.md, rendered. */
export function FormatDiagramDemo() {
  const { t } = useI18n();
  return (
    <Section
      eyebrow={t('admin.designSystem.sections.diagramEyebrow')}
      title={t('admin.designSystem.sections.diagramTitle')}
    >
      <p className="mb-4 text-xs text-muted">{t('admin.designSystem.sections.diagramUsage')}</p>
      <div className="grid gap-4 md:grid-cols-3">
        {FORMAT_CARDS.map(({ id }) => (
          <div key={id} className="rounded-xl border border-border bg-surface p-4">
            <p className="mb-3 text-sm font-semibold text-foreground">
              {t(FORMAT_CARD_WORDS[id].title)}
            </p>
            <FormatDiagram format={withCard(DEFAULT_FORMAT, id)} />
          </div>
        ))}
      </div>
    </Section>
  );
}
