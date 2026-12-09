require "test_helper"

class MatchingTest < ActionDispatch::IntegrationTest
  test "the page and the health check answer" do
    get "/"
    assert_response :success
    assert_select "button#agree"
    assert_includes response.body, "@purpleume/rtc"
    get "/healthz"
    assert_response :success
  end

  test "a new visitor gets an HttpOnly cookie and waits" do
    post "/api/match"
    assert_response :success
    assert_equal "waiting", response.parsed_body["status"]
    assert_match(/random-chat-id=u-.*httponly.*samesite=lax/i, Array(response.headers["Set-Cookie"]).join)
  end

  test "two visitors are paired, and each gets a token for the same room and their own identity only" do
    a = open_session
    b = open_session
    a.post "/api/match"
    b.post "/api/match"
    tb = claims_of(b.response.parsed_body["token"])
    a.post "/api/match"
    ta = claims_of(a.response.parsed_body["token"])
    assert_equal ta["room"], tb["room"]
    refute_equal ta["sub"], tb["sub"]
    assert_match(/\Av-\h{32}\z/, ta["sub"])
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => true }, ta["grants"])
    assert_equal true, ta["moderation"]
    assert_equal 600, ta["exp"] - ta["iat"]
    # The identity is not the cookie value.
    refute_includes ta["sub"], a.cookies["random-chat-id"].to_s
  end

  test "a token is only for the room of your own match" do
    post "/api/token"
    assert_response :not_found
    a = open_session
    b = open_session
    a.post "/api/match"
    b.post "/api/match"
    room = claims_of(b.response.parsed_body["token"])["room"]
    a.post "/api/token"
    assert_equal room, claims_of(a.response.parsed_body["token"])["room"]
  end

  test "a banned visitor is refused" do
    post "/api/match"
    Matchmaker.new(Rails.cache).ban(Rails.cache.read("queue").first, "")
    post "/api/match"
    assert_response :forbidden
    assert_equal "banned", response.parsed_body["status"]
  end

  test "leave takes the visitor out of the queue" do
    post "/api/match"
    assert_equal 1, Rails.cache.read("queue").size
    post "/api/leave"
    assert_response :no_content
    assert_empty Rails.cache.read("queue")
  end

  test "too many requests from one visitor are refused" do
    90.times { post "/api/match" }
    assert_response :success
    post "/api/match"
    assert_response :too_many_requests
  end

  test "without the API secret the answer says what to set" do
    ENV["PURPLEUME_API_SECRET"] = ""
    post "/api/match"
    assert_response :internal_server_error
    assert_match "PURPLEUME_API_SECRET", response.parsed_body["error"]
  end
end
