require "test_helper"

class WebhookTest < ActionDispatch::IntegrationTest
  def deliver(event, secret: ENV["PURPLEUME_WEBHOOK_SECRET"], signed: true)
    body = event.to_json
    headers = { "Content-Type" => "application/json" }
    headers["Purpleume-Signature"] = PurpleumeWebhook.sign(body, secret, Time.now.to_i) if signed
    post "/webhooks/purpleume", params: body, headers:
  end

  def started_at = (clinician.get("/api/clinic/visits") && clinician.response.parsed_body["visits"][0]["startedAt"])

  test "room.started and room.finished give the visit its times" do
    _, room = visit_in_progress
    deliver({ id: "evt_1", type: "room.started", created: 1_800_000_000, data: { room: { name: room } } })
    assert_response :no_content
    deliver({ id: "evt_2", type: "room.finished", created: 1_800_000_900, data: { room: { name: room }, usage: { durationSeconds: 900 } } })
    assert_response :no_content

    clinician.get "/api/clinic/visits"
    visit = clinician.response.parsed_body["visits"][0]
    assert_equal 1_800_000_000_000, visit["startedAt"]
    assert_equal 1_800_000_900_000, visit["finishedAt"]
  end

  test "a repeated delivery is applied once" do
    _, room = visit_in_progress
    deliver({ id: "evt_1", type: "room.started", created: 1_800_000_000, data: { room: { name: room } } })
    # The same id again, with another time: ignored.
    deliver({ id: "evt_1", type: "room.started", created: 1_700_000_000, data: { room: { name: room } } })
    assert_response :no_content
    assert_equal 1_800_000_000_000, started_at
  end

  test "a wrong signature is refused" do
    _, room = visit_in_progress
    event = { id: "evt_1", type: "room.started", created: 1_800_000_000, data: { room: { name: room } } }
    deliver(event, secret: "whsec_someone_else")
    assert_response :bad_request
    deliver(event, signed: false)
    assert_response :bad_request
    assert_nil started_at
  end

  test "other events and other rooms are accepted and ignored" do
    deliver({ id: "evt_a", type: "participant.joined", data: { room: { name: "visit-x" } } })
    assert_response :no_content
    deliver({ id: "evt_b", type: "room.started", data: { room: { name: "someone-else" } } })
    assert_response :no_content
    deliver({ id: "evt_c", type: "something.new", data: {} })
    assert_response :no_content
  end

  test "without the signing secret webhooks are not accepted" do
    secret = ENV["PURPLEUME_WEBHOOK_SECRET"]
    ENV["PURPLEUME_WEBHOOK_SECRET"] = ""
    deliver({ id: "evt_1", type: "room.started", data: {} }, secret: "whsec_x")
    assert_response :internal_server_error
  ensure
    ENV["PURPLEUME_WEBHOOK_SECRET"] = secret
  end
end
