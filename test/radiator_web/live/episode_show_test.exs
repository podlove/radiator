defmodule RadiatorWeb.EpisodeShowTest do
  use RadiatorWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias Radiator.Podcasts
  alias Radiator.Podcasts.EpisodeContributor

  setup :register_and_log_in_user

  setup %{user: user} do
    podcast = Podcasts.create_podcast!(%{title: "Test Show"}, actor: user)

    episode =
      Podcasts.create_episode!(%{
        podcast_id: podcast.id,
        title: "Erste Folge",
        subtitle: "Ein Anfang",
        number: 1,
        duration_seconds: 3723,
        content_html: "<p>Shownotes</p><script>alert(1)</script>",
        enclosure_url: "https://example.com/e.mp3",
        chapters: [%{start_ms: 0, title: "Intro"}, %{start_ms: 65_000, title: "Thema"}]
      })

    %{podcast: podcast, episode: episode}
  end

  defp episode_path(podcast, episode),
    do: ~p"/admin/podcasts/#{podcast.id}/episodes/#{episode.id}"

  test "shows the episode without a form", %{conn: conn, podcast: podcast, episode: episode} do
    {:ok, live, html} = live(conn, episode_path(podcast, episode))

    assert has_element?(live, "#episode-title", "Erste Folge")
    assert html =~ "Ein Anfang"
    assert html =~ "1:02:03"
    assert has_element?(live, "#episode-chapters", "Intro")
    assert has_element?(live, "#episode-chapters", "1:05")
    refute has_element?(live, "main form")
    refute has_element?(live, "main input")
  end

  test "the shownotes render sandboxed", %{conn: conn, podcast: podcast, episode: episode} do
    {:ok, live, _html} = live(conn, episode_path(podcast, episode))

    assert has_element?(live, "iframe#episode-shownotes[sandbox='']")
  end

  test "lists the contributors", %{conn: conn, user: user, podcast: podcast, episode: episode} do
    anna = generate(person(name: "Anna", normalized_name: "anna", user_id: user.id))
    Ash.create!(EpisodeContributor, %{episode_id: episode.id, person_id: anna.id, role: "host"})

    {:ok, live, _html} = live(conn, episode_path(podcast, episode))

    assert has_element?(live, "#episode-contributors", "Anna")
    assert has_element?(live, "#episode-contributors", "host")
  end

  test "links to the edit form", %{conn: conn, podcast: podcast, episode: episode} do
    {:ok, live, _html} = live(conn, episode_path(podcast, episode))

    assert has_element?(live, "#edit-episode[href='#{episode_path(podcast, episode)}/edit']")
  end
end
