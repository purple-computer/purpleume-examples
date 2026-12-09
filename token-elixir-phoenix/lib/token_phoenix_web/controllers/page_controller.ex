defmodule TokenPhoenixWeb.PageController do
  use Phoenix.Controller, formats: [:html]
  import Plug.Conn

  alias TokenPhoenixWeb.PageHTML

  # The sign-in form, or the room page once signed in.
  def index(conn, _params), do: PageHTML.send_page(conn, 200, nil)
end
