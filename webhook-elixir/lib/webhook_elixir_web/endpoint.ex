defmodule WebhookElixirWeb.Endpoint do
  use Phoenix.Endpoint, otp_app: :webhook_elixir

  plug Plug.RequestId
  plug Plug.Telemetry, event_prefix: [:phoenix, :endpoint]

  # The webhook's body is kept as raw bytes by the body reader, before the
  # JSON parser reads it. Deliveries are small: 1 MB is plenty.
  plug Plug.Parsers,
    parsers: [:json],
    pass: ["*/*"],
    json_decoder: Jason,
    body_reader: {WebhookElixirWeb.CacheBodyReader, :read_body, []},
    length: 1_000_000

  plug WebhookElixirWeb.Router
end
