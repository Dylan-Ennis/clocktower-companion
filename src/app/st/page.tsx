import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { StHome } from './StHome';

export default function StorytellerHome() {
  return (
    <Screen className="lg:max-w-7xl lg:px-8">
      <Suspense fallback={null}>
        <StHome />
      </Suspense>
    </Screen>
  );
}
