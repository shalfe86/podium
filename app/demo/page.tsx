import { Podium } from '@/components/podium';

const views = ['live', 'lineup', 'standings', 'history', 'settings'] as const;
type DemoView = (typeof views)[number];

export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const requested = (await searchParams).view as DemoView | undefined;
  const view = requested && views.includes(requested) ? requested : 'live';
  return <Podium view={view} />;
}
