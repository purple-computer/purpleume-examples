require "test_helper"

class CallsTest < ActionDispatch::IntegrationTest
  def as(user)
    open_session.tap { |s| s.post "/sign-in", params: { user: user } }
  end

  def json(s) = JSON.parse(s.response.body)

  def answered_call
    alex, sam = as("alex"), as("sam")
    alex.post "/api/call", params: { to: "sam" }, as: :json
    id = json(alex)["call"]["id"]
    sam.get "/api/call"
    assert_equal "incoming", json(sam)["call"]["direction"]
    sam.post "/api/call/accept", params: { id: id }, as: :json
    assert_equal "active", json(sam)["call"]["state"]
    [alex, sam, id]
  end

  test "healthz" do
    get "/healthz"
    assert_response :ok
  end

  test "signed-out requests get 401" do
    get "/api/call"
    assert_response :unauthorized
    post "/api/token", params: { id: "call-x" }, as: :json
    assert_response :unauthorized
  end

  test "the page shows the matches" do
    s = as("alex")
    s.get "/"
    assert_includes s.response.body, 'data-call="sam"'
    assert_includes s.response.body, "importmap"
  end

  test "you can only call your matches" do
    alex = as("alex")
    alex.post "/api/call", params: { to: "alex" }, as: :json
    assert_equal 403, alex.response.status
    alex.post "/api/call", params: { to: "nobody" }, as: :json
    assert_equal 403, alex.response.status
  end

  test "tokens only for the two people of an answered call" do
    alex = as("alex")
    alex.post "/api/call", params: { to: "sam" }, as: :json
    id = json(alex)["call"]["id"]
    alex.post "/api/token", params: { id: id }, as: :json
    assert_equal 409, alex.response.status, "not while it rings"

    sam = as("sam")
    sam.post "/api/call/accept", params: { id: id }, as: :json
    sam.post "/api/token", params: { id: id }, as: :json
    assert_equal 200, sam.response.status
    assert_equal "no-store", sam.response.headers["Cache-Control"]
    c = claims_of(json(sam)["token"])
    assert_equal [id, "sam", "Sam", true], [c["room"], c["sub"], c["name"], c["moderation"]]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false }, c["grants"])
    assert_equal 600, c["exp"] - c["iat"]

    alex.post "/api/token", params: { id: id, room: "other", identity: "sam" }, as: :json
    assert_equal "alex", claims_of(json(alex)["token"])["sub"], "the browser picks neither room nor identity"

    alex.post "/api/token", params: { id: "call-unknown" }, as: :json
    assert_equal 404, alex.response.status
  end

  test "decline, cancel and hang up" do
    alex, sam = as("alex"), as("sam")
    alex.post "/api/call", params: { to: "sam" }, as: :json
    id = json(alex)["call"]["id"]
    sam.post "/api/call/end", params: { id: id }, as: :json
    assert_equal "declined", json(sam)["call"]["reason"]

    alex.post "/api/call", params: { to: "sam" }, as: :json
    id = json(alex)["call"]["id"]
    alex.post "/api/call/end", params: { id: id }, as: :json
    assert_equal "canceled", json(alex)["call"]["reason"]

    alex, sam, id = answered_call
    sam.post "/api/call/end", params: { id: id }, as: :json
    alex.get "/api/call"
    assert_equal ["hung_up", false], json(alex)["call"].values_at("reason", "endedByMe")
  end

  test "report removes the other person with a ban and blocks the two" do
    alex, sam, id = answered_call
    sam.post "/api/report", params: { id: id }, as: :json
    assert_equal 204, sam.response.status
    assert_equal [[:remove, id, "alex", true]], @api.requests
    alex.get "/api/call"
    assert_equal "reported", json(alex)["call"]["reason"]
    alex.post "/api/call", params: { to: "sam" }, as: :json
    assert_equal ["blocked", 409], [json(alex)["error"], alex.response.status]
  end

  test "report of someone who already left still ends and blocks" do
    Purpleume.api = FakeApi.new(fail_with: PurpleumeApi::Error.new(404, "not_found", "gone"))
    alex, _sam, id = answered_call
    alex.post "/api/report", params: { id: id }, as: :json
    assert_equal 204, alex.response.status
    assert Purpleume.calls.blocked?("alex", "sam")
  end

  test "rate limit on starting calls" do
    alex = as("alex")
    statuses = 21.times.map do
      alex.post "/api/call", params: { to: "alex" }, as: :json
      alex.response.status
    end
    assert_equal [403] * 20 + [429], statuses
  end

  def deliver(event, secret: ENV["PURPLEUME_WEBHOOK_SECRET"], at: Time.now.to_i)
    body = JSON.generate(event)
    post "/webhooks/purpleume", params: body,
                                headers: { "Content-Type" => "application/json",
                                           "Purpleume-Signature" => PurpleumeWebhook.sign(body, secret, at) }
    response.status
  end

  test "moderation.flagged removes the flagged person, closes the room and ends the call, once" do
    _alex, sam, id = answered_call
    event = { id: "evt_1", type: "moderation.flagged", created: Time.now.to_i,
              data: { room: { name: id }, participant: { identity: "alex" }, category: "nudity", action: "block" } }
    assert_equal 204, deliver(event)
    assert_equal 204, deliver(event)
    assert_equal [[:remove, id, "alex", true], [:close, id]], @api.requests
    sam.get "/api/call"
    assert_equal "moderation", json(sam)["call"]["reason"]
  end

  test "webhooks with a wrong signature or an old time get 400; unknown types 204" do
    assert_equal 400, deliver({ id: "evt_2", type: "webhook.test" }, secret: "whsec_other")
    assert_equal 400, deliver({ id: "evt_3", type: "webhook.test" }, at: Time.now.to_i - 600)
    post "/webhooks/purpleume", params: "{}", headers: { "Content-Type" => "application/json" }
    assert_response :bad_request
    assert_equal 204, deliver({ id: "evt_4", type: "something.new", data: {} })
    assert_empty @api.requests
  end

  test "a failed handling answers 500 and the retry is handled again" do
    _alex, _sam, id = answered_call
    Purpleume.api = FakeApi.new(fail_with: PurpleumeApi::Error.new(500, "internal", "down"))
    event = { id: "evt_5", type: "moderation.flagged", data: { room: { name: id }, participant: { identity: "alex" } } }
    assert_equal 500, deliver(event)
    Purpleume.api = api = FakeApi.new
    assert_equal 204, deliver(event)
    assert_equal [:remove, id, "alex", true], api.requests.first
  end
end
