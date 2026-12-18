defmodule RadiatorWeb.AdminContributorsTest do
  use RadiatorWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias Radiator.Podcasts
  alias Radiator.Podcasts.EpisodeContributor
  alias Radiator.Podcasts.Person

  setup :register_and_log_in_user

  defp person!(owner, name, attrs \\ %{}) do
    Ash.create!(Person, Map.merge(%{name: name, user_id: owner.id}, attrs), action: :create)
  end

  defp credit!(episode, person, role) do
    Ash.create!(EpisodeContributor, %{episode_id: episode.id, person_id: person.id, role: role})
  end

  test "lists the contributors of all own podcasts with roles and episode counts", %{
    conn: conn,
    user: user
  } do
    show = Podcasts.create_podcast!(%{title: "Show"}, actor: user)
    other = Podcasts.create_podcast!(%{title: "Other"}, actor: user)
    one = Podcasts.create_episode!(%{podcast_id: show.id, title: "One"})
    two = Podcasts.create_episode!(%{podcast_id: show.id, title: "Two"})
    three = Podcasts.create_episode!(%{podcast_id: other.id, title: "Three"})

    anna = person!(user, "Anna Beispiel")
    credit!(one, anna, "host")
    credit!(two, anna, "host")
    credit!(three, anna, "guest")

    {:ok, live, _html} = live(conn, ~p"/admin/contributors")

    assert has_element?(live, "#contributors-#{anna.id}", "Anna Beispiel")
    assert has_element?(live, "#contributors-#{anna.id}", "Guest, Host")

    assert has_element?(
             live,
             ~s(#contributors-#{anna.id} a[href="/admin/podcasts/#{show.id}"]),
             "2"
           )

    assert has_element?(
             live,
             ~s(#contributors-#{anna.id} a[href="/admin/podcasts/#{other.id}"]),
             "1"
           )
  end

  test "leaves out podcasts the actor is no member of", %{conn: conn, user: user} do
    stranger = register_user("stranger@example.com")
    own = Podcasts.create_podcast!(%{title: "Own"}, actor: user)
    foreign = Podcasts.create_podcast!(%{title: "Foreign"}, actor: stranger)

    shared = person!(user, "Shared")
    credit!(Podcasts.create_episode!(%{podcast_id: own.id, title: "A"}), shared, "host")
    credit!(Podcasts.create_episode!(%{podcast_id: foreign.id, title: "B"}), shared, "guest")

    outsider = person!(stranger, "Outsider")
    credit!(Podcasts.create_episode!(%{podcast_id: foreign.id, title: "C"}), outsider, "host")

    {:ok, live, _html} = live(conn, ~p"/admin/contributors")

    assert has_element?(live, "#contributors-#{shared.id}", "Host")
    refute has_element?(live, "#contributors-#{shared.id}", "Guest")
    refute has_element?(live, "#contributors-#{shared.id}", "Foreign")
    refute has_element?(live, "#contributors", "Outsider")
  end

  test "says so when nobody contributes", %{conn: conn} do
    {:ok, live, _html} = live(conn, ~p"/admin/contributors")

    refute has_element?(live, "#contributors")
    assert render(live) =~ "Noch wirkt niemand an einer Episode mit."
  end

  test "marks its navigation entry", %{conn: conn} do
    {:ok, live, _html} = live(conn, ~p"/admin/contributors")
    assert has_element?(live, "#nav-contributors.menu-active")

    {:ok, live, _html} = live(conn, ~p"/admin/podcasts")
    assert has_element?(live, "#nav-contributors")
    refute has_element?(live, "#nav-contributors.menu-active")
  end
end
