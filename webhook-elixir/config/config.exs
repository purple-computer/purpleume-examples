import Config

config :webhook_elixir, WebhookElixirWeb.Endpoint,
  adapter: Bandit.PhoenixAdapter,
  url: [host: "localhost"],
  render_errors: [formats: [json: WebhookElixirWeb.ErrorJSON], layout: false]

config :webhook_elixir, api_base: "https://api.purpleume.com"

config :phoenix, :json_library, Jason

config :logger, :default_formatter,
  format: "$time $metadata[$level] $message\n",
  metadata: [:request_id]

import_config "#{config_env()}.exs"
