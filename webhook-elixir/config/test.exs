import Config

# The secret of the SDK signature vectors: made up.
config :webhook_elixir,
  webhook_secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSwXz0oG5uT1vE",
  api_secret: "",
  catch_up_hours: 0

config :webhook_elixir, WebhookElixirWeb.Endpoint,
  http: [ip: {127, 0, 0, 1}, port: 4002],
  secret_key_base: String.duplicate("test-only-secret-key-base-", 4),
  server: false

config :logger, level: :warning
