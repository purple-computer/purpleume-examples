defmodule TokenPhoenixWeb.Endpoint do
  use Phoenix.Endpoint, otp_app: :token_phoenix

  # The session is a signed cookie; secret_key_base signs it.
  @session_options [
    store: :cookie,
    key: "_token_phoenix",
    signing_salt: "purpleume-session",
    same_site: "Lax",
    http_only: true
  ]

  # The page's script and style, and the browser SDK (an ES module without imports).
  plug Plug.Static, at: "/", from: :token_phoenix, gzip: false, only: ~w(assets)

  plug Plug.RequestId
  plug Plug.Telemetry, event_prefix: [:phoenix, :endpoint]

  plug Plug.Parsers,
    parsers: [:urlencoded, :json],
    pass: ["*/*"],
    json_decoder: Jason,
    length: 8_000

  plug Plug.MethodOverride
  plug Plug.Head
  plug :session
  plug TokenPhoenixWeb.Router

  # TRUST_PROXY=1 behind a proxy that ends HTTPS (Render, Railway): the
  # session cookie is then marked Secure.
  defp session(conn, _opts) do
    secure = Application.get_env(:token_phoenix, :secure_cookie, false)
    Plug.Session.call(conn, Plug.Session.init([secure: secure] ++ @session_options))
  end
end
