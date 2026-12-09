require "test_helper"

class ReportTest < ActionDispatch::IntegrationTest
  # Two visitors from two addresses, paired. Returns [reporter, reported identity, room].
  def pair
    a = open_session
    b = open_session
    a.post "/api/match", env: { "REMOTE_ADDR" => "203.0.113.1" }
    b.post "/api/match", env: { "REMOTE_ADDR" => "203.0.113.2" }
    c = claims_of(b.response.parsed_body["token"])
    [a, c["sub"], c["room"]]
  end

  test "a report removes and bans the other person, and the browser names nobody" do
    a, reported, room = pair
    a.post "/api/report", env: { "REMOTE_ADDR" => "203.0.113.1" }
    assert_equal 204, a.response.status
    req = @purpleume.requests.sole
    assert_equal "DELETE", req[:method]
    assert_equal "https://api.purpleume.com/v1/rooms/#{room}/participants/#{reported}?ban=true", req[:url]
    assert_equal "Bearer #{TEST_SECRET}", req[:headers]["authorization"]
    mm = Matchmaker.new(Rails.cache)
    assert_equal :banned, mm.match(reported, "")[:status]
    assert_equal :banned, mm.match("someone-else", "203.0.113.2")[:status]
  end

  test "someone who had already left is still banned" do
    a, reported, = pair
    @purpleume.answer(404, '{"error":{"code":"not_found","message":"no such participant"}}')
    a.post "/api/report"
    assert_equal 204, a.response.status
    assert_equal :banned, Matchmaker.new(Rails.cache).match(reported, "")[:status]
  end

  test "without a match there is nobody to report" do
    post "/api/report"
    assert_response :not_found
    assert_empty @purpleume.requests
  end

  test "reports are limited" do
    a, = pair
    5.times { a.post "/api/report" }
    a.post "/api/report"
    assert_equal 429, a.response.status
  end
end
