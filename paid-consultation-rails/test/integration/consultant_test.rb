require "test_helper"

class ConsultantTest < ActionDispatch::IntegrationTest
  include ConsultationHelpers

  test "the passcode signs the consultant in" do
    assert_equal 401, as(nil, :post, "/api/consultant/session", { passcode: "not it" }).status
    res = as(nil, :post, "/api/consultant/session", { passcode: PASSCODE })
    assert_equal 200, res.status
    assert_match(/#{ConsultantSession::COOKIE}=\d+\.[\w-]+;.*httponly/i, res.headers["Set-Cookie"].to_s)
    assert_equal true, as(consultant_cookie, :get, "/api/consultant/session").parsed_body["signedIn"]
  end

  test "the slot routes need the sign-in" do
    assert_equal 401, as(nil, :get, "/api/consultant/slots").status
    assert_equal 401, as(nil, :post, "/api/consultant/slots", { start: 1.hour.from_now.iso8601, minutes: 30, price: 3000 }).status
    forged = "#{ConsultantSession::COOKIE}=#{Time.now.to_i + 60}.forged"
    assert_equal 401, as(forged, :get, "/api/consultant/slots").status
  end

  test "slots are checked and cannot overlap" do
    publish(60)
    add = ->(m, minutes, price) { as(consultant_cookie, :post, "/api/consultant/slots", { start: (Time.now + m * 60).iso8601, minutes: minutes, price: price }).status }
    assert_equal 409, add.call(75, 30, 3000)
    assert_equal 400, add.call(-5, 30, 3000)
    assert_equal 400, add.call(200, 5, 3000)
    assert_equal 400, add.call(200, 30, 10)
    assert_equal 1, as(consultant_cookie, :get, "/api/consultant/slots").parsed_body["slots"].size
  end

  test "a booked slot cannot be removed" do
    free = publish(60)
    taken = publish(120)
    book(taken)
    assert_equal 409, as(consultant_cookie, :delete, "/api/consultant/slots/#{taken}").status
    assert_equal 204, as(consultant_cookie, :delete, "/api/consultant/slots/#{free}").status
    assert_equal 404, as(consultant_cookie, :delete, "/api/consultant/slots/#{free}").status
  end

  test "a short passcode is refused with what to do" do
    ENV["CONSULTANT_PASSCODE"] = "short"
    res = as(nil, :get, "/api/consultant/session")
    assert_equal 500, res.status
    assert_equal "Set CONSULTANT_PASSCODE to at least 12 characters in .env (see .env.example).", res.parsed_body["error"]
  end
end
