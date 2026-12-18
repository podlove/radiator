defmodule RadiatorWeb.Admin.PodcastTree do
  @moduledoc """
  The navigation that `Layouts.admin` shows: the actor's podcasts, the
  episodes of the selected one, and which entry the current page is about.

  The admin `live_session` mounts it for every admin LiveView; each hands it
  to the layout with `podcast_tree={@podcast_tree}`.

  The selection comes from the route params: `/podcasts/:id` selects a
  podcast, `/podcasts/:podcast_id/episodes/:id` an episode of it. Pages beside
  the podcasts mark their navigation entry through `section`, derived from the
  LiveView.
  """

  import Phoenix.Component, only: [assign: 3]

  require Ash.Query

  alias Radiator.Podcasts.Episode
  alias Radiator.Podcasts.Podcast
  alias RadiatorWeb.Admin.ContributorLive

  defstruct podcasts: [], podcast_id: nil, episode_id: nil, section: nil

  def on_mount(:default, params, _session, socket) do
    {podcast_id, episode_id} = selection(params)

    tree = %__MODULE__{
      podcast_id: podcast_id,
      episode_id: episode_id,
      section: section(socket.view)
    }

    {:cont, socket |> assign(:podcast_tree, tree) |> reload()}
  end

  @doc """
  Re-reads the podcasts, for pages that add, remove or sync them in place.
  """
  def reload(%{assigns: %{podcast_tree: tree, current_user: actor}} = socket) do
    assign(socket, :podcast_tree, %{tree | podcasts: read_podcasts(actor, tree.podcast_id)})
  end

  defp selection(%{"podcast_id" => podcast_id, "id" => episode_id}), do: {podcast_id, episode_id}
  defp selection(%{"podcast_id" => podcast_id}), do: {podcast_id, nil}
  defp selection(%{"id" => podcast_id}), do: {podcast_id, nil}
  defp selection(_params), do: {nil, nil}

  defp section(ContributorLive.Index), do: :contributors
  defp section(_view), do: nil

  # Only what the tree shows: the accordion unfolds just the selected podcast,
  # and episode descriptions can be large.
  defp read_podcasts(actor, podcast_id) do
    Podcast
    |> Ash.Query.select([:title, :feed_url, :image_url])
    |> Ash.Query.load(:display_title)
    |> load_episodes(podcast_id)
    |> Ash.Query.sort(display_title: :asc)
    |> Ash.read!(actor: actor)
  end

  defp load_episodes(query, nil), do: query

  defp load_episodes(query, podcast_id) do
    episodes =
      Episode
      |> Ash.Query.select([:title, :number])
      |> Ash.Query.filter(podcast_id == ^podcast_id)

    Ash.Query.load(query, episodes: episodes)
  end
end
