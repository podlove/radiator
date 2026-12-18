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

  test "lists the own podcasts, folded", %{conn: conn, podcast: podcast} do
    other_user = register_user("other@example.com")
    Podcasts.create_podcast!(%{title: "Fremde Show"}, actor: other_user)

    {:ok, live, _html} = live(conn, ~p"/admin/podcasts")

    assert has_element?(live, "#tree-podcast-#{podcast.id}", "Test Show")
    refute has_element?(live, "#tree-episodes-#{podcast.id}")
    refute has_element?(live, "#podcast-tree", "Fremde Show")
  end

  test "unfolds the podcast of the page and marks it", %{conn: conn, podcast: podcast} do
    {:ok, live, _html} = live(conn, ~p"/admin/podcasts/#{podcast.id}")

    assert has_element?(live, "#tree-podcast-#{podcast.id} > a.menu-active")
    assert has_element?(live, "#tree-episodes-#{podcast.id}", "Erste Folge")
  end

  test "folds the other podcasts", %{conn: conn, user: user, podcast: podcast} do
    other = Podcasts.create_podcast!(%{title: "Zweite Show"}, actor: user)
    Podcasts.create_episode!(%{podcast_id: other.id, title: "Andere Folge"})

    {:ok, live, _html} = live(conn, ~p"/admin/podcasts/#{podcast.id}")

    assert has_element?(live, "#tree-podcast-#{other.id}", "Zweite Show")
    refute has_element?(live, "#tree-episodes-#{other.id}")
    refute has_element?(live, "#podcast-tree", "Andere Folge")
  end

  test "marks the episode of the page", %{conn: conn, podcast: podcast, episode: episode} do
    {:ok, live, _html} = live(conn, ~p"/admin/podcasts/#{podcast.id}/episodes/#{episode.id}/edit")

    assert has_element?(live, "#tree-episodes-#{podcast.id}")
    refute has_element?(live, "#tree-podcast-#{podcast.id} > a.menu-active")
    assert has_element?(live, "#tree-episode-#{episode.id}.menu-active")
  end

  test "the dashboard lists the podcasts folded", %{conn: conn, podcast: podcast} do
    {:ok, live, _html} = live(conn, ~p"/admin")

    assert has_element?(live, "#tree-podcast-#{podcast.id}", "Test Show")
    refute has_element?(live, "#tree-episodes-#{podcast.id}")
  end
end
