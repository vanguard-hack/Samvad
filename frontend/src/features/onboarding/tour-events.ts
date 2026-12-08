/** The first-run tour listens for this; the account menu fires it to replay the tour. */
export const REPLAY_TOUR_EVENT = "samvad:replay-tour"

/** Opens the tour again from anywhere. */
export function replayTour() {
  window.dispatchEvent(new Event(REPLAY_TOUR_EVENT))
}
