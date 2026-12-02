import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { StGame } from './StGame';

export default function StorytellerGame() {
  return (
    <Screen wide>
      <Suspense fallback={null}>
        <StGame />
      </Suspense>
    </Screen>
  );
}
