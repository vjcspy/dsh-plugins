# dsh-request-retry-fallback

Host-only DSH plugin: a last-resort, delayed retry of a model request whose failure no other recovery listener
retried.

Some provider failures end the turn although a fresh request would usually succeed. The motivating case is
`dsh-opencode-go`'s `AMBIGUOUS_DELIVERY` (`WebSocket delivery uncertain. Check this turn before retrying.`): the
provider's default `retryableCodes` omit it, so the stock `llm-retry` declines it, the turn ends with an error, and the
composer's "Continue generating" action stays hidden. This plugin waits a fixed delay and re-runs the request inside the
same open turn and step, for a top-level Agent and for every native child Agent alike.

## Behaviour

The plugin registers one untagged `agent/request-finish` waterfall listener on its root context. Scope-filtered dispatch
admits it for every native `ReactLoopAgent`: top-level Sessions, subagent children, workflow `agent()` children and team
members.

The event fires for every finished request attempt. A finish other than `error` or `aborted` goes straight to the rest of
the chain. For each failed attempt:

1. **Delegate first.** It calls `await next()` and returns any downstream `{ kind: 'retry' }` unchanged, its
   `beforeResend` callback included, so `llm-retry` and compaction recovery keep priority. An error thrown by `next()`
   propagates unchanged.
2. **Claim only declined failures.** It acts only when the downstream result is not a retry, `failure.code` is listed in
   `codes`, and the provider retry policy is absent or `mode: 'normal'`. It never claims a payload under an `always`
   policy: that backoff belongs to `llm-retry`, and the outcome must not depend on plugin load order.
3. **Respect the budget.** At most `maxAttempts` retries run per (provider, turn, step). After that it logs one warning
   and the failure stays terminal, exactly as without the plugin.
4. **Record, wait, retry.** It appends a durable `llm/retry` record, waits `delayMs`, appends `llm/retry-started`, and
   returns `{ kind: 'retry' }`. The agent loop then prepares a new request for the same open turn and step with the
   locked model selection. No user message is added and nothing new reaches the model transcript.

The chain position comes from a host-only session projection (`dshRequestRetryFallback`) that folds only this plugin's
`llm/retry` records, keyed by the constant `policyKey` `["dsh-request-retry-fallback",1]`, and resets on `step/start`
and `turn/end`. A plugin reload, including one caused by a configuration edit, re-folds the committed log, so the next
failure continues the same chain (same `retryId`, next `retry` number) under the current `maxAttempts`. This keeps the
released Session format's retry chain rules, which the JSONL reader checks when a Session is opened. The `policyKey`
never equals an `llm-retry` key, so `llm-retry`'s own retry budget is untouched.

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `codes` | `[AMBIGUOUS_DELIVERY]` | `LlmFailure.code` values retried when no other listener retries them. An empty list fails activation. |
| `delayMs` | `30000` | Wait before each retried request, in milliseconds (1000 to 600000). |
| `maxAttempts` | `3` | Maximum retries for one failed step (1 to 20). |

The fields are not volatile: edit them in the profile's `cordis.patch.yml` row `dsh-request-retry-fallback`. An edit
reloads the plugin; a wait in progress is cancelled (the failure becomes terminal) and later failures continue the
chain from the log.

## Chat row

The two records reuse `llm-retry`'s event types, so the chat shows the existing "Retrying model request (n/max)" row
with a live countdown while the plugin waits. Both records of one chain share one `retryId`. When a fallback-backed
attempt later fails with a code the stock retry handles (for example `RATE_LIMIT`), both rows can appear in the same
step: `maxAttempts` counts only this plugin's attempts.

## Cancellation

- Stop, archive or any other abort of the turn signal ends the wait immediately; no `llm/retry-started` is written and
  the failure stays terminal.
- Plugin disposal or reload ends the wait the same way. Disposal waits only for the plugin's own waits, never for
  downstream recovery it does not own.
- A user message sent during the wait does not cancel it; the loop consumes the message at the next step or turn
  boundary.

## Limitations

- **Possibly delivered.** `AMBIGUOUS_DELIVERY` means the gateway may have accepted the first request. A retry can
  consume quota twice for one step, and the outcome of the first request stays unknown. The failed attempt dispatched no
  local tool, because tools run only after an `assistant/message` exists.
- **Claude Code children are not covered.** `@deepseek-ai/dsh-subagent-claude-code` children run the Claude Code CLI,
  not the agent loop, so `agent/request-finish` never fires for them.
- **Only failures that reach the waterfall.** A failure before the stream starts (route resolution, for example) or a
  stream that throws mid-iteration never reaches `agent/request-finish`.
- **After `maxAttempts`** the failure is terminal and "Continue generating" stays hidden for codes outside the core's
  continuable set; typing `continue` remains the manual fallback.
- **Pre-stable host API.** `agent/request-finish` and the `llm/retry` record are pre-stable `0.4.0-rc.2` APIs.
  `engines.dsh` is `^0.4.0-rc.2`, so DSH skips the plugin on `0.3` and on `0.5`; re-check it on every baseline bump.

## Build and install

```sh
cd workspaces/k/dsh/deepseek-harness && pnpm install && pnpm run build   # once: types link into it
cd workspaces/k/dsh/dsh-plugins && pnpm install && pnpm run check && pnpm run build
dsh plugin --profile web add file:<abs path>/dsh-plugins/packages/dsh-request-retry-fallback
dsh --profile web --dump-config | grep -A 6 'dsh-request-retry-fallback'
```

Build before `add`: a `file:` install hardlinks the files that exist at install time, so a later rebuild needs
`remove` plus `add`. At runtime `@deepseek-ai/schemastery`, `@deepseek-ai/dsh-brand` and `zod` resolve from the DSH
installation (they are optional peers here and `link:` devDependencies for the type-check).
