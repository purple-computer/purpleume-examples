import Config

# The secret of the SDK test vectors: made up, it signs nothing anyone accepts.
config :token_phoenix,
  api_secret: "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
  room_passcode: "correct horse battery"

config :token_phoenix, TokenPhoenixWeb.Endpoint,
  http: [ip: {127, 0, 0, 1}, port: 4002],
  secret_key_base: String.duplicate("test-only-secret-key-base-", 4),
  server: false

config :logger, level: :warning
