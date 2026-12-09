defmodule WebhookElixir.MixProject do
  use Mix.Project

  def project do
    [
      app: :webhook_elixir,
      version: "0.1.0",
      elixir: "~> 1.17",
      start_permanent: Mix.env() == :prod,
      deps: deps(),
      releases: [webhook_elixir: [include_executables_for: [:unix]]]
    ]
  end

  def application do
    [
      mod: {WebhookElixir.Application, []},
      # :inets and :ssl for GET /v1/events with Erlang's own HTTP client.
      extra_applications: [:logger, :crypto, :inets, :ssl, :public_key]
    ]
  end

  # Exact versions: mix.lock holds them and their dependencies.
  defp deps do
    [
      {:phoenix, "1.8.17"},
      {:bandit, "1.15.0"},
      {:jason, "1.4.5"}
    ]
  end
end
