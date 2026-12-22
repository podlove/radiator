# ADR 0004 – Two inboxes: the Podcast inbox for Members, the Episode inbox as a Node

- **Status**: Accepted
- **Date**: 2026-12-22
- **Context documents**: [ADR 0003](0003-one-process-per-outline.md), tickets
  [#659 (outline model)](https://github.com/podlove/radiator/issues/659),
  [#662 (conflicts)](https://github.com/podlove/radiator/issues/662),
  [#666 (editing together)](https://github.com/podlove/radiator/issues/666) and
  [#667 (this decision)](https://github.com/podlove/radiator/issues/667)

Until now a podcast had one inbox, an Outline shared by its Members and Participants. A Participant is
often the guest of a single episode. Through the shared inbox they would see the ideas for every episode
of the podcast, including plans about other guests. So there are two inboxes now:

- The **Podcast inbox** is the podcast's Outline for ideas that do not belong to an episode yet. Only
  Members see and edit it.
- The **Episode inbox** is the first Node of every Episode outline, fixed in its Place. Below it, Members
  and the episode's Participants collect what is not sorted into the episode yet.

A Node goes from one Outline into another by a **Transfer**. It stays the same Node and takes everything
below it along. Only Members transfer.

## Rules

| Topic | Rule |
| --- | --- |
| Podcast inbox | One per podcast, created with it, also by the feed import. Members only. Deleted Nodes are kept for 30 days. |
| Episode inbox | Created with every Episode outline. Its text is fixed ("Episoden-Inbox"). It cannot be deleted, moved, indented, outdented, merged or transferred, and nothing merges into it. Enter on it adds its first Node. Folded, it shows how many Nodes it holds. |
| Who | The Episode inbox has the people and rules of its Episode outline: Members and the episode's Participants, read-only once the episode is marked as recorded. Imported episodes have no Episode outline, so no Episode inbox either. |
| Sorting | Taking a Node out of the Episode inbox into the plan is an ordinary move within the Episode outline. |
| Transfer | Members only: from the Podcast inbox into an episode, from an episode into the Podcast inbox, and between two episodes of the same podcast. Into an episode until it is marked as recorded, out of it until it is published. It happens in both Outlines or in neither, through both processes as ADR 0003 describes. |
| Landing | "Übertragen nach…" puts the Node at the top of the target's Episode inbox, or at the top of the Podcast inbox. Dragging from the Podcast inbox panel on the episode page puts it where it is dropped. |
| Somebody inside | A Transfer asks first if somebody else is in the Node or below it. Their typing goes along. They see where the Node went, with a link only if they may open the target. |
| Rescued text | Text whose Node was deleted goes to the top of the Episode inbox if the writer chooses so. Text written while the episode was marked as recorded goes to the top of the Podcast inbox; a Participant is told that only Members see it there. Both show where they came from. |
| From outside | The bookmarklet and Raindrop add a Node at the top of an inbox, on behalf of a person, through the Outline's process, with their source shown. Raindrop fills the Podcast inbox. With the bookmarklet, Members choose the Podcast inbox or an Episode inbox, Participants only the Episode inboxes of their episodes. |

## Considered options

- **One shared inbox for Members and Participants**, as decided in #662: rejected, because a guest of one
  episode would see the plans for all episodes.
- **The Episode inbox as an Outline of its own**: rejected. Every episode would have two Outlines, and
  sorting a Node into the plan, the most frequent step, would be a Transfer between two processes, the
  hardest case of ADR 0003. As a Node it is an ordinary move.
- **Moving the leftovers of a recorded episode into the Podcast inbox automatically**: rejected. Members
  decide, until the episode is published.
- **"Import" or "move" for a Transfer**: rejected. Import is the feed import of podcasts and episodes, and
  a move changes the Place within one Outline.

## Consequences

- The fixed Node adds exceptions to the rules for split, merge, indent, outdent, move and delete, which
  exist in Elixir and in the browser
  ([#672](https://github.com/podlove/radiator/issues/672)).
- For Participants, "In die Inbox" always means the Episode inbox. Text that only fits the Podcast inbox
  leaves their view.
- Every way to create a podcast must create its Podcast inbox. Postgres cannot make sure of it.
- In ADR 0003, "Inbox" means the Podcast inbox, and "moving a Node to another Outline" is a Transfer.
