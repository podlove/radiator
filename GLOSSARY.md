# Radiator

Radiator is a podcast publishing platform. Members manage podcasts and their episodes; before recording, an episode's date is found through a scheduling.

## Podcasts and people

**Member**:
A user who holds a role on a podcast. `owner` is one such role, not a separate kind of person.
_Avoid_: Owner (for a person), admin

**Contributor**:
A person credited on an episode, with or without an account of their own.
_Avoid_: Persona

## Episode scheduling

**Scheduling**:
The search for an episode's recording date, Doodle-style: Proposals are voted on and the Organizer finalizes one.
_Avoid_: Poll, Doodle

**Organizer**:
The Member who started a Scheduling or took it over. Only the Organizer finalizes and reopens, and only while still a Member.
_Avoid_: Owner, creator, starter

**Participant**:
A Contributor of the episode who has their own account and therefore votes in its Scheduling.
_Avoid_: Voter, persona

**Proposal**:
A proposed date and time for the recording.
_Avoid_: Slot, option, date

**Vote**:
One Participant's yes, maybe or no on one Proposal.
_Avoid_: Answer, score

**Ranking**:
All Proposals of a Scheduling, ordered by their Votes.

**Best proposal**:
The Proposal ranked highest by Votes. Advisory only; the Organizer may choose another.
_Avoid_: Winner, top proposal

**Chosen proposal**:
The Proposal the Organizer picked when finalizing.
_Avoid_: Winner, picked date

**Finalize**:
The Organizer closes the Scheduling by choosing the Chosen proposal; the episode becomes scheduled.
_Avoid_: Pick, decide, close

**Reopen**:
The Organizer undoes a Finalize; Proposals and Votes are kept.

**Take over**:
A Member becomes the Organizer of a Scheduling whose Organizer is gone (no longer a Member, or account deleted).

## Outline

**Outline**:
An ordered tree of Nodes. Every Outline is either an Episode outline or a Podcast inbox.
_Avoid_: Tree, container, outliner (that is the editor)

**Episode outline**:
The one Outline of an episode, in which Members and Participants prepare it.

**Podcast inbox**:
The one Outline of a podcast, in which Members collect ideas that do not belong to an episode yet. Participants do not see it.
_Avoid_: Inbox (alone, since there are two)

**Episode inbox**:
The first Node of every Episode outline, fixed in its Place, below which Members and Participants collect what is not sorted into the episode yet.
_Avoid_: Inbox (alone, since there are two)

**Node**:
One entry in an Outline: a text of one or more lines. It can have any number of Nodes below it.
_Avoid_: Item, topic, note, line (a Node can have several)

**Place**:
Where a Node is in its Outline: below which Node, and between which neighbours. A Node that is only taken along by somebody moving another Node has not changed its Place by itself.
_Avoid_: Position (that is a point in a Node's text)

**Transfer**:
Taking a Node, with everything below it, out of one Outline into another of the same podcast. It stays the same Node.
_Avoid_: Import (that is the feed import), move (that changes the Place within one Outline)

**Change**:
One thing a person did to an Outline, such as a split, a move or a stretch of typing. The Changes of one Outline have an order.
_Avoid_: Event

**Conflict**:
Two changes to an Outline that cannot both apply without destroying what one person wrote or wanted. Two people changing the same Node is not a Conflict by itself.
