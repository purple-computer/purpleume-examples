defmodule WebhookElixir.Api do
  @moduledoc """
  The two REST calls of this example, with Erlang's own HTTP client (`:httpc`)
  and the operating system's CA certificates: no HTTP library to add.
  """

  @doc "GET /v1/events: one page of the project's events since `since` (ISO 8601)."
  def list_events(secret, since, cursor \\ nil) do
    query = [since: since, limit: 200] ++ if(cursor, do: [cursor: cursor], else: [])
    request(:get, "/v1/events", secret, query)
  end

  @doc "DELETE /v1/rooms/{room}/participants/{identity}?ban=true: removes, and keeps out until their tokens expire."
  def remove_participant(secret, room, identity, ban: ban) do
    path = "/v1/rooms/#{segment(room)}/participants/#{segment(identity)}"
    request(:delete, path, secret, if(ban, do: [ban: true], else: []))
  end

  defp segment(value), do: URI.encode(value, &URI.char_unreserved?/1)

  defp request(method, path, secret, query) do
    base = Application.fetch_env!(:webhook_elixir, :api_base)
    url = base <> path <> if(query == [], do: "", else: "?" <> URI.encode_query(query))

    headers = [
      {~c"authorization", String.to_charlist("Bearer " <> secret)},
      {~c"accept", ~c"application/json"}
    ]

    http_options = [timeout: 15_000, connect_timeout: 5_000, ssl: ssl_options()]

    case :httpc.request(method, {String.to_charlist(url), headers}, http_options,
           body_format: :binary
         ) do
      {:ok, {{_, status, _}, _headers, body}} when status in 200..299 ->
        {:ok, if(body == "", do: nil, else: Jason.decode!(body))}

      {:ok, {{_, status, _}, _headers, body}} ->
        {:error, {status, body}}

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp ssl_options do
    [
      verify: :verify_peer,
      cacerts: :public_key.cacerts_get(),
      customize_hostname_check: [match_fun: :public_key.pkix_verify_hostname_match_fun(:https)]
    ]
  end
end
