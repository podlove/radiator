defmodule RadiatorWeb.Admin.ContributorLive.Index do
  @moduledoc """
  Everyone credited on the actor's podcasts, across all of them: the roles
  they had and the podcasts they appear in, with their episode count there.
  """

  use RadiatorWeb, :live_view

  alias Radiator.Podcasts
  alias Radiator.Podcasts.Episode
  alias Radiator.Podcasts.EpisodeContributor

  @impl true
  def mount(_params, _session, socket) do
    podcasts = socket.assigns.podcast_tree.podcasts

    contributors =
      socket.assigns.current_user
      |> read_contributors()
      |> Enum.map(&contributor(&1, podcasts))

    socket
    |> assign(:page_title, gettext("Mitwirkende"))
    |> assign(:count, length(contributors))
    |> stream(:contributors, contributors)
    |> ok()
  end

  # Only what the page shows: episode descriptions can be large.
  defp read_contributors(actor) do
    episodes = Ash.Query.select(Episode, [:podcast_id])

    contributions =
      EpisodeContributor
      |> Ash.Query.select([:role, :episode_id])
      |> Ash.Query.load(episode: episodes)

    Podcasts.read_own_contributors!(actor: actor, load: [own_contributions: contributions])
  end

  defp contributor(%{own_contributions: contributions} = person, podcasts) do
    counts = Enum.frequencies_by(contributions, & &1.episode.podcast_id)

    %{
      id: person.id,
      person: person,
      roles: roles(contributions),
      podcasts: for(podcast <- podcasts, count = counts[podcast.id], do: {podcast, count})
    }
  end

  defp roles(contributions) do
    contributions
    |> Enum.map(& &1.role)
    |> Enum.reject(&(&1 in [nil, ""]))
    |> Enum.uniq()
    |> Enum.sort()
  end

  defp initials(name) do
    name
    |> String.split()
    |> Enum.take(2)
    |> Enum.map_join(&String.first/1)
    |> String.upcase()
  end
end
