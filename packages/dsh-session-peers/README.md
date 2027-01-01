# dsh-session-peers

DSH plugin that lets the main agents of different top-level Sessions of one host find, read and message each other. The
core tools `send_message` and `list_agents` reach only the agents of one subagent tree.

## Tools

Only the main agent of a top-level Session gets them. Subagents, side conversations and debate Opponents do not.

| Tool | What it does |
| --- | --- |
| `session_peers` | Lists the other Sessions with state, directory, model, goal, current tasks, last prompt and last reply. `include_unloaded` adds the stored ones. |
| `session_peek` | Reads the last messages of one Session without loading it: what the Human, other agents and its agent wrote, without reasoning and tool output. |
| `session_message` | Sends a question, an answer or information to another agent. |

A system-prompt section tells every main agent that the tools exist and when to use them. Its text is constant.

An agent may read and message every Session of the host, across workspaces and model providers. There is no limit on the
number of exchanges. Stop on a Session ends a loop: nothing wakes it again without the Human.

## Delivery

| Target | Message | Runs |
| --- | --- | --- |
| idle | any | at once, in its own turn |
| running | default | in its own turn, after the current one |
| running | `urgent` | in the next step of the current turn |

An urgent message that enters a turn the Human started runs with the authority of that turn, for example for the goal
tools. `queued` means that the message is in the inbox of the target, neither read nor answered.

Every message says its `kind`: `question` expects an answer, `answer` answers a question of the other Session, `info`
expects none. The first block the receiver reads says who writes and, for a question, how to answer.

Messages are send and forget: an agent never waits for an answer. Every result of `session_message`, `queued` or
`awaiting_human`, has the constant field `next` that says so. The answer comes as a new message, normally in a turn of its
own.

No question stays without an answer. When the target ended its turn normally, has no running subagent and wrote nothing to
the asker, the plugin sends the asker a copy of the last text of that turn, at most 4,000 characters, marked as an
automatic copy. It goes the same way as every message, so it can need the consent of the Human too. After a Stop or an
error the question stays open until the next normal end. Only a question causes a copy, so there is no loop.

## When the Human must accept

A popup asks before a message goes to a Session that

- is not loaded,
- was stopped by the Human (archive, goal pause and a few integrations count as a Stop), or
- has wider file permissions than the sender.

The popup shows the full messages with their kind, the permission of the target and how many inputs wait there already.
The sender gets `awaiting_human` at once and goes on working. Further messages of the same sender join the request, 10
at most. Accept covers exactly what the popup showed: after a change it asks again. Closing the popup decides nothing; a
button in the corner brings it back. The sender is told about a rejection, an expiry and a failure, and is not woken for
it.

Every *owner* of the host can see and decide the requests: a signed-in browser, a paired phone, and an API client with
the launch token. A decision is the consent of an authenticated owner, not proof of a click in a browser. Other
principals, such as a LiveShare viewer, get 403.

| Route | Purpose |
| --- | --- |
| `GET /api/dsh-session-peers/requests` | Plugin version, messaging switch and the open requests |
| `POST /api/dsh-session-peers/decide` | `{ id, revision, decision: 'accept' \| 'reject' }`; `409 STALE_REVISION` when the request changed |

## Configuration

Plugins page, "Session peers", Configure. Or the row `dsh-session-peers` in the profile's `cordis.patch.yml`. Every field
applies without a reload.

| Field | Default | Meaning |
| --- | --- | --- |
| `messaging` | `true` | Off: `session_message` refuses, and waiting requests stay undecided. Listing and reading still work. |
| `announce` | `true` | Add the system-prompt section. |
| `requestTtlMinutes` | `1440` | A request that nobody decided expires, 5 to 10,080 minutes after its last message. |

## Limitations

- **Not a security boundary.** An agent with full access can bypass every check here. The popup controls normal
  behaviour, not a hostile process.
- Web profile only: `sessionController` exists there only.
- One host process. A Session that another process holds cannot be loaded.
- Waiting requests live in memory. A host restart or a reload of the plugin drops them, and the sender is not told.
- Open questions live in memory too: after a host restart or a reload of the plugin their askers get no automatic copy.
- A wait for an answer of the Human that began before the plugin was loaded shows as `running`.
- `session_peek` on an unloaded Session reads its whole log.
- A stored Session that no host with this plugin has opened yet shows no stop and no debate mark until it is loaded, and
  the popup then says that its state is not known yet.
