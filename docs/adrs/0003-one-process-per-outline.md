# ADR 0003 – One process per Outline puts Changes in order

- **Status**: Accepted
- **Date**: 2026-12-19
- **Context documents**: [how Ash orders, records and broadcasts changes](../research/ash-change-handling.md),
  [storing the outline tree](../research/outline-tree-storage.md), tickets
  [#662 (conflicts)](https://github.com/podlove/radiator/issues/662),
  [#663 (storage)](https://github.com/podlove/radiator/issues/663) and
  [#664 (this decision)](https://github.com/podlove/radiator/issues/664)

Several people edit an Outline at the same time, and their Changes are combined wherever possible. That
only works if the Changes of one Outline are applied one after another, each to the result of the one
before. Postgres alone does not ensure this: two moves at the same moment can put A below B and B below
A, and both Nodes vanish from the Outline.

The old outliner had one queue for the whole app. The sender never learned whether a command had failed,
and the stored events were never read. Now **each Outline has its own GenServer**. It takes commands,
applies them one at a time, and tells everybody what changed. There is no database lock.

## Rules

| Topic | Rule |
| --- | --- |
| Command | Says what the person wanted (type, split, merge, move, …), not what the result looks like. Each is one Ash action on the Outline. |
| Nodes | Can only be written by the Outline's process, not directly, not even in the admin area. They are the source of truth. |
| Process | One per Outline, for Episode outlines and Inboxes alike. Started by the first command and registered for the whole cluster with `:global`. It keeps nothing that is not in the database, so it may stop or crash at any time. |
| One command | Already done? → check, and combine if outdated → save the Nodes and a Change record in one transaction → one message to everybody → answer to the sender. |
| Answer | Saved, nothing to do, conflict (with the current state) or failed (with the reason). Commands use `GenServer.call`, never `cast`. |
| Number | Each Outline counts its Changes. A command names the last number its sender has seen. A missing number shows a browser that it missed a message, and it loads the Change from the records. |
| Repeated command | The browser chooses the id of a command. If no answer comes, it sends the same command again, and it is applied only once. |
| Typing | Is sent in groups: after a short pause, at the latest once a second, and always before another action. One group is one command and one Change. |
| Two Outlines | Moving a Node to another Outline goes through both processes, always the one with the smaller id first. The first waits while the second saves for both. |
| Recorded | Marking an episode as recorded goes through the process of its Outline, so that no Change slips in afterwards. |
| Retention | Change records and deleted Nodes are kept until the episode is published, and in the Inbox for 30 days. |

## Safety net: two processes by accident

During a network failure between two servers, or a deploy, two processes for one Outline can exist for a
moment. Unique indexes make that harmless: one on the Outline and its number, one on a Node's Place. The
second process is refused, reads the current state and tries again.

## Considered options

- **A database lock on the Outline**: works too, also with several servers. Rejected, because ordering
  messages is what a process does in Elixir anyway. A process also sends its messages in order; with a
  lock, two servers can overtake each other after saving.
- **One queue for the whole app** (the old outliner): rejected, a slow Change in one Outline would hold
  up all others.
- **One process per podcast**: rejected. It would make moves from the Inbox simpler, but Outlines that
  have nothing to do with each other would wait for each other.
- **Event sourcing**: rejected. We keep the idea that a command becomes a Change which everybody hears
  about, but Outlines are never rebuilt from Change records.
- **CRDTs**: rejected. They would also work offline, which we do not need, and they do not prevent loops
  in a tree by themselves.

## Consequences

- A crash after saving but before sending loses the message, not the Change. The gap in the numbers
  shows it, so browsers must be able to load missing Changes.
- If the records needed to combine an outdated command are gone, the command is treated as a Conflict.
- Moving a Node straight from one process to the other, without the fixed order, must be avoided: two
  opposite moves then wait for each other forever.
- Nodes are deleted softly with `ash_archival`. It has no documented support for trees, so the delete
  action marks everything below a Node itself.
- Tests must give the process access to their database connection (shared sandbox, `async: false`).
- A visible history and undo are not decided. Until then, Change records are a working aid, not an archive.

## Tested

With real Ash actions on the versions of `main` and an empty Postgres 18, before any of this was built:

| Test | Result |
| --- | --- |
| Five people type at the same spot, a sixth moves the Node (360 Changes) | Nothing lost, no number missing |
| The same, process killed every 15 ms | Nothing lost or applied twice; the few lost messages left a gap |
| The same, two processes for one Outline | Nothing lost, about 20 retries |
| A below B and B below A, 60 times | Always exactly one refused |
| Opposite moves between two Outlines, without the fixed order | All 60 moves got stuck |
| The same with the fixed order | All 400 moves saved |
| Two servers get the first command for an Outline at once, 100 times | Always one process |
| The server with the process stops while others type | Process restarts on the other server, nothing lost |
| Duration of one Change | 1.3 ms alone, about 6 ms with six people at full speed |

Not tested: a real network failure between servers, a real browser, and `ash_archival`.
