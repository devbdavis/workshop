# EGM Review: guidelines-as-hooks.md

Target: [guidelines-as-hooks.md](guidelines-as-hooks.md).
Run: background session, no owner present. `egm-brainstorm` was skipped because
its gates need live answers; the inventory of soul and skill rules served as
the brief. The five reviewers ran in parallel in fresh contexts on the first
draft. Stages were not run in sequence, and there was no re-audit.

Reviewers: zoom-out, inventive catalyst, comprehension, design critic, and
codebase details (scored against the implementation-readiness standard).

## Consolidated actions

| Pri | Finding | Raised by | Resolution |
|-----|---------|-----------|------------|
| 🔴 | `writeHookSettings` cannot know the session's agent; `CreateSessionOptions` has no agent field | codebase | FIXED: add `agent` to `CreateSessionOptions`, set it in the four routes that paste `## Agent:` |
| 🔴 | `draftPrs` has no home; one flag is undefined for multi-repo tracks; `tea` has no `--draft` flag | codebase, design, catalyst, zoom-out | FIXED: no setting, no hook. Draft rule deleted from soul; submit-for-review owns it; G4 already routes every PR through it |
| 🔴 | The comment rule moved to the soul, which subagents (the code writers) never see | catalyst | FIXED: SubagentStart hook injects `templates/guidelines/subagent.md` |
| 🟡 | G8, G9 and G10 police Workshop's own MCP tools from a hook | catalyst | FIXED: G9 and G10 move into the MCP server (works for all providers); G8 stays a hook, using a `/done` marker |
| 🟡 | Transcript sniffing is fragile, unreliable for subagents, and grows with session length | design, catalyst, comprehension | FIXED: marker files keyed by session |
| 🟡 | Bash regex matches quoted text (commit messages, PR bodies); misses `git -C`, `commit -a`, `HEAD:main` | design, codebase | FIXED: strip quotes and heredocs, split chained commands, read current branch for G3 |
| 🟡 | No matcher means Node starts on every tool call; latency claim was wrong | zoom-out, design, catalyst | FIXED: matcher table per event |
| 🟡 | Stop block races the activity hook's `idle`; Stop and PostToolUse are assigned, not appended | design, codebase, catalyst | FIXED: guard reports `working` on block; entries appended outside `skipActivityHooks` |
| 🟡 | The override env var cannot change mid-session | design, catalyst, comprehension | FIXED: removed. G13 and G14 use `ask`; the loop breaker downgrades a misfiring rule to `ask` |
| 🟡 | One dispatcher fails open silently on any bug | design, catalyst | FIXED: error log, plus a test that loads the rules module |
| 🟡 | Rule DSL is over-built; the schema could not express half the rules | zoom-out, design, catalyst | FIXED: plain functions |
| 🟡 | `permissions.deny` claim was factually wrong (prefix rules do match `git push -u origin main`) | design | FIXED: reasoning restated; G6 uses `permissions.deny`; G3 needs the hook because a bare `git push` names no branch |
| 🟡 | Provider scope not stated; deleting soul prose removes it from Gemini, Codex and Cursor | design, catalyst, codebase | FIXED: Non-Goal added; soul prose is cut only where enforcement covers all providers |
| 🟡 | Soul rules missing from the inventory (push unless instructed, PR unless instructed, dependencies) | catalyst, zoom-out | FIXED: G13 and G14 added. The "PR unless instructed" rule is covered by G4 |
| 🟡 | Scope crept into CLAUDE.md lint rules and tool config | zoom-out | FIXED: moved to Open Decision 3 as a separate todo |
| 🟡 | G15 (PR-body phrase list) is a judgment rule dressed as a pattern | catalyst, zoom-out | FIXED: stays prose (now G16); pr-review checks it |
| 🟡 | G11 and Linear deny where a rewrite would do | catalyst | FIXED: `updatedInput` rewrites |
| 🟡 | Background instructions live in two places (code and the DB template) | codebase | FIXED: Unit 2 names both |
| 🟡 | Tests were in the wrong location; existing launcher test not listed | codebase | FIXED: `tests/scripts/`, launcher-settings test listed |
| 🟡 | Undefined terms: track, background session, transcript, `/done` | comprehension | FIXED: Overview and Scope define the ones still used |
| 🟢 | Agent and skill frontmatter hooks not weighed | design | FIXED: in Alternatives; they do not cover top-level sessions today |
| 🟢 | `type: "prompt"` hooks for judgment rules | catalyst | NOTED: Alternatives, off by default |
| 🟢 | The model can edit the guard rules itself | catalyst | NOTED: Risks |

## Contested

| Finding | Raised by | Why not applied |
|---------|-----------|-----------------|
| Cut G12 (verify before done) as too heuristic | zoom-out | It is a soul rule, and the owner asked for soul rules specifically. The marker design removes the transcript heuristic, and it blocks at most once per prompt |
| Leave `pr-create-hook.mjs` untouched | zoom-out, catalyst | It stays a separate script. It changes only to read the marker, which lets it cover subagents. Its "skill installed" precondition is kept |
| Use ESLint `max-lines` for the 300-line rule | catalyst | Agreed, but this is a CLAUDE.md rule, which is out of scope. It goes into the separate lint todo |
