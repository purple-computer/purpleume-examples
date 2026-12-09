defmodule TokenPhoenix.PurpleumeToken do
  @moduledoc """
  Signs purpleUMe connection tokens with Erlang's `:crypto`, without an SDK.

  The four steps of the concepts page, in order: the key id from the secret,
  the Ed25519 seed from two HMACs, the header and claims written as JSON by
  hand (so that the bytes are those of the SDKs), and the Ed25519 signature.
  `test/purpleume_token_test.exs` checks every step against the SDKs' test
  vectors in `test/fixtures/`.
  """

  # pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
  @secret_re ~r/\Apum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}\z/
  @room_re ~r/\A[A-Za-z0-9_.:-]{1,128}\z/
  @identity_re ~r/\A[A-Za-z0-9_.:@-]{1,128}\z/

  @doc "True for a room name purpleUMe accepts: 1-128 of A-Z a-z 0-9 _ . : -"
  def valid_room?(room), do: is_binary(room) and Regex.match?(@room_re, room)

  @doc "True for an identity purpleUMe accepts: 1-128 of A-Z a-z 0-9 _ . : @ -"
  def valid_identity?(identity), do: is_binary(identity) and Regex.match?(@identity_re, identity)

  @doc "Step 1: the API key id, which goes in the header (kid) and in iss."
  def key_id(secret) when is_binary(secret) do
    case Regex.run(@secret_re, secret) do
      [_, ulid] -> {:ok, "key_" <> ulid}
      _ -> {:error, :bad_secret}
    end
  end

  def key_id(_), do: {:error, :bad_secret}

  def key_material(secret), do: :crypto.mac(:hmac, :sha256, secret, "rtc-token-v1")

  @doc "Step 2: HMAC-SHA256(secret, \"rtc-token-v1\"), then HMAC-SHA256(that, \"rtc-token-ed25519-v1\")."
  def signing_seed(secret),
    do: :crypto.mac(:hmac, :sha256, key_material(secret), "rtc-token-ed25519-v1")

  @doc "The public key the media servers hold, base64url. Only for comparing with the test vectors."
  def public_key(secret) do
    {public, _private} = :crypto.generate_key(:eddsa, :ed25519, signing_seed(secret))
    b64url(public)
  end

  def header_json(key_id), do: ~s({"alg":"EdDSA","typ":"JWT","kid":) <> json_string(key_id) <> "}"

  @doc """
  Step 3: the claims as compact JSON, members in this order, optional ones only
  when set: iss aud sub jti iat nbf exp room region name metadata
  grants{publish subscribe sources message} moderation maxResolution moderationMode.
  """
  def payload_json(claims) do
    c = Map.new(claims, fn {k, v} -> {to_string(k), v} end)

    required = [
      ~s("iss":) <> json_string(c["iss"]),
      ~s("aud":) <> json_string(c["aud"]),
      ~s("sub":) <> json_string(c["sub"]),
      ~s("jti":) <> json_string(c["jti"]),
      ~s("iat":) <> Integer.to_string(c["iat"]),
      ~s("nbf":) <> Integer.to_string(c["nbf"]),
      ~s("exp":) <> Integer.to_string(c["exp"]),
      ~s("room":) <> json_string(c["room"]),
      ~s("region":) <> json_string(c["region"])
    ]

    optional = [
      text("name", c["name"]),
      text("metadata", c["metadata"]),
      grants(c["grants"]),
      bool("moderation", c["moderation"]),
      text("maxResolution", c["maxResolution"]),
      text("moderationMode", c["moderationMode"])
    ]

    "{" <> Enum.join(required ++ Enum.reject(optional, &is_nil/1), ",") <> "}"
  end

  defp grants(nil), do: nil

  defp grants(g) do
    g = Map.new(g, fn {k, v} -> {to_string(k), v} end)

    sources =
      case g["sources"] do
        nil -> nil
        # An empty list is kept: it means nothing may be published.
        list -> ~s("sources":[) <> Enum.map_join(list, ",", &json_string/1) <> "]"
      end

    parts =
      [
        bool("publish", g["publish"]),
        bool("subscribe", g["subscribe"]),
        sources,
        bool("message", g["message"])
      ]
      |> Enum.reject(&is_nil/1)

    ~s("grants":{) <> Enum.join(parts, ",") <> "}"
  end

  defp text(_key, nil), do: nil
  defp text(_key, ""), do: nil
  defp text(key, value), do: ~s(") <> key <> ~s(":) <> json_string(value)

  defp bool(key, value) when is_boolean(value), do: ~s(") <> key <> ~s(":) <> to_string(value)
  defp bool(_key, _value), do: nil

  @doc """
  A JSON string as the SDKs write it: short escapes for " \\ \\b \\t \\n \\f \\r;
  other control characters and U+2028, U+2029 as \\u and 4 lowercase hex
  digits; everything else as it is (UTF-8).
  """
  def json_string(str) when is_binary(str) do
    escaped =
      for <<c::utf8 <- str>>, into: "" do
        case c do
          ?" -> ~S(\")
          ?\\ -> ~S(\\)
          ?\b -> ~S(\b)
          ?\t -> ~S(\t)
          ?\n -> ~S(\n)
          ?\f -> ~S(\f)
          ?\r -> ~S(\r)
          c when c < 0x20 or c in [0x2028, 0x2029] -> "\\u" <> hex4(c)
          c -> <<c::utf8>>
        end
      end

    ~s(") <> escaped <> ~s(")
  end

  defp hex4(c), do: c |> Integer.to_string(16) |> String.downcase() |> String.pad_leading(4, "0")

  defp b64url(bytes), do: Base.url_encode64(bytes, padding: false)

  @doc "Step 4: base64url(header).base64url(claims), signed with Ed25519."
  def sign_claims(secret, claims) do
    with {:ok, kid} <- key_id(secret) do
      payload =
        claims
        |> Map.new(fn {k, v} -> {to_string(k), v} end)
        |> Map.merge(%{"iss" => kid, "aud" => "rtc"})
        |> payload_json()

      input = b64url(header_json(kid)) <> "." <> b64url(payload)
      signature = :crypto.sign(:eddsa, :none, input, [signing_seed(secret), :ed25519])
      {:ok, input <> "." <> b64url(signature)}
    end
  end

  @doc """
  A token for one participant in one room, valid for `:ttl` seconds (60 to
  86400, 600 by default). Options: `:room` and `:identity` (required), `:ttl`,
  `:name`, `:metadata`, `:grants`, `:max_resolution`, `:now` (Unix seconds).
  """
  def mint(secret, opts) do
    room = Keyword.fetch!(opts, :room)
    identity = Keyword.fetch!(opts, :identity)
    ttl = Keyword.get(opts, :ttl, 600)
    now = Keyword.get(opts, :now, System.system_time(:second))

    cond do
      not valid_room?(room) ->
        {:error, :bad_room}

      not valid_identity?(identity) ->
        {:error, :bad_identity}

      not (is_integer(ttl) and ttl in 60..86_400) ->
        {:error, :bad_ttl}

      true ->
        sign_claims(secret, %{
          "sub" => identity,
          "jti" => Base.encode16(:crypto.strong_rand_bytes(16), case: :lower),
          "iat" => now,
          "nbf" => now,
          "exp" => now + ttl,
          "room" => room,
          "region" => "global",
          "name" => opts[:name],
          "metadata" => opts[:metadata],
          "grants" => opts[:grants],
          "maxResolution" => opts[:max_resolution]
        })
    end
  end
end
