# dsh-session-autocompact

DSH plugin that compacts a Session once its estimated context reaches an absolute token limit, and restores the context
that a compaction drops.

DSH compacts by itself only near the context window, about 900,000 tokens for a model with a 1,000,000 window. This
plugin adds one limit for every model (400,000 by default) and exact limits per provider and model. It applies to main
Agents and to native subagents.

## Behaviour

One `agent/pre-step` listener runs in front of every other one.

1. **Limit check.** When a step has something to send, the plugin estimates the context (the Session's current messages
   plus the input claimed for this step) and compares it with the limit of the route in the last request header.
2. **Compaction.** At or above the limit it replaces everything except the last `retainTokens` with a summary written by
   the Session's own model. The request keeps the system prompt, tools, messages and reasoning effort of the
   conversation. Tool results are not pruned first. Core's transaction does the rest: lock, stability check, a check that
   the summary is smaller than what it replaces, log records and chat row. The summary is told to leave out what the
   host sends again by itself: project rules, the root `AGENTS.md`, the skill catalog, and the tool and subagent lists.
   `/compact` uses core's own summary prompt, which has no such instruction. Core's quote of recent messages in the
   checkpoint is off here, because the restore message does that; so is core's repeat of a summary without its oldest
   messages.
3. **Restore.** At the next step that sends a request, after **any** compaction (this plugin's, `/compact`, core's own),
   it adds one message in front of the new input with the items the compaction removed.

**The model summary is mandatory.** A failed, empty or cut summary means no compaction: `compaction/end` records the
error, the Session keeps its full context, and the turn continues. The plugin tries again after the Session has grown by
5% of the limit, at least 10,000 tokens.

### What the restore message holds

In this order, each block only when it was compacted away and only as a whole:

| Block | Bound |
| --- | --- |
| Prompts: the first one and the newest ones | 20,000 tokens, 4,000 each |
| The delegation brief of a subagent | 8,000 tokens |
| Answers to `ask_user_question` | newest 10, 4,000 tokens |
| Last todo list | 2,000 tokens |
| Names or paths of loaded skills | newest 20 |
| Files changed with `edit`, `write` or `apply_patch` | newest 60 |

Each item names its origin and turn, and the message says that it is history, not a new request or approval. Its size
stays below `restoreTokens`, half of the tokens the compaction freed, and the room left below the limit and the context
window (10,000 tokens stay free). A checkpoint gets at most one restore message, within three answers after it.

## Configuration

Plugins page, "Session autocompact", Configure. Or the row `dsh-session-autocompact` in the profile's `cordis.patch.yml`:

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Compact at the limit. The restore message has its own switch. |
| `limitTokens` | `400000` | Limit for every route without an override; at least 30,000. |
| `modelLimits` | `[]` | Exact overrides: `{ provider, model, limitTokens }`. |
| `retainTokens` | `20000` | Recent messages kept word for word. Must be below every limit. |
| `restore` | `true` | Add the restore message after any compaction. |
| `summaryMaxTokens` | `32768` | Output cap of the summary request, reasoning included; at least 8,192. Reloads the plugin. |
| `restoreTokens` | `40000` | Upper bound of the restore message. Reloads the plugin. |

The first five apply to the next step without a reload. Duplicate routes and a limit not above `retainTokens` are
refused. A limit for a base model also covers its per-account variants from `dsh-plugin-subscriptions`
(`~account:<account>:<model>`); the variant ids themselves are refused, because they can name an account.

Avoid limits under 150,000: system prompt, tools, summary, restore message and kept messages can fill more than half of
that, and compactions then follow each other closely.

## Limitations

- **A threshold, not a ceiling.** Not covered: the first request of a Session, the step that switches the model (core
  checks that one), context other plugins add in the same step, and the wait after a failed attempt.
- **Core still acts near the window.** The growth wait covers this plugin only. Above core's own threshold the preset
  engine still runs in the same step and may make its own summary attempts. That is the wanted safety net. For a route
  whose window is close to the limit, core compacts first and the restore message still follows.
- **High reasoning effort can use up the summary's output cap.** Reasoning counts against `summaryMaxTokens`. If
  `compaction/end` reports `max-tokens`, raise it.
- **A route without a declared context window, or with fewer than 8,192 output tokens left,** is not compacted by this
  plugin.
- **After an overflow recovery** the restore message arrives with the next step, so an answer produced by the recovery
  itself does not see it.
- **A compaction can stand without a request behind it** when a later listener rejects or empties the step.
- **Project rules are not in the restore message.** `dsh-project-context` sends them itself after a compaction, from
  version `0.2.2`. With an older version a compacted Session has no project rules, neither here nor in the summary, so
  update that plugin first. The request that core repeats inside the same step after a context overflow has none either;
  the next step has them.
- **Not restored:** goal, approved plan text, running jobs and subagents, and files that were only read. The summary
  covers them.
- **Claude Code children are not covered.** `@deepseek-ai/dsh-subagent-claude-code` never runs the agent loop.
- **Pre-stable host API.** `BasicCompactionEngine.summarize()` may change; `engines.dsh` is `^0.4.0-rc.2`. Re-check on
  every baseline bump.

## Build and install

```sh
cd workspaces/k/dsh/deepseek-harness && pnpm install && pnpm run build   # once: types link into it
cd workspaces/k/dsh/dsh-plugins && pnpm install && pnpm run check && pnpm run build
dsh plugin --profile web add file:<abs path>/dsh-plugins/packages/dsh-session-autocompact
dsh --profile web --dump-config | grep -A 10 'dsh-session-autocompact'
```

Build before `add`: a `file:` install hardlinks the files that exist at install time.

## Credits

The trigger position, the exact `provider/model` override and the fixed 20,000-token tail follow
[`@indexyz/dsh-autocompact`](https://www.npmjs.com/package/@indexyz/dsh-autocompact) (MIT, Copyright (c) 2026 5aaee9).
The summary request follows DSH's own `@deepseek-ai/dsh-compaction-basic` (MIT). No file of either is copied.
