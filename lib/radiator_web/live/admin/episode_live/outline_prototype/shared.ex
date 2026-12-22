defmodule RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Shared do
  @moduledoc """
  PROTOTYPE, throwaway. One process per outline, as in ADR 0003, but nothing is
  saved: the outline lives in this process until the server stops.

  Every page that opens the episode joins. A command is moved over the changes its
  sender had not seen yet (`Transform`), applied with `Tree`, numbered and sent to
  everybody else. The process also knows who is where, and it has a simulated
  person, Carla, who types along.
  """
  use GenServer

  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Sample
  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Transform
  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Tree

  @colors ~w(#e8590c #1c7ed6 #2f9e44 #ae3ec9 #c2255c #0ca678)
  @keep 500
  @carla %{key: "bot", name: "Carla", color: "#7048e8"}
  @words String.split("Carla schreibt hier mit, Wort für Wort, und bleibt dabei ganz bei sich.")

  def join(episode, email), do: call(episode, {:join, to_string(email)})
  def snapshot(episode), do: call(episode, :snapshot)
  def command(episode, cmd, seen), do: call(episode, {:command, cmd, seen})
  def since(episode, seen), do: call(episode, {:since, seen})
  def inbox(episode, runs), do: call(episode, {:inbox, runs})
  def presence(episode, at, typing), do: cast(episode, {:presence, self(), at, typing})
  def reset(episode, sample), do: cast(episode, {:reset, sample})
  def carla(episode, id, pos), do: cast(episode, {:carla, id, pos})

  defp call(episode, msg), do: GenServer.call(server(episode), msg)
  defp cast(episode, msg), do: GenServer.cast(server(episode), msg)

  defp server(episode) do
    case GenServer.start(__MODULE__, episode, name: {:global, {__MODULE__, episode}}) do
      {:ok, pid} -> pid
      {:error, {:already_started, pid}} -> pid
    end
  end

  @impl true
  def init(_episode) do
    {:ok,
     %{
       rows: Sample.rows("example"),
       number: 0,
       log: [],
       people: %{},
       joined: 0,
       carla: nil,
       inbox: []
     }}
  end

  # -- Calls --

  @impl true
  def handle_call({:join, email}, {pid, _}, state) do
    Process.monitor(pid)

    person = %{
      key: "p#{state.joined}",
      name: name(email, state.people),
      email: email,
      color: Enum.at(@colors, rem(state.joined, length(@colors))),
      at: nil,
      typing: false
    }

    state = %{state | people: Map.put(state.people, pid, person), joined: state.joined + 1}
    tell_people(state)

    {:reply, %{rows: state.rows, number: state.number, me: person.key, people: people(state)},
     state}
  end

  def handle_call(:snapshot, _from, state),
    do: {:reply, %{rows: state.rows, number: state.number, people: people(state)}, state}

  def handle_call({:command, cmd, seen}, {pid, _}, state) do
    by = public(state.people[pid] || %{key: "?", name: "Jemand", color: "#888"})
    missed = missed(state, seen)

    case transform(cmd, missed, state, seen) do
      {:ok, cmd} ->
        case Tree.apply_command(state.rows, cmd) do
          {:ok, rows} ->
            state = record(state, cmd, rows, by, pid)
            {:reply, answer(state, "saved", missed), state}

          :nothing ->
            {:reply, answer(state, "nothing", missed), state}

          {:error, reason} ->
            {:reply, state |> answer("refused", missed) |> Map.put(:reason, reason), state}
        end

      {:nothing, _} ->
        {:reply, answer(state, "nothing", missed), state}

      {{:refused, why}, change} ->
        reason = reason(why, change)
        {:reply, state |> answer("refused", missed) |> Map.put(:reason, reason), state}

      {{:conflict, kind}, change} ->
        {:reply, conflict(state, kind, cmd, change, missed), state}
    end
  end

  def handle_call({:since, seen}, _from, state) do
    if known?(state, seen),
      do: {:reply, %{changes: missed(state, seen), number: state.number}, state},
      else: {:reply, %{reload: true, rows: state.rows, number: state.number}, state}
  end

  def handle_call({:inbox, runs}, _from, state) do
    state = update_in(state.inbox, &[runs | &1])
    {:reply, %{count: length(state.inbox)}, state}
  end

  # -- Casts --

  @impl true
  def handle_cast({:presence, pid, at, typing}, state) do
    case state.people do
      %{^pid => person} ->
        state = put_in(state.people[pid], %{person | at: at, typing: typing})
        tell_people(state)
        {:noreply, state}

      _ ->
        {:noreply, state}
    end
  end

  def handle_cast({:reset, sample}, state) do
    state = %{state | rows: Sample.rows(sample), number: state.number + 1, log: [], carla: nil}
    tell(state, %{type: "reset", rows: state.rows, number: state.number})
    tell_people(state)
    {:noreply, state}
  end

  def handle_cast({:carla, id, pos}, state) do
    Process.send_after(self(), :carla, 600)
    {:noreply, %{state | carla: %{id: id, pos: pos, words: @words}}}
  end

  @impl true
  def handle_info({:DOWN, _ref, :process, pid, _}, state) do
    state = update_in(state.people, &Map.delete(&1, pid))
    tell_people(state)
    {:noreply, state}
  end

  # Carla types one word at a time, right behind her previous one.
  def handle_info(:carla, %{carla: %{words: [word | words]} = carla} = state) do
    text = gap(state.rows, carla) <> if(words == [], do: word, else: word <> " ")

    cmd = %{
      "type" => "text",
      "id" => carla.id,
      "ops" => [["replace", carla.pos, carla.pos, [[text, []]]]]
    }

    case Tree.apply_command(state.rows, cmd) do
      {:ok, rows} ->
        state = record(state, cmd, rows, @carla, nil)
        carla = %{state.carla | pos: carla.pos + Tree.len([[text, []]]), words: words}
        state = %{state | carla: if(words == [], do: nil, else: carla)}
        if words != [], do: Process.send_after(self(), :carla, 450 + :rand.uniform(400))
        tell_people(state)
        {:noreply, state}

      _ ->
        state = %{state | carla: nil}
        tell_people(state)
        {:noreply, state}
    end
  end

  def handle_info(:carla, state), do: {:noreply, state}

  # A space before Carla's first word, unless there is one already.
  defp gap(rows, %{id: id, pos: pos}) when pos > 0 do
    node = Enum.find(rows, &(&1.id == id))
    previous = node && String.at(Tree.text(node.runs), pos - 1)
    if previous in [nil, " ", "\n"], do: "", else: " "
  end

  defp gap(_rows, _carla), do: ""

  # -- Commands --

  # {:ok, cmd}, or {:nothing | {:refused, why} | {:conflict, kind}, the change in the way}
  defp transform(cmd, missed, state, seen) do
    if known?(state, seen) do
      Enum.reduce_while(missed, {:ok, cmd}, &step/2)
    else
      # The records are gone: text becomes a conflict, nothing is overwritten.
      kind = if cmd["type"] == "text", do: {:conflict, "text"}, else: {:refused, "changed"}
      {kind, %{by: %{name: "Jemand"}, before: state.rows}}
    end
  end

  defp step(change, {:ok, x}) do
    case Transform.over(x, change) do
      {:ok, x} -> {:cont, {:ok, x}}
      other -> {:halt, {other, change}}
    end
  end

  defp record(state, cmd, rows, by, sender) do
    change = %{number: state.number + 1, by: by, cmd: cmd, before: state.rows, after: rows}

    state = %{
      state
      | rows: rows,
        number: change.number,
        log: Enum.take([change | state.log], @keep)
    }

    state = %{state | carla: follow(state.carla, change)}
    tell(state, %{type: "change", change: change}, sender)
    state
  end

  defp missed(state, seen) when is_integer(seen),
    do: state.log |> Enum.take_while(&(&1.number > seen)) |> Enum.reverse()

  defp missed(_state, _seen), do: []

  defp known?(state, seen), do: is_integer(seen) and seen >= state.number - length(state.log)

  defp answer(state, status, missed),
    do: %{status: status, number: state.number, rows: state.rows, missed: missed}

  defp conflict(state, kind, cmd, change, missed) do
    id = cmd["id"]
    node = Enum.find(state.rows, &(&1.id == id))

    state
    |> answer("conflict", missed)
    |> Map.merge(%{
      kind: kind,
      id: id,
      by: change.by.name,
      theirs: node && node.runs,
      restore: kind == "deleted" && restore(change.before, state.rows, id)
    })
  end

  # Where a deleted node can go back: behind its old neighbour or below its old parent.
  defp restore(before, rows, id) do
    i = Enum.find_index(before, &(&1.id == id))
    level = Enum.at(before, i).level
    above = before |> Enum.take(i) |> Enum.reverse()
    prev = Enum.find(above, &(&1.level <= level))
    exists? = fn row -> Enum.any?(rows, &(&1.id == row.id)) end

    cond do
      prev && prev.level == level && exists?.(prev) -> %{prev: prev.id}
      prev && prev.level < level && exists?.(prev) -> %{parent: prev.id}
      is_nil(prev) -> %{}
      true -> nil
    end
  end

  defp reason("moved", change), do: "#{change.by.name} hat diesen Node gerade verschoben."
  defp reason("gone", change), do: "#{change.by.name} hat diesen Node gerade gelöscht."

  defp reason("target", change),
    do:
      "#{change.by.name} hat das Ziel gerade verschoben oder gelöscht. Der Node bleibt, wo er war."

  defp reason(_changed, change),
    do: "#{change.by.name} hat hier gerade etwas geändert. Bitte noch einmal."

  # Carla's cursor moves like everybody else's: behind her previous letter.
  defp follow(nil, _change), do: nil

  defp follow(carla, %{by: %{key: "bot"}}), do: carla
  defp follow(carla, %{cmd: cmd, before: before}), do: moved(carla, cmd, before)

  defp moved(%{id: id, pos: pos} = carla, %{"type" => "text", "id" => id, "ops" => ops}, _),
    do: %{carla | pos: Transform.map_all(pos, ops, -1)}

  defp moved(%{id: id, pos: pos} = carla, %{"type" => "split", "id" => id, "to" => to} = y, _)
       when pos > to,
       do: %{carla | id: y["new_id"], pos: pos - to}

  defp moved(%{id: id, pos: pos} = carla, %{"type" => "split", "id" => id, "from" => from}, _)
       when pos > from,
       do: %{carla | pos: from}

  defp moved(%{id: id} = carla, %{"type" => "merge", "upper" => upper, "lower" => id}, before) do
    if Transform.survivor(before, upper, id) == upper,
      do: %{
        carla
        | id: upper,
          pos: carla.pos + Tree.len(Enum.find(before, &(&1.id == upper)).runs)
      },
      else: carla
  end

  defp moved(%{id: id} = carla, %{"type" => "delete", "id" => gone}, before),
    do: if(id in Transform.subtree(before, gone), do: nil, else: carla)

  defp moved(carla, _cmd, _before), do: carla

  # -- People --

  defp name(email, people) do
    base = email |> String.split("@") |> hd() |> String.capitalize()
    others = people |> Map.values() |> Enum.reject(&(&1.email == email))

    # The same person in a second tab, or reloading, keeps the name.
    case Enum.find(Map.values(people), &(&1.email == email)) do
      %{name: name} -> name
      nil -> numbered(base, Enum.count(others, &String.starts_with?(&1.name, base)))
    end
  end

  defp numbered(base, 0), do: base
  defp numbered(base, taken), do: "#{base} (#{taken + 1})"

  defp public(person), do: Map.take(person, [:key, :name, :color])

  defp people(state) do
    humans =
      state.people |> Map.values() |> Enum.sort_by(& &1.key) |> Enum.map(&Map.delete(&1, :email))

    case state.carla do
      nil ->
        humans

      carla ->
        humans ++
          [
            Map.merge(@carla, %{at: %{id: carla.id, from: carla.pos, to: carla.pos}, typing: true})
          ]
    end
  end

  defp tell_people(state), do: tell(state, %{type: "people", people: people(state)})

  defp tell(state, msg, except \\ nil) do
    for {pid, _} <- state.people, pid != except, do: send(pid, {:outline_prototype, msg})
  end
end
