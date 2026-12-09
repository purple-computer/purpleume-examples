defmodule TokenPhoenixWeb.TokenController do
  use Phoenix.Controller, formats: [:json]
  import Plug.Conn

  alias TokenPhoenix.{Access, PurpleumeToken}

  # purpleume:excerpt start
  # POST /api/rooms/:room/token, in the same session and CSRF check as the
  # pages. The identity and the name come from the session, never from the
  # request; the grants and the lifetime are the server's.
  def create(conn, %{"room" => room}) do
    identity = get_session(conn, :identity)

    cond do
      PurpleumeToken.key_id(Access.api_secret()) == {:error, :bad_secret} ->
        error(conn, 500, "Set PURPLEUME_API_SECRET on the server (see .env.example).")

      is_nil(identity) ->
        error(conn, 401, "Sign in first.")

      # Which room: any valid name here. Decide it from your own data.
      not PurpleumeToken.valid_room?(room) ->
        error(conn, 400, "room must be 1-128 characters of A-Z a-z 0-9 _ . : -")

      true ->
        {:ok, token} =
          PurpleumeToken.mint(Access.api_secret(),
            room: room,
            identity: identity,
            name: get_session(conn, :name),
            ttl: Access.ttl(),
            grants: Access.grants()
          )

        conn
        |> put_resp_header("cache-control", "no-store")
        |> json(%{token: token, identity: identity, room: room})
    end
  end

  # purpleume:excerpt end

  defp error(conn, status, message) do
    conn
    |> put_status(status)
    |> put_resp_header("cache-control", "no-store")
    |> json(%{error: message})
  end
end
