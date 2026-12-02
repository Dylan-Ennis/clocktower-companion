import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { StHome } from './StHome';

export default function StorytellerHome() {
  return (
    <Screen>
      <Suspense fallback={null}>
        <StHome />
      </Suspense>
    </Screen>
  );
}
