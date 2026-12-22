defmodule RadiatorWeb.Admin.EpisodeLive.OutlinePrototype do
  @moduledoc """
  PROTOTYPE, throwaway. Question: how does editing together feel: presence, save
  timing, conflict message? (https://github.com/podlove/radiator/issues/666)

  Builds on variant A of https://github.com/podlove/radiator/issues/665: one
  ProseMirror document for the whole outline, below the episode header. Everybody
  who opens the same episode works in the same outline, which lives in `Shared`.
  Everybody sees the others' cursors and selections. Three variants, switchable
  with `?variant=`:

    * `a`, in the margin: who is in a node shows next to its bullet. Typing is
      sent after a short pause.
    * `b`, live: cursors and selections carry names, notices appear at the node.
      Every key is sent.
    * `c`, sidebar: who is where, what needs a decision and what happened, in a
      column next to the outline. Text is sent when leaving the node.

  Nothing is saved: the outline lives in `Shared` until the server stops.
  """
  use RadiatorWeb, :live_component

  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Shared

  @names %{"a" => "Am Rand", "b" => "Live", "c" => "Seitenleiste"}

  @impl true
  def mount(socket), do: {:ok, assign(socket, joined: nil, sample: "example")}

  # Somebody else's change, the people, or a reset: straight to the browser.
  @impl true
  def update(%{incoming: msg}, socket), do: {:ok, push_event(socket, "outline:incoming", msg)}

  def update(assigns, socket) do
    changed? = socket.assigns[:variant] != assigns.variant
    socket = assign(socket, assigns)
    episode = socket.assigns.episode.id

    socket =
      cond do
        not connected?(socket) ->
          socket

        is_nil(socket.assigns.joined) ->
          joined = Shared.join(episode, socket.assigns.user.email)
          assign(socket, joined: Map.put(joined, :ghost, Ecto.UUID.generate()))

        changed? ->
          update(socket, :joined, &Map.merge(&1, Shared.snapshot(episode)))

        true ->
          socket
      end

    {:ok, socket}
  end

  @impl true
  def handle_event("command", %{"cmd" => cmd, "seen" => seen}, socket),
    do: {:reply, Shared.command(episode(socket), cmd, seen), socket}

  def handle_event("since", %{"seen" => seen}, socket),
    do:
      {:reply, Map.put(Shared.since(episode(socket), seen), :me, socket.assigns.joined.me),
       socket}

  def handle_event("inbox", %{"runs" => runs}, socket),
    do: {:reply, Shared.inbox(episode(socket), runs), socket}

  def handle_event("presence", %{"at" => at, "typing" => typing}, socket) do
    Shared.presence(episode(socket), at, typing)
    {:noreply, socket}
  end

  def handle_event("carla", %{"id" => id, "pos" => pos}, socket) do
    Shared.carla(episode(socket), id, pos)
    {:noreply, socket}
  end

  def handle_event("load", %{"sample" => sample}, socket) do
    Shared.reset(episode(socket), sample)
    {:noreply, assign(socket, :sample, sample)}
  end

  defp episode(socket), do: socket.assigns.episode.id

  # -- Page --

  @impl true
  def render(assigns) do
    ~H"""
    <div class={"op op-a op-#{@variant}"}>
      {render_slot(@header)}
      <div
        :if={@joined}
        id={"op-editor-#{@variant}"}
        phx-hook=".OutlineEditor"
        phx-target={@myself}
        phx-update="ignore"
        data-variant={@variant}
        data-rows={Jason.encode!(@joined.rows)}
        data-number={@joined.number}
        data-me={@joined.me}
        data-people={Jason.encode!(@joined.people)}
        data-ghost={@joined.ghost}
        data-episode={@episode.id}
      >
      </div>
      <details class="op-details">
        <summary>{gettext("Details zur Episode")}</summary>
        {render_slot(@details)}
      </details>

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

  # -- The bar at the bottom, not part of the design --

  defp bar(assigns) do
    keys = Map.keys(@names)
    at = Enum.find_index(keys, &(&1 == assigns.variant))

    assigns =
      assign(assigns,
        name: @names[assigns.variant],
        prev: Enum.at(keys, at - 1),
        next: Enum.at(keys, rem(at + 1, length(keys)))
      )

    ~H"""
    <div id="op-bar" class="op-bar" phx-hook=".OutlineBar" data-variant={@variant}>
      <ol id="op-log" data-log phx-update="ignore" hidden></ol>
      <div class="op-bar-row">
        <.link patch={"?variant=#{@prev}"} data-prev aria-label="Vorige Variante">‹</.link>
        <strong>{String.upcase(@variant)} · {@name}</strong>
        <.link patch={"?variant=#{@next}"} data-next aria-label="Nächste Variante">›</.link>
        <span id="op-save" phx-update="ignore" class="op-bar-group">
          <em>Senden</em>
          <button data-save="key">jede Taste</button>
          <button data-save="pause">nach Pause</button>
          <button data-save="leave">beim Verlassen</button>
        </span>
        <span id="op-settings" phx-update="ignore" class="op-bar-group">
          <em>Netz</em>
          <button :for={ms <- [0, 100, 300, 1000]} data-delay={ms}>{ms} ms</button>
        </span>
        <button id="op-carla" phx-update="ignore" data-carla>Carla tippt mit</button>
        <button id="op-drop" phx-update="ignore" data-drop>Nachricht verlieren</button>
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
