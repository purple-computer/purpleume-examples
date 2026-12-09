defmodule TokenPhoenix.MixProject do
  use Mix.Project

  def project do
    [
      app: :token_phoenix,
      version: "0.1.0",
      elixir: "~> 1.17",
      start_permanent: Mix.env() == :prod,
      deps: deps(),
      releases: [token_phoenix: [include_executables_for: [:unix]]]
    ]
  end

  def application do
    [
      mod: {TokenPhoenix.Application, []},
      extra_applications: [:logger, :crypto]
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
