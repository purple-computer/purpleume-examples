defmodule TokenPhoenixWeb.PageHTML do
  @moduledoc "The one page of the example, an EEx template without LiveView."
  import Plug.Conn
  require EEx

  EEx.function_from_file(:defp, :render_index, Path.join(__DIR__, "page_html/index.html.eex"), [
    :assigns
  ])

  def send_page(conn, status, error) do
    html =
      render_index(%{
        csrf_token: Plug.CSRFProtection.get_csrf_token(),
        identity: get_session(conn, :identity),
        name: get_session(conn, :name),
        error: error
      })

    conn
    |> put_resp_content_type("text/html")
    |> put_resp_header("cache-control", "no-store")
    |> send_resp(status, html)
  end

  defp h(nil), do: ""
  defp h(value), do: value |> to_string() |> Plug.HTML.html_escape()
end
