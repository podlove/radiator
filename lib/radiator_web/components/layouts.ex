defmodule RadiatorWeb.Layouts do
  @moduledoc """
  This module holds layouts and related functionality
  used by your application.
  """
  use RadiatorWeb, :html

  # Embed all files in layouts/* within this module.
  # The default root.html.heex file contains the HTML
  # skeleton of your application, namely HTML headers
  # and other static content.
  embed_templates "layouts/*"

  @doc """
  Renders your app layout.

  This function is typically invoked from every template,
  and it often contains your application menu, sidebar,
  or similar.

  ## Examples

      <Layouts.app flash={@flash} current_scope={@current_scope}>
        <h1>Content</h1>
      </Layouts.app>

  """
  attr :flash, :map, required: true, doc: "the map of flash messages"

  attr :current_scope, :map,
    default: nil,
    doc: "the current [scope](https://phoenix.hexdocs.pm/scopes.html)"

  slot :inner_block, required: true

  def app(assigns) do
    ~H"""
    <main class="px-4 py-20 sm:px-6 lg:px-8">
      <div class="mx-auto max-w-4xl space-y-4">
        {render_slot(@inner_block)}
      </div>
    </main>

    <.flash_group flash={@flash} />
    """
  end

  @doc """
  Renders a landingppage layout.

  This function is typically invoked from every template,
  and it often contains your application menu, sidebar,
  or similar.

  ## Examples

      <Layouts.landing flash={@flash} current_scope={@current_scope}>
        <h1>Content</h1>
      </Layouts.landing>

  """
  attr :flash, :map, required: true, doc: "the map of flash messages"

  attr :current_scope, :map,
    default: nil,
    doc: "the current [scope](https://phoenix.hexdocs.pm/scopes.html)"

  slot :inner_block, required: true

  def landing(assigns) do
    ~H"""
    <.navbar current_scope={@current_scope} />
    <main class="p-4 sm:p-6 lg:p-8">
      {render_slot(@inner_block)}
    </main>

    <.flash_group flash={@flash} />
    """
  end

  @doc """
  Renders the admin layout: a top bar, the navigation on the left and the page
  in the main area.

  The navigation lists the actor's podcasts and, below them, the cross-podcast
  sections such as the contributors. The podcast the page is about is marked
  and unfolds its episodes; the tree's `section` marks one of the other entries
  instead. Only the navigation and the main area scroll. From `lg` on the
  navigation folds to icons (`data-sidebar` on `<html>`, see `root.html.heex`);
  below `lg` it becomes an off-canvas drawer.

  ## Examples

      <Layouts.admin flash={@flash} current_scope={@current_scope} podcast_tree={@podcast_tree}>
        <h1>Content</h1>
      </Layouts.admin>

  """
  attr :flash, :map, required: true, doc: "the map of flash messages"

  attr :current_scope, :map,
    default: nil,
    doc: "the current [scope](https://phoenix.hexdocs.pm/scopes.html)"

  attr :podcast_tree, :map,
    required: true,
    doc: "the navigation state, see `RadiatorWeb.Admin.PodcastTree`"

  slot :inner_block, required: true

  def admin(assigns) do
    ~H"""
    <div class="flex h-dvh flex-col">
      <%!-- Spans the full width like a backend top bar: the toggle sits in a
           cell as wide as the folded sidebar, so its icon lines up with the
           sidebar icons below. --%>
      <header class="flex h-12 shrink-0 items-center bg-base-300 pr-2">
        <%!-- Below lg the drawer checkbox opens the navigation; from lg on it
             is always open and the button folds it instead. --%>
        <label
          for="admin-drawer"
          aria-label={gettext("Navigation öffnen")}
          class="grid h-full w-16 shrink-0 cursor-pointer place-items-center transition-colors hover:bg-base-content/10 lg:hidden"
        >
          <.icon name="hero-bars-3" class="size-5" />
        </label>
        <button
          type="button"
          phx-click={JS.dispatch("phx:toggle-sidebar")}
          aria-label={gettext("Navigation ein- oder ausklappen")}
          class="hidden h-full w-16 shrink-0 cursor-pointer place-items-center transition-colors hover:bg-base-content/10 lg:grid"
        >
          <.icon name="hero-bars-3" class="size-5" />
        </button>
        <.link navigate={~p"/admin"} class="flex items-center gap-2 px-2 font-semibold">
          🔥 Radiator
        </.link>
        <div class="ml-auto flex items-center gap-2">
          <.link href={~p"/"} class="btn btn-ghost btn-sm">
            <.icon name="hero-globe-alt" class="size-4" />
            <span class="hidden sm:inline">{gettext("Zur Website")}</span>
          </.link>
          <.theme_toggle />
          <.user_menu current_scope={@current_scope} />
        </div>
      </header>

      <div class="drawer min-h-0 flex-1 lg:drawer-open">
        <input id="admin-drawer" type="checkbox" class="drawer-toggle" />

        <main class="drawer-content min-h-0 min-w-0 overflow-y-auto">
          <div class="mx-auto max-w-4xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
            {render_slot(@inner_block)}
          </div>
        </main>

        <%!-- daisyUI pins the drawer to the viewport; keep it below the top bar
             so the toggle stays reachable while the drawer is open. --%>
        <div class="drawer-side top-12 z-30 h-[calc(100dvh-3rem)]">
          <label
            for="admin-drawer"
            aria-label={gettext("Navigation schließen")}
            class="drawer-overlay"
          ></label>
          <%!-- Areas stack top to bottom (podcasts, contributors, …) and scroll
               together, so a long episode list never hides the areas below. --%>
          <nav class="flex h-full w-72 flex-col overflow-y-auto bg-base-300 transition-[width] duration-200 sidebar-folded:w-16">
            <.podcast_tree tree={@podcast_tree} />

            <h2 class="pt-3 pr-3 pl-4 text-xs font-semibold tracking-wide text-base-content/60 uppercase sidebar-folded:hidden">
              {gettext("Personen")}
            </h2>
            <ul class="menu w-full">
              <li>
                <.link
                  id="nav-contributors"
                  navigate={~p"/admin/contributors"}
                  title={gettext("Mitwirkende")}
                  class={[
                    "flex items-center gap-2 sidebar-folded:justify-center sidebar-folded:px-0",
                    @podcast_tree.section == :contributors && "menu-active"
                  ]}
                >
                  <span class="grid size-7 shrink-0 place-items-center rounded-field bg-base-100">
                    <.icon name="hero-users" class="size-4 opacity-60" />
                  </span>
                  <span class="font-medium sidebar-folded:hidden">{gettext("Mitwirkende")}</span>
                </.link>
              </li>
            </ul>
          </nav>
        </div>
      </div>
    </div>

    <.flash_group flash={@flash} />
    """
  end

  attr :tree, :map, required: true

  # Accordion: only the podcast the page is about shows its episodes, so a
  # click on a podcast opens it and folds the previous one.
  defp podcast_tree(assigns) do
    ~H"""
    <div id="podcast-tree" class="flex flex-col">
      <div class="flex shrink-0 items-center justify-between pt-3 pr-3 pl-4 sidebar-folded:hidden">
        <.link
          navigate={~p"/admin/podcasts"}
          class="text-xs font-semibold tracking-wide text-base-content/60 uppercase transition-colors hover:text-base-content"
        >
          {gettext("Podcasts")}
        </.link>
        <div class="flex gap-1">
          <.link
            navigate={~p"/admin/podcasts/new"}
            class="tooltip tooltip-left btn btn-square btn-ghost btn-xs"
            data-tip={gettext("Neuer Podcast")}
            aria-label={gettext("Neuer Podcast")}
          >
            <.icon name="hero-plus" class="size-4" />
          </.link>
          <.link
            navigate={~p"/admin/podcasts/import"}
            class="tooltip tooltip-left btn btn-square btn-ghost btn-xs"
            data-tip={gettext("Podcast importieren")}
            aria-label={gettext("Podcast importieren")}
          >
            <.icon name="hero-arrow-down-tray" class="size-4" />
          </.link>
        </div>
      </div>

      <p
        :if={@tree.podcasts == []}
        class="px-4 py-2 text-sm text-base-content/60 sidebar-folded:hidden"
      >
        {gettext("Noch keine Podcasts.")}
      </p>

      <ul class="menu w-full flex-nowrap gap-1">
        <li :for={podcast <- @tree.podcasts} id={"tree-podcast-#{podcast.id}"}>
          <.link
            navigate={~p"/admin/podcasts/#{podcast}"}
            title={podcast.display_title}
            class={[
              "flex min-w-0 items-center gap-2 sidebar-folded:justify-center sidebar-folded:px-0",
              podcast.id == @tree.podcast_id && is_nil(@tree.episode_id) && "menu-active"
            ]}
          >
            <span class="grid size-7 shrink-0 place-items-center overflow-hidden rounded-field bg-base-100">
              <img
                :if={podcast.image_url}
                src={podcast.image_url}
                alt=""
                loading="lazy"
                class="size-full object-cover"
              />
              <.icon :if={!podcast.image_url} name="hero-microphone" class="size-4 opacity-60" />
            </span>
            <span class="grow truncate font-medium sidebar-folded:hidden">
              {podcast.display_title}
            </span>
            <.icon
              name="hero-chevron-right"
              class={[
                "size-3.5 shrink-0 opacity-40 transition-transform sidebar-folded:hidden",
                podcast.id == @tree.podcast_id && "rotate-90"
              ]}
            />
          </.link>
          <ul
            :if={podcast.id == @tree.podcast_id}
            id={"tree-episodes-#{podcast.id}"}
            class="sidebar-folded:hidden"
          >
            <li>
              <.link
                navigate={~p"/admin/podcasts/#{podcast}/episodes/new"}
                class="text-base-content/60"
              >
                <.icon name="hero-plus" class="size-3.5" /> {gettext("Neue Episode")}
              </.link>
            </li>
            <li :for={episode <- podcast.episodes}>
              <.link
                id={"tree-episode-#{episode.id}"}
                navigate={~p"/admin/podcasts/#{podcast}/episodes/#{episode}/edit"}
                class={["flex min-w-0", episode.id == @tree.episode_id && "menu-active"]}
              >
                <span :if={episode.number} class="shrink-0 tabular-nums opacity-50">
                  {episode.number}
                </span>
                <span class="truncate">{episode.title}</span>
              </.link>
            </li>
          </ul>
        </li>
      </ul>
    </div>
    """
  end

  attr :current_scope, :map, default: nil

  defp user_menu(assigns) do
    ~H"""
    <div :if={has_actor(@current_scope)} class="dropdown dropdown-end">
      <div tabindex="0" role="button" class="btn btn-circle btn-ghost btn-sm">
        <.icon name="hero-user" class="size-5" />
      </div>
      <ul
        tabindex="-1"
        class="menu dropdown-content z-40 mt-2 w-56 rounded-box bg-base-100 p-2 shadow"
      >
        <li class="menu-title truncate">{@current_scope.actor.email}</li>
        <li>
          <.link href={~p"/sign-out"} method="delete">
            <.icon name="hero-arrow-right-start-on-rectangle" class="size-4" />
            {gettext("Abmelden")}
          </.link>
        </li>
      </ul>
    </div>
    """
  end

  attr :current_scope, :map,
    default: nil,
    doc: "the current [scope](https://phoenix.hexdocs.pm/scopes.html)"

  defp navbar(assigns) do
    ~H"""
    <div class="navbar bg-base-100 shadow-sm">
      <div class="navbar-start">
        <div class="dropdown">
          <div tabindex="0" role="button" class="btn btn-ghost lg:hidden">
            <.icon name="hero-bars-3-center-left" class="size-5" />
          </div>
          <ul
            tabindex="-1"
            class="menu menu-sm dropdown-content bg-base-100 rounded-box z-1 mt-3 w-52 p-2 shadow"
          >
            <li><.link href={~p"/"}>Home</.link></li>
            <li><.link href={~p"/podcasts"}>Podcasts</.link></li>
          </ul>
        </div>
        <a class="text-xl" href="/">🔥 Radiator</a>
      </div>
      <div class="navbar-center hidden md:flex">
        <ul class="menu menu-horizontal px-1">
          <li><.link href={~p"/"}>Home</.link></li>
          <li><.link href={~p"/podcasts"}>Podcasts</.link></li>
        </ul>
      </div>
      <div class="navbar-end gap-4">
        <.link
          href={~p"/admin"}
          class="btn btn-sm btn-soft btn-primary gap-1.5"
        >
          <.icon name="hero-wrench-screwdriver" class="size-4" />
          <span class="hidden sm:inline">Admin</span>
        </.link>
        <.theme_toggle />
        <.link :if={!has_actor(@current_scope)} href={~p"/sign-in"} class="btn btn-circle">
          <.icon name="hero-user" class="size-5" />
        </.link>

        <div :if={has_actor(@current_scope)} class="dropdown dropdown-end">
          <div tabindex="0" role="button">
            <div class="group btn btn-circle opacity-75 hover:opacity-100">
              <.icon name="hero-user" class="size-5" />
            </div>
          </div>
          <ul
            tabindex="-1"
            class="menu menu-md dropdown-content bg-base-100 rounded-box z-1 mt-3 w-52 p-2 shadow"
          >
            <li>
              <.link href="#" class="hover:bg-selected">Settings</.link>
            </li>
            <div class="divider md:hidden my-0 px-2.5"></div>
            <li>
              <.link href={~p"/sign-out"} method="delete" class="hover:bg-selected">Logout</.link>
            </li>
          </ul>
        </div>
      </div>
    </div>
    """
  end

  @doc """
  Shows the flash group with standard titles and content.

  ## Examples

      <.flash_group flash={@flash} />
  """
  attr :flash, :map, required: true, doc: "the map of flash messages"
  attr :id, :string, default: "flash-group", doc: "the optional id of flash container"

  def flash_group(assigns) do
    ~H"""
    <div id={@id} aria-live="polite">
      <.flash kind={:info} flash={@flash} />
      <.flash kind={:error} flash={@flash} />

      <.flash
        id="client-error"
        kind={:error}
        title={gettext("We can't find the internet")}
        phx-disconnected={
          show(".phx-client-error #client-error")
          |> JS.remove_attribute("hidden", to: ".phx-client-error #client-error")
        }
        phx-connected={hide("#client-error") |> JS.set_attribute({"hidden", ""})}
        hidden
      >
        {gettext("Attempting to reconnect")}
        <.icon name="hero-arrow-path" class="ml-1 size-3 motion-safe:animate-spin" />
      </.flash>

      <.flash
        id="server-error"
        kind={:error}
        title={gettext("Something went wrong!")}
        phx-disconnected={
          show(".phx-server-error #server-error")
          |> JS.remove_attribute("hidden", to: ".phx-server-error #server-error")
        }
        phx-connected={hide("#server-error") |> JS.set_attribute({"hidden", ""})}
        hidden
      >
        {gettext("Attempting to reconnect")}
        <.icon name="hero-arrow-path" class="ml-1 size-3 motion-safe:animate-spin" />
      </.flash>
    </div>
    """
  end

  @doc """
  Provides dark vs light theme toggle based on themes defined in app.css.

  See <head> in root.html.heex which applies the theme before page load.
  """
  def theme_toggle(assigns) do
    ~H"""
    <div class="card relative flex flex-row items-center border-2 border-base-300 bg-base-300 rounded-full">
      <div class="absolute w-1/3 h-full rounded-full border-1 border-base-200 bg-base-100 brightness-200 left-0 [[data-theme=light]_&]:left-1/3 [[data-theme=dark]_&]:left-2/3 [[data-theme-source=system]_&]:!left-0 transition-[left]" />

      <button
        class="flex p-2 cursor-pointer w-1/3"
        phx-click={JS.dispatch("phx:set-theme")}
        data-phx-theme="system"
      >
        <.icon name="hero-computer-desktop-micro" class="size-4 opacity-75 hover:opacity-100" />
      </button>

      <button
        class="flex p-2 cursor-pointer w-1/3"
        phx-click={JS.dispatch("phx:set-theme")}
        data-phx-theme="light"
      >
        <.icon name="hero-sun-micro" class="size-4 opacity-75 hover:opacity-100" />
      </button>

      <button
        class="flex p-2 cursor-pointer w-1/3"
        phx-click={JS.dispatch("phx:set-theme")}
        data-phx-theme="dark"
      >
        <.icon name="hero-moon-micro" class="size-4 opacity-75 hover:opacity-100" />
      </button>
    </div>
    """
  end

  defp has_actor(%{actor: actor}) when not is_nil(actor), do: true
  defp has_actor(_), do: false
end
