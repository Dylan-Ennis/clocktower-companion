import { exileSaveLabel } from './ExileBox';

it('says what saving the count will do', () => {
  expect([4, 5, 6].map(count => exileSaveLabel(count, 5))).toEqual(['Save: not exiled', 'Save: exiled', 'Save: exiled']);
});
