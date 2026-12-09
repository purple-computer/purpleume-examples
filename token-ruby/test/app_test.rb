# frozen_string_literal: true

require "test_helper"

class AppTest < Minitest::Test
  include Rack::Test::Methods

  HOST_PASSCODE = "host passcode 123"
  VIEWER_PASSCODE = "viewer passcode 456"

  def setup
    TokenApp.configure_from("PURPLEUME_API_SECRET" => SECRET, "HOST_PASSCODE" => HOST_PASSCODE,
                            "VIEWER_PASSCODE" => VIEWER_PASSCODE, "ROOMS" => "lobby, stage", "TOKEN_MODE" => "local")
  end

  def app
    Rack::Builder.new do
      use Rack::Session::Cookie, key: "s", secret: "x" * 64
      run TokenApp
    end
  end

  def post_json(path, body)
    post path, JSON.generate(body), "CONTENT_TYPE" => "application/json"
    [last_response.status, (JSON.parse(last_response.body) rescue last_response.body)]
  end

  def test_healthz_and_page
    get "/healthz"
    assert_equal 200, last_response.status
    get "/"
    assert_includes last_response.body, "@purpleume/rtc@0.1.0-beta.4"
  end

  def test_not_configured
    TokenApp.configure_from({})
    status, body = post_json("/api/login", name: "Aiko", passcode: HOST_PASSCODE)
    assert_equal 500, status
    assert_match(/PURPLEUME_API_SECRET/, body["error"])
  end

  def test_token_needs_a_sign_in
    status, body = post_json("/api/token", room: "lobby")
    assert_equal [401, "sign in first"], [status, body["error"]]
  end

  def test_wrong_passcode_and_bad_name
    assert_equal 401, post_json("/api/login", name: "Aiko", passcode: "nope")[0]
    assert_equal 400, post_json("/api/login", name: "", passcode: HOST_PASSCODE)[0]
    assert_equal 400, post_json("/api/login", name: "a" * 41, passcode: HOST_PASSCODE)[0]
  end

  def test_host_gets_a_publishing_token_with_the_session_identity
    _, me = post_json("/api/login", name: "Aiko", passcode: HOST_PASSCODE)
    assert_equal ["host", %w[lobby stage]], me.values_at("role", "rooms")
    # An identity in the request is ignored: the session decides.
    status, body = post_json("/api/token", room: "stage", identity: "admin")
    assert_equal 200, status
    c = claims_of(body["token"])
    assert_equal [me["identity"], "Aiko", "stage", true], [c["sub"], c["name"], c["room"], c["grants"]["publish"]]
    assert_equal "no-store", last_response.headers["Cache-Control"]
    # Same identity on the next token (a reconnect).
    assert_equal me["identity"], claims_of(post_json("/api/token", room: "lobby")[1]["token"])["sub"]
  end

  def test_viewer_gets_a_watch_only_token
    post_json("/api/login", name: "Ben", passcode: VIEWER_PASSCODE)
    c = claims_of(post_json("/api/token", room: "lobby")[1]["token"])
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => false }, c["grants"])
  end

  def test_room_checks
    post_json("/api/login", name: "Aiko", passcode: HOST_PASSCODE)
    assert_equal 400, post_json("/api/token", room: "bad room")[0]
    assert_equal 403, post_json("/api/token", room: "elsewhere")[0]
  end

  def test_logout_ends_the_session
    post_json("/api/login", name: "Aiko", passcode: HOST_PASSCODE)
    post "/api/logout"
    assert_equal 401, post_json("/api/token", room: "lobby")[0]
  end

  def test_rest_mode_failure_is_502
    TokenApp.configure_from("PURPLEUME_API_SECRET" => SECRET, "HOST_PASSCODE" => HOST_PASSCODE, "TOKEN_MODE" => "rest")
    post_json("/api/login", name: "Aiko", passcode: HOST_PASSCODE)
    TokenApp.set :token_post, ->(*) { raise Tokens::Upstream, "could not reach api.purpleume.com" }
    assert_equal 502, post_json("/api/token", room: "lobby")[0]
  end
end
