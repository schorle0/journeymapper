/**
 * A polite live region, visually hidden, that reads out where the view has gone
 * (docs/APP-CONTRACT.md 9.1), such as "Stage: Access care". It waits for the screen reader to
 * finish what it is saying, and reads the whole text each time.
 */
export function Announcer({ text }: { text: string }) {
  return (
    <div className="jm-visually-hidden" aria-live="polite" aria-atomic="true">
      {text}
    </div>
  );
}
