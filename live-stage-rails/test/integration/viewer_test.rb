require "test_helper"

class ViewerTest < ActionDispatch::IntegrationTest
  PASSCODE = "a long host passcode"

  setup { ENV["HOST_PASSCODE"] = PASSCODE }

  def browser(ip = "203.0.113.1")
    s = open_session
    s.define_singleton_method(:call_api) do |path, body = nil|
      post path, params: body, as: (body ? :json : nil), env: { "REMOTE_ADDR" => ip }
      response
    end
    s
  end

  def host
    h = browser("198.51.100.9")
    assert_equal 204, h.call_api("/api/host/sign-in", { passcode: PASSCODE }).status
    h
  end

  # A viewer who joined; returns [session, their id].
  def viewer(name = "Ada")
    v = browser
    res = v.call_api("/api/join", { name: name })
    [v, claims_of(res.parsed_body["token"])["sub"]]
  end

  def on_stage
    v, id = viewer
    v.call_api("/api/hand", { raised: true })
    assert_equal 204, host.call_api("/api/host/bring", { viewer: id }).status
    [v, id]
  end

  test "healthz and the pages" do
    get "/healthz"
    assert_response :success
    get "/"
    assert_select "h1", "Live stage"
    assert_includes response.body, "watch"
    get "/host"
    assert_select "h1", "Live stage: host"
    assert_select "meta[name=robots][content=noindex]"
  end

  test "a viewer gets a view-only token for the room chosen by the server" do
    v = browser
    res = v.call_api("/api/join", { name: " Ada​ \n Lovelace ", room: "other", identity: "host" })
    assert_equal "audience", res.parsed_body["state"]
    assert_includes res.headers["Cache-Control"], "no-store"
    assert_match(/live-stage-viewer=c-.*httponly.*samesite=lax/i, Array(res.headers["Set-Cookie"]).join)
    c = claims_of(res.parsed_body["token"])
    assert_equal ["live-stage", "Ada Lovelace", 600], [c["room"], c["name"], c["exp"] - c["iat"]]
    assert_match(/\Av-\h{32}\z/, c["sub"])
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => false }, c["grants"])
    assert_nil c["moderation"]
    # The same cookie, the same identity.
    assert_equal c["sub"], claims_of(v.call_api("/api/token").parsed_body["token"])["sub"]
  end

  test "ROOM_NAME changes the room" do
    ENV["ROOM_NAME"] = "friday-show"
    _, = viewer
    assert_equal "friday-show", claims_of(browser.call_api("/api/join", {}).parsed_body["token"])["room"]
  end

  test "without a cookie only join answers" do
    %w[/api/token /api/hand /api/me /api/leave-stage].each do |path|
      assert_equal 404, browser.call_api(path).status, path
    end
  end

  test "on stage the token can publish, with its own identity and moderation" do
    v, id = on_stage
    assert_equal "stage", v.call_api("/api/me").parsed_body["state"]
    c = claims_of(v.call_api("/api/token").parsed_body["token"])
    assert_match(/\A#{id}\.stage-\h{8}\z/, c["sub"])
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false }, c["grants"])
    assert_equal true, c["moderation"]
  end

  test "send back removes the stage identity with a ban, and the next token is view-only" do
    v, id = on_stage
    stage_identity = claims_of(v.call_api("/api/token").parsed_body["token"])["sub"]
    assert_equal 204, host.call_api("/api/host/send-back", { viewer: id }).status
    req = @purpleume.requests.sole
    assert_equal ["DELETE", "https://api.purpleume.com/v1/rooms/live-stage/participants/#{stage_identity}?ban=true"], [req[:method], req[:url]]
    assert_equal "Bearer #{TEST_SECRET}", req[:headers]["authorization"]
    c = claims_of(v.call_api("/api/token").parsed_body["token"])
    assert_equal [id, false], [c["sub"], c["grants"]["publish"]]
  end

  test "a guest can leave the stage, even after leaving the room" do
    v, = on_stage
    @purpleume.answer(404, '{"error":{"code":"not_found","message":"no such participant"}}')
    assert_equal 204, v.call_api("/api/leave-stage").status
    assert_equal "audience", v.call_api("/api/me").parsed_body["state"]
  end

  test "other errors of the REST API are not hidden" do
    v, = on_stage
    @purpleume.answer(401, '{"error":{"code":"unauthorized","message":"bad key"}}')
    res = v.call_api("/api/leave-stage")
    assert_equal [502, "unauthorized"], [res.status, res.parsed_body["error"]]
  end

  test "viewer requests are limited per viewer" do
    v, = viewer
    60.times { assert_equal 200, v.call_api("/api/me").status }
    assert_equal 429, v.call_api("/api/me").status
    # Another viewer from the same address still can.
    other, = viewer
    assert_equal 200, other.call_api("/api/me").status
  end

  test "without the API secret the API says what to set" do
    ENV["PURPLEUME_API_SECRET"] = ""
    res = browser.call_api("/api/join", {})
    assert_equal [500, "Set PURPLEUME_API_SECRET in .env (see .env.example)."], [res.status, res.parsed_body["error"]]
  end
end
