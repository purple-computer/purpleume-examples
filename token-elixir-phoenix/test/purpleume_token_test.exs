defmodule TokenPhoenix.PurpleumeTokenTest do
  # Signs the claims of the SDKs' test vectors and expects the SDKs' token,
  # byte for byte. test/fixtures/ holds the vectors of the purpleUMe SDKs.
  use ExUnit.Case, async: true

  alias TokenPhoenix.PurpleumeToken, as: T

  vectors =
    for file <- ["token_vectors.json", "extra_token_vectors.json"],
        v <-
          Path.join([__DIR__, "fixtures", file])
          |> File.read!()
          |> Jason.decode!()
          |> Map.fetch!("vectors"),
        do: v

  @secret hd(vectors)["secret"]

  for v <- vectors do
    @v v
    test "vector #{v["name"]}" do
      v = @v
      assert T.key_id(v["secret"]) == {:ok, v["claims"]["iss"]}

      if v["keyMaterialHex"] do
        assert Base.encode16(T.key_material(v["secret"]), case: :lower) == v["keyMaterialHex"]
        assert Base.encode16(T.signing_seed(v["secret"]), case: :lower) == v["ed25519SeedHex"]
        assert T.public_key(v["secret"]) == v["publicKey"]
        assert T.header_json(v["claims"]["iss"]) == v["headerJson"]
      end

      assert T.payload_json(v["claims"]) == v["payloadJson"]
      assert T.sign_claims(v["secret"], v["claims"]) == {:ok, v["token"]}
    end
  end

  def claims_of(token) do
    [_, payload, _] = String.split(token, ".")
    payload |> Base.url_decode64!(padding: false) |> Jason.decode!()
  end

  test "mint: times, region and grants" do
    {:ok, token} =
      T.mint(@secret,
        room: "standup",
        identity: "user-42",
        now: 1_794_700_800,
        grants: %{publish: false, subscribe: true, sources: [], message: false}
      )

    c = claims_of(token)

    assert {c["iat"], c["nbf"], c["exp"], c["region"], c["aud"]} ==
             {1_794_700_800, 1_794_700_800, 1_794_701_400, "global", "rtc"}

    assert c["grants"] == %{
             "publish" => false,
             "subscribe" => true,
             "sources" => [],
             "message" => false
           }

    assert c["jti"] =~ ~r/\A[0-9a-f]{32}\z/
  end

  test "mint refuses what purpleUMe would refuse" do
    assert T.mint("pum_sk_nope", room: "a", identity: "b") == {:error, :bad_secret}
    assert T.mint(@secret, room: "no spaces", identity: "b") == {:error, :bad_room}
    assert T.mint(@secret, room: "a", identity: "") == {:error, :bad_identity}
    assert T.mint(@secret, room: "a", identity: "b", ttl: 30) == {:error, :bad_ttl}
  end
end
