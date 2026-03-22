/**
 * DayOrnament — intentionally a no-op.
 *
 * Achievement state (steps reached / workout done) is now expressed through
 * the DayCard border treatment (none → partial double-border → full triple-border
 * with rosettes) rather than a separate overlay component below the day number.
 *
 * This file is kept so existing imports don't break.
 */

export type DayOrnamentProps = {
  stepsReached: boolean;
  workoutDone: boolean;
  size?: number;
};

export function DayOrnament(_props: DayOrnamentProps) {
  return null;
}
