defmodule RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Transform do
  @moduledoc """
  PROTOTYPE, throwaway. Moves a command over a change that the server applied
  first, by the rules of "What counts as a conflict" (#662). The browser has the
  same rules in `assets/js/outline_prototype/transform.js`.

  A change is `%{cmd: cmd, before: rows, after: rows}`. `over/2` returns
  `{:ok, cmd}`, `:nothing`, `{:conflict, kind}` or `{:refused, reason}`.
  """

  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Tree

  @moves ~w(indent outdent move_up move_down move)

  def over(%{"type" => "text", "id" => id} = x, %{cmd: y, before: rows}) do
    case y do
      %{"type" => "text", "id" => ^id, "ops" => ops} -> text_over_text(x, ops)
      %{"type" => "split", "id" => ^id} -> text_over_split(x, y, rows)
      %{"type" => "merge"} -> {:ok, follow_merge(x, y, rows, &shift_ops/2)}
      %{"type" => "delete", "id" => gone} -> text_over_delete(x, id in subtree(rows, gone))
      _ -> {:ok, x}
    end
  end

  def over(%{"type" => "split", "id" => id} = x, %{cmd: y, before: rows}) do
    case y do
      %{"type" => "text", "id" => ^id, "ops" => ops} ->
        # Text typed at the split point stays in the first half.
        from = map_all(x["from"], ops, 1)
        to = if x["to"] == x["from"], do: from, else: max(from, map_all(x["to"], ops, -1))
        {:ok, %{x | "from" => from, "to" => to}}

      %{"type" => "split", "id" => ^id} ->
        split_over_split(x, y, rows)

      %{"type" => "merge"} ->
        {:ok,
         follow_merge(x, y, rows, fn x, by ->
           %{x | "from" => x["from"] + by, "to" => x["to"] + by}
         end)}

      %{"type" => "delete", "id" => gone} ->
        if id in subtree(rows, gone), do: {:refused, "gone"}, else: {:ok, x}

      _ ->
        {:ok, x}
    end
  end

  def over(%{"type" => "merge", "upper" => upper, "lower" => lower} = x, %{cmd: y, before: rows}) do
    cond do
      deleted?(y, rows, upper) or deleted?(y, rows, lower) -> {:refused, "gone"}
      y["type"] == "merge" and y["upper"] == upper and y["lower"] == lower -> :nothing
      true -> {:ok, x}
    end
  end

  # A move loses only if this node or its target has changed place or is gone.
  def over(%{"type" => type, "id" => id} = x, %{cmd: y, before: rows}) when type in @moves do
    cond do
      deleted?(y, rows, id) -> {:refused, "gone"}
      same_move?(x, y) -> :nothing
      y["type"] in @moves and y["id"] == id -> {:refused, "moved"}
      type == "move" and target_changed?(x, y, rows) -> {:refused, "target"}
      true -> {:ok, x}
    end
  end

  def over(%{"type" => "delete", "id" => id} = x, %{cmd: y, before: before, after: later}) do
    cond do
      deleted?(y, before, id) -> :nothing
      x["force"] -> {:ok, x}
      touches?(y, before, later, id) -> {:conflict, "changed"}
      true -> {:ok, x}
    end
  end

  def over(%{"type" => "insert"} = x, %{cmd: y, before: rows}) do
    if Enum.any?([x["parent"], x["prev"]], &(&1 && deleted?(y, rows, &1))),
      do: {:refused, "gone"},
      else: {:ok, x}
  end

  def over(%{"type" => "links", "id" => id} = x, %{cmd: y, before: rows}) do
    if deleted?(y, rows, id), do: {:refused, "gone"}, else: {:ok, x}
  end

  def over(x, _change), do: {:ok, x}

  # -- Text against text --

  @doc "Moves the ops `xs` over the ops `ys`, which were applied first."
  def ops_over(xs, ys) do
    result =
      Enum.reduce_while(xs, {[], ys}, fn x, {done, ys} ->
        case op_over_all(x, ys) do
          :conflict -> {:halt, :conflict}
          {nil, ys} -> {:cont, {done, ys}}
          {x, ys} -> {:cont, {[x | done], ys}}
        end
      end)

    with {done, _} <- result, do: {:ok, Enum.reverse(done)}
  end

  defp op_over_all(x, ys) do
    result =
      Enum.reduce_while(ys, {x, []}, fn
        y, {nil, out} ->
          {:cont, {nil, [y | out]}}

        y, {x, out} ->
          case pair(x, y) do
            :conflict -> {:halt, :conflict}
            {x, nil} -> {:cont, {x, out}}
            {x, y} -> {:cont, {x, [y | out]}}
          end
      end)

    with {x, out} <- result, do: {x, Enum.reverse(out)}
  end

  @doc """
  `{x over y, y over x}`. At an insert at the same position `x` stays in front,
  so its letters stay directly behind the ones its author typed before.
  """
  def pair(["replace" | _] = x, ["replace" | _] = y) do
    if same_edit?(x, y) do
      # Both deleted or replaced the same text in the same way: done once.
      {nil, nil}
    else
      case first(x, y) do
        :x -> {x, shift(y, growth(x))}
        :y -> {shift(x, growth(y)), y}
        :conflict -> :conflict
      end
    end
  end

  def pair(["mark", f, t, mark, on], ["replace" | _] = y) do
    {f, t} = {map(f, y, 1), map(t, y, -1)}
    {if(t > f, do: ["mark", f, t, mark, on]), y}
  end

  def pair(["replace" | _] = x, ["mark", f, t, mark, on]) do
    {f, t} = {map(f, x, 1), map(t, x, -1)}
    {x, if(t > f, do: ["mark", f, t, mark, on])}
  end

  def pair(x, y), do: {x, y}

  defp same_edit?(["replace", f, t, a], ["replace", f, t, a]), do: t > f
  defp same_edit?(_x, _y), do: false

  # Which of two replaces comes first in the text; :conflict if they overlap.
  defp first(["replace", f, f, _], ["replace", f2, f2, _]), do: if(f <= f2, do: :x, else: :y)
  defp first(["replace", f, f, _], ["replace", f2, _, _]) when f <= f2, do: :x
  defp first(["replace", f, f, _], ["replace", _, t2, _]) when f >= t2, do: :y
  defp first(["replace", f, _, _], ["replace", f2, f2, _]) when f2 <= f, do: :y
  defp first(["replace", _, t, _], ["replace", f2, f2, _]) when f2 >= t, do: :x
  defp first(["replace", _, t, _], ["replace", f2, _, _]) when t <= f2, do: :x
  defp first(["replace", f, _, _], ["replace", _, t2, _]) when t2 <= f, do: :y
  defp first(_x, _y), do: :conflict

  defp growth(["replace", f, t, runs]), do: Tree.len(runs) - (t - f)

  @doc "Where `pos` is after `op`. assoc -1 stays in front of text inserted at `pos`."
  def map(pos, ["replace", f, t, b], assoc) do
    added = Tree.len(b)

    cond do
      pos < f -> pos
      pos > t -> pos + added - (t - f)
      true -> map_inside(pos, f, t, added, assoc)
    end
  end

  def map(pos, _mark, _assoc), do: pos

  # pos is in the replaced range or at one of its ends.
  defp map_inside(pos, f, f, added, assoc), do: if(assoc < 0, do: pos, else: pos + added)
  defp map_inside(f, f, _t, _added, _assoc), do: f
  defp map_inside(t, f, t, added, _assoc), do: f + added
  defp map_inside(_pos, f, _t, _added, assoc) when assoc < 0, do: f
  defp map_inside(_pos, f, _t, added, _assoc), do: f + added

  def map_all(pos, ops, assoc), do: Enum.reduce(ops, pos, &map(&2, &1, assoc))

  defp shift(["replace", f, t, runs], by), do: ["replace", f + by, t + by, runs]
  defp shift(["mark", f, t, mark, on], by), do: ["mark", f + by, t + by, mark, on]

  defp shift_ops(x, by), do: %{x | "ops" => Enum.map(x["ops"], &shift(&1, by))}

  defp text_over_text(x, ops) do
    case ops_over(x["ops"], ops) do
      :conflict -> {:conflict, "text"}
      {:ok, []} -> :nothing
      {:ok, ops} -> {:ok, %{x | "ops" => ops}}
    end
  end

  defp text_over_delete(_x, true), do: {:conflict, "deleted"}
  defp text_over_delete(x, false), do: {:ok, x}

  # -- Text against structure --

  # Letters behind the split point go into the new node, the others stay.
  defp text_over_split(x, %{"from" => from, "to" => to} = y, rows) do
    size = Tree.len(row(rows, y["id"]).runs)
    cut = if to > from, do: [["replace", from, to, []]], else: []

    case ops_over(x["ops"], cut) do
      :conflict ->
        {:conflict, "text"}

      {:ok, []} ->
        :nothing

      {:ok, ops} when from == 0 and size - (to - from) > 0 ->
        {:ok, %{x | "ops" => ops}}

      {:ok, ops} ->
        to_half(x, ops, y)
    end
  end

  # Every op on one side of the split point: it goes with that half.
  defp to_half(x, ops, %{"from" => from} = y) do
    case ops |> Enum.map(&side(&1, from)) |> Enum.uniq() do
      [:first] -> {:ok, %{x | "ops" => ops}}
      [:second] -> {:ok, %{x | "id" => y["new_id"], "ops" => Enum.map(ops, &shift(&1, -from))}}
      _ -> {:conflict, "text"}
    end
  end

  defp side([_, f, t | _], at) do
    cond do
      t <= at -> :first
      f >= at -> :second
      true -> :both
    end
  end

  # After a merge, typing follows the text into the node that is left.
  defp follow_merge(x, %{"upper" => upper, "lower" => lower}, rows, move) do
    up = row(rows, upper)

    cond do
      x["id"] == lower and survivor(rows, upper, lower) == upper ->
        move.(%{x | "id" => upper}, Tree.len(up.runs))

      x["id"] == upper and survivor(rows, upper, lower) == lower ->
        %{x | "id" => lower}

      true ->
        x
    end
  end

  def survivor(rows, upper, lower) do
    {up, low} = {row(rows, upper), row(rows, lower)}

    if (up && low && up.runs == []) and low.runs != [] and low.level <= up.level,
      do: lower,
      else: upper
  end

  # Two people press Enter at the same spot: two new nodes, one for each.
  defp split_over_split(x, y, rows) do
    size = Tree.len(row(rows, y["id"]).runs)

    cond do
      y["from"] == 0 and size - (y["to"] - y["from"]) > 0 ->
        by = y["to"]
        {:ok, %{x | "from" => max(x["from"] - by, 0), "to" => max(x["to"] - by, 0)}}

      x["from"] >= y["to"] ->
        by = y["to"]
        {:ok, %{x | "id" => y["new_id"], "from" => x["from"] - by, "to" => x["to"] - by}}

      x["to"] <= y["from"] ->
        {:ok, x}

      true ->
        {:refused, "changed"}
    end
  end

  # -- Structure --

  defp same_move?(x, y),
    do: Map.take(x, ~w(type id parent prev)) == Map.take(y, ~w(type id parent prev))

  defp target_changed?(x, y, rows) do
    Enum.any?([x["parent"], x["prev"]], fn target ->
      target && (deleted?(y, rows, target) or (y["type"] in @moves and y["id"] == target))
    end)
  end

  # Did the change touch the node or anything below it? Moving a node out does not count.
  defp touches?(y, before, later, id) do
    below = subtree(before, id)
    added = subtree(later, id) -- below

    added != [] or
      (y["type"] != "move" and
         Enum.any?([y["id"], y["upper"], y["lower"]], &(not is_nil(&1) and &1 in below)))
  end

  defp deleted?(%{"type" => "delete", "id" => gone}, rows, id), do: id in subtree(rows, gone)
  defp deleted?(_y, _rows, _id), do: false

  @doc "The ids of a node and everything below it."
  def subtree(rows, id) do
    case Enum.find_index(rows, &(&1.id == id)) do
      nil -> []
      i -> rows |> Enum.slice(i, Tree.subtree_end(rows, i) - i) |> Enum.map(& &1.id)
    end
  end

  defp row(rows, id), do: Enum.find(rows, &(&1.id == id))
end
