import Config

# Settings from the environment, read when the server starts (also in a
# release). The app starts without the secrets: GET /healthz answers, and
# deliveries get 500 until PURPLEUME_WEBHOOK_SECRET is set.
if config_env() != :test do
  port =
    case System.get_env("PORT", "") do
      "" -> 8080
      value -> String.to_integer(value)
    end

  catch_up_hours =
    case System.get_env("CATCH_UP_HOURS", "") do
      "" -> 24
      value -> String.to_integer(value)
    end

  config :webhook_elixir,
    webhook_secret: System.get_env("PURPLEUME_WEBHOOK_SECRET", ""),
    # Optional: to read missed events from GET /v1/events when the app starts.
    api_secret: System.get_env("PURPLEUME_API_SECRET", ""),
    catch_up_hours: catch_up_hours

  config :webhook_elixir, WebhookElixirWeb.Endpoint,
    http: [ip: {0, 0, 0, 0}, port: port],
    # Nothing here uses sessions or cookies; Phoenix still wants one.
    secret_key_base: Base.encode64(:crypto.strong_rand_bytes(48)),
    server: true
end
