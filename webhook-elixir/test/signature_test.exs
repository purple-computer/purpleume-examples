defmodule WebhookElixir.SignatureTest do
  # The SDKs' signature vectors (test/fixtures/signature_vectors.json): every
  # valid header is made and accepted, every invalid one is refused for its reason.
  use ExUnit.Case, async: true

  alias WebhookElixir.Signature

  @vectors Path.join([__DIR__, "fixtures", "signature_vectors.json"])
           |> File.read!()
           |> Jason.decode!()

  for v <- @vectors["vectors"] do
    @v v
    test "valid: #{v["name"]}" do
      v = @v
      assert Signature.sign(v["body"], v["secrets"], v["timestamp"]) == v["header"]

      for secret <- v["secrets"] do
        assert Signature.verify(v["body"], v["header"], secret, v["timestamp"]) == :ok
      end
    end
  end

  for v <- @vectors["invalid"] do
    @v v
    test "invalid: #{v["name"]}" do
      v = @v
      at = v["verifyAt"] || v["timestamp"]

      assert Signature.verify(v["body"], v["header"], v["secret"], at) ==
               {:error, String.to_atom(v["error"])}
    end
  end

  test "a header that is not text, or garbage" do
    assert Signature.verify("{}", nil, "whsec_x", 0) == {:error, :format}
    assert Signature.verify("{}", "t=abc,v1=00", "whsec_x", 0) == {:error, :format}
    assert Signature.verify("{}", "", "whsec_x", 0) == {:error, :format}
  end
end
