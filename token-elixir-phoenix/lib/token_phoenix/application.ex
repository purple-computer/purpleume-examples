defmodule TokenPhoenix.Application do
  @moduledoc false
  use Application
  require Logger

  @impl true
  def start(_type, _args) do
    ensure_secret_key_base()
    children = [TokenPhoenixWeb.Endpoint]
    Supervisor.start_link(children, strategy: :one_for_one, name: TokenPhoenix.Supervisor)
  end

  # Phoenix signs the session cookie with secret_key_base. Without
  # SECRET_KEY_BASE, a random one lets the app start; sessions then end at
  # every restart.
  defp ensure_secret_key_base do
    config = Application.get_env(:token_phoenix, TokenPhoenixWeb.Endpoint, [])

    if String.length(config[:secret_key_base] || "") < 64 do
      Logger.warning(
        "SECRET_KEY_BASE is not set (64 characters or more): using a random one until the next restart"
      )

      random = Base.encode64(:crypto.strong_rand_bytes(48))

      Application.put_env(
        :token_phoenix,
        TokenPhoenixWeb.Endpoint,
        Keyword.put(config, :secret_key_base, random)
      )
    end
  end

  @impl true
  def config_change(changed, _new, removed) do
    TokenPhoenixWeb.Endpoint.config_change(changed, removed)
    :ok
  end
end
