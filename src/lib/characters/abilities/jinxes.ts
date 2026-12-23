// Interactions between bundled characters, based on the publisher's toolmaker data.
// https://release.botc.app/resources/data/jinxes.json
export const mixedScriptJinxes = [
  { roles: ['mastermind', 'vigormortis'], note: 'When the Vigormortis dies, an active Mastermind keeps their ability.' },
  { roles: ['chambermaid', 'mathematician'], note: 'Count the Mathematician in the Chambermaid’s result if the Mathematician will wake later that night.' },
  { roles: ['drunk', 'mathematician'], note: 'Count the Drunk for the Mathematician when their believed ability fails or gives false information.' },
  { roles: ['lunatic', 'mathematician'], note: 'Count the Lunatic for the Mathematician if their attack and the real Demon’s attack target different players.' },
  { roles: ['pithag', 'goon'], note: 'An Evil Goon created by the Pit-Hag stays Evil even when their own ability triggers.' },
  { roles: ['recluse', 'sage'], note: 'When giving the Sage information, the Recluse may register as the Demon.' },
  { roles: ['scarletwoman', 'fanggu'], note: 'If a Fang Gu jump would create a second Demon through the Scarlet Woman, keep her as the Scarlet Woman.' },
];

/** The Chambermaid can count the Mathematician before the Mathematician wakes. */
export function countsLaterWake(receiver: string | undefined, actingAs: string): boolean {
  return receiver === 'chambermaid' && actingAs === 'mathematician';
}
