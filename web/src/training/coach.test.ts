import { describe, expect, it } from 'vitest';
import {
  actionLook,
  bundleWeekRows,
  changeLine,
  jobErrorText,
  proposalHeadline,
  selectionRows,
  toolLine,
  TOOL_VERBS,
  weekdayName,
  type CoachAction,
  type CoachChange,
  type CoachPlanBundle,
  type CoachProposedTool,
  type CoachProposal,
} from './coach';

describe('jobErrorText', () => {
  it('maps the known failure classes to their lines', () => {
    expect(jobErrorText('off')).toContain('isn’t set up');
    expect(jobErrorText('busy')).toContain('already thinking');
    expect(jobErrorText('cap')).toContain('rest day');
    expect(jobErrorText('consent')).toContain('go-ahead');
    expect(jobErrorText('quota')).toContain('limit');
  });

  it('falls back to the server message, then to the internal line', () => {
    expect(jobErrorText('someting-new', 'The provider said no.')).toBe('The provider said no.');
    expect(jobErrorText('someting-new', '   ')).toContain('Something went wrong');
    expect(jobErrorText(undefined)).toContain('Something went wrong');
    expect(jobErrorText(null, '')).toContain('Something went wrong');
  });
});

describe('weekdayName', () => {
  it('names 0–6 with 0 as Sunday (the document week basis)', () => {
    expect(weekdayName(0)).toBe('Sunday');
    expect(weekdayName(3)).toBe('Wednesday');
    expect(weekdayName(6)).toBe('Saturday');
  });

  it('returns empty for anything else', () => {
    expect(weekdayName(7)).toBe('');
    expect(weekdayName(-1)).toBe('');
    expect(weekdayName(1.5)).toBe('');
    expect(weekdayName(undefined)).toBe('');
    expect(weekdayName(null)).toBe('');
  });
});

describe('changeLine', () => {
  const exName = (id: string) => (id === '171' ? 'Incline DB Press' : undefined);

  it('renders the numeric change types with their subject', () => {
    const c: CoachChange = { id: 'a0s', type: 'sets', target: {}, after: 4, routineName: 'Push' };
    expect(changeLine(c)).toBe('Change to 4 sets on Push');
    const r: CoachChange = { id: 'x', type: 'reps', target: { routineId: 'r1' }, after: 6 };
    expect(changeLine(r)).toBe('Change to 6 reps on routine r1');
    const sec: CoachChange = { id: 'x', type: 'sec', target: {}, after: 40 };
    expect(changeLine(sec)).toBe('Change to 40s per set');
    const w: CoachChange = { id: 'x', type: 'weight', target: {}, weight: 22.5 };
    expect(changeLine(w)).toBe('Change to 22.5 load');
  });

  it('renders swap/add with the resolved name, falling back to the id', () => {
    const swap: CoachChange = { id: 'x', type: 'swap', target: {}, to: '171', exId: '434' };
    expect(changeLine(swap, exName)).toBe('Swap on 434 for Incline DB Press');
    const bare: CoachChange = { id: 'x', type: 'swap', target: {}, to: '999' };
    expect(changeLine(bare, exName)).toBe('Swap for 999');
    const add: CoachChange = { id: 'x', type: 'add', target: {}, toName: 'Face Pull' };
    expect(changeLine(add)).toBe('Add Face Pull');
  });

  it('renders skip/move and the review-family types honestly', () => {
    const skip: CoachChange = { id: 'x', type: 'skip', target: { routineId: 'r2' } };
    expect(changeLine(skip)).toBe('Skip on routine r2');
    const move: CoachChange = { id: 'x', type: 'move', target: {}, place: 'after entry 1' };
    expect(changeLine(move)).toBe('Move after entry 1');
    const swapEx: CoachChange = { id: 'x', type: 'swap-exercise', target: { routineId: 'r1' }, after: { id: '171' } };
    expect(changeLine(swapEx, exName)).toBe('Swap in Incline DB Press on routine r1');
    const rename: CoachChange = { id: 'x', type: 'rename-routine', target: { routineId: 'r1' }, after: 'Push day B' };
    expect(changeLine(rename)).toBe('Rename to Push day B on routine r1');
    const min: CoachChange = { id: 'x', type: 'repsMin', target: {}, after: 6 };
    expect(changeLine(min)).toBe('Change to at least 6 reps');
    const remove: CoachChange = { id: 'x', type: 'remove-exercise', target: { exId: '434', routineId: 'r1' } };
    expect(changeLine(remove, exName)).toBe('Remove 434 on routine r1');
    const odd: CoachChange = { id: 'x', type: 'custom', target: {} };
    expect(changeLine(odd)).toBe('custom');
  });
});

describe('bundleWeekRows', () => {
  const bundle: CoachPlanBundle = {
    opengym_plan: 1,
    name: 'Base',
    summary: '',
    basedOn: '',
    week: { '3': 'r2', '1': 'r1', '9': 'skip-me', abc: 'skip-me-too' },
    routines: [],
    customEx: [],
  };
  const names = (id: string) => (id === 'r1' ? 'Push day' : id === 'r2' ? 'Pull day' : undefined);

  it('orders the week by weekday and resolves routine names', () => {
    const rows = bundleWeekRows(bundle, names);
    expect(rows.map((r) => r.weekday)).toEqual([1, 3]);
    expect(rows[0]).toMatchObject({ day: 'Monday', routineId: 'r1', name: 'Push day' });
    expect(rows[1]).toMatchObject({ day: 'Wednesday', routineId: 'r2', name: 'Pull day' });
  });

  it('keeps an unresolvable routine visible by its id, and survives null', () => {
    const rows = bundleWeekRows({ ...bundle, week: { '2': 'rX' } }, names);
    expect(rows[0].name).toBe('rX');
    expect(bundleWeekRows(null, names)).toEqual([]);
    expect(bundleWeekRows(undefined, names)).toEqual([]);
  });
});

describe('proposalHeadline', () => {
  const p = (kind: string, extra: Partial<CoachProposal> = {}): CoachProposal => ({
    id: 'p1',
    kind,
    createdAt: 0,
    expiresAt: 0,
    ...extra,
  });

  it('heads each kind in its own voice', () => {
    expect(proposalHeadline(p('review'))).toContain('suggestions');
    expect(proposalHeadline(p('review', { trigger: 'scheduled' }))).toContain('Scheduled review');
    expect(proposalHeadline(p('create', { bundle: { name: 'Strength base' } as CoachPlanBundle }))).toBe('New plan: Strength base');
    expect(proposalHeadline(p('debrief', { workout: { name: 'Leg day' } }))).toBe('Debrief: Leg day');
    expect(proposalHeadline(p('ask', { from: 'why one set less?' }))).toContain('why one set less?');
    expect(proposalHeadline(p('adapt'))).toBe('Mid-workout adjustments');
    expect(proposalHeadline(p('toolplan'))).toBe('Waiting for your confirmation');
    expect(proposalHeadline(p('unknown-kind'))).toContain('proposal');
  });

  it('heads null honestly', () => {
    expect(proposalHeadline(null)).toBe('');
    expect(proposalHeadline(undefined)).toBe('');
  });
});

describe('selectionRows', () => {
  const p = (extra: Partial<CoachProposal> = {}): CoachProposal => ({
    id: 'p1',
    kind: 'review',
    createdAt: 0,
    expiresAt: 0,
    ...extra,
  });

  it('a toolplan decides its planned tool calls, every other kind its changes', () => {
    const tp = p({
      kind: 'toolplan',
      toolCalls: [{ id: 't1', tool: 'log_workout' }],
      changes: [{ id: 'c1', type: 'sets', target: {} }],
    });
    expect(selectionRows(tp).map((r) => r.id)).toEqual(['t1']);

    const rv = p({ changes: [{ id: 'c1', type: 'sets', target: {}, status: 'stale' }] });
    // The rows ARE the decision fields' carriers (id/status read straight
    // off them), so pin the whole rows, fields and all.
    expect(selectionRows(rv)).toEqual([{ id: 'c1', type: 'sets', target: {}, status: 'stale' }]);
  });

  it('missing lists are empty, never a crash', () => {
    expect(selectionRows(p())).toEqual([]);
    expect(selectionRows(p({ kind: 'toolplan' }))).toEqual([]);
  });
});

describe('toolLine', () => {
  it('prefers the description the foundation attached', () => {
    const t: CoachProposedTool = { id: 't1', tool: 'log_workout', description: 'Log yesterday’s curls session' };
    expect(toolLine(t)).toBe('Log yesterday’s curls session');
  });

  it('falls back to the verb table, then to the tool’s own name', () => {
    expect(toolLine({ id: 't2', tool: 'create_routine' })).toBe('Create a routine');
    expect(toolLine({ id: 't3', tool: 'log_bodyweight' })).toBe('Log a weigh-in');
    expect(toolLine({ id: 't4', tool: 'brand_new_tool' })).toBe('brand_new_tool');
    // A blank description is not a description.
    expect(toolLine({ id: 't5', tool: 'update_routine', description: '   ' })).toBe('Update a routine');
  });

  it('the verb table covers exactly the six write tools', () => {
    expect(Object.keys(TOOL_VERBS).sort()).toEqual([
      'create_exercise',
      'create_routine',
      'delete_routine',
      'log_bodyweight',
      'log_workout',
      'update_routine',
    ]);
  });
});

describe('actionLook', () => {
  it('titles each card action type', () => {
    const workout: CoachAction = { type: 'workout', name: 'Quick 20', items: [{ id: '1', sets: 3, mode: 'reps', reps: 10 }] };
    expect(actionLook(workout)).toEqual({ title: 'Start “Quick 20” now', sub: '1 exercise' });
    const start: CoachAction = { type: 'start', routineId: 'r1' };
    expect(actionLook(start, [{ id: 'r1', name: 'Push day' }])).toEqual({ title: 'Start “Push day” now' });
    expect(actionLook(start, [])).toEqual({ title: 'Start “this routine” now' });
    const note: CoachAction = { type: 'note', text: 'Knee hates box jumps' };
    expect(actionLook(note)).toEqual({ title: 'Remember this', sub: 'Knee hates box jumps' });
    const ex: CoachAction = { type: 'exercise', name: 'Turkish get-up' };
    expect(actionLook(ex)).toEqual({ title: 'Add “Turkish get-up” to your exercises' });
    const show: CoachAction = { type: 'show', exId: '434' };
    expect(actionLook(show)?.title).toContain('434');
    const imp: CoachAction = { type: 'import', title: '5/3/1 block', libraryId: 'lib1' };
    expect(actionLook(imp)).toEqual({ title: 'Add “5/3/1 block” to my plan', sub: 'From the routines library' });
  });

  it('has no card for the change-borne types', () => {
    expect(actionLook({ type: 'routine', name: 'X' })).toBeNull();
    expect(actionLook({ type: 'schedule', day: 1 })).toBeNull();
    expect(actionLook({ type: 'swap', to: '2' })).toBeNull();
    expect(actionLook({ type: 'target' })).toBeNull();
  });
});