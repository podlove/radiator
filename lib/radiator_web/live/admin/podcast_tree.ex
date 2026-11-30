defmodule RadiatorWeb.Admin.PodcastTree do
  @moduledoc """
  The podcast tree that `Layouts.admin` shows next to the module menu: the
  actor's podcasts with their episodes, and which of them the current page is
  about.

  Every LiveView of the Podcasts module mounts it with
  `on_mount RadiatorWeb.Admin.PodcastTree` and hands it to the layout with
  `podcast_tree={@podcast_tree}`.

  The selection comes from the route params: `/podcasts/:id` selects a
  podcast, `/podcasts/:podcast_id/episodes/:id` an episode of it.
  """

  import Phoenix.Component, only: [assign: 3]

  alias Radiator.Podcasts.Episode
  alias Radiator.Podcasts.Podcast

  defstruct podcasts: [], podcast_id: nil, episode_id: nil

  def on_mount(:default, params, _session, socket) do
    {podcast_id, episode_id} = selection(params)
    tree = %__MODULE__{podcast_id: podcast_id, episode_id: episode_id}

    {:cont, socket |> assign(:podcast_tree, tree) |> reload()}
  end

  @doc """
  Re-reads the podcasts, for pages that add, remove or sync them in place.
  """
  def reload(%{assigns: %{podcast_tree: tree, current_user: actor}} = socket) do
    assign(socket, :podcast_tree, %{tree | podcasts: read_podcasts(actor)})
  end

  defp selection(%{"podcast_id" => podcast_id, "id" => episode_id}), do: {podcast_id, episode_id}
  defp selection(%{"podcast_id" => podcast_id}), do: {podcast_id, nil}
  defp selection(%{"id" => podcast_id}), do: {podcast_id, nil}
  defp selection(_params), do: {nil, nil}

  # Only what the tree shows: episode descriptions can be large.
  defp read_podcasts(actor) do
    episodes = Ash.Query.select(Episode, [:title, :number])

    Podcast
    |> Ash.Query.select([:title, :feed_url, :image_url])
    |> Ash.Query.load([:display_title, episodes: episodes])
    |> Ash.Query.sort(display_title: :asc)
    |> Ash.read!(actor: actor)
  end
end
