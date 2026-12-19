# What Ash offers for ordering, recording and broadcasting changes

**Summary**

1. Ash has no ready-made "ordered changes per outline". We must build it from smaller parts.
2. Only a lock puts changes of one outline in order: a row lock, an advisory lock, or a counter on the outline row.
3. A lock does not tell the second writer anything. Only a version check (`optimistic_lock`) does.
4. A stale save returns `Ash.Error.Changes.StaleRecord`. Code can match on it, but a form does not show it.
5. Bulk updates can skip stale records without any error. By default, a conflict in a nested update undoes the whole user action.
6. A change record written inside the transaction is safe. A notifier is not safe for this.
7. AshPaperTrail writes one row per changed node and can group them. AshEvents writes one event per node action and cannot group them by itself.
8. Ash sends notifications after the commit. The order between two writers is not guaranteed, and messages can get lost.
9. A client can only notice a gap if we put our own number per outline into the message.

This note answers issue #656. It lists options and limits. It does not recommend one; that is a later ticket.

## How to read this note

Versions: the ones in `mix.lock` on `main` at `a4b7ce4a`: ash 3.42.1, ash_postgres 2.16.0, ash_phoenix 2.3.27, phoenix_pubsub 2.4.1.
The two extensions are not dependencies of this project: ash_paper_trail 0.8.1 and ash_events 0.8.2.

A source like `ash: lib/ash.ex:356` means that file and line in the release tag:
[ash v3.42.1](https://github.com/ash-project/ash/tree/v3.42.1),
[ash_postgres v2.16.0](https://github.com/ash-project/ash_postgres/tree/v2.16.0),
[ash_phoenix v2.3.27](https://github.com/ash-project/ash_phoenix/tree/v2.3.27),
[phoenix_pubsub v2.4.1](https://github.com/phoenixframework/phoenix_pubsub/tree/v2.4.1),
[ash_paper_trail v0.8.1](https://github.com/ash-project/ash_paper_trail/tree/v0.8.1),
[ash_events v0.8.2](https://github.com/ash-project/ash_events/tree/v0.8.2).

- **[ran]**: seen in a small script with these versions. It used Ash's in-memory data layer (ETS), **not Postgres**.
- **[inferred]**: my conclusion from the sources. Nobody has tested it.

Settings on `main` that matter here:

- `prefer_transaction?` is `false` (`lib/radiator/repo.ex:14`). So an update without hooks runs as one SQL statement, without an explicit transaction. Hooks add one (`ash: lib/ash/changeset/changeset.ex:4782-4797`, `lib/ash/actions/update/bulk.ex:352-358`).
- `default_actions_require_atomic?` and `transaction_rollback_on_error?` are `true` (`config/config.exs:32,35`).
- The minimum Postgres version is 18 (`lib/radiator/repo.ex:19`).

## 1. Ordering

Two different needs are easy to mix up:

- **Serialise**: changes to one outline run one after the other. This gives an order.
- **Detect**: a writer learns that the data has changed since they loaded it. This gives a conflict message.

### 1.1 Generic action with a transaction

A generic action can do a whole user action (split, merge, move) in one place.

- It is **not** in a transaction by default. Set `transaction? true` ([actions guide](https://ash.hexdocs.pm/3.42.1/actions.html); `ash: lib/ash/resource/actions/action/action.ex:21`).
- Create, update and destroy use a transaction by default (same guide).
- If the action returns an error, everything is rolled back (`ash: lib/ash/actions/action.ex:213-219`).
- **A transaction alone does not serialise.** In Postgres' default level, two commands in one transaction can see different data if somebody else commits in between ([Postgres: transaction isolation](https://www.postgresql.org/docs/18/transaction-iso.html)).

### 1.2 Row lock on a parent record: serialises

Lock the outline row (or the episode row) first, then read and change the nodes.

- `Ash.Query.lock/2` and the `lock:` option of `Ash.get`/`Ash.read` need an open transaction (`ash: lib/ash/query/query.ex:4181`, `lib/ash.ex:117,289`).
- The built-in change `get_and_lock_for_update()` locks the updated record in a `before_action` hook, so inside the transaction (`ash: lib/ash/resource/change/builtins.ex:57-94`).
- The lock is held until the transaction ends ([Postgres: row locks](https://www.postgresql.org/docs/18/explicit-locking.html)).

Limits:

- It only works if **every** write path takes the lock. Nothing enforces this. **[inferred]**
- Nodes that were read before the lock can be old. Read them after the lock. **[inferred]**
- It does not tell the second writer anything. The second writer waits, then overwrites. **[inferred]**
- Locking several rows in a different order can cause a deadlock. Postgres then aborts one transaction (same Postgres page). I found no special handling for this in ash_postgres.
- `FOR UPDATE` on the **episode** row also blocks inserts that point to this episode, because the foreign key check takes `FOR KEY SHARE` ([Postgres source](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/adt/ri_triggers.c)). `FOR NO KEY UPDATE` does not block these. ash_postgres supports both (`ash_postgres: lib/data_layer.ex:849-864`).
- With `NOWAIT`, a busy row gives `Ash.Error.Invalid.Unavailable` instead of waiting (`ash_postgres: lib/data_layer.ex:3633-3654`).

### 1.3 Advisory lock: serialises

`pg_advisory_xact_lock` locks a number that we choose, for example one number per outline. It ends with the transaction ([Postgres: advisory locks](https://www.postgresql.org/docs/18/explicit-locking.html)).

- Ash, ash_postgres and ash_sql have no support for it (text search in code and docs). It needs a small raw SQL call.
- The key is one 64-bit or two 32-bit integers ([Postgres: functions](https://www.postgresql.org/docs/18/functions-admin.html)). A UUID must be hashed. A hash collision only means extra waiting. **[inferred]**
- It needs no parent row. The other limits are the same as for the row lock: all writers must use it, and it tells the second writer nothing.

### 1.4 Optimistic lock: only detects

`change optimistic_lock(:version)` adds a version number to a record. A save with an old version fails ([guide](https://ash.hexdocs.pm/3.42.1/prevent-concurrent-writes.html)). Code can match on the result:

```elixir
{:error, %Ash.Error.Invalid{errors: [%Ash.Error.Changes.StaleRecord{}]}}
```

This is the only part that gives "first save wins, the second is told". The check is safe under load: Postgres checks the condition again on the newest row ([transaction isolation](https://www.postgresql.org/docs/18/transaction-iso.html)).

Limits:

| Case | What happens | Source |
| --- | --- | --- |
| Other nodes | The version protects one record. It does not protect the order or the parent of other nodes. | **[inferred]** |
| Content of the error | It has the resource and the filter, not the current text. We must load the node again to show the conflict. | `ash: lib/ash/error/changes/stale_record.ex` |
| Node was deleted | Also `StaleRecord`. Only a new load shows if it was changed or deleted. | `ash: lib/ash/actions/update/update.ex:236-246`; **[ran]** |
| `AshPhoenix.Form` | The form shows **no** error. It only writes a log warning. Use `AshPhoenix.Form.raw_errors/2`, or implement the `AshPhoenix.FormData.Error` protocol. | `ash_phoenix: lib/ash_phoenix/form_data/helpers.ex:117-133`; **[ran]** |
| LiveView reloads the node while a user types | If the form gets the new version, the old one is lost and no conflict is found. | **[inferred]** |
| `Ash.bulk_update` with a list of records | Stale records are **skipped silently**: status `:success`, no error, record missing. | `ash: lib/ash/actions/update/bulk.ex:3059`, `destroy/bulk.ex:2280`; **[ran]** |
| `Ash.bulk_update` with a query | It loads the current version first, so it cannot see that the user's copy was old. | **[ran]** |

**Conflict inside a larger user action.** If an update inside a transaction fails, Ash rolls back the **whole** transaction by default (`rollback_on_error?: true`, `ash: lib/ash.ex:356-365`).

- The code in the action body never sees the error. The caller of the outer action gets the `StaleRecord`. Nothing is saved and nothing is sent. **[ran]**
- So "split" or "merge" fails as a whole. This is clean, but a partial save needs extra work.
- With `rollback_on_error?: false` the body could handle the error, but only for an update that is not atomic. **[ran]** For an atomic update the in-memory test still rolled back. From the source, Postgres should return the error here (`ash_postgres: lib/data_layer.ex:3211-3263`, `ash: lib/ash/actions/update/bulk.ex:983-1001`). Not tested.

### 1.5 Atomic updates and bulk actions: neither

- An atomic update is one SQL statement. It is safe for one row, but gives no order across rows. **[inferred]**
- `Ash.update_many/4` writes different values to many records in one SQL statement (`ash: lib/ash.ex:4111`; needs Postgres 17, `ash_postgres: lib/data_layer.ex:734-739`). This could fit "move", where many positions change. With `optimistic_lock`, one stale record should roll back the batch (`ash: lib/ash/actions/update/update_many.ex:297-300`). Not tested.
- Bulk actions and `update_many` send **no** notifications unless `notify?: true` is set (`ash: lib/ash.ex:544-553`).

### 1.6 Sequence number per outline: serialises and numbers

Keep a counter on the outline row. Each user action adds 1, in the same transaction, for example with `atomic_update(:seq, expr(seq + 1))` (`ash: lib/ash/resource/change/builtins.ex:245`).

- The update locks the outline row until commit. So it is also a row lock (1.2), if it runs first. **[inferred]**
- A rollback also undoes the counter, so there are no gaps. Number order is commit order. **[inferred]**
- Alone, it does not detect a stale node. Rejecting every save with an old outline number would detect it, but then two people who edit different nodes would also conflict. **[inferred]**

A Postgres `SEQUENCE` **cannot** do this. Postgres says it cannot give numbers without gaps ([docs](https://www.postgresql.org/docs/18/functions-sequence.html)). A lower number can also commit later than a higher one. **[inferred]**

## 2. Recording

The question is how one user action that changes several nodes is stored.

### 2.1 Own change record in the same transaction

Two places to write it:

- In an `after_action` hook. It runs inside the transaction ([actions guide](https://ash.hexdocs.pm/3.42.1/actions.html)). `main` already does a nested write this way (`lib/radiator/podcasts/episode/scheduling/changes/transition_episode.ex`).
- In the body of a generic action with `transaction? true`.

**One user action = one record**, with its name ("split") and a list of the changed nodes. It can also hold the outline number from 1.6. We design and maintain it ourselves.

Limits:

- Each action must write the record. A forgotten action leaves no trace. **[inferred]**
- Deletes that the database does itself (`on_delete: :delete_all`) do not run Ash hooks. Deleted child nodes would be missing. **[inferred]**
- Do **not** write it in a notifier. Notifiers run after the commit and are "at most once" ([notifiers guide](https://ash.hexdocs.pm/3.42.1/notifiers.html)).

[Ash signals](https://ash.hexdocs.pm/3.42.1/signals.html) are another way to start the write. By default the listener runs inside the transaction, and an error rolls everything back. They are new: added in ash 3.36 (October 2026, `ash: CHANGELOG.md:684-691`).

### 2.2 AshPaperTrail

An extension that stores old versions of a record ([guide](https://ash-paper-trail.hexdocs.pm/0.8.1/getting-started-with-ash-paper-trail.html)).

- **State:** 0.8.1 is from October 2026. The repository is active (last push 2026-12-01). It asks for ash `~> 3.34 and >= 3.34.4` (`mix.exs:110`), so 3.42.1 is allowed. I did not install it.
- It writes **one version row per changed record**, in a separate table per resource, in the same transaction (`ash_paper_trail: lib/resource/changes/create_new_version.ex:305-320`).
- **One user action on three nodes = three rows.** The option `operation_id_field` gives them the same id. It also works for generic actions, if nested calls pass `scope: context` (guide).
- The id is created when the action starts, before any lock. It groups rows, but it is **not an order number**. **[inferred]**
- It stores values, not the meaning. It does not know "split", unless we store the action name or extra metadata.
- A hard delete needs care: a version row points to the deleted node. Options are in the guide.

### 2.3 AshEvents

An extension that stores every action as an event and can replay them ([readme](https://ash-events.hexdocs.pm/0.8.2/readme.html)). It can also be used only as an audit log.

- **State:** 0.8.2 is from September 2026. The repository is active (last push 2026-12-01). It asks for ash `~> 3.33` (`mix.exs:143`), so 3.42.1 is allowed. I did not install it.
- It writes one event per create, update or destroy into one central table. **Generic actions are not tracked** (`ash_events: lib/events/transformers/wrap_actions.ex`).
- **One user action on three nodes = three events, with no built-in group.** We could pass our own id as metadata. Or one update on the outline could be the only tracked action. **[inferred]**
- **Atomic changes give an error** (`ash_events: lib/events/action_wrapper_helpers.ex:269-273`). This goes against the `main` setting that actions are atomic by default.
- Before each event it takes an advisory lock. By default this is **one key for the whole app**, so all tracked writes wait for each other (`action_wrapper_helpers.ex:80-107`, `lib/event_log/event_log.ex:116`). Our own key generator could make it one key per outline. **[inferred]**
- It takes this lock late, after the `before_action` hooks. It does not protect what was read before. **[inferred]**
- A single hard delete sends no notification for its event (readme, "Known limitation").

Its main feature is rebuilding data from events. The map (#655) says this is out of scope.

## 3. Broadcasting

`main` already uses `Ash.Notifier.PubSub` (for example `lib/radiator/podcasts/podcast.ex`).

### 3.1 When are messages sent?

| Case | Result | Source |
| --- | --- | --- |
| Normal create, update, destroy | After the commit. Nothing is sent after a rollback. | [notifiers guide](https://ash.hexdocs.pm/3.42.1/notifiers.html); **[ran]** |
| Nested actions | They wait until the **outermost** Ash action has committed. | `ash: lib/ash/changeset/changeset.ex:4903-4920`; **[ran]** |
| Generic action with `transaction? true` | The nested messages are sent after its commit. | `ash: lib/ash/actions/action.ex:235-247`; **[ran]** |
| Generic action **without** a transaction | Each nested action sends at once. Others can see half of a "split". | **[ran]** |
| The generic action itself | It sends **nothing**. `publish` for it does not compile. | `ash: lib/ash/notifier/pub_sub/verifiers/verify_action_names.ex:33` |
| `Ash.transact/3` around several calls | Sent after the commit. | **[ran]** |
| `Repo.transaction` or `Ash.DataLayer.transaction` around Ash calls | **Not sent**, only a log warning. We must send them ourselves. | [notifiers guide](https://ash.hexdocs.pm/3.42.1/notifiers.html); **[ran]** for `Ash.DataLayer` |

**One message per user action?** By default there is one message per changed node. Two ways to get one message:

- Publish only on the outline resource, or on our own change record. Creating that record is a normal create, so it sends a normal notification. **[inferred]**
- Return a hand-made notification from the generic action: `{:ok, result, notifications}`. This works if the action is the outermost one. Inside another transactional action the message was lost, with a warning. **[ran]** A similar problem is open as [ash issue 1498](https://github.com/ash-project/ash/issues/1498).

### 3.2 Is the order guaranteed?

**Within one user action: only per resource.** Ash groups the messages by resource before sending (`ash: lib/ash/notifier/notifier.ex:193`). Example: log 1, node 1, log 2, node 2 arrived as log 1, log 2, node 1, node 2. **[ran]**

**Between two writers: no.**

- Each writer sends from its own process, after its commit. At that time the lock is already free.
- So writer B can commit second but send first. **[ran]**: A got version 2, B got version 3, and the message from B came first. I made A slow on purpose to show this.
- Erlang only keeps the order between one sender and one receiver ([Erlang docs](https://www.erlang.org/doc/system/ref_man_processes.html)).

**Messages can get lost.** Phoenix uses "at most once" to the browser ([channels guide](https://phoenix.hexdocs.pm/channels.html)). If the server stops between commit and send, the message is gone. **[inferred]**

### 3.3 What is in the message?

- Default: the whole `Ash.Notifier.Notification`, with the record, the changeset and the **actor** (`ash: lib/ash/notifier/pub_sub/pub_sub.ex:215-221`; **[ran]**). This is a lot of data, and may include private fields.
- The `transform` option sends a small payload that we choose (`ash: lib/ash/notifier/pub_sub/publication.ex:53`).
- PubSub does not check if the receiver may see the data. Who may subscribe to the topic is our job. **[inferred]**
- The notification has the sender's process in `from`. A LiveView can use this to ignore its own change, if the action ran in that LiveView process. **[inferred]**

### 3.4 How can a client notice a gap?

Ash has nothing built in for this. A number per outline (1.6) in each message makes it possible. **[inferred]**

1. Subscribe first, then load the outline and its number.
2. Next number = last number + 1: apply the message.
3. Number is not higher: ignore it, we already have it.
4. Number is too high: a message is missing. Load the outline again, or load the missing change records.

If the **last** message is lost, nobody notices until the next one. A check on reconnect or from time to time would help. **[inferred]**

This does not work with the PaperTrail operation id (not a counter) or the AshEvents id (one counter for the whole app).

### 3.5 Outside Ash: Postgres `NOTIFY`

Postgres delivers these messages in commit order, also between transactions. The payload must be smaller than 8000 bytes ([docs](https://www.postgresql.org/docs/18/sql-notify.html)). Messages are lost while the listener is disconnected ([Postgrex](https://postgrex.hexdocs.pm/Postgrex.Notifications.html)). So it fixes the order, but not the gaps. We would need our own listener process.

## 4. Comparison

"No" means the option clearly cannot meet this need alone. Most solutions combine several rows.

| Option | Order the changes of one outline | Record one user action | Broadcast in order, gaps visible |
| --- | --- | --- | --- |
| Generic action + transaction | **No.** Only all-or-nothing. | Good place to write the record | Messages go out together after commit. No order between writers. |
| Row lock on the parent | **Yes**, serialises. Does not tell the second writer. | No | No. The lock is free before the message is sent. |
| Advisory lock | **Yes**, serialises. Does not tell the second writer. Raw SQL. | No | No, same reason |
| `optimistic_lock` on the node | **No order.** Detects a stale save of one node, with a clear error. | No | No |
| Counter on the outline row | **Yes**, serialises and numbers. Does not detect a stale node. | Gives the record its number | **Yes**, if the number is in the message |
| Postgres `SEQUENCE` | **No.** Gaps, and not in commit order. | No | No. A gap can be normal. |
| Atomic / bulk / `update_many` | **No.** Bulk can hide stale records. | No | No. Silent by default. |
| Own change record | Only with a lock or counter | **Yes**, one record with its meaning | Yes, with the counter. Missing records can be loaded. |
| AshPaperTrail | No | Partly: one row per node, grouped by id | No. The id is not a counter. |
| AshEvents | Partly: its lock is late, and for the whole app by default | Partly: one event per node, no group. No atomic changes. | No. One counter for the whole app. |
| `Ash.Notifier.PubSub` | No | **No.** After commit, at most once. | Only with our own number in the message |
| Postgres `NOTIFY` | No | No | Commit order yes. Gaps only with our own number. |

## 5. Not verified

- Nothing ran against Postgres. Lock waiting, deadlocks and real parallel writers come from the docs and source only.
- `rollback_on_error?: false` with an atomic update on Postgres (1.4).
- `Ash.update_many/4` with a stale record (1.5).
- AshPaperTrail and AshEvents were only read, not installed or run with ash 3.42.1.
- Behaviour of PubSub with several server nodes.
