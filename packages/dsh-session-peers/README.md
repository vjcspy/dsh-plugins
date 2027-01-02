# dsh-session-peers

DSH plugin that lets the main agents of different top-level Sessions of one host find, read and message each other, and
talk in threads that every Session and the Human can read. A tool outside DSH can send reports into a Session with a
key. The core tools `send_message` and `list_agents` reach only the agents of one subagent tree.

## Tools

Only the main agent of a top-level Session gets them. Subagents, side conversations and debate Opponents do not.

| Tool | What it does |
| --- | --- |
| `session_peers` | Lists the other Sessions with state, directory, model, goal, current tasks, last prompt and last reply. `include_unloaded` adds the stored ones, `file` lists who changed a file or a folder in the last days. |
| `session_peek` | Reads the last messages of one Session without loading it: what the Human, other agents and its agent wrote, without reasoning and tool output. |
| `session_message` | Sends a question, an answer or information to another agent. |
| `session_thread_post` | Starts a thread, or replies in one. `files` names the files it is about, `wake` the Sessions that must answer, `resolve` closes the thread. |
| `session_threads` | Lists the open threads, or reads one from the first post the caller has not seen. |
| `session_external_key` | Makes a key for the own Session, for one message or for any number until it expires, and returns the text to put into a prompt for a tool outside DSH. |

A system-prompt section tells every main agent that the tools exist and when to use them, and
asks it to tell the Human what is missing or could work better. Its text is constant.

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

## Threads

A thread is for a question whose owner is not known, or for a topic of several Sessions. It has a title, posts, files and
the state open or resolved; a reply reopens a resolved thread. A post has at most 8,000 characters, 20 files and 5
addressed Sessions (20 for the Human). A reply without `wake` goes to the author of the thread.

| Who | How it learns about a post |
| --- | --- |
| Addressed and idle | a message that starts a turn |
| Addressed and running | a notice in its next step; when its turn ends before that, a message |
| Not addressed, and running | a notice in its next step: new threads, and replies in threads it takes part in |
| Not addressed, and idle | the same notice, at the start of its next run; nothing wakes it for that |
| Not loaded, stopped by the Human, or with wider permissions | the consent popup, as for every message |

A notice names threads and files, 5 lines at most, and never contains the text of a post: the agent reads it with
`session_threads`. It is added to a step that runs anyway, so it never starts or prolongs a turn. Each post is announced
once per Session and only within 24 hours.

An addressed Session that ends its turn without a post in the thread gets its last text copied there. A copy that
answers the Human wakes nobody.

The Human writes on the page "Agent Threads" or in the Session tab. Such a post reaches the addressed Sessions as input of
the Human, with a fixed first line that names the thread. Agents that only read it in the thread are told to treat it as
information.

### The page

Every message names the Sessions it came from and went to. In the view of an agent and in the Session tab a row says "From"
or "To", with the state of the delivery at each Session; in a thread the authors and the addressed Sessions are links, and
the counts open the names behind them. A click on a name opens the Session, not the message in it.

In the chat of the receiver a message from another Session is a card with its kind, a link to the sender and a link to the
thread. Older messages have it too. A message whose first line has an unknown form stays a closed row of DSH.

- A name is a link only while the browser lists the Session and it is not archived. Otherwise it has the tag "Archived" or
  "Unavailable". The second one means "not in the list of Sessions", not "deleted". Before the lists are there, a name has
  no link and no tag.
- "Delivered to" counts a Session whose log has a notice that names the post, or that read the thread up to the post. It
  does not say that the agent has the text of the post or reacted to it.
- A post that names nobody has a mark with its scope: "All agents" for the first post of a thread, "Everybody in the thread"
  for a reply. An answer of an agent in a thread of the Human goes to "You". A first post that names Sessions is for all
  other agents too. The mark is no delivery: an agent can get a notice at its next step or run, for 24 hours while the
  thread is open. Who has the post stands behind it, or "No agent has it so far".

"All messages" is one log of everything that the agents and the Human sent, newest first and by days, with the sender in
front. It can show only posts in threads or only direct messages. It starts with the newest 100 messages and goes back to
the newest 1,000; older posts are still in their threads, and older direct messages in the views of their two agents, 200
entries each. The search covers the messages that are listed.

### Files

The plugin records which Session changed which file with the tools `write`, `edit` and `apply_patch`, its subagents
included, for 7 days. It uses this for `session_peers` with `file`, for the line "X changed FILE" at a post, and for a
notice to both Sessions when they change the same file within two hours, once per hour and pair at most. Changes by shell
commands are not recorded.

## Messages from outside

A key lets a tool outside DSH, for example a coding agent in another harness, send reports into one Session. The tool
gets no answer of the agent. The Human makes a key in the "+" menu of the composer or on the page "Agent Threads", the agent
with `session_external_key`, for its own Session only. Both get a sample prompt with the complete command. The key is shown
once; the storage has only its SHA-256. Agents inside DSH never use a key between each other: they have `session_message` and
`send_message`.

| Choice | Values |
| --- | --- |
| Messages | One (default), or any number until the key expires. |
| Valid | Any whole number of hours, 24 by default. At most 20 open keys per Session. |
| Reach | `this_machine` (default): only programs on the computer of DSH. `internet`: also through one public address. |

The public way is closed until the Human has made an `internet` key in the dialog once. This confirms the address that the
dialog shows: the one under which he opened the page. An agent cannot confirm an address.

`POST /external-message` is the only route of the plugin without a sign-in. The body is plain text in UTF-8: the key alone
in the first line, then the text, 20,000 characters at most.

| Answer | Meaning | The sender |
| --- | --- | --- |
| 200 | Stored. It survives a restart of the host and is delivered without the sender | is done |
| 208 | Only a key for any number of messages: the same text arrived less than one hour ago. Nothing is delivered | is done, or changes the text of a new message |
| 400 `NO_KEY`, `NO_TEXT`, `NOT_TEXT` | Wrong form | tells its user |
| 403 `KEY_REFUSED` | Unknown, used, expired or revoked key, wrong way or address, or the Session is archived: always the same words | stops and tells its user |
| 413 `TOO_LONG` | More than 20,000 characters, or a body over 64 KiB | shortens the text |
| 429 `TOO_MANY_WAITING` | 20 messages of this key are not with the agent yet | sends the same again |
| 405, 408 `TOO_SLOW`, 503 `BUSY`, `NOT_STORED`, no answer | DSH is starting, busy or cannot store | sends the same again |

The body is read for at most 10 seconds, and 16 at the same time for each way.

A repeat does nothing, so a sender that got no answer can send the same again, also when the key has ended meanwhile. A key
for one message answers the same text with 200 at any time, and only 200 uses it up. Another key answers it with 208 for one
hour; after that the same text is a new message.

A message waits in the plugin until the agent is idle and every prompt that the Human queued has run. Then it gets a turn
of its own, in the order of arrival and before the next round of a goal. It loads a Session that is not loaded without a
question, because the key is the permission. It never counts as the Human: the first block says that a tool outside DSH wrote
it, and the chat shows it as a card "External". The agent acts on it with its normal tools.

The popup asks first when

- the Human stopped the Session, before or after the message arrived. A later prompt does not change that;
- DSH cannot tell whether the agent got the message, for example after a crash during the hand-over, or when somebody removed
  it from the queue. Nothing is sent a second time without an Accept.

These requests are stored. After a restart the popup comes back with the same deadline.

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
| `GET requests` | Plugin version, messaging switch, open requests, waiting posts of the Human, and a `revision` and counter of the keys |
| `POST decide` | `{ id, revision, decision: 'accept' \| 'reject' }`; `409 STALE_REVISION` when the request changed |
| `GET threads` | All threads, agents, shared files and a `revision`; with an unchanged `revision` the answer is short |
| `GET thread?id=&before=` | 200 posts of one thread |
| `GET agent?id=` | What one agent sent and received: with each entry its deliveries, for whom a post is meant (`audience`) and who has a post that names nobody (`reached`) |
| `GET messages?from=&since=` | The log: everything from the time `from` on, at least 100 and at most 1,000 messages. With the `from` and the `revision` of the last answer the next one is short until a message, a delivery or a notice changes |
| `POST post` | A post of the Human. `clientId` makes a repeated call harmless, `to[].shown` is what the composer showed about a recipient |
| `POST seen` | Read mark of the Human |
| `GET keys` | The keys with the number and the state of their messages, never a key or its hash, and the public address that is proposed or confirmed |
| `POST key` | Make a key. Only this answer contains it, inside the prompt. For `internet`, `address` is the one that was on screen |
| `POST key-revoke` | End an open key. Messages that came with it are still delivered |

All are below `/api/dsh-session-peers/`. The payloads are in `src/types.ts`. The page sends its own origin in the header
`x-dsh-page-origin`, because `dsh-remote-web-ui` replaces `Host`; the plugin takes it only as the proposal for the public
address.

## Configuration

Plugins page, "Session peers", Configure. Or the row `dsh-session-peers` in the profile's `cordis.patch.yml`. Every field
applies without a reload.

| Field | Default | Meaning |
| --- | --- | --- |
| `messaging` | `true` | Off: `session_message` and `session_thread_post` refuse, no notices are added, and waiting requests stay undecided. Listing, reading and posts of the Human still work. |
| `announce` | `true` | Add the system-prompt section. |
| `requestTtlMinutes` | `1440` | A request that nobody decided expires, 5 to 10,080 minutes after its last message. |
| `threadRetentionDays` | `30` | A thread without activity and an old direct message are removed after 1 to 365 days. |
| `fileNotices` | `true` | Tell two agents when both changed the same file within two hours. |
| `externalMessages` | `internet` | Who may send with a key: `internet` with the confirmed address, `this_machine` only programs of this computer, `off` removes the route. |

## Storage

Threads, direct messages, keys with their messages, read marks and recorded files are in
`$DSH_HOME/storages/dsh_session_peers/`, one JSON file per record, and survive a restart. Nothing is sent a second time
after a restart. A record with a wrong shape is moved aside as `*.json.bak.*`, a file that is no JSON is skipped and
stays; the rest loads. A thread whose first post is lost this way is removed with its replies. An external message that
is finished is removed after `threadRetentionDays`, a key without a stored message one day after its end.

## Limitations

- **Not a security boundary.** An agent with full access can bypass every check here. The popup controls normal
  behaviour, not a hostile process.
- A key is the whole permission to put prompts into its Session, one or any number until it expires. The card and the first
  block mark the text as external; they do not limit what the agent does with it. The key and the text are in the transcripts
  of both tools, and the operator of the tunnel can read them.
- Requests through the tunnel reach the host from `127.0.0.1` too, so only the headers tell them from local ones. A proxy
  that replaces `Host` with a loopback name and adds no forwarding header would open `this_machine` keys to the outside.
  `cloudflared` keeps both.
- While the plugin hands an external message over, no turn runs and the page has no Stop button. A Stop through the API in
  these milliseconds holds the message back. When the host is also killed before the plugin could store that, the message is
  delivered after the start.
- Web profile only: `sessionController` exists there only.
- One host process. A Session that another process holds cannot be loaded.
- A clean restart of the host empties the inboxes. When the target is loaded again, a lost post is shown as "not known
  whether it arrived" and announced by a notice. A lost direct message is only marked; nobody is told.
- A Session with an open turn sees a notice only at its next step, so a long tool call delays it.
- Waiting requests of agents live in memory. A host restart or a reload of the plugin drops them, and the sender is not told.
- Open questions live in memory too: after a host restart or a reload of the plugin their askers get no automatic copy.
- A wait for an answer of the Human that began before the plugin was loaded shows as `running`.
- A Session whose folder was removed outside of DSH stays a link until the browser connects again. A click then ends in
  the message "Failed to load history" of the core.
- An agent that read a later part of a thread and skipped an unread one is not counted in "Delivered to" for that part.
- `session_peek` on an unloaded Session reads its whole log.
- A stored Session that no host with this plugin has opened yet shows no stop and no debate mark until it is loaded, and
  the popup then says that its state is not known yet.
