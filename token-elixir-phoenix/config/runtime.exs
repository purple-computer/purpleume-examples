import Config

# Settings from the environment, read when the server starts (also in a release).
# The secret is not required to boot: without it, GET /healthz still answers
# and POST /api/rooms/:room/token says what is missing.
if config_env() != :test do
  port =
    case System.get_env("PORT", "") do
      "" -> 8080
      value -> String.to_integer(value)
    end

  config :token_phoenix,
    api_secret: System.get_env("PURPLEUME_API_SECRET", ""),
    room_passcode: System.get_env("ROOM_PASSCODE", ""),
    # 1 behind a proxy that ends HTTPS: the session cookie is marked Secure.
    secure_cookie: System.get_env("TRUST_PROXY") == "1"

  config :token_phoenix, TokenPhoenixWeb.Endpoint,
    http: [ip: {0, 0, 0, 0}, port: port],
    # TokenPhoenix.Application makes a random one when this is empty.
    secret_key_base: System.get_env("SECRET_KEY_BASE", ""),
    server: true
end
