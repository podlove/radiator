defmodule RadiatorWeb.AdminPodcastTreeTest do
  use RadiatorWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias Radiator.Podcasts

  setup :register_and_log_in_user

  setup %{user: user} do
    podcast = Podcasts.create_podcast!(%{title: "Test Show"}, actor: user)
    episode = Podcasts.create_episode!(%{podcast_id: podcast.id, title: "Erste Folge"})

    %{podcast: podcast, episode: episode}
  end

  test "lists the own podcasts with their episodes", %{conn: conn, podcast: podcast} do
    other_user = register_user("other@example.com")
    Podcasts.create_podcast!(%{title: "Fremde Show"}, actor: other_user)

    {:ok, live, _html} = live(conn, ~p"/admin/podcasts")

    assert has_element?(live, "#tree-podcast-#{podcast.id}", "Test Show")
    assert has_element?(live, "#tree-podcast-#{podcast.id}", "Erste Folge")
    refute has_element?(live, "#podcast-tree", "Fremde Show")
  end

  test "opens the podcast of the page and marks it", %{conn: conn, podcast: podcast} do
    {:ok, live, _html} = live(conn, ~p"/admin/podcasts/#{podcast.id}")

    assert has_element?(live, "#tree-podcast-#{podcast.id}[open] summary.menu-active")
  end

  test "marks the episode of the page", %{conn: conn, podcast: podcast, episode: episode} do
    {:ok, live, _html} = live(conn, ~p"/admin/podcasts/#{podcast.id}/episodes/#{episode.id}/edit")

    assert has_element?(live, "#tree-podcast-#{podcast.id}[open]")
    refute has_element?(live, "#tree-podcast-#{podcast.id} summary.menu-active")
    assert has_element?(live, "#tree-episode-#{episode.id}.menu-active")
  end

  test "the dashboard has no tree", %{conn: conn} do
    {:ok, live, _html} = live(conn, ~p"/admin")

    refute has_element?(live, "#podcast-tree")
  end
end
