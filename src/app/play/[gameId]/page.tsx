import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { PlayerPhone } from './PlayerPhone';

export default function PlayPage() {
  return (
    <Screen>
      <Suspense fallback={null}>
        <PlayerPhone />
      </Suspense>
    </Screen>
  );
}
