import { afterEach, describe, expect, it, vi } from 'vitest';

import { subscribeLive } from './live';
import type { LiveStatus } from './live';
import type { ChangeEvent } from './types';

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
  statuses: LiveStatus[];
  unsubscribe: () => void;
}

function setup(): Setup {
  const hellos: number[] = [];
  const changes: ChangeEvent[] = [];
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
      onStatus: (status) => statuses.push(status),
    },
    makeSource,
  );
  const fake = made[0];
  if (fake === undefined) {
    throw new Error('subscribeLive never made an EventSource.');
  }
  return { fake, makeSource, hellos, changes, statuses, unsubscribe };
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
      { onHello: vi.fn(), onChange: vi.fn(), onStatus: (s) => statuses.push(s) },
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

    const unsubscribe = subscribeLive({ onHello: vi.fn(), onChange: vi.fn(), onStatus: vi.fn() });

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

  it('can be unsubscribed twice', () => {
    const { unsubscribe } = setup();

    expect(() => {
      unsubscribe();
      unsubscribe();
    }).not.toThrow();
  });
});
