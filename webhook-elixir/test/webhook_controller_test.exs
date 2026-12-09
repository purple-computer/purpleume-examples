defmodule WebhookElixirWeb.WebhookControllerTest do
  # Deliveries signed here, sent through the whole endpoint (the body reader,
  # the router and the controller).
  use ExUnit.Case, async: false
  import Plug.Conn
  import Phoenix.ConnTest
  import ExUnit.CaptureLog

  alias WebhookElixir.{Events, Signature}

  @endpoint WebhookElixirWeb.Endpoint
  @secret "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSwXz0oG5uT1vE"

  setup do
    Events.reset()
    :ok
  end

  defp event(id, type, data, created \\ 1_794_787_200) do
    Jason.encode!(%{
      id: id,
      type: type,
      created: created,
      region: "global",
      project: "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE",
      data: data
    })
  end

  defp room, do: %{name: "standup", sid: "rm_1"}
  defp aiko, do: %{sid: "pa_1", identity: "user-42", name: "Aiko"}

  defp deliver(body, opts \\ []) do
    t = Keyword.get(opts, :t, System.system_time(:second))
    secret = Keyword.get(opts, :secret, @secret)
    header = Keyword.get(opts, :header, Signature.sign(body, [secret], t))

    build_conn()
    |> put_req_header("content-type", Keyword.get(opts, :content_type, "application/json"))
    |> then(&if(header, do: put_req_header(&1, "purpleume-signature", header), else: &1))
    |> post("/webhooks/purpleume", body)
  end

  defp people_in(name) do
    case Enum.find(Events.rooms(), &(&1.name == name)) do
      nil -> nil
      r -> r.participants |> Map.values() |> Enum.map(& &1.identity)
    end
  end

  test "GET /healthz" do
    assert json_response(get(build_conn(), "/healthz"), 200) == %{"ok" => true}
  end

  test "a signed event is applied once, even when delivered twice" do
    body = event("evt_1", "participant.joined", %{room: room(), participant: aiko()})
    assert deliver(body).status == 200
    assert people_in("standup") == ["user-42"]

    Events.accept(
      Jason.decode!(event("evt_2", "participant.left", %{room: room(), participant: aiko()}))
    )

    assert people_in("standup") == []

    # The same delivery again: 200, so purpleUMe stops retrying, and nothing changes.
    Logger.configure(level: :info)
    on_exit(fn -> Logger.configure(level: :warning) end)
    log = capture_log([level: :info], fn -> assert deliver(body).status == 200 end)
    assert log =~ "duplicate evt_1"
    assert people_in("standup") == []
    assert Events.accept(Jason.decode!(body)) == :duplicate
  end

  test "forged, unsigned, old or changed deliveries get 400 and are not applied" do
    body = event("evt_1", "participant.joined", %{room: room(), participant: aiko()})
    other = "whsec_dGhpcy1pcy1hLXRlc3Qtb25seS1zZWNyZXQtMDAwMDE"

    log =
      capture_log(fn ->
        assert deliver(body, secret: other).status == 400
        assert deliver(body, header: nil).status == 400
        assert deliver(body, t: System.system_time(:second) - 301).status == 400
        header = Signature.sign(body, [@secret], System.system_time(:second))
        assert deliver(String.replace(body, "Aiko", "Eve"), header: header).status == 400
      end)

    assert log =~ "Rejected a delivery: mismatch"
    assert log =~ "Rejected a delivery: format"
    assert log =~ "Rejected a delivery: expired"
    refute log =~ "Aiko"
    assert Events.rooms() == []
  end

  test "the bytes as sent are what is verified: spacing and key order are kept" do
    body =
      ~s({ "type": "participant.joined", "id": "evt_9", "created": 1794787200,\n "data": {"room": {"name": "standup", "sid": "rm_1"}, "participant": {"sid": "pa_1", "identity": "user-42", "name": "Zoë"}}})

    assert deliver(body).status == 200
    assert people_in("standup") == ["user-42"]
  end

  test "a body that is not sent as application/json is still verified on its bytes" do
    body = event("evt_1", "webhook.test", %{message: "This is a test event from purpleUMe."})
    assert deliver(body, content_type: "text/plain").status == 200

    assert capture_log(fn ->
             assert deliver(body, content_type: "text/plain", secret: "whsec_other").status == 400
           end) =~ "Rejected a delivery: mismatch"
  end

  test "participant.left before participant.joined still leaves nobody in the room" do
    assert deliver(
             event("evt_2", "participant.left", %{
               room: room(),
               participant: aiko(),
               reason: "left"
             })
           ).status == 200

    assert deliver(event("evt_1", "participant.joined", %{room: room(), participant: aiko()})).status ==
             200

    assert people_in("standup") in [nil, []]
  end

  test "room.finished of an old session does not end a new one with the same name" do
    deliver(event("evt_1", "room.started", %{room: %{name: "standup", sid: "rm_new"}}))
    deliver(event("evt_2", "room.finished", %{room: %{name: "standup", sid: "rm_old"}}))
    assert [%{sid: "rm_new"}] = Events.rooms()
    deliver(event("evt_3", "room.finished", %{room: %{name: "standup", sid: "rm_new"}}))
    assert Events.rooms() == []
  end

  test "an event type it does not know is accepted" do
    assert deliver(event("evt_1", "something.new", %{})).status == 200
  end

  test "JSON that is not an event gets 400" do
    assert deliver("[1, 2]").status == 400
  end

  test "500 until the signing secret is set" do
    Application.put_env(:webhook_elixir, :webhook_secret, "")
    on_exit(fn -> Application.put_env(:webhook_elixir, :webhook_secret, @secret) end)
    body = event("evt_1", "webhook.test", %{})

    assert capture_log(fn -> assert deliver(body).status == 500 end) =~
             "Set PURPLEUME_WEBHOOK_SECRET"
  end
end
