require "test_helper"

class TokensTest < ActionDispatch::IntegrationTest
  include PurpleumeSettings

  def sign_in(passcode)
    post session_path, params: { name: "Ada", passcode: }, as: :json
    assert_response :ok
    response.parsed_body
  end

  def token_for(room)
    post room_token_path(room), as: :json
    response.parsed_body
  end

  test "healthz answers without settings" do
    settings.api_secret = ""
    get "/healthz"
    assert_response :ok
  end

  test "sign-in: wrong passcode, bad name, missing settings" do
    post session_path, params: { name: "Ada", passcode: "nope" }, as: :json
    assert_response :unauthorized
    post session_path, params: { name: "", passcode: settings.host_passcode }, as: :json
    assert_response :bad_request
    settings.host_passcode = "short"
    post session_path, params: { name: "Ada", passcode: "short" }, as: :json
    assert_response :internal_server_error
  end

  test "a token needs a session" do
    post room_token_path("lobby"), as: :json
    assert_response :unauthorized
    assert_equal({ "error" => "sign in first" }, response.parsed_body)
  end

  test "a host's token: room, identity from the session, grants" do
    me = sign_in(settings.host_passcode)
    body = token_for("standup.daily")
    assert_response :ok
    assert_equal "no-store", response.headers["Cache-Control"]
    c = claims_of(body["token"])
    assert_equal "standup.daily", c["room"]
    assert_equal me["identity"], c["sub"]
    assert_equal "Ada", c["name"]
    assert_equal ConnectionToken::TTL, c["exp"] - c["iat"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => false }, c["grants"])
  end

  test "the identity cannot come from the request" do
    me = sign_in(settings.host_passcode)
    post room_token_path("lobby"), params: { identity: "admin" }, as: :json
    assert_equal me["identity"], claims_of(response.parsed_body["token"])["sub"]
  end

  test "every token of a session has the same identity" do
    sign_in(settings.host_passcode)
    a = claims_of(token_for("lobby")["token"])
    b = claims_of(token_for("lobby")["token"])
    assert_equal a["sub"], b["sub"]
    assert_not_equal a["jti"], b["jti"]
  end

  test "a viewer's token has publish false and no sources" do
    sign_in(settings.viewer_passcode)
    c = claims_of(token_for("lobby")["token"])
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => false }, c["grants"])
  end

  test "rooms outside the list are 403, bad names 400" do
    sign_in(settings.host_passcode)
    token_for("other")
    assert_response :forbidden
    token_for("no spaces")
    assert_response :bad_request
  end

  test "sign-out ends the session" do
    sign_in(settings.host_passcode)
    delete session_path
    assert_response :no_content
    token_for("lobby")
    assert_response :unauthorized
  end

  test "api mode: POST /v1/tokens with the same room, identity and grants" do
    calls = []
    settings.token_mode = "api"
    settings.api_transport = lambda do |method, path, json|
      calls << [method, path, JSON.parse(json)]
      [201, JSON.generate(token: "from-the-api", expiresAt: "2026-12-09T00:10:00Z", region: "global", rtcUrl: "wss://global.rtc.purpleume.com/rtc")]
    end
    me = sign_in(settings.viewer_passcode)
    assert_equal "from-the-api", token_for("lobby")["token"]
    method, path, body = calls.sole
    assert_equal [:post, "/v1/tokens"], [method, path]
    assert_equal({ "room" => "lobby", "identity" => me["identity"], "ttl" => 600, "name" => "Ada",
                   "grants" => { "publish" => false, "subscribe" => true, "sources" => [], "message" => false } }, body)
  end

  test "api mode: an error from purpleUMe is a 502 with its code" do
    settings.token_mode = "api"
    settings.api_transport = ->(*) { [401, JSON.generate(error: { code: "unauthorized", message: "bad key" })] }
    sign_in(settings.host_passcode)
    token_for("lobby")
    assert_response :bad_gateway
    assert_equal "purpleUMe refused the token: unauthorized", response.parsed_body["error"]
  end

  test "the page" do
    get root_path
    assert_response :ok
    assert_includes response.body, "@purpleume/rtc@0.1.0-beta.4"
  end
end
