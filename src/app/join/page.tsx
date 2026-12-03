import { Suspense } from 'react';
import { Screen } from '@/components/ui';
import { Sky } from '@/components/sky/Sky';
import { JoinFlow } from './JoinFlow';

export default function JoinPage() {
  return (
    <Screen>
      <Sky kind="night" />
      <Suspense fallback={null}>
        <JoinFlow />
      </Suspense>
    </Screen>
  );
}
