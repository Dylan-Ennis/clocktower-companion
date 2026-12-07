import { Screen } from '@/components/ui';
import { Sky } from '@/components/sky/Sky';
import { TableCodeForm } from './TableCodeForm';

export default function TablePage() {
  return (
    <Screen>
      <Sky kind="night" />
      <TableCodeForm />
    </Screen>
  );
}
