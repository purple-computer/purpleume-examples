defmodule WebhookElixir.Signature do
  @moduledoc """
  The `Purpleume-Signature` check, written out as the webhooks page describes
  it: `t=<unix seconds>,v1=<hex>[,v1=<hex>]`, where each `v1` is
  HMAC-SHA256(secret, "<t>.<raw body>"). There are two `v1` while a rotated
  secret overlaps the old one. `test/signature_test.exs` checks it against
  the SDKs' signature vectors in `test/fixtures/`.
  """

  @tolerance_seconds 300

  @doc """
  `:ok`, or `{:error, reason}`: `:format` (no `t` or no `v1`), `:expired`
  (`t` more than 5 minutes from `now`), `:mismatch` (no `v1` matches).
  """
  def verify(raw_body, header, secret, now \\ System.system_time(:second))

  def verify(raw_body, header, secret, now)
      when is_binary(raw_body) and is_binary(header) and is_binary(secret) do
    pairs =
      header
      |> String.split(",")
      |> Enum.map(&(&1 |> String.trim() |> String.split("=", parts: 2)))

    t = for [k, v] <- pairs, k == "t", do: v
    candidates = for [k, v] <- pairs, k == "v1", do: String.downcase(v)

    with [t_text | _] <- t,
         {t_value, ""} <- Integer.parse(t_text),
         [_ | _] <- candidates do
      expected = expected(raw_body, t_text, secret)

      cond do
        abs(now - t_value) > @tolerance_seconds -> {:error, :expired}
        Enum.any?(candidates, &Plug.Crypto.secure_compare(&1, expected)) -> :ok
        true -> {:error, :mismatch}
      end
    else
      _ -> {:error, :format}
    end
  end

  def verify(_raw_body, _header, _secret, _now), do: {:error, :format}

  @doc "The header purpleUMe would send, for tests and for trying the endpoint by hand."
  def sign(raw_body, secrets, t) when is_list(secrets) do
    t_text = Integer.to_string(t)

    Enum.join(
      ["t=" <> t_text | Enum.map(secrets, &("v1=" <> expected(raw_body, t_text, &1)))],
      ","
    )
  end

  defp expected(raw_body, t_text, secret) do
    :crypto.mac(:hmac, :sha256, secret, [t_text, ".", raw_body]) |> Base.encode16(case: :lower)
  end
end
