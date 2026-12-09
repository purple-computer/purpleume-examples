defmodule WebhookElixirWeb.WebhookController do
  use Phoenix.Controller, formats: [:json]
  import Plug.Conn
  require Logger

  alias WebhookElixir.{Events, Signature}

  # purpleume:excerpt start
  # POST /webhooks/purpleume. The signature is checked on the raw bytes, the
  # event id makes a repeated delivery a no-op, and the answer goes out at once:
  # anything that is not a 2xx within 10 seconds is delivered again.
  def create(conn, _params) do
    secret = Application.get_env(:webhook_elixir, :webhook_secret, "")
    {raw_body, conn} = raw_body(conn)
    header = conn |> get_req_header("purpleume-signature") |> List.first("")

    with {:secret, true} <- {:secret, String.starts_with?(secret, "whsec_")},
         :ok <- Signature.verify(raw_body, header, secret),
         {:ok, event} <- Jason.decode(raw_body),
         result when result in [:ok, :duplicate] <- Events.accept(event) do
      if result == :duplicate, do: Logger.info("duplicate #{event["id"]} #{event["type"]}")
      send_resp(conn, 200, "")
    else
      {:secret, false} ->
        Logger.error("Set PURPLEUME_WEBHOOK_SECRET to the endpoint's signing secret (whsec_...)")
        send_resp(conn, 500, "")

      {:error, reason} when reason in [:format, :expired, :mismatch] ->
        # Never log the body: it is not trusted, and it can hold names.
        Logger.warning("Rejected a delivery: #{reason}")
        send_resp(conn, 400, "")

      _not_an_event ->
        send_resp(conn, 400, "")
    end
  end

  # purpleume:excerpt end

  # The bytes the body reader kept. A delivery that is not application/json
  # was not read by the parser: read it here.
  defp raw_body(conn) do
    case conn.assigns[:raw_body] do
      nil ->
        case read_body(conn, length: 1_000_000) do
          {:ok, body, conn} -> {body, conn}
          _ -> {"", conn}
        end

      chunks ->
        {IO.iodata_to_binary(chunks), conn}
    end
  end
end
