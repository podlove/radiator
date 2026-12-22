defmodule RadiatorWeb.Admin.EpisodeLive.Show do
  use RadiatorWeb, :live_view

  require Ash.Query

  alias Radiator.Podcasts.Episode
  alias Radiator.Podcasts.EpisodeContributor
  alias Radiator.Podcasts.EpisodeType
  alias Radiator.Podcasts.Podcast
  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype
  alias RadiatorWeb.Formatting

  # PROTOTYPE, throwaway: the page markup, split so that the variants can place it.
  embed_templates "outline_prototype/episode_*"

  @impl true
  def mount(%{"podcast_id" => podcast_id, "id" => id}, _session, socket) do
    actor = socket.assigns.current_user
    podcast = Ash.get!(Podcast, podcast_id, load: [:display_title], actor: actor)
    episode = load_episode(podcast, id, actor)

    socket
    |> assign(podcast: podcast, episode: episode, page_title: episode.title)
    |> ok()
  end

  # PROTOTYPE, throwaway: ?variant=a|b|c shows the outline editor, only in development.
  @impl true
  def handle_params(params, _uri, socket) do
    variant =
      if Application.get_env(:radiator, :dev_routes) && params["variant"] in ~w(a b c),
        do: params["variant"]

    {:noreply, assign(socket, :variant, variant)}
  end

  # PROTOTYPE, throwaway: the shared outline talks to the editor component.
  @impl true
  def handle_info({:outline_prototype, msg}, socket) do
    send_update(OutlinePrototype, id: "outline-prototype", incoming: msg)
    {:noreply, socket}
  end

  defp load_episode(podcast, id, actor) do
    contributors =
      EpisodeContributor
      |> Ash.Query.sort(:inserted_at)
      |> Ash.Query.load(:person)

    Episode
    |> Ash.Query.filter(id == ^id and podcast_id == ^podcast.id)
    |> Ash.Query.load(contributors: contributors)
    |> Ash.read_one!(actor: actor, not_found_error?: true)
  end

  # Number, season and type in one line, e.g. "Staffel 2 · Folge 14 · Bonus".
  defp episode_meta(episode) do
    [
      episode.season && gettext("Staffel %{season}", season: episode.season),
      episode.number && gettext("Folge %{number}", number: episode.number),
      episode.episode_type && EpisodeType.label(episode.episode_type)
    ]
    |> Enum.filter(& &1)
    |> Enum.join(" · ")
  end

  defp chapter_time(start_ms), do: Formatting.duration(div(start_ms, 1000))

  defp file_size(nil), do: nil

  defp file_size(bytes) when bytes >= 1_000_000,
    do: "#{Float.round(bytes / 1_000_000, 1)} MB"

  defp file_size(bytes) when bytes >= 1_000, do: "#{Float.round(bytes / 1_000, 1)} kB"
  defp file_size(bytes), do: "#{bytes} B"

  attr :label, :string, required: true
  attr :value, :any, default: nil
  attr :href, :string, default: nil

  defp field(assigns) do
    ~H"""
    <div class="min-w-0">
      <dt class="text-xs font-medium uppercase tracking-wide text-base-content/50">{@label}</dt>
      <dd class="mt-0.5 truncate">
        <a
          :if={@href && @value}
          href={@href}
          target="_blank"
          rel="noopener"
          class="link link-hover"
          title={@value}
        >
          {@value}
        </a>
        <span :if={!@href && @value} title={@value}>{@value}</span>
        <span :if={!@value} class="text-base-content/40">–</span>
      </dd>
    </div>
    """
  end
end
