defmodule WebhookElixirWeb.CacheBodyReader do
  @moduledoc """
  Plug.Parsers' body reader for the endpoint: reads the body as usual and,
  for the webhook path only, keeps the bytes exactly as they arrived in
  `conn.assigns.raw_body`. The signature is computed over those bytes; JSON
  that was parsed and written again has other bytes.
  """

  @webhook_path "/webhooks/purpleume"

  def read_body(conn, opts) do
    case Plug.Conn.read_body(conn, opts) do
      {:ok, chunk, conn} -> {:ok, chunk, keep(conn, chunk)}
      {:more, chunk, conn} -> {:more, chunk, keep(conn, chunk)}
      {:error, reason} -> {:error, reason}
    end
  end

  # Only this path: keeping every request body would waste memory on uploads.
  defp keep(%Plug.Conn{request_path: @webhook_path} = conn, chunk) do
    Plug.Conn.assign(conn, :raw_body, [conn.assigns[:raw_body] || [], chunk])
  end

  defp keep(conn, _chunk), do: conn
end
