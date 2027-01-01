# dsh-session-retention

Archives chats that are idle for more than 7 days and deletes them for good after more than 14. Pinned chats are
never touched. A *chat* is a top-level Session with all its subagents and side conversations.

Nothing is archived or deleted, and the Session store is not even read, before you have confirmed the first
clean-up on the plugin's Configure page. The confirmation is stored on this machine only.

## Policy

| Field | Default | Meaning |
| --- | --- | --- |
| `autoSweep` | `true` | run the policy on its own, after the first confirmation |
| `archiveAfterDays` | `7` | archive after more than this many days without activity (1 to 3650) |
| `deleteAfterDays` | `14` | delete after more than this many days without activity (2 to 3650) |

All three apply without a restart. If `deleteAfterDays` is not larger than `archiveAfterDays`, one day more than
`archiveAfterDays` is used.

- **Activity** is the last change of a log, or its creation, over the chat and everything under it. Taking a chat
  out of the archive counts too. Reading a chat does not.
- **Before an automatic deletion** a chat also has to be in the archive for the days between both numbers. These
  days count from what the plugin has seen. They start again when its records do not fit to the archive of DSH, and
  for the last archived chat at every start.
- **The first clean-up**, which you confirm, does not wait for these days. It works only on the chats of the preview,
  and skips each one that has changed since.
- **Runs:** three minutes after a start, then every six hours.

## What is kept

- A pinned chat, also when only one of its subagents is pinned. This is the pin of the DSH Session list. The
  "pin" of `dsh-session-workspaces` only records a move by hand and protects nothing.
- A chat in use: a running turn, job or subagent, or an active schedule.
- A loaded chat is archived on time, but deleted only after the next restart of DSH, because nothing unloads a chat.

**Not protected:** chats archived by hand, unfinished goals and Timeline plans, paused schedules, unclosed debates.

To keep a chat, pin it. If it is in the archive, restore it first: show the archived chats in the Session list and
take it out. That works until it is deleted. There is no undo after that.

## Restore a deleted chat from a backup

This needs a copy of `sessions/` in `$DSH_HOME`, for example a `tar`, made while the host was stopped.

1. Stop the host.
2. Copy back the directory of the chat, `sessions/<project>/<session id>`, and the directories of its subagents to the
   same place.
3. Start the host and **pin the chat**. Its files keep their old times, so without a pin the next run archives it, and
   it is deleted again seven days later.

The open chat shows its title. The Session list shows it again only after you have continued the chat.

## What stays on the disk

- Files in `attachments/` and the image cache. They are shared between chats, and DSH never frees them.
- A schedule that was switched on for a chat in the moment of its deletion. Its next run fails visibly.

Rows about a deleted chat in `session_projcache` and `dsh_session_workspaces` are removed. If that fails, the page
shows "Clean-up pending" and the next run tries again.

## How a chat is deleted

1. A note with the members and their directories is stored, so that a crash can be settled later.
2. First clean-up only: a chat that is not in the archive yet is archived.
3. The delete lock of core is taken for every member, the chat itself first. While it is held, nobody can load or
   write these Sessions.
4. Every log must be unchanged since the scan.
5. `unarchiveSession` is called. Core waits for the plugin's listener inside its write queue, so no pin, restore or
   archive can come in between. The listener looks again at use, pins, loaded Sessions and archive records, deletes
   the subagents and then the chat, and always ends with an error, so that core writes nothing.
6. The directories say what is gone. Registry, rows and open browsers follow.

The plugin never stops work and never removes a schedule.

## Check at every host update

- `sessionPersistence.reserveDeletion`, and `list()` with the log file in `location`.
- `archiveSession` and `unarchiveSession` wait for `workspace/session-activity` and `workspace/session-unarchiving`
  inside the write queue of the registry, and the queue keeps the `AsyncLocalStorage` context of the caller.
- The providers of `workspace/session-activity` read memory only.
- `ctx.fiber.task`: unloading waits for the current chat before the listeners are removed.
- The lock file of a Session is called `session.lock`. With another name every chat counts as changed and is kept.
- The tables `session_projcache.sessions`, `dsh_session_workspaces.labels` and `dsh_session_workspaces.pins`.

## Known limits

- If the plugin was off while the last two or more chats of the archive were restored and archived again in the same
  order, their old archive times still count.
- Until the next restart DSH accepts the id of a deleted Session for a pin or an archive. That has no effect, and the
  next run removes the entry.
- A Session with an unreadable header is not listed by DSH, so it is neither archived nor deleted. If the listing
  fails, nothing happens and the page shows the reason.
- A plugin that always refuses `workspace/session-unarchiving` keeps the id of a deleted chat in the archive; it is
  shown as pending.
- If the worktree plugin of DSH is installed, archiving a chat can remove a git worktree that the chat has created,
  as it does when you archive by hand.

## Build

```sh
pnpm install && pnpm run check && pnpm run build
```
