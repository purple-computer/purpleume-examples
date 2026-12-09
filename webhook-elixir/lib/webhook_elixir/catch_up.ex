defmodule WebhookElixir.CatchUp do
  @moduledoc """
  Reads the events of the last CATCH_UP_HOURS from GET /v1/events when the
  app starts, and passes each one to `Events.accept/1`, like a delivery.
  An endpoint that was down, or disabled, does not get those events later;
  this is how they still arrive. Events already handled are skipped by id.
  """
  require Logger

  def run do
    secret = Application.get_env(:webhook_elixir, :api_secret, "")
    hours = Application.get_env(:webhook_elixir, :catch_up_hours, 24)

    if String.starts_with?(secret, "pum_sk_") and hours > 0 do
      since =
        DateTime.utc_now()
        |> DateTime.add(-hours * 3600, :second)
        |> DateTime.truncate(:second)
        |> DateTime.to_iso8601()

      case pages(secret, since, nil, 0) do
        {:ok, count} ->
          Logger.info("caught up: #{count} events since #{since}")

        {:error, reason} ->
          Logger.error("could not catch up from GET /v1/events: #{inspect(reason)}")
      end
    end

    :ok
  end

  defp pages(secret, since, cursor, count) do
    with {:ok, %{"data" => events} = page} <- WebhookElixir.Api.list_events(secret, since, cursor) do
      Enum.each(events, &WebhookElixir.Events.accept/1)

      case page["nextCursor"] do
        next when is_binary(next) -> pages(secret, since, next, count + length(events))
        _ -> {:ok, count + length(events)}
      end
    end
  end
end
