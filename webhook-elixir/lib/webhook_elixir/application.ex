defmodule WebhookElixir.Application do
  @moduledoc false
  use Application

  @impl true
  def start(_type, _args) do
    children = [
      WebhookElixir.Events,
      {Task.Supervisor, name: WebhookElixir.TaskSupervisor},
      WebhookElixirWeb.Endpoint,
      # Once, at start, next to the endpoint: GET /v1/events since CATCH_UP_HOURS ago.
      Supervisor.child_spec({Task, &WebhookElixir.CatchUp.run/0}, restart: :temporary)
    ]

    Supervisor.start_link(children, strategy: :one_for_one, name: WebhookElixir.Supervisor)
  end

  @impl true
  def config_change(changed, _new, removed) do
    WebhookElixirWeb.Endpoint.config_change(changed, removed)
    :ok
  end
end
