import { rolesIn } from '@journeymapper/model';
import type { Branch, Id } from '@journeymapper/model';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { SaveAccountInput } from '../api/types.js';
import { ConfirmDialog } from '../panel/ConfirmDialog.js';
import { useWorkspace } from '../state/use-workspace.js';
import type { WorkspaceStore } from '../state/workspace.js';
import { AccountForm } from './AccountForm.js';
import { Brief } from './Brief.js';
import { accountProblems, ownBranches } from './branches.js';
import type { AccountProblems } from './branches.js';
import { Messages } from './Messages.js';
import type { Message } from './Messages.js';
import { BranchPreview, MyBranches } from './MyBranches.js';
import type { BranchAction } from './MyBranches.js';
import { JourneyPicker, StepPicker } from './Pick.js';
import { resolveMyStep } from './resolve.js';
import { formatMyStepUrl, parseMyStepUrl, workingGridHref } from './url.js';
import type { MyStepUrl } from './url.js';
import {
  BRANCH_NOT_FOUND_TEXT,
  BRANCHES_FAILED_TEXT,
  DISCARD_CONFIRM_LABEL,
  DISCARD_QUESTION,
  DISCARD_TITLE,
  DISCARDED_TEXT,
  focusText,
  INTRO_TEXT,
  LOADING_TEXT,
  MY_STEP_PAGE_TITLE,
  MY_STEP_TITLE,
  RELEASE_LABEL,
  releasedText,
  releaseQuestion,
  SAVED_ACCOUNT_TEXT,
  SAVED_PRIVATELY_TEXT,
  SHARE_CONFIRM_LABEL,
  SHARE_QUESTION,
  SHARE_TITLE,
  SHARED_TEXT,
  UNREACHABLE_TEXT,
  WORKING_GRID_LABEL,
} from './words.js';
import './MyStep.css';

// My step (docs/BRANCH-CONTRACT.md 6.2 and 6.7): the page a frontline worker opens on a phone.
// They pick their journey and their stage or role, read what should happen there, write how it
// really goes, and later preview the branch Claude made of it, then save it privately, share it
// or discard it.
//
// The URL is the page's state: "/my-step?journey=<id>&stage=<id>" (or "&role=<text>"), with
// "&branch=<id>" while a preview is open. A pick or opening and closing a preview adds a history
// entry, so Back undoes it; corrections, and what follows an action, rewrite the entry in place.
// The host starts and stops the store; this page only reads it and calls its actions.

export interface MyStepProps {
  store: WorkspaceStore;
  /** The current time as an ISO date and time; the clock by default. Tests fix it. */
  now?: () => string;
}

function systemNow(): string {
  return new Date().toISOString();
}

/** How often the page's clock moves on: freshness is in days, so a minute is plenty. */
const CLOCK_MS = 60_000;

/** "Adjust on the grid" is offered on screens at least this wide (BRANCH-CONTRACT 6.2). */
export const WIDE_QUERY = '(min-width: 900px)';

function wideQuery(): MediaQueryList | undefined {
  const { matchMedia } = window as Partial<Window>;
  return matchMedia === undefined ? undefined : window.matchMedia(WIDE_QUERY);
}

function subscribeWide(onChange: () => void): () => void {
  const query = wideQuery();
  query?.addEventListener('change', onChange);
  return () => {
    query?.removeEventListener('change', onChange);
  };
}

function isWide(): boolean {
  return wideQuery()?.matches ?? false;
}

/** The time, moved on every minute. */
function useClock(now: () => string): string {
  const [clock, setClock] = useState(now);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setClock(now());
    }, CLOCK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [now]);
  return clock;
}

/** The parts of the page with messages of their own. */
type Area = 'journeys' | 'account' | 'branches' | 'preview';

interface AreaMessages {
  note: Message | null;
  error: Message | null;
}

const NO_MESSAGES: AreaMessages = Object.freeze({ note: null, error: null });

/** What the confirmation dialog is asking about. */
type Confirm =
  | { kind: 'release'; journeyId: Id }
  | { kind: 'share'; branchId: Id }
  | { kind: 'discard'; branchId: Id };

/** The `data-focus` key of each area's note. */
function noteKey(area: Area): string {
  return `${area}-note`;
}

export function MyStep({ store, now = systemNow }: MyStepProps) {
  const workspace = useWorkspace(store);
  const clock = useClock(now);
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false);
  const { state } = workspace;

  const [url, setUrl] = useState<MyStepUrl>(() => parseMyStepUrl(window.location.search));
  const [mode, setMode] = useState<'stage' | 'role'>(() => url.focus?.kind ?? 'stage');
  const [messages, setMessages] = useState<Partial<Record<Area, AreaMessages>>>({});
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [releasing, setReleasing] = useState<Id | null>(null);
  const [acting, setActing] = useState<{ branchId: Id; action: BranchAction } | null>(null);
  const [dismissedLink, setDismissedLink] = useState<Id | null>(null);

  // The account being written. The role is filled in from a role pick.
  const initialRole = url.focus?.kind === 'role' ? url.focus.role : null;
  const [role, setRole] = useState(initialRole ?? '');
  const [roleFrom, setRoleFrom] = useState<string | null>(initialRole);
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<AccountProblems>({});
  const [saving, setSaving] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  /** The `data-focus` key to move focus to once it is on the page. */
  const focusRequest = useRef<string | null>(null);
  const messageCount = useRef(0);

  const branchesView = workspace.branches;
  const resolved = useMemo(
    () => resolveMyStep(url, state, branchesView, acting?.branchId ?? null),
    [url, state, branchesView, acting],
  );
  const shown = resolved.url;
  const latest = useRef(shown);
  useLayoutEffect(() => {
    latest.current = shown;
  });

  // A role pick fills in the account's role.
  const roleFocus = shown.focus?.kind === 'role' ? shown.focus.role : null;
  if (roleFocus !== roleFrom) {
    setRoleFrom(roleFocus);
    if (roleFocus !== null) {
      setRole(roleFocus);
    }
  }

  // --- The address bar ---

  /** Writes a URL into the address bar and shows it; `push` adds a history entry. */
  const navigate = (next: MyStepUrl, how: 'push' | 'replace', focusKey?: string): void => {
    const search = formatMyStepUrl(next);
    if (search !== window.location.search) {
      const href = `${window.location.pathname}${search}`;
      if (how === 'push') {
        window.history.pushState(null, '', href);
      } else {
        window.history.replaceState(window.history.state, '', href);
      }
    }
    setUrl(parseMyStepUrl(search));
    if (focusKey !== undefined) {
      focusRequest.current = focusKey;
    }
  };

  // The page's URL, once worked out against the workspace, corrects the address bar in place. A
  // review link that just picked its journey takes the person to its preview.
  const ready = state !== null;
  const shownSearch = formatMyStepUrl(shown);
  const arrivedAt = resolved.arrived ? (resolved.openBranch?.id ?? null) : null;
  useEffect(() => {
    if (!ready) {
      return;
    }
    if (shownSearch !== window.location.search) {
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${shownSearch}`,
      );
    }
  }, [ready, shownSearch]);
  useEffect(() => {
    if (arrivedAt !== null) {
      focusRequest.current = `preview:${arrivedAt}`;
    }
  }, [arrivedAt]);

  const onPopState = useEffectEvent(() => {
    const next = parseMyStepUrl(window.location.search);
    setUrl(next);
    if (next.focus !== null) {
      setMode(next.focus.kind);
    }
  });
  useEffect(() => {
    const listener = () => {
      onPopState();
    };
    window.addEventListener('popstate', listener);
    return () => {
      window.removeEventListener('popstate', listener);
    };
  }, []);

  // The tab's title says where the person is.
  useEffect(() => {
    const before = document.title;
    document.title = MY_STEP_PAGE_TITLE;
    return () => {
      document.title = before;
    };
  }, []);

  // Focus moves to what an action or a pick brought. Each request is made just before the change
  // that renders its target, so a target that isn't there by then never will be: the request
  // lapses rather than move focus later, out of the blue.
  useEffect(() => {
    const key = focusRequest.current;
    const root = rootRef.current;
    if (key === null || root === null) {
      return;
    }
    focusRequest.current = null;
    const target = root.querySelector(`[data-focus="${key}"]`);
    if (target instanceof HTMLElement) {
      target.focus();
    }
  });

  // --- Messages ---

  const say = (area: Area, tone: 'note' | 'error', text: string): void => {
    messageCount.current += 1;
    const message: Message = { key: messageCount.current, text };
    setMessages((current) => ({
      ...current,
      [area]: tone === 'note' ? { note: message, error: null } : { note: null, error: message },
    }));
  };
  const dismiss = (area: Area, tone: 'note' | 'error'): void => {
    setMessages((current) => ({
      ...current,
      [area]: { ...(current[area] ?? NO_MESSAGES), [tone]: null },
    }));
  };
  const messagesFor = (area: Area, extraError: Message | null = null) => {
    const own = messages[area] ?? NO_MESSAGES;
    return (
      <Messages
        note={own.note}
        error={own.error ?? extraError}
        noteFocusKey={noteKey(area)}
        onDismissNote={() => {
          dismiss(area, 'note');
        }}
        onDismissError={() => {
          dismiss(area, 'error');
        }}
      />
    );
  };

  /** A pick the person made: a new history entry, with the page's messages cleared. */
  const pick = (next: MyStepUrl, focusKey: string): void => {
    setMessages({});
    if (next.focus !== null) {
      setMode(next.focus.kind);
    }
    navigate(next, 'push', focusKey);
  };

  const onPick = (next: MyStepUrl): void => {
    if (next.journeyId === null) {
      pick(next, 'journeys');
    } else if (next.focus === null) {
      pick(next, 'step');
    } else {
      pick(next, 'brief');
    }
  };

  // --- Actions ---

  const journeyName = (journeyId: Id): string =>
    state?.journeys[journeyId]?.draft.journey.name ?? '';

  const release = async (journeyId: Id): Promise<void> => {
    setConfirm(null);
    setReleasing(journeyId);
    const picked = latest.current.journeyId === journeyId;
    const result = await store.releaseVersion(journeyId);
    setReleasing(null);
    if (!result.ok) {
      say('journeys', 'error', result.error.message);
      focusRequest.current = `release:${journeyId}`;
      return;
    }
    say('journeys', 'note', releasedText(journeyName(journeyId)));
    focusRequest.current = picked ? 'step' : `journey:${journeyId}`;
  };

  const saveAccount = async (): Promise<void> => {
    const found = accountProblems(role, text);
    setProblems(found);
    if (found.role !== undefined || found.text !== undefined) {
      focusRequest.current = found.role !== undefined ? 'account-role' : 'account-text';
      return;
    }
    const { journeyId, focus } = latest.current;
    if (journeyId === null) {
      return;
    }
    const input: SaveAccountInput = {
      journeyId,
      authorRole: role.trim(),
      text: text.trim(),
      ...(focus?.kind === 'stage' ? { stageId: focus.stageId } : {}),
    };
    setSaving(true);
    const result = await store.saveAccount(input);
    setSaving(false);
    if (!result.ok) {
      say('account', 'error', result.error.message);
      return;
    }
    setText('');
    say('account', 'note', SAVED_ACCOUNT_TEXT);
    focusRequest.current = noteKey('account');
  };

  const togglePreview = (branch: Branch): void => {
    const open = resolved.openBranch?.id === branch.id;
    setMessages((current) => ({ ...current, preview: NO_MESSAGES }));
    navigate(
      { ...shown, branchId: open ? null : branch.id },
      'push',
      open ? `toggle:${branch.id}` : `preview:${branch.id}`,
    );
  };

  /** Runs a change to a branch, with its buttons waiting until the branches are fresh. */
  const changeBranch = async (
    branchId: Id,
    action: BranchAction,
    request: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>,
    after: () => void,
  ): Promise<void> => {
    // A review link shows its branch's journey and stage before the page's URL holds them; hold
    // them now, so the page stays put while the branch changes under it.
    setUrl(latest.current);
    setActing({ branchId, action });
    const result = await request();
    setActing(null);
    if (!result.ok) {
      say('preview', 'error', result.error.message);
      return;
    }
    after();
  };

  const saveBranch = (branchId: Id): Promise<void> =>
    changeBranch(
      branchId,
      'save',
      () => store.saveBranch(branchId),
      () => {
        say('preview', 'note', SAVED_PRIVATELY_TEXT);
        focusRequest.current = noteKey('preview');
      },
    );

  /** After sharing or discarding: the preview closes, since the branch can't change any more. */
  const closeAfter = (branchId: Id, note: string, focusKey: string): void => {
    const current = latest.current;
    if (current.branchId === branchId) {
      navigate({ ...current, branchId: null }, 'replace');
    }
    setMessages((all) => ({ ...all, preview: NO_MESSAGES }));
    say('branches', 'note', note);
    focusRequest.current = focusKey;
  };

  const share = (branchId: Id): Promise<void> => {
    setConfirm(null);
    return changeBranch(
      branchId,
      'share',
      () => store.shareBranch(branchId),
      () => {
        closeAfter(branchId, SHARED_TEXT, noteKey('branches'));
      },
    );
  };

  const discard = (branchId: Id): Promise<void> => {
    setConfirm(null);
    return changeBranch(
      branchId,
      'discard',
      () => store.discardBranch(branchId),
      () => {
        closeAfter(branchId, DISCARDED_TEXT, 'branches');
      },
    );
  };

  // --- What the page shows ---

  const journeyId = shown.journeyId;
  const journey = journeyId === null ? undefined : state?.journeys[journeyId]?.draft.journey;
  const version = resolved.version;
  const roles = useMemo(() => (version === null ? [] : rolesIn(version.snapshot)), [version]);
  const stageNames = useMemo(
    () =>
      new Map(Object.values(version?.snapshot.stages ?? {}).map((stage) => [stage.id, stage.name])),
    [version],
  );
  const mine = useMemo(
    () => (journeyId === null ? [] : ownBranches(branchesView.list, journeyId)),
    [branchesView.list, journeyId],
  );

  const brief = resolved.brief;
  const pickedText =
    brief?.ok === true && shown.focus !== null
      ? focusText(
          shown.focus.kind === 'stage'
            ? { kind: 'stage', name: version?.snapshot.stages[shown.focus.stageId]?.name ?? '' }
            : { kind: 'role', role: shown.focus.role },
        )
      : null;

  const linkError: Message | null =
    resolved.linkMissing && url.branchId !== null && dismissedLink !== url.branchId
      ? { key: -1, text: BRANCH_NOT_FOUND_TEXT }
      : null;
  const branchesError: Message | null =
    branchesView.status === 'error'
      ? {
          key: -2,
          text: [BRANCHES_FAILED_TEXT, workspace.lastError?.message ?? '']
            .filter((part) => part !== '')
            .join(' '),
        }
      : null;

  const confirmText =
    confirm === null
      ? null
      : confirm.kind === 'release'
        ? {
            title: RELEASE_LABEL,
            message: releaseQuestion(journeyName(confirm.journeyId)),
            label: RELEASE_LABEL,
          }
        : confirm.kind === 'share'
          ? { title: SHARE_TITLE, message: SHARE_QUESTION, label: SHARE_CONFIRM_LABEL }
          : { title: DISCARD_TITLE, message: DISCARD_QUESTION, label: DISCARD_CONFIRM_LABEL };

  let body;
  if (state === null) {
    body =
      workspace.status === 'error' ? (
        <p className="jm-mystep-text" role="alert">
          {UNREACHABLE_TEXT.before}
          <code className="jm-mystep-code">{UNREACHABLE_TEXT.command}</code>
          {UNREACHABLE_TEXT.after}
        </p>
      ) : (
        <p className="jm-mystep-text" role="status">
          {LOADING_TEXT}
        </p>
      );
  } else {
    body = (
      <>
        <JourneyPicker
          state={state}
          journeyId={journey === undefined ? null : journey.id}
          releasing={releasing}
          onPick={onPick}
          onRelease={(id) => {
            setConfirm({ kind: 'release', journeyId: id });
          }}
          messages={messagesFor('journeys')}
        />
        {journeyId !== null && version !== null && (
          <StepPicker
            journeyId={journeyId}
            snapshot={version.snapshot}
            roles={roles}
            mode={shown.focus?.kind ?? mode}
            onMode={setMode}
            pickedText={pickedText}
            onPick={onPick}
            problem={brief?.ok === false ? brief.message : null}
          />
        )}
        {brief?.ok === true && <Brief brief={brief.brief} />}
        {brief?.ok === true && (
          <AccountForm
            role={role}
            text={text}
            onRole={setRole}
            onText={setText}
            problems={problems}
            saving={saving}
            onSave={() => {
              void saveAccount();
            }}
            messages={messagesFor('account')}
          />
        )}
        {journeyId !== null && (
          <MyBranches
            stageNames={stageNames}
            status={branchesView.status}
            branches={mine}
            openId={resolved.openBranch?.id ?? null}
            onToggle={togglePreview}
            renderPreview={(branch, id) => (
              <BranchPreview
                state={state}
                branch={branch}
                id={id}
                now={clock}
                wide={wide}
                busy={acting?.branchId === branch.id ? acting.action : null}
                onSave={() => {
                  void saveBranch(branch.id);
                }}
                onShare={() => {
                  setConfirm({ kind: 'share', branchId: branch.id });
                }}
                onDiscard={() => {
                  setConfirm({ kind: 'discard', branchId: branch.id });
                }}
                messages={messagesFor('preview')}
              />
            )}
            messages={messagesFor('branches', branchesError)}
          />
        )}
      </>
    );
  }

  const serviceId = journey?.serviceId ?? null;
  return (
    <div ref={rootRef} className="jm-mystep" data-confirm={confirm?.kind}>
      <header className="jm-mystep-bar">
        <h1 className="jm-mystep-bar__title">{MY_STEP_TITLE}</h1>
        <a
          className="jm-mystep-link jm-mystep-target"
          href={workingGridHref(serviceId, journey?.id ?? null)}
        >
          {WORKING_GRID_LABEL}
        </a>
      </header>
      <main className="jm-mystep-main">
        <div className="jm-mystep-lead">
          <p className="jm-mystep-intro">{INTRO_TEXT}</p>
          <Messages
            withNotes={false}
            error={linkError}
            onDismissError={() => {
              setDismissedLink(url.branchId);
            }}
          />
        </div>
        {body}
      </main>
      <ConfirmDialog
        open={confirm !== null && confirmText !== null}
        title={confirmText?.title ?? ''}
        message={confirmText?.message ?? ''}
        confirmLabel={confirmText?.label ?? ''}
        onConfirm={() => {
          if (confirm === null) {
            return;
          }
          if (confirm.kind === 'release') {
            void release(confirm.journeyId);
          } else if (confirm.kind === 'share') {
            void share(confirm.branchId);
          } else {
            void discard(confirm.branchId);
          }
        }}
        onCancel={() => {
          setConfirm(null);
        }}
      />
    </div>
  );
}
