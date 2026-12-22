defmodule RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Tree do
  @moduledoc """
  PROTOTYPE, throwaway. The rules for one outline, in memory.

  An outline is a flat list of rows in screen order: `%{id, level, runs}`. Runs
  are `[text, marks]` pairs, so positions count what people see. They count
  UTF-16 units, because that is what browsers count.

  `assets/js/outline_prototype/rules.js` has the same rules for the variants that
  do not wait for the server.
  """

  def apply_command(rows, %{"type" => "insert"} = cmd) do
    with {:ok, index, level} <- place(rows, cmd["parent"], cmd["prev"]) do
      {:ok, List.insert_at(rows, index, row(cmd["id"], level, normalize(cmd["runs"] || [])))}
    end
  end

  def apply_command(rows, %{"type" => "text", "id" => id, "ops" => ops}) do
    with {:ok, i} <- find(rows, id) do
      {:ok,
       List.update_at(
         rows,
         i,
         &%{&1 | runs: Enum.reduce(ops, &1.runs, fn op, r -> op(r, op) end)}
       )}
    end
  end

  def apply_command(rows, %{"type" => "split", "id" => id, "new_id" => _} = cmd) do
    with {:ok, i} <- find(rows, id), do: split(rows, i, cmd)
  end

  def apply_command(rows, %{"type" => "merge", "upper" => upper, "lower" => lower}) do
    with {:ok, u} <- find(rows, upper), {:ok, l} <- find(rows, lower) do
      up = Enum.at(rows, u)
      low = Enum.at(rows, l)

      cond do
        l != u + 1 ->
          {:error, "Dazwischen steht inzwischen ein anderer Node."}

        # The node with text survives, except an empty parent.
        up.runs == [] and low.runs != [] and low.level <= up.level ->
          {:ok, List.delete_at(rows, u)}

        true ->
          {:ok,
           rows
           |> shift(l, subtree_end(rows, l), up.level - low.level)
           |> List.delete_at(l)
           |> List.replace_at(u, %{up | runs: normalize(up.runs ++ low.runs)})}
      end
    end
  end

  def apply_command(rows, %{"type" => "indent", "id" => id}) do
    with {:ok, i} <- find(rows, id) do
      if i > 0 and Enum.at(rows, i - 1).level >= Enum.at(rows, i).level,
        do: {:ok, shift(rows, i, subtree_end(rows, i), 1)},
        else: :nothing
    end
  end

  # The siblings after it become its children just by staying where they are.
  def apply_command(rows, %{"type" => "outdent", "id" => id}) do
    with {:ok, i} <- find(rows, id) do
      if Enum.at(rows, i).level > 0,
        do: {:ok, shift(rows, i, subtree_end(rows, i), -1)},
        else: :nothing
    end
  end

  def apply_command(rows, %{"type" => "move_up", "id" => id}) do
    with {:ok, i} <- find(rows, id) do
      case prev_sibling(rows, i) do
        nil -> :nothing
        p -> {:ok, swap(rows, p, i, subtree_end(rows, i))}
      end
    end
  end

  def apply_command(rows, %{"type" => "move_down", "id" => id}) do
    with {:ok, i} <- find(rows, id) do
      next = subtree_end(rows, i)

      if next < length(rows) and Enum.at(rows, next).level == Enum.at(rows, i).level,
        do: {:ok, swap(rows, i, next, subtree_end(rows, next))},
        else: :nothing
    end
  end

  def apply_command(rows, %{"type" => "move", "id" => id} = cmd) do
    with {:ok, i} <- find(rows, id),
         stop = subtree_end(rows, i),
         moved = Enum.slice(rows, i, stop - i),
         rest = Enum.take(rows, i) ++ Enum.drop(rows, stop),
         {:ok, index, level} <- place(rest, cmd["parent"], cmd["prev"]) do
      moved = shift(moved, 0, length(moved), level - hd(moved).level)
      result = Enum.take(rest, index) ++ moved ++ Enum.drop(rest, index)
      if result == rows, do: :nothing, else: {:ok, result}
    end
  end

  def apply_command(rows, %{"type" => "delete", "id" => id}) do
    with {:ok, i} <- find(rows, id) do
      {:ok, Enum.take(rows, i) ++ Enum.drop(rows, subtree_end(rows, i))}
    end
  end

  def apply_command(rows, %{"type" => "links", "id" => id, "links" => links} = cmd) do
    with {:ok, i} <- find(rows, id) do
      row = Enum.at(rows, i)
      [first | others] = links

      {rows, new} =
        if row.runs == [],
          do: {List.replace_at(rows, i, %{row | runs: [[first["url"], []]]}), others},
          else: {rows, links}

      {index, level} =
        cond do
          cmd["folded"] -> {subtree_end(rows, i), row.level}
          kids?(rows, i) -> {i + 1, row.level + 1}
          true -> {i + 1, row.level}
        end

      new = Enum.map(new, &row(&1["id"], level, [[&1["url"], []]]))
      {:ok, Enum.take(rows, index) ++ new ++ Enum.drop(rows, index)}
    end
  end

  # -- Combining: somebody else inserted `n` units at `q` of the same node first --

  def rebase(ops, q, n) do
    {ops, q} =
      Enum.reduce(ops, {[], q}, fn op, {done, q} ->
        {new, q} = rebase_op(op, q, n)
        {Enum.reverse(new) ++ done, q}
      end)

    {Enum.reverse(ops), q}
  end

  defp rebase_op(["mark", from, to, mark, on], q, n) do
    {[
       [
         "mark",
         if(q <= from, do: from + n, else: from),
         if(q < to, do: to + n, else: to),
         mark,
         on
       ]
     ], q}
  end

  defp rebase_op(["replace", from, to, runs], q, n) do
    added = len(runs)

    cond do
      q <= from ->
        {[["replace", from + n, to + n, runs]], q}

      q >= to ->
        {[["replace", from, to, runs]], q + added - (to - from)}

      true ->
        {[
           ["replace", from, q, runs],
           ["replace", from + added + n, from + added + n + to - q, []]
         ], from + added}
    end
  end

  # -- Text --

  def len(runs), do: runs |> Enum.map(fn [text, _] -> units(text) end) |> Enum.sum()

  def text(runs), do: Enum.map_join(runs, fn [text, _] -> text end)

  defp units(text),
    do: div(byte_size(:unicode.characters_to_binary(text, :utf8, {:utf16, :big})), 2)

  defp op(runs, ["replace", from, to, new]), do: replace(runs, from, to, new)

  defp op(runs, ["mark", from, to, mark, on]) do
    middle =
      for [text, marks] <- slice(runs, from, to) do
        marks = Enum.reject(marks, &(&1 == mark or (link?(mark) and link?(&1))))
        [text, if(on, do: Enum.sort([mark | marks]), else: marks)]
      end

    replace(runs, from, to, middle)
  end

  defp link?(mark), do: String.starts_with?(mark, "link:")

  defp replace(runs, from, to, new),
    do: normalize(slice(runs, 0, from) ++ new ++ slice(runs, to, len(runs)))

  defp slice(runs, from, to) do
    {parts, _} =
      Enum.map_reduce(runs, 0, fn [text, marks], start ->
        size = units(text)
        a = max(from - start, 0)
        b = min(to - start, size)
        {[if(b > a, do: cut(text, a, b), else: ""), marks], start + size}
      end)

    Enum.reject(parts, fn [text, _] -> text == "" end)
  end

  defp cut(text, a, b) do
    utf16 = :unicode.characters_to_binary(text, :utf8, {:utf16, :big})

    utf16
    |> binary_part(a * 2, (b - a) * 2)
    |> :unicode.characters_to_binary({:utf16, :big}, :utf8)
  end

  def normalize(runs) do
    runs
    |> Enum.reject(fn [text, _] -> text == "" end)
    |> Enum.chunk_by(fn [_, marks] -> marks end)
    |> Enum.map(fn [[_, marks] | _] = same -> [text(same), marks] end)
  end

  # -- Tree --

  def row(id, level, runs), do: %{id: id, level: level, runs: runs}

  def kids?(rows, i), do: subtree_end(rows, i) > i + 1

  def subtree_end(rows, i) do
    level = Enum.at(rows, i).level
    i + 1 + (rows |> Enum.drop(i + 1) |> Enum.take_while(&(&1.level > level)) |> length())
  end

  defp split(rows, i, cmd) do
    row = Enum.at(rows, i)
    rest = replace(row.runs, cmd["from"], cmd["to"], [])

    cond do
      cmd["from"] == 0 and rest != [] ->
        {:ok,
         rows
         |> List.replace_at(i, %{row | runs: rest})
         |> List.insert_at(i, row(cmd["new_id"], row.level, []))}

      cmd["folded"] ->
        insert_split(rows, i, subtree_end(rows, i), row.level, rest, cmd)

      true ->
        insert_split(rows, i, i + 1, split_level(rows, i), rest, cmd)
    end
  end

  # When a Node has children, the second part becomes its first child.
  defp split_level(rows, i) do
    row = Enum.at(rows, i)
    if kids?(rows, i), do: row.level + 1, else: row.level
  end

  defp insert_split(rows, i, index, level, rest, cmd) do
    old = Enum.at(rows, i)
    new = row(cmd["new_id"], level, slice(rest, cmd["from"], len(rest)))

    {:ok,
     rows
     |> List.replace_at(i, %{old | runs: slice(rest, 0, cmd["from"])})
     |> List.insert_at(index, new)}
  end

  defp find(rows, id) do
    case Enum.find_index(rows, &(&1.id == id)) do
      nil -> {:error, "Diesen Node gibt es nicht mehr."}
      i -> {:ok, i}
    end
  end

  defp place(_rows, nil, nil), do: {:ok, 0, 0}

  defp place(rows, parent, nil) do
    with {:ok, i} <- find(rows, parent), do: {:ok, i + 1, Enum.at(rows, i).level + 1}
  end

  defp place(rows, _parent, prev) do
    with {:ok, i} <- find(rows, prev), do: {:ok, subtree_end(rows, i), Enum.at(rows, i).level}
  end

  defp prev_sibling(rows, i) do
    level = Enum.at(rows, i).level

    Enum.reduce_while((i - 1)..0//-1, nil, fn j, _ ->
      case Enum.at(rows, j).level do
        ^level -> {:halt, j}
        l when l < level -> {:halt, nil}
        _ -> {:cont, nil}
      end
    end)
  end

  defp swap(rows, a, b, stop) do
    Enum.take(rows, a) ++
      Enum.slice(rows, b, stop - b) ++ Enum.slice(rows, a, b - a) ++ Enum.drop(rows, stop)
  end

  defp shift(rows, from, to, by) do
    rows
    |> Enum.with_index()
    |> Enum.map(fn {row, i} ->
      if i in from..(to - 1)//1, do: %{row | level: row.level + by}, else: row
    end)
  end
end
