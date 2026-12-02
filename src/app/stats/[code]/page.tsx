import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { StatsPage } from './StatsPage';

export default function GroupStats() {
  return (
    <Screen wide>
      <Suspense fallback={null}>
        <StatsPage />
      </Suspense>
    </Screen>
  );
}
