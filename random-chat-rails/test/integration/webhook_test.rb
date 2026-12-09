require "test_helper"

class WebhookTest < ActionDispatch::IntegrationTest
  def deliver(event, secret: TEST_WEBHOOK_SECRET)
    body = JSON.generate(event)
    t = Time.now.to_i
    post "/api/webhooks/purpleume", params: body, headers: {
      "Content-Type" => "application/json",
      "Purpleume-Signature" => "t=#{t},v1=#{Purpleume::Webhook.sign(secret, t, body)}"
    }
  end

  def flagged(room, identity)
    { id: "evt_#{SecureRandom.hex(4)}", type: "moderation.flagged",
      data: { room: { name: room }, participant: { identity: identity }, category: "nudity", action: "block" } }
  end

  test "a flagged participant is removed and banned" do
    deliver(flagged("random-1", "v-abc"))
    assert_response :no_content
    assert_equal "https://api.purpleume.com/v1/rooms/random-1/participants/v-abc?ban=true", @purpleume.requests.sole[:url]
    assert_equal :banned, Matchmaker.new(Rails.cache).match("v-abc", "")[:status]
  end

  test "the IP address of a flagged visitor is banned with them" do
    a = open_session
    b = open_session
    a.post "/api/match", env: { "REMOTE_ADDR" => "203.0.113.1" }
    b.post "/api/match", env: { "REMOTE_ADDR" => "203.0.113.2" }
    c = claims_of(b.response.parsed_body["token"])
    deliver(flagged(c["room"], c["sub"]))
    assert_response :no_content
    assert_equal :banned, Matchmaker.new(Rails.cache).match("someone-else", "203.0.113.2")[:status]
  end

  test "a wrong signature is refused and nothing happens" do
    deliver(flagged("random-1", "v-abc"), secret: "whsec_wrong")
    assert_response :bad_request
    assert_empty @purpleume.requests
  end

  test "paused, resumed and unknown events are accepted" do
    deliver({ id: "evt_1", type: "moderation.paused", data: { reason: "free_limit" } })
    assert_response :no_content
    deliver({ id: "evt_2", type: "room.started", data: {} })
    assert_response :no_content
    assert_empty @purpleume.requests
  end

  test "without the signing secret webhooks are not accepted" do
    ENV["PURPLEUME_WEBHOOK_SECRET"] = ""
    deliver(flagged("random-1", "v-abc"))
    assert_response :internal_server_error
  end
end
