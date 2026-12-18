/** One change people would notice, in plain words. id is the date plus a two-digit number for that day. */
export interface Update {
  id: string;
  title: string;
  text: string;
}

/** Newest first. Add a line here for each change people would notice; the what's-new panel shows the ones a visitor has not seen. */
export const UPDATES: readonly Update[] = [
  {
    id: '2026-12-17.02',
    title: 'Made for phones',
    text: 'On a phone the card comes first, with the main buttons in a bar at the bottom. Swipe a flipped card right for Got it or left for Review again.',
  },
  {
    id: '2026-12-17.01',
    title: 'KCNA study deck, read aloud',
    text: 'Study 90 cards for the Kubernetes and Cloud Native Associate (KCNA) exam, each answer checked against its source, and have any card read aloud.',
  },
];
