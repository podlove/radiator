defmodule RadiatorWeb.Admin.HomeLive.Index do
  use RadiatorWeb, :live_view

  @impl true
  def mount(_params, _session, socket) do
    socket
    |> assign(:page_title, "Admin")
    |> ok()
  end
end
