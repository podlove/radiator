defmodule Radiator.Accounts.User.Changes.ClaimUnconfirmedUser do
  @moduledoc """
  Lets a valid magic link sign in to an account that was never confirmed.

  The confirmation add-on refuses that upsert on purpose. That would lock out
  everybody who registered with a password but never clicked the confirmation
  mail, including users invited to a podcast or episode afterwards.

  Whoever holds the magic link owns the address, so the account is confirmed
  and the upsert then finds a confirmed user and signs in as usual. Nothing
  else about the account changes: its password, API keys and passkeys stay,
  since an invitation must never cost an existing user their way in.
  """

  use Ash.Resource.Change

  require Ash.Query

  @impl true
  def change(changeset, _opts, _context) do
    Ash.Changeset.before_action(changeset, &claim/1)
  end

  # A changeset with an invalid token is already failing; `email` comes from
  # the verified token otherwise.
  defp claim(%{valid?: false} = changeset), do: changeset

  defp claim(changeset) do
    email = Ash.Changeset.get_attribute(changeset, :email)

    changeset.resource
    |> Ash.Query.filter(email == ^email and is_nil(confirmed_at))
    |> Ash.read_one!(authorize?: false)
    |> case do
      nil -> changeset
      user -> confirm(changeset, user)
    end
  end

  defp confirm(changeset, user) do
    user
    |> Ash.Changeset.for_update(:claim_unconfirmed, %{}, authorize?: false)
    |> Ash.update!()

    changeset
  end
end
