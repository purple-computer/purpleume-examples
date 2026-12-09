defmodule TokenPhoenixWeb.SessionController do
  use Phoenix.Controller, formats: [:html]
  import Plug.Conn

  alias TokenPhoenix.Access
  alias TokenPhoenixWeb.PageHTML

  # POST /session: the passcode stands in for your sign-in. The server picks
  # the identity and keeps it in the signed session cookie.
  def create(conn, params) do
    name = Access.clean_name(params["name"])

    cond do
      String.length(Access.passcode()) < 12 ->
        PageHTML.send_page(
          conn,
          500,
          "Set ROOM_PASSCODE to at least 12 characters (see .env.example)."
        )

      not Access.same_passcode?(params["passcode"], Access.passcode()) ->
        PageHTML.send_page(conn, 401, "Wrong passcode.")

      name == "" ->
        PageHTML.send_page(conn, 400, "Enter your name.")

      true ->
        conn
        # A new session id and a new CSRF token after signing in.
        |> configure_session(renew: true)
        |> put_session(:identity, Access.new_identity())
        |> put_session(:name, name)
        |> redirect(to: "/")
    end
  end

  def delete(conn, _params) do
    conn |> configure_session(drop: true) |> redirect(to: "/")
  end
end
