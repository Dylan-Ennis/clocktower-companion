import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { JoinFlow } from './JoinFlow';

export default function JoinPage() {
  return (
    <Screen>
      <Suspense fallback={null}>
        <JoinFlow />
      </Suspense>
    </Screen>
  );
}
