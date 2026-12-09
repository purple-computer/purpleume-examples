require "test_helper"

class WebhookTest < ActionDispatch::IntegrationTest
  def deliver(event, secret: ENV["PURPLEUME_WEBHOOK_SECRET"], body: nil)
    signed = event.to_json
    post "/webhooks/purpleume", params: body || signed,
                                headers: { "Content-Type" => "application/json",
                                           "Purpleume-Signature" => PurpleumeWebhook.sign(signed, secret, Time.now.to_i) }
  end

  def event(id, type, at, identity: "attendee-0123456789ab", room: "webinar-test")
    { id:, type:, created: at, data: { room: { name: room }, participant: { identity:, name: "Ana" } } }
  end

  test "joins and leaves add up to minutes" do
    deliver(event("evt_1", "participant.joined", 1_800_000_000))
    assert_response :no_content
    deliver(event("evt_2", "participant.left", 1_800_000_600))
    assert_response :no_content
    # Repeated delivery, another room, another type: nothing changes.
    deliver(event("evt_2", "participant.left", 1_800_000_600))
    assert_response :no_content
    deliver(event("evt_3", "participant.joined", 1_800_000_000, room: "other"))
    assert_response :no_content
    deliver({ id: "evt_4", type: "room.started", created: 1_800_000_000, data: { room: { name: "webinar-test" } } })
    assert_response :no_content
    deliver(event("evt_5", "participant.joined", 1_800_001_000))

    mia = presenter
    mia.get "/attendance"
    body = mia.response.body
    assert_includes body, "Ana"
    assert_includes body, "2027-01-15 08:00 UTC"
    assert_includes body, "<td>10</td>"
    assert_includes body, "here now"

    ana = attendee
    ana.get "/attendance"
    assert_equal 302, ana.response.status
    assert_equal "/presenter", URI(ana.response.location).path
  end

  test "a bad signature or a changed body is refused" do
    deliver(event("evt_1", "participant.joined", 1_800_000_000), secret: "whsec_other")
    assert_response :bad_request
    deliver(event("evt_1", "participant.joined", 1_800_000_000), body: event("evt_1", "participant.joined", 1_800_000_001).to_json)
    assert_response :bad_request
    mia = presenter
    mia.get "/attendance"
    assert_includes mia.response.body, "Nothing yet"
  end

  test "without a webhook secret it answers 500" do
    secret = ENV["PURPLEUME_WEBHOOK_SECRET"]
    ENV["PURPLEUME_WEBHOOK_SECRET"] = ""
    deliver(event("evt_1", "participant.joined", 1_800_000_000), secret: "whsec_x")
    assert_response :internal_server_error
  ensure
    ENV["PURPLEUME_WEBHOOK_SECRET"] = secret
  end
end
