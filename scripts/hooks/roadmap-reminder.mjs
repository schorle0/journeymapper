// PostToolUse hook: after an edit to tasks.md or docs/PLANNING.md, remind Claude
// to update the roadmap tracker if the edit recorded a bigger item.
// Silent for every other file. Never blocks.
import path from "node:path";

const TRACKER_URL = "https://claude.ai/artifact/K5VbC8GZFZaPumosYKGQXu";

const WATCHED = {
  "tasks.md":
    "tasks.md changed. If this edit passed the last task of a wave, met a milestone gate criterion, or passed a whole milestone gate, update the roadmap tracker now.",
  "docs/PLANNING.md":
    "docs/PLANNING.md changed. If this edit settled, opened or changed a decision, or changed the roadmap, update the roadmap tracker now.",
};

let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let filePath = "";
  try {
    const payload = JSON.parse(input);
    filePath = payload?.tool_input?.file_path || payload?.tool_response?.filePath || "";
  } catch {
    return;
  }
  if (!filePath) return;

  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const rel = path.relative(root, path.resolve(root, filePath)).split(path.sep).join("/");
  const key = Object.keys(WATCHED).find((k) => k.toLowerCase() === rel.toLowerCase());
  if (!key) return;

  const context =
    `${WATCHED[key]} Use ArtifactData on ${TRACKER_URL}: update the stage (status, gate met flags, tasks passed/total, dates, evidence), ` +
    "the decision, meta/roadmap (focus, focusNote, updatedAt) and add one log entry. " +
    "Follow the Roadmap tracker section in CLAUDE.md. Skip this if the edit was only a task-level state change.";

  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: context } }),
  );
});
