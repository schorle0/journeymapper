import { afterEach, describe, expect, it, vi } from 'vitest';

import { subscribeLive } from './live';
import type { LiveStatus } from './live';
import type { BranchEvent, ChangeEvent, FlowEvent, SuggestionEvent } from './types';

// The browser's EventSource isn't in jsdom, so these tests drive a fake that keeps the
// listeners it is given and lets a test fire events at them.

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

class FakeEventSource {
  readyState = CONNECTING;
  closeCalls = 0;
  readonly #listeners = new Map<string, ((event: Event) => void)[]>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: Event) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = CLOSED;
    this.closeCalls += 1;
  }

  /** Delivers an event to the listeners, with `data` for the named server-sent events. */
  emit(type: string, data?: string): void {
    const event = data === undefined ? new Event(type) : new MessageEvent(type, { data });
    for (const listener of this.#listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

interface Setup {
  fake: FakeEventSource;
  makeSource: (url: string) => EventSource;
  hellos: number[];
  changes: ChangeEvent[];
  suggestions: SuggestionEvent[];
  branches: BranchEvent[];
  flows: FlowEvent[];
  statuses: LiveStatus[];
  unsubscribe: () => void;
}

function setup(): Setup {
  const hellos: number[] = [];
  const changes: ChangeEvent[] = [];
  const suggestions: SuggestionEvent[] = [];
  const branches: BranchEvent[] = [];
  const flows: FlowEvent[] = [];
  const statuses: LiveStatus[] = [];
  const made: FakeEventSource[] = [];
  const makeSource = (url: string): EventSource => {
    const source = new FakeEventSource(url);
    made.push(source);
    return source as unknown as EventSource;
  };
  const unsubscribe = subscribeLive(
    {
      onHello: (seq) => hellos.push(seq),
      onChange: (event) => changes.push(event),
      onSuggestion: (event) => suggestions.push(event),
      onBranch: (event) => branches.push(event),
      onFlow: (event) => flows.push(event),
      onStatus: (status) => statuses.push(status),
    },
    makeSource,
  );
  const fake = made[0];
  if (fake === undefined) {
    throw new Error('subscribeLive never made an EventSource.');
  }
  return { fake, makeSource, hellos, changes, suggestions, branches, flows, statuses, unsubscribe };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('subscribeLive', () => {
  it('opens one source on /api/events and says it is connecting straight away', () => {
    const makeSource = vi.fn<(url: string) => EventSource>(
      (url) => new FakeEventSource(url) as unknown as EventSource,
    );
    const statuses: LiveStatus[] = [];

    subscribeLive(
      {
        onHello: vi.fn(),
        onChange: vi.fn(),
        onSuggestion: vi.fn(),
        onBranch: vi.fn(),
        onFlow: vi.fn(),
        onStatus: (s) => statuses.push(s),
      },
      makeSource,
    );

    expect(makeSource).toHaveBeenCalledTimes(1);
    expect(makeSource).toHaveBeenCalledWith('/api/events');
    expect(statuses).toEqual(['connecting']);
  });

  it('makes the EventSource itself when it is given no factory', () => {
    const made: FakeEventSource[] = [];
    class RecordingEventSource extends FakeEventSource {
      constructor(url: string) {
        super(url);
        made.push(this);
      }
    }
    vi.stubGlobal('EventSource', RecordingEventSource);

    const unsubscribe = subscribeLive({
      onHello: vi.fn(),
      onChange: vi.fn(),
      onSuggestion: vi.fn(),
      onBranch: vi.fn(),
      onFlow: vi.fn(),
      onStatus: vi.fn(),
    });

    expect(made).toHaveLength(1);
    expect(made[0]?.url).toBe('/api/events');
    unsubscribe();
    expect(made[0]?.closeCalls).toBe(1);
  });

  it('reports hello with the seq from its data', () => {
    const { fake, hellos, changes } = setup();

    fake.emit('hello', '{"seq":125}');

    expect(hellos).toEqual([125]);
    expect(changes).toEqual([]);
  });

  it('reports change with its seq, journey and kind', () => {
    const { fake, hellos, changes } = setup();

    fake.emit('change', '{"seq":126,"journeyId":"01J","kind":"do"}');
    fake.emit('change', '{"seq":127,"journeyId":null,"kind":"undo"}');
    fake.emit('change', '{"seq":128,"journeyId":"01J","kind":"redo"}');

    expect(changes).toEqual([
      { seq: 126, journeyId: '01J', kind: 'do' },
      { seq: 127, journeyId: null, kind: 'undo' },
      { seq: 128, journeyId: '01J', kind: 'redo' },
    ]);
    expect(hellos).toEqual([]);
  });

  it('passes on only the fields of a change event, whatever else the data holds', () => {
    const { fake, changes } = setup();

    fake.emit('change', '{"seq":9,"journeyId":"J","kind":"do","state":{"big":true}}');

    expect(changes).toStrictEqual([{ seq: 9, journeyId: 'J', kind: 'do' }]);
  });

  it('ignores events whose data is malformed', () => {
    const { fake, hellos, changes, statuses } = setup();

    fake.emit('hello', 'not json');
    fake.emit('hello', '');
    fake.emit('hello', '{"seq":"125"}');
    fake.emit('hello', '{}');
    fake.emit('hello', 'null');
    fake.emit('hello', '[125]');
    fake.emit('hello');
    fake.emit('change', '{oops');
    fake.emit('change', '{"seq":1,"journeyId":"J"}');
    fake.emit('change', '{"seq":1,"kind":"do"}');
    fake.emit('change', '{"seq":"1","journeyId":"J","kind":"do"}');
    fake.emit('change', '{"seq":1,"journeyId":7,"kind":"do"}');
    fake.emit('change', '{"seq":1,"journeyId":"J","kind":"wipe"}');
    fake.emit('change', '"change"');
    fake.emit('change');

    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
    expect(statuses).toEqual(['connecting']);
  });

  it('carries on after a malformed event', () => {
    const { fake, hellos, changes } = setup();

    fake.emit('hello', 'not json');
    fake.emit('hello', '{"seq":3}');
    fake.emit('change', '{oops');
    fake.emit('change', '{"seq":4,"journeyId":null,"kind":"do"}');

    expect(hellos).toEqual([3]);
    expect(changes).toEqual([{ seq: 4, journeyId: null, kind: 'do' }]);
  });

  it('reports suggestion with its rev, id, journey and status', () => {
    const { fake, hellos, changes, suggestions } = setup();

    fake.emit('suggestion', '{"rev":4,"id":"01S1","journeyId":"01J","status":"pending"}');
    fake.emit('suggestion', '{"rev":5,"id":"01S1","journeyId":"01J","status":"accepted"}');
    fake.emit('suggestion', '{"rev":6,"id":"01S2","journeyId":"01K","status":"partly"}');
    fake.emit('suggestion', '{"rev":7,"id":"01S3","journeyId":"01K","status":"rejected"}');

    expect(suggestions).toEqual([
      { rev: 4, id: '01S1', journeyId: '01J', status: 'pending' },
      { rev: 5, id: '01S1', journeyId: '01J', status: 'accepted' },
      { rev: 6, id: '01S2', journeyId: '01K', status: 'partly' },
      { rev: 7, id: '01S3', journeyId: '01K', status: 'rejected' },
    ]);
    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
  });

  it('passes on only the fields of a suggestion event, whatever else the data holds', () => {
    const { fake, suggestions } = setup();

    fake.emit(
      'suggestion',
      '{"rev":4,"id":"01S1","journeyId":"01J","status":"pending","suggestion":{"big":true}}',
    );

    expect(suggestions).toStrictEqual([
      { rev: 4, id: '01S1', journeyId: '01J', status: 'pending' },
    ]);
  });

  it('ignores suggestion events whose data is malformed', () => {
    const { fake, hellos, changes, suggestions, statuses } = setup();

    fake.emit('suggestion', 'not json');
    fake.emit('suggestion', '');
    fake.emit('suggestion', '{oops');
    fake.emit('suggestion', '{}');
    fake.emit('suggestion', 'null');
    fake.emit('suggestion', '"suggestion"');
    fake.emit('suggestion', '[4]');
    fake.emit('suggestion', '{"id":"S","journeyId":"J","status":"pending"}');
    fake.emit('suggestion', '{"rev":"4","id":"S","journeyId":"J","status":"pending"}');
    fake.emit('suggestion', '{"rev":4,"journeyId":"J","status":"pending"}');
    fake.emit('suggestion', '{"rev":4,"id":7,"journeyId":"J","status":"pending"}');
    fake.emit('suggestion', '{"rev":4,"id":"S","status":"pending"}');
    fake.emit('suggestion', '{"rev":4,"id":"S","journeyId":null,"status":"pending"}');
    fake.emit('suggestion', '{"rev":4,"id":"S","journeyId":"J"}');
    fake.emit('suggestion', '{"rev":4,"id":"S","journeyId":"J","status":"waiting"}');
    fake.emit('suggestion', '{"rev":4,"id":"S","journeyId":"J","status":3}');
    fake.emit('suggestion');

    expect(suggestions).toEqual([]);
    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
    expect(statuses).toEqual(['connecting']);
  });

  it('carries on after a malformed suggestion event', () => {
    const { fake, suggestions } = setup();

    fake.emit('suggestion', 'not json');
    fake.emit('suggestion', '{"rev":1,"id":"S","journeyId":"J","status":"pending"}');
    fake.emit('suggestion', '{"rev":2,"id":"S","journeyId":"J"}');
    fake.emit('suggestion', '{"rev":3,"id":"S","journeyId":"J","status":"rejected"}');

    expect(suggestions).toEqual([
      { rev: 1, id: 'S', journeyId: 'J', status: 'pending' },
      { rev: 3, id: 'S', journeyId: 'J', status: 'rejected' },
    ]);
  });

  it('reports branch with its rev, id, journey and status, including a discarded branch', () => {
    const { fake, hellos, changes, suggestions, branches } = setup();

    fake.emit('branch', '{"rev":4,"id":"01B1","journeyId":"01J","status":"pending"}');
    fake.emit('branch', '{"rev":5,"id":"01B1","journeyId":"01J","status":"draft"}');
    fake.emit('branch', '{"rev":6,"id":"01B1","journeyId":"01J","status":"private"}');
    fake.emit('branch', '{"rev":7,"id":"01B1","journeyId":"01J","status":"shared"}');
    fake.emit('branch', '{"rev":8,"id":"01B2","journeyId":"01K","status":"proposed"}');
    fake.emit('branch', '{"rev":9,"id":"01B2","journeyId":"01K","status":"merged"}');
    fake.emit('branch', '{"rev":10,"id":"01B3","journeyId":"01K","status":"declined"}');
    fake.emit('branch', '{"rev":11,"id":"01B1","journeyId":"01J","status":"discarded"}');

    expect(branches).toStrictEqual([
      { rev: 4, id: '01B1', journeyId: '01J', status: 'pending' },
      { rev: 5, id: '01B1', journeyId: '01J', status: 'draft' },
      { rev: 6, id: '01B1', journeyId: '01J', status: 'private' },
      { rev: 7, id: '01B1', journeyId: '01J', status: 'shared' },
      { rev: 8, id: '01B2', journeyId: '01K', status: 'proposed' },
      { rev: 9, id: '01B2', journeyId: '01K', status: 'merged' },
      { rev: 10, id: '01B3', journeyId: '01K', status: 'declined' },
      { rev: 11, id: '01B1', journeyId: '01J', status: 'discarded' },
    ]);
    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
    expect(suggestions).toEqual([]);
  });

  it('passes on only the fields of a branch event, whatever else the data holds', () => {
    const { fake, branches } = setup();

    fake.emit(
      'branch',
      '{"rev":4,"id":"01B1","journeyId":"01J","status":"shared","branch":{"big":true}}',
    );

    expect(branches).toStrictEqual([{ rev: 4, id: '01B1', journeyId: '01J', status: 'shared' }]);
  });

  it('keeps branch events and suggestion events apart', () => {
    const { fake, suggestions, branches } = setup();

    fake.emit('suggestion', '{"rev":1,"id":"S","journeyId":"J","status":"pending"}');
    fake.emit('branch', '{"rev":1,"id":"B","journeyId":"J","status":"pending"}');
    // A status that only the other kind of event has is malformed for this one.
    fake.emit('suggestion', '{"rev":2,"id":"S","journeyId":"J","status":"discarded"}');
    fake.emit('branch', '{"rev":2,"id":"B","journeyId":"J","status":"accepted"}');

    expect(suggestions).toStrictEqual([{ rev: 1, id: 'S', journeyId: 'J', status: 'pending' }]);
    expect(branches).toStrictEqual([{ rev: 1, id: 'B', journeyId: 'J', status: 'pending' }]);
  });

  it('ignores branch events whose data is malformed', () => {
    const { fake, hellos, changes, suggestions, branches, statuses } = setup();

    fake.emit('branch', 'not json');
    fake.emit('branch', '');
    fake.emit('branch', '{oops');
    fake.emit('branch', '{}');
    fake.emit('branch', 'null');
    fake.emit('branch', '"branch"');
    fake.emit('branch', '[4]');
    fake.emit('branch', '{"id":"B","journeyId":"J","status":"draft"}');
    fake.emit('branch', '{"rev":"4","id":"B","journeyId":"J","status":"draft"}');
    fake.emit('branch', '{"rev":4,"journeyId":"J","status":"draft"}');
    fake.emit('branch', '{"rev":4,"id":7,"journeyId":"J","status":"draft"}');
    fake.emit('branch', '{"rev":4,"id":"B","status":"draft"}');
    fake.emit('branch', '{"rev":4,"id":"B","journeyId":null,"status":"draft"}');
    fake.emit('branch', '{"rev":4,"id":"B","journeyId":"J"}');
    fake.emit('branch', '{"rev":4,"id":"B","journeyId":"J","status":"waiting"}');
    fake.emit('branch', '{"rev":4,"id":"B","journeyId":"J","status":"accepted"}');
    fake.emit('branch', '{"rev":4,"id":"B","journeyId":"J","status":3}');
    fake.emit('branch');

    expect(branches).toEqual([]);
    expect(suggestions).toEqual([]);
    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
    expect(statuses).toEqual(['connecting']);
  });

  it('carries on after a malformed branch event', () => {
    const { fake, branches } = setup();

    fake.emit('branch', 'not json');
    fake.emit('branch', '{"rev":1,"id":"B","journeyId":"J","status":"draft"}');
    fake.emit('branch', '{"rev":2,"id":"B","journeyId":"J"}');
    fake.emit('branch', '{"rev":3,"id":"B","journeyId":"J","status":"discarded"}');

    expect(branches).toEqual([
      { rev: 1, id: 'B', journeyId: 'J', status: 'draft' },
      { rev: 3, id: 'B', journeyId: 'J', status: 'discarded' },
    ]);
  });

  it('reports flow with its rev, and nothing else', () => {
    const { fake, hellos, changes, suggestions, branches, flows } = setup();

    fake.emit('flow', '{"rev":12}');
    fake.emit('flow', '{"rev":13}');
    fake.emit('flow', '{"rev":0}');

    expect(flows).toStrictEqual([{ rev: 12 }, { rev: 13 }, { rev: 0 }]);
    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
    expect(suggestions).toEqual([]);
    expect(branches).toEqual([]);
  });

  it('passes on only the rev of a flow event, whatever else the data holds', () => {
    const { fake, flows } = setup();

    fake.emit('flow', '{"rev":12,"id":"P1","journeyId":"J","proposals":[{"big":true}]}');

    expect(flows).toStrictEqual([{ rev: 12 }]);
  });

  it('keeps flow events apart from the other kinds, whatever their data holds', () => {
    const { fake, suggestions, branches, flows } = setup();

    fake.emit('flow', '{"rev":2,"id":"B","journeyId":"J","status":"shared"}');
    fake.emit('branch', '{"rev":2}');
    fake.emit('suggestion', '{"rev":2}');

    expect(flows).toStrictEqual([{ rev: 2 }]);
    expect(branches).toEqual([]);
    expect(suggestions).toEqual([]);
  });

  it('ignores flow events whose data is malformed', () => {
    const { fake, hellos, changes, suggestions, branches, flows, statuses } = setup();

    fake.emit('flow', 'not json');
    fake.emit('flow', '');
    fake.emit('flow', '{oops');
    fake.emit('flow', '{}');
    fake.emit('flow', 'null');
    fake.emit('flow', '"flow"');
    fake.emit('flow', '12');
    fake.emit('flow', '[12]');
    fake.emit('flow', '{"rev":"12"}');
    fake.emit('flow', '{"rev":null}');
    fake.emit('flow', '{"rev":[12]}');
    fake.emit('flow', '{"revision":12}');
    fake.emit('flow');

    expect(flows).toEqual([]);
    expect(branches).toEqual([]);
    expect(suggestions).toEqual([]);
    expect(hellos).toEqual([]);
    expect(changes).toEqual([]);
    expect(statuses).toEqual(['connecting']);
  });

  it('carries on after a malformed flow event', () => {
    const { fake, flows } = setup();

    fake.emit('flow', 'not json');
    fake.emit('flow', '{"rev":1}');
    fake.emit('flow', '{"rev":"2"}');
    fake.emit('flow', '{"rev":3}');

    expect(flows).toEqual([{ rev: 1 }, { rev: 3 }]);
  });

  it('goes from connecting to open', () => {
    const { fake, statuses } = setup();

    fake.readyState = OPEN;
    fake.emit('open');

    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('is connecting again on an error while the browser is reconnecting', () => {
    const { fake, statuses } = setup();
    fake.readyState = OPEN;
    fake.emit('open');

    fake.readyState = CONNECTING;
    fake.emit('error');
    fake.readyState = OPEN;
    fake.emit('open');

    expect(statuses).toEqual(['connecting', 'open', 'connecting', 'open']);
  });

  it('is closed on an error that leaves the source closed', () => {
    const { fake, statuses } = setup();

    fake.readyState = CLOSED;
    fake.emit('error');

    expect(statuses).toEqual(['connecting', 'closed']);
  });

  it('closes the source and calls no handler afterwards when unsubscribed', () => {
    const { fake, hellos, changes, statuses, unsubscribe } = setup();
    fake.emit('hello', '{"seq":1}');

    unsubscribe();
    fake.readyState = OPEN;
    fake.emit('open');
    fake.emit('hello', '{"seq":2}');
    fake.emit('change', '{"seq":2,"journeyId":null,"kind":"do"}');
    fake.readyState = CONNECTING;
    fake.emit('error');

    expect(fake.closeCalls).toBe(1);
    expect(hellos).toEqual([1]);
    expect(changes).toEqual([]);
    expect(statuses).toEqual(['connecting']);
  });

  it('calls no suggestion handler after it is unsubscribed', () => {
    const { fake, suggestions, unsubscribe } = setup();
    fake.emit('suggestion', '{"rev":1,"id":"S","journeyId":"J","status":"pending"}');

    unsubscribe();
    fake.emit('suggestion', '{"rev":2,"id":"S","journeyId":"J","status":"accepted"}');

    expect(fake.closeCalls).toBe(1);
    expect(suggestions).toEqual([{ rev: 1, id: 'S', journeyId: 'J', status: 'pending' }]);
  });

  it('calls no branch handler after it is unsubscribed', () => {
    const { fake, branches, unsubscribe } = setup();
    fake.emit('branch', '{"rev":1,"id":"B","journeyId":"J","status":"draft"}');

    unsubscribe();
    fake.emit('branch', '{"rev":2,"id":"B","journeyId":"J","status":"shared"}');

    expect(fake.closeCalls).toBe(1);
    expect(branches).toEqual([{ rev: 1, id: 'B', journeyId: 'J', status: 'draft' }]);
  });

  it('calls no flow handler after it is unsubscribed', () => {
    const { fake, flows, unsubscribe } = setup();
    fake.emit('flow', '{"rev":1}');

    unsubscribe();
    fake.emit('flow', '{"rev":2}');

    expect(fake.closeCalls).toBe(1);
    expect(flows).toEqual([{ rev: 1 }]);
  });

  it('can be unsubscribed twice', () => {
    const { unsubscribe } = setup();

    expect(() => {
      unsubscribe();
      unsubscribe();
    }).not.toThrow();
  });
});
