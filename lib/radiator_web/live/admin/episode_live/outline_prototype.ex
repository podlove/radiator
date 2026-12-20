defmodule RadiatorWeb.Admin.EpisodeLive.OutlinePrototype do
  @moduledoc """
  PROTOTYPE, throwaway. Question: how does the outline editor feel for one person?
  (https://github.com/podlove/radiator/issues/665)

  Three variants on the episode page, switchable with `?variant=`:

    * `a`, one document: the whole outline is one ProseMirror document, owned by
      the browser. The outline is the page, the episode details are folded below.
    * `b`, the server leads: LiveView renders the rows, one ProseMirror editor
      travels to the node with the cursor. Structure always waits for the server.
      The outline is a tab, with a fixed toolbar.
    * `c`, no library: a `contenteditable` per node and our own code. The outline
      is docked next to the episode.

  Nothing is saved: the outline lives in this component until the page reloads.
  """
  use RadiatorWeb, :live_component

  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Sample
  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Tree

  @names %{"a" => "Ein Dokument", "b" => "Server führt", "c" => "Ohne Bibliothek"}
  @alice ["Alice ", "war ", "hier ", "und ", "tippt ", "vorne ", "mit: "]

  @impl true
  def mount(socket) do
    {:ok,
     socket |> assign(number: 0, generation: 0, inserts: [], refuse: false) |> load("example")}
  end

  # Somebody else types, one word at a time.
  @impl true
  def update(%{alice: %{words: [word | words], id: id, pos: pos}}, socket) do
    case Enum.find(socket.assigns.rows, &(&1.id == id)) do
      nil ->
        {:ok, socket}

      row ->
        pos = min(socket.assigns[:alice_pos] || pos, Tree.len(row.runs))
        runs = [[word, []]]
        number = socket.assigns.number + 1

        {:ok, rows} =
          Tree.apply_command(socket.assigns.rows, text(id, [["replace", pos, pos, runs]]))

        if words != [],
          do:
            send_update_after(
              socket.assigns.myself,
              %{alice: %{words: words, id: id, pos: pos}},
              500
            )

        {:ok,
         socket
         |> assign(rows: rows, number: number, alice_pos: pos + Tree.len(runs), alice_id: id)
         |> update(:inserts, &[{number, id, pos, Tree.len(runs)} | &1])
         |> push_event("outline:remote", %{number: number, id: id, pos: pos, runs: runs})}
    end
  end

  def update(assigns, socket) do
    changed? = socket.assigns[:variant] != assigns.variant
    socket = assign(socket, assigns)

    {:ok,
     if(changed?, do: assign(socket, initial: Jason.encode!(socket.assigns.rows)), else: socket)}
  end

  @impl true
  def handle_event("command", %{"cmd" => cmd, "seen" => seen}, socket) do
    %{rows: rows, refuse: refuse, ghost: ghost} = socket.assigns
    {cmd, socket} = combine(cmd, seen, socket)

    result =
      case cmd do
        _ when refuse ->
          {:error, "Alice hat diesen Node gerade verschoben."}

        # Variant B: the first text in an empty outline creates the node.
        %{"type" => "text", "id" => ^ghost} when rows == [] ->
          {:ok, rows} = Tree.apply_command([], %{"type" => "insert", "id" => ghost})
          Tree.apply_command(rows, cmd)

        _ ->
          Tree.apply_command(rows, cmd)
      end

    socket = assign(socket, :refuse, false)

    case result do
      {:ok, rows} ->
        socket = assign(socket, rows: rows, number: socket.assigns.number + 1)
        {:reply, answer(socket, "saved"), socket}

      :nothing ->
        {:reply, answer(socket, "nothing"), socket}

      {:error, reason} ->
        {:reply, Map.put(answer(socket, "refused"), :reason, reason), socket}
    end
  end

  def handle_event("alice", %{"id" => id}, socket) do
    send_update_after(socket.assigns.myself, %{alice: %{words: @alice, id: id, pos: 0}}, 1_000)
    {:noreply, assign(socket, alice_pos: 0, alice_id: id)}
  end

  def handle_event("refuse", _params, socket), do: {:noreply, update(socket, :refuse, &(!&1))}

  def handle_event("load", %{"sample" => sample}, socket) do
    socket = socket |> load(sample) |> update(:generation, &(&1 + 1))
    {:noreply, assign(socket, initial: Jason.encode!(socket.assigns.rows))}
  end

  defp load(socket, sample),
    do: assign(socket, rows: Sample.rows(sample), ghost: Ecto.UUID.generate(), sample: sample)

  defp answer(socket, status),
    do: %{status: status, number: socket.assigns.number, rows: socket.assigns.rows}

  defp text(id, ops), do: %{"type" => "text", "id" => id, "ops" => ops}

  # The sender had not seen Alice's words yet: move the positions along.
  defp combine(%{"type" => "text", "id" => id} = cmd, seen, socket) do
    ops =
      socket.assigns.inserts
      |> Enum.filter(fn {number, node, _, _} -> number > seen and node == id end)
      |> Enum.reverse()
      |> Enum.reduce(cmd["ops"], fn {_, _, pos, n}, ops ->
        ops |> Tree.rebase(pos, n) |> elem(0)
      end)

    socket =
      if socket.assigns[:alice_id] == id do
        {_, pos} = Tree.rebase(ops, socket.assigns.alice_pos, 0)
        assign(socket, :alice_pos, pos)
      else
        socket
      end

    {%{cmd | "ops" => ops}, socket}
  end

  defp combine(%{"type" => "split", "id" => id} = cmd, seen, socket) do
    by =
      for {number, ^id, pos, n} <- socket.assigns.inserts,
          number > seen,
          pos <= cmd["from"],
          reduce: 0 do
        sum -> sum + n
      end

    {%{cmd | "from" => cmd["from"] + by, "to" => cmd["to"] + by}, socket}
  end

  defp combine(cmd, _seen, socket), do: {cmd, socket}

  # -- Page --

  @impl true
  def render(assigns) do
    ~H"""
    <div class={"op op-#{@variant}"}>
      <div :if={@variant == "a"}>
        {render_slot(@header)}
        <.editor {assigns} />
        <details class="op-details">
          <summary>{gettext("Details zur Episode")}</summary>
          {render_slot(@details)}
        </details>
      </div>

      <div :if={@variant == "b"}>
        <p class="text-sm text-base-content/60">{@podcast.display_title}</p>
        <h1 class="text-2xl font-semibold tracking-tight">{@episode.title}</h1>
        <div role="tablist" class="op-tabs">
          <button
            role="tab"
            id="op-tab-outline"
            class="is-active"
            phx-click={show_tab("outline", "details")}
          >
            Outline
          </button>
          <button role="tab" id="op-tab-details" phx-click={show_tab("details", "outline")}>
            {gettext("Details")}
          </button>
        </div>
        <div id="op-panel-outline"><.editor {assigns} /></div>
        <div id="op-panel-details" class="hidden">{render_slot(@details)}</div>
      </div>

      <div :if={@variant == "c"}>
        {render_slot(@header)}
        {render_slot(@details)}
        <aside class="op-dock">
          <h2>Outline</h2>
          <.editor {assigns} />
        </aside>
      </div>

      <.bar {assigns} />

      <script :type={Phoenix.LiveView.ColocatedHook} name=".OutlineEditor">
        import { OutlineEditor } from "@/js/outline_prototype/index.js";
        export default OutlineEditor;
      </script>
      <script :type={Phoenix.LiveView.ColocatedHook} name=".OutlineBar">
        import { OutlineBar } from "@/js/outline_prototype/index.js";
        export default OutlineBar;
      </script>
    </div>
    """
  end

  defp show_tab(show, hide) do
    JS.show(to: "#op-panel-#{show}")
    |> JS.hide(to: "#op-panel-#{hide}")
    |> JS.add_class("is-active", to: "#op-tab-#{show}")
    |> JS.remove_class("is-active", to: "#op-tab-#{hide}")
  end

  # B: LiveView renders the rows. The editor moves into the host of one of them.
  defp editor(%{variant: "b"} = assigns) do
    ~H"""
    <div
      id={"op-editor-b-#{@generation}"}
      phx-hook=".OutlineEditor"
      phx-target={@myself}
      data-variant="b"
      data-number="0"
      data-ghost={@ghost}
      data-episode={@episode.id}
    >
      <div id={"op-toolbar-#{@generation}"} class="op-toolbar" phx-update="ignore">
        <button type="button" data-act="mark:strong" title="⌘B"><b>B</b></button>
        <button type="button" data-act="mark:em" title="⌘I"><i>I</i></button>
        <button type="button" data-act="mark:strike" title="⌘⇧X"><s>S</s></button>
        <button type="button" data-act="mark:code" title="⌘E">‹›</button>
        <button type="button" data-act="link" title="⌘K">Link</button>
        <span></span>
        <button type="button" data-act="outdent" title="⇧Tab">⇤</button>
        <button type="button" data-act="indent" title="Tab">⇥</button>
        <button type="button" data-act="move_up" title="⌥↑">↑</button>
        <button type="button" data-act="move_down" title="⌥↓">↓</button>
        <span></span>
        <button type="button" data-act="remove" title="⌘⇧⌫">Löschen</button>
      </div>
      <div class="op-rows">
        <.row :if={@rows == []} row={Tree.row(@ghost, 0, [])} ghost />
        <.row :for={row <- @rows} row={row} />
      </div>
    </div>
    """
  end

  # A and C: the browser owns everything in here.
  defp editor(assigns) do
    ~H"""
    <div
      id={"op-editor-#{@variant}-#{@generation}"}
      phx-hook=".OutlineEditor"
      phx-target={@myself}
      phx-update="ignore"
      data-variant={@variant}
      data-rows={@initial}
      data-number="0"
      data-ghost={@ghost}
      data-episode={@episode.id}
    >
    </div>
    """
  end

  attr :row, :map, required: true
  attr :ghost, :boolean, default: false

  defp row(assigns) do
    assigns =
      assign(assigns, json: Jason.encode!(assigns.row.runs), lines: lines(assigns.row.runs))

    ~H"""
    <div
      id={"op-row-#{@row.id}"}
      class={["op-row", @ghost && "is-ghost"]}
      style={"--level:#{@row.level}"}
      data-row={@row.id}
      data-level={@row.level}
      data-runs={@json}
    >
      <span class="op-guides"><i :for={_ <- 1..@row.level//1}></i></span>
      <span class="op-grip" data-handle title="Ziehen zum Verschieben">⠿</span>
      <button type="button" class="op-fold" data-fold tabindex="-1" aria-label="Auf- und zuklappen"></button>
      <div class="op-text" data-static data-saved={@json} phx-no-format>{hd(@lines)}<span :if={length(@lines) > 1} class="op-more">+{length(@lines) - 1} Zeilen</span></div>
      <div id={"op-host-#{@row.id}"} class="op-host" phx-update="ignore"></div>
    </div>
    """
  end

  defp lines(runs) do
    runs
    |> Enum.flat_map(fn [text, marks] ->
      text |> String.split("\n") |> Enum.map(&html(&1, marks)) |> Enum.intersperse(:break)
    end)
    |> Enum.chunk_while(
      [],
      fn
        :break, line -> {:cont, Enum.reverse(line), []}
        part, line -> {:cont, [part | line]}
      end,
      &{:cont, Enum.reverse(&1), []}
    )
    |> Enum.map(&{:safe, &1})
  end

  @tags %{"strong" => "strong", "em" => "em", "strike" => "s", "code" => "code"}

  defp html(text, marks) do
    link =
      Enum.find_value(marks, fn mark ->
        with "link:" <> href <- mark, do: href, else: (_ -> nil)
      end)

    inner = if link, do: link_html(text, link), else: bare_links(text)

    Enum.reduce(marks, inner, fn mark, inner ->
      case @tags do
        %{^mark => tag} -> ["<", tag, ">", inner, "</", tag, ">"]
        _ -> inner
      end
    end)
  end

  defp bare_links(text) do
    ~r/https?:\/\/[^\s]+/
    |> Regex.split(text, include_captures: true)
    |> Enum.map(&if &1 =~ ~r/^https?:\/\//, do: link_html(&1, &1), else: escape(&1))
  end

  defp link_html(text, href) do
    href = if href =~ ~r/^(https?:|mailto:)/, do: escape(href), else: "#"

    [
      ~s(<span class="op-link">),
      escape(text),
      ~s(</span><a class="op-link-icon" target="_blank" rel="noopener" href="),
      href,
      ~s(">↗</a>)
    ]
  end

  defp escape(text), do: text |> Phoenix.HTML.html_escape() |> Phoenix.HTML.safe_to_string()

  # -- The bar at the bottom, not part of the design --

  defp bar(assigns) do
    keys = Map.keys(@names)
    at = Enum.find_index(keys, &(&1 == assigns.variant))

    assigns =
      assign(assigns,
        name: @names[assigns.variant],
        prev: Enum.at(keys, at - 1),
        next: Enum.at(keys, rem(at + 1, 3))
      )

    ~H"""
    <div id="op-bar" class="op-bar" phx-hook=".OutlineBar" data-variant={@variant}>
      <ol id="op-log" data-log phx-update="ignore" hidden></ol>
      <div class="op-bar-row">
        <.link patch={"?variant=#{@prev}"} data-prev aria-label="Vorige Variante">‹</.link>
        <strong>{String.upcase(@variant)} · {@name}</strong>
        <.link patch={"?variant=#{@next}"} data-next aria-label="Nächste Variante">›</.link>
        <span id="op-settings" phx-update="ignore" class="op-bar-group">
          <em>Netz</em>
          <button :for={ms <- [0, 100, 200, 500]} data-delay={ms}>{ms} ms</button>
        </span>
        <span class="op-bar-group">
          <span id="op-modes" phx-update="ignore" class={@variant == "b" && "is-fixed"}>
            <em>Enter, Tab …</em>
            <button data-mode="instant">sofort</button>
            <button data-mode="wait">warten</button>
          </span>
        </span>
        <button id="op-alice" data-alice>Alice tippt mit</button>
        <button phx-click="refuse" phx-target={@myself} class={@refuse && "is-on"}>
          Nächste ablehnen
        </button>
        <button id="op-online" phx-update="ignore" data-online>Verbindung trennen</button>
        <button
          phx-click="load"
          phx-target={@myself}
          phx-value-sample={if @sample == "empty", do: "example", else: "empty"}
        >
          {if @sample == "empty", do: "Beispiel laden", else: "Leeren"}
        </button>
        <button id="op-toggle-log" phx-update="ignore" data-toggle-log>Protokoll</button>
        <span id="op-status" phx-update="ignore" data-status data-state="ok">Gespeichert</span>
      </div>
    </div>
    """
  end
end
