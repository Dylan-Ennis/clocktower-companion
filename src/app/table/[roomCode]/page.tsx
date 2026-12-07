import { Suspense } from 'react';
import { TableScreen } from './TableScreen';

export default function TableForRoom() {
  return (
    <Suspense fallback={null}>
      <TableScreen />
    </Suspense>
  );
}
