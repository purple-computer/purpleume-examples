defmodule WebhookElixir.Flagged do
  @moduledoc """
  `moderation.flagged`: logs it and, with PURPLEUME_API_SECRET set, removes
  the flagged participant with a ban. The removal runs in its own task after
  the delivery was answered, so a slow API call never delays the 2xx.
  """
  require Logger

  def handle(%{"room" => %{"name" => room}, "participant" => %{"identity" => identity}} = data) do
    Logger.warning(
      "moderation flagged #{identity} in #{room}: #{data["category"]} (#{data["action"]})"
    )

    case Application.get_env(:webhook_elixir, :api_secret, "") do
      "pum_sk_" <> _ = secret ->
        Task.Supervisor.start_child(WebhookElixir.TaskSupervisor, fn ->
          case WebhookElixir.Api.remove_participant(secret, room, identity, ban: true) do
            {:ok, _} ->
              Logger.info("removed #{identity} from #{room} with a ban")

            {:error, reason} ->
              Logger.error("could not remove #{identity} from #{room}: #{inspect(reason)}")
          end
        end)

      _ ->
        :ok
    end
  end

  def handle(_data), do: :ok
end
