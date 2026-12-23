import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { StGame } from './StGame';

export default function StorytellerGame() {
  return (
    <Screen wide className="lg:max-w-[100rem] lg:px-8">
      <Suspense fallback={null}>
        <StGame />
      </Suspense>
    </Screen>
  );
}
