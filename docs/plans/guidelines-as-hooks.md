# Guardrails: Turning Prompt Guidelines into Hooks

Status: proposal, no code changed. Reviewed with the EGM Goldfish pipeline;
findings and how each was handled are in
[guidelines-as-hooks-review.md](guidelines-as-hooks-review.md).

## Overview

Workshop sessions get their rules from prose. The prose comes from four places:

- the soul (`soul.md`, prepended to every top-level session's system prompt),
- agent definitions (`templates/agents/*.md`, pasted into the system prompt
  under `## Agent: <name>` by the route that launches the session),
- skills (`templates/skills/*/SKILL.md`, loaded when invoked),
- the ponytail plugin (injected by its own SessionStart and SubagentStart hooks).

Prose is advisory. A model can forget it, read two rules that disagree, or
never see it. Subagents never see the soul or the `## Agent:` section, because
both live only in the top-level system prompt
(`src/infrastructure/terminal/manager.ts:786`).

Workshop already writes a per-session Claude Code settings file with hooks
(`writeHookSettings`, `src/infrastructure/terminal/launcher-builders.ts:30`).
One of them, `scripts/pr-create-hook.mjs`, turns a skill rule ("open PRs only
through submit-for-review") into a hard check. This proposal applies the same
idea to every guideline that a program can check.

**Guardrail**: a guideline enforced by code instead of prose. The code can be a
forge setting, a tool config, Workshop's own MCP server, or a Claude Code hook.
Each Guardrail names the prose it replaces.

## Problem

1. **Advisory rules fail silently.** "Never `git add -A`", "never
   `--no-verify`", "never mark a todo done", and "resolution, never
   description" each appear in one or more prompts. Nothing stops a model that
   skips them.
2. **Subagents miss the rules.** A Sonnet worker spawned by the Orchestrator
   sees only its own agent file and the prompt it was given. Hooks in the
   session settings do fire for its tool calls (the hook input carries
   `agent_id`), so hooks reach it where prose does not.
3. **The prose contradicts itself.** Hooks cannot fix that; it is settled first.
   - Draft PRs: `soul.md:60` says "as draft — always".
     `templates/skills/submit-for-review/SKILL.md:7` says draft unless the repo
     or session says otherwise. This repo's track instructions say non-draft.
   - Comments: `soul.md:59` allows a one-line comment explaining *why*.
     `senior-node-engineer.md:33` says comments explain *why*.
     `submit-for-review` Rules say "never explain *why*". Ponytail asks for
     `ponytail:` comments that name a shortcut.
4. **Installed copies drift.** `~/.claude/skills/submit-for-review/SKILL.md`
   still names `workshop_transition_issue`, which the template removed. All
   four files in `~/.claude/agents/` differ from `templates/agents/`. A prose
   fix in a template does not reach live sessions until reinstalled.

## Goals

- Every guideline in the soul or a skill that a program can check is enforced
  by the lowest layer that can check it. Its prose shrinks to one line, or is
  removed where the enforcement covers every provider.
- Enforcement reaches subagent tool calls.
- Each conflicting rule has one owner.
- A Guardrail never leaves a session stuck. It rewrites the call, asks the user,
  or denies with a reason that says what to do instead.

## Non-Goals

- Enforcing judgment rules (tone, the YAGNI ladder, scope discipline). These
  stay prose. They are delivered to subagents (see "Prose for subagents"), not
  enforced.
- Guardrails for Gemini, Codex, and Cursor sessions, except where enforcement
  lives in the MCP server or the forge, which all providers share. Claude Code
  hooks apply to Claude sessions only (`writeHookSettings` is called only by
  `buildClaudeLauncher`).
- Sessions not launched by Workshop.
- A Guardrails UI or database table.
- Rules whose source is only a repo's `CLAUDE.md` (300-line files, layer
  imports). Those belong in that repo's lint config. Filed as a separate todo.

## Use the lowest layer

Prefer, in order:

1. **The forge.** Branch protection stops pushes to `main` from every tool and
   person. Confirm it is on for each repo before relying on it.
2. **Workshop's MCP server** (`src/mcp/todo-tools.ts`). A rule about Workshop's
   own tools belongs in the tool schema. It then holds for every provider.
3. **Claude Code permission rules** (`permissions.deny`) for fixed command
   verbs. Prefix rules match `gh pr merge 12` but not `gh -R x pr merge` or a
   command after `cd x &&`. They are a first line, not a complete one.
4. **A hook**, for rules that need the tool arguments, the current branch, or
   session state.

## Inventory

All rules from `soul.md` and the skills, plus the agent rules that a skill
depends on. "Checkable" means a program can decide it from the tool call and
session state.

| # | Guideline | Source | Checkable | Enforcement | On match |
|---|-----------|--------|-----------|-------------|----------|
| G1 | Stage files by name; no `git add -A` / `.` / `commit -a` | submit-for-review | Yes | Hook (Bash) | Deny with reason |
| G2 | Never `--no-verify` / `commit -n` | submit-for-review | Yes | Hook (Bash) | Deny |
| G3 | Never push to `main`/`master`/`develop` | submit-for-review | Yes | Forge protection + hook (Bash, reads current branch) | Deny |
| G4 | Open PRs only via submit-for-review | submit-for-review | Yes | Exists: `pr-create-hook.mjs`; switch to marker file | Deny |
| G5 | Draft vs non-draft | soul:60, submit-for-review | Not needed | Settled in prose (see below); G4 already routes every PR through the skill | — |
| G6 | Never merge a PR | pr-review, ship, steward | Yes | `permissions.deny`: `Bash(gh pr merge:*)`, `Bash(tea pulls merge:*)` | Deny |
| G7 | pr-review never posts to the forge | pr-review skill + agent | Yes | Hook (Bash), pr-review sessions only | Deny |
| G8 | Todo goes to `done` only via `/done` | submit-for-review, done | Yes | Hook on `workshop_update_todo`, reads a `/done` marker | Deny |
| G9 | Summary in `resolution`, never `description` | background-agent prompt, submit-for-review | Yes | MCP server rejects `description` from agent sessions | Error text |
| G10 | Never delete a todo | done | Yes | MCP server: drop `workshop_delete_todo` from agent sessions | Tool absent |
| G11 | Orchestrator passes `model` on every Agent call | orchestrator | Yes | Hook (Agent), Orchestrator sessions only | Rewrite: add `model: sonnet` |
| G12 | Verify before declaring done | soul Work Ethic | Partly | Hook: Edit/Write sets a dirty marker, a check command clears it, Stop reads it | Block stop once per prompt |
| G13 | Don't push unless instructed | soul:58 | No (needs user intent) | Hook (Bash `git push`) in interactive sessions | Ask |
| G14 | Don't add dependencies without reason | soul:61 | Partly | Hook (Bash `npm/pnpm/yarn add\|install <pkg>`) | Ask |
| G15 | Linear: no emoji, em dash, curly quotes | linear | Yes | Hook (Linear `save_issue`) | Rewrite to ASCII |
| G16 | PR body is current state, no history | submit-for-review | No (judgment) | Stays prose; pr-review Pass 3 checks it | — |
| G17 | Comment policy | soul, senior-node, submit-for-review | No | One sentence, delivered to subagents | — |
| G18 | YAGNI ladder, scope discipline | soul, ponytail | No | Stays prose | — |
| G19 | Tone and report format | soul | No | Stays prose | — |

G13 and G14 use `ask`. In an interactive session the user approves in the
terminal, which Workshop already surfaces as needs-input through its
Notification hook. Background sessions (dispatched from a todo) are told in
their prompt to push and open a PR, so G13 is off for them.

## Design

### Settle the conflicts first

- **Draft PRs.** Delete the rule from `soul.md:60`. `submit-for-review` keeps
  its "draft unless the repo or session says otherwise" rule and becomes the
  only owner. No hook: G4 already forces every PR through the skill, so the
  skill is the one place the flag is chosen. A per-repo setting is deferred
  until a written policy line in track context proves insufficient.
- **Comments.** One sentence replaces all three versions: "Comment only what
  the code cannot say: a required directive, a hidden invariant, or a
  `ponytail:` shortcut marker. One line." It lives in the soul and in the
  subagent prose (below). Remove the other versions from `submit-for-review`
  and `senior-node-engineer.md`.

### MCP server rules (G9, G10)

`writeWorkshopMcpConfig` already passes `WORKSHOP_API_URL` to the MCP server.
It also passes `WORKSHOP_SESSION_KIND=agent`. When that is set:

- `workshop_update_todo` returns an error if `description` is present:
  "Put this in `resolution`; the description is the user's brief."
- `workshop_delete_todo` is not registered.

Interactive sessions where the user is typing do not set it and keep both.
This works for every provider, with no hook.

### One guard script for hooks

Add `scripts/guard-hook.mjs`. It reads the hook input from stdin, runs the
rules for that event, and prints a decision. It follows the existing hook
scripts: no dependencies, a 5-second timeout, fail open on error so a bug never
blocks a session. On any error it appends one line to
`<sessionDir>/guard-errors.log`, so a dead guard is visible.

Rules are plain functions in `scripts/guard-rules.mjs`:

```js
// returns null to pass, or { deny | ask: reason } or { input: rewrittenToolInput }
export const preToolUse = [noAddAll, noSkipHooks, noPushProtected, ...];
```

No rule DSL. Each rule is a few lines and has its own test.

**Shell commands.** Bash rules first strip quoted strings and heredoc bodies
from the command, so `git commit -m "never git add -A"` does not match. They
then split on `&&`, `;`, `|`, and newlines, and test each part. G3 reads the
current branch with `git rev-parse --abbrev-ref HEAD` in the hook's `cwd`
when a push names no branch.

**Session state uses marker files, not the transcript.** Hooks for one session
share `session_id`, including subagent calls. The guard keeps markers in
`<sessionDir>/guard/`:

- `skill-submit-for-review`: written by a PostToolUse hook on `Skill` when
  that skill runs. G4 checks for it. This replaces the transcript scan, so G4
  now applies to subagents.
- `done-requested`: written by a UserPromptSubmit hook when the prompt starts
  with `/done`. G8 checks for it.
- `dirty`: written by PostToolUse on `Edit|Write|MultiEdit`; removed by
  PostToolUse on Bash when the command runs the repo's test, typecheck, lint,
  or build script (`npm test`, `npm run typecheck|lint|build`, `make test|lint`,
  `go test`, `pytest`). G12 checks for it.
- `stop-blocked`: written when G12 blocks; removed on the next
  UserPromptSubmit. So G12 blocks at most once per user prompt.

Markers are deleted by the existing SessionEnd hook.

**Scope.** Workshop knows which agent a top-level session runs, because the
launching route pastes it in (`todo-routes.ts:312`, `pr-review-routes.ts:336`,
`api.ts:830`, `task-scheduler.ts:149`). Each of those passes
`agent: agent.name` into `CreateSessionOptions`. `writeHookSettings` puts it in
the guard command as `WORKSHOP_AGENT=<name>`, the same way it passes
`WORKSHOP_SESSION_ID`. For a subagent, the hook input's `agent_type` names it.
G7 runs when either is `pr-review`; G11 when `WORKSHOP_AGENT` is
`Orchestrator`.

**Registration.** One entry per event, each with a matcher, appended to the
existing hook lists, never replacing them:

| Event | Matcher |
|-------|---------|
| PreToolUse | `Bash\|Agent\|Task\|mcp__workshop__workshop_update_todo\|mcp__.*[Ll]inear.*save_issue` |
| PostToolUse | `Skill\|Edit\|Write\|MultiEdit\|Bash` |
| UserPromptSubmit | none |
| Stop | none |

Read, Grep, and Glob never start the guard. The Stop entry is added outside
the `skipActivityHooks` branch so scheduled `--print` runs get it too.

**Stop and the activity hook.** When G12 blocks a stop, the session keeps
working, but the activity hook has already reported `idle`. The guard calls
`session-activity-hook.sh working` before returning its block, so the
dashboard is right.

**Loop breaker.** If the same rule denies three times in one session, the guard
stops denying for that rule, logs it, and returns `ask` instead. A bad rule
then costs one prompt, not a stuck background agent.

### What each event returns

- PreToolUse: `permissionDecision: deny | ask` with the reason, or
  `updatedInput` for rewrites (G11, G15).
- PostToolUse and UserPromptSubmit: no decision; they only write markers.
- Stop: `decision: block` with the reason.

### Prose for subagents

Judgment rules cannot be enforced, but they can reach subagents. Add a
SubagentStart hook that injects `templates/guidelines/subagent.md` as
`additionalContext`. Ponytail uses the same mechanism. The file holds the
comment sentence, scope discipline, and "verify before you report back". It
replaces nothing in the soul; it fills the gap in Problem 2.

## Alternatives Weighed

- **Keep prose, tighten wording.** Does nothing for subagents or for
  conflicting rules.
- **A rule DSL with one dispatcher** (the first draft of this doc). Fifteen
  rules looked like they needed one. After moving G9 and G10 to the server, G6
  to permissions, and G5, G16 and G17 to prose, about ten small functions remain,
  and plain functions with tests are less code than a schema.
- **One script per rule**, like `pr-create-hook.mjs`. Each adds a Node start
  per matching call. One guard script costs one start per event.
- **Hooks in agent and skill frontmatter.** Claude Code runs these only while
  that agent or skill is active. Workshop pastes agents into the system prompt
  instead of launching them with `--agent`, so frontmatter hooks would fire
  only when the agent runs as a subagent. Worth using for skill-scoped rules
  later, but they do not cover top-level sessions today.
- **`type: "prompt"` hooks** (an LLM judges the stop). Could cover G16 and G17.
  They cost a model call per stop and give different answers on the same
  input. Kept as a later option, off by default.
- **Settings page and table for rules.** One user, who merges his own PRs.
  Not needed yet.

## Risks

- **False positives.** A wrong deny makes an agent retry. Mitigations: quoted
  text is stripped before matching, every rule has pass and deny tests, and
  the loop breaker downgrades to `ask` after three denies.
- **Shell regexes can be bypassed** (`sh -c`, variables). The guard stops
  mistakes, not a determined model. Forge branch protection stays the real
  control for G3. The model can also edit `scripts/guard-rules.mjs`; review
  catches that, a hook cannot.
- **Fail open hides failure.** Mitigated by `guard-errors.log`. A test loads
  the rules module and runs one denied input, so a syntax error fails CI.
- **G12 misses unusual check commands.** It then blocks once, and the second
  stop goes through.
- **`permissions.deny` behaviour under auto mode.** Deny rules should apply in
  every permission mode. Verify on the installed Claude Code before relying on
  G6.

## Open Decisions for the Owner

1. G13: should "don't push unless instructed" `ask` in interactive sessions,
   or be dropped as noise?
2. Template drift (Problem 4): symlink installed skills and agents to the
   templates, or add a re-sync action? Prose edits from this work reach live
   sessions only after one of these.
3. Do you want the CLAUDE.md lint rules (300 lines, layer imports via ESLint's
   built-in `max-lines` and `no-restricted-imports`) filed as their own todo?

## Detailed Implementation Plan

Units land in order; each is one PR and leaves `main` working.

### Unit 1: Prose fixes (no code)

| File | Change |
|------|--------|
| `soul.md` | Modify: delete line 60 (draft rule); replace line 59 with the comment sentence |
| `templates/skills/submit-for-review/SKILL.md` | Modify: replace the comment rule with the comment sentence |
| `templates/agents/senior-node-engineer.md` | Modify: same |

### Unit 2: MCP server rules (G9, G10)

| File | Change |
|------|--------|
| `src/infrastructure/terminal/launcher-builders.ts` | Modify: `writeWorkshopMcpConfig` takes `sessionKind` and sets `WORKSHOP_SESSION_KIND` in `env` |
| `src/mcp/todo-tools.ts` | Modify: reject `description` and skip registering `workshop_delete_todo` when the kind is `agent` |
| `buildClaudeLauncher` and the other provider launchers | Modify: pass `sessionKind: 'agent'` when the session was dispatched from a todo or a schedule (`options.todoId` or `isScheduled`), otherwise `'user'` |
| `tests/mcp/todo-tools.test.ts` | Create or extend: both cases |
| `launcher-builders.ts` (`appendBackgroundInstructions`), `src/infrastructure/persistence/database.ts` (default template, ~932) | Modify: cut "never the description" to nothing; the server now says it |

### Unit 3: Guard script with git rules (G1, G2, G3, G4 marker)

| File | Change |
|------|--------|
| `scripts/guard-hook.mjs` | Create: stdin to rules to stdout; error log; loop breaker |
| `scripts/guard-rules.mjs` | Create: G1, G2, G3; marker writer for `Skill` |
| `scripts/pr-create-hook.mjs` | Modify: check the marker file instead of the transcript; keep the "skill installed" precondition; drop the subagent skip |
| `src/infrastructure/terminal/launcher-builders.ts` | Modify: register the guard per the Registration table, appended; pass `WORKSHOP_AGENT` |
| `src/domain/terminal/manager.ts` | Modify: add `agent?: string` to `CreateSessionOptions` |
| `todo-routes.ts`, `pr-review-routes.ts`, `api.ts`, `task-scheduler.ts` | Modify: pass `agent: agent.name` |
| `scripts/session-end-hook.sh` | Modify: delete `<sessionDir>/guard/` |
| `tests/scripts/guard-hook.test.ts` | Create: deny and pass per rule, including quoted-text and chained-command cases; malformed input exits 0 silently |
| `tests/scripts/pr-create-hook.test.ts` | Modify: marker-based fixtures |
| `tests/infrastructure/launcher-settings.test.ts` | Modify: new entries, existing entries untouched |
| `templates/skills/submit-for-review/SKILL.md` | Modify: drop the git rules G1 to G3; one line: "Workshop hooks enforce the git rules; follow the reason if one fires." |

### Unit 4: Session rules (G6, G7, G8, G11, G12, G13, G14, G15) and subagent prose

| File | Change |
|------|--------|
| `scripts/guard-rules.mjs` | Modify: add the rules and markers |
| `launcher-builders.ts` | Modify: `permissions.deny` for G6; UserPromptSubmit, Stop, SubagentStart entries |
| `templates/guidelines/subagent.md` | Create |
| `tests/scripts/guard-hook.test.ts` | Modify: one deny and one pass per rule; Stop blocks once per prompt |
| `soul.md`, `templates/skills/done/SKILL.md`, `templates/agents/orchestrator.md` | Modify: cut prose now enforced, keep one line naming the hook |

### Verification for every unit

- `npm test` and `npm run typecheck`.
- Launch a Workshop session, run one denied command and one allowed command,
  and confirm the reason reaches the model and the allowed command shows no
  hook output.
- For Unit 3 and later: spawn a subagent and confirm G1 denies inside it.
