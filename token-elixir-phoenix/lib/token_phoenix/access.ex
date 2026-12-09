defmodule TokenPhoenix.Access do
  @moduledoc """
  Who may get a token, and what it allows. The passcode stands in for your
  sign-in: in your application, the session holds your user and your data
  says which rooms they may join.
  """

  @doc "Seconds a token can be used to join. People already in the room stay connected."
  def ttl, do: 600

  @doc """
  The grants of every token here, written out: a token without grants allows
  everything. Camera and microphone; no screen share, no messages.
  """
  def grants,
    do: %{publish: true, subscribe: true, sources: ["camera", "microphone"], message: false}

  def api_secret, do: Application.get_env(:token_phoenix, :api_secret, "")
  def passcode, do: Application.get_env(:token_phoenix, :room_passcode, "")

  @doc "Compares in constant time; hashing first makes both sides the same length."
  def same_passcode?(given, expected) when is_binary(given) and is_binary(expected) do
    Plug.Crypto.secure_compare(:crypto.hash(:sha256, given), :crypto.hash(:sha256, expected))
  end

  def same_passcode?(_given, _expected), do: false

  @doc "A display name: trimmed, without control characters, at most 40 characters."
  def clean_name(name) when is_binary(name) do
    if String.valid?(name) do
      name |> String.replace(~r/[\p{Cc}\p{Cf}]/u, "") |> String.trim() |> String.slice(0, 40)
    else
      ""
    end
  end

  def clean_name(_name), do: ""

  @doc "A new identity, picked by the server: guest- and 8 hex digits."
  def new_identity, do: "guest-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)
end
