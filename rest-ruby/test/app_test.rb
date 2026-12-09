# frozen_string_literal: true

require "test_helper"

class AppTest < Minitest::Test
  include Rack::Test::Methods

  PASSCODE = "operator passcode 1"

  def setup
    @http = StandIn.new
    ConsoleApp.configure_from({ "PURPLEUME_API_SECRET" => "pum_sk_test", "ADMIN_PASSCODE" => PASSCODE }, transport: @http)
  end

  def app = ConsoleApp

  def call(verb, path, body = nil, passcode: PASSCODE)
    env = { "HTTP_AUTHORIZATION" => "Bearer #{passcode}" }
    env["CONTENT_TYPE"] = "application/json" if body
    send(verb, path, body && JSON.generate(body), env)
    [last_response.status, (JSON.parse(last_response.body) rescue nil)]
  end

  def test_healthz_and_page_without_settings
    ConsoleApp.configure_from({})
    get "/healthz"
    assert_equal 200, last_response.status
    get "/"
    assert_includes last_response.body, "Rooms"
    assert_equal 500, call(:get, "/api/rooms")[0]
  end

  def test_every_api_route_needs_the_passcode
    [[:get, "/api/rooms"], [:get, "/api/rooms/standup"], [:delete, "/api/rooms/standup"], [:post, "/api/tokens"],
     [:get, "/api/events"], [:delete, "/api/rooms/standup/participants/ann"]].each do |verb, path|
      assert_equal 401, call(verb, path, nil, passcode: "wrong")[0], path
    end
    assert_empty @http.calls
  end

  def test_lockout_after_ten_wrong_passcodes
    10.times { call(:get, "/api/rooms", passcode: "wrong") }
    assert_equal 429, call(:get, "/api/rooms")[0]
  end

  def test_rooms_and_one_room
    status, body = call(:get, "/api/rooms")
    assert_equal [200, "standup", 2], [status, body["rooms"][0]["name"], body["rooms"][0]["participantCount"]]
    status, body = call(:get, "/api/rooms/standup")
    assert_equal 200, status
    assert_equal ["ann", "bob@example.com"], body["participants"].map { |p| p["identity"] }
    assert_equal [{ "sid" => "tr_1", "kind" => "audio", "source" => "microphone", "muted" => false }], body["participants"][0]["tracks"]
  end

  def test_not_found_is_passed_on
    assert_equal [404, "not_found"], call(:get, "/api/rooms/gone").then { |s, b| [s, b["error"]] }
  end

  def test_actions_make_the_rest_calls
    assert_equal 204, call(:delete, "/api/rooms/standup/participants/ann?ban=true")[0]
    assert_equal 204, call(:post, "/api/rooms/standup/participants/ann/mute", { muted: true, sources: ["microphone"] })[0]
    assert_equal 204, call(:post, "/api/rooms/standup/messages", { payload: "Five minutes" })[0]
    assert_equal 204, call(:delete, "/api/rooms/standup")[0]
    assert_equal [
      [:delete, "/v1/rooms/standup/participants/ann", { "ban" => "true" }],
      [:post, "/v1/rooms/standup/participants/ann/mute", {}],
      [:post, "/v1/rooms/standup/messages", {}],
      [:delete, "/v1/rooms/standup", {}]
    ], @http.calls.map { |c| c[0, 3] }
  end

  def test_bad_input
    assert_equal 400, call(:post, "/api/rooms/standup/participants/ann/mute", { muted: "yes" })[0]
    assert_equal 400, call(:post, "/api/rooms/standup/messages", { payload: "" })[0]
    assert_empty @http.calls
  end

  def test_tokens_watch_only_by_default
    status, body = call(:post, "/api/tokens", { room: "standup", identity: "operator" })
    assert_equal 200, status
    assert body["token"].start_with?("tok.")
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => false }, @http.calls.last[3]["grants"])
    call(:post, "/api/tokens", { room: "standup", identity: "operator", publish: true })
    assert_equal %w[camera microphone], @http.calls.last[3]["grants"]["sources"]
  end

  def test_events_newest_first_at_most_fifty
    status, body = call(:get, "/api/events?minutes=60")
    assert_equal [200, 60, 50], [status, body["listed"], body["events"].length]
    assert_equal ["evt_60", "standup", "p60"], body["events"][0].values_at("id", "room", "identity")
  end
end
